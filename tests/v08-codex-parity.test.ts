import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { runCli } from "../src/cli/agy-cua.js";
import { ChromeBrowserClient, DirectCdpClient, loadOrCreatePairingConfig, ChromeRelayServer } from "../src/chrome/index.js";
import { AXDiffStore, getDocTopic, listDocTopics, PersistentRepl, TraceRecorder } from "../src/core/index.js";

test("docs-catalog and PersistentRepl support topic help(), docs.get(), display(), and external emitText()", async () => {
  const topics = listDocTopics();
  assert.ok(topics.includes("confirmations"));
  assert.ok(topics.includes("tab-cleanup"));
  assert.ok(topics.includes("accessibility"));
  assert.match(getDocTopic("confirmations"), /Handoff Required/);
  assert.match(getDocTopic("nonexistent"), /Available topics:/);

  const repl = new PersistentRepl({
    desktop: {},
    chrome: {
      axWriteSim: () => repl.emitText("[Chrome Tab 1] diff"),
    },
    help: (t?: string) => getDocTopic(t),
  });

  const res = await repl.execute(`
    const conf = help("confirmations");
    const acc = docs.get("accessibility");
    chrome.axWriteSim();
    display({ base64: "anBlZw==", mimeType: "image/jpeg" });
    ({ hasConf: conf.includes("Always Confirm"), hasAcc: acc.includes("tab.ax.write") })
  `);
  assert.match(res.text, /\[Chrome Tab 1\] diff/);
  assert.match(res.text, /"hasConf": true/);
  assert.match(res.text, /"hasAcc": true/);
  assert.equal(res.images.length, 1);
  assert.deepEqual(repl.getBindingsSummary().sort(), ["acc", "conf"]);
});

