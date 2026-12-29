import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { basename } from "node:path";
import { isSessionArtifactPath, safeErrorMessage } from "@mcuste/pi-diagram-core";
import type { DiagramResultView, DisplayImage, DisplayTheme } from "./contracts.js";
import { loadOmpUi, type NativeUi, renderOmpResult } from "./omp.js";
import {
  createImage,
  pngLink,
  readPng,
  StackComponent,
  TextComponent,
  UNBOUNDED_WIDTH_CELLS,
} from "./shared.js";

interface PreviewUi {
  notify(message: string, type: "warning"): void;
  onTerminalInput(listener: (data: string) => { consume: boolean } | undefined): () => void;
  custom(
    factory: (
      host: {
        terminal?: { rows: number; columns: number };
        size?: () => { rows: number; cols: number };
      },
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
  private ui?: PreviewUi;

  readonly openImage = (image: DisplayImage): void => {
    const warn = () =>
      this.ui?.notify("Cannot open the PNG. Copy its file URL into your browser.", "warning");
    try {
      // Only a local PNG from this session may reach the system viewer.
      if (
        !isSessionArtifactPath(image.path) ||
        !image.path.endsWith(".png") ||
        !lstatSync(image.path).isFile()
      ) {
        warn();
        return;
      }
      readPng(image);
      const command =
        process.platform === "darwin"
          ? "open"
          : process.platform === "win32"
            ? "explorer.exe"
            : "xdg-open";
      execFile(command, [image.path], (error) => {
        if (error) warn();
      });
    } catch {
      warn();
    }
  };

  async update(context: { ui?: unknown }, view: DiagramResultView): Promise<void> {
    const ui = context.ui as PreviewUi | undefined;
    if (!ui?.onTerminalInput || !ui.custom) return;
    this.ui = ui;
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
              return renderOmpResult(this.native, view, { ...host.size(), close: done });
            }
            const body = new StackComponent();
            const link = pngLink(view);
            const label = view.title ?? basename(image.path);
            body.addChild(new TextComponent(label));
            const linkRows = link?.height(host.terminal?.columns ?? 80) ?? 0;
            const picture = createImage(
              image,
              theme,
              {},
              {
                maxWidthCells: UNBOUNDED_WIDTH_CELLS,
                maxHeightCells: Math.max(1, (host.terminal?.rows ?? 22) - 3 - linkRows),
                filename: image.path,
              },
            );
            body.addChild(
              picture ?? new TextComponent("This terminal cannot display inline images."),
            );
            if (link) body.addChild(link);
            body.addChild(
              new TextComponent(
                link ? "O: open PNG · Ctrl+O or Esc to close" : "Ctrl+O or Esc to close",
              ),
            );
            return {
              render: (width: number) => body.render(width),
              handleMouse: body.handleMouse.bind(body),
              invalidate: () => body.invalidate(),
              handleInput(data: string) {
                if (data === "o" || data === "\x1b[111u") link?.open();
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
