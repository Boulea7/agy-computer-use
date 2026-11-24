import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export function getConfigDir(): string {
  const override = process.env.AGY_CUA_CONFIG_DIR;
  if (override) return override;
  return path.join(os.homedir(), ".config", "agy-computer-use");
}

export function getControlSocketPath(): string {
  return path.join(getConfigDir(), "control.sock");
}

export class IpcControlServer {
  private server: net.Server | null = null;
  private readonly socketPath: string;

  constructor(private readonly onCommand: (payload: { action: string }) => Promise<unknown>) {
    this.socketPath = getControlSocketPath();
  }

  async start(): Promise<void> {
    const dir = path.dirname(this.socketPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      if (fs.existsSync(this.socketPath)) {
        fs.unlinkSync(this.socketPath);
      }
    } catch {
      // Ignore stale socket cleanup races.
    }

    await new Promise<void>((resolve, reject) => {
      const server = net.createServer((conn) => {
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
