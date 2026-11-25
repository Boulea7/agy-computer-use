import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { redactUrlSecrets } from "../core/safety.js";

interface CDPTarget {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

interface PendingCDP {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface LogEntry {
  ts: string;
  source: "console" | "log" | "network";
  level: string;
  text: string;
}

export interface ChromeDialogInfo {
  type: "alert" | "confirm" | "prompt" | "beforeunload";
  message: string;
  defaultPrompt?: string;
  url?: string;
}

export interface NetworkEntry {
  requestId: string;
  ts: string;
  method: string;
  url: string;
  resourceType?: string;
  status?: number;
  statusText?: string;
  mimeType?: string;
  failed: boolean;
  errorText?: string;
}

export function discoverChromeDevToolsPort(): string | null {
  const candidates = [
    path.join(os.homedir(), "Library", "Application Support", "Google", "Chrome", "DevToolsActivePort"),
    path.join(os.homedir(), ".config", "google-chrome", "DevToolsActivePort"),
  ];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).map((s) => s.trim());
      const port = Number(lines[0]);
      if (Number.isInteger(port) && port > 0 && port < 65536) {
        return `http://127.0.0.1:${port}`;
      }
    } catch {
      // Ignore unreadable port file.
    }
  }
  return null;
}

export class DirectCdpClient {
  private readonly sessions = new Map<
    string,
    {
      ws: WebSocket;
      nextId: number;
      pending: Map<number, PendingCDP>;
      logs: LogEntry[];
      network: NetworkEntry[];
      networkById: Map<string, NetworkEntry>;
      dialog: ChromeDialogInfo | null;
    }
  >();

  constructor(private readonly explicitBaseUrl?: string) {}

  private resolveBaseUrl(): string {
    if (this.explicitBaseUrl) return this.explicitBaseUrl;
    if (process.env.AGY_CUA_CDP_URL) return process.env.AGY_CUA_CDP_URL;
    return discoverChromeDevToolsPort() ?? "http://127.0.0.1:9222";
  }

  async isAvailable(): Promise<boolean> {
    try {
      const resp = await fetch(`${this.resolveBaseUrl()}/json/version`, {
        signal: AbortSignal.timeout(800),
      });
      return resp.ok;
    } catch {
      return false;
    }
  }

  async listPages(): Promise<CDPTarget[]> {
    const resp = await fetch(`${this.resolveBaseUrl()}/json/list`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!resp.ok) {
      throw new Error(`CDP /json/list failed (${resp.status})`);
    }
    const items = (await resp.json()) as CDPTarget[];
    return items.filter((t) => t.type === "page");
  }

  async newPage(url = "about:blank"): Promise<CDPTarget> {
    const resp = await fetch(`${this.resolveBaseUrl()}/json/new?${encodeURIComponent(url)}`, {
      method: "PUT",
      signal: AbortSignal.timeout(3_000),
    });
    if (!resp.ok) {
      throw new Error(`CDP /json/new failed (${resp.status})`);
    }
    return (await resp.json()) as CDPTarget;
  }

  async closePage(targetId: string): Promise<void> {
    const s = this.sessions.get(targetId);
    if (s) {
      s.ws.close();
      this.sessions.delete(targetId);
    }
    await fetch(`${this.resolveBaseUrl()}/json/close/${encodeURIComponent(targetId)}`, {
      signal: AbortSignal.timeout(2_000),
    }).catch(() => {});
  }

