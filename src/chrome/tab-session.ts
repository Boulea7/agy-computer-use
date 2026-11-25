import crypto from "node:crypto";
import path from "node:path";
import { AXDiffStore, normalizeCDPAXTree, type CDPAXNode } from "../core/ax-diff.js";
import { assertSafeBrowserUrl, assertSafeUploadFilePaths } from "../core/safety.js";
import { persistScreenshot } from "../core/screenshots.js";
import type { ImageOutput, RefTarget } from "../types.js";
import { DirectCdpClient, type ChromeDialogInfo, type LogEntry, type NetworkEntry } from "./cdp-client.js";
import { parseCdpKeyChord, parseCdpModifiers } from "./keys.js";
import { TabLocator, type CaptureClipFn, type CdpSendFn } from "./locators.js";
import {
  buildAdaptiveSettleScript,
  buildWaitForScript,
  READABLE_CONTENT_SCRIPT,
  WEB_SOM_CLEANUP_SCRIPT,
  WEB_SOM_INJECT_SCRIPT,
} from "./page-scripts.js";
import { ChromeRelayServer } from "./relay-server.js";

export interface ClaimedTabHandle {
  tabKey: string;
  mode: "extension" | "cdp";
  tabId: number;
  cdpTargetId?: string;
  windowId: number;
  snapshotId?: string;
  refs: Map<string, RefTarget>;
}

export interface TabSessionContext {
  handle: ClaimedTabHandle;
  sendCdp: <T = unknown>(handle: ClaimedTabHandle, method: string, params?: Record<string, unknown>) => Promise<T>;
  relay: ChromeRelayServer;
  cdp: DirectCdpClient;
  axDiff: AXDiffStore;
  onImage?: (img: ImageOutput) => void;
  onRemoved: (tabKey: string) => void;
}

