#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const srcPluginDir = path.join(repoRoot, "antigravity-plugin");

const distEntry = path.join(repoRoot, "dist", "index.js");
const appBin = path.join(repoRoot, "dist", "app", "AGY Computer Use.app", "Contents", "MacOS", "agy-macos-bridge");
const rawBin = path.join(repoRoot, "dist", "bin", "agy-macos-bridge");
const bridgeBin = fs.existsSync(appBin) ? appBin : rawBin;

if (!fs.existsSync(distEntry)) {
  console.error(`Missing built MCP entrypoint at ${distEntry}. Run 'npm run build' first.`);
  process.exit(1);
}

function parseArgs(argv) {
  let scope = "global";
  let workspaceDir = null;
  let sdkMcpDir = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--scope" && argv[i + 1]) {
      scope = argv[++i];
    } else if (arg === "--workspace" && argv[i + 1]) {
      workspaceDir = path.resolve(argv[++i]);
      scope = "workspace";
    } else if (arg === "--sdk-mcp" && argv[i + 1]) {
      sdkMcpDir = path.resolve(argv[++i]);
    }
  }
  return { scope, workspaceDir, sdkMcpDir };
}

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyTree(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
      const st = fs.statSync(srcPath);
      fs.chmodSync(dstPath, st.mode);
    }
  }
}

function buildResolvedServerEntry(usePluginRoot) {
  return {
    command: "/bin/sh",
    args: [
      usePluginRoot
        ? "${PLUGIN_ROOT}/scripts/launch-mcp.sh"
        : path.join(repoRoot, "antigravity-plugin", "scripts", "launch-mcp.sh"),
    ],
    env: {
      AGY_CUA_NODE_BIN: process.execPath,
      AGY_CUA_ENTRY: distEntry,
      AGY_CUA_BRIDGE_PATH: bridgeBin,
    },
    timeoutSeconds: 180,
    tools: {
      cua_exec: { eager: true },
      cua_status: { eager: true },
    },
  };
}

function installPluginTo(destPluginDir) {
  copyTree(srcPluginDir, destPluginDir);

  for (const rel of ["hooks/on-stop.sh", "scripts/launch-mcp.sh"]) {
    const p = path.join(destPluginDir, rel);
    if (fs.existsSync(p)) {
      fs.chmodSync(p, 0o755);
    }
  }

  const resolvedMcp = {
    mcpServers: {
      agy_cua: buildResolvedServerEntry(true),
    },
  };

  fs.writeFileSync(
    path.join(destPluginDir, "mcp_config.json"),
    JSON.stringify(resolvedMcp, null, 2) + "\n",
    "utf8"
  );
}

const { scope, workspaceDir, sdkMcpDir } = parseArgs(process.argv.slice(2));

if (scope === "workspace") {
  if (!workspaceDir) {
    console.error("Usage: node scripts/install-antigravity-plugin.mjs --workspace <project-dir>");
    process.exit(1);
  }
  const dest = path.join(workspaceDir, ".agents", "plugins", "agy-computer-use");
  installPluginTo(dest);
  console.log(`Installed AntiGravity workspace plugin to: ${dest}`);
} else {
  const dest = path.join(os.homedir(), ".gemini", "config", "plugins", "agy-computer-use");
  installPluginTo(dest);
  console.log(`Installed AntiGravity global plugin to: ${dest}`);
}

if (sdkMcpDir) {
  const agentsDir = path.join(sdkMcpDir, ".agents");
  fs.mkdirSync(agentsDir, { recursive: true });
  const mcpPath = path.join(agentsDir, "mcp_config.json");
  let existing = { mcpServers: {} };
  if (fs.existsSync(mcpPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(mcpPath, "utf8"));
      if (parsed && typeof parsed === "object") {
        existing = { ...parsed, mcpServers: { ...(parsed.mcpServers || {}) } };
      }
    } catch {
      // Overwrite invalid empty config cleanly.
    }
  }
  existing.mcpServers.agy_cua = buildResolvedServerEntry(false);
  fs.writeFileSync(mcpPath, JSON.stringify(existing, null, 2) + "\n", "utf8");
  console.log(`Registered agy_cua MCP server for Antigravity SDK/IDE in: ${mcpPath}`);
}

console.log(`MCP entrypoint: ${process.execPath} ${distEntry}`);
console.log("Note: ~/.gemini/config/config.json was NOT modified (AntiGravity discovers plugins automatically).");
