import {
  type ArtifactFormat,
  parseArtifactNames,
  parseArtifactTarget,
  type WrittenArtifact,
  writeArtifacts,
} from "./artifacts.js";
import { type Diagnostic, DiagramSourceError } from "./d2/diagnostics.js";
import type { ProfileName } from "./d2/profiles.js";
import {
  type D2Renderer,
  SourceFormatUnavailableError,
  type SupportedD2Version,
  TextRenderUnavailableError,
} from "./d2/runner.js";
import type { D2Source, SafeTitle, SourceHash } from "./d2/source.js";
import { parseD2Source } from "./d2/source.js";
import { generateDiagram } from "./diagram/generate.js";
import { parseDiagramPlan } from "./diagram/request.js";

export { parseRequestedDisplay } from "./diagram/request.js";

import { throwIfCancelled } from "./process.js";
import { type RasterImage, ResvgRasterizer, type SvgRasterizer } from "./raster.js";
import { safeErrorMessage } from "./terminal.js";

const MAX_LINES = 300;
const MAX_COLUMNS = 400;
const MAX_BYTES = 32 * 1024;

export type TranscriptFormat = "unicode" | "source";

/** A validated PNG persisted in the private session store. */
export interface RenderedPng {
  readonly path: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface DiagramResult {
  readonly profile: ProfileName;
  readonly display: { readonly kind: TranscriptFormat; readonly content: string };
  /** The D2 source that was drawn, for the expanded view. */
  readonly source: D2Source;
  /** Why the text came out the way it did. Empty when nothing went wrong. */
  readonly diagnostics: readonly Diagnostic[];
  readonly image: RenderedPng | undefined;
  readonly title: SafeTitle | undefined;
  readonly sourceHash: SourceHash;
  readonly lineCount: number;
  readonly widthCells: number;
  readonly d2Version: SupportedD2Version | undefined;
  readonly saved: readonly WrittenArtifact[];
  readonly notes: readonly string[];
}

interface PreparedDiagram extends Omit<DiagramResult, "saved"> {
  readonly contents: ReadonlyMap<ArtifactFormat, string | Uint8Array>;
}

export async function renderDiagram(
  request: unknown,
  renderer: D2Renderer,
  rasterizer: SvgRasterizer = new ResvgRasterizer(),
): Promise<DiagramResult> {
  const plan = await parseDiagramPlan(request);
  const { names, parsedSource, profile, requestedDisplay, signal, source, target, title } = plan;
  throwIfCancelled(signal, "Drawing the diagram");

  const generated = await generateDiagram(
    renderer,
    rasterizer,
    source,
    profile,
    signal,
    names?.formats.includes("svg") === true || names?.formats.includes("png") === true,
  );
  const notes = [...generated.notes];
  const contents = new Map<ArtifactFormat, string | Uint8Array>();
  if (target !== undefined && names !== undefined) {
    if (names.formats.includes("source")) {
      contents.set("source", await sourceToSave(renderer, source, signal));
    }
    if (names.formats.includes("svg") && generated.svg !== undefined) {
      contents.set("svg", `${generated.svg.svg}\n`);
    }
    if (names.formats.includes("png")) {
      if (generated.raster === undefined) {
        notes.push("No .png was written, because the PNG could not be generated.");
      } else {
        contents.set("png", generated.raster.png);
      }
    }
    if (names.formats.includes("txt")) {
      if (generated.text === undefined) {
        notes.push("No .txt was written, because D2 could not draw this diagram as text.");
      } else {
        contents.set("txt", `${generated.text}\n`);
      }
    }
  }

  const image =
    generated.raster === undefined
      ? undefined
      : await keepImage(generated.raster, title, parsedSource.hash, notes, signal);
  const willWrite = target !== undefined && contents.size > 0;
  const display =
    generated.textFailure !== undefined && requestedDisplay !== "source"
      ? { kind: "source" as const, content: source }
      : requestedDisplay === "source" || generated.text === undefined
        ? { kind: "source" as const, content: source }
        : { kind: "unicode" as const, content: generated.text };
  if (generated.textFailure !== undefined && requestedDisplay !== "source") {
    if (!willWrite && image === undefined) {
      throw explain(generated.textFailure);
    }
    notes.push("The diagram is shown as source, because D2 could not draw it as text.");
  }
  const prepared: PreparedDiagram = {
    title,
    profile: profile.name,
    sourceHash: parsedSource.hash,
    ...measure(display.content, MAX_COLUMNS),
    display,
    source,
    diagnostics: generated.textFailure === undefined ? [] : generated.textFailure.diagnostics,
    image,
    d2Version: generated.textVersion ?? generated.svg?.version,
    notes,
    contents,
  };
  throwIfCancelled(signal, "Writing diagram artifacts");
  const saved = target === undefined ? [] : await writeArtifacts(target, prepared.contents, signal);
  const { contents: _contents, ...result } = prepared;
  return { ...result, saved };
}

/** Formats source for readable checked-in artifacts. */
async function sourceToSave(
  renderer: D2Renderer,
  source: D2Source,
  signal: AbortSignal | undefined,
): Promise<string> {
  throwIfCancelled(signal, "Formatting the diagram source");
  let formatted: string;
  try {
    formatted = await renderer.formatSource({ source, signal });
  } catch (error) {
    if (error instanceof SourceFormatUnavailableError) {
      // Formatting changes presentation only. The source already passed the safe-subset parser.
      return `${source}\n`;
    }
    throw error;
  }
  try {
    // Formatter output is untrusted.
    return `${parseD2Source(formatted).source}\n`;
  } catch (error) {
    if (error instanceof DiagramSourceError) {
      return `${source}\n`;
    }
    throw error;
  }
}

/** The temp store keeps the bytes out of the model's context and out of the repository. */
async function keepImage(
  raster: RasterImage,
  title: SafeTitle | undefined,
  hash: SourceHash,
  notes: string[],
  signal: AbortSignal | undefined,
): Promise<RenderedPng | undefined> {
  try {
    const names = parseArtifactNames({ formats: ["png"] }, { title, hash });
    const target = await parseArtifactTarget(undefined, names);
    const [written] = await writeArtifacts(target, new Map([["png", raster.png]]), signal);
    if (written === undefined) {
      return undefined;
    }
    return { path: written.path, widthPx: raster.widthPx, heightPx: raster.heightPx };
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    notes.push(`The image could not be stored: ${safeErrorMessage(error)}`);
    return undefined;
  }
}

function explain(failure: TextRenderUnavailableError): TextRenderUnavailableError {
  return new TextRenderUnavailableError(
    `${failure.message} D2's text renderer is beta and cannot draw every diagram. ` +
      'Try a simpler diagram, or ask for `render: "source"` to see the D2 source instead.',
    failure.diagnostics,
  );
}
/** Returns the terminal cells consumed by one line without allocating a grapheme array. */
function lineWidthCells(line: string): number {
  let width = 0;
  for (const character of line) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (/\p{Mark}|\p{Cf}/u.test(character)) {
      continue;
    }
    width +=
      codePoint === 0x2329 ||
      codePoint === 0x232a ||
      (codePoint >= 0x1100 && codePoint <= 0x115f) ||
      (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
      (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
      (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
      (codePoint >= 0xfe10 && codePoint <= 0xfe6f) ||
      (codePoint >= 0xff00 && codePoint <= 0xff60) ||
      (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
      (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
      (codePoint >= 0x20000 && codePoint <= 0x3fffd)
        ? 2
        : 1;
  }
  return width;
}

/** Throws if the drawing is too big to belong in a transcript. */
function measure(text: string, maxColumns: number): { lineCount: number; widthCells: number } {
  const lines = text.split("\n");
  let widthCells = 0;
  for (const line of lines) {
    widthCells = Math.max(widthCells, lineWidthCells(line));
  }

  const bytes = Buffer.byteLength(text, "utf8");
  if (lines.length > MAX_LINES || widthCells > maxColumns || bytes > MAX_BYTES) {
    throw new DiagramSourceError("The rendered diagram is too big for the transcript.", [
      {
        code: "D2_TOO_LARGE",
        message: `It is ${lines.length} lines by ${widthCells} columns (${bytes} bytes); the limit is ${MAX_LINES} by ${maxColumns} (${MAX_BYTES} bytes).`,
        hint: "Show fewer nodes, shorten labels, or split it into several diagrams.",
      },
    ]);
  }
  return { lineCount: lines.length, widthCells };
}
