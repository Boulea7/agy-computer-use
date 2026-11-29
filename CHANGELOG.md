# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.8.0] - 2026-11-29

### Added & Refactored (Codex-Parity & Structural Reorganization)
- **Built-in Topic Docs Catalog & REPL Ergonomics (`src/core/docs-catalog.ts`, `src/core/repl.ts`)**:
  - Added indexed runtime playbooks (`overview`, `accessibility`, `tab-cleanup`, `confirmations`, `interruption`, `screenshots`, `safety`, `webmcp`, `desktop`), encoding the 4-tier Action Confirmation Friction Policy, turn-scoped tab cleanup discipline, and natural interruption reporting via `docs.list()`, `docs.get(topic)`, and `help(topic)`.
  - Added `display(shot)` image attachment alias and `PersistentRepl.emitText()` hook for auto-emitting `tab.ax.write()`.
- **Codex Chrome Lifecycle, Extension Hardening & `tab.ax.*` / Locator Parity**:
  - **Turn-Scoped Tab Cleanup & Session Naming (`src/chrome/browser-client.ts`, `tab-session.ts`, `packages/chrome-extension/background.js`)**: Tracks `origin` (`"user"` | `"agent"`) and turn-scoped marks (`tab.markDeliverable()`, `tab.markHandoff()`, `tab.requestUserTakeover()`); `endTurn(false)` closes unmarked temporary agent tabs, releases deliverable/user tabs open, and preserves handoff tabs across one turn. Added `chrome.nameSession(name)` synced to Chrome tab group titles, 50s pong-timeout WebSocket auto-recovery, and XSS-safe DOM rendering in `popup.js`.
  - **Modular Chrome Layer (`src/chrome/tab-ax.ts`, `tab-media.ts`, `locators.ts`)**: Split `tab-session.ts` media & AX subsystems into dedicated modules; added `tab.ax.get()`, auto-emitting `tab.ax.write()`, `tab.ax.paste()`, `tab.ax.selectText()`, `duration` holds on `click()`/`pressKey()`, `disableDiffing` alias, `tab.url()`, `tab.title()`, `tab.waitForURL()`, `tab.waitForLoadState()`, `tab.clipboard`, plus `.last()`, `.filter({ hasText })`, `.innerText()`, `.isEnabled()`, `.dblclick()`, `.press()`, `.selectOption()`, and `.setChecked()` on `TabLocator`.
- **macOS Transport Split & Convenience Helpers (`src/desktop/bridge-transport.ts`, `macos-client.ts`)**:
  - Extracted `MacOSBridgeTransport` process/NDJSON layer and added `desktop.getState()`, `desktop.getApp(nameOrBundle)`, and `disableDiffing` alias.
- **Unified `agy-cua` CLI & Control Deck Upgrade (`src/cli/agy-cua.ts`, `src/ui/`)**:
  - Added `agy-cua` CLI entrypoint (`status`, `doctor`, `policy --init`, `traces`, `version`, `help`) alongside Control Deck display of `chrome.sessionName` and tab `origin`/`turnMark` badges.
- **Verification**: Expanded test suite to 30 tests (`tests/v08-codex-parity.test.ts` + updated `chrome-cdp-real.test.ts` & `mcp-e2e.test.ts`); 30/30 passing.

## [0.7.0] - 2026-11-26

### Added & Improved
- **Layered Security: Indirect Prompt-Injection Guard, Domain Policies & LoopGuard** (`src/core/injection-guard.ts`, `src/core/app-policy.ts`, `src/core/loop-guard.ts`):
  - Filtered hidden CSS/offscreen/`aria-hidden` prompt-injection traps from `tab.content()` and `tab.extract()` (`src/chrome/page-scripts.ts`), and added regex heuristics across web AX/Markdown/extract & macOS AX/OCR outputs (`[SECURITY WARNING: ...]`).
  - Extended `~/.config/agy-computer-use/policy.json` with wildcard `allowDomains`, `denyDomains`, and `readOnlyDomains` enforced across navigation, `claimTab`, and mutating tab actions (`DOMAIN_BLOCKED` / `DOMAIN_READ_ONLY`).
  - Added `LoopGuard` per-`cua_exec` action budget (`maxActionsPerExec = 120` -> `ACTION_BUDGET_EXCEEDED`), 3x repeated identical failure detection, and 3x unchanged UI-hash stall warnings after mutations.
- **Standalone Offline HTML Trace Replay (`src/core/trace-recorder.ts` + `trace.*` REPL Builtin)**:
  - Records up to 150 sanitized steps and 25 JPEG thumbnails (`0700` dir, `0600` files, pruned past 20 exports); exports single-file dark/light filterable HTML replay reports via `trace.exportHtml()` or Control Deck **Export Trace**.
- **`interactiveOnly` AX Compression, Desktop Self-Healing & Background/Cursor Polish**:
  - Added `interactiveOnly: true` to `AXDiffStore.format()`, `desktop.getWindowState()`, and `tab.ax.snapshot()`/`write()`, reducing the 40-row dashboard from `238,139` chars (~59.5k tokens) down to `4,062` chars (~1,016 tokens, **-98.3% vs raw CDP**, **-82.0% vs compact AX**).
  - Added single-retry stale-ref self-healing (`role + name`) in `desktop.click()`, `restoreCursor?: boolean` cursor restoration in Swift `InputEngine` / `OCREngine`, and live `aborted` / `guardTakeover` flags in `desktop.status()`.
- **Chrome Actionability & Ergonomics (`src/chrome/locators.ts`, `page-scripts.ts`, `tab-session.ts`, `background.js`)**:
  - Added Shadow-DOM-piercing `elementFromPoint` hit-test occlusion detection in `TabLocator.click()` (probing 4 inset quadrants before raising actionable overlay errors, overridable via `{ force: true }`).
  - Added `tab.find(query, opts)` (`1.7 ms` semantic search with relevance score + occlusion state), `tab.setViewport()` mobile/DPI emulation (`Emulation.setDeviceMetricsOverride`), and `{ active: false }` quiet background tab creation inside the `"AGY"` tab group.
- **Upgraded Interactive Control Deck (`src/ui/`)**:
  - Added **Safety & Guardrails** card (`Injection`, `Loop/Stall`, `Domains`, `Blocked apps`, `Trace shots`), client-side audit filters (`All`, `Desktop`, `Chrome`, `System`, `Errors`), and **Toggle Guard** / **Export Trace** buttons (`cua_deck_action`).
- **Verification**: Expanded test suite to 27 tests (`tests/v07-guards-and-trace.test.ts` + updated `chrome-cdp-real.test.ts` & `mcp-e2e.test.ts`); all 27 tests passing.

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