  async attach(targetId: string): Promise<void> {
    if (this.sessions.has(targetId)) return;
    const pages = await this.listPages();
    const match = pages.find((p) => p.id === targetId);
    if (!match?.webSocketDebuggerUrl) {
      throw new Error(`CDP target '${targetId}' not found or missing webSocketDebuggerUrl.`);
    }

    const ws = new WebSocket(match.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

    const session = {
      ws,
      nextId: 1,
      pending: new Map<number, PendingCDP>(),
      logs: [] as LogEntry[],
      network: [] as NetworkEntry[],
      networkById: new Map<string, NetworkEntry>(),
      dialog: null as ChromeDialogInfo | null,
    };

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString("utf8")) as {
          id?: number;
          result?: unknown;
          error?: { message?: string; code?: number };
          method?: string;
          params?: Record<string, unknown>;
        };
        if (typeof msg.id === "number") {
          const entry = session.pending.get(msg.id);
          if (!entry) return;
          session.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(`CDP error (${msg.error.code ?? "?"}): ${msg.error.message ?? "unknown"}`));
          } else {
            entry.resolve(msg.result);
          }
          return;
        }

        if (msg.method === "Page.javascriptDialogOpening" && msg.params) {
          session.dialog = {
            type: String(msg.params.type ?? "alert") as ChromeDialogInfo["type"],
            message: String(msg.params.message ?? ""),
            defaultPrompt: msg.params.defaultPrompt ? String(msg.params.defaultPrompt) : undefined,
            url: msg.params.url ? String(msg.params.url) : undefined,
          };
        } else if (msg.method === "Page.javascriptDialogClosed") {
          session.dialog = null;
        } else if (msg.method === "Runtime.consoleAPICalled" && msg.params) {
          const args = (msg.params.args as Array<{ value?: unknown; description?: string }> | undefined) ?? [];
          const text = args.map((a) => (a.value !== undefined ? String(a.value) : a.description ?? "")).join(" ");
          pushLog(session.logs, {
            ts: new Date().toISOString(),
            source: "console",
            level: String(msg.params.type ?? "log"),
            text,
          });
        } else if (msg.method === "Log.entryAdded" && msg.params) {
          const entry = msg.params.entry as { level?: string; text?: string } | undefined;
          if (entry?.text) {
            pushLog(session.logs, {
              ts: new Date().toISOString(),
              source: "log",
              level: entry.level ?? "info",
              text: entry.text,
            });
          }
        } else if (msg.method === "Network.requestWillBeSent" && msg.params) {
          const reqId = String(msg.params.requestId ?? "");
          const req = msg.params.request as { method?: string; url?: string } | undefined;
          if (reqId && req?.url) {
            const item: NetworkEntry = {
              requestId: reqId,
              ts: new Date().toISOString(),
              method: String(req.method ?? "GET"),
              url: redactUrlSecrets(String(req.url)),
              resourceType: msg.params.type ? String(msg.params.type) : undefined,
              failed: false,
            };
            pushNetwork(session.network, session.networkById, item);
          }
        } else if (msg.method === "Network.responseReceived" && msg.params) {
          const reqId = String(msg.params.requestId ?? "");
          const resp = msg.params.response as { status?: number; statusText?: string; mimeType?: string; url?: string } | undefined;
          const existing = session.networkById.get(reqId);
          if (existing && resp) {
            existing.status = typeof resp.status === "number" ? resp.status : undefined;
            existing.statusText = resp.statusText ? String(resp.statusText) : undefined;
            existing.mimeType = resp.mimeType ? String(resp.mimeType) : undefined;
          } else if (reqId && resp?.url) {
            pushNetwork(session.network, session.networkById, {
              requestId: reqId,
              ts: new Date().toISOString(),
              method: "GET",
              url: redactUrlSecrets(String(resp.url)),
              status: typeof resp.status === "number" ? resp.status : undefined,
              statusText: resp.statusText ? String(resp.statusText) : undefined,
              mimeType: resp.mimeType ? String(resp.mimeType) : undefined,
              failed: false,
            });
          }
        } else if (msg.method === "Network.loadingFailed" && msg.params) {
          const reqId = String(msg.params.requestId ?? "");
          const errText = String(msg.params.errorText ?? "unknown");
          const existing = session.networkById.get(reqId);
          if (existing) {
            existing.failed = true;
            existing.errorText = errText;
          }
          pushLog(session.logs, {
            ts: new Date().toISOString(),
            source: "network",
            level: "error",
            text: `Network loadingFailed: ${errText}`,
          });
        }
      } catch {
        // Ignore malformed CDP payloads.
      }
    });

    ws.on("close", () => {
      for (const [, p] of session.pending) {
        clearTimeout(p.timer);
        p.reject(new Error("CDP WebSocket closed."));
      }
      this.sessions.delete(targetId);
    });

    this.sessions.set(targetId, session);
    await Promise.all([
      this.send(targetId, "Accessibility.enable"),
      this.send(targetId, "DOM.enable"),
      this.send(targetId, "Page.enable"),
      this.send(targetId, "Runtime.enable"),
      this.send(targetId, "Log.enable"),
      this.send(targetId, "Network.enable"),
    ]);
  }

  async send<T = unknown>(
    targetId: string,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15_000
  ): Promise<T> {
    const session = this.sessions.get(targetId);
    if (!session || session.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`CDP target '${targetId}' is not attached.`);
    }
    const id = session.nextId++;
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(id);
        reject(new Error(`CDP '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      session.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      session.ws.send(JSON.stringify({ id, method, params }), (err) => {
        if (err) {
          clearTimeout(timer);
          session.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  getLogs(targetId: string): LogEntry[] {
    return [...(this.sessions.get(targetId)?.logs ?? [])];
  }

  getNetwork(targetId: string): NetworkEntry[] {
    return [...(this.sessions.get(targetId)?.network ?? [])];
  }

  getDialog(targetId: string): ChromeDialogInfo | null {
    return this.sessions.get(targetId)?.dialog ?? null;
  }

  clearDialog(targetId: string): void {
    const s = this.sessions.get(targetId);
    if (s) s.dialog = null;
  }

  detach(targetId: string): void {
    const s = this.sessions.get(targetId);
    if (s) {
      s.ws.close();
      this.sessions.delete(targetId);
    }
  }

  detachAll(): void {
    for (const id of [...this.sessions.keys()]) {
      this.detach(id);
    }
  }
}

function pushLog(buf: LogEntry[], item: LogEntry): void {
  buf.push(item);
  if (buf.length > 100) {
    buf.shift();
  }
}

function pushNetwork(buf: NetworkEntry[], byId: Map<string, NetworkEntry>, item: NetworkEntry): void {
  buf.push(item);
  byId.set(item.requestId, item);
  while (buf.length > 100) {
    const removed = buf.shift();
    if (removed) {
      byId.delete(removed.requestId);
    }
  }
}
