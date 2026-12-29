import assert from "node:assert/strict";
import { test } from "node:test";
import { ImageRenderUnavailableError, parseRenderedPng } from "@mcuste/pi-diagram-core";
import { face } from "../../../test/fixtures/font.mjs";
import { png } from "../../../test/fixtures/png.mjs";
import { missingCodePoints, parseEmbeddedFonts, textCodePoints } from "../dist/fonts.js";
import { parseCachedImage, parseTargetDimensions, ResvgRasterizer } from "../dist/raster.js";

const widthFor = (width, height) => parseTargetDimensions(width, height).widthPx;

/** An entry as the store holds one: the sizes it was drawn at, then the bytes. */
function entryFor(bytes, { width = 800, height = 600, fonts = 0 } = {}) {
  return `${width} ${height} ${fonts}\n${bytes.toString("base64")}`;
}

/** A store in memory, so a test can see what was kept and put something else in its place. */
function memoryCache() {
  const entries = new Map();
  return {
    entries,
    read: (key) => Promise.resolve(entries.get(key)),
    write: (key, value) => {
      entries.set(key, value);
      return Promise.resolve();
    },
  };
}

/** No text, so the drawing needs no font and comes out the same on every machine. */
const SOLID_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">' +
  '<rect width="200" height="100" fill="#334155"/></svg>';

const TALL_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="725.49" height="1200">' +
  '<rect width="725.49" height="1200" fill="#334155"/></svg>';

function svgWith(faces, text = "api") {
  const blocks = faces
    .map(
      ({ family, woff }) =>
        `@font-face { font-family: ${family}; src: url("data:application/font-woff;base64,${woff.toString("base64")}"); }`,
    )
    .join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg"><style>${blocks}</style><text x="0" y="0"><tspan>${text}</tspan></text></svg>`;
}

test("a PNG is accepted only when it really is one of the size that was asked for", () => {
  assert.equal(parseRenderedPng(png({ width: 800 }), { widthPx: 800, heightPx: 600 }).widthPx, 800);
  assert.equal(
    parseRenderedPng(png({ width: 801 }), { widthPx: 800, heightPx: 600 }).heightPx,
    600,
  );

  for (const [bytes, expected] of [
    [png({ signature: false }), /did not return a PNG/],
    [png({ includeEnd: false }), /truncated/],
    [png({ includeData: false }), /incomplete/],
    [png({ width: 0 }), /unsafe dimensions/],
    [png({ width: 900 }), /not the 800 by 600/],
    [png({ height: 700 }), /not the 800 by 600/],
    [Buffer.alloc(10), /did not return a PNG/],
  ]) {
    assert.throws(
      () => parseRenderedPng(bytes, { widthPx: 800, heightPx: 600 }),
      ImageRenderUnavailableError,
      String(expected),
    );
  }
});

test("an image header claiming something other than IHDR is refused", () => {
  assert.throws(
    () => parseRenderedPng(png({ headerType: "IDAT" }), { widthPx: 800, heightPx: 600 }),
    /image header/,
  );
});

test("a PNG with a corrupt chunk checksum is refused", () => {
  const corrupt = png();
  corrupt[16] ^= 1;
  assert.throws(() => parseRenderedPng(corrupt, { widthPx: 800, heightPx: 600 }), /corrupt chunk/);
});

test("the draw width is twice the diagram, inside fixed bounds", () => {
  assert.equal(widthFor(400, 300), 800);
  // Wide diagrams stop at the width limit, tall ones at the height limit.
  assert.equal(widthFor(2000, 100), 1600);
  assert.equal(widthFor(400, 4800), 200);
  // A tiny diagram is still drawn big enough to read.
  assert.equal(widthFor(100, 80), 480);
  assert.equal(widthFor(117, 335), 480);
  assert.throws(() => parseTargetDimensions(1, 2401), ImageRenderUnavailableError);
  assert.throws(() => parseTargetDimensions(1601, 1), ImageRenderUnavailableError);
  assert.throws(() => parseTargetDimensions(1, 1_000_000_000), ImageRenderUnavailableError);
});

test("a canvas with no area is refused rather than drawn", () => {
  for (const [width, height] of [
    [0, 100],
    [100, 0],
    [Number.NaN, 100],
    [Number.POSITIVE_INFINITY, 100],
  ]) {
    assert.throws(() => widthFor(width, height), ImageRenderUnavailableError);
  }
});

test("the fonts the SVG carries come back as usable font files", async () => {
  const svg = svgWith([{ family: "d2-1-font-regular", woff: face("api") }]);
  const fonts = await parseEmbeddedFonts(svg);
  assert.equal(fonts.length, 1);
  assert.equal(fonts[0].family, "d2-1-font-regular");
  // Rebuilt as sfnt, which is what a font rasterizer reads.
  assert.deepEqual([...fonts[0].bytes.subarray(0, 4)], [0x00, 0x01, 0x00, 0x00]);
  assert.deepEqual(
    [...fonts[0].coverage].sort(),
    ["a", "p", "i"].map((c) => c.codePointAt(0)).sort(),
  );
});

test("a face that cannot be rebuilt is left out rather than guessed at", async () => {
  const damaged = face("api");
  damaged.writeUInt16BE(999, 12);
  assert.deepEqual(await parseEmbeddedFonts(svgWith([{ family: "broken", woff: damaged }])), []);
});

test("characters no embedded face can draw are reported", async () => {
  const svg = svgWith([{ family: "d2-1-font-regular", woff: face("api") }], "api 注文");
  const fonts = await parseEmbeddedFonts(svg);
  const missing = missingCodePoints(fonts, textCodePoints(svg));
  assert.deepEqual(
    missing.map((code) => String.fromCodePoint(code)),
    ["注", "文"],
  );
});

