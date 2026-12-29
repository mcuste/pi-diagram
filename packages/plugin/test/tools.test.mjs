import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { PROFILE_NAMES, TextRenderUnavailableError } from "@mcuste/pi-diagram-d2";
import { diagramRows, piDisplay } from "@mcuste/pi-diagram-display";
import { Value } from "typebox/value";
import { HostRegion } from "../../../test/fixtures/host-region.mjs";
import { png } from "../../../test/fixtures/png.mjs";
import { primeDiagramDescription, registerDiagramTools } from "../dist/tools.js";

const UNICODE_DIAGRAM = "┌────┐\n│ a  │\n└────┘";
const TOOL_DESCRIPTION = (
  await readFile(new URL("../src/tool-description.md", import.meta.url), "utf8")
).trimEnd();

await primeDiagramDescription();

function register(renderer, rasterizer, on) {
  const tools = new Map();
  registerDiagramTools(
    {
      on,
      registerTool(definition) {
        tools.set(definition.name, definition);
      },
    },
    {
      ...(renderer === undefined ? {} : { renderer }),
      ...(rasterizer === undefined ? {} : { rasterizer }),
    },
  );
  return tools.get("diagram");
}

const SVG = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>';

function createRenderer(answer = UNICODE_DIAGRAM) {
  const calls = [];
  return {
    calls,
    renderText(argument) {
      calls.push(argument);
      if (answer instanceof Error) {
        return Promise.reject(answer);
      }
      return Promise.resolve({ text: answer, version: "v0.8.1-HEAD" });
    },
    renderSvg() {
      return Promise.resolve({ svg: SVG, version: "v0.8.1-HEAD" });
    },
    formatSource({ source }) {
      return Promise.resolve(`${source}\n`);
    },
  };
}

function run(diagram, parameters) {
  return diagram.execute("call-1", parameters, undefined, () => {}, { cwd: process.cwd() });
}

const diagram = register();
const parameters = diagram.parameters;

function accepts(args) {
  return Value.Check(parameters, args);
}

test("only a repository write asks for approval", () => {
  assert.equal(diagram.approval({ source: "a -> b" }), "read");
  assert.equal(diagram.approval({ source: "a -> b", formats: ["svg"] }), "read");
  assert.equal(diagram.approval({ source: "a -> b", save: { dir: "docs" } }), "write");
  assert.equal(diagram.approval(undefined), "read");
});

test("approval details name the exact files a call would write", () => {
  assert.equal(diagram.formatApprovalDetails({ source: "a -> b" }), undefined);
  assert.deepEqual(
    diagram.formatApprovalDetails({
      source: "a -> b",
      title: "Request Lifecycle!",
      save: { dir: "docs/arch" },
    }),
    ["Writes docs/arch/request-lifecycle.d2", "Writes docs/arch/request-lifecycle.svg"],
  );
});

test("approval details fall back to intent when the request will be refused anyway", () => {
  // No title and no basename, so the call itself reports why. The prompt only needs the intent.
  assert.deepEqual(diagram.formatApprovalDetails({ source: "a -> b", save: { dir: "docs" } }), [
    "Writes diagram artifacts into docs",
  ]);
});

test("a diagram kept out of the repository prompts for nothing", () => {
  assert.equal(diagram.formatApprovalDetails({ source: "a -> b", formats: ["svg"] }), undefined);
  const preview = { source: "a -> b", formats: null, save: null };
  assert.ok(accepts(preview));
  assert.equal(diagram.approval(preview), "read");
  assert.equal(diagram.formatApprovalDetails(preview), undefined);
  const exportRequest = { ...preview, title: "Flow", save: { dir: "." } };
  assert.equal(diagram.approval(exportRequest), "write");
  assert.deepEqual(diagram.formatApprovalDetails(exportRequest), [
    "Writes flow.d2",
    "Writes flow.svg",
  ]);
});

test("a failed diagram shows the host error even without rendering details", () => {
  const result = { content: [{ type: "text", text: "D2 could not compile this source." }] };
  const row = diagram.renderResult(result, { expanded: false }, theme);
  assert.deepEqual(row.render(80), ["D2 could not compile this source."]);
});

