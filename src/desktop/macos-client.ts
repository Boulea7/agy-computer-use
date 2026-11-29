import { ActionLog } from "../core/action-log.js";
import { assertAppAllowed } from "../core/app-policy.js";
import { AXDiffStore, normalizeMacOSAXTree } from "../core/ax-diff.js";
import { guardUntrustedText } from "../core/injection-guard.js";
import { LoopGuard } from "../core/loop-guard.js";
import { TraceRecorder } from "../core/trace-recorder.js";
import type {
  AXSnapshotResult,
  AppInfo,
  CaptureResult,
  ImageOutput,
  PermissionStatus,
  RectInfo,
  RefTarget,
  WindowInfo,
} from "../types.js";
import { MacOSBridgeTransport, resolveBridgeBinaryPath } from "./bridge-transport.js";

export { resolveBridgeBinaryPath };

interface StoredWindowRefs {
  snapshotId: string;
  refs: Map<string, RefTarget>;
}

export class MacOSBridgeClient {
  private readonly transport = new MacOSBridgeTransport();
  private readonly windowSnapshots = new Map<number, StoredWindowRefs>();
  private readonly windowMetaCache = new Map<number, { ownerName: string; bundleId?: string | null }>();
  private hudShown = false;

  constructor(
    private readonly axDiff: AXDiffStore,
    private readonly onImage?: (img: ImageOutput) => void,
    private readonly actionLog?: ActionLog,
    private readonly loopGuard?: LoopGuard,
    private readonly traceRecorder?: TraceRecorder,
    private readonly onInjectionWarning?: (msg: string) => void
  ) {}

  private cacheWindows(wins: WindowInfo[]): void {
    for (const w of wins) {
      this.windowMetaCache.set(w.id, { ownerName: w.ownerName, bundleId: w.bundleId });
    }
  }

  private async ensureWindowAllowed(windowId?: number): Promise<void> {
    if (windowId == null) return;
    let meta = this.windowMetaCache.get(windowId);
    if (!meta) {
      const win = await this.call<WindowInfo>("get_window", { windowId });
      meta = { ownerName: win.ownerName, bundleId: win.bundleId };
      this.windowMetaCache.set(windowId, meta);
    }
    assertAppAllowed(meta);
  }

  private async tracked<T>(action: string, target: string | undefined, fn: () => Promise<T>): Promise<T> {
    const start = Date.now();
    this.loopGuard?.beforeAction("desktop", action, target);
    try {
      const res = await fn();
      const elapsedMs = Date.now() - start;
      this.actionLog?.record({
        surface: "desktop",
        action,
        target,
        ok: true,
        elapsedMs,
      });
      this.loopGuard?.afterAction("desktop", action, target, true);
      const shot =
        res && typeof res === "object" && "base64" in res && typeof (res as { base64?: unknown }).base64 === "string"
          ? (res as unknown as ImageOutput)
          : undefined;
      this.traceRecorder?.recordStep({
        surface: "desktop",
        action,
        target,
        ok: true,
        elapsedMs,
        screenshot: shot,
      });
      return res;
    } catch (err) {
      const elapsedMs = Date.now() - start;
      const message = (err as Error).message;
      this.actionLog?.record({
        surface: "desktop",
        action,
        target,
        ok: false,
        elapsedMs,
        detail: message,
      });
      this.loopGuard?.afterAction("desktop", action, target, false);
      this.traceRecorder?.recordStep({
        surface: "desktop",
        action,
        target,
        ok: false,
        elapsedMs,
        detail: message,
      });
      throw err;
    }
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    return this.transport.call<T>(method, params, timeoutMs);
  }

  dispose(): void {
    this.transport.dispose();
  }

  clearCaches(): void {
    this.windowSnapshots.clear();
    this.windowMetaCache.clear();
  }

