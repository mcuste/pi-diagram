import { type Static, Type } from "typebox";
import { PROFILE_NAMES } from "../d2/profiles.js";

const MAX_SOURCE_LENGTH = 20_000;
const MAX_TITLE_LENGTH = 120;
const MAX_PATH_LENGTH = 255;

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

const DiagramProfile = Type.Union(
  PROFILE_NAMES.map((name) => Type.Literal(name)),
  {
    description:
      "What the diagram is for. The harness maps this to theme and spacing; the model does not choose them.",
  },
);

export const DiagramRender = Type.Union(
  [Type.Literal("auto"), Type.Literal("image"), Type.Literal("unicode"), Type.Literal("source")],
  {
    description:
      "`auto` prepares complete Unicode and PNG views. Ctrl+O replaces Unicode in Pi or opens OMP's latest PNG in a fullscreen overlay. Explicit modes override the display for this call.",
  },
);

const DiagramFormat = Type.Union([
  Type.Literal("source"),
  Type.Literal("svg"),
  Type.Literal("png"),
  Type.Literal("txt"),
]);

const DiagramFormats = Type.Array(DiagramFormat, {
  minItems: 1,
  uniqueItems: true,
  description:
    "Artifacts to write and return. Defaults to editable source and SVG; use SVG in documents.",
});

const DiagramSave = Type.Object(
  {
    dir: Type.String({
      minLength: 1,
      maxLength: MAX_PATH_LENGTH,
      description:
        "Directory inside the workspace to copy the files into. There is no default: name where diagrams belong in this repository.",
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
      "Copy the files into the repository. Use it only when the user asked to keep the diagram.",
  },
);

export const DiagramParameters = Type.Object(
  {
    source: DiagramSource,
    title: Type.Optional(DiagramTitle),
    profile: Type.Optional(DiagramProfile),
    render: Type.Optional(DiagramRender),
    formats: Type.Optional(DiagramFormats),
    save: Type.Optional(DiagramSave),
  },
  { additionalProperties: false },
);

export type DiagramParameters = Static<typeof DiagramParameters>;
