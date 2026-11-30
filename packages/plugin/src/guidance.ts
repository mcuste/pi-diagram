import { textAsset } from "./assets.js";

const guidance = textAsset(new URL("./guidance.md", import.meta.url), "Diagram guidance");

/** Pi hands over one prompt string; Oh My Pi hands over ordered blocks. */
type HostSystemPrompt = string | readonly string[];

interface AgentStartEvent {
  readonly systemPrompt?: HostSystemPrompt;
  /** Only Pi reports what it built the prompt from. */
  readonly systemPromptOptions?: { readonly selectedTools?: readonly string[] };
}

interface AgentStartResult {
  readonly systemPrompt: HostSystemPrompt;
}

interface HostContext {
  readonly mode?: string;
  readonly hasUI?: boolean;
}

export interface GuidanceExtensionApi {
  on?(
    event: "before_agent_start",
    handler: (event: AgentStartEvent, context: HostContext) => AgentStartResult | undefined,
  ): void;
}

export async function registerDiagramGuidance(pi: GuidanceExtensionApi): Promise<void> {
  await guidance.prime();
  pi.on?.("before_agent_start", (event, context) => {
    const interactive = context?.mode === undefined ? context?.hasUI : context.mode === "tui";
    return withGuidance(event, interactive ? terminalColumns() : undefined);
  });
}

function terminalColumns(): number | undefined {
  for (const stream of [process.stdout, process.stderr]) {
    if (stream.isTTY && Number.isSafeInteger(stream.columns) && stream.columns > 0) {
      return stream.columns;
    }
  }
  return undefined;
}

/**
 * The hook replaces the prompt, so returning the guidance alone would drop everything the host
 * built. A prompt that cannot be read is left as it is.
 */
export function withGuidance(
  event: AgentStartEvent,
  columns?: number,
): AgentStartResult | undefined {
  const prompt = event.systemPrompt;
  if (!toolActive(event)) {
    return undefined;
  }
  const text = guidance.read();
  const widthHint =
    columns === undefined
      ? undefined
      : `The terminal pane is ${columns} columns wide. Leave room for tool borders. Use short labels and stack nodes vertically when a horizontal layout would wrap.`;
  if (typeof prompt === "string") {
    return prompt === "" || prompt.includes(text)
      ? undefined
      : { systemPrompt: [prompt, text, ...(widthHint ? [widthHint] : [])].join("\n\n") };
  }
  if (!Array.isArray(prompt) || prompt.length === 0 || prompt.includes(text)) {
    return undefined;
  }
  return { systemPrompt: [...prompt, text, ...(widthHint ? [widthHint] : [])] };
}

/** Telling the model to draw with a tool the user turned off would waste a turn. */
function toolActive(event: AgentStartEvent): boolean {
  const tools = event.systemPromptOptions?.selectedTools;
  return tools === undefined || tools.includes("diagram");
}
