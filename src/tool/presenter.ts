import { type Diagnostic, formatDiagnostic } from "../d2/diagnostics.js";
import type { ProfileName } from "../d2/profiles.js";
import type { DiagramResultView, DisplayedAs } from "../display/contracts.js";
import type { DiagramResult, TranscriptFormat } from "../render.js";
import type { DiagramParameters } from "./schema.js";

export interface DiagramToolDetails {
  readonly language: "d2";
  readonly title?: string;
  readonly profile: ProfileName;
  readonly requested: NonNullable<DiagramParameters["render"]>;
  readonly renderedAs: TranscriptFormat;
  readonly image?: { readonly path: string; readonly widthPx: number; readonly heightPx: number };
  readonly textPreview: string;
  readonly source: string;
  readonly diagnostics?: readonly Diagnostic[];
  readonly sourceHash: string;
  readonly lineCount: number;
  readonly widthCells: number;
  readonly d2Version?: string;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly notes?: readonly string[];
}

const DRAWN: Readonly<Record<DisplayedAs, string>> = {
  image: "an image",
  unicode: "box drawing",
  source: "D2 source",
};

/** Prevents the model from redrawing a diagram omitted from its context. */
export function contentFor(result: DiagramResult, drawnHere: boolean, imageOnly = false): string {
  const paths = result.saved.map((artifact) => artifact.path).join(", ");
  const saved =
    result.saved.length === 0
      ? undefined
      : result.saved[0]?.location === "workspace"
        ? `saved in the repository: ${paths}`
        : `saved outside the repository: ${paths}`;
  const blocks = drawnHere
    ? [summaryFor(result)]
    : imageOnly
      ? [result.title ?? "Diagram"]
      : [result.title, result.display.content];
  return [...blocks, saved, ...result.notes.map((note) => `note: ${note}`)]
    .filter((block): block is string => Boolean(block))
    .join("\n\n");
}

function summaryFor(result: DiagramResult): string {
  const named = result.title === undefined ? "the diagram" : `"${result.title}"`;
  return `Drew ${named}. It is on the user's screen, so it is not repeated here.`;
}

function outputsFor(result: DiagramResult): Readonly<Record<string, string>> | undefined {
  if (result.saved.length === 0) {
    return undefined;
  }
  const keys = {
    source: "sourcePath",
    svg: "svgPath",
    png: "pngPath",
    txt: "textPath",
  } as const;
  return {
    location: result.saved[0]?.location ?? "temp",
    ...Object.fromEntries(result.saved.map((artifact) => [keys[artifact.format], artifact.path])),
  };
}

export function detailsFor(
  parameters: DiagramParameters,
  result: DiagramResult,
): DiagramToolDetails {
  const outputs = outputsFor(result);
  return {
    language: "d2",
    ...(result.title === undefined ? {} : { title: result.title }),
    profile: result.profile,
    requested: parameters.render ?? "auto",
    renderedAs: result.display.kind,
    ...(result.image === undefined ? {} : { image: result.image }),
    textPreview: result.display.content,
    source: result.source,
    ...(result.diagnostics.length === 0 ? {} : { diagnostics: result.diagnostics }),
    sourceHash: result.sourceHash,
    lineCount: result.lineCount,
    widthCells: result.widthCells,
    ...(result.d2Version === undefined ? {} : { d2Version: result.d2Version }),
    ...(outputs === undefined ? {} : { outputs }),
    ...(result.notes.length === 0 ? {} : { notes: result.notes }),
  };
}

function pathsFor(details: DiagramToolDetails): readonly string[] {
  return Object.entries(details.outputs ?? {})
    .filter(([key]) => key !== "location")
    .map(([, path]) => path);
}

function expandedLines(details: DiagramToolDetails, displayedAs: DisplayedAs): readonly string[] {
  const version = details.d2Version === undefined ? "" : `, D2 ${details.d2Version}`;
  const selection =
    details.requested === "auto" ? "Default view Unicode" : `Requested ${details.requested}`;
  const lines = [
    `${selection}; shown as ${DRAWN[displayedAs]}, profile ${details.profile}${version}`,
    ...pathsFor(details),
    ...(details.diagnostics ?? []).map(formatDiagnostic),
  ];
  return displayedAs === "source" ? lines : [...lines, "", details.source];
}

export function displayView(details: DiagramToolDetails): DiagramResultView {
  return {
    requested: details.requested,
    display: { format: details.renderedAs, content: details.textPreview },
    widthCells: details.widthCells,
    image: details.image,
    title: details.title,
    notes: details.notes ?? [],
    details: (displayedAs) => expandedLines(details, displayedAs),
  };
}
