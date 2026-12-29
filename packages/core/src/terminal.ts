export interface TerminalControl {
  readonly offset: number;
  readonly codePoint: number;
}

const CONTROLS = /\p{Cc}/gu;

/** Control characters can change terminal state instead of showing text. */
export function findTerminalControl(
  text: string,
  allowLineFeed = false,
  allowTab = false,
): TerminalControl | undefined {
  for (const match of text.matchAll(CONTROLS)) {
    const character = match[0];
    if ((allowLineFeed && character === "\n") || (allowTab && character === "\t")) {
      continue;
    }
    return { offset: match.index, codePoint: character.codePointAt(0) ?? 0 };
  }
  return undefined;
}

/** Removes controls from diagnostics and other text emitted by external programs. */
export function removeTerminalControls(text: string, allowLineFeed = false): string {
  return text.replace(CONTROLS, (character) =>
    allowLineFeed && character === "\n" ? character : "",
  );
}

/** A space keeps words apart where a control character separated them. */
export function blankTerminalControls(text: string): string {
  return text.replace(CONTROLS, " ");
}

/** Returns a terminal-safe Error message, or `unknown error`. */
export function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? removeTerminalControls(error.message) : "unknown error";
}

export function describeCodePoint(codePoint: number): string {
  return `U+${codePoint.toString(16).padStart(4, "0").toUpperCase()}`;
}

export function lineWidthCells(line: string): number {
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
