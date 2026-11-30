import { pathToFileURL } from "node:url";
import { isRecord, isSessionArtifactPath } from "@mcuste/pi-diagram-core";
import type {
  Component,
  DiagramDisplay,
  DiagramResult,
  DiagramResultView,
  DisplayImage,
  DisplayTheme,
  RenderOptions,
} from "./contracts.js";
import {
  chooseImage,
  createImage,
  createPreviewImage,
  displayLoaded,
  fallbackState,
  IMAGE_UNAVAILABLE_WARNING,
  imageUrl,
  nativeNodeFactory,
  PREVIEW_MAX_HEIGHT_CELLS,
  ResultComponent,
  renderCall,
  StackComponent,
  TextComponent,
  UNBOUNDED_WIDTH_CELLS,
} from "./shared.js";

const WIDGET_KEY = "pi-diagram.png";
const toggleStates = new WeakMap<OmpUi, ToggleState>();

interface OmpContext {
  readonly state: Record<string, unknown>;
}

interface OmpOverlayTui {
  readonly terminal?: { readonly rows?: number };
  readonly imageBudget?: unknown;
}

interface OmpKeybindings {
  matches(data: string, action: string): boolean;
}

type OverlayFactory = (
  tui: OmpOverlayTui,
  theme: DisplayTheme,
  keybindings: OmpKeybindings,
  done: (result: undefined) => void,
) => Component;

interface OmpUi {
  getToolsExpanded(): boolean;
  setWidget(key: string, lines: readonly string[] | undefined): void;
  setToolsExpanded(expanded: boolean): void;
  custom(
    factory: OverlayFactory,
    options: {
      overlay: true;
      overlayOptions: {
        fullscreen: true;
        width: "100%";
        maxHeight: "100%";
        margin: 0;
      };
    },
  ): Promise<undefined>;
}

interface OmpToolContext {
  readonly ui: OmpUi;
  setInterval(callback: () => void, milliseconds: number): unknown;
}

interface OmpOverlayView {
  readonly image: DisplayImage | undefined;
  readonly title: string | undefined;
  readonly source: string;
}

interface ToggleState {
  view: OmpOverlayView | undefined;
  shownSource: OmpOverlayView | undefined;
  overlayOpen: boolean;
}

export function updateOmpDiagramOverlay(
  rawContext: unknown,
  view: OmpOverlayView,
  enabled: boolean,
): void {
  if (!isOmpToolContext(rawContext) || (isRecord(rawContext) && rawContext.hasUI === false)) {
    return;
  }
  const { ui } = rawContext;
  let state = toggleStates.get(ui);
  if (state === undefined) {
    const created: ToggleState = { view: undefined, shownSource: undefined, overlayOpen: false };
    toggleStates.set(ui, created);
    rawContext.setInterval(() => syncDiagramOverlay(ui, created), 75);
    state = created;
  }
  state.view = enabled || !displayLoaded() ? view : undefined;
  syncDiagramOverlay(ui, state);
}

function isOmpToolContext(value: unknown): value is OmpToolContext {
  if (!isRecord(value)) {
    return false;
  }
  const ui = value.ui;
  return (
    typeof value.setInterval === "function" &&
    isRecord(ui) &&
    typeof ui.getToolsExpanded === "function" &&
    (displayLoaded()
      ? typeof ui.setToolsExpanded === "function" && typeof ui.custom === "function"
      : typeof ui.setWidget === "function")
  );
}

function syncDiagramOverlay(ui: OmpUi, state: ToggleState): void {
  const view = state.view;
  const image = view?.image;
  if (!displayLoaded()) {
    const next = ui.getToolsExpanded() ? view : undefined;
    if (next !== state.shownSource) {
      ui.setWidget(
        "pi-diagram.source",
        next && [
          `D2 source · ${next.title ?? "Diagram"} · Ctrl+O to hide`,
          ...next.source.split("\n"),
        ],
      );
      state.shownSource = next;
    }
    return;
  }
  if (view === undefined || state.overlayOpen || !ui.getToolsExpanded()) {
    return;
  }
  if (image === undefined) return;
  const { title } = view;
  state.overlayOpen = true;
  const imageState: Record<string, unknown> = {};
  const finish = (): void => {
    ui.setToolsExpanded(false);
    state.overlayOpen = false;
  };
  void ui
    .custom(
      (tui, theme, keybindings, done) =>
        renderPngOverlay(image, title, imageState, tui, theme, keybindings, done),
      {
        overlay: true,
        overlayOptions: {
          fullscreen: true,
          width: "100%",
          maxHeight: "100%",
          margin: 0,
        },
      },
    )
    .then(finish, finish);
}

