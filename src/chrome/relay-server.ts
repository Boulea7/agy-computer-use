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

export type RelayState = "stopped" | "listening" | "connected" | "port_in_use";

export class ChromeRelayServer {
  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private activeSocket: WebSocket | null = null;
  private extInfo: ExtensionHelloInfo | null = null;
  private state: RelayState = "stopped";
  private boundPort: number;
  private nextId = 1;
  private readonly pending = new Map<string, PendingRpc>();
  private readonly eventListeners = new Set<(event: string, data: unknown) => void>();

  constructor(private readonly pairing: PairingConfig) {
    this.boundPort = pairing.port;
  }

  getStatus() {
    return {
      state: this.state,
      port: this.boundPort,
      extensionConnected: Boolean(this.activeSocket && this.activeSocket.readyState === WebSocket.OPEN),
      extensionInfo: this.extInfo,
    };
  }

  isConnected(): boolean {
    return Boolean(this.activeSocket && this.activeSocket.readyState === WebSocket.OPEN);
  }

  onEvent(listener: (event: string, data: unknown) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  async start(): Promise<void> {
    if (this.wss) return;

    const httpServer = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, ...this.getStatus() }));
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    const wss = new WebSocketServer({ noServer: true });

    httpServer.on("upgrade", (req, socket, head) => {
      const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      if (reqUrl.pathname !== "/ext") {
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

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    });

    wss.on("connection", (ws) => {
      if (this.activeSocket && this.activeSocket !== ws) {
        try {
          this.activeSocket.close(4000, "Replaced by newer extension connection");
        } catch {
          // Ignore close failure.
        }
      }

      this.activeSocket = ws;
      this.state = "connected";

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
            return;
          }

          if (msg.type === "ping") {
            ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
            return;
          }

          if (msg.type === "event" && msg.event) {
            for (const listener of this.eventListeners) {
              listener(msg.event, msg.data);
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
          for (const [id, entry] of this.pending) {
            clearTimeout(entry.timer);
            entry.reject(new Error("Chrome extension disconnected during RPC call."));
            this.pending.delete(id);
          }
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE") {
          this.state = "port_in_use";
          resolve();
          return;
        }
        reject(err);
      };
      httpServer.once("error", onError);
      httpServer.listen(this.pairing.port, "127.0.0.1", () => {
        httpServer.removeListener("error", onError);
        const addr = httpServer.address();
        if (addr && typeof addr === "object") {
          this.boundPort = addr.port;
        }
        this.httpServer = httpServer;
        this.wss = wss;
        this.state = "listening";
        resolve();
      });
    });
  }

  async callExtension<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 20_000
  ): Promise<T> {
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
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error("Relay server stopped."));
      this.pending.delete(id);
    }
    if (this.activeSocket) {
      try {
        this.activeSocket.close();
      } catch {
        // Ignore close errors.
      }
      this.activeSocket = null;
    }
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss?.close(() => resolve()));
      this.wss = null;
    }
    if (this.httpServer) {
      await new Promise<void>((resolve) => this.httpServer?.close(() => resolve()));
      this.httpServer = null;
    }
    this.state = "stopped";
  }
}
