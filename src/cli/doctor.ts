#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getControlSocketPath } from "../core/ipc-control.js";
import { getPairingFilePath, loadOrCreatePairingConfig } from "../chrome/pairing.js";
import { resolveBridgeBinaryPath } from "../desktop/macos-client.js";
import { createCuaRuntime } from "../mcp/server.js";

async function runDoctor() {
  const showToken = process.argv.includes("--show-token");
  const checks: Record<string, unknown> = {};

  // 1. Native Swift binary + TCC status
  try {
    const binPath = resolveBridgeBinaryPath();
    checks.swiftBinary = { ok: true, path: binPath };
  } catch (err) {
    checks.swiftBinary = { ok: false, error: (err as Error).message };
  }

  // 2. Pairing config
  const pairing = loadOrCreatePairingConfig();
  const maskedToken = `${pairing.token.slice(0, 6)}...${pairing.token.slice(-4)}`;
  checks.chromePairing = {
    file: getPairingFilePath(),
    port: pairing.port,
    token: showToken ? pairing.token : maskedToken,
  };

  // 3. Check live relay or CDP
  let relayLive = false;
  try {
    const res = await fetch(`http://127.0.0.1:${pairing.port}/healthz`, {
      signal: AbortSignal.timeout(700),
    });
    if (res.ok) {
      relayLive = true;
      checks.liveRelay = await res.json();
    }
  } catch {
    checks.liveRelay = { running: false };
  }

  // 4. Runtime self-check (spawn bridge status via CuaRuntime without conflicting with live relay)
  const runtime = await createCuaRuntime({
    startRelay: false,
  });
  try {
    const desktopStatus = await runtime.desktopClient.call<{
      axTrusted: boolean;
      screenRecording: boolean;
      osVersion: string;
    }>("status");
    const chromeStatus = await runtime.chromeClient.getStatus();
    const replCheck = await runtime.repl.execute("const x = 21 * 2; x");

    checks.macosPermissions = desktopStatus;
    checks.chromeBackend = {
      cdpAvailable: chromeStatus.cdpAvailable,
      liveRelayRunning: relayLive,
    };
    checks.replSelfTest = { ok: replCheck.lastValue === 42, elapsedMs: replCheck.elapsedMs };
  } finally {
    await runtime.dispose();
  }

  // 5. AntiGravity plugin bundle check
  const pluginDir = path.join(os.homedir(), ".gemini", "config", "plugins", "agy-computer-use");
  const expectedFiles = [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "hooks/on-stop.sh",
    "rules/AGENTS.md",
    "skills/agy-computer-use/SKILL.md",
    "agents/cua-operator.md",
  ];
  const missing = expectedFiles.filter((rel) => !fs.existsSync(path.join(pluginDir, rel)));
  const hookPath = path.join(pluginDir, "hooks", "on-stop.sh");
  const hookExecutable = fs.existsSync(hookPath)
    ? Boolean(fs.statSync(hookPath).mode & 0o111)
    : false;

  checks.antigravityPlugin = {
    installed: missing.length === 0,
    dir: pluginDir,
    missing,
    hookExecutable,
    controlSocketPath: getControlSocketPath(),
  };

  console.log(JSON.stringify(checks, null, 2));
}

runDoctor().catch((err) => {
  console.error("Doctor failed:", err);
  process.exit(1);
});
