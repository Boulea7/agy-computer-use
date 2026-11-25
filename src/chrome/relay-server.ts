import http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { timingSafeTokenEqual, type PairingConfig } from "./pairing.js";

export interface ExtensionHelloInfo {
  name?: string;
  version?: string;
  extensionId?: string;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export type RelayState = "stopped" | "listening" | "connected" | "proxied" | "port_in_use";
export type RelayRole = "none" | "primary" | "peer";

export class ChromeRelayServer {
  private httpServer: http.Server | null = null;
  private extWss: WebSocketServer | null = null;
  private peerWss: WebSocketServer | null = null;
  private activeSocket: WebSocket | null = null;
  private readonly peers = new Set<WebSocket>();
  private peerSocket: WebSocket | null = null;
  private peerExtConnected = false;
  private peerExtInfo: ExtensionHelloInfo | null = null;
  private extInfo: ExtensionHelloInfo | null = null;
  private state: RelayState = "stopped";
  private role: RelayRole = "none";
  private boundPort: number;
  private nextId = 1;
  private stopping = false;
  private failoverTimer: NodeJS.Timeout | null = null;
  private readonly pending = new Map<string, PendingRpc>();
  private readonly eventListeners = new Set<(event: string, data: unknown) => void>();

  constructor(private readonly pairing: PairingConfig) {
    this.boundPort = pairing.port;
  }

  getStatus() {
    const extConnected = this.isConnected();
    return {
      role: this.role,
      state: this.state,
      port: this.boundPort,
      extensionConnected: extConnected,
      extensionInfo: this.role === "peer" ? this.peerExtInfo : this.extInfo,
      peerCount: this.role === "primary" ? this.peers.size : 0,
    };
  }

  isConnected(): boolean {
    if (this.role === "peer") {
      return Boolean(this.peerSocket && this.peerSocket.readyState === WebSocket.OPEN && this.peerExtConnected);
    }
    return Boolean(this.activeSocket && this.activeSocket.readyState === WebSocket.OPEN);
  }

  onEvent(listener: (event: string, data: unknown) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  private broadcastToPeers(event: string, data: unknown): void {
    if (this.peers.size === 0) return;
    const payload = JSON.stringify({ type: "event", event, data });
    for (const peer of this.peers) {
      if (peer.readyState === WebSocket.OPEN) {
        peer.send(payload);
      }
    }
  }

  private emitLocalEvent(event: string, data: unknown): void {
    for (const listener of this.eventListeners) {
      listener(event, data);
    }
  }

  async start(): Promise<void> {
    if (this.extWss || (this.peerSocket && this.peerSocket.readyState === WebSocket.OPEN)) {
      return;
    }
    this.stopping = false;

    const httpServer = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, ...this.getStatus() }));
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    const extWss = new WebSocketServer({ noServer: true });
    const peerWss = new WebSocketServer({ noServer: true });

    httpServer.on("upgrade", (req, socket, head) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      if (reqUrl.pathname !== "/ext" && reqUrl.pathname !== "/peer") {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }
      const token = reqUrl.searchParams.get("token");
      if (!timingSafeTokenEqual(token, this.pairing.token)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      if (reqUrl.pathname === "/ext") {
        extWss.handleUpgrade(req, socket, head, (ws) => {
          extWss.emit("connection", ws, req);
        });
      } else {
        peerWss.handleUpgrade(req, socket, head, (ws) => {
          peerWss.emit("connection", ws, req);
        });
      }
    });

