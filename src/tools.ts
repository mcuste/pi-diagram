import { readFile } from "node:fs/promises";
import type { Static, TSchema } from "typebox";

import { DEFAULT_PROFILE } from "./d2/profiles.js";
import { D2Cli, type D2Renderer } from "./d2/runner.js";
import type { Component, DiagramCallView, DisplayTheme } from "./display/contracts.js";
import { isOmpRenderContext, ompDisplay, updateOmpDiagramOverlay } from "./display/omp.js";
import { piDisplay } from "./display/pi.js";
import { primeDisplay } from "./display/shared.js";
import { ResvgRasterizer, type SvgRasterizer } from "./raster.js";
import { renderDiagram } from "./render.js";
import { removeTerminalControls } from "./terminal.js";
import { approvalDetails, approvalFor } from "./tool/approval.js";
import { contentFor, type DiagramToolDetails, detailsFor, displayView } from "./tool/presenter.js";
import {
  DiagramParameters,
  type DiagramParameters as DiagramParametersType,
} from "./tool/schema.js";

let diagramDescription: string | undefined;
let diagramDescriptionLoading: Promise<void> | undefined;

export function primeDiagramDescription(): Promise<void> {
  diagramDescriptionLoading ??= readFile(
    new URL("./tool-description.md", import.meta.url),
    "utf8",
  ).then((source) => {
    diagramDescription = source.trimEnd();
    if (diagramDescription === "") {
      throw new Error("Diagram tool description is empty.");
    }
  });
  return diagramDescriptionLoading;
}

interface TextContent {
  readonly type: "text";
  readonly text: string;
}

interface ToolResult<TDetails> {
  readonly content: readonly TextContent[];
  readonly details: TDetails;
}

interface ToolContext {
  readonly cwd: string;
  /** Pi identifies TUI mode directly; OMP exposes the same fact as `hasUI`. */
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
  /** Throwing here is the host's signal to render the result its own way. */
  readonly renderResult?: (
    result: { readonly content: readonly TextContent[]; readonly details: TDetails },
    options: { readonly expanded: boolean; readonly isPartial: boolean },
    theme: DisplayTheme,
    context?: unknown,
  ) => Component;
  execute(
    toolCallId: string,
    parameters: Static<TParameters>,
    signal: AbortSignal | undefined,
    onUpdate: unknown,
    context: ToolContext,
  ): Promise<ToolResult<TDetails>>;
}

export interface DiagramExtensionApi {
  registerTool<TParameters extends TSchema, TDetails>(
    definition: ToolDefinition<TParameters, TDetails>,
  ): void;
}

export interface DiagramExtensionDependencies {
  readonly renderer?: D2Renderer;
  readonly rasterizer?: SvgRasterizer;
}

/** The waiting row names the diagram and the policy, never the source. */
function callView(args: Partial<DiagramParametersType>): DiagramCallView {
  const title = typeof args.title === "string" ? removeTerminalControls(args.title).trim() : "";
  const source = typeof args.source === "string" ? args.source : "";
  const lines = source.split("\n").filter((line) => line.trim().length > 0).length;
  const save =
    typeof args.save === "object" && args.save !== null && !Array.isArray(args.save)
      ? args.save
      : undefined;
  const saveDirectory =
    typeof save?.dir === "string" ? removeTerminalControls(save.dir) : undefined;
  const profile =
    typeof args.profile === "string" ? removeTerminalControls(args.profile) : DEFAULT_PROFILE.name;
  return {
    subject: title === "" ? `${lines} line${lines === 1 ? "" : "s"}` : `"${title}"`,
    profile,
    saveDirectory,
  };
}

export function registerDiagramTools(
  pi: DiagramExtensionApi,
  dependencies: DiagramExtensionDependencies = {},
): void {
  const description = diagramDescription;
  if (description === undefined) {
    throw new Error("Diagram tool description has not loaded.");
  }
  const renderer = dependencies.renderer ?? new D2Cli();
  const rasterizer = dependencies.rasterizer ?? new ResvgRasterizer();
  const display = primeDisplay();

  pi.registerTool<typeof DiagramParameters, DiagramToolDetails>({
    name: "diagram",
    label: "Diagram",
    description,
    parameters: DiagramParameters,
    approval: approvalFor,
    formatApprovalDetails: approvalDetails,
    loadMode: "discoverable",
    concurrency: "shared",
    executionMode: "parallel",
    renderCall(args, themeOrOptions, ompTheme) {
      const theme =
        ompTheme ??
        (typeof themeOrOptions === "object" &&
        themeOrOptions !== null &&
        typeof Reflect.get(themeOrOptions, "fg") === "function"
          ? (themeOrOptions as DisplayTheme)
          : undefined);
      if (theme === undefined) {
        throw new Error("The host did not provide a display theme.");
      }
      const display = ompTheme === undefined ? piDisplay : ompDisplay;
      return display.renderCall(callView(args), theme);
    },
    async execute(_toolCallId, parameters, signal, _onUpdate, context) {
      const hasTui = context.mode === "tui" || context.hasUI === true;
      if (hasTui) {
        await display;
      }
      const drawnHere = context.mode === "tui";
      const rendering = await renderDiagram(
        {
          source: parameters.source,
          title: parameters.title,
          profile: parameters.profile,
          render: parameters.render,
          formats: parameters.formats,
          save: parameters.save,
          cwd: context.cwd,
          signal,
        },
        renderer,
        rasterizer,
      );
      updateOmpDiagramOverlay(
        context,
        { image: rendering.image, title: rendering.title },
        (parameters.render ?? "auto") === "auto",
      );
      return {
        content: [{ type: "text", text: contentFor(rendering, drawnHere) }],
        details: detailsFor(parameters, rendering),
      };
    },
    renderResult(result, options, theme, context) {
      const details = result.details;
      const view = displayView(details);
      if (isOmpRenderContext(context)) {
        const displayContext = ompDisplay.resolveContext(details, options, context);
        return ompDisplay.renderResult(view, options, theme, displayContext);
      }
      const displayContext = piDisplay.resolveContext(details, options, context);
      return piDisplay.renderResult(view, options, theme, displayContext);
    },
  });
}
