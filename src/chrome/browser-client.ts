import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AXDiffStore, normalizeCDPAXTree, type CDPAXNode } from "../core/ax-diff.js";
import { assertSafeBrowserUrl, assertSafeUploadFilePaths } from "../core/safety.js";
import type { ChromeTabInfo, ImageOutput, RefTarget } from "../types.js";
import { DirectCdpClient, type ChromeDialogInfo, type LogEntry, type NetworkEntry } from "./cdp-client.js";
import { TabLocator, type CaptureClipFn, type CdpSendFn } from "./locators.js";
import { ChromeRelayServer } from "./relay-server.js";

interface ClaimedTabHandle {
  tabKey: string;
  mode: "extension" | "cdp";
  tabId: number;
  cdpTargetId?: string;
  windowId: number;
  snapshotId?: string;
  refs: Map<string, RefTarget>;
}

const KEY_CODE_MAP: Record<string, { key: string; code: string; keyCode: number }> = {
  return: { key: "Enter", code: "Enter", keyCode: 13 },
  enter: { key: "Enter", code: "Enter", keyCode: 13 },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  space: { key: " ", code: "Space", keyCode: 32 },
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  page_up: { key: "PageUp", code: "PageUp", keyCode: 33 },
  page_down: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

const WEB_SOM_INJECT_SCRIPT = `(() => {
  const existing = document.getElementById("__agy_som_overlay__");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "__agy_som_overlay__";
  overlay.setAttribute("data-agy-som-overlay", "true");
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: "2147483647",
    margin: "0",
    padding: "0",
  });

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const selectors = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="textbox"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"]';
  const candidates = Array.from(document.querySelectorAll(selectors));
  const annotations = [];
  let idx = 0;

  for (const el of candidates) {
    if (idx >= 80) break;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) continue;
    if (r.bottom < 0 || r.right < 0 || r.top > vh || r.left > vw) continue;

    idx += 1;
    const ref = "w" + idx;

    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed",
      left: Math.max(0, r.left) + "px",
      top: Math.max(0, r.top) + "px",
      width: Math.min(vw - Math.max(0, r.left), r.width) + "px",
      height: Math.min(vh - Math.max(0, r.top), r.height) + "px",
      border: "1.5px solid #ea580c",
      boxSizing: "border-box",
      pointerEvents: "none",
    });

    const badge = document.createElement("span");
    badge.textContent = ref;
    Object.assign(badge.style, {
      position: "absolute",
      left: "0",
      top: "-14px",
      background: "#ea580c",
      color: "#ffffff",
      fontFamily: "ui-monospace, Menlo, monospace",
      fontSize: "10px",
      fontWeight: "700",
      lineHeight: "12px",
      padding: "1px 4px",
      borderRadius: "3px",
      whiteSpace: "nowrap",
    });
    if (r.top < 16) badge.style.top = "0px";

    box.appendChild(badge);
    overlay.appendChild(box);

    annotations.push({
      ref,
      role: el.getAttribute("role") || el.tagName.toLowerCase(),
      text: (el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ").trim().slice(0, 80),
      rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    });
  }

  (document.documentElement || document.body).appendChild(overlay);
  return annotations;
})()`;

const WEB_SOM_CLEANUP_SCRIPT = `(() => {
  const existing = document.getElementById("__agy_som_overlay__");
  if (existing) existing.remove();
  return true;
})()`;

const READABLE_CONTENT_SCRIPT = `((maxChars) => {
  const norm = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const root = document.querySelector("main, article, [role='main']") || document.body;
  const lines = ["# " + norm(document.title || "Untitled"), "URL: " + location.href, ""];
  const seen = new Set();

  if (root) {
    const els = root.querySelectorAll("h1, h2, h3, h4, p, li, blockquote, pre, td, th, a[href]");
    for (const el of els) {
      if (el.closest("nav, footer, script, style, noscript")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const tag = el.tagName.toLowerCase();
      if (tag === "a" && el.closest("p, li, h1, h2, h3, h4")) continue;
      const txt = norm(el.innerText || el.textContent || "");
      if (!txt || seen.has(txt)) continue;
      seen.add(txt);

      if (tag === "h1") lines.push("# " + txt);
      else if (tag === "h2") lines.push("## " + txt);
      else if (tag === "h3" || tag === "h4") lines.push("### " + txt);
      else if (tag === "li") lines.push("- " + txt);
      else if (tag === "a") lines.push("[" + txt + "](" + el.href + ")");
      else lines.push(txt);
    }
  }

  let out = lines.join("\\n");
  if (out.length > maxChars) {
    out = out.slice(0, maxChars) + "\\n... [truncated]";
  }
  return out;
})`;

function persistBrowserScreenshot(base64: string): string {
  const dir = path.join(os.homedir(), ".cache", "agy-computer-use", "screenshots");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const filePath = path.join(dir, `chrome-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.jpg`);
  fs.writeFileSync(filePath, Buffer.from(base64, "base64"), { mode: 0o600 });
  return filePath;
}

export class ChromeBrowserClient {
  private readonly claimed = new Map<string, ClaimedTabHandle>();
  private readonly cdpTargetIdToNumeric = new Map<string, number>();
  private readonly numericToCdpTargetId = new Map<number, string>();
  private nextSyntheticTabId = 100_000;

  constructor(
    private readonly relay: ChromeRelayServer,
    private readonly cdp: DirectCdpClient,
    private readonly axDiff: AXDiffStore,
    private readonly onImage?: (img: ImageOutput) => void
  ) {
    this.relay.onEvent((event, data) => {
      if ((event === "tabDetached" || event === "tabClosed") && data && typeof data === "object") {
        const tid = (data as { tabId?: number }).tabId;
        if (typeof tid === "number") {
          const key = `ext:${tid}`;
          this.claimed.delete(key);
          this.axDiff.clear(`tab:${key}`);
        }
      }
    });
  }

  async getStatus() {
    const relayStatus = this.relay.getStatus();
    const cdpAvailable = relayStatus.extensionConnected ? false : await this.cdp.isAvailable();
    const backend: "extension" | "cdp" | "disconnected" = relayStatus.extensionConnected
      ? "extension"
      : cdpAvailable
        ? "cdp"
        : "disconnected";

    return {
      backend,
      relay: relayStatus,
      cdpAvailable,
      claimedTabs: [...this.claimed.values()].map((c) => ({
        mode: c.mode,
        tabId: c.tabId,
        windowId: c.windowId,
      })),
    };
  }

  private async resolveBackend(): Promise<"extension" | "cdp"> {
    if (this.relay.isConnected()) return "extension";
    if (await this.cdp.isAvailable()) return "cdp";
    const status = this.relay.getStatus();
    throw new Error(
      `No Chrome backend connected. Either connect the 'AGY Chrome Bridge' extension to ws://127.0.0.1:${status.port}/ext, or start Chrome with --remote-debugging-port=9222.`
    );
  }

  private async sendCdp<T = unknown>(
    handle: ClaimedTabHandle,
    method: string,
    params: Record<string, unknown> = {}
  ): Promise<T> {
    if (handle.mode === "extension") {
      return await this.relay.callExtension<T>("cdp", {
        tabId: handle.tabId,
        method,
        params,
      });
    }
    if (!handle.cdpTargetId) {
      throw new Error(`Missing CDP targetId for tab ${handle.tabId}`);
    }
    return await this.cdp.send<T>(handle.cdpTargetId, method, params);
  }

  private wrapTab(handle: ClaimedTabHandle) {
    const self = this;
    const cdpFn: CdpSendFn = <T = unknown>(method: string, params: Record<string, unknown> = {}) =>
      self.sendCdp<T>(handle, method, params);
    const noopSettle = async () => {};

    const resolveDomBoxCenter = async (ref: string) => {
      const target = handle.refs.get(ref);
      if (!target) {
        throw new Error(
          `Unknown ref '${ref}' on Chrome tab ${handle.tabId}. Call tab.ax.snapshot() first.`
        );
      }
      if (!target.backendDOMNodeId) {
        throw new Error(`Ref '${ref}' has no backendDOMNodeId for DOM coordinate lookup.`);
      }
      await self
        .sendCdp(handle, "DOM.scrollIntoViewIfNeeded", {
          backendNodeId: target.backendDOMNodeId,
        })
        .catch(() => {});

      const box = (await self.sendCdp(handle, "DOM.getBoxModel", {
        backendNodeId: target.backendDOMNodeId,
      })) as { model?: { content?: number[] } };

      const quad = box.model?.content;
      if (!quad || quad.length < 8) {
        throw new Error(`Element '${ref}' is not visible or has no box model.`);
      }
      const xs = [quad[0], quad[2], quad[4], quad[6]];
      const ys = [quad[1], quad[3], quad[5], quad[7]];
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      return { cx, cy, target };
    };

    const dispatchMouse = async (x: number, y: number, button = "left", count = 1, modifiers = 0) => {
      await self.sendCdp(handle, "Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x,
        y,
        modifiers,
      });
      for (let i = 1; i <= count; i += 1) {
        await self.sendCdp(handle, "Input.dispatchMouseEvent", {
          type: "mousePressed",
          x,
          y,
          button,
          clickCount: i,
          modifiers,
        });
        await self.sendCdp(handle, "Input.dispatchMouseEvent", {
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
      const res = (await self.sendCdp(handle, "Page.captureScreenshot", {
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
      const filepath = persistBrowserScreenshot(res.data);
      const out = {
        filepath,
        mimeType: "image/jpeg",
        base64: res.data,
      };
      if (rect.emit !== false) {
        self.onImage?.({
          base64: out.base64,
          mimeType: out.mimeType,
          filepath: out.filepath,
          label: `Chrome clip tab ${handle.tabId}`,
        });
      }
      return out;
    };

    const rootLocator = new TabLocator(cdpFn, { steps: [] }, noopSettle, captureClip);

    const evalPage = async <T = unknown>(expression: string): Promise<T> => {
      const res = (await self.sendCdp(handle, "Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })) as {
        result?: { value?: T; description?: string };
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
        const res = (await self.sendCdp(handle, "Page.captureScreenshot", {
          format: "jpeg",
          quality: opts.quality ?? 82,
          captureBeyondViewport: opts.fullPage ?? false,
        })) as { data: string };
        const filepath = persistBrowserScreenshot(res.data);
        const out = {
          filepath,
          mimeType: "image/jpeg",
          base64: res.data,
          annotations: opts.annotate ? annotations : undefined,
        };
        if (opts.emit !== false) {
          self.onImage?.({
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
        self.sendCdp(handle, "Accessibility.getFullAXTree") as Promise<{ nodes?: CDPAXNode[] }>,
      ]);
      const snapshotId = `web_${crypto.randomBytes(5).toString("hex")}`;
      const normalized = normalizeCDPAXTree(treeRes.nodes ?? []);
      const header = `[Chrome Tab ${handle.tabId} | ${JSON.stringify(meta.title)} | ${meta.url} | ${snapshotId}]`;
      const formatted = self.axDiff.format({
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

    const tabApi = {
      id: handle.tabId,
      windowId: handle.windowId,
      mode: handle.mode,

      goto: async (url: string, opts: { settleMs?: number } = {}) => {
        assertSafeBrowserUrl(url);
        const nav = await self.sendCdp(handle, "Page.navigate", { url });
        if ((opts.settleMs ?? 250) > 0) {
          await new Promise((r) => setTimeout(r, opts.settleMs ?? 250));
        }
        return nav;
      },

      back: async () => {
        const hist = (await self.sendCdp(handle, "Page.getNavigationHistory")) as {
          currentIndex: number;
          entries: Array<{ id: number }>;
        };
        if (hist.currentIndex > 0) {
          await self.sendCdp(handle, "Page.navigateToHistoryEntry", {
            entryId: hist.entries[hist.currentIndex - 1].id,
          });
        }
      },

      forward: async () => {
        const hist = (await self.sendCdp(handle, "Page.getNavigationHistory")) as {
          currentIndex: number;
          entries: Array<{ id: number }>;
        };
        if (hist.currentIndex + 1 < hist.entries.length) {
          await self.sendCdp(handle, "Page.navigateToHistoryEntry", {
            entryId: hist.entries[hist.currentIndex + 1].id,
          });
        }
      },

      reload: async (ignoreCache = false) => {
        return await self.sendCdp(handle, "Page.reload", { ignoreCache });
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
        const pollMs = opts.pollMs ?? 100;
        const deadline = Date.now() + timeoutMs;

        while (Date.now() <= deadline) {
          const matched = await evalPage<boolean>(
            `(() => {
              const cond = ${JSON.stringify(opts)};
              if (cond.url && !location.href.includes(cond.url)) return false;
              if (cond.selector && !document.querySelector(cond.selector)) return false;
              if (cond.text) {
                const bodyText = (document.body?.innerText || "").replace(/\\s+/g, " ");
                if (!bodyText.includes(cond.text)) return false;
              }
              return true;
            })()`
          );
          if (matched) return { ok: true };
          await new Promise((r) => setTimeout(r, pollMs));
        }
        throw new Error(`tab.waitFor timed out after ${timeoutMs}ms: ${JSON.stringify(opts)}`);
      },

      getDialog: async (): Promise<ChromeDialogInfo | null> => {
        if (handle.mode === "extension") {
          return await self.relay.callExtension<ChromeDialogInfo | null>("getDialog", {
            tabId: handle.tabId,
          });
        }
        return handle.cdpTargetId ? self.cdp.getDialog(handle.cdpTargetId) : null;
      },

      handleDialog: async (opts: { accept: boolean; promptText?: string }) => {
        await self.sendCdp(handle, "Page.handleJavaScriptDialog", {
          accept: opts.accept,
          promptText: opts.promptText,
        });
        if (handle.mode === "cdp" && handle.cdpTargetId) {
          self.cdp.clearDialog(handle.cdpTargetId);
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
          return await self.relay.callExtension<LogEntry[]>("getLogs", { tabId: handle.tabId });
        }
        return handle.cdpTargetId ? self.cdp.getLogs(handle.cdpTargetId) : [];
      },

      network: async (opts: {
        statusMin?: number;
        failedOnly?: boolean;
        urlContains?: string;
        limit?: number;
      } = {}): Promise<NetworkEntry[]> => {
        let items: NetworkEntry[];
        if (handle.mode === "extension") {
          items = await self.relay.callExtension<NetworkEntry[]>("getNetwork", { tabId: handle.tabId });
        } else {
          items = handle.cdpTargetId ? self.cdp.getNetwork(handle.cdpTargetId) : [];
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
        const res = (await self.sendCdp(handle, "Page.getFrameTree")) as { frameTree?: RawFrameNode };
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
        const world = (await self.sendCdp(handle, "Page.createIsolatedWorld", {
          frameId,
          worldName: "agy_cua",
          grantUniveralAccess: false,
        })) as { executionContextId?: number };
        if (typeof world.executionContextId !== "number") {
          throw new Error(`Failed to create isolated world in frame '${frameId}'.`);
        }
        const res = (await self.sendCdp(handle, "Runtime.evaluate", {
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
          await self.sendCdp(handle, "DOM.setFileInputFiles", {
            backendNodeId: target.backendDOMNodeId,
            files: resolvedFiles,
          });
          return { target: refOrSelector, files: resolvedFiles.map((f) => path.basename(f)) };
        }

        const evalRes = (await self.sendCdp(handle, "Runtime.evaluate", {
          expression: `document.querySelector(${JSON.stringify(refOrSelector)})`,
          returnByValue: false,
        })) as { result?: { objectId?: string } };
        const objectId = evalRes.result?.objectId;
        if (!objectId) {
          throw new Error(`File input not found for selector '${refOrSelector}'.`);
        }
        try {
          await self.sendCdp(handle, "DOM.setFileInputFiles", {
            objectId,
            files: resolvedFiles,
          });
        } catch {
          await self.sendCdp(handle, "DOM.getDocument", { depth: 0 });
          const reqNode = (await self.sendCdp(handle, "DOM.requestNode", { objectId })) as { nodeId?: number };
          if (typeof reqNode.nodeId !== "number" || reqNode.nodeId === 0) {
            throw new Error(`Could not resolve DOM nodeId for '${refOrSelector}'.`);
          }
          await self.sendCdp(handle, "DOM.setFileInputFiles", {
            nodeId: reqNode.nodeId,
            files: resolvedFiles,
          });
        }
        return { target: refOrSelector, files: resolvedFiles.map((f) => path.basename(f)) };
      },

      drag: async (opts: {
        fromX: number;
        fromY: number;
        toX: number;
        toY: number;
        steps?: number;
      }) => {
        const steps = Math.max(2, Math.min(opts.steps ?? 10, 40));
        await self.sendCdp(handle, "Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: opts.fromX,
          y: opts.fromY,
        });
        await self.sendCdp(handle, "Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: opts.fromX,
          y: opts.fromY,
          button: "left",
          clickCount: 1,
        });
        for (let i = 1; i <= steps; i += 1) {
          const t = i / steps;
          await self.sendCdp(handle, "Input.dispatchMouseEvent", {
            type: "mouseMoved",
            x: opts.fromX + (opts.toX - opts.fromX) * t,
            y: opts.fromY + (opts.toY - opts.fromY) * t,
            button: "left",
          });
        }
        await self.sendCdp(handle, "Input.dispatchMouseEvent", {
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
          await self.relay.callExtension("releaseTab", { tabId: handle.tabId }).catch(() => {});
        } else if (handle.cdpTargetId) {
          self.cdp.detach(handle.cdpTargetId);
        }
        self.claimed.delete(handle.tabKey);
        self.axDiff.clear(`tab:${handle.tabKey}`);
      },

      close: async () => {
        if (handle.mode === "extension") {
          await self.relay.callExtension("closeTab", { tabId: handle.tabId });
        } else if (handle.cdpTargetId) {
          await self.cdp.closePage(handle.cdpTargetId);
        }
        self.claimed.delete(handle.tabKey);
        self.axDiff.clear(`tab:${handle.tabKey}`);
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
          if ((opts.settleMs ?? 120) > 0) {
            await new Promise((r) => setTimeout(r, opts.settleMs ?? 120));
          }
          return { clicked: ref, x: Math.round(cx), y: Math.round(cy) };
        },

        setValue: async (ref: string, value: string) => {
          const target = handle.refs.get(ref);
          if (!target?.backendDOMNodeId) {
            throw new Error(`Unknown or non-DOM ref '${ref}'. Call tab.ax.snapshot() first.`);
          }
          await self.sendCdp(handle, "DOM.focus", { backendNodeId: target.backendDOMNodeId });
          const resolved = (await self.sendCdp(handle, "DOM.resolveNode", {
            backendNodeId: target.backendDOMNodeId,
          })) as { object?: { objectId?: string } };
          const objectId = resolved.object?.objectId;
          if (!objectId) {
            throw new Error(`Could not resolve DOM node for '${ref}'.`);
          }
          await self.sendCdp(handle, "Runtime.callFunctionOn", {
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
            await self.sendCdp(handle, "DOM.focus", { backendNodeId: target.backendDOMNodeId });
          }
          await self.sendCdp(handle, "Input.insertText", { text });
          return { typed: text.length };
        },

        pressKey: async (ref: string | null, chord: string, opts: { settleMs?: number } = {}) => {
          if (ref) {
            const target = handle.refs.get(ref);
            if (target?.backendDOMNodeId) {
              await self.sendCdp(handle, "DOM.focus", { backendNodeId: target.backendDOMNodeId });
            }
          }
          const { key, code, keyCode, modifiers } = parseCdpKeyChord(chord);
          await self.sendCdp(handle, "Input.dispatchKeyEvent", {
            type: "keyDown",
            key,
            code,
            windowsVirtualKeyCode: keyCode,
            nativeVirtualKeyCode: keyCode,
            modifiers,
          });
          await self.sendCdp(handle, "Input.dispatchKeyEvent", {
            type: "keyUp",
            key,
            code,
            windowsVirtualKeyCode: keyCode,
            nativeVirtualKeyCode: keyCode,
            modifiers,
          });
          if ((opts.settleMs ?? 120) > 0) {
            await new Promise((r) => setTimeout(r, opts.settleMs ?? 120));
          }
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

          await self.sendCdp(handle, "Input.dispatchMouseEvent", {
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

    return tabApi;
  }

  createReplApi() {
    const openTabs = async (): Promise<ChromeTabInfo[]> => {
      const mode = await this.resolveBackend();
      if (mode === "extension") {
        return await this.relay.callExtension<ChromeTabInfo[]>("openTabs");
      }
      const pages = await this.cdp.listPages();
      return pages.map((p) => {
        let numId = this.cdpTargetIdToNumeric.get(p.id);
        if (numId === undefined) {
          numId = this.nextSyntheticTabId++;
          this.cdpTargetIdToNumeric.set(p.id, numId);
          this.numericToCdpTargetId.set(numId, p.id);
        }
        return {
          tabId: numId,
          windowId: 1,
          title: p.title,
          url: p.url,
          active: false,
          claimed: this.claimed.has(`cdp:${numId}`),
        };
      });
    };

    const claimTab = async (tabSpec: { tabId: number; url: string; title: string }) => {
      if (!tabSpec || typeof tabSpec.tabId !== "number" || typeof tabSpec.url !== "string" || typeof tabSpec.title !== "string") {
        throw new Error("claimTab requires exact { tabId, url, title } snapshot from chrome.user.openTabs().");
      }
      assertSafeBrowserUrl(tabSpec.url);

      const mode = await this.resolveBackend();
      const liveTabs = await openTabs();
      const match = liveTabs.find((t) => t.tabId === tabSpec.tabId);
      if (!match) {
        throw new Error(
          `Fail-closed claimTab rejected: tabId ${tabSpec.tabId} no longer exists in openTabs().`
        );
      }
      if (match.url !== tabSpec.url || match.title !== tabSpec.title) {
        throw new Error(
          `Fail-closed claimTab rejected: tab ${tabSpec.tabId} drifted (expected title=${JSON.stringify(tabSpec.title)} url=${tabSpec.url}, actual title=${JSON.stringify(match.title)} url=${match.url}).`
        );
      }

      if (mode === "extension") {
        await this.relay.callExtension("claimTab", {
          tabId: tabSpec.tabId,
          expectedUrl: tabSpec.url,
          expectedTitle: tabSpec.title,
        });
        const key = `ext:${tabSpec.tabId}`;
        const handle: ClaimedTabHandle = {
          tabKey: key,
          mode: "extension",
          tabId: tabSpec.tabId,
          windowId: match.windowId,
          refs: new Map(),
        };
        this.claimed.set(key, handle);
        return this.wrapTab(handle);
      }

      const targetId = this.numericToCdpTargetId.get(tabSpec.tabId);
      if (!targetId) {
        throw new Error(`Internal CDP target mapping missing for tabId ${tabSpec.tabId}`);
      }
      await this.cdp.attach(targetId);
      const key = `cdp:${tabSpec.tabId}`;
      const handle: ClaimedTabHandle = {
        tabKey: key,
        mode: "cdp",
        tabId: tabSpec.tabId,
        cdpTargetId: targetId,
        windowId: 1,
        refs: new Map(),
      };
      this.claimed.set(key, handle);
      return this.wrapTab(handle);
    };

    const newTab = async (url = "about:blank") => {
      if (url !== "about:blank") {
        assertSafeBrowserUrl(url);
      }
      const mode = await this.resolveBackend();
      if (mode === "extension") {
        const created = await this.relay.callExtension<ChromeTabInfo>("newTab", { url });
        const key = `ext:${created.tabId}`;
        const handle: ClaimedTabHandle = {
          tabKey: key,
          mode: "extension",
          tabId: created.tabId,
          windowId: created.windowId,
          refs: new Map(),
        };
        this.claimed.set(key, handle);
        return this.wrapTab(handle);
      }

      const target = await this.cdp.newPage(url);
      const numId = this.nextSyntheticTabId++;
      this.cdpTargetIdToNumeric.set(target.id, numId);
      this.numericToCdpTargetId.set(numId, target.id);
      await this.cdp.attach(target.id);
      const key = `cdp:${numId}`;
      const handle: ClaimedTabHandle = {
        tabKey: key,
        mode: "cdp",
        tabId: numId,
        cdpTargetId: target.id,
        windowId: 1,
        refs: new Map(),
      };
      this.claimed.set(key, handle);
      return this.wrapTab(handle);
    };

    return {
      status: () => this.getStatus(),
      user: {
        openTabs,
        claimTab,
      },
      tabs: {
        new: newTab,
        list: () => [...this.claimed.values()].map((h) => this.wrapTab(h)),
        get: (tabId: number) => {
          const h = this.claimed.get(`ext:${tabId}`) ?? this.claimed.get(`cdp:${tabId}`);
          return h ? this.wrapTab(h) : null;
        },
        releaseAll: () => this.endTurn(true),
      },
    };
  }

  async endTurn(releaseTabs = false): Promise<void> {
    if (this.relay.isConnected()) {
      await this.relay
        .callExtension(releaseTabs ? "releaseAll" : "endTurn")
        .catch(() => {});
    }
    if (releaseTabs) {
      this.cdp.detachAll();
      const keys = [...this.claimed.keys()];
      this.claimed.clear();
      for (const key of keys) {
        this.axDiff.clear(`tab:${key}`);
      }
    }
  }
}

function parseCdpModifiers(chord?: string): number {
  if (!chord) return 0;
  let mask = 0;
  for (const part of chord.split("+").map((s) => s.trim().toLowerCase())) {
    if (part === "alt" || part === "option") mask |= 1;
    if (part === "ctrl" || part === "control") mask |= 2;
    if (part === "meta" || part === "cmd" || part === "command" || part === "super") mask |= 4;
    if (part === "shift") mask |= 8;
  }
  return mask;
}

function parseCdpKeyChord(chord: string): { key: string; code: string; keyCode: number; modifiers: number } {
  const parts = chord
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  let modifiers = 0;
  let primary = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "alt" || lower === "option") modifiers |= 1;
    else if (lower === "ctrl" || lower === "control") modifiers |= 2;
    else if (lower === "meta" || lower === "cmd" || lower === "command" || lower === "super") modifiers |= 4;
    else if (lower === "shift") modifiers |= 8;
    else primary = part;
  }

  const lowerPrimary = primary.toLowerCase();
  if (KEY_CODE_MAP[lowerPrimary]) {
    return { ...KEY_CODE_MAP[lowerPrimary], modifiers };
  }
  if (primary.length === 1) {
    const upper = primary.toUpperCase();
    const charCode = upper.charCodeAt(0);
    const code = /[A-Z]/.test(upper) ? `Key${upper}` : /[0-9]/.test(upper) ? `Digit${upper}` : primary;
    return { key: primary, code, keyCode: charCode, modifiers };
  }
  return { key: primary, code: primary, keyCode: 0, modifiers };
}
