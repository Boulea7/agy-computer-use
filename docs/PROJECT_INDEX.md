# Project Index & Architecture Map

Quick reference for navigating the `agy-computer-use` codebase, layer boundaries, and entry points.

---

## 1. Dependency DAG

```text
src/types.ts
   │
   ▼
src/core/ (ax-diff, repl, docs-catalog, safety, app-policy, injection-guard, loop-guard, action-log, trace-recorder, ipc-control, screenshots)
   │
   ├──────────────────────────┐
   ▼                          ▼
src/desktop/               src/chrome/
(bridge-transport,         (browser-client, tab-session, tab-ax,
 macos-client -> Swift)     tab-media, locators, cdp-client,
                            relay-server, pairing, keys,
                            page-scripts, native-host)
   │                          │
   └───────────┬──────────────┘
               ▼
           src/mcp/ (server.ts: 4 model tools + 1 app-only action + ui:// resource)
               │
       ┌───────┴───────┬───────────────┐
       ▼               ▼               ▼
  src/index.ts    src/cli/          src/ui/
                  (agy-cua, doctor) (Control Deck MCP App)
```

Internal callers import cleanly from each layer's barrel (`src/core/index.ts`, `src/desktop/index.ts`, `src/chrome/index.ts`, `src/mcp/index.ts`).

---

## 2. Directory & Module Inventory

### TypeScript MCP Runtime (`src/`)
| File | Layer | Responsibility |
|---|---|---|
| `src/types.ts` | Shared | Shared interfaces (`WindowInfo`, `AppInfo`, `RawAXNode`, `NormalizedAXNode`, `ChromeTabInfo`, `ReplExecutionResult`) |
| `src/core/index.ts` | Core | Core barrel exports |
| `src/core/ax-diff.ts` | Core | Unified macOS + CDP AX normalization, `interactiveOnly` pruning, stable `eN` ref recycling, incremental diffing |
| `src/core/repl.ts` | Core | `acorn`-rewritten persistent Node VM REPL (64-entry AST cache, `trace.*` / `docs.*` / `help(topic)` / `display` / `emitText`) |
| `src/core/docs-catalog.ts` | Core | Built-in indexed runtime topic guides (4-tier confirmations policy, tab cleanup, AX workflows, safety) |
| `src/core/safety.ts` | Core | URL scheme guardrails, sensitive upload path blocking, token/URL secret redaction |
| `src/core/app-policy.ts` | Core | Fail-closed password-manager blocklist + wildcard `allowDomains`/`denyDomains`/`readOnlyDomains` via `policy.json` |
| `src/core/injection-guard.ts` | Core | Indirect prompt-injection heuristic scanner (`scanUntrustedContent`, `guardUntrustedText`) across web/AX/OCR payloads |
| `src/core/loop-guard.ts` | Core | Per-turn action budget (`120`), 3x consecutive identical failure detection, and 3x no-op UI stall warnings |
| `src/core/action-log.ts` | Core | 200-entry sanitized `ActionLog` ring buffer & latency telemetry |
| `src/core/trace-recorder.ts` | Core | Bounded 150-step session trace recorder + standalone filterable dark/light offline HTML replay exporter (`0600`) |
| `src/core/screenshots.ts` | Core | Bounded JPEG screenshot persistence (`0700` dir, `0600` files, auto-pruning past `maxFiles`) |
| `src/core/ipc-control.ts` | Core | Per-PID Unix domain sockets (`sockets/mcp-<pid>.sock`) with dead-PID pruning |
| `src/desktop/index.ts` | Desktop | Desktop barrel exports |
| `src/desktop/bridge-transport.ts` | Desktop | Swift bridge binary locator + warm `serve` child process & NDJSON IPC correlation |
| `src/desktop/macos-client.ts` | Desktop | Desktop REPL orchestration (`getState`, `getApp`, `app-policy`, stale-ref self-healing, OCR/display/framing wrappers) |
| `src/chrome/index.ts` | Chrome | Chrome barrel exports |
| `src/chrome/browser-client.ts` | Chrome | Backend negotiation (MV3 Extension vs Direct CDP), `nameSession`, `openTabs`, fail-closed `claimTab`, turn-scoped `endTurn` cleanup |
| `src/chrome/tab-media.ts` | Chrome | JPEG viewport, full-page, Web SoM overlay, and 2x clip capture (`captureClip` / `captureScreenshot`) |
| `src/chrome/tab-ax.ts` | Chrome | Codex-aligned `tab.ax.*` engine (`get`, auto-emitting `write`, `click` w/ hold `duration` + self-heal, `paste`, `selectText`, `pressKey`, `scroll`) |
| `src/chrome/tab-session.ts` | Chrome | Complete `Tab` session facade (`url`, `title`, `goto`, `content`, `extract`, `find`, `setViewport`, `waitForURL`, `waitForLoadState`, `markDeliverable`/`markHandoff`/`requestUserTakeover`, `clipboard`, `network`, `frames`) |
| `src/chrome/locators.ts` | Chrome | Zero-dependency Playwright-style locators (`.first`/`.last`/`.filter`/`selectOption`/`setChecked`/`dblclick`/`press` + Shadow DOM occlusion detection) |
| `src/chrome/page-scripts.ts` | Chrome | In-page DOM scripts: Web SoM overlay, hidden-injection-filtered Markdown & `extract()`, semantic `find()`, WebMCP discovery/call, adaptive `MutationObserver` settle & `waitFor` |
| `src/chrome/keys.ts` | Chrome | Keysym chord and modifier bitmask translation for CDP `Input.dispatchKeyEvent` |
| `src/chrome/cdp-client.ts` | Chrome | Direct CDP WebSocket client, `DevToolsActivePort` auto-discovery, bounded console/network/dialog tracking |
| `src/chrome/relay-server.ts` | Chrome | `127.0.0.1` WebSocket relay (`/ext` + `/peer`) with Primary/Peer multiplexing & automatic failover |
| `src/chrome/pairing.ts` | Chrome | 256-bit random token management in `~/.config/agy-computer-use/pairing.json` (`0600`) |
| `src/chrome/native-host.ts` | Chrome | Chrome Native Messaging 4-byte LE stdio framing host (`com.boulea7.agy_chrome_bridge`) |
| `src/mcp/index.ts` | MCP | MCP barrel exports |
| `src/mcp/server.ts` | MCP | `McpServer` wiring (`cua_exec`, `cua_reset`, `cua_status`, `cua_end_turn`, `cua_deck_action`), `ui://agy-cua/control-deck.html` resource & shared `ActionLog` |
| `src/ui/control-deck.html` | UI | Strict-CSP Control Deck HTML shell with light/dark theme variables |
| `src/ui/control-deck-app.ts` | UI | `@modelcontextprotocol/ext-apps` interactive Control Deck client compiled into single-file `dist/ui/control-deck.html` |
| `src/index.ts` | Entry | Stdio MCP entrypoint + per-PID `IpcControlServer` lifecycle |
| `src/cli/agy-cua.ts` | CLI | Unified `agy-cua` CLI (`status`, `doctor`, `policy --init`, `traces`, `version`, `help`) |
| `src/cli/doctor.ts` | CLI | `agy-cua-doctor` diagnostic module covering Swift binary, TCC, Chrome pairing, Control Deck UI, and AntiGravity surfaces |

