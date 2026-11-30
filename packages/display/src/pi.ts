import { isRecord } from "@mcuste/pi-diagram-core";
import type {
  Component,
  DiagramDisplay,
  DiagramResultView,
  DisplayImage,
  DisplayTheme,
  RenderOptions,
} from "./contracts.js";
import {
  chooseImage,
  createImage,
  createPreviewImage,
  fallbackState,
  pngLink,
  ResultComponent,
  renderCall,
  UNBOUNDED_WIDTH_CELLS,
} from "./shared.js";

interface PiContext {
  readonly showImages: boolean;
  readonly state: Record<string, unknown>;
}

export const piDisplay: DiagramDisplay<PiContext> = {
  resolveContext(key, _options, rawContext) {
    const record = isRecord(rawContext) ? rawContext : undefined;
    const hostState = record?.state;
    return {
      showImages: typeof record?.showImages === "boolean" ? record.showImages : true,
      state: isRecord(hostState) ? hostState : fallbackState(key),
    };
  },

  renderCall,

  renderResult: renderPiResult,
};

function renderPiResult(
  view: DiagramResultView,
  options: RenderOptions,
  theme: DisplayTheme,
  context: PiContext,
): ResultComponent {
  const wantsImage = view.requested === "image";
  const showSource = view.requested === "auto" && options.expanded;
  const { picture, notes } = chooseImage(
    view,
    wantsImage,
    (image) => drawImage(image, theme, context.state, options.expanded),
    context.showImages ? undefined : "Inline images are disabled in this view.",
  );
  const hint = piHint(view, options, picture !== undefined);
  const container = new ResultComponent(theme);
  const link = view.image === undefined ? undefined : pngLink(view.image);

  if (view.title !== undefined) {
    container.line(view.title);
  }
  if (picture === undefined) {
    container.line(showSource ? view.source : view.display.content);
    if (hint !== undefined && !wantsImage) {
      container.muted(hint);
    }
  } else {
    container.addChild(picture);
    if (hint !== undefined) {
      container.muted(hint);
    }
  }
  if (link !== undefined) container.addChild(link);

  const footer = [
    ...notes,
    ...(options.expanded
      ? view.details(showSource ? "source" : picture === undefined ? view.display.format : "image")
      : []),
  ];
  if (footer.length > 0) {
    container.line(footer.join("\n"));
  }
  return container;
}

/** Expanded fills the terminal; collapsed keeps the row short. */
function drawImage(
  image: DisplayImage,
  theme: DisplayTheme,
  state: Record<string, unknown>,
  expanded: boolean,
): Component | undefined {
  return expanded
    ? createImage(image, theme, state, {
        maxWidthCells: UNBOUNDED_WIDTH_CELLS,
        maxHeightCells: UNBOUNDED_WIDTH_CELLS,
      })
    : createPreviewImage(image, theme, state);
}

function piHint(
  view: DiagramResultView,
  options: RenderOptions,
  imageShown: boolean,
): string | undefined {
  if (view.requested === "auto") {
    return options.expanded ? "Ctrl+O: show diagram" : "Ctrl+O: view D2 source";
  }
  if (view.requested === "image" && imageShown) {
    return options.expanded ? "Ctrl+O: fit image" : "Ctrl+O: zoom image";
  }
  return undefined;
}
