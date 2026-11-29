#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getSocketsDir, pruneStaleControlSockets } from "../core/ipc-control.js";
import { getPairingFilePath, loadOrCreatePairingConfig } from "../chrome/pairing.js";
import { resolveBridgeBinaryPath } from "../desktop/macos-client.js";
import { createCuaRuntime, resolveControlDeckHtmlPath } from "../mcp/server.js";

function findInPath(cmd: string): string | null {
  try {
    return execFileSync("which", [cmd], { encoding: "utf8", timeout: 1500 }).trim() || null;
  } catch {
    return null;
  }
}

export async function runDoctor(showToken = process.argv.includes("--show-token")) {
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

  // 4. Runtime self-check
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
    const uiPath = resolveControlDeckHtmlPath();
    checks.controlDeckUi = {
      ok: Boolean(uiPath),
      path: uiPath,
      bytes: uiPath ? fs.statSync(uiPath).size : 0,
    };
  } finally {
    await runtime.dispose();
  }

  // 5. AntiGravity plugin bundle + multi-surface checks
  const pluginDir = path.join(os.homedir(), ".gemini", "config", "plugins", "agy-computer-use");
  const expectedFiles = [
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "hooks/on-stop.sh",
    "scripts/launch-mcp.sh",
    "rules/AGENTS.md",
    "skills/agy-computer-use/SKILL.md",
    "agents/cua-operator.md",
  ];
  const missing = expectedFiles.filter((rel) => !fs.existsSync(path.join(pluginDir, rel)));
  const hookPath = path.join(pluginDir, "hooks", "on-stop.sh");
  const launchPath = path.join(pluginDir, "scripts", "launch-mcp.sh");
  const hookExecutable = fs.existsSync(hookPath) ? Boolean(fs.statSync(hookPath).mode & 0o111) : false;
  const launcherExecutable = fs.existsSync(launchPath) ? Boolean(fs.statSync(launchPath).mode & 0o111) : false;

  const activeSockets = pruneStaleControlSockets();

  const home = os.homedir();
  const agyCli = findInPath("agy");
  const appInstalled = fs.existsSync("/Applications/Antigravity.app");
  const ideInstalled = fs.existsSync("/Applications/Antigravity IDE.app");

  checks.antigravityPlugin = {
    installed: missing.length === 0,
    dir: pluginDir,
    missing,
    hookExecutable,
    launcherExecutable,
    socketsDir: getSocketsDir(),
    activeSockets,
  };

  checks.antigravitySurfaces = {
    app: {
      installed: appInstalled,
      mcpSchemaCached: fs.existsSync(path.join(home, ".gemini", "antigravity", "mcp", "agy-computer-use_agy_cua")),
    },
    cli: {
      binary: agyCli,
      mcpSchemaCached: fs.existsSync(path.join(home, ".gemini", "antigravity-cli", "mcp", "agy-computer-use_agy_cua")),
    },
    ide: {
      installed: ideInstalled,
      globalPluginPath: pluginDir,
    },
  };

  console.log(JSON.stringify(checks, null, 2));
}

function isDirectInvocation(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectInvocation()) {
  runDoctor().catch((err) => {
    console.error("Doctor failed:", err);
    process.exit(1);
  });
}