  createReplApi() {
    const listApps = async () => {
      const apps = await this.call<AppInfo[]>("list_apps");
      for (const a of apps) this.cacheWindows(a.windows);
      return apps;
    };

    return {
      status: () => this.call<PermissionStatus>("status"),
      listDisplays: () => this.call("list_displays"),
      listApps,
      getState: async () => {
        const [permissions, displays, apps] = await Promise.all([
          this.call<PermissionStatus>("status"),
          this.call("list_displays").catch(() => []),
          listApps(),
        ]);
        const activeApp = apps.find((a) => a.active);
        const activeWindow =
          activeApp?.windows.find((w) => w.active) ??
          activeApp?.windows[0] ??
          apps.flatMap((a) => a.windows).find((w) => w.active) ??
          null;
        return { permissions, displays, apps, activeWindow };
      },
      getApp: async (nameOrBundle: string) => {
        const needle = nameOrBundle.trim().toLowerCase();
        if (!needle) return null;
        const apps = await listApps();
        const match =
          apps.find(
            (a) =>
              a.name.toLowerCase() === needle ||
              (a.bundleId && a.bundleId.toLowerCase() === needle)
          ) ??
          apps.find(
            (a) =>
              a.name.toLowerCase().includes(needle) ||
              Boolean(a.bundleId && a.bundleId.toLowerCase().includes(needle))
          );
        if (!match) return null;
        return {
          app: match,
          windows: match.windows,
          primaryWindow: match.windows.find((w) => w.active) ?? match.windows[0] ?? null,
        };
      },
      listWindows: async () => {
        const wins = await this.call<WindowInfo[]>("list_windows");
        this.cacheWindows(wins);
        return wins;
      },
      getWindow: async (windowId: number) => {
        const win = await this.call<WindowInfo>("get_window", { windowId });
        this.cacheWindows([win]);
        return win;
      },
      launchApp: (app: string) =>
        this.tracked("launchApp", app, async () => {
          assertAppAllowed({ bundleId: app, ownerName: app });
          return await this.call("launch_app", { app });
        }),
      activateWindow: (windowId: number) =>
        this.tracked("activateWindow", `win:${windowId}`, async () => {
          await this.ensureWindowAllowed(windowId);
          return await this.call<WindowInfo>("activate_window", { windowId });
        }),
      setWindowFrame: (opts: { windowId: number; x?: number; y?: number; width?: number; height?: number }) =>
        this.tracked("setWindowFrame", `win:${opts.windowId}`, async () => {
          await this.ensureWindowAllowed(opts.windowId);
          return await this.call<WindowInfo>("set_window_frame", opts);
        }),
      minimizeWindow: (windowId: number, minimized = true) =>
        this.tracked("minimizeWindow", `win:${windowId}`, async () => {
          await this.ensureWindowAllowed(windowId);
          return await this.call("minimize_window", { windowId, minimized });
        }),

      getWindowState: async (opts: {
        windowId: number;
        includeText?: boolean;
        includeScreenshot?: boolean;
        annotate?: boolean;
        disableDiff?: boolean;
        disableDiffing?: boolean;
        interactiveOnly?: boolean;
        query?: string;
        maxDepth?: number;
        maxNodes?: number;
      }) =>
        this.tracked("getWindowState", `win:${opts.windowId}`, async () => {
          await this.ensureWindowAllowed(opts.windowId);
          const includeText = opts.includeText ?? true;
          const includeScreenshot = opts.includeScreenshot ?? false;
          let snapshotId: string | undefined;
          let axText: string | undefined;
          let isDiff = false;
          let windowInfo: WindowInfo | undefined;
          let storedRefs: Map<string, RefTarget> | undefined;
          let injectionWarnings: string[] = [];

          if (includeText || opts.annotate) {
            const captured = await this.snapshotWindowAx({
              ...opts,
              disableDiff: opts.disableDiff ?? opts.disableDiffing,
            });
            snapshotId = captured.snapshotId;
            axText = captured.axText;
            isDiff = captured.isDiff;
            windowInfo = captured.windowInfo;
            storedRefs = captured.refs;
            injectionWarnings = captured.injectionWarnings;
          } else {
            windowInfo = await this.call<WindowInfo>("get_window", { windowId: opts.windowId });
            this.cacheWindows([windowInfo]);
          }

          let screenshot: CaptureResult | undefined;
          if (includeScreenshot) {
            const annotations = opts.annotate && storedRefs
              ? buildAnnotationsFromRefs(storedRefs)
              : [];
            screenshot = await this.call<CaptureResult>("screenshot", {
              windowId: opts.windowId,
              annotations,
            });
            const shotImg: ImageOutput = {
              base64: screenshot.base64,
              mimeType: screenshot.mimeType,
              filepath: screenshot.filepath,
              label: `${windowInfo.ownerName} (${opts.windowId})`,
            };
            this.onImage?.(shotImg);
            this.traceRecorder?.attachLatestScreenshot(shotImg);
          }

          return {
            window: windowInfo,
            snapshotId,
            axText,
            isDiff,
            screenshot,
            ...(injectionWarnings.length > 0 ? { injectionWarnings } : {}),
          };
        }),

      click: async (opts: {
        windowId?: number;
        ref?: string;
        snapshotId?: string;
        x?: number;
        y?: number;
        button?: "left" | "right" | "middle";
        count?: number;
        key?: string;
        restoreCursor?: boolean;
      }) =>
        this.tracked("click", opts.ref ?? (opts.windowId != null ? `win:${opts.windowId}` : "screen"), async () => {
          await this.ensureWindowAllowed(opts.windowId);
          if (opts.ref) {
            if (opts.windowId == null) {
              throw new Error("windowId is required when clicking by ref.");
            }
            const resolved = this.resolveRef(opts.windowId, opts.ref, opts.snapshotId);
            if (!resolved.target.nativeId) {
              throw new Error(`Ref '${opts.ref}' has no nativeId.`);
            }
            try {
              return await this.call("ax_click", {
                snapshotId: resolved.snapshotId,
                windowId: opts.windowId,
                nativeId: resolved.target.nativeId,
                button: opts.button ?? "left",
                count: opts.count ?? 1,
                key: opts.key,
              });
            } catch (err) {
              const msg = (err as Error).message;
              const isStale =
                msg.includes("STALE_SNAPSHOT") ||
                msg.includes("ELEMENT_NOT_FOUND") ||
                msg.includes("not exist in snapshot");
              if (!opts.snapshotId && isStale && resolved.target.name) {
                const fresh = await this.snapshotWindowAx({ windowId: opts.windowId, disableDiff: true });
                const candidates = [...fresh.refs.values()].filter(
                  (t) => t.role === resolved.target.role && t.name === resolved.target.name && Boolean(t.nativeId)
                );
                if (candidates.length === 1 && candidates[0].nativeId) {
                  const retried = await this.call<Record<string, unknown>>("ax_click", {
                    snapshotId: fresh.snapshotId,
                    windowId: opts.windowId,
                    nativeId: candidates[0].nativeId,
                    button: opts.button ?? "left",
                    count: opts.count ?? 1,
                    key: opts.key,
                  });
                  return { ...retried, healedFrom: opts.ref, healedTo: candidates[0].ref };
                }
              }
              throw err;
            }
          }
          if (opts.x == null || opts.y == null) {
            throw new Error("Provide either 'ref' or numeric 'x' and 'y' coordinates.");
          }
          return await this.call("click", {
            windowId: opts.windowId,
            x: opts.x,
            y: opts.y,
            button: opts.button ?? "left",
            count: opts.count ?? 1,
            key: opts.key,
            restoreCursor: opts.restoreCursor ?? false,
          });
        }),

      setValue: async (opts: {
        windowId: number;
        ref: string;
        value: string;
        snapshotId?: string;
      }) =>
        this.tracked("setValue", `${opts.ref}@win:${opts.windowId}`, async () => {
          await this.ensureWindowAllowed(opts.windowId);
          const resolved = this.resolveRef(opts.windowId, opts.ref, opts.snapshotId);
          if (!resolved.target.nativeId) {
            throw new Error(`Ref '${opts.ref}' has no nativeId.`);
          }
          return await this.call("ax_set_value", {
            snapshotId: resolved.snapshotId,
            windowId: opts.windowId,
            nativeId: resolved.target.nativeId,
            value: opts.value,
          });
        }),

      typeText: async (opts: {
        windowId?: number;
        text: string;
        ref?: string;
        snapshotId?: string;
      }) =>
        this.tracked("typeText", opts.ref ?? (opts.windowId != null ? `win:${opts.windowId}` : "screen"), async () => {
          await this.ensureWindowAllowed(opts.windowId);
          let nativeId: string | undefined;
          let snapshotId = opts.snapshotId;
          if (opts.ref) {
            if (opts.windowId == null) throw new Error("windowId is required when ref is supplied.");
            const resolved = this.resolveRef(opts.windowId, opts.ref, opts.snapshotId);
            nativeId = resolved.target.nativeId;
            snapshotId = resolved.snapshotId;
          }
          return await this.call("type_text", {
            windowId: opts.windowId,
            text: opts.text,
            nativeId,
            snapshotId,
          });
        }),

      pressKey: async (opts: {
        windowId?: number;
        key: string;
        ref?: string;
        snapshotId?: string;
        background?: boolean;
      }) =>
        this.tracked("pressKey", opts.key, async () => {
          await this.ensureWindowAllowed(opts.windowId);
          let nativeId: string | undefined;
          let snapshotId = opts.snapshotId;
          if (!opts.background && opts.ref) {
            if (opts.windowId == null) throw new Error("windowId is required when ref is supplied.");
            const resolved = this.resolveRef(opts.windowId, opts.ref, opts.snapshotId);
            nativeId = resolved.target.nativeId;
            snapshotId = resolved.snapshotId;
          }
          return await this.call("press_key", {
            windowId: opts.windowId,
            key: opts.key,
            nativeId,
            snapshotId,
            background: opts.background ?? false,
          });
        }),

      listMenus: async (opts: { windowId?: number; pid?: number; maxDepth?: number } = {}) => {
        await this.ensureWindowAllowed(opts.windowId);
        return await this.call("list_menus", opts);
      },

      clickMenu: (opts: { windowId?: number; pid?: number; path: string[] }) =>
        this.tracked("clickMenu", opts.path.join(" > "), async () => {
          await this.ensureWindowAllowed(opts.windowId);
          return await this.call("click_menu", opts);
        }),

      scroll: async (opts: {
        windowId?: number;
        x?: number;
        y?: number;
        ref?: string;
        snapshotId?: string;
        deltaX?: number;
        deltaY?: number;
        restoreCursor?: boolean;
      }) =>
        this.tracked("scroll", opts.ref ?? (opts.windowId != null ? `win:${opts.windowId}` : "screen"), async () => {
          await this.ensureWindowAllowed(opts.windowId);
          let x = opts.x;
          let y = opts.y;
          if ((x == null || y == null) && opts.ref && opts.windowId != null) {
            const resolved = this.resolveRef(opts.windowId, opts.ref, opts.snapshotId);
            if (resolved.target.bounds) {
              x = resolved.target.bounds.x + resolved.target.bounds.width / 2;
              y = resolved.target.bounds.y + resolved.target.bounds.height / 2;
            }
          }
          if (x == null || y == null) {
            throw new Error("Provide 'x'/'y' or a 'ref' with bounds to scroll.");
          }
          return await this.call("scroll", {
            windowId: opts.windowId,
            x,
            y,
            deltaX: opts.deltaX ?? 0,
            deltaY: opts.deltaY ?? 0,
            restoreCursor: opts.restoreCursor ?? false,
          });
        }),

      move: (opts: { windowId?: number; x: number; y: number }) =>
        this.tracked("move", opts.windowId != null ? `win:${opts.windowId}` : "screen", async () => {
          await this.ensureWindowAllowed(opts.windowId);
          return await this.call("move", opts);
        }),

      drag: (opts: { windowId?: number; fromX: number; fromY: number; toX: number; toY: number }) =>
        this.tracked("drag", opts.windowId != null ? `win:${opts.windowId}` : "screen", async () => {
          await this.ensureWindowAllowed(opts.windowId);
          return await this.call("drag", opts);
        }),

      performAction: async (opts: {
        windowId: number;
        ref: string;
        action: string;
        snapshotId?: string;
      }) =>
        this.tracked("performAction", `${opts.action}@${opts.ref}`, async () => {
          await this.ensureWindowAllowed(opts.windowId);
          const resolved = this.resolveRef(opts.windowId, opts.ref, opts.snapshotId);
          if (!resolved.target.nativeId) {
            throw new Error(`Ref '${opts.ref}' has no nativeId.`);
          }
          return await this.call("ax_action", {
            snapshotId: resolved.snapshotId,
            windowId: opts.windowId,
            nativeId: resolved.target.nativeId,
            action: opts.action,
          });
        }),

      screenshot: async (
        opts: { windowId?: number; displayId?: number; annotate?: boolean; emit?: boolean } = {}
      ) =>
        this.tracked("screenshot", opts.windowId != null ? `win:${opts.windowId}` : "display", async () => {
          await this.ensureWindowAllowed(opts.windowId);
          let annotations: Array<{ label: string; x: number; y: number; width: number; height: number }> = [];
          if (opts.annotate && opts.windowId != null) {
            const cached = this.windowSnapshots.get(opts.windowId);
            if (cached) {
              annotations = buildAnnotationsFromRefs(cached.refs);
            }
          }
          const shot = await this.call<CaptureResult>("screenshot", {
            windowId: opts.windowId,
            displayId: opts.displayId,
            annotations,
          });
          if (opts.emit !== false) {
            this.onImage?.({
              base64: shot.base64,
              mimeType: shot.mimeType,
              filepath: shot.filepath,
            });
          }
          return shot;
        }),

      zoom: async (opts: {
        windowId?: number;
        displayId?: number;
        x: number;
        y: number;
        width: number;
        height: number;
        emit?: boolean;
      }) =>
        this.tracked("zoom", opts.windowId != null ? `win:${opts.windowId}` : "display", async () => {
          await this.ensureWindowAllowed(opts.windowId);
          const shot = await this.call<CaptureResult>("zoom", {
            windowId: opts.windowId,
            displayId: opts.displayId,
            x: opts.x,
            y: opts.y,
            width: opts.width,
            height: opts.height,
          });
          if (opts.emit !== false) {
            this.onImage?.({
              base64: shot.base64,
              mimeType: shot.mimeType,
              filepath: shot.filepath,
            });
          }
          return shot;
        }),

      ocr: async (
        opts: { windowId?: number; displayId?: number; region?: RectInfo; query?: string; level?: "fast" | "accurate" } = {}
      ) =>
        this.tracked("ocr", opts.windowId != null ? `win:${opts.windowId}` : "display", async () => {
          await this.ensureWindowAllowed(opts.windowId);
          const res = await this.call<{
            width: number;
            height: number;
            elapsedMs: number;
            count: number;
            items: Array<{ id: string; text: string; confidence: number; bounds: RectInfo }>;
          }>("ocr", opts);
          const combined = (res.items ?? []).map((i) => i.text).join("\n");
          const guarded = guardUntrustedText(
            combined,
            opts.windowId != null ? `macOS OCR window ${opts.windowId}` : "macOS OCR display"
          );
          if (guarded.warnings.length > 0) {
            for (const w of guarded.warnings) {
              this.onInjectionWarning?.(w);
              this.traceRecorder?.recordStep({
                surface: "desktop",
                action: "ocr.guard",
                target: opts.windowId != null ? `win:${opts.windowId}` : "display",
                ok: true,
                elapsedMs: 0,
                warning: w,
              });
            }
            return { ...res, injectionWarnings: guarded.warnings };
          }
          return res;
        }),

      clickText: async (opts: {
        windowId?: number;
        displayId?: number;
        text: string;
        exact?: boolean;
        index?: number;
        level?: "fast" | "accurate";
        region?: RectInfo;
        button?: "left" | "right" | "middle";
        count?: number;
        key?: string;
        restoreCursor?: boolean;
      }) =>
        this.tracked("clickText", opts.text, async () => {
          await this.ensureWindowAllowed(opts.windowId);
          return await this.call("click_text", opts);
        }),

      clipboardRead: async () => {
        const res = await this.call<{ text: string }>("clipboard_read");
        return res.text;
      },

      clipboardWrite: (text: string) => this.call("clipboard_write", { text }),

      waitFor: async (opts: {
        windowId: number;
        query: string;
        timeoutMs?: number;
        pollMs?: number;
      }) => {
        const timeoutMs = opts.timeoutMs ?? 10_000;
        const pollMs = opts.pollMs ?? 200;
        const deadline = Date.now() + timeoutMs;

        while (Date.now() <= deadline) {
          const snap = await this.call<AXSnapshotResult>("ax_snapshot", {
            windowId: opts.windowId,
            maxDepth: 16,
            maxNodes: 600,
          });
          const normalized = normalizeMacOSAXTree(snap.root);
          const header = `[Window ${snap.window.id} | ${snap.window.ownerName} | ${JSON.stringify(snap.window.title || "")} | ${snap.snapshotId}]`;
          const formatted = this.axDiff.format({
            targetKey: `window:${opts.windowId}:wait`,
            snapshotId: snap.snapshotId,
            header,
            root: normalized,
            disableDiff: true,
            query: opts.query,
          });
          if (formatted.refs.size > 1 || formatted.text.toLowerCase().includes(opts.query.toLowerCase())) {
            return { ok: true, snapshotId: snap.snapshotId, axText: formatted.text };
          }
          await new Promise((r) => setTimeout(r, pollMs));
        }
        throw new Error(`desktop.waitFor timed out after ${timeoutMs}ms waiting for '${opts.query}' in window ${opts.windowId}`);
      },

      showHud: async (message = "AGY Computer Use active · Press Esc to stop", opts: { ripple?: boolean } = {}) => {
        this.hudShown = true;
        return await this.call("hud_show", { message, ripple: opts.ripple ?? true });
      },

      hideHud: () => this.hideHudIfActive(),
      setGuardTakeover: (enabled: boolean) => this.call("set_guard_takeover", { enabled }),
      history: (limit = 30) => this.actionLog?.list({ surface: "desktop", limit }) ?? [],
      clearAbort: () => this.call("clear_abort"),
      isAborted: () => this.call<{ aborted: boolean }>("is_aborted"),
    };
  }

