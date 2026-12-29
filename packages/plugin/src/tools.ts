import {
  ARTIFACT_FORMATS,
  type Diagnostic,
  formatDiagnostic,
  isRecord,
  MAX_DIRECTORY_LENGTH,
  ownValue,
  parseArtifactNames,
  removeTerminalControls,
  type StoredPng,
  workspacePaths,
} from "@mcuste/pi-diagram-core";
import {
  D2Cli,
  type D2Renderer,
  DEFAULT_PROFILE,
  type DiagramRendering,
  MAX_TITLE_LENGTH,
  PROFILE_NAMES,
  type ProfileName,
  RENDER_MODES,
  type Representation,
  ResvgRasterizer,
  renderDiagram,
  type SvgRasterizer,
} from "@mcuste/pi-diagram-d2";
import {
  type Component,
  type DiagramCallView,
  DiagramPreview,
  type DiagramResultView,
  type DisplayedAs,
  type DisplayTheme,
  piDisplay,
  primeDisplay,
  readPng,
  renderOmpResult,
  TextComponent,
} from "@mcuste/pi-diagram-display";
import { type Static, type TLiteral, type TSchema, type TUnion, Type } from "typebox";
import { textAsset } from "./assets.js";
import { type PiImageHooks, registerPiImages } from "./pi-images.js";

/**
 * Capped well below what D2 can parse: a diagram that reads clearly in a terminal is a few dozen
 * lines, and a larger one usually means the model is dumping a whole codebase.
 */
const MAX_SOURCE_LENGTH = 20_000;

const description = textAsset(
  new URL("./tool-description.md", import.meta.url),
  "Diagram tool description",
);

export function primeDiagramDescription(): Promise<void> {
  return description.prime();
}

const DiagramSource = Type.String({
  minLength: 1,
  maxLength: MAX_SOURCE_LENGTH,
  description: "Diagram source in D2. Imports, local images, and remote icons are rejected.",
});

const DiagramTitle = Type.String({
  minLength: 1,
  maxLength: MAX_TITLE_LENGTH,
  description: "Short label shown with the diagram and used to name saved artifacts.",
});

/** A tuple of literals, not an array: TypeBox only keeps the names when it can walk the members. */
type LiteralUnion<TNames extends readonly string[]> = TUnion<{
  -readonly [Index in keyof TNames]: TLiteral<TNames[Index]>;
}>;

/** Builds the schema from the same list the parser checks against, so the two cannot disagree. */
function literalUnion<const TNames extends readonly string[]>(
  names: TNames,
  options?: { readonly description: string },
): LiteralUnion<TNames> {
  return Type.Union(
    names.map((name) => Type.Literal(name)),
    options,
  ) as LiteralUnion<TNames>;
}

const DiagramProfile = literalUnion(PROFILE_NAMES, {
  description:
    "What the diagram is for. The harness maps this to theme and spacing; the model does not choose them.",
});

const DiagramRender = literalUnion(RENDER_MODES, {
  description:
    "`auto` shows Unicode with a PNG link. Ctrl+O previews the latest PNG in Pi and OMP. Explicit modes override the display for this call.",
});

const DiagramFormat = literalUnion(ARTIFACT_FORMATS);

const DiagramFormats = Type.Array(DiagramFormat, {
  minItems: 1,
  uniqueItems: true,
  description:
    "Omit for previews, including PNG previews. Only specify formats for requested file exports.",
});

const DiagramSave = Type.Object(
  {
    dir: Type.String({
      minLength: 1,
      maxLength: MAX_DIRECTORY_LENGTH,
      description:
        "Destination for an explicitly requested workspace export. Never use the workspace as temporary storage.",
    }),
    basename: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: MAX_TITLE_LENGTH,
        description: "Stable file name stem, without an extension. Defaults to the title.",
      }),
    ),
  },
  {
    additionalProperties: false,
    description:
      "Omit for previews. Only copy files into the repository if the user explicitly asked to save them there.",
  },
);

