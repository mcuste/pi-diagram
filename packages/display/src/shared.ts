import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isSessionArtifactPath, lineWidthCells, parseRenderedPng } from "@mcuste/pi-diagram-core";
import type {
  Component,
  DiagramCallView,
  DiagramResultView,
  DisplayImage,
  DisplayTheme,
} from "./contracts.js";
import { ELLIPSIS, truncateWithoutHost } from "./truncate.js";

export const PREVIEW_MAX_WIDTH_CELLS = 60;
export const PREVIEW_MAX_HEIGHT_CELLS = 18;
export const UNBOUNDED_WIDTH_CELLS = Number.MAX_SAFE_INTEGER;

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const TUI_PACKAGES = ["@earendil-works/pi-tui", "@oh-my-pi/pi-tui"] as const;

type ImageProtocol = "kitty" | "iterm2" | "sixel";

interface ImageCapabilities {
  readonly images: ImageProtocol | null;
  readonly hyperlinks: boolean;
}

interface ImageOptions {
  readonly maxWidthCells: number;
  readonly maxHeightCells: number;
  readonly filename: string;
}

interface TuiModule {
  readonly getCapabilities?: () => unknown;
  readonly TERMINAL?: unknown;
  readonly truncateToWidth?: (text: string, width: number, ellipsis?: string) => string;
  readonly Image: new (
    base64Data: string,
    mimeType: string,
    theme: { fallbackColor: (text: string) => string },
    options?: ImageOptions,
    dimensions?: { widthPx: number; heightPx: number },
  ) => Component;
}

export class TextComponent implements Component {
  constructor(private readonly text: string) {}

  render(width: number): string[] {
    return this.text
      .split("\n")
      .map((line) =>
        width <= 0
          ? ""
          : (tui?.truncateToWidth?.(line, width, ELLIPSIS) ?? truncateWithoutHost(line, width)),
      );
  }

  // Text rows are computed on each render.
  invalidate(): void {}
}

/** Remove the same columns from every row so vertical edges stay aligned. */
export function diagramRows(view: DiagramResultView, width: number): string[] {
  if (width < 1) return [];
  const rows = view.display.content.split("\n");
  if (view.widthCells <= width) return rows;
  if (view.display.format !== "unicode") return panels(rows, width);

  // String offsets only match cell offsets for single-cell characters.
  if (/^[\x20-\x7e\n─-╿▶◀▲▼]+$/u.test(view.display.content)) {
    const cuts: number[] = [];
    let remaining = view.widthCells - width;
    for (let x = view.widthCells - 2; x > 0 && remaining > 0; x--) {
      if (
        !rows.every((row) => {
          if (x >= row.length) return true;
          const c = row[x];
          return (c === " " || c === "─") && row[x - 1] === c && row[x + 1] === c;
        })
      )
        continue;
      cuts.push(x);
      remaining--;
    }
    if (remaining === 0) {
      return rows.map((row) => {
        for (const x of cuts) {
          if (x < row.length) row = row.slice(0, x) + row.slice(x + 1);
        }
        return row;
      });
    }
  }
  return panels(rows, width);
}

// Keep wide glyphs and combining marks at their terminal column, not their UTF-16 offset.
function cells(row: string): string[] {
  const result: string[] = [];
  let last = 0;
  for (const char of row) {
    const size = lineWidthCells(char);
    if (size === 0) {
      result[last] = (result[last] ?? "") + char;
    } else {
      last = result.length;
      result.push(char);
      if (size === 2) result.push("");
    }
  }
  return result;
}

