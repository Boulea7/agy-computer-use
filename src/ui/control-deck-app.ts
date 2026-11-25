import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";

type DeckAction = "refresh" | "hide_hud" | "clear_abort" | "release_tabs";

interface DisplayInfo {
  id: number;
  width: number;
  height: number;
  scaleFactor?: number;
  isMain?: boolean;
}

interface ActionAuditEntry {
  id: number;
  ts: string;
  surface: string;
  action: string;
  target?: string;
  ok: boolean;
  elapsedMs: number;
  detail?: string;
}

interface ControlDeckStatusPayload {
  version?: string;
  desktop?: {
    ok?: boolean;
    error?: string;
    axTrusted?: boolean;
    screenRecording?: boolean;
    osVersion?: string;
    aborted?: boolean;
    guardTakeover?: boolean;
  };
  displays?: DisplayInfo[];
  chrome?: {
    backend?: string;
    cdpAvailable?: boolean;
    relay?: {
      role?: string;
      port?: number;
      extensionConnected?: boolean;
      extensionVersion?: string;
    };
    claimedTabs?: Array<{
      mode: string;
      tabId: number;
      windowId: number;
    }>;
  };
  replBindings?: string[];
  actionHistory?: ActionAuditEntry[];
  actionStats?: {
    total: number;
    errors: number;
    avgElapsedMs: number;
  };
}

const elVersion = document.getElementById("deck-version")!;
const elBanner = document.getElementById("status-banner")!;
const elDesktopOs = document.getElementById("desktop-os")!;
const elDesktopPills = document.getElementById("desktop-pills")!;
const elDisplaysList = document.getElementById("displays-list")!;
const elChromeRole = document.getElementById("chrome-role")!;
const elChromePills = document.getElementById("chrome-pills")!;
const elClaimedTabs = document.getElementById("claimed-tabs")!;
const elAuditSummary = document.getElementById("audit-summary")!;
const elReplBindings = document.getElementById("repl-bindings")!;
const elAuditStats = document.getElementById("audit-stats")!;
const elAuditCount = document.getElementById("audit-count")!;
const elAuditTimeline = document.getElementById("audit-timeline")!;
const actionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-action]"));

let hasRendered = false;

function createPill(text: string, tone: "ok" | "warn" | "err" | "neutral" = "neutral"): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = tone === "neutral" ? "pill" : `pill ${tone}`;
  span.textContent = text;
  return span;
}

function createKvRow(label: string, value: string): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "kv-row";
  const k = document.createElement("span");
  k.className = "kv-label";
  k.textContent = label;
  const v = document.createElement("span");
  v.className = "kv-val";
  v.textContent = value;
  row.append(k, v);
  return row;
}

function setBanner(text: string, isError = false): void {
  elBanner.textContent = text;
  elBanner.className = isError ? "banner error" : "banner";
}

function applyContextStyles(ctx?: McpUiHostContext): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
}

function extractPayload(result: {
  structuredContent?: unknown;
  content?: Array<{ type: string; text?: string }>;
}): ControlDeckStatusPayload | null {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as ControlDeckStatusPayload;
  }
  const textBlock = result.content?.find((item) => item.type === "text" && typeof item.text === "string");
  if (textBlock?.text) {
    try {
      return JSON.parse(textBlock.text) as ControlDeckStatusPayload;
    } catch {
      return null;
    }
  }
  return null;
}

