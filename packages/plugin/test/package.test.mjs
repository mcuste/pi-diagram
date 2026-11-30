import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repositoryRoot = dirname(dirname(packageRoot));
const readManifest = async (directory) =>
  JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
const manifest = await readManifest(packageRoot);
const rootManifest = await readManifest(repositoryRoot);

const HOST_ENTRIES = { pi: "./dist/extension.js", omp: "./dist/extension-omp.js" };
const WORKSPACE_PACKAGES = ["core", "d2", "display", "plugin"];

test("both hosts declare their published entry point", async () => {
  for (const [key, entry] of Object.entries(HOST_ENTRIES)) {
    assert.deepEqual(manifest[key]?.extensions, [entry], `${key}.extensions`);
    assert.ok(manifest.files.includes(entry.slice(2)), entry);
    await access(join(packageRoot, entry));
  }
});

test("the repository root points hosts installing from git at the same entry point", async () => {
  for (const [key, entry] of Object.entries(HOST_ENTRIES)) {
    const workspaceEntry = `./packages/plugin/${entry.slice(2)}`;
    assert.deepEqual(rootManifest[key]?.extensions, [workspaceEntry], `root ${key}.extensions`);
    await access(join(repositoryRoot, workspaceEntry));
  }
});

test("the published package ships the declared entry point", () => {
  assert.equal(manifest.exports, "./dist/extension.js");
  assert.ok(!manifest.files.includes("dist"));
  for (const asset of ["dist/guidance.md", "dist/tool-description.md"]) {
    assert.ok(manifest.files.includes(asset), asset);
  }
});

test("each bundle imports only its dependencies, host TUI, and Node built-ins", async () => {
  for (const [host, entry] of Object.entries(HOST_ENTRIES)) {
    const bundle = await readFile(join(packageRoot, entry), "utf8");
    const specifiers = new Set(
      [...bundle.matchAll(/^import\s.*?\sfrom\s"([^"]+)"|import\("([^"]+)"\)/gmu)].map(
        (match) => match[1] ?? match[2],
      ),
    );
    const tui = host === "pi" ? "@earendil-works/pi-tui" : "@oh-my-pi/pi-tui";
    const externals = new Set([...Object.keys(manifest.dependencies), "typebox", tui]);
    assert.ok(specifiers.has(tui), `${host} cannot load its bundled host TUI`);
    for (const specifier of specifiers) {
      assert.ok(
        specifier.startsWith("node:") || externals.has(specifier),
        `${host} bundle imports unsupported module ${specifier}`,
      );
    }
    for (const name of ["core", "d2", "display"]) {
      assert.ok(!bundle.includes(`@mcuste/pi-diagram-${name}`), `${name} must be inlined`);
    }
  }
});

test("host libraries stay peer dependencies so the host supplies its own copy", () => {
  assert.equal(manifest.peerDependencies.typebox, "*");
  assert.equal(manifest.peerDependencies["@earendil-works/pi-tui"], "*");
  // The TUI library is only needed to draw an image, so a host without it still renders text.
  assert.equal(manifest.peerDependenciesMeta["@earendil-works/pi-tui"].optional, true);
});

test("runtime dependencies rasterize images and parse SVG structure", () => {
  assert.deepEqual(Object.keys(manifest.dependencies), ["@resvg/resvg-js", "@xmldom/xmldom"]);
});

test("only the extension is published, and every package carries the release version", async () => {
  for (const name of WORKSPACE_PACKAGES) {
    const workspaceManifest = await readManifest(join(repositoryRoot, "packages", name));
    assert.equal(workspaceManifest.version, rootManifest.version, name);
    assert.equal(workspaceManifest.private, name === "plugin" ? undefined : true, name);
  }
});

test("each host entry point registers the diagram tool", async () => {
  for (const [host, entry] of Object.entries(HOST_ENTRIES)) {
    const { default: activate } = await import(pathToFileURL(join(packageRoot, entry)).href);
    const registered = [];
    await activate({
      registerTool(definition) {
        registered.push(definition.name);
      },
    });
    assert.deepEqual(registered, ["diagram"], host);
  }
});

test("the Oh My Pi marketplace catalog points back at this package", async () => {
  const catalog = JSON.parse(
    await readFile(join(repositoryRoot, ".omp-plugin/marketplace.json"), "utf8"),
  );
  assert.equal(catalog.plugins.length, 1);
  const [plugin] = catalog.plugins;
  assert.equal(plugin.source.source, "github");
  assert.ok(manifest.repository.url.includes(plugin.source.repo));
  assert.equal(plugin.homepage, `https://github.com/${plugin.source.repo}`);
});
