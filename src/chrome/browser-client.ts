import { ActionLog } from "../core/action-log.js";
import { assertDomainAccess } from "../core/app-policy.js";
import { AXDiffStore } from "../core/ax-diff.js";
import { LoopGuard } from "../core/loop-guard.js";
import { assertSafeBrowserUrl } from "../core/safety.js";
import { TraceRecorder } from "../core/trace-recorder.js";
import type { ChromeTabInfo, ImageOutput } from "../types.js";
import { DirectCdpClient } from "./cdp-client.js";
import { ChromeRelayServer } from "./relay-server.js";
import { createTabSession, type ClaimedTabHandle } from "./tab-session.js";

export class ChromeBrowserClient {
  private readonly claimed = new Map<string, ClaimedTabHandle>();
  private readonly cdpTargetIdToNumeric = new Map<string, number>();
  private readonly numericToCdpTargetId = new Map<number, string>();
  private nextSyntheticTabId = 100_000;
  private sessionName = "AGY";

  constructor(
    private readonly relay: ChromeRelayServer,
    private readonly cdp: DirectCdpClient,
    private readonly axDiff: AXDiffStore,
    private readonly onImage?: (img: ImageOutput) => void,
    private readonly actionLog?: ActionLog,
    private readonly loopGuard?: LoopGuard,
    private readonly traceRecorder?: TraceRecorder,
    private readonly onInjectionWarning?: (msg: string) => void,
    private readonly onEmitText?: (text: string) => void,
    private readonly clipboard?: {
      readText: () => Promise<string>;
      writeText: (text: string) => Promise<void>;
    }
  ) {
    this.relay.onEvent((event, data) => {
      if ((event === "tabDetached" || event === "tabClosed") && data && typeof data === "object") {
        const tid = (data as { tabId?: number }).tabId;
        if (typeof tid === "number") {
          this.removeClaimed(`ext:${tid}`);
        }
      }
    });
  }

  private removeClaimed(tabKey: string): void {
    this.claimed.delete(tabKey);
    this.axDiff.clear(`tab:${tabKey}`);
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
      sessionName: this.sessionName,
      relay: relayStatus,
      cdpAvailable,
      claimedTabs: [...this.claimed.values()].map((c) => ({
        mode: c.mode,
        origin: c.origin,
        tabId: c.tabId,
        windowId: c.windowId,
        url: c.currentUrl,
        turnMark: c.turnMark ?? null,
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
    return createTabSession({
      handle,
      sendCdp: (h, method, params) => this.sendCdp(h, method, params),
      relay: this.relay,
      cdp: this.cdp,
      axDiff: this.axDiff,
      onImage: this.onImage,
      onEmitText: this.onEmitText,
      clipboard: this.clipboard,
      actionLog: this.actionLog,
      loopGuard: this.loopGuard,
      traceRecorder: this.traceRecorder,
      onInjectionWarning: this.onInjectionWarning,
      onRemoved: (tabKey) => this.removeClaimed(tabKey),
    });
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
      assertDomainAccess(tabSpec.url, "read");

      const mode = await this.resolveBackend();
      const liveTabs = await openTabs();
      const match = liveTabs.find((t) => t.tabId === tabSpec.tabId);
      if (!match) {
        throw new Error(`Fail-closed claimTab rejected: tabId ${tabSpec.tabId} no longer exists in openTabs().`);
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
          origin: "user",
          mode: "extension",
          tabId: tabSpec.tabId,
          windowId: match.windowId,
          currentUrl: match.url,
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
        origin: "user",
        mode: "cdp",
        tabId: tabSpec.tabId,
        cdpTargetId: targetId,
        windowId: 1,
        currentUrl: match.url,
        refs: new Map(),
      };
      this.claimed.set(key, handle);
      return this.wrapTab(handle);
    };

    const newTab = async (url = "about:blank", opts: { active?: boolean } = {}) => {
      if (url !== "about:blank") {
        assertSafeBrowserUrl(url);
        assertDomainAccess(url, "read");
      }
      const mode = await this.resolveBackend();
      if (mode === "extension") {
        const created = await this.relay.callExtension<ChromeTabInfo>("newTab", {
          url,
          active: opts.active ?? true,
        });
        const key = `ext:${created.tabId}`;
        const handle: ClaimedTabHandle = {
          tabKey: key,
          origin: "agent",
          mode: "extension",
          tabId: created.tabId,
          windowId: created.windowId,
          currentUrl: created.url || url,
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
        origin: "agent",
        mode: "cdp",
        tabId: numId,
        cdpTargetId: target.id,
        windowId: 1,
        currentUrl: url,
        refs: new Map(),
      };
      this.claimed.set(key, handle);
      return this.wrapTab(handle);
    };

    const nameSession = async (name: string) => {
      const clean = name.trim().slice(0, 32) || "AGY";
      this.sessionName = clean;
      if (this.relay.isConnected()) {
        await this.relay.callExtension("nameSession", { name: clean }).catch(() => {});
      }
      return { sessionName: this.sessionName };
    };

    return {
      status: () => this.getStatus(),
      nameSession,
      history: (limit = 30) => this.actionLog?.list({ surface: "chrome", limit }) ?? [],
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
    if (releaseTabs) {
      if (this.relay.isConnected()) {
        await this.relay.callExtension("releaseAll").catch(() => {});
      }
      this.cdp.detachAll();
      const keys = [...this.claimed.keys()];
      this.claimed.clear();
      for (const key of keys) {
        this.axDiff.clear(`tab:${key}`);
      }
      return;
    }

    // Turn-scoped lifecycle cleanup aligned with Codex:
    // - Unmarked agent-created tabs close automatically.
    // - Deliverable agent tabs and unmarked user tabs release and stay open.
    // - Handoff tabs stay claimed for continuation (turn-scoped mark cleared).
    for (const [key, h] of [...this.claimed.entries()]) {
      const mark = h.turnMark;
      delete h.turnMark;

      if (mark === "handoff") {
        continue;
      }

      if (h.origin === "agent" && mark !== "deliverable") {
        if (h.mode === "extension" && this.relay.isConnected()) {
          await this.relay.callExtension("closeTab", { tabId: h.tabId }).catch(() => {});
        } else if (h.cdpTargetId) {
          await this.cdp.closePage(h.cdpTargetId).catch(() => {});
        }
        this.removeClaimed(key);
        continue;
      }

      if (h.mode === "extension" && this.relay.isConnected()) {
        await this.relay.callExtension("releaseTab", { tabId: h.tabId }).catch(() => {});
      } else if (h.cdpTargetId) {
        this.cdp.detach(h.cdpTargetId);
      }
      this.removeClaimed(key);
    }

    if (this.relay.isConnected()) {
      await this.relay.callExtension("endTurn").catch(() => {});
    }
  }
}
