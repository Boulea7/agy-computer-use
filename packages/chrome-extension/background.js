const DEFAULT_PORT = 18792;
const KEEPALIVE_ALARM = "agy-chrome-keepalive";
const NATIVE_HOST_NAME = "com.boulea7.agy_chrome_bridge";
const MAX_LOGS_PER_TAB = 100;
const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "auth",
  "key",
  "api_key",
  "apikey",
  "secret",
  "password",
  "passwd",
  "code",
  "sig",
  "signature",
]);

function redactUrlSecrets(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, "[REDACTED]");
      }
    }
    return parsed.toString();
  } catch {
    return String(rawUrl || "");
  }
}

const BLOCKED_PREFIXES = [
  "chrome://",
  "chrome-extension://",
  "devtools://",
  "edge://",
  "brave://",
  "opera://",
  "vivaldi://",
  "about:",
  "view-source:",
  "javascript:",
];

/** @type {WebSocket | null} */
let ws = null;
let connectionState = "disconnected";
let lastError = "";
let reconnectDelayMs = 1500;
let reconnectTimer = null;
let pingTimer = null;
let lastPongAt = 0;
let sessionGroupTitle = "AGY";
/** @type {Map<number, number>} */
const sessionGroupIds = new Map();

/** @type {Map<number, { url: string; title: string; logs: Array<{ ts: string; source: string; level: string; text: string }>; dialog: { type: string; message: string; defaultPrompt?: string; url?: string } | null }>} */
const claimedTabs = new Map();

function isBlockedUrl(url) {
  if (!url || typeof url !== "string") return true;
  const lower = url.trim().toLowerCase();
  if (lower === "about:blank") return false;
  return BLOCKED_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

async function getConfig() {
  const stored = await chrome.storage.local.get({ port: DEFAULT_PORT, token: "" });
  return {
    port: Number(stored.port) || DEFAULT_PORT,
    token: typeof stored.token === "string" ? stored.token.trim() : "",
  };
}

async function tryNativePairing() {
  try {
    const resp = await chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, { type: "getPairing" });
    if (resp && resp.ok && typeof resp.token === "string" && resp.token.length >= 16) {
      const port = Number(resp.port) || DEFAULT_PORT;
      await chrome.storage.local.set({ port, token: resp.token });
      return { ok: true, port, token: resp.token };
    }
    return { ok: false, error: resp?.error || "Native host returned no pairing token" };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function updateBadge() {
  const count = claimedTabs.size;
  if (count > 0) {
    await chrome.action.setBadgeText({ text: String(count) });
    await chrome.action.setBadgeBackgroundColor({ color: "#2563EB" });
  } else if (connectionState === "connected") {
    await chrome.action.setBadgeText({ text: "ON" });
    await chrome.action.setBadgeBackgroundColor({ color: "#16A34A" });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}

function pushTabLog(tabId, entry) {
  const state = claimedTabs.get(tabId);
  if (!state) return;
  state.logs.push(entry);
  if (state.logs.length > MAX_LOGS_PER_TAB) {
    state.logs.shift();
  }
}

function scheduleReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  const delay = reconnectDelayMs;
  reconnectDelayMs = Math.min(reconnectDelayMs * 1.6, 15000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, delay);
}

async function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  let { port, token } = await getConfig();
  if (!token) {
    const auto = await tryNativePairing();
    if (auto.ok) {
      port = auto.port;
      token = auto.token;
    }
  }

  if (!token) {
    connectionState = "missing_token";
    lastError = "No token yet. Paste token or run: npm run pair:chrome -- --extension-id " + chrome.runtime.id;
    await updateBadge();
    return;
  }

  connectionState = "connecting";
  lastError = "";
  const url = `ws://127.0.0.1:${port}/ext?token=${encodeURIComponent(token)}`;

  try {
    const socket = new WebSocket(url);
    ws = socket;

    socket.addEventListener("open", async () => {
      if (ws !== socket) return;
      connectionState = "connected";
      lastError = "";
      reconnectDelayMs = 1500;
      lastPongAt = Date.now();
      socket.send(
        JSON.stringify({
          type: "hello",
          info: {
            name: "AGY Chrome Bridge",
            version: chrome.runtime.getManifest().version,
            extensionId: chrome.runtime.id,
          },
        })
      );

      if (pingTimer) clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          if (lastPongAt > 0 && Date.now() - lastPongAt > 50_000) {
            socket.close(4001, "Heartbeat timeout");
            return;
          }
          socket.send(JSON.stringify({ type: "ping", ts: Date.now() }));
        }
      }, 20000);

      await updateBadge();
    });

    socket.addEventListener("message", (event) => {
      void handleRelayMessage(socket, event.data);
    });

    socket.addEventListener("close", async (ev) => {
      if (ws !== socket) return;
      ws = null;
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      connectionState = "disconnected";
      lastError = ev.reason || `Disconnected (code ${ev.code})`;
      await updateBadge();
      scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      lastError = `Failed to reach ws://127.0.0.1:${port}/ext`;
    });
  } catch (err) {
    connectionState = "disconnected";
    lastError = err instanceof Error ? err.message : String(err);
    await updateBadge();
    scheduleReconnect();
  }
}

