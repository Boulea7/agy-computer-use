import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AXDiffStore } from "../src/core/ax-diff.js";
import { ChromeBrowserClient } from "../src/chrome/browser-client.js";
import { DirectCdpClient } from "../src/chrome/cdp-client.js";
import { loadOrCreatePairingConfig } from "../src/chrome/pairing.js";
import { ChromeRelayServer } from "../src/chrome/relay-server.js";

const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const TEST_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AGY Chrome E2E Fixture</title>
  <style>
    body { font-family: sans-serif; padding: 24px; }
    button, input { margin: 6px 0; padding: 6px 10px; }
  </style>
</head>
<body>
  <main>
    <h1>AGY v0.2 Real Chrome Test</h1>
    <p>Interactive fixture verifying locators, AX diff, Shadow DOM, SoM, zoom, and dialogs.</p>

    <div>
      <label for="task-input">Task Name</label>
      <input id="task-input" type="text" placeholder="Enter task..." />
      <button id="add-btn" type="button">Add Task</button>
    </div>

    <div id="shadow-host"></div>
    <p id="shadow-status">Shadow Pending</p>

    <div>
      <button id="confirm-btn" type="button">Open Confirm</button>
      <span id="confirm-status">Awaiting Confirm</span>
    </div>

    <ul id="task-list">
      <li>Baseline Item 1</li>
      <li>Baseline Item 2</li>
      <li>Baseline Item 3</li>
      <li>Baseline Item 4</li>
      <li>Baseline Item 5</li>
      <li>Baseline Item 6</li>
      <li>Baseline Item 7</li>
      <li>Baseline Item 8</li>
      <li>Baseline Item 9</li>
      <li>Baseline Item 10</li>
    </ul>
  </main>

  <script>
    document.getElementById("add-btn").addEventListener("click", () => {
      const input = document.getElementById("task-input");
      const li = document.createElement("li");
      li.textContent = input.value || "Unnamed";
      document.getElementById("task-list").appendChild(li);
    });

    const host = document.getElementById("shadow-host");
    const root = host.attachShadow({ mode: "open" });
    const sbtn = document.createElement("button");
    sbtn.textContent = "Shadow Click";
    sbtn.addEventListener("click", (ev) => {
      document.getElementById("shadow-status").textContent = ev.isTrusted ? "Shadow Trusted" : "Shadow Untrusted";
    });
    root.appendChild(sbtn);

    document.getElementById("confirm-btn").addEventListener("click", () => {
      setTimeout(() => {
        const ok = window.confirm("Proceed with deploy?");
        document.getElementById("confirm-status").textContent = ok ? "Confirmed" : "Cancelled";
      }, 30);
    });
  </script>
</body>
</html>`;

async function startHeadlessChrome(userDataDir: string): Promise<{ proc: ChildProcess; cdpUrl: string }> {
  const proc = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--window-size=1280,900",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const port = await new Promise<number>((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chrome DevTools port. stderr=${stderr}`));
    }, 15_000);

    const onData = (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        proc.stderr?.off("data", onData);
        resolve(Number(m[1]));
      }
    };

    proc.stderr?.on("data", onData);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Headless Chrome exited prematurely (${code}). stderr=${stderr}`));
    });
  });

  return { proc, cdpUrl: `http://127.0.0.1:${port}` };
}

