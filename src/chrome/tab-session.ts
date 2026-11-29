import crypto from "node:crypto";
import path from "node:path";
import { ActionLog } from "../core/action-log.js";
import { assertDomainAccess } from "../core/app-policy.js";
import { AXDiffStore, normalizeCDPAXTree, type CDPAXNode } from "../core/ax-diff.js";
import { guardUntrustedText, scanUntrustedContent } from "../core/injection-guard.js";
import { LoopGuard } from "../core/loop-guard.js";
import { assertSafeBrowserUrl, assertSafeUploadFilePaths } from "../core/safety.js";
import { TraceRecorder } from "../core/trace-recorder.js";
import type { ImageOutput, RefTarget } from "../types.js";
import { DirectCdpClient, type ChromeDialogInfo, type LogEntry, type NetworkEntry } from "./cdp-client.js";
import { TabLocator, type CdpSendFn } from "./locators.js";
import {
  buildAdaptiveSettleScript,
  buildSemanticFindScript,
  buildWaitForScript,
  buildWebMcpCallScript,
  READABLE_CONTENT_SCRIPT,
  STRUCTURED_EXTRACT_SCRIPT,
  WEBMCP_DISCOVER_SCRIPT,
} from "./page-scripts.js";
import { ChromeRelayServer } from "./relay-server.js";
import { createTabAxApi } from "./tab-ax.js";
import { createTabMediaTools } from "./tab-media.js";

export interface ClaimedTabHandle {
  tabKey: string;
  origin: "user" | "agent";
  mode: "extension" | "cdp";
  tabId: number;
  cdpTargetId?: string;
  windowId: number;
  currentUrl?: string;
  snapshotId?: string;
  turnMark?: "deliverable" | "handoff";
  refs: Map<string, RefTarget>;
}

export interface TabSessionContext {
  handle: ClaimedTabHandle;
  sendCdp: <T = unknown>(handle: ClaimedTabHandle, method: string, params?: Record<string, unknown>) => Promise<T>;
  relay: ChromeRelayServer;
  cdp: DirectCdpClient;
  axDiff: AXDiffStore;
  onImage?: (img: ImageOutput) => void;
  onEmitText?: (text: string) => void;
  clipboard?: {
    readText: () => Promise<string>;
    writeText: (text: string) => Promise<void>;
  };
  actionLog?: ActionLog;
  loopGuard?: LoopGuard;
  traceRecorder?: TraceRecorder;
  onInjectionWarning?: (msg: string) => void;
  onRemoved: (tabKey: string) => void;
}