test("the tool description is loaded from Markdown", () => {
  assert.equal(diagram.description, TOOL_DESCRIPTION);
});

test("profile selection appears before D2 syntax", () => {
  assert.ok(diagram.description.indexOf("## Selection") < diagram.description.indexOf("## Syntax"));
});

test("the description shows the model the syntax and selection rules it needs", () => {
  for (const profile of PROFILE_NAMES) {
    assert.match(diagram.description, new RegExp(`- \`${profile}\`:`), profile);
  }
  for (const example of [
    "client -> gateway",
    "sequence_diagram",
    "shape: class",
    "sql_table",
    "c4-person",
    "callbacks",
    "affected code",
    "shape: image",
  ]) {
    assert.ok(diagram.description.includes(example), example);
  }
});

test("source is the only required field", () => {
  assert.ok(accepts({ source: "a -> b" }));
  assert.ok(!accepts({}));
  assert.ok(!accepts({ source: "" }));
});

test("every documented field and profile is accepted", () => {
  for (const profile of PROFILE_NAMES) {
    assert.ok(
      accepts({
        source: "a -> b",
        title: "Request lifecycle",
        profile,
        render: "unicode",
        formats: ["source", "svg"],
        save: { dir: "docs/diagrams", basename: "request-lifecycle" },
      }),
      profile,
    );
  }
});

test("undocumented fields and values are rejected", () => {
  assert.ok(!accepts({ source: "a -> b", layout: "dagre" }));
  assert.ok(!accepts({ source: "a -> b", theme: 4 }));
  assert.ok(!accepts({ source: "a -> b", language: "graphviz" }));
  assert.ok(!accepts({ source: "a -> b", profile: "pretty" }));
  assert.ok(!accepts({ source: "a -> b", render: "svg" }));
  assert.ok(!accepts({ source: "a -> b", render: "ascii" }));
  assert.ok(!accepts({ source: "a -> b", formats: ["pdf"] }));
  assert.ok(!accepts({ source: "a -> b", save: { sketch: true } }));
  // A repository destination has to be named; there is no default location.
  assert.ok(!accepts({ source: "a -> b", save: {} }));
});

test("a file request asks for at least one distinct format", () => {
  assert.ok(!accepts({ source: "a -> b", formats: [] }));
  assert.ok(!accepts({ source: "a -> b", formats: ["svg", "svg"] }));
});

test("a successful call puts the diagram and its title in the transcript", async () => {
  const renderer = createRenderer();
  const result = await run(register(renderer), { source: "a -> b", title: "Request path" });
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, "text");
  assert.equal(result.content[0].text, `Request path\n\n${UNICODE_DIAGRAM}`);
  assert.equal(renderer.calls[0].source, "a -> b");
});

test("the diagram alone is returned when there is no title", async () => {
  const result = await run(register(createRenderer()), { source: "a -> b" });
  assert.equal(result.content[0].text, UNICODE_DIAGRAM);
});

test("details carry Unicode and PNG for the result renderer", async () => {
  const result = await run(register(createRenderer(), createRasterizer()), {
    source: "a -> b",
    title: "Request path",
    profile: "architecture",
    render: "auto",
  });
  const { image, sourceHash, ...rest } = result.details;
  assert.match(sourceHash, /^[0-9a-f]{64}$/);
  assert.ok(image.path.endsWith(".png"));
  assert.equal(image.widthPx, 800);
  assert.equal(image.heightPx, 600);
  assert.deepEqual(rest, {
    language: "d2",
    title: "Request path",
    profile: "architecture",
    requested: "auto",
    renderedAs: "unicode",
    textPreview: UNICODE_DIAGRAM,
    source: "a -> b",
    lineCount: 3,
    widthCells: 6,
    d2Version: "v0.8.1-HEAD",
  });
});

test("Unicode failure keeps PNG and falls back to source, never ASCII", async () => {
  const renderer = createRenderer(new TextRenderUnavailableError("beta renderer"));
  const result = await run(register(renderer, createRasterizer()), { source: "a -> b" });
  assert.equal(result.details.renderedAs, "source");
  assert.ok(result.details.image);
  assert.equal(renderer.calls.length, 1);
  assert.equal(renderer.calls[0].asciiMode, "extended");
});

