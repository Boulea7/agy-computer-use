import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function getScreenshotsCacheDir(): string {
  const baseCache = process.env.AGY_CUA_CACHE_DIR || path.join(os.homedir(), ".cache", "agy-computer-use");
  return path.join(baseCache, "screenshots");
}

/** Persist a base64 JPEG screenshot with restricted permissions and bounded retention. */
export function persistScreenshot(prefix: string, base64: string, maxFiles = 50): string {
  const dir = getScreenshotsCacheDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const filePath = path.join(dir, `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.jpg`);
  fs.writeFileSync(filePath, Buffer.from(base64, "base64"), { mode: 0o600 });

  pruneOldScreenshots(dir, maxFiles);
  return filePath;
}

function pruneOldScreenshots(dir: string, maxFiles: number): void {
  if (maxFiles <= 0) return;
  try {
    const entries = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".jpg"))
      .map((name) => {
        const full = path.join(dir, name);
        const mtimeMs = fs.statSync(full).mtimeMs;
        return { full, mtimeMs };
      });
    if (entries.length <= maxFiles) return;

    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const old of entries.slice(0, entries.length - maxFiles)) {
      try {
        fs.unlinkSync(old.full);
      } catch {
        // Ignore concurrent deletion.
      }
    }
  } catch {
    // Prune failure must never fail screenshot delivery.
  }
}
