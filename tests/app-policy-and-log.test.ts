import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ActionLog } from "../src/core/action-log.js";
import { assertAppAllowed, checkAppAccess, getAppPolicyFilePath } from "../src/core/app-policy.js";
import { SafetyError } from "../src/core/safety.js";

test("Sensitive app policy blocks password managers by default and honors policy.json overrides", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-policy-"));
  const prevConfigDir = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;

  try {
    // 1. Default fail-closed blocklist
    assert.equal(checkAppAccess({ bundleId: "com.1password.1password", ownerName: "1Password" }).allowed, false);
    assert.equal(checkAppAccess({ bundleId: "com.apple.Passwords", ownerName: "密码" }).allowed, false);
    assert.equal(checkAppAccess({ ownerName: "Keychain Access" }).allowed, false);
    assert.equal(checkAppAccess({ bundleId: "com.bitwarden.desktop" }).allowed, false);
    assert.equal(checkAppAccess({ ownerName: "KeePassXC" }).allowed, false);

    assert.throws(
      () => assertAppAllowed({ bundleId: "com.1password.1password", ownerName: "1Password" }),
      (err: unknown) => err instanceof SafetyError && err.code === "SENSITIVE_APP_BLOCKED"
    );

    assert.equal(checkAppAccess({ bundleId: "com.apple.TextEdit", ownerName: "TextEdit" }).allowed, true);

    // 2. Explicit allowApps / denyApps via policy.json
    const policyPath = getAppPolicyFilePath();
    fs.writeFileSync(
      policyPath,
      JSON.stringify({
        allowApps: ["com.1password.1password"],
        denyApps: ["com.example.vaultapp", "Custom Secret Tool"],
      }),
      "utf8"
    );

    assert.equal(checkAppAccess({ bundleId: "com.1password.1password", ownerName: "1Password" }).allowed, true);
    assert.equal(checkAppAccess({ bundleId: "com.example.vaultapp" }).allowed, false);
    assert.equal(checkAppAccess({ ownerName: "Custom Secret Tool" }).allowed, false);
  } finally {
    if (prevConfigDir === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevConfigDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ActionLog redacts secrets, enforces ring buffer capacity, and aggregates stats", () => {
  const log = new ActionLog(3);

  log.record({
    surface: "chrome",
    action: "eval",
    target: "Authorization: Bearer super_secret_token_value_123456",
    ok: true,
    elapsedMs: 12.4,
  });
  log.record({
    surface: "desktop",
    action: "click",
    target: "token=abcdefghijklmnopqrstuvwxyz12345",
    ok: false,
    elapsedMs: 28.6,
    detail: "cookie=session_abcdef1234567890",
  });
  log.record({
    surface: "chrome",
    action: "extract",
    target: "table#metrics",
    ok: true,
    elapsedMs: 10,
  });
  log.record({
    surface: "system",
    action: "cua_exec",
    target: "batch",
    ok: true,
    elapsedMs: 20,
  });

  // Ring buffer capacity = 3 -> oldest entry (id 1) evicted, newest 3 preserved.
  const all = log.list({ limit: 10 });
  assert.equal(all.length, 3);
  assert.deepEqual(
    all.map((e) => e.id),
    [2, 3, 4]
  );

  // Sensitive values redacted in target and detail.
  assert.doesNotMatch(all[0].target ?? "", /abcdefghijklmnopqrstuvwxyz/);
  assert.match(all[0].target ?? "", /\[REDACTED\]/);
  assert.doesNotMatch(all[0].detail ?? "", /session_abcdef1234567890/);

  const chromeOnly = log.list({ surface: "chrome" });
  assert.equal(chromeOnly.length, 1);
  assert.equal(chromeOnly[0].action, "extract");

  const stats = log.stats();
  assert.equal(stats.total, 3);
  assert.equal(stats.errors, 1);
  assert.equal(stats.avgElapsedMs, Math.round((29 + 10 + 20) / 3));

  log.clear();
  assert.equal(log.list().length, 0);
});