test("unsafe source is refused before D2 is started", async () => {
  const renderer = createRenderer();
  await assert.rejects(run(register(renderer), { source: "s: { icon: /etc/hosts }" }), {
    name: "DiagramSourceError",
    message: /D2_ICON/,
  });
  assert.deepEqual(renderer.calls, []);
});

const PNG_BYTES = png();

function createRasterizer({ widthPx = 800, heightPx = 600 } = {}) {
  return {
    rasterize() {
      return Promise.resolve({
        png: png({ width: widthPx, height: heightPx }),
        widthPx,
        heightPx,
        systemFonts: false,
      });
    },
  };
}

function registerWithRasterizer() {
  return register(createRenderer(), createRasterizer());
}

const theme = { fg: (_color, text) => text };

/** Prevent host terminal capabilities from making image tests environment-dependent. */
async function withCapabilities(overrides, body) {
  const tui = await import("@earendil-works/pi-tui");
  const previous = tui.getCapabilities();
  tui.setCapabilities({ ...previous, ...overrides });
  try {
    return await body();
  } finally {
    tui.setCapabilities(previous);
  }
}

function drawInTui(diagram, parameters) {
  return diagram.execute("call-1", parameters, undefined, () => {}, {
    cwd: process.cwd(),
    mode: "tui",
  });
}

test("the waiting row names the diagram, not its source", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = register(createRenderer());

  const titled = tool.renderCall({ source: "a -> b", title: "Request path" }, theme).render(120);
  assert.match(titled.join("\n"), /diagram "Request path" \(explain\)/);

  const untitled = tool.renderCall({ source: "a -> b\n\nc -> d", profile: "docs" }, theme);
  assert.match(untitled.render(120).join("\n"), /diagram 2 lines \(docs\)/);

  const saving = tool.renderCall(
    { source: "a -> b", title: "Flow", save: { dir: "docs/diagrams" } },
    theme,
  );
  assert.match(saving.render(120).join("\n"), /save requested: docs\/diagrams/);

  const empty = tool.renderCall({}, theme).render(120).join("\n");
  assert.match(empty, /diagram 0 lines \(explain\)/);
  assert.equal(empty.includes("a -> b"), false);
});

test("every host mode receives Unicode, SVG, and PNG", async () => {
  const tool = registerWithRasterizer();
  for (const mode of ["tui", "print", "rpc", undefined]) {
    const result = await tool.execute("call-1", { source: "a -> b" }, undefined, () => {}, {
      cwd: process.cwd(),
      mode,
    });
    assert.equal(result.details.renderedAs, "unicode", String(mode));
    assert.ok(result.details.image?.path.endsWith(".png"), String(mode));
  }
});

test("the collapsed default stays Unicode where images are supported", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();
  await withCapabilities({ images: "kitty" }, async () => {
    const result = await drawInTui(tool, { source: "a -> b" });
    const drawn = tool
      .renderResult(result, { expanded: false }, theme, { showImages: true, state: {} })
      .render(120)
      .join("\n");
    assert.match(drawn, /┌/);
    assert.equal(drawn.includes("\x1b_G"), false);
    assert.match(drawn, /Ctrl\+O: view PNG/);
  });
});

test("an explicit image request shows a compact image", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();
  await withCapabilities({ images: "kitty" }, async () => {
    const result = await drawInTui(tool, { source: "a -> b", render: "image" });
    const drawn = tool
      .renderResult(result, { expanded: false }, theme, { showImages: true, state: {} })
      .render(120)
      .join("\n");
    assert.ok(drawn.includes("\x1b_G"), drawn);
    assert.match(drawn, /Ctrl\+O: zoom image/);
  });
});