  async hideHudIfActive(): Promise<void> {
    if (!this.hudShown) return;
    this.hudShown = false;
    await this.call("hud_hide").catch(() => {});
  }

  private async snapshotWindowAx(opts: {
    windowId: number;
    maxDepth?: number;
    maxNodes?: number;
    disableDiff?: boolean;
    interactiveOnly?: boolean;
    query?: string;
  }) {
    const snap = await this.call<AXSnapshotResult>("ax_snapshot", {
      windowId: opts.windowId,
      maxDepth: opts.maxDepth ?? 16,
      maxNodes: opts.maxNodes ?? 600,
    });
    this.cacheWindows([snap.window]);
    const normalized = normalizeMacOSAXTree(snap.root);
    const header = `[Window ${snap.window.id} | ${snap.window.ownerName} | ${JSON.stringify(snap.window.title || "")} | ${snap.snapshotId}]`;
    const formatted = this.axDiff.format({
      targetKey: `window:${opts.windowId}`,
      snapshotId: snap.snapshotId,
      header,
      root: normalized,
      disableDiff: opts.disableDiff,
      interactiveOnly: opts.interactiveOnly,
      query: opts.query,
    });
    this.windowSnapshots.set(opts.windowId, {
      snapshotId: snap.snapshotId,
      refs: formatted.refs,
    });
    this.loopGuard?.recordSnapshotHash(`window:${opts.windowId}`, formatted.text);

    const guarded = guardUntrustedText(formatted.text, `macOS window ${snap.window.ownerName}`);
    if (guarded.warnings.length > 0) {
      for (const w of guarded.warnings) {
        this.onInjectionWarning?.(w);
        this.traceRecorder?.recordStep({
          surface: "desktop",
          action: "ax.guard",
          target: `win:${opts.windowId}`,
          ok: true,
          elapsedMs: 0,
          warning: w,
        });
      }
    }

    return {
      windowInfo: snap.window,
      snapshotId: snap.snapshotId,
      axText: guarded.text,
      isDiff: formatted.isDiff,
      refs: formatted.refs,
      injectionWarnings: guarded.warnings,
    };
  }

