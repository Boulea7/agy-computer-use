# Project Index & Architecture Map

Quick reference for navigating the `agy-computer-use` codebase, layer boundaries, and entry points.

---

## 1. Dependency DAG

```text
src/types.ts
   │
   ▼
src/core/ (ax-diff, repl, safety, ipc-control, screenshots)
   │
   ├──────────────────────────┐
   ▼                          ▼
src/desktop/               src/chrome/
(macos-client -> Swift)    (browser-client, tab-session, locators,
                            cdp-client, relay-server, pairing,
                            keys, page-scripts, native-host)
   │                          │
   └───────────┬──────────────┘
               ▼
           src/mcp/ (server.ts: 4 MCP tools)
               │
       ┌───────┴───────┐
       ▼               ▼
  src/index.ts    src/cli/doctor.ts
```

Internal callers import cleanly from each layer's barrel (`src/core/index.ts`, `src/desktop/index.ts`, `src/chrome/index.ts`, `src/mcp/index.ts`).

---

## 2. Directory & Module Inventory

### TypeScript MCP Runtime (`src/`)
| File | Layer | Responsibility |
|---|---|---|
| `src/types.ts` | Shared | Shared interfaces (`WindowInfo`, `AppInfo`, `RawAXNode`, `NormalizedAXNode`, `ChromeTabInfo`, `ReplExecutionResult`) |
| `src/core/index.ts` | Core | Core barrel exports |
| `src/core/ax-diff.ts` | Core | Unified macOS + CDP AX normalization, wrapper pruning, stable `eN` ref recycling, incremental diffing |
| `src/core/repl.ts` | Core | `acorn`-rewritten persistent Node VM REPL (64-entry AST cache, `top-level await`, `emitText`/`emitImage`, base64 stripping) |
| `src/core/safety.ts` | Core | URL scheme guardrails, sensitive upload path blocking, token/URL secret redaction |
| `src/core/screenshots.ts` | Core | Bounded JPEG screenshot persistence (`0700` dir, `0600` files, auto-pruning past `maxFiles`) |
| `src/core/ipc-control.ts` | Core | Per-PID Unix domain sockets (`sockets/mcp-<pid>.sock`) with dead-PID pruning |
| `src/desktop/index.ts` | Desktop | Desktop barrel exports |
| `src/desktop/macos-client.ts` | Desktop | Persistent NDJSON client to `AGY Computer Use.app`, snapshot-bound ref resolver, `desktop.*` REPL API |
| `src/chrome/index.ts` | Chrome | Chrome barrel exports |
| `src/chrome/browser-client.ts` | Chrome | Backend negotiation (MV3 Extension vs Direct CDP), `openTabs`, fail-closed `claimTab`, `newTab`, `endTurn` |
| `src/chrome/tab-session.ts` | Chrome | Complete `Tab` session API (`goto`, `content`, `waitFor`, `network`, `frames`, `setInputFiles`, `drag`, `getDialog`/`handleDialog`, `ax.*`) |
| `src/chrome/locators.ts` | Chrome | Zero-dependency CDP Playwright-style locators (`locator`, `getByRole/Text/Label/Placeholder/TestId`, Shadow DOM piercing, element `.screenshot()`) |
| `src/chrome/page-scripts.ts` | Chrome | In-page DOM scripts: Web SoM overlay, readable Markdown extractor, adaptive `MutationObserver` quiet settle & `waitFor` |
| `src/chrome/keys.ts` | Chrome | Keysym chord and modifier bitmask translation for CDP `Input.dispatchKeyEvent` |
| `src/chrome/cdp-client.ts` | Chrome | Direct CDP WebSocket client, `DevToolsActivePort` auto-discovery, bounded console/network/dialog tracking |
| `src/chrome/relay-server.ts` | Chrome | `127.0.0.1` WebSocket relay (`/ext` + `/peer`) with Primary/Peer multiplexing & automatic failover |
| `src/chrome/pairing.ts` | Chrome | 256-bit random token management in `~/.config/agy-computer-use/pairing.json` (`0600`) |
| `src/chrome/native-host.ts` | Chrome | Chrome Native Messaging 4-byte LE stdio framing host (`com.boulea7.agy_chrome_bridge`) |
| `src/mcp/index.ts` | MCP | MCP barrel exports |
| `src/mcp/server.ts` | MCP | `McpServer` wiring (`cua_exec`, `cua_reset`, `cua_status`, `cua_end_turn`) + MCP `instructions` |
| `src/index.ts` | Entry | Stdio MCP entrypoint + per-PID `IpcControlServer` lifecycle |
| `src/cli/doctor.ts` | CLI | `agy-cua-doctor` diagnostic CLI covering Swift binary, TCC, Chrome pairing, and AntiGravity App/CLI/IDE surfaces |

### Native macOS Swift 6 Bridge (`native/macos-bridge/Sources/AgyMacOSBridge/`)
| File | Responsibility |
|---|---|
| `main.swift` | Synchronous `@main` entrypoint pumping `RunLoop.main` for HUD while reading NDJSON stdin on a worker thread |
| `Models.swift` | Shared `Codable` IPC envelopes, geometry/window/AX structs, `AnyCodable` |
| `Permissions.swift` | Non-prompting `AXIsProcessTrusted` & `CGPreflightScreenCaptureAccess` diagnostics |
| `WindowManager.swift` | `NSWorkspace` + `CGWindowListCopyWindowInfo` + parallel `DispatchQueue.concurrentPerform` AX title enrichment |
| `AXEngine.swift` | Single-IPC batched `AXUIElementCopyMultipleAttributeValues` tree traversal & `snapshotId`-bound `ax_click` / `ax_set_value` / `ax_action` |
| `MenuEngine.swift` | `AXMenuBar` traversal (`listMenus`) and safe `clickMenu` (unwraps `AXMenu`, blocks Apple menu) |
| `InputEngine.swift` | `CGEvent` pointer/scroll/drag, UTF-16 Unicode typing, keysym chords, optional `postToPid` background keys, clipboard |
| `CaptureEngine.swift` | `ScreenCaptureKit` hardware capture, CoreGraphics SoM badge rendering, 2x high-DPI `zoom(rect)` |
| `HUDController.swift` | Non-activating floating `NSPanel` HUD + global `Esc` abort (`AbortState`) |

### Extensions, Plugins, Scripts & Tests
- `packages/chrome-extension/`: Clean-room MV3 extension (`manifest.json`, `background.js`, `popup.{html,css,js}`).
- `antigravity-plugin/`: Native AntiGravity plugin (`plugin.json`, `mcp_config.json`, `hooks.json`, `hooks/on-stop.sh`, `scripts/launch-mcp.sh`, `rules/AGENTS.md`, `skills/agy-computer-use/SKILL.md`, `agents/cua-operator.md`).
- `scripts/`: `build-native.sh`, `build-app-bundle.sh`, `install-antigravity-plugin.mjs`, `install-chrome-native-host.mjs`, `benchmark.mjs`.
- `tests/`: `ax-diff.test.ts`, `repl.test.ts`, `chrome-bridge.test.ts`, `chrome-cdp-real.test.ts`, `multi-client-relay.test.ts`, `native-host.test.ts`, `safety-and-hooks.test.ts`, `mcp-e2e.test.ts`.