test("startup detects host image rendering before the first TUI tool call", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-diagram-delayed-tui-"));
  try {
    const tui = join(root, "node_modules", "@earendil-works", "pi-tui");
    const capability = join(root, "capability");
    await mkdir(tui, { recursive: true });
    await writeFile(
      join(tui, "package.json"),
      JSON.stringify({ name: "@earendil-works/pi-tui", type: "module", main: "index.js" }),
    );
    await writeFile(
      join(tui, "index.js"),
      [
        'import { writeFileSync } from "node:fs";',
        "await new Promise((resolve) => setTimeout(resolve, 25));",
        'export const getCapabilities = () => { writeFileSync(process.env.CAPABILITY_FILE, "kitty"); return { images: "kitty", hyperlinks: false }; };',
      ].join("\n"),
    );

    const script = [
      `import piDiagram from ${JSON.stringify(new URL("../dist/index.js", import.meta.url).href)};`,
      "const tools = new Map();",
      "await piDiagram({ registerTool(tool) { tools.set(tool.name, tool); } });",
      'if (!tools.has("diagram")) throw new Error("startup did not register the tool");',
    ].join("\n");
    const entry = join(root, "startup.mjs");
    await writeFile(entry, script);
    await promisify(execFile)(process.execPath, [entry], { env: { CAPABILITY_FILE: capability } });
    assert.equal(await readFile(capability, "utf8"), "kitty");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("neither the image nor the diagram travels in the content the model reads", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();
  const result = await withCapabilities({ images: "kitty" }, () =>
    drawInTui(tool, { source: "a -> b" }),
  );
  assert.deepEqual(
    result.content.map((block) => block.type),
    ["text"],
  );
  const text = result.content[0].text;
  assert.equal(text.includes(PNG_BYTES.toString("base64")), false);
  assert.doesNotMatch(text, /┌/);
  assert.match(text, /^Drew the diagram\./);
  assert.match(text, /not repeated here/);
});

test("the diagram is in the content when the host has to print it", async () => {
  const tool = registerWithRasterizer();
  for (const mode of ["print", "rpc", undefined]) {
    const result = await tool.execute("call-1", { source: "a -> b" }, undefined, () => {}, {
      cwd: process.cwd(),
      mode,
    });
    assert.match(result.content[0].text, /┌/, String(mode));
  }
});

test("Pi serves PNGs to clients and edits only the matching projected tool results", async () => {
  const hooks = new Map();
  const tool = register(createRenderer(), createRasterizer(), (name, handler) => {
    hooks.set(name, handler);
    return () => hooks.delete(name);
  });
  const sessionManager = {
    buildSessionProjection() {
      throw new Error("Pi owns projection");
    },
  };
  const draw = (mode, render, manager = sessionManager) =>
    tool.execute("call", { source: "a -> b", render }, undefined, undefined, {
      cwd: process.cwd(),
      mode,
      sessionManager: manager,
    });
  const results = [];
  for (const mode of ["rpc", "json", "print"]) {
    for (const render of [undefined, "image", "unicode", "source"]) {
      const result = await draw(mode, render);
      if (render === "unicode" || render === "source") {
        assert.deepEqual(
          result.content.map((block) => block.type),
          ["text"],
        );
        assert.equal(result.content[0].text, render === "source" ? "a -> b" : UNICODE_DIAGRAM);
        continue;
      }
      assert.equal(result.content[0].text.includes(UNICODE_DIAGRAM), render !== "image");
      assert.deepEqual(result.content[1], {
        type: "image",
        mimeType: "image/png",
        data: await readFile(result.details.image.path, "base64"),
      });
      results.push({ ...result, role: "toolResult", toolName: "diagram" });
    }
  }
  for (const result of [await draw("tui"), await draw("rpc", "auto", {}), await draw(undefined)]) {
    assert.deepEqual(
      result.content.map((block) => block.type),
      ["text"],
    );
  }
  const other = { ...results[0], toolName: "read" };
  const prior = { type: "custom", customType: "other" };
  const messages = [results[0], other, results[1], results[2]];
  const contextEntries = messages.map((message, id) => ({
    sourceEntry: { id: String(id) },
    messages: [message],
  }));
  const { entries } = hooks.get("turn_end")({
    entries: [prior],
    toolResultEntryIds: ["2", "1", "0"],
    context: { contextEntries },
  });
  assert.deepEqual(entries, [
    prior,
    ...["0", "2"].map((targetId) => ({
      type: "context_edit",
      targetId,
      replacement: { content: [messages[targetId].content[0]] },
    })),
  ]);
  const recovered = hooks.get("context")({ messages });
  assert.equal(recovered.messages[0].content.length, 1);
  assert.equal(recovered.messages[1], other);
  assert.equal(messages[0].content[1].type, "image");
});

test("Ctrl+O replaces Unicode with the PNG zoom and adds details", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();
  await withCapabilities({ images: "kitty" }, async () => {
    const result = await drawInTui(tool, { source: "a -> b" });
    const context = { showImages: true, state: {} };
    const collapsed = tool
      .renderResult(result, { expanded: false }, theme, context)
      .render(120)
      .join("\n");
    assert.match(collapsed, /┌/);
    assert.equal(collapsed.includes("\x1b_G"), false);
    assert.match(collapsed, /Ctrl\+O: view PNG/);
    assert.doesNotMatch(collapsed, /a -> b/);

    const expanded = tool
      .renderResult(result, { expanded: true }, theme, context)
      .render(120)
      .join("\n");
    assert.ok(expanded.includes("\x1b_G"), expanded);
    assert.match(expanded, /Ctrl\+O: show Unicode/);
    assert.match(
      expanded,
      /Default view Unicode; shown as an image, profile explain, D2 v0\.8\.1-HEAD/,
    );
    assert.match(expanded, /a -> b/);
  });
});

