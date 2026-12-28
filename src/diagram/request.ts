import {
  type ArtifactNames,
  type ArtifactTarget,
  parseArtifactNames,
  parseArtifactTarget,
} from "../artifacts.js";
import { DiagramSourceError, describeInvalidValue } from "../d2/diagnostics.js";
import { parseProfile, type RenderProfile } from "../d2/profiles.js";
import {
  type D2Source,
  type ParsedD2Source,
  parseD2Source,
  parseTitle,
  type SafeTitle,
} from "../d2/source.js";

/** D2's beta text renderer must fail rather than substitute another drawing. */
export type RequestedDisplay = "unicode" | "source";

export interface DiagramPlan {
  readonly parsedSource: ParsedD2Source;
  readonly source: D2Source;
  readonly title: SafeTitle | undefined;
  readonly profile: RenderProfile;
  readonly requestedDisplay: RequestedDisplay;
  readonly names: ArtifactNames | undefined;
  readonly target: ArtifactTarget | undefined;
  readonly signal: AbortSignal | undefined;
}

const REQUEST_KEYS: Readonly<Record<string, true>> = {
  source: true,
  title: true,
  profile: true,
  render: true,
  formats: true,
  save: true,
  cwd: true,
  signal: true,
};

/** Every request prepares Unicode, SVG, and PNG. */
export function parseRequestedDisplay(requested: unknown): RequestedDisplay {
  switch (requested) {
    case undefined:
    case "auto":
    case "image":
    case "unicode":
      return "unicode";
    case "source":
      return "source";
    default:
      throw new DiagramSourceError("Unsupported render mode.", [
        {
          code: "D2_SOURCE",
          message: `${describeInvalidValue(requested)} is not a render mode.`,
          hint: "Use auto, image, unicode, or source.",
        },
      ]);
  }
}

function parseSignal(raw: unknown): AbortSignal | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw instanceof AbortSignal) {
    return raw;
  }
  throw new DiagramSourceError("Diagram cancellation signal is not usable.", [
    { code: "D2_SOURCE", message: `Received ${describeInvalidValue(raw)}.` },
  ]);
}

/** Converts every host-facing field before D2 starts or a path is resolved. */
export async function parseDiagramPlan(request: unknown): Promise<DiagramPlan> {
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    throw new DiagramSourceError("Diagram request must be an object.", [
      { code: "D2_SOURCE", message: `Received ${describeInvalidValue(request)}.` },
    ]);
  }
  const unexpected = Object.keys(request).find((key) => REQUEST_KEYS[key] !== true);
  if (unexpected !== undefined) {
    throw new DiagramSourceError("Diagram request has an unsupported field.", [
      { code: "D2_SOURCE", message: `${describeInvalidValue(unexpected)} is not supported.` },
    ]);
  }
  const read = (key: string): unknown =>
    Object.hasOwn(request, key) ? Reflect.get(request, key) : undefined;

  const parsedSource = parseD2Source(read("source"));
  const title = parseTitle(read("title"));
  const names =
    read("save") !== undefined || read("formats") !== undefined
      ? parseArtifactNames(
          { formats: read("formats"), save: read("save") },
          { title, hash: parsedSource.hash },
        )
      : undefined;
  return {
    parsedSource,
    source: parsedSource.source,
    title,
    profile: parseProfile(read("profile")),
    requestedDisplay: parseRequestedDisplay(read("render")),
    names,
    target: names === undefined ? undefined : await parseArtifactTarget(read("cwd"), names),
    signal: parseSignal(read("signal")),
  };
}
