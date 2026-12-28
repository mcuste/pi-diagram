import type { RenderProfile } from "../d2/profiles.js";
import {
  type D2Renderer,
  type D2Svg,
  type D2Text,
  type RenderedDiagramText,
  type SupportedD2Version,
  SvgRenderUnavailableError,
  TextRenderUnavailableError,
} from "../d2/runner.js";
import type { D2Source } from "../d2/source.js";
import { ImageRenderUnavailableError, type RasterImage, type SvgRasterizer } from "../raster.js";
import { safeErrorMessage } from "../terminal.js";

export interface GeneratedDiagram {
  readonly text: RenderedDiagramText | undefined;
  readonly textFailure: TextRenderUnavailableError | undefined;
  readonly svg: D2Svg | undefined;
  readonly raster: RasterImage | undefined;
  readonly textVersion: SupportedD2Version | undefined;
  readonly notes: readonly string[];
}

export async function generateDiagram(
  renderer: D2Renderer,
  rasterizer: SvgRasterizer,
  source: D2Source,
  profile: RenderProfile,
  signal: AbortSignal | undefined,
  requiresSvg: boolean,
): Promise<GeneratedDiagram> {
  const notes: string[] = [];
  let drawn: D2Text | TextRenderUnavailableError;
  try {
    drawn = await renderer.renderText({ source, asciiMode: "extended", signal });
  } catch (error) {
    if (!(error instanceof TextRenderUnavailableError)) {
      throw error;
    }
    drawn = error;
  }

  let svg: D2Svg | undefined;
  try {
    svg = await renderer.renderSvg({ source, profile, signal });
  } catch (error) {
    if (!(error instanceof SvgRenderUnavailableError) || requiresSvg) {
      throw error;
    }
    notes.push(`${safeErrorMessage(error)} The SVG and PNG could not be generated.`);
  }

  let raster: RasterImage | undefined;
  if (svg !== undefined) {
    try {
      raster = await rasterizer.rasterize({ svg: svg.svg, signal });
      if (raster.systemFonts) {
        notes.push(
          "Some labels use characters the diagram's own font does not carry, so the image was " +
            "drawn with the fonts installed on this machine.",
        );
      }
    } catch (error) {
      if (!(error instanceof ImageRenderUnavailableError)) {
        throw error;
      }
      notes.push(`${error.message} The PNG could not be generated.`);
    }
  }

  return {
    text: drawn instanceof TextRenderUnavailableError ? undefined : drawn.text,
    textFailure: drawn instanceof TextRenderUnavailableError ? drawn : undefined,
    svg,
    raster,
    textVersion: drawn instanceof TextRenderUnavailableError ? undefined : drawn.version,
    notes,
  };
}
