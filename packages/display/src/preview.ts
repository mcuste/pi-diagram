import { basename } from "node:path";
import { safeErrorMessage } from "@mcuste/pi-diagram-core";
import type { DiagramResultView, DisplayTheme } from "./contracts.js";
import { loadOmpUi, type NativeUi, renderOmpResult } from "./omp.js";
import {
  createImage,
  hyperlink,
  piImageLink,
  StackComponent,
  TextComponent,
  UNBOUNDED_WIDTH_CELLS,
} from "./shared.js";

interface PreviewUi {
  notify(message: string, type: "warning"): void;
  onTerminalInput(listener: (data: string) => { consume: boolean } | undefined): () => void;
  custom(
    factory: (
      host: { terminal?: { rows: number }; size?: () => { rows: number } },
      theme: DisplayTheme,
      keys: unknown,
      done: () => void,
    ) => unknown,
    options: {
      overlay: true;
      fullscreen?: true;
      overlayOptions?: { width: string; maxHeight: string };
    },
  ): Promise<unknown>;
}

const CTRL_O = ["\x0f", "\x1b[111;5u", "\x1b[111;5:1u"];

export class DiagramPreview {
  private unsubscribe?: () => void;
  private open = false;
  native: NativeUi | undefined;

  async update(context: { ui?: unknown }, view: DiagramResultView): Promise<void> {
    const ui = context.ui as PreviewUi | undefined;
    if (!ui?.onTerminalInput || !ui.custom) return;
    if (typeof Reflect.get(context, "setInterval") === "function" && !this.native) {
      try {
        this.native = await loadOmpUi();
      } catch (error) {
        ui.notify(`Cannot load OMP image support: ${safeErrorMessage(error)}`, "warning");
        return;
      }
    }
    this.unsubscribe?.();
    const { image } = view;
    if (!image || view.requested === "unicode" || view.requested === "source") return;
    this.unsubscribe = ui.onTerminalInput((data) => {
      if (this.open || !CTRL_O.includes(data)) return;
      this.open = true;
      void ui
        .custom(
          (host, theme, _keys, done) => {
            if (this.native && host.size) {
              return renderOmpResult(this.native, view, { rows: host.size().rows, close: done });
            }
            const body = new StackComponent();
            const { url, plain } = piImageLink(image);
            const label = view.title ?? basename(image.path);
            body.addChild(
              new TextComponent(`${url ? hyperlink(label, url) : label} · Ctrl+O or Esc to close`),
            );
            if (plain) body.addChild(plain);
            const picture = createImage(
              image,
              theme,
              {},
              {
                maxWidthCells: UNBOUNDED_WIDTH_CELLS,
                maxHeightCells: Math.max(1, (host.terminal?.rows ?? 22) - 3),
                filename: image.path,
              },
            );
            body.addChild(
              picture ?? new TextComponent("This terminal cannot display inline images."),
            );
            return {
              render: (width: number) => body.render(width),
              invalidate: () => body.invalidate(),
              handleInput(data: string) {
                if (CTRL_O.includes(data) || data === "\x1b" || data === "\x1b[27u") done();
              },
            };
          },
          this.native
            ? { overlay: true, fullscreen: true }
            : { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%" } },
        )
        .catch((error: unknown) => {
          if (!(error instanceof Error && error.name === "AbortError")) {
            ui.notify(`Cannot preview PNG: ${safeErrorMessage(error)}`, "warning");
          }
        })
        .finally(() => {
          this.open = false;
        });
      return { consume: true };
    });
  }
}
