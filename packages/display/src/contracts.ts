import type { StoredPng } from "@mcuste/pi-diagram-core";

export interface Component {
  render(width: number): string[];
  /**
   * Drop cached lines. Hosts call this on theme change, resize and resume.
   * A host that does not find it crashes, so every component must have it.
   */
  invalidate(): void;
}

export interface DisplayTheme {
  fg(color: string, text: string): string;
}

export type DisplayImage = StoredPng;

export interface DiagramCallView {
  /** What is being drawn: the title, or a line count when there is no title. */
  readonly subject: string;
  /** The selected diagram layout and styling profile. */
  readonly profile: string;
  /** The destination directory when the call saves rendered files. */
  readonly saveDirectory: string | undefined;
}

type DisplayRequest = "auto" | "image" | "unicode" | "source";
export type DisplayedAs = "image" | "unicode" | "source";

type DisplayText =
  | { readonly format: "unicode"; readonly content: string }
  | { readonly format: "source"; readonly content: string };

export interface DiagramResultView {
  readonly requested: DisplayRequest;
  readonly widthCells: number;
  readonly display: DisplayText;
  readonly image: DisplayImage | undefined;
  readonly openImage: (image: DisplayImage) => void;
  readonly title: string | undefined;
  readonly notes: readonly string[];
  readonly details: (displayedAs: DisplayedAs) => readonly string[];
}

export interface RenderOptions {
  readonly expanded: boolean;
  readonly isPartial: boolean;
}

export type DiagramResult = Component | { readonly kind: string };

export interface DiagramDisplay<TContext> {
  resolveContext(key: object, options: RenderOptions, rawContext: unknown): TContext;
  renderCall(view: DiagramCallView, theme: DisplayTheme): Component;
  renderResult(
    view: DiagramResultView,
    options: RenderOptions,
    theme: DisplayTheme,
    context: TContext,
  ): Component;
}
