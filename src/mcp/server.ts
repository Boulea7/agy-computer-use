import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ActionLog } from "../core/action-log.js";
import { getPolicySummary } from "../core/app-policy.js";
import { AXDiffStore } from "../core/ax-diff.js";
import { getDocTopic, listDocTopics } from "../core/docs-catalog.js";
import { LoopGuard } from "../core/loop-guard.js";
import { PersistentRepl } from "../core/repl.js";
import { TraceRecorder } from "../core/trace-recorder.js";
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

const MCP_INSTRUCTIONS = `AGY Computer Use (agy_cua v0.8) provides a persistent JavaScript REPL (cua_exec) with:
- desktop.*: macOS native apps (getState/getApp, AX trees w/ interactiveOnly & stale-ref self-healing, Vision OCR + clickText, multi-display, window framing, menu bar, CGEvent w/ restoreCursor + postToPid, ScreenCaptureKit + SoM + 2x zoom, floating HUD + click ripple + Esc/human takeover guard, sensitive-app policy).
- chrome.*: Real Chrome via AGY Chrome Bridge MV3 extension or CDP fallback (nameSession tab grouping, fail-closed claimTab + domain read/write policies, turn-scoped tab cleanup w/ markDeliverable/markHandoff, auto-emitting tab.ax.write/paste/selectText/press-duration, Playwright locators w/ filter/last/selectOption/occlusion detection, semantic tab.find(), viewport emulation, extract(), WebMCP discover/call, Markdown content(), setInputFiles, frames, network(), JS dialogs).
- docs.* / help(topic) & trace.*: Built-in policy/confirmation topic docs, injection & LoopGuard protection, unified ActionLog, offline HTML TraceRecorder (trace.exportHtml), and AntiGravity Control Deck MCP App (cua_status).
Batch inspect -> act -> wait -> tab.ax.write() sequences inside a single cua_exec call rather than issuing one tool call per click.`;

export interface CuaRuntime {
  server: McpServer;
  relay: ChromeRelayServer;
  pairing: PairingConfig;
  desktopClient: MacOSBridgeClient;
  chromeClient: ChromeBrowserClient;
  actionLog: ActionLog;
  loopGuard: LoopGuard;
  traceRecorder: TraceRecorder;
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
  const loopGuard = new LoopGuard();
  const traceRecorder = new TraceRecorder();
  let injectionAlertsCount = 0;

  const onInjectionWarning = (msg: string) => {
    injectionAlertsCount += 1;
    actionLog.record({
      surface: "system",
      action: "injection_guard",
      ok: true,
      elapsedMs: 0,
      detail: msg,
    });
  };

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

  const desktopClient = new MacOSBridgeClient(
    axDiff,
    collectImage,
    actionLog,
    loopGuard,
    traceRecorder,
    onInjectionWarning
  );

  let repl: PersistentRepl;
  const chromeClient = new ChromeBrowserClient(
    relay,
    cdp,
    axDiff,
    collectImage,
    actionLog,
    loopGuard,
    traceRecorder,
    onInjectionWarning,
    (text) => repl.emitText(text),
    {
      readText: async () => (await desktopClient.call<{ text: string }>("clipboard_read")).text,
      writeText: async (text) => {
        await desktopClient.call("clipboard_write", { text });
      },
    }
  );

  repl = new PersistentRepl({
    desktop: desktopClient.createReplApi(),
    chrome: chromeClient.createReplApi(),
    trace: {
      stats: () => traceRecorder.stats(),
      clear: () => traceRecorder.clear(),
      exportHtml: (outPath?: string) => traceRecorder.exportHtml(outPath),
    },
    docs: {
      list: listDocTopics,
      get: getDocTopic,
    },
    help: (topic?: string) => getDocTopic(topic),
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
      version: "0.8.0",
      desktop: desktopStatus,
      displays,
      chrome: chromeStatus,
      replBindings: repl.getBindingsSummary(),
      actionHistory: actionLog.list({ limit: 30 }),
      actionStats: actionLog.stats(),
      safety: {
        policy: getPolicySummary(),
        loopGuard: loopGuard.getStats(),
        injectionAlertsCount,
        traceStats: traceRecorder.stats(),
      },
    };
  };