test("Real Google Chrome headless E2E: claimTab, locators, Shadow DOM, AX diff, content, SoM, zoom, and confirm dialog", async () => {
  assert.ok(fs.existsSync(CHROME_BIN), `Google Chrome binary missing at ${CHROME_BIN}`);

  const tmpConfig = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-real-cfg-"));
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-real-chrome-"));
  const prevConfigDir = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpConfig;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(TEST_HTML);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const serverPort = (server.address() as { port: number }).port;
  const pageUrl = `http://127.0.0.1:${serverPort}/`;

  let chromeProc: ChildProcess | null = null;
  const createdShots: string[] = [];

  try {
    const launched = await startHeadlessChrome(tmpProfile);
    chromeProc = launched.proc;

    const pairing = loadOrCreatePairingConfig(0);
    const relay = new ChromeRelayServer(pairing);
    const cdp = new DirectCdpClient(launched.cdpUrl);
    const axDiff = new AXDiffStore();
    const browser = new ChromeBrowserClient(relay, cdp, axDiff);
    const api = browser.createReplApi();

    const status = await api.status();
    assert.equal(status.backend, "cdp");

    // 1. Open page and verify fail-closed openTabs + claimTab.
    const createdTab = await api.tabs.new(pageUrl);
    await createdTab.waitFor({ text: "AGY v0.2 Real Chrome Test", timeoutMs: 10_000 });

    const open = await api.user.openTabs();
    const liveEntry = open.find((t) => t.url === pageUrl);
    assert.ok(liveEntry, "Expected newly opened fixture tab in openTabs()");

    const tab = await api.user.claimTab(liveEntry);

    // 2. Initial AX snapshot, fill via getByLabel, click via getByRole, verify waitFor + incremental AX diff.
    const snap1 = await tab.ax.snapshot();
    assert.equal(snap1.isDiff, false);
    assert.match(snap1.text, /AGY v0\.2 Real Chrome Test/);

    await tab.getByLabel("Task Name").fill("Ship v0.2");
    await tab.getByRole("button", { name: "Add Task" }).click();
    await tab.waitFor({ text: "Ship v0.2", timeoutMs: 5_000 });

    const snap2 = await tab.ax.snapshot();
    assert.equal(snap2.isDiff, true);
    assert.match(snap2.text, /\+ .*Ship v0\.2/);

    // 3. Shadow DOM piercing + real trusted click check.
    await tab.getByText("Shadow Click").click();
    await tab.waitFor({ text: "Shadow Trusted", timeoutMs: 5_000 });

    // 4. Readable Markdown extraction.
    const md = await tab.content({ maxChars: 8000 });
    assert.match(md, /# AGY v0\.2 Real Chrome Test/);
    assert.match(md, /- Ship v0\.2/);

    // 5. Web Set-of-Mark screenshot + cleanup check + 2x Zoom crop.
    const somShot = await tab.screenshot({ annotate: true });
    createdShots.push(somShot.filepath);
    assert.ok(fs.existsSync(somShot.filepath));
    const somBytes = fs.readFileSync(somShot.filepath);
    assert.equal(somBytes[0], 0xff);
    assert.equal(somBytes[1], 0xd8);
    assert.ok((somShot.annotations?.length ?? 0) >= 3);
    const overlayRemains = await tab.eval<boolean>("Boolean(document.getElementById('__agy_som_overlay__'))");
    assert.equal(overlayRemains, false);

    const zoomShot = await tab.zoom({ x: 0, y: 0, width: 320, height: 180 });
    createdShots.push(zoomShot.filepath);
    assert.ok(fs.existsSync(zoomShot.filepath));

    // 6. Real JS confirm() dialog detection & handling.
    await tab.getByRole("button", { name: "Open Confirm" }).click({ settleMs: 120 });
    let dialog = await tab.getDialog();
    for (let i = 0; i < 20 && !dialog; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
      dialog = await tab.getDialog();
    }
    assert.ok(dialog, "Expected Page.javascriptDialogOpening to record confirm dialog");
    assert.equal(dialog.type, "confirm");
    assert.match(dialog.message, /Proceed with deploy/);

    await tab.handleDialog({ accept: true });
    await tab.waitFor({ text: "Confirmed", timeoutMs: 5_000 });

    await browser.endTurn(true);
  } finally {
    for (const shot of createdShots) {
      try {
        fs.unlinkSync(shot);
      } catch {
        // Ignore cleanup error.
      }
    }
    if (chromeProc && chromeProc.exitCode === null) {
      chromeProc.kill("SIGKILL");
      await new Promise((resolve) => {
        chromeProc?.once("exit", () => resolve(undefined));
        setTimeout(() => resolve(undefined), 2_000);
      });
    }
    server.close();
    if (prevConfigDir === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevConfigDir;
    fs.rmSync(tmpConfig, { recursive: true, force: true });
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }
});
