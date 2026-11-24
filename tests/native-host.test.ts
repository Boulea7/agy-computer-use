import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  decodeNativeMessages,
  encodeNativeMessage,
  handleNativeRequest,
} from "../src/chrome/native-host.js";

test("Native Messaging 4-byte length-prefixed framing encodes and decodes split buffers", () => {
  const frame1 = encodeNativeMessage({ type: "ping" });
  const frame2 = encodeNativeMessage({ type: "getPairing", extra: "中文测试" });
  const combined = Buffer.concat([frame1, frame2]);

  // Feed a partial slice first, then the rest.
  const firstSlice = combined.subarray(0, 7);
  const res1 = decodeNativeMessages(firstSlice);
  assert.equal(res1.messages.length, 0);

  const rest = Buffer.concat([res1.remainder, combined.subarray(7)]);
  const res2 = decodeNativeMessages(rest);
  assert.equal(res2.messages.length, 2);
  assert.equal(res2.remainder.length, 0);
  assert.deepEqual(res2.messages[0], { type: "ping" });
  assert.deepEqual(res2.messages[1], { type: "getPairing", extra: "中文测试" });
});

test("handleNativeRequest returns pairing info from isolated config dir and handles ping/unknown", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-native-host-"));
  const prevConfigDir = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;

  try {
    const pingRes = handleNativeRequest({ type: "ping" });
    assert.deepEqual(pingRes, { ok: true, pong: true });

    const pairRes = handleNativeRequest({ type: "getPairing" }) as {
      ok: boolean;
      port: number;
      token: string;
    };
    assert.equal(pairRes.ok, true);
    assert.equal(pairRes.port, 18792);
    assert.equal(typeof pairRes.token, "string");
    assert.ok(pairRes.token.length >= 32);

    const badRes = handleNativeRequest({ type: "unknown_cmd" });
    assert.equal(badRes.ok, false);
  } finally {
    if (prevConfigDir === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevConfigDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
