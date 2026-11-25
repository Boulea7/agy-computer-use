import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ActionLog } from "../core/action-log.js";
import { AXDiffStore } from "../core/ax-diff.js";
import { PersistentRepl } from "../core/repl.js";
import { DirectCdpClient } from "../chrome/cdp-client.js";
import { loadOrCreatePairingConfig, type PairingConfig } from "../chrome/pairing.js";
import { ChromeRelayServer } from "../chrome/relay-server.js";
import { ChromeBrowserClient } from "../chrome/browser-client.js";
import { MacOSBridgeClient } from "../desktop/macos-client.js";
import type { ImageOutput } from "../types.js";

export const CONTROL_DECK_URI = "ui://agy-cua/control-deck.html";
export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";

export function resolveControlDeckHtmlPath(): string | null {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    const distUi = path.join(dir, "dist", "ui", "control-deck.html");
    if (fs.existsSync(distUi)) return distUi;
    const siblingUi = path.join(dir, "ui", "control-deck.html");
    if (fs.existsSync(siblingUi)) return siblingUi;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function readControlDeckHtml(): string {
  const htmlPath = resolveControlDeckHtmlPath();
  if (htmlPath) {
    return fs.readFileSync(htmlPath, "utf8");
  }
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8" /><title>AGY CUA Control Deck</title></head>',
    '<body><main><h1>AGY CUA Control Deck</h1><p>UI bundle missing. Run <code>npm run build:ui</code> to build dist/ui/control-deck.html.</p></main></body></html>',
  ].join("");
}

const REPL_HELP_TEXT = `AGY Computer Use Persistent JS REPL API (v0.6):

1. macOS Native Apps (desktop.*):
   - await desktop.status()
   - await desktop.listDisplays()
   - await desktop.listApps()
   - await desktop.listWindows()
   - await desktop.launchApp("Calculator" | "com.apple.calculator")
   - await desktop.activateWindow(windowId)
   - await desktop.setWindowFrame({ windowId, x, y, width, height })
   - await desktop.minimizeWindow(windowId)
   - await desktop.getWindowState({ windowId, includeText: true, includeScreenshot: false, annotate: false, disableDiff: false, query })
   - await desktop.listMenus({ windowId, pid, maxDepth })
   - await desktop.clickMenu({ windowId, pid, path: ["File", "New Window"] })
   - await desktop.waitFor({ windowId, query: "Save", timeoutMs: 10000 })
   - await desktop.click({ windowId, ref: "e3" } | { windowId, x, y, button, count, key })
   - await desktop.ocr({ windowId, displayId, region, query, level: "fast" | "accurate" })
   - await desktop.clickText({ windowId, displayId, text: "Save", exact: false, index: 0, level: "fast" })
   - await desktop.setValue({ windowId, ref: "e4", value: "text" })
   - await desktop.typeText({ windowId, text, ref })
   - await desktop.pressKey({ windowId, key: "super+c" | "Return" | "Tab", background: false })
   - await desktop.scroll({ windowId, ref, deltaY: 300 })
   - await desktop.drag({ windowId, fromX, fromY, toX, toY })
   - await desktop.performAction({ windowId, ref, action: "Raise" | "Expand" })
   - await desktop.screenshot({ windowId, displayId, annotate: true })
   - await desktop.zoom({ windowId, displayId, x, y, width, height })
   - await desktop.clipboardRead() / await desktop.clipboardWrite("...")
   - await desktop.showHud("AGY active · Press Esc to stop") / await desktop.hideHud()
   - await desktop.setGuardTakeover(true) / await desktop.history(20)
   - await desktop.isAborted() / await desktop.clearAbort()

2. Real Chrome Tabs (chrome.*):
   - await chrome.status() / await chrome.history(20)
   - const tabs = await chrome.user.openTabs()
   - const tab = await chrome.user.claimTab(tabs[0])   // fail-closed exact {tabId, url, title}
   - const tab = await chrome.tabs.new("https://example.com")
   - await tab.ax.snapshot({ disableDiff: false, query, includeScreenshot: false, annotate: false })
   - await tab.ax.write("state" | "screenshot" | "both", { disableDiff, query, annotate })
   - await tab.ax.click("e5") // auto-heals once if DOM node replaced with identical role+name
   - await tab.ax.setValue("e6", "hello") / typeText("e6", "hello") / pressKey(null, "Return") / scroll("e1", "down", 400)
   - tab.locator(css) / getByRole(role, { name }) / getByText(text) / getByLabel(label) / getByPlaceholder(text) / getByTestId(id)
     -> .first() / .nth(i) / .count() / .textContent() / .fill(v) / .click() / .check() / .uncheck() / .hover() / .screenshot() / .waitFor()
   - await tab.waitFor({ text, selector, url, timeoutMs })
   - await tab.content({ maxChars: 16000 })
   - await tab.extract({ maxTables, maxRows, maxLinks })
   - await tab.selectOption("e8" | "#env", "Production")
   - await tab.webmcp().discover() / await tab.webmcp().call(toolName, args)
   - await tab.setInputFiles("e7" | "input[type=file]", ["/path/to/file.txt"])
   - await tab.frames() / await tab.evalInFrame(frameId, "document.title")
   - await tab.network({ statusMin, failedOnly, urlContains, limit })
   - await tab.drag({ fromX, fromY, toX, toY })
   - await tab.getDialog() / await tab.handleDialog({ accept: true, promptText })
   - await tab.screenshot({ annotate: true, fullPage: false })
   - await tab.zoom({ x, y, width, height })
   - await tab.eval("document.title") / await tab.logs() / await tab.release()

3. Helpers:
   - await sleep(ms)
   - emitText(val), emitImage(shot)
`;

