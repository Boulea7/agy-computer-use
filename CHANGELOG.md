# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.0] - 2026-11-26

### Added & Improved
- **Local Apple Vision OCR & Text-Based Clicking** (`native/macos-bridge/Sources/AgyMacOSBridge/OCREngine.swift`):
  - Added `desktop.ocr({ windowId, displayId, region, query, level })` (`en-US`, `zh-Hans`, `zh-Hant`, `ja-JP`) returning top-left UI coordinates (`98.0 ms` end-to-end / `39` items recognized on live desktop window) and `desktop.clickText({ windowId, text, exact, index })` for canvas/custom/non-AX UIs without Vision LLM screenshot bloat.
- **Multi-Display Awareness & Window Ergonomics** (`WindowManager.swift`, `CaptureEngine.swift`, `macos-client.ts`):
  - Added `desktop.listDisplays()`, `displayId` routing for `screenshot()` / `zoom()` / `ocr()` / `clickText()`, `desktop.setWindowFrame()`, and `desktop.minimizeWindow()`.
- **Human-Agent Safety & Visual Feedback** (`HUDController.swift`, `InputEngine.swift`, `src/core/app-policy.ts`, `src/core/action-log.ts`):
  - **Human Mouse Takeover Guard** (`guardTakeover` + `desktop.setGuardTakeover`): detects manual cursor drift (>80px) outside agent moves and raises `USER_INTERRUPTED` alongside global `Esc` abort (`USER_ABORTED`).
  - **Click Ripple Indicator**: HUD overlay renders a brief 220ms translucent orange ripple at synthetic click coordinates.
  - **Fail-Closed Sensitive App Policy**: Blocks password managers (1Password, Apple Passwords, Keychain Access, Bitwarden, KeePassXC) by default with `policy.json` (`allowApps`/`denyApps`) overrides (`SENSITIVE_APP_BLOCKED`).
  - **Sanitized Action Audit Ring Buffer (`ActionLog`)**: Unified 200-entry redacted ring buffer exposed via `desktop.history()`, `chrome.history()`, and `cua_status` (`actionHistory`, `actionStats`).
- **Web Extraction, WebMCP & Stale-Ref Self-Healing** (`src/chrome/page-scripts.ts`, `src/chrome/tab-session.ts`):
  - Added `tab.extract()` (structured headings, tables [`1.0 ms` on 40-row fixture], forms, standalone fields, links), `tab.selectOption()`, `tab.webmcp().discover()` & `.call()` (`navigator.modelContext`), and single-retry stale-ref self-healing in `tab.ax.click()` when a cached DOM node is replaced with matching role+name.
- **AntiGravity Interactive MCP App Control Deck (`src/ui/` + `ui://agy-cua/control-deck.html`)**:
  - Built self-contained strict-CSP single-file HTML bundle (`dist/ui/control-deck.html`, `text/html;profile=mcp-app`) powered by `@modelcontextprotocol/ext-apps` + `esbuild`, attached to `cua_status` (`aux_pane` entrypoint `"CUA Control Deck"` + `structuredContent`) and app-only `cua_deck_action` (`Refresh`, `Hide HUD`, `Clear Abort`, `Release Chrome Tabs`).
- **Verification**: Expanded test suite to 22 tests (`tests/app-policy-and-log.test.ts` + updated `chrome-cdp-real.test.ts` + `mcp-e2e.test.ts`); all 22 tests passing.

## [0.5.0] - 2026-11-26

### Changed & Optimized
- **Modular Layering & Barrel Index (`docs/PROJECT_INDEX.md`)**:
  - Decomposed 1,071-line `src/chrome/browser-client.ts` into `keys.ts`, `page-scripts.ts`, `tab-session.ts`, and a ~240-line orchestrator.
  - Split `AXMenuEngine` into `native/macos-bridge/Sources/AgyMacOSBridge/MenuEngine.swift`.
  - Extracted bounded JPEG retention into `src/core/screenshots.ts` (`0700` dir, `0600` files, automatic pruning past `maxFiles`).
  - Added layer barrel exports (`src/core/index.ts`, `src/chrome/index.ts`, `src/desktop/index.ts`, `src/mcp/index.ts`).
- **Dead-Code Cleanup & Strict Compiler Gates**:
  - Enabled `"noUnusedLocals": true` and `"noUnusedParameters": true` across `tsconfig.json` and `tsconfig.test.json`.
  - Removed unused `PatternBindings` in `src/core/repl.ts`, dead `lineSet` allocation in `src/core/ax-diff.ts`, and unused `noopSettle` in `src/chrome/browser-client.ts`.
- **Codex-Aligned Performance Optimizations**:
  - **macOS Batched AX IPC**: Replaced 12 sequential AX calls per node with single-IPC `AXUIElementCopyMultipleAttributeValues` (cutting initial `axSnapshot` from `22.4 ms` -> **`6.1 ms`**, **3.67x faster**) and parallelized `enrichWindowTitlesViaAX` across apps (`listWindows` median **`0.8 ms`**).
  - **Adaptive DOM Quiet Settle & Event-Driven `waitFor`**: Replaced fixed 120ms post-action sleeps and 100ms polling with `requestAnimationFrame` + `MutationObserver` quiet settle (with modal-dialog race protection) and `MutationObserver` `waitFor` (cutting 5-step batched Chrome REPL turn from `142.6 ms` -> **`69.0 ms`**, **2.07x faster**).
  - **REPL AST Transform Cache**: Added 64-entry LRU cache in `transformReplCode`.
  - **Parallel CDP Domain Enable**: Parallelized the 6 `chrome.debugger.sendCommand` domain enables inside `packages/chrome-extension/background.js`.