test("explicit render modes keep their selected display across expansion", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();

  await withCapabilities({ images: "kitty" }, async () => {
    for (const [render, expected] of [
      ["unicode", { image: false, label: "shown as box drawing", hint: undefined }],
      ["source", { image: false, label: "shown as D2 source", hint: undefined }],
      ["image", { image: true, label: "shown as an image", hint: "Ctrl+O: fit image" }],
    ]) {
      const result = await drawInTui(tool, { source: "a -> b", render });
      const drawn = tool
        .renderResult(result, { expanded: true }, theme, { showImages: true, state: {} })
        .render(120)
        .join("\n");
      assert.equal(drawn.includes("\x1b_G"), expected.image, render);
      assert.match(drawn, new RegExp(expected.label), render);
      if (expected.hint === undefined) {
        assert.doesNotMatch(drawn, /Ctrl\+O:/, render);
      } else {
        assert.equal(drawn.includes(expected.hint), true, render);
      }
    }
  });
});

test("a resumed session can invalidate a drawn diagram, image and all", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();

  await withCapabilities({ images: "kitty", hyperlinks: true }, async () => {
    for (const render of ["auto", "image", "unicode", "source"]) {
      const args = { source: "a -> b", title: "Request path", render };
      const result = await drawInTui(tool, args);
      for (const expanded of [false, true]) {
        const regions = [
          new HostRegion(tool.renderCall(args, theme)),
          new HostRegion(
            tool.renderResult(result, { expanded }, theme, { showImages: true, state: {} }),
          ),
        ];
        for (const region of regions) {
          const before = region.render(120);
          assert.doesNotThrow(() => region.invalidate(), `${render}, expanded ${expanded}`);
          assert.deepEqual(region.render(120), before, `${render}, expanded ${expanded}`);
        }
      }
    }
  });
});

test("expanded tall PNGs fill the terminal width", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = register(createRenderer(), createRasterizer({ heightPx: 2400 }));

  await withCapabilities({ images: "kitty" }, async () => {
    const result = await drawInTui(tool, { source: "a -> b" });
    const expanded = tool
      .renderResult(result, { expanded: true }, theme, { showImages: true, state: {} })
      .render(120)
      .join("\n");
    const command = expanded.split("\n").find((line) => line.includes("\x1b_G"));
    assert.ok(command, expanded);
    assert.match(command, /(?:^|,)c=118(?:,|;)/);
    assert.match(command, /(?:^|,)r=177(?:,|;)/);
  });
});

test("an explicit image request falls back when inline images are disabled", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();
  const result = await drawInTui(tool, { source: "a -> b", render: "image" });

  await withCapabilities({ images: "kitty" }, () => {
    const shown = tool
      .renderResult(result, { expanded: false }, theme, { showImages: true, state: {} })
      .render(120)
      .join("\n");
    assert.ok(shown.includes("\x1b_G"), shown);

    const disabled = tool
      .renderResult(result, { expanded: false }, theme, { showImages: false, state: {} })
      .render(120)
      .join("\n");
    assert.match(disabled, /┌/);
    assert.match(disabled, /Inline images are disabled in this view\./);
  });
});