const MCP_INSTRUCTIONS = `AGY Computer Use (agy_cua) provides a persistent JavaScript REPL (cua_exec) with:
- desktop.*: macOS native apps (AX trees, window titles, multi-display, Vision OCR + clickText, window framing, menu bar listMenus/clickMenu, CGEvent + optional postToPid background keys, ScreenCaptureKit + SoM + 2x zoom, floating HUD + Esc/human takeover guard, sensitive-app policy).
- chrome.*: Real Chrome via AGY Chrome Bridge MV3 extension or CDP fallback (fail-closed claimTab, Playwright-style locators, stale-ref self-healing, extract(), selectOption(), WebMCP discover/call, waitFor, Markdown content(), setInputFiles, frames/evalInFrame, redacted network(), JS dialogs, SoM, 2x zoom).
Batch inspect -> act -> wait -> AX diff sequences inside a single cua_exec call rather than issuing one tool call per click.`;

export interface CuaRuntime {
  server: McpServer;
  relay: ChromeRelayServer;
  pairing: PairingConfig;
  desktopClient: MacOSBridgeClient;
  chromeClient: ChromeBrowserClient;
  actionLog: ActionLog;
  repl: PersistentRepl;
  endTurn: (releaseTabs?: boolean) => Promise<void>;
  dispose: () => Promise<void>;
}

export interface CreateRuntimeOptions {
  relayPort?: number;
  startRelay?: boolean;
}

