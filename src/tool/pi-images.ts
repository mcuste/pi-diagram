interface Message {
  readonly role: string;
  readonly toolName?: string;
  readonly details?: { readonly language?: string };
  readonly content?: readonly { readonly type: string }[];
}

interface TurnEnd {
  readonly entries: readonly unknown[];
  readonly toolResultEntryIds?: readonly string[];
  readonly context: {
    readonly contextEntries: readonly {
      readonly sourceEntry: { readonly id: string };
      readonly messages: readonly Message[];
    }[];
  };
}

export interface PiImageHooks {
  on?(event: "turn_end", handler: typeof editTurn): unknown;
  on?(event: "context", handler: typeof filterContext): unknown;
}

function hasDiagramImage(message: Message): boolean {
  return (
    message.role === "toolResult" &&
    message.toolName === "diagram" &&
    message.details?.language === "d2" &&
    message.content?.some((block) => block.type === "image") === true
  );
}

function withoutImage(message: Message) {
  return { content: message.content?.filter((block) => block.type !== "image") };
}

function editTurn(event: TurnEnd) {
  if (!event.toolResultEntryIds?.length) return;
  const targets = new Set(event.toolResultEntryIds);
  const edits = [];
  // Read the current projection so an earlier extension's edits are preserved.
  for (const { sourceEntry, messages } of event.context.contextEntries) {
    if (!targets.has(sourceEntry.id)) continue;
    const result = messages.find(hasDiagramImage);
    if (result)
      edits.push({
        type: "context_edit",
        targetId: sourceEntry.id,
        replacement: withoutImage(result),
      });
  }
  if (edits.length) return { entries: [...event.entries, ...edits] };
}

// A session can stop after the raw result is saved but before turn_end commits its edit.
function filterContext({ messages }: { messages: readonly Message[] }) {
  if (!messages.some(hasDiagramImage)) return;
  return {
    messages: messages.map((message) =>
      hasDiagramImage(message) ? { ...message, ...withoutImage(message) } : message,
    ),
  };
}

export function registerPiImages(pi: PiImageHooks): boolean {
  if (!pi.on || typeof pi.on("turn_end", editTurn) !== "function") return false;
  pi.on("context", filterContext);
  return true;
}