test("a fully covered diagram reports nothing missing", async () => {
  const svg = svgWith([{ family: "d2-1-font-regular", woff: face("api") }], "api");
  assert.deepEqual(missingCodePoints(await parseEmbeddedFonts(svg), textCodePoints(svg)), []);
});

test("text is read from the elements that draw it, with entities decoded", () => {
  const svg = svgWith([], "a &amp; b &#65;");
  assert.deepEqual([...textCodePoints(svg)].map((code) => String.fromCodePoint(code)).sort(), [
    "&",
    "A",
    "a",
    "b",
  ]);
});

test("with no faces at all every character counts as missing", () => {
  const svg = svgWith([], "ab");
  assert.deepEqual(missingCodePoints([], textCodePoints(svg)).length, 2);
});

test("a compressed face is decompressed, the way D2 embeds one", async () => {
  const svg = svgWith([{ family: "d2-1-font-bold", woff: face("abc", { compress: true }) }], "abc");
  assert.deepEqual(missingCodePoints(await parseEmbeddedFonts(svg), textCodePoints(svg)), []);
});

test("a face declaring more tables than it holds is left out", async () => {
  const lying = face("abc");
  lying.writeUInt32BE(0xffff_ffff, 44 + 8);
  assert.deepEqual(await parseEmbeddedFonts(svgWith([{ family: "lying", woff: lying }])), []);
});

test("something that is not a font is left out", async () => {
  const svg = `<svg><style>@font-face { font-family: fake; src: url("data:application/font-woff;base64,${Buffer.from(
    "not a font at all, just some bytes pretending to be one",
  ).toString("base64")}"); }</style><text>a</text></svg>`;
  assert.deepEqual(await parseEmbeddedFonts(svg), []);
  assert.deepEqual(
    await parseEmbeddedFonts(svg.replace("application/font-woff", "font/woff2")),
    [],
  );
});

test("a stored image comes back with the sizes it was drawn at", () => {
  const image = parseCachedImage(entryFor(png({ width: 800, height: 600 })));
  assert.equal(image.widthPx, 800);
  assert.equal(image.heightPx, 600);
  assert.equal(image.systemFonts, false);
  assert.equal(parseCachedImage(entryFor(png(), { fonts: 1 })).systemFonts, true);
});

test("a stored image that disagrees with its own header is refused", () => {
  for (const [entry, message] of [
    [png().toString("base64"), /how it was drawn/],
    [entryFor(png(), { width: 0 }), /how it was drawn/],
    [entryFor(png(), { fonts: 2 }), /how it was drawn/],
    [entryFor(png({ width: 900 })), /not the 800 by 600/],
    [entryFor(png({ height: 601 })), /not the 800 by 600/],
    [entryFor(Buffer.alloc(10)), /did not return a PNG/],
  ]) {
    assert.throws(() => parseCachedImage(entry), {
      name: "ImageRenderUnavailableError",
      message,
    });
  }
});

test("the predicted size matches the PNG when resvg fits either side", async () => {
  const rasterizer = new ResvgRasterizer({ cache: memoryCache() });
  for (const [width, height] of [
    [117, 335],
    [117, 506],
    [117, 759],
    [1000, 333],
    [1599, 2399],
  ]) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`;
    const { widthPx, heightPx } = await rasterizer.rasterize({ svg, signal: undefined });
    assert.deepEqual(
      { widthPx, heightPx },
      parseTargetDimensions(width, height),
      `${width}x${height}`,
    );
  }
});

test("a height-limited image keeps the requested aspect ratio", async () => {
  const drawn = await new ResvgRasterizer({ cache: memoryCache() }).rasterize({
    svg: TALL_SVG,
    signal: undefined,
  });
  assert.ok(drawn.widthPx >= 1450 && drawn.widthPx <= 1451);
  assert.equal(drawn.heightPx, 2400);
});

test("a diagram already drawn as an image is not drawn again", async () => {
  const cache = memoryCache();
  const rasterizer = new ResvgRasterizer({ cache });
  const drawn = await rasterizer.rasterize({ svg: SOLID_SVG, signal: undefined });
  assert.equal(cache.entries.size, 1, "the image was not kept");

  // Another image of the same size, so serving the entry shows up in the bytes that come back.
  const size = { width: drawn.widthPx, height: drawn.heightPx };
  const substitute = png(size);
  cache.entries.set([...cache.entries.keys()][0], entryFor(substitute, size));

  const again = await rasterizer.rasterize({ svg: SOLID_SVG, signal: undefined });
  assert.deepEqual([...again.png], [...substitute]);
});

test("another diagram is never answered with this one's image", async () => {
  const cache = memoryCache();
  const rasterizer = new ResvgRasterizer({ cache });
  await rasterizer.rasterize({ svg: SOLID_SVG, signal: undefined });
  await rasterizer.rasterize({
    svg: SOLID_SVG.replace("#334155", "#0f172a"),
    signal: undefined,
  });
  assert.equal(cache.entries.size, 2, "the SVG is not in the key");
});

test("an image entry this build cannot read is drawn again rather than returned", async () => {
  const cache = memoryCache();
  const rasterizer = new ResvgRasterizer({ cache });
  const drawn = await rasterizer.rasterize({ svg: SOLID_SVG, signal: undefined });
  for (const key of cache.entries.keys()) {
    cache.entries.set(key, "not an image");
  }
  const again = await rasterizer.rasterize({ svg: SOLID_SVG, signal: undefined });
  assert.deepEqual([...again.png], [...drawn.png]);
});