class DiagramOverlay implements Component {
  private closed = false;

  constructor(
    private readonly content: Component,
    private readonly keybindings: OmpKeybindings,
    private readonly done: (result: undefined) => void,
  ) {}

  render(width: number): string[] {
    return this.content.render(width);
  }

  invalidate(): void {
    this.content.invalidate();
  }

  handleInput(data: string): void {
    if (
      !this.closed &&
      (data === "\x0f" || data === "\x1b" || this.keybindings.matches(data, "app.tools.expand"))
    ) {
      this.closed = true;
      this.done(undefined);
    }
  }
}

function renderPngOverlay(
  image: DisplayImage,
  title: string | undefined,
  state: Record<string, unknown>,
  tui: OmpOverlayTui,
  theme: DisplayTheme,
  keybindings: OmpKeybindings,
  done: (result: undefined) => void,
): Component {
  const rows = tui.terminal?.rows;
  const maxHeightCells =
    typeof rows === "number" && Number.isFinite(rows)
      ? Math.max(4, Math.trunc(rows) - 3)
      : PREVIEW_MAX_HEIGHT_CELLS;
  const container = new StackComponent();
  container.addChild(
    new TextComponent(theme.fg("muted", `${title ?? "PNG preview"} · Ctrl+O or Esc to close`)),
  );
  const picture = createImage(image, theme, state, {
    maxWidthCells: UNBOUNDED_WIDTH_CELLS,
    maxHeightCells,
    budget: tui.imageBudget,
    imageKey: `${WIDGET_KEY}:${image.path}`,
  });
  container.addChild(picture ?? new TextComponent(theme.fg("muted", IMAGE_UNAVAILABLE_WARNING)));
  return new DiagramOverlay(container, keybindings, done);
}

export function isOmpRenderContext(rawContext: unknown): boolean {
  return isRecord(rawContext) && typeof rawContext.source === "string";
}

export const ompDisplay: DiagramDisplay<OmpContext> = {
  resolveContext(key) {
    return { state: fallbackState(key) };
  },

  renderCall,

  renderResult: renderOmpResult,
};

/** `auto` keeps the text row and offers the overlay; an image request draws in place. */
function renderOmpResult(
  view: DiagramResultView,
  _options: RenderOptions,
  theme: DisplayTheme,
  context: OmpContext,
): DiagramResult {
  const canPreview = displayLoaded();
  const { picture, notes } = chooseImage(
    view,
    view.requested === "image",
    (image) => createPreviewImage(image, theme, context.state),
    canPreview ? undefined : "This host cannot display inline diagrams.",
  );
  const image = view.image;
  const url =
    image === undefined
      ? undefined
      : canPreview
        ? imageUrl(image)
        : isSessionArtifactPath(image.path)
          ? pathToFileURL(image.path).href
          : undefined;
  const jsx = nativeNodeFactory();
  if (jsx) {
    const children = [jsx("text", { text: view.display.content, wrap: "none" })];
    if (view.title) children.unshift(jsx("text", { text: view.title }));
    if (url) children.push(jsx("text", { text: url, wrap: "char" }));
    for (const note of notes) children.push(jsx("text", { text: note, tone: "muted" }));
    return jsx("col", { children });
  }
  const container = new ResultComponent(theme);
  if (picture === undefined) {
    container.line(view.display.content);
  } else {
    container.addChild(picture);
  }
  if (url !== undefined) {
    container.addChild({
      render(width) {
        if (width < 1) return [];
        const rows: string[] = [];
        for (let start = 0; start < url.length; start += width) {
          rows.push(url.slice(start, start + width));
        }
        return rows;
      },
      invalidate() {},
    });
  }
  if (canPreview && view.requested === "auto" && image !== undefined) {
    container.muted("Ctrl+O: view latest PNG");
  }
  if (notes.length > 0) {
    container.line(notes.join("\n"));
  }
  return container;
}