const DiagramParameters = Type.Object(
  {
    source: DiagramSource,
    title: Type.Optional(DiagramTitle),
    profile: Type.Optional(DiagramProfile),
    render: Type.Optional(DiagramRender),
    formats: Type.Optional(
      Type.Union([Type.Null(), DiagramFormats], {
        description: "Use null for previews. Only request files for explicit exports.",
      }),
    ),
    save: Type.Optional(
      Type.Union([Type.Null(), DiagramSave], {
        description:
          "Use null for diagrams, previews and PNG links. A directory requests a workspace write.",
      }),
    ),
  },
  { additionalProperties: false },
);

type DiagramParameters = Static<typeof DiagramParameters>;

/**
 * `content` goes to the model and `details` only to the screen, so the diagram travels in
 * `details` whenever this package draws the row itself.
 */
interface DiagramToolDetails {
  readonly language: "d2";
  readonly title?: string;
  readonly profile: ProfileName;
  readonly requested: Static<typeof DiagramRender>;
  readonly renderedAs: Representation;
  readonly image?: StoredPng;
  /** The diagram as text, for the renderer and as the fallback for an image. */
  readonly textPreview: string;
  /** The D2 source, shown in the expanded row. */
  readonly source: string;
  readonly diagnostics?: readonly Diagnostic[];
  readonly sourceHash: string;
  readonly lineCount: number;
  readonly widthCells: number;
  readonly d2Version?: string;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly notes?: readonly string[];
}

interface TextContent {
  readonly type: "text";
  readonly text: string;
}

interface ImageContent {
  readonly type: "image";
  readonly mimeType: "image/png";
  readonly data: string;
}

interface ToolResult<TDetails> {
  readonly content: readonly (TextContent | ImageContent)[];
  readonly details: TDetails;
}

interface ToolContext {
  readonly cwd: string;
  readonly sessionManager?: { readonly buildSessionProjection?: unknown };
  readonly mode?: "tui" | "rpc" | "json" | "print";
  readonly hasUI?: boolean;
  readonly ui?: {
    confirm(title: string, message: string): Promise<boolean>;
  };
}

type ToolTier = "read" | "write" | "exec";

type ToolApprovalDecision =
  | ToolTier
  | {
      readonly tier: ToolTier;
      readonly reason?: string;
      readonly policy?: "allow" | "deny" | "prompt";
    };

interface ToolDefinition<TParameters extends TSchema, TDetails> {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly parameters: TParameters;
  readonly approval: ToolApprovalDecision | ((args: unknown) => ToolApprovalDecision);
  readonly loadMode: "essential" | "discoverable";
  readonly concurrency?:
    | "shared"
    | "exclusive"
    | ((args: Partial<Static<TParameters>>) => "shared" | "exclusive");
  readonly executionMode?: "sequential" | "parallel";
  readonly formatApprovalDetails?: (args: unknown) => string | readonly string[] | undefined;
  /** Pi passes the theme second; OMP passes render options before it. */
  readonly renderCall?: (
    args: Partial<Static<TParameters>>,
    themeOrOptions: DisplayTheme | unknown,
    theme?: DisplayTheme,
  ) => Component;
  readonly renderResult?: (
    result: {
      readonly content: readonly (TextContent | ImageContent)[];
      readonly details?: TDetails;
    },
    options: { readonly expanded: boolean; readonly isPartial: boolean },
    theme: DisplayTheme,
    context?: unknown,
  ) => unknown;
  execute(
    toolCallId: string,
    parameters: Static<TParameters>,
    signal: AbortSignal | undefined,
    onUpdate: unknown,
    context: ToolContext,
  ): Promise<ToolResult<TDetails>>;
}

export interface DiagramExtensionApi extends PiImageHooks {
  registerTool<TParameters extends TSchema, TDetails>(
    definition: ToolDefinition<TParameters, TDetails>,
  ): void;
}

export interface DiagramExtensionDependencies {
  readonly renderer?: D2Renderer;
  readonly rasterizer?: SvgRasterizer;
}

/** Strict tool clients can require every field, including optional export settings. */
function approvalFor(args: unknown): ToolApprovalDecision {
  return hasSave(args) ? "write" : "read";
}

