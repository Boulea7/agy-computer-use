#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const srcPluginDir = path.join(repoRoot, "antigravity-plugin");
const destPluginDir = path.join(os.homedir(), ".gemini", "config", "plugins", "agy-computer-use");

const distEntry = path.join(repoRoot, "dist", "index.js");
const appBin = path.join(repoRoot, "dist", "app", "AGY Computer Use.app", "Contents", "MacOS", "agy-macos-bridge");
const rawBin = path.join(repoRoot, "dist", "bin", "agy-macos-bridge");
const bridgeBin = fs.existsSync(appBin) ? appBin : rawBin;

if (!fs.existsSync(distEntry)) {
  console.error(`Missing built MCP entrypoint at ${distEntry}. Run 'npm run build' first.`);
  process.exit(1);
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

copyTree(srcPluginDir, destPluginDir);

const hookScript = path.join(destPluginDir, "hooks", "on-stop.sh");
if (fs.existsSync(hookScript)) {
  fs.chmodSync(hookScript, 0o755);
}

const resolvedMcp = {
  mcpServers: {
    agy_cua: {
      command: process.execPath,
      args: [distEntry],
      env: {
        AGY_CUA_BRIDGE_PATH: bridgeBin,
      },
    },
  },
};

fs.writeFileSync(
  path.join(destPluginDir, "mcp_config.json"),
  JSON.stringify(resolvedMcp, null, 2) + "\n",
  "utf8"
);

console.log(`Installed AntiGravity plugin to: ${destPluginDir}`);
console.log(`MCP server entrypoint: ${process.execPath} ${distEntry}`);
console.log("Note: config.json was NOT modified (AntiGravity discovers plugins automatically).");
