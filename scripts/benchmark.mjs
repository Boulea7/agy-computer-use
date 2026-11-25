#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { AXDiffStore } from "../dist/core/ax-diff.js";
import { PersistentRepl } from "../dist/core/repl.js";
import { ChromeBrowserClient } from "../dist/chrome/browser-client.js";
import { DirectCdpClient } from "../dist/chrome/cdp-client.js";
import { loadOrCreatePairingConfig } from "../dist/chrome/pairing.js";
import { ChromeRelayServer } from "../dist/chrome/relay-server.js";
import { MacOSBridgeClient } from "../dist/desktop/macos-client.js";

const CHROME_BIN = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function buildBenchmarkHtml() {
  const rows = Array.from({ length: 40 }, (_, i) => {
    const status = i % 3 === 0 ? "Healthy" : i % 3 === 1 ? "Degraded" : "Pending";
    return `<tr><td>svc-${i + 1}</td><td>us-west-${(i % 4) + 1}</td><td>${status}</td><td><button class="row-btn" data-id="${i + 1}">Inspect ${i + 1}</button></td></tr>`;
  }).join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AGY CUA Benchmark Dashboard</title>
  <style>
    body { font-family: -apple-system, sans-serif; margin: 20px; }
    nav { display: flex; gap: 12px; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; }
    td, th { border: 1px solid #ddd; padding: 6px 8px; text-align: left; }
  </style>
</head>
<body>
  <nav>
    <a href="#overview">Overview</a>
    <a href="#deployments">Deployments</a>
    <a href="#logs">Logs</a>
  </nav>
  <main>
    <h1>Service Control Plane</h1>
    <p>40-row interactive SaaS dashboard fixture for reproducible perception &amp; latency benchmarks.</p>
    <div>
      <label for="filter-input">Filter Services</label>
      <input id="filter-input" type="text" placeholder="Search service..." />
      <button id="refresh-btn" type="button">Refresh Status</button>
      <span id="refresh-badge">Idle</span>
    </div>
    <table>
      <thead><tr><th>Service</th><th>Region</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </main>
  <script>
    document.getElementById("refresh-btn").addEventListener("click", () => {
      document.getElementById("refresh-badge").textContent = "Updated @ " + Date.now();
    });
  </script>
</body>
</html>`;
}

async function startHeadlessChrome(userDataDir) {
  const proc = spawn(
    CHROME_BIN,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--window-size=1440,900",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const port = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Timed out starting headless Chrome: ${stderr}`)), 15_000);
    proc.stderr?.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
  });

  return { proc, cdpUrl: `http://127.0.0.1:${port}` };
}