/** Names the repository files at stake, so approving is a decision about specific paths. */
function approvalDetails(args: unknown): readonly string[] | undefined {
  if (!hasSave(args)) {
    return undefined;
  }
  const save = readSave(args);
  if (save === undefined) {
    return ["Writes diagram artifacts into the repository"];
  }
  try {
    const title = ownValue(args, "title");
    const names = parseArtifactNames(
      { formats: ownValue(args, "formats") ?? undefined, save },
      { title: typeof title === "string" ? title : undefined, hash: "" },
    );
    return workspacePaths(names).map((path) => `Writes ${path}`);
  } catch {
    return typeof save.dir === "string"
      ? [`Writes diagram artifacts into ${removeTerminalControls(save.dir)}`]
      : ["Writes diagram artifacts into the repository"];
  }
}

function readSave(args: unknown): Record<string, unknown> | undefined {
  const save = isRecord(args) ? ownValue(args, "save") : undefined;
  return isRecord(save) ? save : undefined;
}

function hasSave(args: unknown): args is Record<string, unknown> {
  return isRecord(args) && Object.hasOwn(args, "save") && args.save !== null;
}

function isTheme(value: unknown): value is DisplayTheme {
  return isRecord(value) && typeof value.fg === "function";
}

/** The waiting row names the diagram and the policy, never the source. */
function callView(args: Partial<DiagramParameters>): DiagramCallView {
  const title = typeof args.title === "string" ? removeTerminalControls(args.title).trim() : "";
  const source = typeof args.source === "string" ? args.source : "";
  const lines = source.split("\n").filter((line) => line.trim().length > 0).length;
  const directory = readSave(args)?.dir;
  const saveDirectory =
    typeof directory === "string" ? removeTerminalControls(directory) : undefined;
  const profile =
    typeof args.profile === "string" ? removeTerminalControls(args.profile) : DEFAULT_PROFILE.name;
  return {
    subject: title === "" ? `${lines} line${lines === 1 ? "" : "s"}` : `"${title}"`,
    profile,
    saveDirectory,
  };
}

const DRAWN: Readonly<Record<DisplayedAs, string>> = {
  image: "an image",
  unicode: "box drawing",
  source: "D2 source",
};

/** Prevents the model from redrawing a diagram omitted from its context. */
function contentFor(rendering: DiagramRendering, drawnHere: boolean, imageOnly = false): string {
  const paths = rendering.saved.map((artifact) => artifact.path).join(", ");
  const saved =
    rendering.saved.length === 0
      ? undefined
      : rendering.saved[0]?.location === "workspace"
        ? `saved in the repository: ${paths}`
        : `saved outside the repository: ${paths}`;
  const blocks = drawnHere
    ? [summaryFor(rendering)]
    : imageOnly
      ? [rendering.title ?? "Diagram"]
      : [rendering.title, rendering.display.content];
  return [...blocks, saved, ...rendering.notes.map((note) => `note: ${note}`)]
    .filter((block): block is string => Boolean(block))
    .join("\n\n");
}

function summaryFor(rendering: DiagramRendering): string {
  const named = rendering.title === undefined ? "the diagram" : `"${rendering.title}"`;
  return `Drew ${named}. It is on the user's screen, so it is not repeated here.`;
}

function outputsFor(rendering: DiagramRendering): Readonly<Record<string, string>> | undefined {
  if (rendering.saved.length === 0) {
    return undefined;
  }
  const keys = {
    source: "sourcePath",
    svg: "svgPath",
    png: "pngPath",
    txt: "textPath",
  } as const;
  return {
    location: rendering.saved[0]?.location ?? "temp",
    ...Object.fromEntries(
      rendering.saved.map((artifact) => [keys[artifact.format], artifact.path]),
    ),
  };
}