export function createTabSession(ctx: TabSessionContext) {
  const {
    handle,
    relay,
    cdp,
    axDiff,
    onImage,
    onEmitText,
    clipboard,
    actionLog,
    loopGuard,
    traceRecorder,
    onInjectionWarning,
    onRemoved,
  } = ctx;
  const cdpFn: CdpSendFn = <T = unknown>(method: string, params: Record<string, unknown> = {}) =>
    ctx.sendCdp<T>(handle, method, params);

  const assertWritable = () => {
    assertDomainAccess(handle.currentUrl, "write");
  };

  const emitInjectionWarnings = (warnings: string[], target: string, action: string) => {
    for (const w of warnings) {
      onInjectionWarning?.(w);
      traceRecorder?.recordStep({
        surface: "chrome",
        action,
        target,
        ok: true,
        elapsedMs: 0,
        warning: w,
      });
    }
  };

  const tracked = async <T>(action: string, target: string | undefined, fn: () => Promise<T>): Promise<T> => {
    const start = Date.now();
    loopGuard?.beforeAction("chrome", action, target);
    try {
      const res = await fn();
      const elapsedMs = Date.now() - start;
      actionLog?.record({
        surface: "chrome",
        action,
        target: target ? `${target} (tab:${handle.tabId})` : `tab:${handle.tabId}`,
        ok: true,
        elapsedMs,
      });
      loopGuard?.afterAction("chrome", action, target, true);
      const shot =
        res && typeof res === "object" && "base64" in res && typeof (res as { base64?: unknown }).base64 === "string"
          ? (res as unknown as ImageOutput)
          : undefined;
      traceRecorder?.recordStep({
        surface: "chrome",
        action,
        target: target ? `${target} (tab:${handle.tabId})` : `tab:${handle.tabId}`,
        ok: true,
        elapsedMs,
        screenshot: shot,
      });
      return res;
    } catch (err) {
      const elapsedMs = Date.now() - start;
      const message = (err as Error).message;
      actionLog?.record({
        surface: "chrome",
        action,
        target: target ? `${target} (tab:${handle.tabId})` : `tab:${handle.tabId}`,
        ok: false,
        elapsedMs,
        detail: message,
      });
      loopGuard?.afterAction("chrome", action, target, false);
      traceRecorder?.recordStep({
        surface: "chrome",
        action,
        target: target ? `${target} (tab:${handle.tabId})` : `tab:${handle.tabId}`,
        ok: false,
        elapsedMs,
        detail: message,
      });
      throw err;
    }
  };

  const evalPage = async <T = unknown>(expression: string): Promise<T> => {
    const res = (await ctx.sendCdp(handle, "Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as {
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ??
          res.exceptionDetails.text ??
          "Page evaluation failed"
      );
    }
    return res.result?.value as T;
  };

  /**
   * Wait briefly for async DOM updates while guarding against modal JS dialogs
   * (alert/confirm/prompt) that pause Runtime.evaluate on the renderer thread.
   */
  const adaptiveSettle = async (explicitMs?: number) => {
    if (explicitMs === 0) return;
    if (typeof explicitMs === "number" && explicitMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(explicitMs, 2_000)));
      return;
    }
    if (handle.mode === "cdp" && handle.cdpTargetId && cdp.getDialog(handle.cdpTargetId)) {
      return;
    }
    await Promise.race([
      evalPage(buildAdaptiveSettleScript(25, 160)).catch(() => {}),
      new Promise((r) => setTimeout(r, 180)),
    ]);
  };

  const resolveDomBoxCenter = async (ref: string) => {
    const target = handle.refs.get(ref);
    if (!target) {
      throw new Error(`Unknown ref '${ref}' on Chrome tab ${handle.tabId}. Call tab.ax.snapshot() first.`);
    }
    if (!target.backendDOMNodeId) {
      throw new Error(`Ref '${ref}' has no backendDOMNodeId for DOM coordinate lookup.`);
    }
    await ctx
      .sendCdp(handle, "DOM.scrollIntoViewIfNeeded", { backendNodeId: target.backendDOMNodeId })
      .catch(() => {});

    const box = (await ctx.sendCdp(handle, "DOM.getBoxModel", {
      backendNodeId: target.backendDOMNodeId,
    })) as { model?: { content?: number[] } };

    const quad = box.model?.content;
    if (!quad || quad.length < 8) {
      throw new Error(`Element '${ref}' is not visible or has no box model.`);
    }
    const xs = [quad[0], quad[2], quad[4], quad[6]];
    const ys = [quad[1], quad[3], quad[5], quad[7]];
    return {
      cx: (Math.min(...xs) + Math.max(...xs)) / 2,
      cy: (Math.min(...ys) + Math.max(...ys)) / 2,
      target,
    };
  };

  const media = createTabMediaTools({
    tabId: handle.tabId,
    sendCdp: cdpFn,
    evalPage,
    onImage,
    traceRecorder,
  });

  const takeAxSnapshot = async (
    opts: {
      disableDiff?: boolean;
      disableDiffing?: boolean;
      interactiveOnly?: boolean;
      query?: string;
      includeScreenshot?: boolean;
      annotate?: boolean;
    } = {}
  ) =>
    tracked("ax.snapshot", opts.interactiveOnly ? "interactive" : undefined, async () => {
      const [meta, treeRes] = await Promise.all([
        evalPage<{ title: string; url: string }>("({ title: document.title, url: location.href })"),
        ctx.sendCdp(handle, "Accessibility.getFullAXTree") as Promise<{ nodes?: CDPAXNode[] }>,
      ]);
      handle.currentUrl = meta.url;
      assertDomainAccess(meta.url, "read");

      const snapshotId = `web_${crypto.randomBytes(5).toString("hex")}`;
      const normalized = normalizeCDPAXTree(treeRes.nodes ?? []);
      const header = `[Chrome Tab ${handle.tabId} | ${JSON.stringify(meta.title)} | ${meta.url} | ${snapshotId}]`;
      const formatted = axDiff.format({
        targetKey: `tab:${handle.tabKey}`,
        snapshotId,
        header,
        root: normalized,
        disableDiff: opts.disableDiff ?? opts.disableDiffing,
        interactiveOnly: opts.interactiveOnly,
        query: opts.query,
      });
      handle.snapshotId = snapshotId;
      handle.refs = formatted.refs;
      loopGuard?.recordSnapshotHash(`tab:${handle.tabKey}`, formatted.text);

      const guarded = guardUntrustedText(formatted.text, `Chrome tab ${handle.tabId} (${meta.url})`);
      if (guarded.warnings.length > 0) {
        emitInjectionWarnings(guarded.warnings, `tab:${handle.tabId}`, "ax.guard");
      }

      let screenshot: Awaited<ReturnType<typeof media.captureScreenshot>> | undefined;
      if (opts.includeScreenshot) {
        screenshot = await media.captureScreenshot({ annotate: opts.annotate, emit: true });
        traceRecorder?.attachLatestScreenshot(screenshot);
      }

      return {
        snapshotId,
        title: meta.title,
        url: meta.url,
        text: guarded.text,
        isDiff: formatted.isDiff,
        screenshot,
        ...(guarded.warnings.length > 0 ? { injectionWarnings: guarded.warnings } : {}),
      };
    });

  const rootLocator = new TabLocator(cdpFn, { steps: [] }, adaptiveSettle, media.captureClip, {
    onBeforeWrite: (action, target) => {
      assertWritable();
      loopGuard?.beforeAction("chrome", action, target);
    },
    onAfterWrite: (action, target, ok, elapsedMs, detail) => {
      const scopedTarget = `${target} (tab:${handle.tabId})`;
      actionLog?.record({ surface: "chrome", action, target: scopedTarget, ok, elapsedMs, detail });
      loopGuard?.afterAction("chrome", action, target, ok);
      traceRecorder?.recordStep({ surface: "chrome", action, target: scopedTarget, ok, elapsedMs, detail });
    },
  });

  const waitFor = async (opts: {
    text?: string;
    selector?: string;
    url?: string;
    timeoutMs?: number;
    pollMs?: number;
  }) => {
    const timeoutMs = opts.timeoutMs ?? 10_000;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() <= deadline) {
      const remaining = Math.max(50, deadline - Date.now());
      if (opts.url && !opts.text && !opts.selector) {
        const matched = await evalPage<boolean>(
          `location.href.includes(${JSON.stringify(opts.url)})`
        ).catch(() => false);
        if (matched) return { ok: true };
        await new Promise((r) => setTimeout(r, Math.min(opts.pollMs ?? 80, remaining)));
        continue;
      }

      const chunkMs = Math.min(remaining, 1500);
      const matched = await evalPage<boolean>(buildWaitForScript(opts, chunkMs)).catch(() => false);
      if (matched) return { ok: true };
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`tab.waitFor timed out after ${timeoutMs}ms: ${JSON.stringify(opts)}`);
  };

  return {
    id: handle.tabId,
    windowId: handle.windowId,
    mode: handle.mode,
    origin: handle.origin,

    url: () => evalPage<string>("location.href"),
    title: () => evalPage<string>("document.title"),

    goto: async (url: string, opts: { settleMs?: number } = {}) =>
      tracked("goto", url, async () => {
        assertSafeBrowserUrl(url);
        assertDomainAccess(url, "read");
        const nav = await ctx.sendCdp(handle, "Page.navigate", { url });
        handle.currentUrl = url;
        await adaptiveSettle(opts.settleMs);
        return nav;
      }),

    back: async () => {
      const hist = (await ctx.sendCdp(handle, "Page.getNavigationHistory")) as {
        currentIndex: number;
        entries: Array<{ id: number; url?: string }>;
      };
      if (hist.currentIndex > 0) {
        const prev = hist.entries[hist.currentIndex - 1];
        if (prev.url) assertDomainAccess(prev.url, "read");
        await ctx.sendCdp(handle, "Page.navigateToHistoryEntry", { entryId: prev.id });
        if (prev.url) handle.currentUrl = prev.url;
      }
    },

    forward: async () => {
      const hist = (await ctx.sendCdp(handle, "Page.getNavigationHistory")) as {
        currentIndex: number;
        entries: Array<{ id: number; url?: string }>;
      };
      if (hist.currentIndex + 1 < hist.entries.length) {
        const next = hist.entries[hist.currentIndex + 1];
        if (next.url) assertDomainAccess(next.url, "read");
        await ctx.sendCdp(handle, "Page.navigateToHistoryEntry", { entryId: next.id });
        if (next.url) handle.currentUrl = next.url;
      }
    },

    reload: async (ignoreCache = false) => {
      return await ctx.sendCdp(handle, "Page.reload", { ignoreCache });
    },

    eval: evalPage,

    content: async (opts: { maxChars?: number } = {}): Promise<string> =>
      tracked("content", undefined, async () => {
        const maxChars = opts.maxChars ?? 16_000;
        const md = await evalPage<string>(`(${READABLE_CONTENT_SCRIPT})(${Number(maxChars)})`);
        const guarded = guardUntrustedText(md, `Chrome content tab ${handle.tabId}`);
        if (guarded.warnings.length > 0) {
          emitInjectionWarnings(guarded.warnings, `tab:${handle.tabId}`, "content.guard");
        }
        return guarded.text;
      }),

    extract: async (opts: { maxTables?: number; maxRows?: number; maxLinks?: number } = {}) =>
      tracked("extract", undefined, async () => {
        const res = await evalPage<Record<string, unknown>>(
          `(${STRUCTURED_EXTRACT_SCRIPT})(${JSON.stringify(opts)})`
        );
        const scan = scanUntrustedContent(JSON.stringify(res));
        if (scan.suspicious) {
          const msg = `Untrusted structured extract from tab ${handle.tabId} matched prompt-injection patterns (${scan.matches.join(", ")}).`;
          emitInjectionWarnings([msg], `tab:${handle.tabId}`, "extract.guard");
          return { ...res, injectionWarnings: [msg] };
        }
        return res;
      }),

    find: async (query: string, opts: { interactiveOnly?: boolean; limit?: number } = {}) =>
      tracked("find", query, async () =>
        await evalPage<
          Array<{
            score: number;
            tag: string;
            role: string;
            name: string;
            selector: string;
            visible: boolean;
            obscured: boolean;
            rect: { x: number; y: number; width: number; height: number };
          }>
        >(buildSemanticFindScript(query, opts))
      ),

    setViewport: async (
      opts: { width?: number; height?: number; deviceScaleFactor?: number; mobile?: boolean; reset?: boolean } = {}
    ) =>
      tracked("setViewport", opts.reset ? "reset" : `${opts.width ?? 1280}x${opts.height ?? 800}`, async () => {
        if (opts.reset) {
          await ctx.sendCdp(handle, "Emulation.clearDeviceMetricsOverride");
          return { reset: true };
        }
        const width = Math.max(200, Math.min(opts.width ?? 1280, 4096));
        const height = Math.max(200, Math.min(opts.height ?? 800, 4096));
        const deviceScaleFactor = opts.deviceScaleFactor ?? 2;
        const mobile = Boolean(opts.mobile);
        await ctx.sendCdp(handle, "Emulation.setDeviceMetricsOverride", {
          width,
          height,
          deviceScaleFactor,
          mobile,
          screenWidth: width,
          screenHeight: height,
        });
        return { width, height, deviceScaleFactor, mobile };
      }),

    selectOption: async (
      refOrSelector: string,
      valueOrLabel: string,
      opts: { settleMs?: number } = {}
    ) =>
      tracked("selectOption", refOrSelector, async () => {
        assertWritable();
        const fnDecl = `function(targetVal) {
          const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
          const options = Array.from(this.options || []);
          const match = options.find((o) => o.value === targetVal)
            || options.find((o) => norm(o.textContent) === norm(targetVal))
            || options.find((o) => norm(o.textContent).toLowerCase().includes(norm(targetVal).toLowerCase()));
          if (!match) {
            throw new Error("Option not found: " + targetVal);
          }
          this.value = match.value;
          match.selected = true;
          this.dispatchEvent(new Event("input", { bubbles: true }));
          this.dispatchEvent(new Event("change", { bubbles: true }));
          return { value: match.value, text: norm(match.textContent) };
        }`;

        let objectId: string | undefined;
        if (/^e\d+$/.test(refOrSelector)) {
          const target = handle.refs.get(refOrSelector);
          if (!target?.backendDOMNodeId) {
            throw new Error(`Unknown or non-DOM ref '${refOrSelector}'. Call tab.ax.snapshot() first.`);
          }
          const resolved = (await ctx.sendCdp(handle, "DOM.resolveNode", {
            backendNodeId: target.backendDOMNodeId,
          })) as { object?: { objectId?: string } };
          objectId = resolved.object?.objectId;
        } else {
          const evalRes = (await ctx.sendCdp(handle, "Runtime.evaluate", {
            expression: `document.querySelector(${JSON.stringify(refOrSelector)})`,
            returnByValue: false,
          })) as { result?: { objectId?: string } };
          objectId = evalRes.result?.objectId;
        }
        if (!objectId) {
          throw new Error(`Select element not found for '${refOrSelector}'.`);
        }

        const res = (await ctx.sendCdp(handle, "Runtime.callFunctionOn", {
          objectId,
          arguments: [{ value: valueOrLabel }],
          returnByValue: true,
          functionDeclaration: fnDecl,
        })) as {
          result?: { value?: { value: string; text: string } };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        };
        if (res.exceptionDetails) {
          throw new Error(
            res.exceptionDetails.exception?.description ??
              res.exceptionDetails.text ??
              `selectOption failed on '${refOrSelector}'`
          );
        }
        await adaptiveSettle(opts.settleMs);
        return res.result?.value;
      }),

    webmcp: () => ({
      discover: async () =>
        await evalPage<{
          supported: boolean;
          tools: Array<{ name: string; description?: string; inputSchema?: unknown }>;
        }>(WEBMCP_DISCOVER_SCRIPT),
      call: async <T = unknown>(name: string, input?: unknown): Promise<T> =>
        await tracked("webmcp.call", name, async () => {
          assertWritable();
          return await evalPage<T>(buildWebMcpCallScript(name, input));
        }),
    }),

    waitFor,
    waitForURL: (urlPart: string, opts: { timeoutMs?: number; pollMs?: number } = {}) =>
      waitFor({ url: urlPart, timeoutMs: opts.timeoutMs, pollMs: opts.pollMs }),

    waitForLoadState: async (
      state: "load" | "domcontentloaded" | "complete" = "load",
      opts: { timeoutMs?: number } = {}
    ) => {
      const timeoutMs = opts.timeoutMs ?? 10_000;
      const deadline = Date.now() + timeoutMs;
      const expr =
        state === "domcontentloaded"
          ? `document.readyState === "interactive" || document.readyState === "complete"`
          : `document.readyState === "complete"`;
      while (Date.now() <= deadline) {
        const done = await evalPage<boolean>(expr).catch(() => false);
        if (done) return { ok: true, state };
        await new Promise((r) => setTimeout(r, 40));
      }
      throw new Error(`tab.waitForLoadState('${state}') timed out after ${timeoutMs}ms`);
    },

    getDialog: async (): Promise<ChromeDialogInfo | null> => {
      if (handle.mode === "extension") {
        return await relay.callExtension<ChromeDialogInfo | null>("getDialog", {
          tabId: handle.tabId,
        });
      }
      return handle.cdpTargetId ? cdp.getDialog(handle.cdpTargetId) : null;
    },

    handleDialog: async (opts: { accept: boolean; promptText?: string }) => {
      await ctx.sendCdp(handle, "Page.handleJavaScriptDialog", {
        accept: opts.accept,
        promptText: opts.promptText,
      });
      if (handle.mode === "cdp" && handle.cdpTargetId) {
        cdp.clearDialog(handle.cdpTargetId);
      }
      return { handled: true, accept: opts.accept };
    },

    locator: (selector: string) => rootLocator.locator(selector),
    getByRole: (role: string, opts?: { name?: string; exact?: boolean }) => rootLocator.getByRole(role, opts),
    getByText: (text: string, opts?: { exact?: boolean }) => rootLocator.getByText(text, opts),
    getByLabel: (text: string, opts?: { exact?: boolean }) => rootLocator.getByLabel(text, opts),
    getByPlaceholder: (text: string, opts?: { exact?: boolean }) => rootLocator.getByPlaceholder(text, opts),
    getByTestId: (id: string) => rootLocator.getByTestId(id),

    screenshot: (opts: { fullPage?: boolean; quality?: number; annotate?: boolean; emit?: boolean } = {}) =>
      tracked("screenshot", opts.annotate ? "som" : undefined, () => media.captureScreenshot(opts)),

    zoom: (rect: { x: number; y: number; width: number; height: number; scale?: number; emit?: boolean }) =>
      tracked("zoom", `${Math.round(rect.width)}x${Math.round(rect.height)}`, () =>
        media.captureClip({ ...rect, quality: 92 })
      ),

    logs: async (): Promise<LogEntry[]> => {
      if (handle.mode === "extension") {
        return await relay.callExtension<LogEntry[]>("getLogs", { tabId: handle.tabId });
      }
      return handle.cdpTargetId ? cdp.getLogs(handle.cdpTargetId) : [];
    },

    network: async (
      opts: { statusMin?: number; failedOnly?: boolean; urlContains?: string; limit?: number } = {}
    ): Promise<NetworkEntry[]> => {
      let items: NetworkEntry[];
      if (handle.mode === "extension") {
        items = await relay.callExtension<NetworkEntry[]>("getNetwork", { tabId: handle.tabId });
      } else {
        items = handle.cdpTargetId ? cdp.getNetwork(handle.cdpTargetId) : [];
      }
      if (opts.failedOnly) {
        items = items.filter((i) => i.failed || (typeof i.status === "number" && i.status >= 400));
      }
      if (typeof opts.statusMin === "number") {
        items = items.filter((i) => typeof i.status === "number" && i.status >= opts.statusMin!);
      }
      if (opts.urlContains) {
        const needle = opts.urlContains.toLowerCase();
        items = items.filter((i) => i.url.toLowerCase().includes(needle));
      }
      if (typeof opts.limit === "number" && opts.limit > 0) {
        items = items.slice(-opts.limit);
      }
      return items;
    },

    frames: async () => {
      type RawFrameNode = {
        frame: { id: string; parentId?: string; name?: string; url: string };
        childFrames?: RawFrameNode[];
      };
      const res = (await ctx.sendCdp(handle, "Page.getFrameTree")) as { frameTree?: RawFrameNode };
      const flat: Array<{ frameId: string; parentId?: string; name?: string; url: string }> = [];
      const walk = (node?: RawFrameNode) => {
        if (!node?.frame) return;
        flat.push({
          frameId: node.frame.id,
          parentId: node.frame.parentId,
          name: node.frame.name || undefined,
          url: node.frame.url,
        });
        for (const child of node.childFrames ?? []) {
          walk(child);
        }
      };
      walk(res.frameTree);
      return flat;
    },

    evalInFrame: async <T = unknown>(frameId: string, expression: string): Promise<T> => {
      const world = (await ctx.sendCdp(handle, "Page.createIsolatedWorld", {
        frameId,
        worldName: "agy_cua",
        grantUniveralAccess: false,
      })) as { executionContextId?: number };
      if (typeof world.executionContextId !== "number") {
        throw new Error(`Failed to create isolated world in frame '${frameId}'.`);
      }
      const res = (await ctx.sendCdp(handle, "Runtime.evaluate", {
        contextId: world.executionContextId,
        expression,
        awaitPromise: true,
        returnByValue: true,
      })) as {
        result?: { value?: T };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      };
      if (res.exceptionDetails) {
        throw new Error(
          res.exceptionDetails.exception?.description ??
            res.exceptionDetails.text ??
            `Frame evaluation failed in '${frameId}'`
        );
      }
      return res.result?.value as T;
    },

    setInputFiles: async (refOrSelector: string, files: string[]) =>
      tracked("setInputFiles", refOrSelector, async () => {
        assertWritable();
        const resolvedFiles = assertSafeUploadFilePaths(files);
        if (/^e\d+$/.test(refOrSelector)) {
          const target = handle.refs.get(refOrSelector);
          if (!target?.backendDOMNodeId) {
            throw new Error(`Unknown or non-DOM ref '${refOrSelector}'. Call tab.ax.snapshot() first.`);
          }
          await ctx.sendCdp(handle, "DOM.setFileInputFiles", {
            backendNodeId: target.backendDOMNodeId,
            files: resolvedFiles,
          });
          return { target: refOrSelector, files: resolvedFiles.map((f) => path.basename(f)) };
        }

        const evalRes = (await ctx.sendCdp(handle, "Runtime.evaluate", {
          expression: `document.querySelector(${JSON.stringify(refOrSelector)})`,
          returnByValue: false,
        })) as { result?: { objectId?: string } };
        const objectId = evalRes.result?.objectId;
        if (!objectId) {
          throw new Error(`File input not found for selector '${refOrSelector}'.`);
        }
        try {
          await ctx.sendCdp(handle, "DOM.setFileInputFiles", {
            objectId,
            files: resolvedFiles,
          });
        } catch {
          // Older Chromium builds require DOM.getDocument before DOM.requestNode resolves a nodeId.
          await ctx.sendCdp(handle, "DOM.getDocument", { depth: 0 });
          const reqNode = (await ctx.sendCdp(handle, "DOM.requestNode", { objectId })) as { nodeId?: number };
          if (typeof reqNode.nodeId !== "number" || reqNode.nodeId === 0) {
            throw new Error(`Could not resolve DOM nodeId for '${refOrSelector}'.`);
          }
          await ctx.sendCdp(handle, "DOM.setFileInputFiles", {
            nodeId: reqNode.nodeId,
            files: resolvedFiles,
          });
        }
        return { target: refOrSelector, files: resolvedFiles.map((f) => path.basename(f)) };
      }),

    drag: async (opts: { fromX: number; fromY: number; toX: number; toY: number; steps?: number }) =>
      tracked(
        "drag",
        `${Math.round(opts.fromX)},${Math.round(opts.fromY)}->${Math.round(opts.toX)},${Math.round(opts.toY)}`,
        async () => {
          assertWritable();
          const steps = Math.max(2, Math.min(opts.steps ?? 10, 40));
          await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
            type: "mouseMoved",
            x: opts.fromX,
            y: opts.fromY,
          });
          await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
            type: "mousePressed",
            x: opts.fromX,
            y: opts.fromY,
            button: "left",
            clickCount: 1,
          });
          for (let i = 1; i <= steps; i += 1) {
            const t = i / steps;
            await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
              type: "mouseMoved",
              x: opts.fromX + (opts.toX - opts.fromX) * t,
              y: opts.fromY + (opts.toY - opts.fromY) * t,
              button: "left",
            });
          }
          await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: opts.toX,
            y: opts.toY,
            button: "left",
            clickCount: 1,
          });
          return {
            from: [Math.round(opts.fromX), Math.round(opts.fromY)],
            to: [Math.round(opts.toX), Math.round(opts.toY)],
          };
        }
      ),

    markDeliverable: () => {
      handle.turnMark = "deliverable";
      return { tabId: handle.tabId, turnMark: "deliverable" as const };
    },

    markHandoff: () => {
      handle.turnMark = "handoff";
      return { tabId: handle.tabId, turnMark: "handoff" as const };
    },

    requestUserTakeover: async (reason = "Human action requested (login, 2FA, CAPTCHA, or approval).") => {
      handle.turnMark = "handoff";
      if (handle.mode === "extension" && relay.isConnected()) {
        await relay
          .callExtension("setBadgeNotice", { text: "USER", color: "#DC2626" })
          .catch(() => {});
      }
      actionLog?.record({
        surface: "chrome",
        action: "requestUserTakeover",
        target: `tab:${handle.tabId}`,
        ok: true,
        elapsedMs: 0,
        detail: reason,
      });
      return { takeoverRequested: true, tabId: handle.tabId, reason };
    },

    clipboard: {
      readText: async (): Promise<string> => {
        if (clipboard) return await clipboard.readText();
        return await evalPage<string>("navigator.clipboard.readText()");
      },
      writeText: async (text: string): Promise<{ ok: boolean }> => {
        if (clipboard) {
          await clipboard.writeText(text);
          return { ok: true };
        }
        await evalPage(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
        return { ok: true };
      },
    },

    release: async () => {
      if (handle.mode === "extension") {
        await relay.callExtension("releaseTab", { tabId: handle.tabId }).catch(() => {});
      } else if (handle.cdpTargetId) {
        cdp.detach(handle.cdpTargetId);
      }
      onRemoved(handle.tabKey);
    },

    close: async () => {
      if (handle.mode === "extension") {
        await relay.callExtension("closeTab", { tabId: handle.tabId });
      } else if (handle.cdpTargetId) {
        await cdp.closePage(handle.cdpTargetId);
      }
      onRemoved(handle.tabKey);
    },

    ax: createTabAxApi({
      tabId: handle.tabId,
      getRefs: () => handle.refs,
      sendCdp: cdpFn,
      tracked,
      assertWritable,
      resolveDomBoxCenter,
      adaptiveSettle,
      takeAxSnapshot,
      captureScreenshot: media.captureScreenshot,
      onEmitText,
    }),
  };
}
