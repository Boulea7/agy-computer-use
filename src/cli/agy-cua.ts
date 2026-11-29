#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreatePairingConfig } from "../chrome/pairing.js";
import { getAppPolicyFilePath, getPolicySummary } from "../core/app-policy.js";
import { AXDiffStore } from "../core/ax-diff.js";
import { getConfigDir } from "../core/ipc-control.js";
import { getTracesCacheDir } from "../core/trace-recorder.js";
import { MacOSBridgeClient } from "../desktop/macos-client.js";
import { resolveControlDeckHtmlPath } from "../mcp/server.js";
import { runDoctor } from "./doctor.js";

const CLI_VERSION = "0.8.0";

const CLI_HELP = `agy-cua v${CLI_VERSION} — AntiGravity Computer Use CLI

Usage:
  agy-cua status [--show-token]   Check live macOS bridge, Chrome relay, policy & UI bundle
  agy-cua doctor [--show-token]   Run full diagnostics including REPL & AntiGravity plugin parity
  agy-cua policy [--init]         Inspect or initialize ~/.config/agy-computer-use/policy.json
  agy-cua traces                  List exported offline HTML trace replay reports
  agy-cua version                 Print version
  agy-cua help                    Show this help text
`;

async function handleStatus(showToken: boolean): Promise<void> {
  const pairing = loadOrCreatePairingConfig();
  let liveRelay: unknown = { running: false, port: pairing.port };
  try {
    const res = await fetch(`http://127.0.0.1:${pairing.port}/healthz`, {
      signal: AbortSignal.timeout(700),
    });
    if (res.ok) {
      liveRelay = await res.json();
    }
  } catch {
    // Relay not currently running.
  }

  const client = new MacOSBridgeClient(new AXDiffStore());
  let desktop: unknown;
  let displays: unknown = [];
  try {
    [desktop, displays] = await Promise.all([
      client.call("status"),
      client.call("list_displays").catch(() => []),
    ]);
  } catch (err) {
    desktop = { ok: false, error: (err as Error).message };
  } finally {
    client.dispose();
  }

  const uiPath = resolveControlDeckHtmlPath();
  console.log(
    JSON.stringify(
      {
        version: CLI_VERSION,
        desktop,
        displays,
        liveRelay,
        pairingPort: pairing.port,
        ...(showToken ? { pairingToken: pairing.token } : {}),
        policy: getPolicySummary(),
        controlDeckUi: { exists: Boolean(uiPath), path: uiPath },
      },
      null,
      2
    )
  );
}

function handlePolicy(init: boolean): void {
  const policyPath = getAppPolicyFilePath();
  let initialized = false;
  if (init && !fs.existsSync(policyPath)) {
    fs.mkdirSync(getConfigDir(), { recursive: true, mode: 0o700 });
    const starter = {
      allowApps: [] as string[],
      denyApps: [] as string[],
      allowDomains: [] as string[],
      denyDomains: [] as string[],
      readOnlyDomains: [] as string[],
    };
    fs.writeFileSync(policyPath, JSON.stringify(starter, null, 2) + "\n", {
      mode: 0o600,
      encoding: "utf8",
    });
    initialized = true;
  }

  let current: unknown = null;
  if (fs.existsSync(policyPath)) {
    try {
      current = JSON.parse(fs.readFileSync(policyPath, "utf8"));
    } catch {
      current = { error: "Invalid JSON in policy file" };
    }
  }

  console.log(
    JSON.stringify(
      {
        initialized,
        summary: getPolicySummary(),
        policy: current,
      },
      null,
      2
    )
  );
}

function handleTraces(): void {
  const dir = getTracesCacheDir();
  if (!fs.existsSync(dir)) {
    console.log(JSON.stringify({ dir, traces: [] }, null, 2));
    return;
  }

  const traces = fs
    .readdirSync(dir)
    .filter((n) => n.endsWith(".html"))
    .map((name) => {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      return {
        name,
        filepath: full,
        bytes: st.size,
        mtime: st.mtime.toISOString(),
        mtimeMs: st.mtimeMs,
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .map(({ name, filepath, bytes, mtime }) => ({ name, filepath, bytes, mtime }));

  console.log(JSON.stringify({ dir, traces }, null, 2));
}

export async function runCli(argv = process.argv.slice(2)): Promise<number> {
  const cmd = argv[0] ?? "help";
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(CLI_HELP.trimEnd());
    return 0;
  }
  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    console.log(CLI_VERSION);
    return 0;
  }
  if (cmd === "doctor") {
    await runDoctor(argv.includes("--show-token"));
    return 0;
  }
  if (cmd === "status") {
    await handleStatus(argv.includes("--show-token"));
    return 0;
  }
  if (cmd === "policy") {
    handlePolicy(argv.includes("--init"));
    return 0;
  }
  if (cmd === "traces") {
    handleTraces();
    return 0;
  }

  console.error(`Unknown subcommand '${cmd}'.\n\n${CLI_HELP.trimEnd()}`);
  return 1;
}

function isDirectCliInvocation(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  runCli().then(
    (code) => process.exit(code),
    (err) => {
      console.error("agy-cua failed:", err);
      process.exit(1);
    }
  );
}