async function handleRelayMessage(socket, raw) {
  let msg;
  try {
    msg = JSON.parse(String(raw));
  } catch {
    return;
  }
  if (msg.type === "pong") {
    lastPongAt = Date.now();
    return;
  }
  if (msg.type !== "req" || !msg.id || !msg.method) return;

  try {
    const result = await dispatchRpc(msg.method, msg.params || {});
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "res", id: msg.id, ok: true, result }));
    }
  } catch (err) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(
        JSON.stringify({
          type: "res",
          id: msg.id,
          ok: false,
          error: {
            code: err && err.code ? String(err.code) : "EXT_RPC_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        })
      );
    }
  }
}

async function attachAndEnableDebugger(tabId, url, title) {
  await chrome.debugger.attach({ tabId }, "1.3");
  claimedTabs.set(tabId, {
    url: url || "",
    title: title || "",
    logs: [],
    network: [],
    networkById: new Map(),
    dialog: null,
  });
  const domains = ["Accessibility.enable", "DOM.enable", "Page.enable", "Runtime.enable", "Log.enable", "Network.enable"];
  await Promise.all(domains.map((method) => chrome.debugger.sendCommand({ tabId }, method, {})));
  await updateBadge();
}

async function releaseTabInternal(tabId) {
  if (claimedTabs.has(tabId)) {
    claimedTabs.delete(tabId);
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Ignore if already detached or closed.
    }
    await updateBadge();
  }
}

async function releaseAllInternal() {
  const ids = [...claimedTabs.keys()];
  for (const id of ids) {
    await releaseTabInternal(id);
  }
}