test("a missing PNG falls back to Unicode without image details or controls", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();
  const result = await drawInTui(tool, {
    source: "a -> b",
    title: "Request path",
    render: "image",
  });
  await unlink(result.details.image.path);

  await withCapabilities({ images: "kitty", hyperlinks: true }, () => {
    const drawn = tool
      .renderResult(result, { expanded: true }, theme, { showImages: true, state: {} })
      .render(120)
      .join("\n");
    assert.match(drawn, /┌/);
    assert.equal(drawn.includes("\x1b_G"), false);
    assert.equal(drawn.includes("\x1b]8;"), false);
    assert.doesNotMatch(drawn, /shown as an image|Ctrl\+O:/);
    assert.match(drawn, /Requested image; shown as box drawing/);
  });
});

test("Ctrl+O previews the latest PNG without putting bytes into tool content", async () => {
  const tool = registerWithRasterizer();
  const listeners = new Set();
  const overlays = [];
  const ui = {
    onTerminalInput(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    custom(factory, options) {
      const deferred = Promise.withResolvers();
      overlays.push({ factory, options, ...deferred });
      return deferred.promise;
    },
  };
  const draw = (args) =>
    tool.execute("preview", args, undefined, undefined, { cwd: process.cwd(), mode: "tui", ui });
  await withCapabilities({ images: "kitty", hyperlinks: true }, async () => {
    await draw({ source: "a -> b", title: "First" });
    const result = await draw({ source: "b -> c", title: "Latest" });
    assert.deepEqual(
      result.content.map((block) => block.type),
      ["text"],
    );
    assert.equal(listeners.size, 1);
    const [handle] = listeners;
    assert.equal(handle("x"), undefined);
    for (const key of ["\x0f", "\x1b"]) {
      assert.equal(handle("\x0f").consume, true);
      const shown = overlays.at(-1);
      const overlay = shown.factory({ terminal: { rows: 40 } }, theme, {}, shown.resolve);
      const lines = overlay.render(120);
      assert.match(lines.join("\n"), /Latest/);
      assert.ok(lines.join("").includes("\x1b_G"));
      assert.match(lines.join("\n"), /Open PNG: file:\/\/\//);
      assert.match(lines.join("\n"), /O: open PNG/);
      assert.ok(lines.length <= 40);
      overlay.handleInput(key);
      await shown.promise;
      await Promise.resolve();
    }
    await draw({ source: "a -> b", render: "unicode" });
    assert.equal(listeners.size, 0);
  });
});

test("unsupported terminals report the PNG limitation only after Ctrl+O", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();
  const result = await drawInTui(tool, { source: "a -> b" });
  assert.ok(result.details.image);
  assert.equal(result.details.notes, undefined);

  await withCapabilities({ images: null, hyperlinks: true }, () => {
    const context = { showImages: true, state: {} };
    const collapsed = tool
      .renderResult(result, { expanded: false }, theme, context)
      .render(120)
      .join("\n");
    assert.match(collapsed, /┌/);
    assert.doesNotMatch(collapsed, /cannot display inline images/);

    const expanded = tool
      .renderResult(result, { expanded: true }, theme, context)
      .render(120)
      .join("\n");
    assert.match(expanded, /┌/);
    assert.match(expanded, /Open PNG: .*\.png/);
    assert.match(expanded, /This terminal cannot display inline images\./);
  });

  await withCapabilities({ images: "kitty" }, () => {
    const expanded = tool
      .renderResult(result, { expanded: true }, theme, { showImages: true, state: {} })
      .render(120)
      .join("\n");
    assert.ok(expanded.includes("\x1b_G"), expanded);
  });
});

test("narrow diagrams shorten connectors without wrapping or moving vertical edges", () => {
  const view = {
    display: { format: "unicode", content: "a──────▶b\n        │\nc───────┘" },
    widthCells: 9,
  };
  assert.deepEqual(diagramRows(view, 6), ["a───▶b", "     │", "c────┘"]);
  assert.deepEqual(diagramRows(view, 9), view.display.content.split("\n"));
});

test("wide Unicode stays visible in aligned sections at narrow widths", () => {
  const content =
    "┌───────┐                 ┌───────┐\n│ first │────request─────▶│ last  │\n└───────┘                 └───────┘";
  const view = { display: { format: "unicode", content }, widthCells: 35 };
  const rows = diagramRows(view, 24);
  assert.ok(rows.every((row) => row.length <= 24));
  const text = rows.join("\n");
  for (const label of ["first", "request", "last"]) assert.ok(text.includes(label));
  assert.equal(text.match(/┌───────┐/gu).length, 2);
  assert.equal(text.match(/└───────┘/gu).length, 2);
  assert.deepEqual(diagramRows(view, 35), content.split("\n"));
  const wide = { display: { format: "unicode", content: "注文".repeat(12) }, widthCells: 48 };
  const labels = diagramRows(wide, 29).filter((row) => row.includes("注") || row.includes("文"));
  assert.equal(labels.join(""), wide.display.content);
  assert.ok(labels.every((row) => row.length * 2 <= 29));
});

test("Pi clicks target the correct PNG after wrap and resize, not the diagram or padding", async () => {
  const result = await drawInTui(registerWithRasterizer(), { source: "a -> b", title: "Flow" });
  const opened = [];
  const view = {
    requested: "auto",
    image: result.details.image,
    openImage: (image) => opened.push(image.path),
    title: "Flow",
    display: { format: "unicode", content: UNICODE_DIAGRAM },
    widthCells: 6,
    notes: [],
  };
  const component = piDisplay.renderResult(view, { expanded: false }, theme, {
    showImages: true,
    state: {},
  });
  for (const width of [22, 512]) {
    const lines = component.render(width);
    const y = lines.findIndex((line) => line.includes("Open PNG:"));
    assert.ok(y > 0);
    const click = (x, y, button = "left") => component.handleMouse({ type: "click", x, y, button });
    click(0, y - 1);
    click(0, y, "right");
    if (width === 512) click(500, y);
    assert.deepEqual(opened, []);
    click(0, width === 22 ? y + 1 : y);
    assert.deepEqual(opened, [result.details.image.path]);
    opened.length = 0;
  }
});

test("the PNG link stays visible and copyable in both Pi views", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  const { pathToFileURL } = await import("node:url");
  await primeDisplay();
  const tool = registerWithRasterizer();
  const context = { showImages: true, state: {} };

  await withCapabilities({ images: "kitty", hyperlinks: true }, async () => {
    const titled = await drawInTui(tool, { source: "a -> b", title: "Request path" });
    const url = pathToFileURL(titled.details.image.path).href;
    for (const expanded of [false, true]) {
      const component = tool.renderResult(titled, { expanded }, theme, context);
      const rows = component.render(512);
      assert.ok(
        rows.some((row) => row.includes(`\x1b]8;;${url}`) && row.includes(`Open PNG: ${url}`)),
      );
      const narrow = component.render(32);
      const visible = narrow.map((line) =>
        line
          .replaceAll(`\x1b]8;;${url}\x1b\\`, "")
          .replaceAll("\x1b]8;;\x1b\\", "")
          .replaceAll("\x1b[4m", "")
          .replaceAll("\x1b[24m", ""),
      );
      assert.ok(visible.join("").includes(`Open PNG: ${url}`));
    }
  });
});

test("a terminal without hyperlink support still shows the PNG URL", async () => {
  const { primeDisplay } = await import("@mcuste/pi-diagram-display");
  await primeDisplay();
  const tool = registerWithRasterizer();

  await withCapabilities({ images: "kitty", hyperlinks: false }, async () => {
    const untitled = await drawInTui(tool, { source: "a -> b" });
    const drawn = tool
      .renderResult(untitled, { expanded: true }, theme, { showImages: true, state: {} })
      .render(512)
      .join("\n");
    assert.equal(drawn.includes("\x1b]8;"), false);
    assert.match(drawn, /file:\/\/\/.*\.png/);
  });
});