function median(nums) {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function estTokens(chars) {
  return Math.ceil(chars / 4);
}

async function main() {
  const wantJson = process.argv.includes("--json");
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-bench-cfg-"));
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cua-bench-chrome-"));
  const prevCfg = process.env.AGY_CUA_CONFIG_DIR;
  process.env.AGY_CUA_CONFIG_DIR = tmpCfg;

  const html = buildBenchmarkHtml();
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const serverPort = server.address().port;
  const pageUrl = `http://127.0.0.1:${serverPort}/`;

  const axDiff = new AXDiffStore();
  const desktopClient = new MacOSBridgeClient(axDiff);
  const desktop = desktopClient.createReplApi();
  let chromeProc = null;
  const createdShots = [];

  try {
    // 1. macOS Native Bridge Benchmarks
    const macStatus = await desktop.status();
    const listWinLatencies = [];
    let windows = [];
    for (let i = 0; i < 5; i += 1) {
      const t0 = performance.now();
      windows = await desktop.listWindows();
      listWinLatencies.push(performance.now() - t0);
    }

    let macSnapshotMetrics = null;
    if (macStatus.axTrusted && windows.length > 0) {
      const targetWin = windows.find((w) => w.title) || windows[0];
      const t1 = performance.now();
      const s1 = await desktop.getWindowState({ windowId: targetWin.id, includeText: true });
      const initMs = performance.now() - t1;

      const t2 = performance.now();
      const s2 = await desktop.getWindowState({ windowId: targetWin.id, includeText: true });
      const diffMs = performance.now() - t2;

      macSnapshotMetrics = {
        windowOwner: targetWin.ownerName,
        initialMs: Number(initMs.toFixed(1)),
        initialChars: (s1.axText || "").length,
        initialEstTokens: estTokens((s1.axText || "").length),
        diffMs: Number(diffMs.toFixed(1)),
        diffChars: (s2.axText || "").length,
        diffEstTokens: estTokens((s2.axText || "").length),
      };
    }

    let macScreenshotMetrics = null;
    let macOcrMetrics = null;
    if (macStatus.screenRecording) {
      const t0 = performance.now();
      const shot = await desktop.screenshot({ emit: false });
      const shotMs = performance.now() - t0;
      createdShots.push(shot.filepath);
      macScreenshotMetrics = {
        ms: Number(shotMs.toFixed(1)),
        width: shot.width,
        height: shot.height,
        jpegBytes: Buffer.from(shot.base64, "base64").length,
      };

      const targetWin =
        windows.find((w) => w.title && w.bounds && w.bounds.width >= 300 && w.bounds.height >= 200) ||
        windows.find((w) => w.title) ||
        windows[0];
      if (targetWin) {
        const tOcr = performance.now();
        const ocrRes = await desktop.ocr({ windowId: targetWin.id, level: "fast" });
        const ocrMs = performance.now() - tOcr;
        macOcrMetrics = {
          ms: Number(ocrMs.toFixed(1)),
          engineMs: Number((ocrRes.elapsedMs ?? ocrMs).toFixed(1)),
          items: (ocrRes.items || []).length,
        };
      }
    }

    // 2. Real Headless Google Chrome Benchmarks
    const launched = await startHeadlessChrome(tmpProfile);
    chromeProc = launched.proc;

    const pairing = loadOrCreatePairingConfig(0);
    const relay = new ChromeRelayServer(pairing);
    const cdp = new DirectCdpClient(launched.cdpUrl);
    const chromeClient = new ChromeBrowserClient(relay, cdp, axDiff);
    const chrome = chromeClient.createReplApi();
    const repl = new PersistentRepl({ desktop, chrome, help: () => "" });

    const tab = await chrome.tabs.new(pageUrl);
    await tab.waitFor({ text: "Service Control Plane" });

    // Raw CDP AX JSON size & latency
    const pages = await cdp.listPages();
    const targetPage = pages.find((p) => p.url === pageUrl);
    const tRaw0 = performance.now();
    const rawAx = await cdp.send(targetPage.id, "Accessibility.getFullAXTree");
    const rawAxMs = performance.now() - tRaw0;
    const rawAxChars = JSON.stringify(rawAx).length;

    // Chrome JPEG Screenshot
    const tShot0 = performance.now();
    const webShot = await tab.screenshot({ emit: false });
    const webShotMs = performance.now() - tShot0;
    createdShots.push(webShot.filepath);
    const webShotBytes = Buffer.from(webShot.base64, "base64").length;

    // Compact Pruned AX Snapshot (full + interactiveOnly)
    const tAx1 = performance.now();
    const ax1 = await tab.ax.snapshot({ disableDiff: true });
    const ax1Ms = performance.now() - tAx1;

    const tAxInt = performance.now();
    const axInt = await tab.ax.snapshot({ disableDiff: true, interactiveOnly: true });
    const axIntMs = performance.now() - tAxInt;

    // Semantic find()
    const tFind = performance.now();
    const findHits = await tab.find("Refresh Status", { interactiveOnly: true });
    const findMs = performance.now() - tFind;

    // Mutate one badge, then measure Incremental AX Diff
    await tab.getByRole("button", { name: "Refresh Status" }).click();
    const tAx2 = performance.now();
    const ax2 = await tab.ax.snapshot();
    const ax2Ms = performance.now() - tAx2;

    // Readable Markdown content()
    const tMd0 = performance.now();
    const md = await tab.content();
    const mdMs = performance.now() - tMd0;

    // Structured data extract()
    const tExt0 = performance.now();
    const extracted = await tab.extract();
    const extMs = performance.now() - tExt0;

    // Batched 5-step REPL turn
    const tRepl0 = performance.now();
    await repl.execute(`
      const t = chrome.tabs.list()[0];
      await t.getByLabel("Filter Services").fill("svc-12");
      await t.getByRole("button", { name: "Refresh Status" }).click();
      await t.waitFor({ text: "Updated @" });
      const diff = await t.ax.snapshot();
      const net = await t.network();
      ({ isDiff: diff.isDiff, diffChars: diff.text.length, netCount: net.length })
    `);
    const replBatchMs = performance.now() - tRepl0;

    await chromeClient.endTurn(true);

    const results = {
      environment: {
        osVersion: macStatus.osVersion,
        arch: process.arch,
        nodeVersion: process.version,
        axTrusted: macStatus.axTrusted,
        screenRecording: macStatus.screenRecording,
      },
      macos: {
        listWindowsMedianMs: Number(median(listWinLatencies).toFixed(1)),
        axSnapshot: macSnapshotMetrics,
        screenCaptureKit: macScreenshotMetrics,
        visionOcr: macOcrMetrics,
      },
      chrome158_40RowDashboard: {
        rawCdpAxJson: {
          ms: Number(rawAxMs.toFixed(1)),
          chars: rawAxChars,
          estTokens: estTokens(rawAxChars),
        },
        compactPrunedAx: {
          ms: Number(ax1Ms.toFixed(1)),
          chars: ax1.text.length,
          estTokens: estTokens(ax1.text.length),
          reductionVsRawPct: Number(((1 - ax1.text.length / rawAxChars) * 100).toFixed(1)),
        },
        interactiveOnlyAx: {
          ms: Number(axIntMs.toFixed(1)),
          chars: axInt.text.length,
          estTokens: estTokens(axInt.text.length),
          reductionVsRawPct: Number(((1 - axInt.text.length / rawAxChars) * 100).toFixed(1)),
          reductionVsCompactPct: Number(((1 - axInt.text.length / ax1.text.length) * 100).toFixed(1)),
        },
        semanticFind: {
          ms: Number(findMs.toFixed(1)),
          hits: findHits.length,
        },
        incrementalAxDiff: {
          ms: Number(ax2Ms.toFixed(1)),
          isDiff: ax2.isDiff,
          chars: ax2.text.length,
          estTokens: estTokens(ax2.text.length),
          reductionVsRawPct: Number(((1 - ax2.text.length / rawAxChars) * 100).toFixed(1)),
          reductionVsCompactPct: Number(((1 - ax2.text.length / ax1.text.length) * 100).toFixed(1)),
        },
        markdownContent: {
          ms: Number(mdMs.toFixed(1)),
          chars: md.length,
          estTokens: estTokens(md.length),
        },
        structuredExtract: {
          ms: Number(extMs.toFixed(1)),
          tables: (extracted.tables || []).length,
          rows: (extracted.tables?.[0]?.rows || []).length,
        },
        jpegScreenshot: {
          ms: Number(webShotMs.toFixed(1)),
          jpegBytes: webShotBytes,
        },
        batched5StepReplMs: Number(replBatchMs.toFixed(1)),
      },
    };

    if (wantJson) {
      console.log(JSON.stringify(results, null, 2));
    } else {
      console.log("=== AGY Computer Use Reproducible Benchmark ===");
      console.log(JSON.stringify(results, null, 2));
    }
  } finally {
    desktopClient.dispose();
    for (const f of createdShots) {
      try { fs.unlinkSync(f); } catch {}
    }
    if (chromeProc && chromeProc.exitCode === null) {
      chromeProc.kill("SIGKILL");
      await new Promise((r) => {
        chromeProc.once("exit", () => r());
        setTimeout(r, 2000);
      });
    }
    server.close();
    if (prevCfg === undefined) delete process.env.AGY_CUA_CONFIG_DIR;
    else process.env.AGY_CUA_CONFIG_DIR = prevCfg;
    fs.rmSync(tmpCfg, { recursive: true, force: true });
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("Benchmark failed:", err);
  process.exit(1);
});