async function dispatchRpc(method, params) {
  switch (method) {
    case "ping":
      return { pong: true, claimedCount: claimedTabs.size };

    case "openTabs": {
      const tabs = await chrome.tabs.query({});
      return tabs
        .filter((t) => typeof t.id === "number")
        .map((t) => ({
          tabId: t.id,
          windowId: t.windowId,
          title: t.title || "",
          url: t.url || "",
          active: Boolean(t.active),
          groupId: t.groupId,
          claimed: claimedTabs.has(t.id),
        }));
    }

    case "claimTab": {
      const { tabId, expectedUrl, expectedTitle } = params;
      if (typeof tabId !== "number") {
        throw Object.assign(new Error("tabId is required"), { code: "INVALID_PARAMS" });
      }
      const tab = await chrome.tabs.get(tabId);
      if (!tab || typeof tab.id !== "number") {
        throw Object.assign(new Error(`Tab ${tabId} not found`), { code: "TAB_NOT_FOUND" });
      }
      if (isBlockedUrl(tab.url || "")) {
        throw Object.assign(new Error(`URL scheme not permitted: ${tab.url}`), { code: "BLOCKED_URL" });
      }
      if (typeof expectedUrl === "string" && tab.url !== expectedUrl) {
        throw Object.assign(
          new Error(`Fail-closed URL mismatch for tab ${tabId}: expected '${expectedUrl}', got '${tab.url}'`),
          { code: "TAB_CLAIM_MISMATCH" }
        );
      }
      if (typeof expectedTitle === "string" && tab.title !== expectedTitle) {
        throw Object.assign(
          new Error(`Fail-closed title mismatch for tab ${tabId}: expected '${expectedTitle}', got '${tab.title}'`),
          { code: "TAB_CLAIM_MISMATCH" }
        );
      }
      if (!claimedTabs.has(tabId)) {
        await attachAndEnableDebugger(tabId, tab.url, tab.title);
      }
      await chrome.action.setBadgeText({ text: "RUN" });
      await chrome.action.setBadgeBackgroundColor({ color: "#D97706" });
      return { tabId, windowId: tab.windowId, title: tab.title || "", url: tab.url || "" };
    }

    case "nameSession": {
      const raw = typeof params.name === "string" ? params.name.trim().slice(0, 32) : "";
      sessionGroupTitle = raw || "AGY";
      for (const [winId, gid] of sessionGroupIds.entries()) {
        try {
          await chrome.tabGroups.update(gid, { title: sessionGroupTitle });
        } catch {
          sessionGroupIds.delete(winId);
        }
      }
      return { sessionName: sessionGroupTitle };
    }

    case "setBadgeNotice": {
      const text = typeof params.text === "string" ? params.text.slice(0, 4) : "USER";
      const color = typeof params.color === "string" ? params.color : "#DC2626";
      await chrome.action.setBadgeText({ text });
      await chrome.action.setBadgeBackgroundColor({ color });
      return { ok: true, badge: text };
    }

    case "newTab": {
      const targetUrl = typeof params.url === "string" && params.url ? params.url : "about:blank";
      const active = params.active !== false;
      if (isBlockedUrl(targetUrl)) {
        throw Object.assign(new Error(`Blocked URL: ${targetUrl}`), { code: "BLOCKED_URL" });
      }
      const created = await chrome.tabs.create({ url: targetUrl, active });
      if (typeof created.id !== "number") {
        throw new Error("Failed to create Chrome tab");
      }
      try {
        let grouped = false;
        const knownGid = sessionGroupIds.get(created.windowId);
        if (typeof knownGid === "number") {
          try {
            await chrome.tabs.group({ tabIds: [created.id], groupId: knownGid });
            grouped = true;
          } catch {
            sessionGroupIds.delete(created.windowId);
          }
        }
        if (!grouped) {
          const groups = await chrome.tabGroups.query({ title: sessionGroupTitle, windowId: created.windowId });
          if (groups[0]) {
            await chrome.tabs.group({ tabIds: [created.id], groupId: groups[0].id });
            sessionGroupIds.set(created.windowId, groups[0].id);
          } else {
            const gid = await chrome.tabs.group({ tabIds: [created.id] });
            await chrome.tabGroups.update(gid, { title: sessionGroupTitle, color: "blue" });
            sessionGroupIds.set(created.windowId, gid);
          }
        }
      } catch {
        // Tab grouping is best-effort across Chromium derivatives.
      }
      await attachAndEnableDebugger(created.id, created.url || targetUrl, created.title || "");
      return {
        tabId: created.id,
        windowId: created.windowId,
        title: created.title || "",
        url: created.url || targetUrl,
      };
    }

    case "cdp": {
      const { tabId, method: cdpMethod, params: cdpParams } = params;
      if (typeof tabId !== "number" || !claimedTabs.has(tabId)) {
        throw Object.assign(new Error(`Tab ${tabId} is not claimed`), { code: "TAB_NOT_CLAIMED" });
      }
      await chrome.action.setBadgeText({ text: "RUN" });
      await chrome.action.setBadgeBackgroundColor({ color: "#D97706" });
      const res = await chrome.debugger.sendCommand({ tabId }, cdpMethod, cdpParams || {});
      if (cdpMethod === "Page.handleJavaScriptDialog") {
        const st = claimedTabs.get(tabId);
        if (st) st.dialog = null;
      }
      return res;
    }

    case "getDialog": {
      const state = claimedTabs.get(params.tabId);
      return state ? state.dialog : null;
    }

    case "getLogs": {
      const state = claimedTabs.get(params.tabId);
      return state ? [...state.logs] : [];
    }

    case "getNetwork": {
      const state = claimedTabs.get(params.tabId);
      return state ? [...state.network] : [];
    }

    case "releaseTab": {
      await releaseTabInternal(params.tabId);
      return { released: true };
    }

    case "releaseAll": {
      await releaseAllInternal();
      return { releasedAll: true };
    }

    case "endTurn": {
      await updateBadge();
      return { ok: true };
    }

    case "closeTab": {
      const tid = params.tabId;
      await releaseTabInternal(tid);
      await chrome.tabs.remove(tid);
      return { closed: true };
    }

    default:
      throw Object.assign(new Error(`Unknown extension RPC method '${method}'`), { code: "UNKNOWN_METHOD" });
  }
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (typeof source.tabId !== "number") return;
  const state = claimedTabs.get(source.tabId);
  if (method === "Page.javascriptDialogOpening" && params && state) {
    state.dialog = {
      type: String(params.type || "alert"),
      message: String(params.message || ""),
      defaultPrompt: params.defaultPrompt ? String(params.defaultPrompt) : undefined,
      url: params.url ? String(params.url) : undefined,
    };
  } else if (method === "Page.javascriptDialogClosed" && state) {
    state.dialog = null;
  } else if (method === "Runtime.consoleAPICalled" && params) {
    const args = Array.isArray(params.args) ? params.args : [];
    const text = args.map((a) => (a.value !== undefined ? String(a.value) : a.description || "")).join(" ");
    pushTabLog(source.tabId, {
      ts: new Date().toISOString(),
      source: "console",
      level: String(params.type || "log"),
      text,
    });
  } else if (method === "Log.entryAdded" && params && params.entry) {
    pushTabLog(source.tabId, {
      ts: new Date().toISOString(),
      source: "log",
      level: String(params.entry.level || "info"),
      text: String(params.entry.text || ""),
    });
  } else if (method === "Network.requestWillBeSent" && params && state) {
    const reqId = String(params.requestId || "");
    const req = params.request;
    if (reqId && req && req.url) {
      const item = {
        requestId: reqId,
        ts: new Date().toISOString(),
        method: String(req.method || "GET"),
        url: redactUrlSecrets(String(req.url)),
        resourceType: params.type ? String(params.type) : undefined,
        failed: false,
      };
      state.network.push(item);
      state.networkById.set(reqId, item);
      while (state.network.length > MAX_LOGS_PER_TAB) {
        const removed = state.network.shift();
        if (removed) state.networkById.delete(removed.requestId);
      }
    }
  } else if (method === "Network.responseReceived" && params && state) {
    const reqId = String(params.requestId || "");
    const resp = params.response;
    const existing = state.networkById.get(reqId);
    if (existing && resp) {
      existing.status = typeof resp.status === "number" ? resp.status : undefined;
      existing.statusText = resp.statusText ? String(resp.statusText) : undefined;
      existing.mimeType = resp.mimeType ? String(resp.mimeType) : undefined;
    }
  } else if (method === "Network.loadingFailed" && params) {
    const reqId = String(params.requestId || "");
    const errText = String(params.errorText || "unknown");
    if (state) {
      const existing = state.networkById.get(reqId);
      if (existing) {
        existing.failed = true;
        existing.errorText = errText;
      }
    }
    pushTabLog(source.tabId, {
      ts: new Date().toISOString(),
      source: "network",
      level: "error",
      text: `Network loadingFailed: ${errText}`,
    });
  }
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (typeof source.tabId !== "number") return;
  if (claimedTabs.delete(source.tabId)) {
    void updateBadge();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "event", event: "tabDetached", data: { tabId: source.tabId, reason } }));
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (claimedTabs.delete(tabId)) {
    void updateBadge();
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "event", event: "tabClosed", data: { tabId } }));
    }
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      void connect();
    } else if (lastPongAt > 0 && Date.now() - lastPongAt > 50_000) {
      ws.close(4001, "Heartbeat timeout");
    } else {
      ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
    }
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  void (async () => {
    if (!msg || typeof msg !== "object") {
      sendResponse({ ok: false });
      return;
    }
    if (msg.type === "getState") {
      const cfg = await getConfig();
      const tabs = [];
      for (const [tabId, info] of claimedTabs.entries()) {
        tabs.push({ tabId, url: info.url, title: info.title });
      }
      sendResponse({
        ok: true,
        extensionId: chrome.runtime.id,
        connectionState,
        lastError,
        port: cfg.port,
        hasToken: Boolean(cfg.token),
        sessionName: sessionGroupTitle,
        claimedTabs: tabs,
      });
      return;
    }
    if (msg.type === "autoPair") {
      const res = await tryNativePairing();
      if (res.ok) {
        if (ws) {
          try {
            ws.close(1000, "Auto-paired");
          } catch {
            // Ignore.
          }
          ws = null;
        }
        reconnectDelayMs = 1500;
        await connect();
      } else {
        lastError = res.error || "Auto-pair failed";
      }
      sendResponse(res);
      return;
    }
    if (msg.type === "saveConfig") {
      await chrome.storage.local.set({
        port: Number(msg.port) || DEFAULT_PORT,
        token: typeof msg.token === "string" ? msg.token.trim() : "",
      });
      if (ws) {
        try {
          ws.close(1000, "Config updated");
        } catch {
          // Ignore.
        }
        ws = null;
      }
      reconnectDelayMs = 1500;
      await connect();
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === "releaseAll") {
      await releaseAllInternal();
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === "releaseTab") {
      await releaseTabInternal(msg.tabId);
      sendResponse({ ok: true });
      return;
    }
    sendResponse({ ok: false });
  })();
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
  void connect();
});

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
  void connect();
});

void chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.4 });
void connect();