function renderStatus(payload: ControlDeckStatusPayload): void {
  hasRendered = true;
  if (payload.version) {
    elVersion.textContent = `v${payload.version}`;
  }

  const desktop = payload.desktop ?? {};
  elDesktopOs.textContent = desktop.osVersion ?? "";
  elDesktopPills.replaceChildren();
  if (desktop.error) {
    elDesktopPills.append(createPill(`Bridge Error: ${desktop.error}`, "err"));
  } else {
    elDesktopPills.append(
      createPill(`AX: ${desktop.axTrusted ? "trusted" : "missing"}`, desktop.axTrusted ? "ok" : "err"),
      createPill(
        `ScreenRec: ${desktop.screenRecording ? "ready" : "off"}`,
        desktop.screenRecording ? "ok" : "warn"
      ),
      createPill(`Abort: ${desktop.aborted ? "ACTIVE" : "clear"}`, desktop.aborted ? "err" : "ok"),
      createPill(`Guard: ${desktop.guardTakeover ? "on" : "off"}`, desktop.guardTakeover ? "ok" : "neutral")
    );
  }

  elDisplaysList.replaceChildren();
  const displays = payload.displays ?? [];
  if (displays.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No displays reported.";
    elDisplaysList.append(empty);
  } else {
    for (const d of displays) {
      const scale = d.scaleFactor ? ` @${d.scaleFactor}x` : "";
      const mainTag = d.isMain ? " [main]" : "";
      elDisplaysList.append(createKvRow(`Display ${d.id}${mainTag}`, `${d.width}x${d.height}${scale}`));
    }
  }

  const chrome = payload.chrome ?? {};
  const relay = chrome.relay ?? {};
  elChromeRole.textContent = relay.role ? `${relay.role}:${relay.port ?? "-"}` : "";
  elChromePills.replaceChildren(
    createPill(
      `Backend: ${chrome.backend ?? "disconnected"}`,
      chrome.backend === "extension" || chrome.backend === "cdp" ? "ok" : "warn"
    ),
    createPill(
      `Extension: ${relay.extensionConnected ? `v${relay.extensionVersion ?? "?"}` : "offline"}`,
      relay.extensionConnected ? "ok" : "neutral"
    ),
    createPill(`CDP: ${chrome.cdpAvailable ? "ready" : "idle"}`, chrome.cdpAvailable ? "ok" : "neutral")
  );

  elClaimedTabs.replaceChildren();
  const claimedTabs = chrome.claimedTabs ?? [];
  if (claimedTabs.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No claimed Chrome tabs.";
    elClaimedTabs.append(empty);
  } else {
    for (const t of claimedTabs) {
      elClaimedTabs.append(createKvRow(`Tab ${t.tabId}`, `${t.mode} · win ${t.windowId}`));
    }
  }

  const stats = payload.actionStats ?? { total: 0, errors: 0, avgElapsedMs: 0 };
  elAuditSummary.textContent = `${stats.total} calls`;
  elReplBindings.replaceChildren();
  const bindings = payload.replBindings ?? [];
  if (bindings.length === 0) {
    elReplBindings.append(createPill("no user bindings", "neutral"));
  } else {
    for (const name of bindings.slice(0, 12)) {
      elReplBindings.append(createPill(name, "neutral"));
    }
  }

  elAuditStats.replaceChildren(
    createKvRow("Total actions", String(stats.total)),
    createKvRow("Errors", String(stats.errors)),
    createKvRow("Avg latency", `${stats.avgElapsedMs} ms`)
  );

  const history = [...(payload.actionHistory ?? [])].reverse();
  elAuditCount.textContent = String(history.length);
  elAuditTimeline.replaceChildren();
  if (history.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No recorded actions yet.";
    elAuditTimeline.append(empty);
  } else {
    for (const item of history) {
      const row = document.createElement("div");
      row.className = "audit-row";

      const surface = document.createElement("span");
      surface.className = "kv-label";
      surface.textContent = item.surface;

      const action = document.createElement("span");
      action.textContent = item.action;

      const target = document.createElement("span");
      target.className = "audit-target";
      target.textContent = item.detail ? `${item.target ?? ""} (${item.detail})` : item.target ?? "-";
      target.title = target.textContent;

      const badge = createPill(item.ok ? "ok" : "err", item.ok ? "ok" : "err");

      const latency = document.createElement("span");
      latency.className = "kv-val";
      latency.textContent = `${item.elapsedMs}ms`;

      row.append(surface, action, target, badge, latency);
      elAuditTimeline.append(row);
    }
  }

  setBanner(`Updated at ${new Date().toLocaleTimeString()}`);
}

const app = new App({ name: "AGY CUA Control Deck", version: "0.6.0" }, {});

app.ontoolinput = () => {
  setBanner("Loading runtime status...");
};

app.ontoolresult = (result) => {
  const payload = extractPayload(result);
  if (payload) {
    renderStatus(payload);
  }
};

app.onhostcontextchanged = (ctx) => {
  applyContextStyles(ctx);
};

async function runDeckAction(action: DeckAction): Promise<void> {
  for (const btn of actionButtons) btn.disabled = true;
  setBanner(`Executing ${action}...`);
  try {
    const res = await app.callServerTool({
      name: "cua_deck_action",
      arguments: { action },
    });
    if (res.isError) {
      const errText = res.content?.find((c) => c.type === "text" && "text" in c);
      setBanner(errText && "text" in errText ? String(errText.text) : `Action '${action}' failed`, true);
      return;
    }
    const payload = extractPayload(res as { structuredContent?: unknown; content?: Array<{ type: string; text?: string }> });
    if (payload) {
      renderStatus(payload);
    } else {
      setBanner(`Action '${action}' completed.`);
    }
  } catch (err) {
    setBanner(`Tool call failed: ${(err as Error).message}`, true);
  } finally {
    for (const btn of actionButtons) btn.disabled = false;
  }
}

for (const btn of actionButtons) {
  btn.addEventListener("click", () => {
    const action = btn.dataset.action as DeckAction | undefined;
    if (action) {
      void runDeckAction(action);
    }
  });
}

await app.connect();
applyContextStyles(app.getHostContext());

// If opened as an aux_pane entrypoint without initial ontoolresult yet, pull status once connected.
setTimeout(() => {
  if (!hasRendered && app.getHostCapabilities()?.serverTools) {
    void runDeckAction("refresh");
  }
}, 200);
