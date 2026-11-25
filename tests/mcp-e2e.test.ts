import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function getFirstText(res: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = (res as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  assert.ok(content.length > 0, "Expected non-empty MCP content array");
  assert.equal(content[0].type, "text");
  return content[0].text ?? "";
}

test("MCP stdio server end-to-end executes cua_status, cua_exec against live macOS Swift bridge, cua_reset, and cua_end_turn", async () => {
  const root = path.resolve(import.meta.dirname, "..", "..");
  const entry = path.join(root, "dist", "index.js");
  const appBridge = path.join(root, "dist", "app", "AGY Computer Use.app", "Contents", "MacOS", "agy-macos-bridge");
  const rawBridge = path.join(root, "dist", "bin", "agy-macos-bridge");
  const bridge = fs.existsSync(appBridge) ? appBridge : rawBridge;
  assert.ok(fs.existsSync(entry), "dist/index.js must be built before running E2E test");
  assert.ok(fs.existsSync(bridge), "Swift bridge binary must be built before running E2E test");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-mcp-e2e-"));

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: {
      ...process.env,
      AGY_CUA_CONFIG_DIR: tmpDir,
      AGY_CUA_RELAY_PORT: "0",
      AGY_CUA_BRIDGE_PATH: bridge,
      AGY_CUA_DISABLE_HUD: "1",
    },
  });

  const client = new Client({ name: "agy-cua-test-client", version: "0.2.0" });
  await client.connect(transport);

  try {
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["cua_end_turn", "cua_exec", "cua_reset", "cua_status"]);

    const statusRes = await client.callTool({ name: "cua_status", arguments: {} });
    const statusText = getFirstText(statusRes);
    const statusJson = JSON.parse(statusText) as {
      desktop: { axTrusted: boolean; osVersion: string };
      chrome: { backend: string };
    };
    assert.equal(typeof statusJson.desktop.axTrusted, "boolean");
    assert.ok(statusJson.desktop.osVersion.length > 0);

    // Live Swift bridge execution + abort flag + REPL persistence across turns.
    const exec1 = await client.callTool({
      name: "cua_exec",
      arguments: {
        code: `
          await desktop.clearAbort();
          const st = await desktop.status();
          const abortCheck = await desktop.isAborted();
          const apps = await desktop.listApps();
          const wins = await desktop.listWindows();
          let menuApp = null;
          if (wins.length > 0) {
            try {
              const m = await desktop.listMenus({ windowId: wins[0].id, maxDepth: 1 });
              menuApp = m.appName;
            } catch {
              menuApp = "unavailable";
            }
          }
          ({
            axTrusted: st.axTrusted,
            aborted: abortCheck.aborted,
            appCount: apps.length,
            winCount: wins.length,
            menuApp,
            titledWindows: wins.filter((w) => w.title && w.title.length > 0).length
          })
        `,
      },
    });
    const text1 = getFirstText(exec1);
    assert.match(text1, /"appCount":/);
    assert.match(text1, /"aborted": false/);

    const exec2 = await client.callTool({
      name: "cua_exec",
      arguments: {
        code: `apps.length >= 0 && Array.isArray(wins)`,
      },
    });
    const text2 = getFirstText(exec2);
    assert.match(text2, /=> true/);

    await client.callTool({ name: "cua_reset", arguments: { keepChromeClaims: true } });

    const execAfterReset = await client.callTool({
      name: "cua_exec",
      arguments: { code: `typeof apps` },
    });
    const textAfterReset = getFirstText(execAfterReset);
    assert.match(textAfterReset, /=> undefined/);

    const endTurnRes = await client.callTool({ name: "cua_end_turn", arguments: { releaseTabs: false } });
    const endText = getFirstText(endTurnRes);
    const endJson = JSON.parse(endText) as { ok: boolean; releasedTabs: boolean };
    assert.equal(endJson.ok, true);
    assert.equal(endJson.releasedTabs, false);
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
