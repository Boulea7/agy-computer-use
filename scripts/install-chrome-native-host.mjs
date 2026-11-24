#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOST_NAME = "com.boulea7.agy_chrome_bridge";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const hostEntry = path.join(repoRoot, "dist", "chrome", "native-host.js");

function parseExtensionIds(argv) {
  const ids = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--extension-id" && argv[i + 1]) {
      for (const part of argv[i + 1].split(",")) {
        const trimmed = part.trim();
        if (trimmed) ids.push(trimmed);
      }
      i += 1;
    }
  }
  return [...new Set(ids)];
}

const extensionIds = parseExtensionIds(process.argv.slice(2));
if (extensionIds.length === 0) {
  console.error("Usage: npm run pair:chrome -- --extension-id <chrome-extension-id>");
  console.error("Find the ID in chrome://extensions or inside the AGY Chrome Bridge popup.");
  process.exit(1);
}

for (const id of extensionIds) {
  if (!/^[a-p]{32}$/.test(id)) {
    console.error(`Invalid Chrome extension ID format '${id}' (expected 32 lowercase letters a-p).`);
    process.exit(1);
  }
}

if (!fs.existsSync(hostEntry)) {
  console.error(`Missing built native host at ${hostEntry}. Run 'npm run build:ts' first.`);
  process.exit(1);
}

const configDir = process.env.AGY_CUA_CONFIG_DIR || path.join(os.homedir(), ".config", "agy-computer-use");
fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });

const launcherPath = path.join(configDir, "native-host-launcher.sh");
const launcherScript = `#!/usr/bin/env bash
set -euo pipefail
exec ${JSON.stringify(process.execPath)} ${JSON.stringify(hostEntry)}
`;
fs.writeFileSync(launcherPath, launcherScript, { mode: 0o755 });
fs.chmodSync(launcherPath, 0o755);

const chromeNativeHostsDir = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "Google",
  "Chrome",
  "NativeMessagingHosts"
);
fs.mkdirSync(chromeNativeHostsDir, { recursive: true });

const manifestPath = path.join(chromeNativeHostsDir, `${HOST_NAME}.json`);
const manifest = {
  name: HOST_NAME,
  description: "AGY Chrome Bridge native messaging host for zero-copy pairing",
  path: launcherPath,
  type: "stdio",
  allowed_origins: extensionIds.map((id) => `chrome-extension://${id}/`),
};

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(`Installed Chrome Native Messaging Host manifest: ${manifestPath}`);
console.log(`Allowed origins: ${manifest.allowed_origins.join(", ")}`);