function isLabel(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

// Prefer a gap or one connector over a cut through a box or a label.
function panelEnd(grid: string[][], start: number, limit: number): number {
  let end = limit;
  let best = Infinity;
  for (let x = limit; x > (start + limit) / 2; x--) {
    let score = 0;
    for (const row of grid) {
      const left = row[x - 1];
      const right = row[x];
      if (right === "") score += 1_000;
      else if (left && right && left !== " " && right !== " ") {
        score += /[─-╿▶◀▲▼]/u.test(left) || /[─-╿▶◀▲▼]/u.test(right) ? 1 : 100;
      } else if (
        (left === " " && isLabel(row[x - 2]) && isLabel(right)) ||
        (right === " " && isLabel(left) && isLabel(row[x + 1]))
      ) {
        score += 10;
      }
    }
    if (score < best) {
      end = x;
      best = score;
      if (score === 0) break;
    }
  }
  return end;
}

function panels(rows: string[], width: number): string[] {
  const grid = rows.map(cells);
  const total = Math.max(...grid.map((row) => row.length));
  const output: string[] = [];
  for (let start = 0; start < total; ) {
    // A wide glyph crossing the previous cut needs its first cell back.
    const carry = width > 1 && grid.some((row) => row[start] === "") ? 1 : 0;
    const limit = start + width - carry;
    const end = limit >= total ? total : panelEnd(grid, start, limit);
    const section: string[] = [];
    for (const row of grid) {
      const from = row[start] === "" ? start - 1 : start;
      const to = row[end] === "" ? end - 1 : end;
      const line = to - from > width ? "…" : row.slice(from, to).join("").trimEnd();
      if (line || section.length) section.push(line);
    }
    while (section.at(-1) === "") section.pop();
    if (section.length) {
      if (output.length) output.push("");
      const heading = `Columns ${start + 1}-${end} of ${total}`;
      if (heading.length <= width) output.push(heading);
      output.push(...section);
    }
    start = end;
  }
  return output;
}

export class StackComponent implements Component {
  private readonly children: Component[] = [];
  private link?: PngLink;
  private linkRow = 0;

  addChild(child: Component): void {
    this.children.push(child);
    if (child instanceof PngLink) this.link = child;
  }

  render(width: number): string[] {
    const rows: string[] = [];
    for (const child of this.children) {
      if (child === this.link) this.linkRow = rows.length;
      rows.push(...child.render(width));
    }
    return rows;
  }

  handleMouse(event: { type: string; button: string; x: number; y: number }) {
    if (event.button !== "left" || !this.link?.contains(event.x, event.y - this.linkRow)) return;
    if (event.type === "click") this.link.open();
    if (event.type === "press" || event.type === "click") return { handled: true };
  }

  invalidate(): void {
    for (const child of this.children) child.invalidate?.();
  }
}

let tui: TuiModule | undefined;
let tuiLoading: Promise<void> | undefined;

/** Resolve from the host so its TUI version wins. */
export function tuiSpecifier(entry: string | undefined): string | undefined {
  if (entry === undefined) {
    return undefined;
  }
  try {
    const require = createRequire(realpathSync(entry));
    for (const packageName of TUI_PACKAGES) {
      try {
        return pathToFileURL(require.resolve(packageName)).href;
      } catch {}
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** Load terminal capabilities before tool rendering. */
export function primeDisplay(): Promise<void> {
  if (tui !== undefined) {
    return Promise.resolve();
  }
  if (tuiLoading !== undefined) {
    return tuiLoading;
  }
  const specifier = tuiSpecifier(process.argv[1]) ?? tuiSpecifier(fileURLToPath(import.meta.url));
  tuiLoading = loadTui(specifier).then((module) => {
    const candidate = parseTuiModule(module);
    if (candidate !== undefined && capabilities(candidate) !== undefined) {
      tui = candidate;
    } else {
      readCapabilities(module);
    }
  });
  return tuiLoading;
}

async function loadTui(specifier: string | undefined): Promise<unknown> {
  if (specifier !== undefined) {
    try {
      return await import(specifier);
    } catch {}
  }
  // The OMP bundle aliases this import to its embedded TUI.
  try {
    return await import("@earendil-works/pi-tui");
  } catch {
    return undefined;
  }
}

export function displayLoaded(): boolean {
  return tui !== undefined;
}

export function imagesSupported(): boolean | undefined {
  const supported = tui === undefined ? undefined : capabilities(tui);
  return supported === undefined ? undefined : supported.images !== null;
}

export function createImage(
  image: DisplayImage,
  theme: DisplayTheme,
  state: Record<string, unknown>,
  options: ImageOptions,
): Component | undefined {
  const module = tui;
  if (
    module === undefined ||
    capabilities(module)?.images === null ||
    !isSessionArtifactPath(image.path)
  ) {
    return undefined;
  }
  try {
    return new module.Image(
      readImage(image, state),
      "image/png",
      { fallbackColor: (text: string) => theme.fg("toolOutput", text) },
      options,
      { widthPx: image.widthPx, heightPx: image.heightPx },
    );
  } catch {
    return undefined;
  }
}

export function pngLink(view: DiagramResultView): PngLink | undefined {
  const { image } = view;
  if (!image || !isSessionArtifactPath(image.path) || !existsSync(image.path)) return;
  return new PngLink(pathToFileURL(image.path).href, () => view.openImage(image));
}

class PngLink implements Component {
  private readonly label: string;
  private width = 0;
  private pressed = false;

  constructor(
    private readonly url: string,
    readonly open: () => void,
  ) {
    this.label = `Open PNG: ${url}`;
  }

  height(width: number): number {
    return width > 0 ? Math.ceil(this.label.length / width) : 0;
  }

  render(width: number): string[] {
    this.width = width;
    if (width < 1) return [];
    const osc = !tui || capabilities(tui)?.hyperlinks !== false;
    const rows = [];
    for (let start = 0; start < this.label.length; start += width) {
      const text = `\x1b[4m${this.label.slice(start, start + width)}\x1b[24m`;
      rows.push(osc ? `\x1b]8;;${this.url}\x1b\\${text}\x1b]8;;\x1b\\` : text);
    }
    return rows;
  }

  contains(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y * this.width + x < this.label.length;
  }

  onMouse(event: { action: string; button: string; col: number; row: number }): boolean {
    const hit = event.button === "left" && this.contains(event.col, event.row);
    const clicked = this.pressed && hit && event.action === "release";
    this.pressed = hit && event.action === "press";
    if (clicked) this.open();
    return clicked || this.pressed;
  }

  invalidate(): void {
    this.pressed = false;
  }
}

export function renderCall(view: DiagramCallView, theme: DisplayTheme): Component {
  const metadata = [
    view.profile,
    view.saveDirectory === undefined ? undefined : `save requested: ${view.saveDirectory}`,
  ]
    .filter((value): value is string => value !== undefined)
    .join(", ");
  const text = [
    theme.fg("toolTitle", "diagram "),
    theme.fg("accent", view.subject),
    " ",
    theme.fg("muted", `(${metadata})`),
  ].join("");
  return new TextComponent(text);
}

function parseTuiModule(value: unknown): TuiModule | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const candidate = value as Record<string, unknown>;
  return typeof candidate.Image === "function" ? (candidate as unknown as TuiModule) : undefined;
}

function capabilities(module: TuiModule): ImageCapabilities | undefined {
  return readCapabilities(module);
}

function readCapabilities(value: unknown): ImageCapabilities | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const fields = value as Record<string, unknown>;
  const getCapabilities = fields.getCapabilities;
  if (typeof getCapabilities === "function") {
    try {
      return parseCapabilities(getCapabilities());
    } catch {
      return undefined;
    }
  }
  return parseCapabilities(fields.TERMINAL, true);
}

function parseCapabilities(value: unknown, terminal = false): ImageCapabilities | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const fields = value as Record<string, unknown>;
  const imageValue = terminal ? fields.imageProtocol : fields.images;
  const images =
    imageValue === "kitty" || imageValue === "\x1b_G"
      ? "kitty"
      : imageValue === "iterm2" || imageValue === "\x1b]1337;File="
        ? "iterm2"
        : imageValue === "sixel" || imageValue === "\x1bPq"
          ? "sixel"
          : imageValue === null
            ? null
            : undefined;
  return images !== undefined && typeof fields.hyperlinks === "boolean"
    ? { images, hyperlinks: fields.hyperlinks }
    : undefined;
}

function readImage(image: DisplayImage, state: Record<string, unknown>): string {
  if (!isSessionArtifactPath(image.path)) {
    throw new Error("The image is not in this process's private store.");
  }
  const cached = state.diagramImage;
  if (typeof cached === "object" && cached !== null) {
    const { path, encoded } = cached as { path?: unknown; encoded?: unknown };
    if (path === image.path && typeof encoded === "string") {
      return encoded;
    }
  }

  const encoded = readPng(image).toString("base64");
  state.diagramImage = { path: image.path, encoded };
  return encoded;
}

export function readPng(image: DisplayImage): Buffer {
  if (!isSessionArtifactPath(image.path)) {
    throw new Error("The image is not in this process's private store.");
  }
  const bytes = readFileSync(image.path);
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
    throw new Error(`The image at ${image.path} is ${bytes.length} bytes.`);
  }
  parseRenderedPng(bytes, {
    widthPx: image.widthPx,
    heightPx: image.heightPx,
  });
  return bytes;
}