### Native macOS Swift 6 Bridge (`native/macos-bridge/Sources/AgyMacOSBridge/`)
| File | Responsibility |
|---|---|
| `AgyMacOSBridgeCLI.swift` | Synchronous `@main` entrypoint pumping `RunLoop.main` for HUD while reading NDJSON stdin on a worker thread |
| `Models.swift` | Shared `Codable` IPC envelopes, display/window/AX/OCR structs, `AnyCodable` |
| `Permissions.swift` | Non-prompting `AXIsProcessTrusted` & `CGPreflightScreenCaptureAccess` diagnostics |
| `WindowManager.swift` | `NSWorkspace` + `NSScreen` multi-display inventory (`listDisplays`), `setWindowFrame`, `minimizeWindow`, parallel AX title enrichment |
| `AXEngine.swift` | Single-IPC batched `AXUIElementCopyMultipleAttributeValues` tree traversal & `snapshotId`-bound `ax_click` / `ax_set_value` / `ax_action` |
| `MenuEngine.swift` | `AXMenuBar` traversal (`listMenus`) and safe `clickMenu` (unwraps `AXMenu`, blocks Apple menu) |
| `OCREngine.swift` | Local Apple `Vision` (`VNRecognizeTextRequest` EN/ZH-Hans/ZH-Hant/JA) text extraction & coordinate click-by-text (`ocr` / `click_text`) |
| `InputEngine.swift` | `CGEvent` pointer/scroll/drag, Human Takeover Guard (>80px drift -> `USER_INTERRUPTED`), HUD click ripple trigger, UTF-16 typing, `postToPid`, clipboard |
| `CaptureEngine.swift` | Shared `captureCGImage` + `ScreenCaptureKit` hardware capture, displayId/windowId targeting, CoreGraphics SoM badge rendering, 2x `zoom(rect)` |
| `HUDController.swift` | Non-activating floating `NSPanel` HUD, 220ms orange click ripple window & global `Esc` abort (`AbortState`) |

### Extensions, Plugins, Scripts & Tests
- `packages/chrome-extension/`: Clean-room MV3 extension (`manifest.json`, `background.js`, `popup.{html,css,js}`).
- `antigravity-plugin/`: Native AntiGravity plugin (`plugin.json`, `mcp_config.json`, `hooks.json`, `hooks/on-stop.sh`, `scripts/launch-mcp.sh`, `rules/AGENTS.md`, `skills/agy-computer-use/SKILL.md`, `agents/cua-operator.md`).
- `scripts/`: `build-native.sh`, `build-app-bundle.sh`, `build-ui.mjs`, `install-antigravity-plugin.mjs`, `install-chrome-native-host.mjs`, `benchmark.mjs`.
- `tests/`: `app-policy-and-log.test.ts`, `v07-guards-and-trace.test.ts`, `v08-codex-parity.test.ts`, `ax-diff.test.ts`, `repl.test.ts`, `chrome-bridge.test.ts`, `chrome-cdp-real.test.ts`, `multi-client-relay.test.ts`, `native-host.test.ts`, `safety-and-hooks.test.ts`, `mcp-e2e.test.ts`.