test("ChromeBrowserClient implements Codex nameSession and turn-scoped tab cleanup", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-v08-tabs-"));
  const prevConfigDir = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;

  const pairing = loadOrCreatePairingConfig(0);
  const relay = new ChromeRelayServer(pairing);
  await relay.start();
  const port = relay.getStatus().port;

  let nextId = 200;
  let lastSessionName = "";
  const closedTabs: number[] = [];
  const releasedTabs: number[] = [];
  const badgeNotices: Array<{ text: string; color: string }> = [];
  let endTurnCalls = 0;

  const extWs = new WebSocket(`ws://127.0.0.1:${port}/ext?token=${pairing.token}`);
  await new Promise<void>((resolve, reject) => {
    extWs.once("open", () => resolve());
    extWs.once("error", reject);
  });

  extWs.send(JSON.stringify({ type: "hello", info: { name: "Mock", version: "0.8.0", extensionId: "ext" } }));
  extWs.on("message", (raw) => {
    const msg = JSON.parse(raw.toString("utf8")) as {
      type: string;
      id?: string;
      method?: string;
      params?: Record<string, unknown>;
    };
    if (msg.type !== "req" || !msg.id) return;
    const reply = (result: unknown) =>
      extWs.send(JSON.stringify({ type: "res", id: msg.id, ok: true, result }));

    if (msg.method === "nameSession") {
      lastSessionName = String(msg.params?.name ?? "");
      reply({ sessionName: lastSessionName });
      return;
    }
    if (msg.method === "openTabs") {
      reply([
        { tabId: 104, windowId: 1, title: "User Tab", url: "https://example.com/user", active: true, claimed: false },
      ]);
      return;
    }
    if (msg.method === "claimTab") {
      reply({ tabId: msg.params?.tabId, windowId: 1, title: "User Tab", url: "https://example.com/user" });
      return;
    }
    if (msg.method === "newTab") {
      const tid = ++nextId;
      reply({ tabId: tid, windowId: 1, title: "Agent", url: msg.params?.url ?? "https://example.com" });
      return;
    }
    if (msg.method === "closeTab") {
      closedTabs.push(Number(msg.params?.tabId));
      reply({ closed: true });
      return;
    }
    if (msg.method === "releaseTab") {
      releasedTabs.push(Number(msg.params?.tabId));
      reply({ released: true });
      return;
    }
    if (msg.method === "setBadgeNotice") {
      badgeNotices.push({
        text: String(msg.params?.text ?? ""),
        color: String(msg.params?.color ?? ""),
      });
      reply({ ok: true });
      return;
    }
    if (msg.method === "endTurn") {
      endTurnCalls += 1;
      reply({ ok: true });
      return;
    }
    reply({});
  });

  await new Promise((r) => setTimeout(r, 40));

  const client = new ChromeBrowserClient(relay, new DirectCdpClient("http://127.0.0.1:1"), new AXDiffStore());
  const api = client.createReplApi();

  try {
    const named = await api.nameSession("Research Q4");
    assert.equal(named.sessionName, "Research Q4");
    assert.equal(lastSessionName, "Research Q4");

    const userTabList = await api.user.openTabs();
    await api.user.claimTab(userTabList[0]); // tabId 104 (user, unmarked)

    await api.tabs.new("https://example.com/temp"); // tabId 201 (agent, unmarked)
    const deliverableTab = await api.tabs.new("https://example.com/report"); // tabId 202 (agent, deliverable)
    deliverableTab.markDeliverable();

    const handoffTab = await api.tabs.new("https://example.com/login"); // tabId 203 (agent, handoff)
    await handoffTab.requestUserTakeover("Please finish login");
    assert.equal(badgeNotices[0]?.text, "USER");

    // Turn 1 ends cleanly: closes temp 201, releases 104 & deliverable 202, preserves handoff 203.
    await client.endTurn(false);
    assert.deepEqual(closedTabs, [201]);
    assert.deepEqual(releasedTabs.sort(), [104, 202]);
    assert.equal(endTurnCalls, 1);

    const remaining = api.tabs.list();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, 203);

    // Turn 2 ends without re-marking handoff 203: turn-scoped mark expired, so 203 closes automatically.
    await client.endTurn(false);
    assert.deepEqual(closedTabs, [201, 203]);
    assert.equal(api.tabs.list().length, 0);
  } finally {
    extWs.close();
    await relay.stop();
    if (prevConfigDir === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevConfigDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Unified agy-cua CLI handles version, policy --init, traces, and help subcommands", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-cli-test-"));
  const prevConfig = process.env.AGY_CUA_CONFIG_DIR;
  const prevCache = process.env.AGY_CUA_CACHE_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;
  process.env.AGY_CUA_CACHE_DIR = tmpDir;

  const logs: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));

  try {
    assert.equal(await runCli(["version"]), 0);
    assert.equal(logs.pop()?.trim(), "0.8.0");

    assert.equal(await runCli(["policy", "--init"]), 0);
    const policyOut = JSON.parse(logs.pop() ?? "{}") as {
      initialized: boolean;
      summary: { policyPath: string; policyFileExists: boolean };
    };
    assert.equal(policyOut.initialized, true);
    assert.equal(policyOut.summary.policyFileExists, true);
    assert.equal(fs.statSync(policyOut.summary.policyPath).mode & 0o777, 0o600);

    const tr = new TraceRecorder();
    tr.recordStep({ surface: "system", action: "cli_test", ok: true, elapsedMs: 3 });
    tr.exportHtml();

    assert.equal(await runCli(["traces"]), 0);
    const tracesOut = JSON.parse(logs.pop() ?? "{}") as { traces: Array<{ name: string; bytes: number }> };
    assert.equal(tracesOut.traces.length, 1);
    assert.match(tracesOut.traces[0].name, /\.html$/);

    assert.equal(await runCli(["help"]), 0);
    assert.match(logs.pop() ?? "", /agy-cua status/);
  } finally {
    console.log = origLog;
    if (prevConfig === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevConfig;
    if (prevCache === undefined) delete process.env.AGY_CUA_CACHE_DIR;
    else process.env.AGY_CUA_CACHE_DIR = prevCache;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
