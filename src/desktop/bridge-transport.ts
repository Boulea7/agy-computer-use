import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export function resolveBridgeBinaryPath(): string {
  const envPath = process.env.AGY_CUA_BRIDGE_PATH;
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    const appCandidate = path.join(dir, "dist", "app", "AGY Computer Use.app", "Contents", "MacOS", "agy-macos-bridge");
    if (fs.existsSync(appCandidate)) return appCandidate;
    const siblingApp = path.join(dir, "app", "AGY Computer Use.app", "Contents", "MacOS", "agy-macos-bridge");
    if (fs.existsSync(siblingApp)) return siblingApp;
    const candidate = path.join(dir, "dist", "bin", "agy-macos-bridge");
    if (fs.existsSync(candidate)) return candidate;
    const sibling = path.join(dir, "bin", "agy-macos-bridge");
    if (fs.existsSync(sibling)) return sibling;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(
    "Native binary 'agy-macos-bridge' not found. Run 'npm run build:native' or set AGY_CUA_BRIDGE_PATH."
  );
}

/**
 * Manages the warm `agy-macos-bridge serve` child process and NDJSON request/response correlation.
 */
export class MacOSBridgeTransport {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private nextId = 1;
  private readonly pending = new Map<string, PendingRequest>();

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return this.proc;
    }

    const binaryPath = resolveBridgeBinaryPath();
    const child = spawn(binaryPath, ["serve"], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    const rl = readline.createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as {
          id?: string;
          ok?: boolean;
          result?: unknown;
          error?: { code?: string; message?: string };
        };
        if (!msg.id) return;
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) {
          entry.resolve(msg.result);
        } else {
          const code = msg.error?.code ?? "BRIDGE_ERROR";
          const text = msg.error?.message ?? "Unknown macOS bridge error";
          entry.reject(new Error(`[${code}] ${text}`));
        }
      } catch {
        // Ignore malformed non-JSON lines emitted on stdout.
      }
    });

    child.on("exit", (code) => {
      this.rl?.close();
      this.rl = null;
      this.proc = null;
      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`agy-macos-bridge exited unexpectedly (code=${code ?? "signal"})`));
        this.pending.delete(id);
      }
    });

    this.proc = child;
    this.rl = rl;
    return child;
  }

  async call<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    const proc = this.ensureStarted();
    const id = `req_${this.nextId++}`;

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`macOS bridge call '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      const payload = JSON.stringify({ id, method, params }) + "\n";
      proc.stdin.write(payload, (err) => {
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

  dispose(): void {
    this.rl?.close();
    this.rl = null;
    if (this.proc && this.proc.exitCode === null) {
      this.proc.kill("SIGTERM");
    }
    this.proc = null;
  }
}