export async function createCuaRuntime(options: CreateRuntimeOptions = {}): Promise<CuaRuntime> {
  const pairing = loadOrCreatePairingConfig(options.relayPort);
  const relay = new ChromeRelayServer(pairing);
  if (options.startRelay !== false) {
    await relay.start();
  }

  const cdp = new DirectCdpClient();
  const axDiff = new AXDiffStore();
  const actionLog = new ActionLog();

  let turnCapturedImages: ImageOutput[] = [];
  const collectImage = (img: ImageOutput) => {
    const exists = turnCapturedImages.some(
      (prev) =>
        (prev.filepath && img.filepath && prev.filepath === img.filepath) ||
        prev.base64 === img.base64
    );
    if (!exists) {
      turnCapturedImages.push(img);
    }
  };

  const desktopClient = new MacOSBridgeClient(axDiff, collectImage, actionLog);
  const chromeClient = new ChromeBrowserClient(relay, cdp, axDiff, collectImage, actionLog);

  const repl = new PersistentRepl({
    desktop: desktopClient.createReplApi(),
    chrome: chromeClient.createReplApi(),
    help: () => REPL_HELP_TEXT,
  });

  const endTurn = async (releaseTabs = false) => {
    await chromeClient.endTurn(releaseTabs);
    await desktopClient.hideHudIfActive();
  };

  const buildStatusPayload = async () => {
    const [desktopStatus, displays, chromeStatus] = await Promise.all([
      desktopClient
        .call("status")
        .catch((err) => ({ ok: false, error: (err as Error).message })),
      desktopClient.call("list_displays").catch(() => []),
      chromeClient.getStatus(),
    ]);

    return {
      version: "0.6.0",
      desktop: desktopStatus,
      displays,
      chrome: chromeStatus,
      replBindings: repl.getBindingsSummary(),
      actionHistory: actionLog.list({ limit: 25 }),
      actionStats: actionLog.stats(),
    };
  };

  const server = new McpServer(
    {
      name: "agy-computer-use",
      version: "0.6.0",
    },
    {
      instructions: MCP_INSTRUCTIONS,
    }
  );

  server.registerResource(
    "agy-cua-control-deck",
    CONTROL_DECK_URI,
    {
      title: "AGY CUA Control Deck",
      description: "Live macOS Desktop, Display, Chrome Relay, and Action Audit Deck UI.",
      mimeType: MCP_APP_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => ({
      contents: [
        {
          uri: CONTROL_DECK_URI,
          mimeType: MCP_APP_MIME_TYPE,
          text: readControlDeckHtml(),
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    })
  );

  server.registerTool(
    "cua_exec",
    {
      title: "Execute Computer Use JS in Persistent REPL",
      description:
        "Run batched JavaScript (top-level await supported) with persistent desktop (macOS AX+Vision OCR+ScreenCaptureKit+CGEvent) and chrome (Extension/CDP) handles. Prefer AX incremental diffs over repeated full screenshots.",
      inputSchema: {
        code: z.string().min(1).describe("JavaScript code to execute inside the persistent CUA REPL."),
        timeoutMs: z
          .number()
          .int()
          .min(1000)
          .max(120000)
          .optional()
          .describe("Execution timeout in ms (default 30000, max 120000)."),
        autoEmitLastScreenshot: z
          .boolean()
          .optional()
          .describe("Attach screenshot image content automatically when captured or returned (default true)."),
      },
    },
    async ({ code, timeoutMs, autoEmitLastScreenshot }) => {
      turnCapturedImages = [];
      const started = Date.now();
      try {
        const res = await repl.execute(code, timeoutMs ?? 30_000, autoEmitLastScreenshot ?? true);

        const mergedImages: ImageOutput[] = [];
        for (const img of [...turnCapturedImages, ...res.images]) {
          if (
            !mergedImages.some(
              (m) => (m.filepath && img.filepath && m.filepath === img.filepath) || m.base64 === img.base64
            )
          ) {
            mergedImages.push(img);
          }
        }

        actionLog.record({
          surface: "system",
          action: "cua_exec",
          target: `timeout=${timeoutMs ?? 30_000}ms`,
          ok: true,
          elapsedMs: res.elapsedMs,
          detail: `images=${mergedImages.length}`,
        });

        const content: Array<
          | { type: "text"; text: string }
          | { type: "image"; data: string; mimeType: string }
        > = [{ type: "text", text: res.text }];

        if (autoEmitLastScreenshot !== false) {
          for (const img of mergedImages) {
            content.push({
              type: "image",
              data: img.base64,
              mimeType: img.mimeType || "image/jpeg",
            });
          }
        }

        return { content };
      } catch (err) {
        actionLog.record({
          surface: "system",
          action: "cua_exec",
          target: `timeout=${timeoutMs ?? 30_000}ms`,
          ok: false,
          elapsedMs: Date.now() - started,
          detail: (err as Error).message,
        });
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `REPL Error: ${(err as Error).message}`,
            },
          ],
        };
      } finally {
        turnCapturedImages = [];
      }
    }
  );

  server.registerTool(
    "cua_reset",
    {
      title: "Reset CUA REPL & AX Diff Cache",
      description: "Reset persistent REPL variables and AX diff caches.",
      inputSchema: {
        keepChromeClaims: z
          .boolean()
          .optional()
          .describe("Keep currently claimed Chrome tabs attached (default true)."),
      },
    },
    async ({ keepChromeClaims }) => {
      const started = Date.now();
      repl.reset();
      desktopClient.clearCaches();
      axDiff.clear();
      if (keepChromeClaims === false) {
        await endTurn(true);
      }
      actionLog.record({
        surface: "system",
        action: "cua_reset",
        target: `keepChromeClaims=${keepChromeClaims ?? true}`,
        ok: true,
        elapsedMs: Date.now() - started,
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              keepChromeClaims: keepChromeClaims ?? true,
            }),
          },
        ],
      };
    }
  );

  server.registerTool(
    "cua_status",
    {
      title: "Inspect Computer Use & Chrome Bridge Status",
      description:
        "Check macOS TCC Accessibility & Screen Recording permissions, Swift bridge health, Chrome extension/CDP connectivity, displays, and active REPL bindings.",
      inputSchema: {},
      _meta: {
        ui: { resourceUri: CONTROL_DECK_URI },
        "com.google.antigravity/ui": {
          entrypoints: [{ type: "aux_pane", title: "CUA Control Deck" }],
        },
      },
    },
    async () => {
      const payload = await buildStatusPayload();
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }
  );

  server.registerTool(
    "cua_deck_action",
    {
      title: "Control Deck Action",
      description: "Interactive action handler invoked from the AGY CUA Control Deck MCP App.",
      inputSchema: {
        action: z.enum(["refresh", "hide_hud", "clear_abort", "release_tabs"]),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ action }) => {
      const started = Date.now();
      if (action === "hide_hud") {
        await desktopClient.call("hud_hide").catch(() => {});
      } else if (action === "clear_abort") {
        await desktopClient.call("clear_abort").catch(() => {});
      } else if (action === "release_tabs") {
        await endTurn(true);
      }
      actionLog.record({
        surface: "system",
        action: `deck:${action}`,
        ok: true,
        elapsedMs: Date.now() - started,
      });
      const payload = await buildStatusPayload();
      return {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
      };
    }
  );

  server.registerTool(
    "cua_end_turn",
    {
      title: "End Computer Use Turn",
      description: "Clear active extension indicator badges and optionally release claimed Chrome tabs.",
      inputSchema: {
        releaseTabs: z.boolean().optional().describe("Detach and release all claimed Chrome tabs (default false)."),
      },
    },
    async ({ releaseTabs }) => {
      const started = Date.now();
      await endTurn(releaseTabs ?? false);
      actionLog.record({
        surface: "system",
        action: "cua_end_turn",
        target: `releaseTabs=${releaseTabs ?? false}`,
        ok: true,
        elapsedMs: Date.now() - started,
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ ok: true, releasedTabs: releaseTabs ?? false }),
          },
        ],
      };
    }
  );

  const dispose = async () => {
    await endTurn(true).catch(() => {});
    desktopClient.dispose();
    await relay.stop().catch(() => {});
    await server.close().catch(() => {});
  };

  return {
    server,
    relay,
    pairing,
    desktopClient,
    chromeClient,
    actionLog,
    repl,
    endTurn,
    dispose,
  };
}
