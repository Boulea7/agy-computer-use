import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { AXDiffStore } from "../src/core/ax-diff.js";
import { IpcControlServer } from "../src/core/ipc-control.js";
import { ChromeBrowserClient } from "../src/chrome/browser-client.js";
import { DirectCdpClient } from "../src/chrome/cdp-client.js";
import { loadOrCreatePairingConfig } from "../src/chrome/pairing.js";
import { ChromeRelayServer } from "../src/chrome/relay-server.js";

function connectMockExtension(port: number, token: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ext?token=${encodeURIComponent(token)}`);
    ws.once("open", () => {
      ws.send(JSON.stringify({ type: "hello", info: { name: "MockExt", version: "0.4.0" } }));
      resolve(ws);
    });
    ws.once("error", reject);
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8")) as {
        type?: string;
        id?: string;
        method?: string;
        params?: Record<string, unknown>;
      };
      if (msg.type !== "req" || !msg.id) return;
      const reply = (result: unknown) => {
        ws.send(JSON.stringify({ type: "res", id: msg.id, ok: true, result }));
      };
      if (msg.method === "openTabs") {
        reply([{ tabId: 7, windowId: 1, title: "Multi-Surface Tab", url: "https://example.org", active: true }]);
      } else if (msg.method === "claimTab") {
        reply({ tabId: 7, windowId: 1, title: "Multi-Surface Tab", url: "https://example.org" });
      } else if (msg.method === "cdp") {
        const m = String(msg.params?.method);
        if (m === "Runtime.evaluate") {
          reply({ result: { value: { title: "Multi-Surface Tab", url: "https://example.org" } } });
        } else if (m === "Accessibility.getFullAXTree") {
          reply({
            nodes: [
              { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Multi-Surface Tab" }, childIds: ["2"] },
              { nodeId: "2", parentId: "1", role: { value: "button" }, name: { value: "Shared Action" }, backendDOMNodeId: 77, childIds: [] },
            ],
          });
        } else {
          reply({});
        }
      } else {
        reply({ ok: true });
      }
    });
  });
}

test("3 concurrent ChromeRelayServer instances (App + CLI + IDE) multiplex and automatically fail over when Primary exits", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-multi-relay-"));
  const prevCfg = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;

  const pairing1 = loadOrCreatePairingConfig(0);
  const s1 = new ChromeRelayServer(pairing1);
  await s1.start();
  const sharedPort = s1.getStatus().port;
  assert.equal(s1.getStatus().role, "primary");

  const pairingPeer = { ...pairing1, port: sharedPort };
  const s2 = new ChromeRelayServer(pairingPeer);
  const s3 = new ChromeRelayServer(pairingPeer);
  await Promise.all([s2.start(), s3.start()]);

  assert.equal(s2.getStatus().role, "peer");
  assert.equal(s2.getStatus().state, "proxied");
  assert.equal(s3.getStatus().role, "peer");
  assert.equal(s1.getStatus().peerCount, 2);

  let extWs = await connectMockExtension(sharedPort, pairing1.token);
  await new Promise((r) => setTimeout(r, 80));

  try {
    const clients = [s1, s2, s3].map((relay) =>
      new ChromeBrowserClient(relay, new DirectCdpClient("http://127.0.0.1:1"), new AXDiffStore()).createReplApi()
    );

    // All 3 concurrent surfaces read openTabs(), claimTab(), and snapshot AX cleanly.
    const statuses = await Promise.all(clients.map((c) => c.status()));
    for (const st of statuses) {
      assert.equal(st.backend, "extension");
    }

    const tabs = await Promise.all(clients.map(async (c) => {
      const open = await c.user.openTabs();
      return await c.user.claimTab(open[0]);
    }));

    const snaps = await Promise.all(tabs.map((t) => t.ax.snapshot()));
    for (const snap of snaps) {
      assert.match(snap.text, /Shared Action/);
    }

    // Simulate closing Antigravity App (Primary s1); surviving peers must elect 1 Primary + 1 Peer.
    extWs.close();
    await s1.stop();

    let failoverSettled = false;
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      const r2 = s2.getStatus().role;
      const r3 = s3.getStatus().role;
      if ((r2 === "primary" && r3 === "peer") || (r3 === "primary" && r2 === "peer")) {
        failoverSettled = true;
        break;
      }
    }
    assert.ok(failoverSettled, `Expected 1 Primary + 1 Peer after failover, got s2=${s2.getStatus().role}, s3=${s3.getStatus().role}`);

    extWs = await connectMockExtension(sharedPort, pairing1.token);
    for (let i = 0; i < 30 && (!s2.isConnected() || !s3.isConnected()); i += 1) {
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.equal(s2.isConnected(), true);
    assert.equal(s3.isConnected(), true);
    const afterTabs = await clients[1].user.openTabs();
    assert.equal(afterTabs.length, 1);
  } finally {
    extWs.close();
    await Promise.all([s1.stop(), s2.stop(), s3.stop()]);
    if (prevCfg === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevCfg;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Per-PID IpcControlServer isolates concurrent App + CLI + IDE sockets and on-stop.sh notifies all live instances", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-multi-ipc-"));
  const prevCfg = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;

  let hits1 = 0;
  let hits2 = 0;
  const ipc1 = new IpcControlServer(async ({ action }) => {
    if (action === "end_turn") hits1 += 1;
    return { ok: true };
  }, "sim-app");
  const ipc2 = new IpcControlServer(async ({ action }) => {
    if (action === "end_turn") hits2 += 1;
    return { ok: true };
  }, "sim-cli");

  await ipc1.start();
  await ipc2.start();

  try {
    assert.ok(fs.existsSync(ipc1.getSocketPath()));
    assert.ok(fs.existsSync(ipc2.getSocketPath()));

    const root = path.resolve(import.meta.dirname, "..", "..");
    const hookScript = path.join(root, "antigravity-plugin", "hooks", "on-stop.sh");

    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn("bash", [hookScript], {
        env: { ...process.env, AGY_CUA_CONFIG_DIR: tmpDir },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (d) => { out += d.toString("utf8"); });
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`Hook exited ${code}`))));
      child.stdin.write('{"hookEventName":"Stop"}\n');
      child.stdin.end();
    });

    assert.equal(stdout.trim(), "{}");
    assert.equal(hits1, 1);
    assert.equal(hits2, 1);
  } finally {
    await Promise.all([ipc1.stop(), ipc2.stop()]);
    if (prevCfg === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevCfg;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
