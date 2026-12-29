import type { DiagramResultView, DisplayImage } from "./contracts.js";
import { diagramRows, pngLink, readPng } from "./shared.js";

export interface NativeUi {
  jsx(kind: string, props: Record<string, unknown>): unknown;
  registerBlob(bytes: Uint8Array, mime: string): string;
  getBlob(id: string): unknown;
  blobId(bytes: Uint8Array): string;
  releaseBlob(id: string): void;
  onCleanup(dispose: () => void): void;
}

// Only the OMP runtime supplies these modules and its shared image registry.
export async function loadOmpUi(): Promise<NativeUi> {
  const root = "@oh-my-pi/pi-tui";
  const [ui, blobs] = await Promise.all([import(root), import(`${root}/native/blobs`)]);
  return { jsx: ui.jsx, onCleanup: ui.onCleanup, ...blobs };
}

const owned = new Map<string, number>();

function picture(ui: NativeUi, image: DisplayImage, rows: number, alt: string): unknown {
  const bytes = readPng(image);
  const id = ui.blobId(bytes);
  // The host may already own the same content in another tool result.
  if (!ui.getBlob(id) || owned.has(id)) {
    if (!owned.has(id)) ui.registerBlob(bytes, "image/png");
    owned.set(id, (owned.get(id) ?? 0) + 1);
    ui.onCleanup(() => {
      const remaining = (owned.get(id) ?? 1) - 1;
      if (remaining > 0) {
        owned.set(id, remaining);
      } else {
        owned.delete(id);
        ui.releaseBlob(id);
      }
    });
  }
  return ui.jsx("image", {
    blob: id,
    w: image.widthPx,
    h: image.heightPx,
    max: { h: `${rows}lines` },
    alt,
  });
}

export function renderOmpResult(
  ui: NativeUi,
  view: DiagramResultView,
  overlay?: { rows: number; cols: number; close: () => void },
): unknown {
  const { image, title } = view;
  const link = pngLink(view);
  const children: unknown[] = [];
  if (title) children.push(ui.jsx("text", { spans: [{ t: title }] }));
  const fallback = overlay ? "PNG preview unavailable in this terminal." : view.display.content;
  if (image && link && (overlay || view.requested === "image")) {
    const rows = overlay ? Math.max(1, overlay.rows - 3 - link.height(overlay.cols)) : 18;
    children.push(picture(ui, image, rows, fallback));
  } else if (!overlay && view.display.format === "unicode") {
    children.push(ui.jsx("canvas", { paint: (width: number) => diagramRows(view, width) }));
  } else {
    children.push(ui.jsx("text", { spans: [{ t: fallback }] }));
  }
  if (link) {
    children.push(
      ui.jsx("canvas", {
        paint: link.render.bind(link),
        onMouse: link.onMouse.bind(link),
      }),
    );
    if (overlay || view.requested === "auto" || view.requested === "image") {
      children.push(
        ui.jsx("text", {
          spans: [
            {
              t: overlay ? "O: open PNG · Ctrl+O or Esc to close" : "Ctrl+O: view latest PNG",
              s: "muted",
            },
          ],
        }),
      );
    }
  }
  if (!overlay) {
    for (const note of view.notes)
      children.push(ui.jsx("text", { spans: [{ t: note, s: "muted" }] }));
  }
  return ui.jsx("col", {
    children,
    onKey:
      overlay &&
      ((key: { id: string }) => {
        if (key.id === "o" && link) {
          link.open();
          return true;
        }
        if (key.id !== "escape" && key.id !== "ctrl+o") return false;
        overlay.close();
        return true;
      }),
  });
}