export function createTabSession(ctx: TabSessionContext) {
  const { handle, relay, cdp, axDiff, onImage, onRemoved } = ctx;
  const cdpFn: CdpSendFn = <T = unknown>(method: string, params: Record<string, unknown> = {}) =>
    ctx.sendCdp<T>(handle, method, params);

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

  const dispatchMouse = async (x: number, y: number, button = "left", count = 1, modifiers = 0) => {
    await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x,
      y,
      modifiers,
    });
    for (let i = 1; i <= count; i += 1) {
      await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
        type: "mousePressed",
        x,
        y,
        button,
        clickCount: i,
        modifiers,
      });
      await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x,
        y,
        button,
        clickCount: i,
        modifiers,
      });
    }
  };

  const captureClip: CaptureClipFn = async (rect) => {
    const res = (await ctx.sendCdp(handle, "Page.captureScreenshot", {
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
      onImage?.({
        base64: out.base64,
        mimeType: out.mimeType,
        filepath: out.filepath,
        label: `Chrome clip tab ${handle.tabId}`,
      });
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
        annotations = (await evalPage<typeof annotations>(WEB_SOM_INJECT_SCRIPT)) ?? [];
      }
      const res = (await ctx.sendCdp(handle, "Page.captureScreenshot", {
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
        onImage?.({
          base64: out.base64,
          mimeType: out.mimeType,
          filepath: out.filepath,
          label: `Chrome tab ${handle.tabId}`,
        });
      }
      return out;
    } finally {
      if (opts.annotate) {
        await evalPage(WEB_SOM_CLEANUP_SCRIPT).catch(() => {});
      }
    }
  };

  const takeAxSnapshot = async (
    opts: { disableDiff?: boolean; query?: string; includeScreenshot?: boolean; annotate?: boolean } = {}
  ) => {
    const [meta, treeRes] = await Promise.all([
      evalPage<{ title: string; url: string }>("({ title: document.title, url: location.href })"),
      ctx.sendCdp(handle, "Accessibility.getFullAXTree") as Promise<{ nodes?: CDPAXNode[] }>,
    ]);
    const snapshotId = `web_${crypto.randomBytes(5).toString("hex")}`;
    const normalized = normalizeCDPAXTree(treeRes.nodes ?? []);
    const header = `[Chrome Tab ${handle.tabId} | ${JSON.stringify(meta.title)} | ${meta.url} | ${snapshotId}]`;
    const formatted = axDiff.format({
      targetKey: `tab:${handle.tabKey}`,
      snapshotId,
      header,
      root: normalized,
      disableDiff: opts.disableDiff,
      query: opts.query,
    });
    handle.snapshotId = snapshotId;
    handle.refs = formatted.refs;

    let screenshot: Awaited<ReturnType<typeof captureScreenshot>> | undefined;
    if (opts.includeScreenshot) {
      screenshot = await captureScreenshot({ annotate: opts.annotate, emit: true });
    }

    return {
      snapshotId,
      title: meta.title,
      url: meta.url,
      text: formatted.text,
      isDiff: formatted.isDiff,
      screenshot,
    };
  };

  const rootLocator = new TabLocator(cdpFn, { steps: [] }, adaptiveSettle, captureClip);

  return {
    id: handle.tabId,
    windowId: handle.windowId,
    mode: handle.mode,

    goto: async (url: string, opts: { settleMs?: number } = {}) => {
      assertSafeBrowserUrl(url);
      const nav = await ctx.sendCdp(handle, "Page.navigate", { url });
      await adaptiveSettle(opts.settleMs);
      return nav;
    },

    back: async () => {
      const hist = (await ctx.sendCdp(handle, "Page.getNavigationHistory")) as {
        currentIndex: number;
        entries: Array<{ id: number }>;
      };
      if (hist.currentIndex > 0) {
        await ctx.sendCdp(handle, "Page.navigateToHistoryEntry", {
          entryId: hist.entries[hist.currentIndex - 1].id,
        });
      }
    },

    forward: async () => {
      const hist = (await ctx.sendCdp(handle, "Page.getNavigationHistory")) as {
        currentIndex: number;
        entries: Array<{ id: number }>;
      };
      if (hist.currentIndex + 1 < hist.entries.length) {
        await ctx.sendCdp(handle, "Page.navigateToHistoryEntry", {
          entryId: hist.entries[hist.currentIndex + 1].id,
        });
      }
    },

    reload: async (ignoreCache = false) => {
      return await ctx.sendCdp(handle, "Page.reload", { ignoreCache });
    },

    eval: evalPage,

    content: async (opts: { maxChars?: number } = {}): Promise<string> => {
      const maxChars = opts.maxChars ?? 16_000;
      return await evalPage<string>(`(${READABLE_CONTENT_SCRIPT})(${Number(maxChars)})`);
    },

    waitFor: async (opts: {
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
        // Watch URL-only conditions via short polls; watch DOM changes with MutationObserver.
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

    screenshot: captureScreenshot,

    zoom: (rect: { x: number; y: number; width: number; height: number; scale?: number; emit?: boolean }) =>
      captureClip({ ...rect, quality: 92 }),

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

    setInputFiles: async (refOrSelector: string, files: string[]) => {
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
    },

    drag: async (opts: { fromX: number; fromY: number; toX: number; toY: number; steps?: number }) => {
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

    ax: {
      snapshot: takeAxSnapshot,
      write: async (
        mode: "state" | "screenshot" | "both" = "state",
        opts: { disableDiff?: boolean; query?: string; annotate?: boolean } = {}
      ) => {
        if (mode === "screenshot") {
          const shot = await captureScreenshot({ annotate: opts.annotate, emit: true });
          return { screenshot: shot };
        }
        return await takeAxSnapshot({
          disableDiff: opts.disableDiff,
          query: opts.query,
          includeScreenshot: mode === "both",
          annotate: opts.annotate,
        });
      },

      click: async (
        ref: string,
        opts: { button?: "left" | "right" | "middle"; clickCount?: number; key?: string; settleMs?: number } = {}
      ) => {
        const { cx, cy } = await resolveDomBoxCenter(ref);
        const modifiers = parseCdpModifiers(opts.key);
        await dispatchMouse(cx, cy, opts.button ?? "left", opts.clickCount ?? 1, modifiers);
        await adaptiveSettle(opts.settleMs);
        return { clicked: ref, x: Math.round(cx), y: Math.round(cy) };
      },

      setValue: async (ref: string, value: string) => {
        const target = handle.refs.get(ref);
        if (!target?.backendDOMNodeId) {
          throw new Error(`Unknown or non-DOM ref '${ref}'. Call tab.ax.snapshot() first.`);
        }
        await ctx.sendCdp(handle, "DOM.focus", { backendNodeId: target.backendDOMNodeId });
        const resolved = (await ctx.sendCdp(handle, "DOM.resolveNode", {
          backendNodeId: target.backendDOMNodeId,
        })) as { object?: { objectId?: string } };
        const objectId = resolved.object?.objectId;
        if (!objectId) {
          throw new Error(`Could not resolve DOM node for '${ref}'.`);
        }
        await ctx.sendCdp(handle, "Runtime.callFunctionOn", {
          objectId,
          arguments: [{ value }],
          functionDeclaration: `function(val) {
            this.focus();
            if ("value" in this) {
              const proto = Object.getPrototypeOf(this);
              const desc = proto ? Object.getOwnPropertyDescriptor(proto, "value") : null;
              if (desc && desc.set) { desc.set.call(this, val); } else { this.value = val; }
            } else if (this.isContentEditable) {
              this.textContent = val;
            }
            this.dispatchEvent(new Event("input", { bubbles: true }));
            this.dispatchEvent(new Event("change", { bubbles: true }));
          }`,
        });
        return { ref, valueLength: value.length };
      },

      typeText: async (ref: string | null, text: string) => {
        if (ref) {
          const target = handle.refs.get(ref);
          if (!target?.backendDOMNodeId) {
            throw new Error(`Unknown or non-DOM ref '${ref}'. Call tab.ax.snapshot() first.`);
          }
          await ctx.sendCdp(handle, "DOM.focus", { backendNodeId: target.backendDOMNodeId });
        }
        await ctx.sendCdp(handle, "Input.insertText", { text });
        return { typed: text.length };
      },

      pressKey: async (ref: string | null, chord: string, opts: { settleMs?: number } = {}) => {
        if (ref) {
          const target = handle.refs.get(ref);
          if (target?.backendDOMNodeId) {
            await ctx.sendCdp(handle, "DOM.focus", { backendNodeId: target.backendDOMNodeId });
          }
        }
        const { key, code, keyCode, modifiers } = parseCdpKeyChord(chord);
        await ctx.sendCdp(handle, "Input.dispatchKeyEvent", {
          type: "keyDown",
          key,
          code,
          windowsVirtualKeyCode: keyCode,
          nativeVirtualKeyCode: keyCode,
          modifiers,
        });
        await ctx.sendCdp(handle, "Input.dispatchKeyEvent", {
          type: "keyUp",
          key,
          code,
          windowsVirtualKeyCode: keyCode,
          nativeVirtualKeyCode: keyCode,
          modifiers,
        });
        await adaptiveSettle(opts.settleMs);
        return { pressed: chord };
      },

      scroll: async (
        target: string | [number, number],
        directionOrDelta: "up" | "down" | "left" | "right" | { deltaX?: number; deltaY?: number },
        amount = 400
      ) => {
        let x = 320;
        let y = 320;
        if (Array.isArray(target)) {
          [x, y] = target;
        } else {
          const box = await resolveDomBoxCenter(target);
          x = box.cx;
          y = box.cy;
        }

        let deltaX = 0;
        let deltaY = 0;
        if (typeof directionOrDelta === "string") {
          if (directionOrDelta === "down") deltaY = amount;
          if (directionOrDelta === "up") deltaY = -amount;
          if (directionOrDelta === "right") deltaX = amount;
          if (directionOrDelta === "left") deltaX = -amount;
        } else {
          deltaX = directionOrDelta.deltaX ?? 0;
          deltaY = directionOrDelta.deltaY ?? 0;
        }

        await ctx.sendCdp(handle, "Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x,
          y,
          deltaX,
          deltaY,
        });
        return { x: Math.round(x), y: Math.round(y), deltaX, deltaY };
      },
    },
  };
}
