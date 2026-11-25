import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export function getConfigDir(): string {
  const override = process.env.AGY_CUA_CONFIG_DIR;
  if (override) return override;
  return path.join(os.homedir(), ".config", "agy-computer-use");
}

export function getSocketsDir(): string {
  return path.join(getConfigDir(), "sockets");
}

export function getControlSocketPath(socketId: string | number = process.pid): string {
  return path.join(getSocketsDir(), `mcp-${socketId}.sock`);
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function pruneStaleControlSockets(): string[] {
  const dir = getSocketsDir();
  if (!fs.existsSync(dir)) return [];

  const active: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".sock")) continue;
    const full = path.join(dir, name);
    const m = name.match(/^mcp-(\d+)\.sock$/);
    if (m) {
      const pid = Number(m[1]);
      if (!isPidAlive(pid)) {
        try {
          fs.unlinkSync(full);
        } catch {
          // Ignore cleanup race.
        }
        continue;
      }
    }
    active.push(full);
  }
  return active;
}

export class IpcControlServer {
  private server: net.Server | null = null;
  private readonly connections = new Set<net.Socket>();
  private readonly socketPath: string;

  constructor(
    private readonly onCommand: (payload: { action: string }) => Promise<unknown>,
    socketId: string | number = process.pid
  ) {
    this.socketPath = getControlSocketPath(socketId);
  }

  getSocketPath(): string {
    return this.socketPath;
  }

  async start(): Promise<void> {
    fs.mkdirSync(getConfigDir(), { recursive: true, mode: 0o700 });
    fs.mkdirSync(getSocketsDir(), { recursive: true, mode: 0o700 });
    pruneStaleControlSockets();

    try {
      if (fs.existsSync(this.socketPath)) {
        fs.unlinkSync(this.socketPath);
      }
    } catch {
      // Ignore stale socket cleanup races.
    }

    await new Promise<void>((resolve, reject) => {
      const server = net.createServer((conn) => {
        this.connections.add(conn);
        conn.once("close", () => this.connections.delete(conn));
        let raw = "";
        conn.on("data", (chunk) => {
          raw += chunk.toString("utf8");
          if (raw.includes("\n")) {
            const line = raw.split("\n")[0].trim();
            void (async () => {
              try {
                const parsed = JSON.parse(line) as { action?: string };
                const result = await this.onCommand({ action: parsed.action ?? "unknown" });
                conn.end(JSON.stringify({ ok: true, result }) + "\n");
              } catch (err) {
                conn.end(JSON.stringify({ ok: false, error: (err as Error).message }) + "\n");
              }
            })();
          }
        });
      });

      server.on("error", reject);
      server.listen(this.socketPath, () => {
        try {
          fs.chmodSync(this.socketPath, 0o600);
        } catch {
          // Ignore chmod error on non-POSIX targets.
        }
        this.server = server;
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    for (const conn of this.connections) {
      conn.destroy();
    }
    this.connections.clear();
    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => resolve());
      });
      this.server = null;
    }
    try {
      if (fs.existsSync(this.socketPath)) {
        fs.unlinkSync(this.socketPath);
      }
    } catch {
      // Ignore cleanup errors.
    }
  }
}