    extWss.on("connection", (ws) => {
      if (this.activeSocket && this.activeSocket !== ws) {
        try {
          this.activeSocket.close(4000, "Replaced by newer extension connection");
        } catch {
          // Ignore close failure.
        }
      }

      this.activeSocket = ws;
      this.state = "connected";
      this.broadcastToPeers("extensionState", { connected: true, info: this.extInfo });

      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString("utf8")) as {
            type?: string;
            id?: string;
            ok?: boolean;
            result?: unknown;
            error?: { code?: string; message?: string };
            event?: string;
            data?: unknown;
            info?: ExtensionHelloInfo;
          };

          if (msg.type === "hello") {
            this.extInfo = msg.info ?? null;
            this.broadcastToPeers("extensionState", { connected: true, info: this.extInfo });
            return;
          }

          if (msg.type === "ping") {
            ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
            return;
          }

          if (msg.type === "event" && msg.event) {
            this.emitLocalEvent(msg.event, msg.data);
            this.broadcastToPeers(msg.event, msg.data);
            return;
          }

          if (msg.type === "res" && msg.id) {
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.ok) {
              entry.resolve(msg.result);
            } else {
              const code = msg.error?.code ?? "EXTENSION_ERROR";
              const text = msg.error?.message ?? "Unknown extension error";
              entry.reject(new Error(`[${code}] ${text}`));
            }
          }
        } catch {
          // Ignore malformed message frames.
        }
      });

      ws.on("close", () => {
        if (this.activeSocket === ws) {
          this.activeSocket = null;
          this.extInfo = null;
          this.state = this.httpServer ? "listening" : "stopped";
          this.broadcastToPeers("extensionState", { connected: false, info: null });
          for (const [id, entry] of this.pending) {
            clearTimeout(entry.timer);
            entry.reject(new Error("Chrome extension disconnected during RPC call."));
            this.pending.delete(id);
          }
        }
      });
    });

    peerWss.on("connection", (peerWs) => {
      this.peers.add(peerWs);
      peerWs.send(
        JSON.stringify({
          type: "event",
          event: "extensionState",
          data: {
            connected: Boolean(this.activeSocket && this.activeSocket.readyState === WebSocket.OPEN),
            info: this.extInfo,
          },
        })
      );

      peerWs.on("message", (raw) => {
        let msg: { type?: string; id?: string; method?: string; params?: Record<string, unknown> };
        try {
          msg = JSON.parse(raw.toString("utf8")) as typeof msg;
        } catch {
          return;
        }
        if (msg.type !== "req" || !msg.id || !msg.method) return;

        const reqId = msg.id;
        if (msg.method === "_relayStatus") {
          peerWs.send(
            JSON.stringify({
              type: "res",
              id: reqId,
              ok: true,
              result: {
                extensionConnected: Boolean(this.activeSocket && this.activeSocket.readyState === WebSocket.OPEN),
                extensionInfo: this.extInfo,
              },
            })
          );
          return;
        }

        void this.callExtension(msg.method, msg.params ?? {})
          .then((result) => {
            if (peerWs.readyState === WebSocket.OPEN) {
              peerWs.send(JSON.stringify({ type: "res", id: reqId, ok: true, result }));
            }
          })
          .catch((err) => {
            if (peerWs.readyState === WebSocket.OPEN) {
              peerWs.send(
                JSON.stringify({
                  type: "res",
                  id: reqId,
                  ok: false,
                  error: { code: "PRIMARY_PROXY_ERROR", message: (err as Error).message },
                })
              );
            }
          });
      });

      peerWs.on("close", () => {
        this.peers.delete(peerWs);
      });
    });

    const bound = await new Promise<"primary" | "addr_in_use">((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE") {
          resolve("addr_in_use");
          return;
        }
        reject(err);
      };
      httpServer.once("error", onError);
      httpServer.listen(this.boundPort, "127.0.0.1", () => {
        httpServer.removeListener("error", onError);
        const addr = httpServer.address();
        if (addr && typeof addr === "object") {
          this.boundPort = addr.port;
        }
        this.httpServer = httpServer;
        this.extWss = extWss;
        this.peerWss = peerWss;
        this.role = "primary";
        this.state = "listening";
        resolve("primary");
      });
    });

    if (bound === "addr_in_use") {
      extWss.close();
      peerWss.close();
      let attached = false;
      for (let attempt = 0; attempt < 3 && !attached && !this.stopping; attempt += 1) {
        attached = await this.connectAsPeer().catch(() => false);
        if (!attached && !this.stopping) {
          await new Promise((r) => setTimeout(r, 120));
        }
      }
      if (!attached && !this.stopping) {
        this.role = "none";
        this.state = "port_in_use";
      }
    }
  }

  private async connectAsPeer(): Promise<boolean> {
    try {
      const healthRes = await fetch(`http://127.0.0.1:${this.boundPort}/healthz`, {
        signal: AbortSignal.timeout(800),
      });
      if (!healthRes.ok) return false;
      const health = (await healthRes.json()) as { ok?: boolean };
      if (!health?.ok) return false;
    } catch {
      return false;
    }

    const peerWs = new WebSocket(
      `ws://127.0.0.1:${this.boundPort}/peer?token=${encodeURIComponent(this.pairing.token)}`
    );

    const opened = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        try {
          peerWs.close();
        } catch {
          // Ignore.
        }
        resolve(false);
      }, 2_000);

      peerWs.once("open", () => {
        clearTimeout(timer);
        resolve(true);
      });
      peerWs.once("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });

    if (!opened) return false;

    this.peerSocket = peerWs;
    this.role = "peer";
    this.state = "proxied";

    let resolvedInitialState = false;
    let notifyInitialState: (() => void) | null = null;
    const initialStateReady = new Promise<void>((resolve) => {
      notifyInitialState = resolve;
      setTimeout(resolve, 400);
    });

    peerWs.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString("utf8")) as {
          type?: string;
          id?: string;
          ok?: boolean;
          result?: unknown;
          error?: { code?: string; message?: string };
          event?: string;
          data?: unknown;
        };

        if (msg.type === "event" && msg.event) {
          if (msg.event === "extensionState" && msg.data && typeof msg.data === "object") {
            const st = msg.data as { connected?: boolean; info?: ExtensionHelloInfo | null };
            this.peerExtConnected = Boolean(st.connected);
            this.peerExtInfo = st.info ?? null;
            if (!resolvedInitialState) {
              resolvedInitialState = true;
              notifyInitialState?.();
            }
          } else {
            this.emitLocalEvent(msg.event, msg.data);
          }
          return;
        }

        if (msg.type === "res" && msg.id) {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.ok) {
            entry.resolve(msg.result);
          } else {
            const text = msg.error?.message ?? "Peer relay error";
            entry.reject(new Error(text));
          }
        }
      } catch {
        // Ignore malformed frame.
      }
    });

    peerWs.on("close", () => {
      if (this.peerSocket === peerWs) {
        this.peerSocket = null;
        this.peerExtConnected = false;
        this.peerExtInfo = null;
        this.role = "none";
        this.state = "stopped";
        for (const [id, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error("Primary Chrome relay disconnected."));
          this.pending.delete(id);
        }

        if (!this.stopping) {
          const jitter = 120 + Math.floor(Math.random() * 250);
          this.failoverTimer = setTimeout(() => {
            this.failoverTimer = null;
            if (!this.stopping) {
              void this.start();
            }
          }, jitter);
        }
      }
    });

    await initialStateReady;
    return true;
  }

  async callExtension<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 20_000
  ): Promise<T> {
    if (this.role === "peer") {
      const peerWs = this.peerSocket;
      if (!peerWs || peerWs.readyState !== WebSocket.OPEN) {
        throw new Error(`Peer connection to Chrome relay on port ${this.boundPort} is closed.`);
      }
      if (!this.peerExtConnected && method !== "_relayStatus") {
        throw new Error(
          `Chrome extension is not connected to ws://127.0.0.1:${this.boundPort}/ext. Open the AGY Chrome Bridge extension popup to pair.`
        );
      }

      const id = `peer_${this.nextId++}`;
      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`Peer Chrome extension RPC '${method}' timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        this.pending.set(id, {
          resolve: resolve as (v: unknown) => void,
          reject,
          timer,
        });

        peerWs.send(JSON.stringify({ type: "req", id, method, params }), (err) => {
          if (err) {
            const entry = this.pending.get(id);
            if (entry) {
              clearTimeout(entry.timer);
              this.pending.delete(id);
            }
            reject(err);
          }
        });
      });
    }

    const ws = this.activeSocket;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error(
        `Chrome extension is not connected to ws://127.0.0.1:${this.boundPort}/ext. Open the AGY Chrome Bridge extension popup to pair.`
      );
    }

    const id = `ext_${this.nextId++}`;
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chrome extension RPC '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      ws.send(JSON.stringify({ type: "req", id, method, params }), (err) => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
          }
          reject(err);
        }
      });
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.failoverTimer) {
      clearTimeout(this.failoverTimer);
      this.failoverTimer = null;
    }

    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error("Relay server stopped."));
      this.pending.delete(id);
    }

    if (this.peerSocket) {
      try {
        this.peerSocket.close();
      } catch {
        // Ignore close errors.
      }
      this.peerSocket = null;
    }

    for (const peer of this.peers) {
      try {
        peer.close(1001, "Primary relay shutting down");
      } catch {
        // Ignore.
      }
    }
    this.peers.clear();

    if (this.activeSocket) {
      try {
        this.activeSocket.close();
      } catch {
        // Ignore close errors.
      }
      this.activeSocket = null;
    }

    if (this.extWss) {
      await new Promise<void>((resolve) => this.extWss?.close(() => resolve()));
      this.extWss = null;
    }
    if (this.peerWss) {
      await new Promise<void>((resolve) => this.peerWss?.close(() => resolve()));
      this.peerWss = null;
    }
    if (this.httpServer) {
      this.httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => this.httpServer?.close(() => resolve()));
      this.httpServer = null;
    }
    this.role = "none";
    this.state = "stopped";
  }
}
