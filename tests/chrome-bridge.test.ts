import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { AXDiffStore } from "../src/core/ax-diff.js";
import { ChromeBrowserClient } from "../src/chrome/browser-client.js";
import { DirectCdpClient } from "../src/chrome/cdp-client.js";
import { loadOrCreatePairingConfig } from "../src/chrome/pairing.js";
import { ChromeRelayServer } from "../src/chrome/relay-server.js";

test("ChromeRelayServer + ChromeBrowserClient enforces token auth, fail-closed claimTab, and CDP AX/Click/Zoom", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-chrome-test-"));
  const prevConfigDir = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpDir;

  const pairing = loadOrCreatePairingConfig(0);
  const relay = new ChromeRelayServer(pairing);
  await relay.start();

  const port = relay.getStatus().port;
  assert.ok(port > 0);

  // 1. Unauthorized WebSocket connection must fail.
  await assert.rejects(
    () =>
      new Promise<void>((resolve, reject) => {
        const badWs = new WebSocket(`ws://127.0.0.1:${port}/ext?token=wrong-token`);
        badWs.once("open", () => {
          badWs.close();
          resolve();
        });
        badWs.once("error", reject);
      })
  );

  // 2. Connect mock MV3 extension.
  const dispatchedCdp: Array<{ method: string; params: Record<string, unknown> }> = [];
  let endTurnCount = 0;

  const extWs = new WebSocket(`ws://127.0.0.1:${port}/ext?token=${pairing.token}`);
  await new Promise<void>((resolve, reject) => {
    extWs.once("open", () => resolve());
    extWs.once("error", reject);
  });

  extWs.send(
    JSON.stringify({
      type: "hello",
      info: { name: "Mock Extension", version: "0.1.0", extensionId: "mock-id" },
    })
  );

  extWs.on("message", (raw) => {
    const msg = JSON.parse(raw.toString("utf8")) as {
      type: string;
      id?: string;
      method?: string;
      params?: Record<string, unknown>;
    };
    if (msg.type !== "req" || !msg.id) return;

    const reply = (ok: boolean, resultOrErr: unknown) => {
      extWs.send(
        JSON.stringify(
          ok
            ? { type: "res", id: msg.id, ok: true, result: resultOrErr }
            : { type: "res", id: msg.id, ok: false, error: resultOrErr }
        )
      );
    };

    if (msg.method === "openTabs") {
      reply(true, [
        {
          tabId: 42,
          windowId: 7,
          title: "Dashboard",
          url: "https://app.example.com/home",
          active: true,
          claimed: false,
        },
        {
          tabId: 99,
          windowId: 7,
          title: "Settings",
          url: "chrome://settings",
          active: false,
          claimed: false,
        },
      ]);
      return;
    }

    if (msg.method === "claimTab") {
      reply(true, {
        tabId: 42,
        windowId: 7,
        title: "Dashboard",
        url: "https://app.example.com/home",
      });
      return;
    }

    if (msg.method === "cdp") {
      const cdpMethod = String(msg.params?.method);
      const cdpParams = (msg.params?.params as Record<string, unknown>) ?? {};
      dispatchedCdp.push({ method: cdpMethod, params: cdpParams });

      if (cdpMethod === "Runtime.evaluate") {
        reply(true, { result: { value: { title: "Dashboard", url: "https://app.example.com/home" } } });
      } else if (cdpMethod === "Accessibility.getFullAXTree") {
        reply(true, {
          nodes: [
            { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Dashboard" }, childIds: ["2"] },
            {
              nodeId: "2",
              parentId: "1",
              role: { value: "button" },
              name: { value: "Deploy" },
              backendDOMNodeId: 505,
              childIds: [],
            },
          ],
        });
      } else if (cdpMethod === "DOM.getBoxModel") {
        reply(true, { model: { content: [100, 200, 180, 200, 180, 240, 100, 240] } });
      } else if (cdpMethod === "Page.captureScreenshot") {
        reply(true, { data: Buffer.from("fake-jpeg").toString("base64") });
      } else {
        reply(true, {});
      }
      return;
    }

    if (msg.method === "endTurn") {
      endTurnCount += 1;
      reply(true, { ok: true });
      return;
    }

    reply(true, {});
  });

  // Give relay a tick to process hello.
  await new Promise((r) => setTimeout(r, 40));

  const axDiff = new AXDiffStore();
  const capturedImages: string[] = [];
  const client = new ChromeBrowserClient(
    relay,
    new DirectCdpClient("http://127.0.0.1:1"),
    axDiff,
    (img) => capturedImages.push(img.base64)
  );
  const api = client.createReplApi();

  try {
    const status = await api.status();
    assert.equal(status.backend, "extension");

    const open = await api.user.openTabs();
    assert.equal(open.length, 2);

    // Fail-closed check: mismatched title must be rejected.
    await assert.rejects(
      () => api.user.claimTab({ tabId: 42, url: "https://app.example.com/home", title: "Stale Title" }),
      /Fail-closed claimTab rejected/
    );

    // Blocked scheme check: chrome://settings must be rejected.
    await assert.rejects(
      () => api.user.claimTab(open[1]),
      /blocked for safety/
    );

    // Valid claim succeeds.
    const tab = await api.user.claimTab(open[0]);
    const snap1 = await tab.ax.snapshot();
    assert.match(snap1.text, /e2 \[button\] "Deploy"/);

    const snap2 = await tab.ax.snapshot();
    assert.equal(snap2.isDiff, true);
    assert.match(snap2.text, /no AX changes/);

    const clickRes = await tab.ax.click("e2");
    assert.equal(clickRes.x, 140);
    assert.equal(clickRes.y, 220);

    const zoomRes = await tab.zoom({ x: 90, y: 190, width: 100, height: 60 });
    assert.equal(capturedImages.length, 1);
    assert.ok(fs.existsSync(zoomRes.filepath));
    assert.ok(dispatchedCdp.some((c) => c.method === "Input.dispatchMouseEvent"));
    assert.ok(dispatchedCdp.some((c) => c.method === "Page.captureScreenshot" && Boolean(c.params.clip)));

    await client.endTurn(false);
    assert.equal(endTurnCount, 1);
  } finally {
    extWs.close();
    await relay.stop();
    if (prevConfigDir === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevConfigDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
