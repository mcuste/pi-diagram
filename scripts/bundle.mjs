import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const plugin = new URL("../packages/plugin/", import.meta.url);
const piTui = "@earendil-works/pi-tui";
const ompTui = "@oh-my-pi/pi-tui";

await Promise.all(
  [
    { entry: "extension", tui: piTui },
    { entry: "extension-omp", tui: ompTui, alias: { [piTui]: ompTui } },
  ].map(({ entry, tui, alias }) =>
    build({
      entryPoints: [fileURLToPath(new URL("src/index.ts", plugin))],
      outfile: fileURLToPath(new URL(`dist/${entry}.js`, plugin)),
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      sourcemap: true,
      alias,
      external: ["@resvg/resvg-js", "@xmldom/xmldom", "typebox", "woff2-codec", tui],
      logLevel: "warning",
    }),
  ),
);
