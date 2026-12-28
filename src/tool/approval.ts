import { previewArtifactNames, workspacePaths } from "../artifacts.js";
import { removeTerminalControls } from "../terminal.js";

/** Only `save` reaches the repository. Its presence is write intent even when malformed. */
export function approvalFor(args: unknown): "read" | "write" {
  return hasSave(args) ? "write" : "read";
}

/** Names the repository files at stake without requiring validated diagram source. */
export function approvalDetails(args: unknown): readonly string[] | undefined {
  if (!hasSave(args)) {
    return undefined;
  }
  const save = readSave(args);
  if (save === undefined) {
    return ["Writes diagram artifacts into the repository"];
  }
  const read = (key: string): unknown =>
    typeof args === "object" && args !== null ? Reflect.get(args, key) : undefined;
  try {
    const title = read("title");
    const names = previewArtifactNames(
      { formats: read("formats"), save },
      typeof title === "string" ? title : undefined,
    );
    return workspacePaths(names).map((path) => `Writes ${path}`);
  } catch {
    return typeof save.dir === "string"
      ? [`Writes diagram artifacts into ${removeTerminalControls(save.dir)}`]
      : ["Writes diagram artifacts into the repository"];
  }
}

function readSave(args: unknown): Record<string, unknown> | undefined {
  if (typeof args !== "object" || args === null) {
    return undefined;
  }
  const save = Reflect.get(args, "save");
  return typeof save === "object" && save !== null && !Array.isArray(save)
    ? (save as Record<string, unknown>)
    : undefined;
}

function hasSave(args: unknown): boolean {
  return typeof args === "object" && args !== null && Object.hasOwn(args, "save");
}
