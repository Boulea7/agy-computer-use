import { persistScreenshot } from "../core/screenshots.js";
import { TraceRecorder } from "../core/trace-recorder.js";
import type { ImageOutput } from "../types.js";
import type { CaptureClipFn } from "./locators.js";
import { WEB_SOM_CLEANUP_SCRIPT, WEB_SOM_INJECT_SCRIPT } from "./page-scripts.js";

export interface TabMediaContext {
  tabId: number;
  sendCdp: <T = unknown>(method: string, params?: Record<string, unknown>) => Promise<T>;
  evalPage: <T = unknown>(expression: string) => Promise<T>;
  onImage?: (img: ImageOutput) => void;
  traceRecorder?: TraceRecorder;
}

/**
 * Provides viewport, full-page, SoM-annotated, and high-DPI clipped JPEG capture
 * bound to a claimed Chrome tab.
 */
export function createTabMediaTools(ctx: TabMediaContext) {
  const captureClip: CaptureClipFn = async (rect) => {
    const res = (await ctx.sendCdp("Page.captureScreenshot", {
      format: "jpeg",
      quality: rect.quality ?? 92,
      clip: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        scale: rect.scale ?? 2,
      },
    })) as { data: string };
    const filepath = persistScreenshot("chrome", res.data);
    const out = {
      filepath,
      mimeType: "image/jpeg",
      base64: res.data,
    };
    if (rect.emit !== false) {
      const img: ImageOutput = {
        base64: out.base64,
        mimeType: out.mimeType,
        filepath: out.filepath,
        label: `Chrome clip tab ${ctx.tabId}`,
      };
      ctx.onImage?.(img);
      ctx.traceRecorder?.attachLatestScreenshot(img);
    }
    return out;
  };

  const captureScreenshot = async (
    opts: { fullPage?: boolean; quality?: number; annotate?: boolean; emit?: boolean } = {}
  ) => {
    let annotations: Array<{
      ref: string;
      role: string;
      text: string;
      rect: { x: number; y: number; width: number; height: number };
    }> = [];

    try {
      if (opts.annotate) {
        annotations = (await ctx.evalPage<typeof annotations>(WEB_SOM_INJECT_SCRIPT)) ?? [];
      }
      const res = (await ctx.sendCdp("Page.captureScreenshot", {
        format: "jpeg",
        quality: opts.quality ?? 82,
        captureBeyondViewport: opts.fullPage ?? false,
      })) as { data: string };
      const filepath = persistScreenshot("chrome", res.data);
      const out = {
        filepath,
        mimeType: "image/jpeg",
        base64: res.data,
        annotations: opts.annotate ? annotations : undefined,
      };
      if (opts.emit !== false) {
        const img: ImageOutput = {
          base64: out.base64,
          mimeType: out.mimeType,
          filepath: out.filepath,
          label: `Chrome tab ${ctx.tabId}`,
        };
        ctx.onImage?.(img);
        ctx.traceRecorder?.attachLatestScreenshot(img);
      }
      return out;
    } finally {
      if (opts.annotate) {
        await ctx.evalPage(WEB_SOM_CLEANUP_SCRIPT).catch(() => {});
      }
    }
  };

  return {
    captureClip,
    captureScreenshot,
  };
}