## [0.4.0] - 2026-11-26

### Added
- **AntiGravity Cross-Surface Parity (App 2.0 + CLI `agy` + IDE + Python SDK)**:
  - **Multi-Client Chrome Relay Multiplexing & Automatic Failover** (`src/chrome/relay-server.ts`): When App, CLI, and IDE run simultaneously, the first instance binds `127.0.0.1:18792` (`role: "primary"`) and exposes an authenticated `/peer` WebSocket endpoint; secondary instances attach transparently (`role: "peer"`, `state: "proxied"`) and automatically promote to Primary if the Primary exits.
  - **Per-PID IPC Sockets** (`src/core/ipc-control.ts`, `hooks/on-stop.sh`): Migrated from a single `control.sock` to `~/.config/agy-computer-use/sockets/mcp-<pid>.sock` with dead-PID pruning so concurrent surfaces never overwrite each other's cleanup socket.
  - **GUI Minimal-PATH Launchers** (`antigravity-plugin/scripts/launch-mcp.sh`, `hooks/on-stop.sh`): Resolves `node` (`mise`, `nvm`, Homebrew) and `python3` reliably inside macOS `.app` / IDE GUI subprocesses.
  - **Eager Tool Loading + MCP Instructions**: Configured `cua_exec` and `cua_status` with `"eager": true` and `timeoutSeconds: 180` in `mcp_config.json`, plus server `instructions` in `src/mcp/server.ts`.
  - **Cross-Surface `cua-operator` Agent**: Updated YAML frontmatter (`mainAgent: true`, `subagent: true`, `inheritMcp: true`, `skills`) without brittle tool allowlists so `agy --agent cua-operator`, App 2.0, and IDE all load it cleanly and pass `agy plugin validate --strict`.
  - **Workspace & Python SDK Installer Flags**: Added `--workspace <dir>` and `--sdk-mcp <dir>` to `scripts/install-antigravity-plugin.mjs` and surface checks to `npm run doctor`.
  - Added `tests/multi-client-relay.test.ts` and [docs/ANTIGRAVITY_SURFACES.md](docs/ANTIGRAVITY_SURFACES.md).

## [0.3.0] - 2026-11-26

### Added
- **macOS Menu Bar & Background Keys**: `desktop.listMenus()`, `desktop.clickMenu({ path })` (with automatic `AXMenu` unwrapping & system Apple menu safety guard), and `desktop.pressKey({ ..., background: true })` via `CGEvent.postToPid`.
- **Chrome Enterprise Controls**:
  - `tab.setInputFiles()` with strict upload path sanitization (blocks `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/agy-computer-use`, `/System`, `/Library`, `/etc`).
  - `tab.network()` capturing sanitized request/response/failure telemetry (never logs cookies, `Authorization` headers, or bodies, and redacts sensitive URL query parameters).
  - `tab.frames()` and `tab.evalInFrame()` for isolated iframe inspection.
  - `tab.drag()` smooth pointer drag and `locator.screenshot()` 2x element capture.
- **Reproducible Benchmark Suite**: Added `scripts/benchmark.mjs` (`npm run bench`) measuring real macOS 27 + Google Chrome 158 latency and token reduction.
- **Full Open-Source Repository Suite**: Added multilingual READMEs (`zh-CN`, `EN`, `zh-TW`, `JA`), `COMPARISON.md`, `ARCHITECTURE.md`, `INSTALLATION.md`, `EXAMPLES.md`, governance files (`CONTRIBUTING`, `CODE_OF_CONDUCT`, `SECURITY`, `PRIVACY`, `SUPPORT`, `AUTHORS`), and `.github/` CI/Release workflows & issue/PR templates.

## [0.2.0] - 2026-11-25

### Added
- Standalone signed `AGY Computer Use.app` (`com.boulea7.agy-computer-use`, `LSUIElement: true`) with atomic build replacement to preserve arm64 code-signature & TCC state.
- AX window title enrichment in `WindowManager.swift` even when Screen Recording permission is off.
- Non-activating floating status HUD (`desktop.showHud()` / `desktop.hideHud()`) and global `Esc` emergency abort (`AbortState`).
- Zero-dependency CDP Playwright-style locator engine (`tab.locator`, `getByRole`, `getByText`, `getByLabel`, `getByPlaceholder`, `getByTestId`) with Shadow DOM piercing.
- `tab.ax.write()`, `tab.waitFor()`, `desktop.waitFor()`, `tab.content()` Markdown extractor, `tab.getDialog()` / `handleDialog()`, Web Set-of-Mark overlays, and `DevToolsActivePort` auto-discovery.
- Chrome Native Messaging host (`com.boulea7.agy_chrome_bridge`) & `npm run pair:chrome` zero-copy auto-pairing.
- Stable AX ref recycling in `AXDiffStore` plus real headless Google Chrome 158 E2E integration tests.

## [0.1.0] - 2026-11-25

### Added
- Initial clean-room Swift 6 macOS bridge (`AXUIElement` + `ScreenCaptureKit` + `CGEvent`), persistent `acorn`-based JS REPL MCP server (`cua_exec`, `cua_reset`, `cua_status`, `cua_end_turn`), `AXDiffStore`, `AGY Chrome Bridge` MV3 extension, and native AntiGravity plugin bundle.