function detailsFor(
  parameters: DiagramParameters,
  rendering: DiagramRendering,
): DiagramToolDetails {
  const outputs = outputsFor(rendering);
  return {
    language: "d2",
    ...(rendering.title === undefined ? {} : { title: rendering.title }),
    profile: rendering.profile,
    requested: parameters.render ?? "auto",
    renderedAs: rendering.display.kind,
    ...(rendering.image === undefined ? {} : { image: rendering.image }),
    textPreview: rendering.display.content,
    source: rendering.source,
    ...(rendering.diagnostics.length === 0 ? {} : { diagnostics: rendering.diagnostics }),
    sourceHash: rendering.sourceHash,
    lineCount: rendering.lineCount,
    widthCells: rendering.widthCells,
    ...(rendering.d2Version === undefined ? {} : { d2Version: rendering.d2Version }),
    ...(outputs === undefined ? {} : { outputs }),
    ...(rendering.notes.length === 0 ? {} : { notes: rendering.notes }),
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

function displayView(details: DiagramToolDetails, preview: DiagramPreview): DiagramResultView {
  return {
    requested: details.requested,
    openImage: preview.openImage,
    widthCells: details.widthCells,
    display: { format: details.renderedAs, content: details.textPreview },
    image: details.image,
    title: details.title,
    notes: details.notes ?? [],
    details: (displayedAs) => expandedLines(details, displayedAs),
  };
}

export function registerDiagramTools(
  pi: DiagramExtensionApi,
  dependencies: DiagramExtensionDependencies = {},
): void {
  const text = description.read();
  const renderer = dependencies.renderer ?? new D2Cli();
  const rasterizer = dependencies.rasterizer ?? new ResvgRasterizer();
  const display = primeDisplay();
  const preview = new DiagramPreview();
  const piImages = registerPiImages(pi);

  pi.registerTool<typeof DiagramParameters, DiagramToolDetails>({
    name: "diagram",
    label: "Diagram",
    description: text,
    parameters: DiagramParameters,
    approval: approvalFor,
    formatApprovalDetails: approvalDetails,
    loadMode: "essential",
    concurrency: "shared",
    executionMode: "parallel",
    renderCall(args, themeOrOptions, ompTheme) {
      const theme = ompTheme ?? (isTheme(themeOrOptions) ? themeOrOptions : undefined);
      if (theme === undefined) {
        throw new Error("The host did not provide a display theme.");
      }
      return piDisplay.renderCall(callView(args), theme);
    },
    async execute(_toolCallId, parameters, signal, _onUpdate, context) {
      const hasTui =
        context.mode === "tui" || (context.mode === undefined && context.hasUI === true);
      if (hasTui) {
        await display;
      }
      const drawnHere = context.mode === "tui";
      const writes = hasTui ? approvalDetails(parameters) : undefined;
      const previewOnly =
        writes !== undefined &&
        (await context.ui?.confirm?.(
          "Save diagram files to the workspace?",
          `${writes.join("\n")}\nChoose No for a preview only.`,
        )) !== true;
      const rendering = await renderDiagram(
        {
          source: parameters.source,
          title: parameters.title,
          profile: parameters.profile,
          render: parameters.render,
          formats: previewOnly ? undefined : (parameters.formats ?? undefined),
          save: previewOnly ? undefined : (parameters.save ?? undefined),
          cwd: context.cwd,
          signal,
        },
        renderer,
        rasterizer,
      );
      const details = detailsFor(parameters, rendering);
      if (hasTui) {
        await preview.update(context, displayView(details, preview));
      }
      const attach =
        piImages &&
        typeof context.sessionManager?.buildSessionProjection === "function" &&
        (context.mode === "rpc" || context.mode === "json" || context.mode === "print") &&
        (details.requested === "auto" || details.requested === "image") &&
        rendering.image;
      const content: (TextContent | ImageContent)[] = [
        {
          type: "text",
          text:
            contentFor(rendering, drawnHere, !!attach && details.requested === "image") +
            (previewOnly
              ? "\nPreview only. No workspace files were written. Do not retry the save or run cleanup."
              : ""),
        },
      ];
      if (attach)
        content.push({
          type: "image",
          mimeType: "image/png",
          data: readPng(attach).toString("base64"),
        });
      return { content, details };
    },
    renderResult(result, options, theme, context) {
      const details = result.details;
      if (details?.language !== "d2") {
        const message =
          result.content.find((block) => block.type === "text")?.text || "Diagram unavailable.";
        return preview.native
          ? preview.native.jsx("text", { spans: [{ t: message }] })
          : new TextComponent(message);
      }
      const view = displayView(details, preview);
      if (preview.native) return renderOmpResult(preview.native, view);
      const displayContext = piDisplay.resolveContext(details, options, context);
      return piDisplay.renderResult(view, options, theme, displayContext);
    },
  });
}