  private resolveRef(
    windowId: number,
    ref: string,
    explicitSnapshotId?: string
  ): { snapshotId: string; target: RefTarget } {
    const stored = this.windowSnapshots.get(windowId);
    if (!stored) {
      throw new Error(
        `No AX snapshot cached for window ${windowId}. Call desktop.getWindowState({ windowId: ${windowId} }) first.`
      );
    }
    if (explicitSnapshotId && explicitSnapshotId !== stored.snapshotId) {
      throw new Error(
        `Snapshot mismatch: requested '${explicitSnapshotId}', latest is '${stored.snapshotId}'. Refresh window state first.`
      );
    }
    const target = stored.refs.get(ref);
    if (!target) {
      throw new Error(
        `Unknown ref '${ref}' in snapshot '${stored.snapshotId}'. Call desktop.getWindowState({ windowId: ${windowId} }) to get current refs.`
      );
    }
    return { snapshotId: stored.snapshotId, target };
  }
}

const INTERACTIVE_ROLES = new Set([
  "button",
  "textfield",
  "textarea",
  "searchfield",
  "link",
  "checkbox",
  "radiobutton",
  "menuitem",
  "tab",
  "popupbutton",
  "combobox",
  "slider",
  "switch",
]);

function buildAnnotationsFromRefs(refs: Map<string, RefTarget>) {
  const out: Array<{ label: string; x: number; y: number; width: number; height: number }> = [];
  for (const item of refs.values()) {
    if (!item.bounds || item.bounds.width < 4 || item.bounds.height < 4) continue;
    const roleLower = item.role.toLowerCase();
    if (item.actions.length > 0 || INTERACTIVE_ROLES.has(roleLower)) {
      out.push({
        label: item.ref,
        x: item.bounds.x,
        y: item.bounds.y,
        width: item.bounds.width,
        height: item.bounds.height,
      });
    }
  }
  return out;
}
