import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getConfigDir } from "../core/ipc-control.js";

export interface PairingConfig {
  port: number;
  token: string;
  createdAt: string;
}

export const DEFAULT_RELAY_PORT = 18792;

export function getPairingFilePath(): string {
  return path.join(getConfigDir(), "pairing.json");
}

export function loadOrCreatePairingConfig(overridePort?: number): PairingConfig {
  const filePath = getPairingFilePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const envToken = process.env.AGY_CUA_PAIRING_TOKEN;
  const envPortRaw = process.env.AGY_CUA_RELAY_PORT;
  const envPort = envPortRaw !== undefined ? Number(envPortRaw) : undefined;

  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<PairingConfig>;
      if (typeof parsed.token === "string" && parsed.token.length >= 16) {
        return {
          port: overridePort ?? (Number.isFinite(envPort) ? envPort! : parsed.port ?? DEFAULT_RELAY_PORT),
          token: envToken ?? parsed.token,
          createdAt: parsed.createdAt ?? new Date().toISOString(),
        };
      }
    } catch {
      // Regenerate malformed pairing file below.
    }
  }

  const created: PairingConfig = {
    port: overridePort ?? (Number.isFinite(envPort) ? envPort! : DEFAULT_RELAY_PORT),
    token: envToken ?? crypto.randomBytes(32).toString("hex"),
    createdAt: new Date().toISOString(),
  };

  fs.writeFileSync(filePath, JSON.stringify(created, null, 2) + "\n", { mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best-effort permission lock.
  }
  return created;
}

export function timingSafeTokenEqual(provided: string | null | undefined, expected: string): boolean {
  if (!provided || provided.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"));
}