  const server = new McpServer(
    {
      name: "agy-computer-use",
      version: "0.8.0",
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
      description: "Live macOS Desktop, Display, Safety Guardrails, Chrome Relay, and Trace Replay Deck UI.",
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
      loopGuard.beginExec();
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

        if (mergedImages.length > 0) {
          traceRecorder.attachLatestScreenshot(mergedImages[mergedImages.length - 1]);
        }

        const warnings = loopGuard.consumeTurnWarnings();
        for (const w of warnings) {
          actionLog.record({
            surface: "system",
            action: "loop_guard",
            ok: true,
            elapsedMs: 0,
            detail: w,
          });
          traceRecorder.recordStep({
            surface: "system",
            action: "loop_guard",
            ok: true,
            elapsedMs: 0,
            warning: w,
          });
        }

        actionLog.record({
          surface: "system",
          action: "cua_exec",
          target: `timeout=${timeoutMs ?? 30_000}ms`,
          ok: true,
          elapsedMs: res.elapsedMs,
          detail: `images=${mergedImages.length}`,
        });

        const textWithWarnings =
          warnings.length > 0
            ? `${res.text}\n\n[LoopGuard Warning: ${warnings.join(" | ")}]`
            : res.text;

        const content: Array<
          | { type: "text"; text: string }
          | { type: "image"; data: string; mimeType: string }
        > = [{ type: "text", text: textWithWarnings }];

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
        const msg = (err as Error).message;
        actionLog.record({
          surface: "system",
          action: "cua_exec",
          target: `timeout=${timeoutMs ?? 30_000}ms`,
          ok: false,
          elapsedMs: Date.now() - started,
          detail: msg,
        });
        traceRecorder.recordStep({
          surface: "system",
          action: "cua_exec",
          ok: false,
          elapsedMs: Date.now() - started,
          detail: msg,
        });
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `REPL Error: ${msg}`,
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
      description: "Reset persistent REPL variables, loop counters, and AX diff caches.",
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
      loopGuard.reset();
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
        "Check macOS TCC permissions, displays, safety guardrails, Chrome connectivity, REPL bindings, and interactive Control Deck status.",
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
        action: z.enum([
          "refresh",
          "hide_hud",
          "clear_abort",
          "release_tabs",
          "toggle_takeover_guard",
          "export_trace",
        ]),
      },
      _meta: {
        ui: { visibility: ["app"] },
      },
    },
    async ({ action }) => {
      const started = Date.now();
      let exportedTrace: ReturnType<TraceRecorder["exportHtml"]> | undefined;

      if (action === "hide_hud") {
        await desktopClient.call("hud_hide").catch(() => {});
      } else if (action === "clear_abort") {
        await desktopClient.call("clear_abort").catch(() => {});
      } else if (action === "release_tabs") {
        await endTurn(true);
      } else if (action === "toggle_takeover_guard") {
        const cur = await desktopClient
          .call<{ guardTakeover?: boolean }>("status")
          .catch(() => ({ guardTakeover: false }));
        await desktopClient
          .call("set_guard_takeover", { enabled: !Boolean(cur.guardTakeover) })
          .catch(() => {});
      } else if (action === "export_trace") {
        exportedTrace = traceRecorder.exportHtml();
      }

      actionLog.record({
        surface: "system",
        action: `deck:${action}`,
        target: exportedTrace?.filepath,
        ok: true,
        elapsedMs: Date.now() - started,
      });

      const basePayload = await buildStatusPayload();
      const payload = exportedTrace ? { ...basePayload, exportedTrace } : basePayload;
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
    loopGuard,
    traceRecorder,
    repl,
    endTurn,
    dispose,
  };
}
