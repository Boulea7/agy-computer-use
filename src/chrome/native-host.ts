#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { loadOrCreatePairingConfig } from "./pairing.js";

export function encodeNativeMessage(payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(json.length, 0);
  return Buffer.concat([header, json]);
}

export function decodeNativeMessages(buffer: Buffer): { messages: unknown[]; remainder: Buffer } {
  const messages: unknown[] = [];
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const msgLen = buffer.readUInt32LE(offset);
    if (msgLen > 1024 * 1024) {
      throw new Error(`Native message exceeds 1MB limit (${msgLen} bytes)`);
    }
    if (offset + 4 + msgLen > buffer.length) {
      break;
    }
    const slice = buffer.subarray(offset + 4, offset + 4 + msgLen);
    messages.push(JSON.parse(slice.toString("utf8")));
    offset += 4 + msgLen;
  }
  return { messages, remainder: buffer.subarray(offset) };
}

export function handleNativeRequest(req: unknown): Record<string, unknown> {
  const obj = (req && typeof req === "object" ? req : {}) as { type?: string };
  if (obj.type === "getPairing") {
    const cfg = loadOrCreatePairingConfig();
    return { ok: true, port: cfg.port, token: cfg.token };
  }
  if (obj.type === "ping") {
    return { ok: true, pong: true };
  }
  return { ok: false, error: `Unknown native messaging request type: ${String(obj.type)}` };
}

function runStdioHost(): void {
  let pending = Buffer.alloc(0);

  process.stdin.on("data", (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    try {
      const { messages, remainder } = decodeNativeMessages(pending);
      pending = Buffer.from(remainder);
      for (const msg of messages) {
        const reply = handleNativeRequest(msg);
        process.stdout.write(encodeNativeMessage(reply));
      }
    } catch (err) {
      process.stdout.write(
        encodeNativeMessage({ ok: false, error: (err as Error).message })
      );
      pending = Buffer.alloc(0);
    }
  });

  process.stdin.on("end", () => {
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStdioHost();
}
