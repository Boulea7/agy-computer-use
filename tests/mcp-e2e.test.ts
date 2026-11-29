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
      AGY_CUA_CACHE_DIR: tmpDir,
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
    assert.deepEqual(names, ["cua_deck_action", "cua_end_turn", "cua_exec", "cua_reset", "cua_status"]);

    const statusTool = listed.tools.find((t) => t.name === "cua_status") as
      | { _meta?: { ui?: { resourceUri?: string }; [key: string]: unknown } }
      | undefined;
    assert.equal(statusTool?._meta?.ui?.resourceUri, "ui://agy-cua/control-deck.html");

    const deckTool = listed.tools.find((t) => t.name === "cua_deck_action") as
      | { _meta?: { ui?: { visibility?: string[] } } }
      | undefined;
    assert.deepEqual(deckTool?._meta?.ui?.visibility, ["app"]);

    const uiResource = await client.readResource({ uri: "ui://agy-cua/control-deck.html" });
    assert.ok(uiResource.contents.length >= 1);
    const uiHtml = uiResource.contents[0] as { mimeType?: string; text?: string };
    assert.equal(uiHtml.mimeType, "text/html;profile=mcp-app");
    assert.match(uiHtml.text ?? "", /AGY CUA Control Deck/);

    const statusRes = await client.callTool({ name: "cua_status", arguments: {} });
    const statusText = getFirstText(statusRes);
    const statusJson = JSON.parse(statusText) as {
      version: string;
      desktop: { axTrusted: boolean; osVersion: string; guardTakeover?: boolean };
      displays: Array<{ id: number; width: number; height: number }>;
      chrome: { backend: string };
      safety: {
        policy: { defaultBlockedAppCount: number };
        loopGuard: { maxActionsPerExec: number };
        traceStats: { totalSteps: number };
      };
    };
    assert.equal(statusJson.version, "0.8.0");
    assert.equal(typeof statusJson.desktop.axTrusted, "boolean");
    assert.equal(typeof statusJson.desktop.guardTakeover, "boolean");
    assert.ok(statusJson.desktop.osVersion.length > 0);
    assert.ok(Array.isArray(statusJson.displays));
    assert.equal(statusJson.safety.loopGuard.maxActionsPerExec, 120);

    const structuredStatus = (statusRes as { structuredContent?: { version?: string } }).structuredContent;
    assert.equal(structuredStatus?.version, "0.8.0");

    // Live Swift bridge execution + abort flag + getState/getApp + docs/help + OCR + trace stats + REPL persistence across turns.
    const exec1 = await client.callTool({
      name: "cua_exec",
      arguments: {
        code: `
          await desktop.clearAbort();
          const st = await desktop.status();
          const fullState = await desktop.getState();
          const abortCheck = await desktop.isAborted();
          const displays = await desktop.listDisplays();
          const apps = await desktop.listApps();
          const wins = await desktop.listWindows();
          const matchedApp = apps.length > 0 ? await desktop.getApp(apps[0].name) : null;
          const docTopics = docs.list();
          const tabDoc = help("tab-cleanup");
          let menuApp = null;
          let ocrItems = -1;
          let ocrElapsedMs = -1;
          if (wins.length > 0) {
            try {
              const m = await desktop.listMenus({ windowId: wins[0].id, maxDepth: 1 });
              menuApp = m.appName;
            } catch {
              menuApp = "unavailable";
            }
            if (st.screenRecording) {
              try {
                const ocrRes = await desktop.ocr({ windowId: wins[0].id, level: "fast" });
                ocrItems = ocrRes.items.length;
                ocrElapsedMs = ocrRes.elapsedMs;
              } catch {
                ocrItems = -2;
              }
            }
          }
          const deskHist = desktop.history(10);
          const trStats = trace.stats();
          ({
            axTrusted: st.axTrusted,
            hasFullStateApps: Array.isArray(fullState.apps),
            matchedFirstApp: Boolean(matchedApp && matchedApp.app),
            hasTabCleanupDoc: tabDoc.includes("markDeliverable"),
            docTopicCount: docTopics.length,
            aborted: abortCheck.aborted,
            displayCount: displays.length,
            appCount: apps.length,
            winCount: wins.length,
            menuApp,
            ocrItems,
            ocrElapsedMs,
            deskHistoryLen: deskHist.length,
            traceSteps: trStats.totalSteps,
            titledWindows: wins.filter((w) => w.title && w.title.length > 0).length
          })
        `,
      },
    });
    const text1 = getFirstText(exec1);
    assert.match(text1, /"appCount":/);
    assert.match(text1, /"hasFullStateApps": true/);
    assert.match(text1, /"hasTabCleanupDoc": true/);
    assert.match(text1, /"aborted": false/);
    assert.match(text1, /"displayCount": \d+/);

    const deckToggleOn = await client.callTool({
      name: "cua_deck_action",
      arguments: { action: "toggle_takeover_guard" },
    });
    const toggleOnStructured = (deckToggleOn as {
      structuredContent?: { desktop?: { guardTakeover?: boolean } };
    }).structuredContent;
    assert.equal(toggleOnStructured?.desktop?.guardTakeover, true);

    const deckToggleOff = await client.callTool({
      name: "cua_deck_action",
      arguments: { action: "toggle_takeover_guard" },
    });
    const toggleOffStructured = (deckToggleOff as {
      structuredContent?: { desktop?: { guardTakeover?: boolean } };
    }).structuredContent;
    assert.equal(toggleOffStructured?.desktop?.guardTakeover, false);

    const deckExport = await client.callTool({
      name: "cua_deck_action",
      arguments: { action: "export_trace" },
    });
    const exportStructured = (deckExport as {
      structuredContent?: { exportedTrace?: { filepath: string; steps: number }; actionHistory?: Array<{ action: string }> };
    }).structuredContent;
    assert.ok(exportStructured?.exportedTrace?.filepath);
    assert.ok(fs.existsSync(exportStructured.exportedTrace.filepath));
    assert.match(fs.readFileSync(exportStructured.exportedTrace.filepath, "utf8"), /AGY CUA Trace Replay Report/);
    assert.ok(
      (exportStructured?.actionHistory?.length ?? 0) >= 2,
      "Expected actionHistory entries after cua_exec and cua_deck_action"
    );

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
