# agy-computer-use

[简体中文](../README.md) · [繁體中文](README_ZH-TW.md) · English · [日本語](README_JA.md) · [Русский](README_RU.md)

[![CI](https://github.com/Boulea7/agy-computer-use/actions/workflows/ci.yml/badge.svg)](../.github/workflows/ci.yml) · [MIT](../LICENSE) · [macOS 14+](../native/macos-bridge/Package.swift) · [Node.js 20+](../package.json)

Inspect macOS windows and Chrome pages in one MCP session. Start with the accessibility tree (AX) to find controls, then use Apple Vision OCR for custom-drawn text. The JavaScript REPL keeps window and tab references between calls.

## Build and connect

Use macOS 14+, Xcode Command Line Tools, Swift 5.10+, Node.js 20+ and npm. Desktop automation works without Chrome. The full test suite (`npm run test:ts`) expects Google Chrome in `/Applications`.

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm ci
npm run build
```

> [The build for `45b91c8`](https://github.com/Boulea7/agy-computer-use/actions/runs/46279116100/job/141397026137) failed on an `@main` conflict in the native Swift bridge. Check that the build succeeds before connecting a client. If your archive omits the guides, use the [online documentation](https://github.com/Boulea7/agy-computer-use/tree/main/docs).

1. **Choose a client.** For AntiGravity, run `npm run install:agy` to install the plugin in `~/.gemini/config/plugins/agy-computer-use/`. In other MCP clients, start `node` over stdio with the absolute path to `dist/index.js` as its argument. Keep the build directory in place.
2. **Grant permissions as needed.** In System Settings → Privacy & Security, grant Accessibility to the app identified by macOS. Screenshots, zoom and desktop OCR also require Screen Recording.
3. **Optional Chrome pairing.** Start the MCP server. Enable Developer mode at `chrome://extensions` and load [AGY Chrome Bridge](../packages/chrome-extension/) unpacked. Replace the placeholder below with the extension ID. After running the command, click **Auto-Pair** in the popup and check for **Connected**.

```bash
npm run pair:chrome -- --extension-id YOUR_EXTENSION_ID
```

## Verify the session

Run `npm run doctor`. Both `swiftBinary.ok` and `replSelfTest.ok` should be `true`. If `macosPermissions.axTrusted` is `false`, check Accessibility permissions. Check `antigravityPlugin.installed` only for a global AntiGravity installation.

Call `cua_status` in the client. Pass the following snippet as the `code` field of `cua_exec` to see the window count and browser connection status without opening a page.

```js
emitText({ windows: (await desktop.listWindows()).length, backend: (await chrome.status()).backend })
```

For the extension, expect `backend` to be `extension`. A value of `cdp` indicates a direct browser connection. With no browser connected, expect `disconnected`.

Use `cua_reset` to clear variables and diff caches. Before calling `cua_end_turn`, use `tab.markDeliverable()` for pages to keep or `tab.markHandoff()` for human takeover. By default, unmarked temporary tabs created by the agent close at turn end. Connect only trusted clients and review traces for private data before sharing.

[Setup and troubleshooting](INSTALLATION.md) · [Recipes](EXAMPLES.md) · [Architecture](ARCHITECTURE.md) · [AntiGravity clients](ANTIGRAVITY_SURFACES.md) · [Module map](PROJECT_INDEX.md) · [Benchmarks](COMPARISON.md) · [Research](RESEARCH_REPORT.md) · [Changelog](../CHANGELOG.md) · [Contributing](CONTRIBUTING_EN.md) · [Security](../SECURITY.md) · [Privacy](../PRIVACY.md) · [Authors](../AUTHORS.md)

## Measured Local Benchmarks (`npm run bench`)

> Tested on macOS 27.0.1 (`arm64`), Node.js `v26.13.1`, and headless Google Chrome 158 (40-row SaaS dashboard fixture + live Antigravity window):

| Benchmark | v0.3 | **v0.8 Measured** | Payload / Est. Tokens | Notes |
|---|---:|---:|---:|---|
| macOS `desktop.listWindows()` (median) | 1.1 ms | **0.7 ms** | — | Parallel AX title enrichment + warm `serve` |
| macOS `desktop.getWindowState()` initial / unchanged | 22.4 / 12.9 ms | **7.4 / 7.5 ms** | 3,038 / **149 chars** | **3.03x faster** (batched AX IPC); **-95.1%** diff tokens |
| macOS `ScreenCaptureKit` capture (`1440x810` JPEG) | 77.1 ms | **84.8 ms** | 240.5 KB | Hardware-accelerated, on-demand |
| **Apple Vision `desktop.ocr()` (fast)** | — | **93.9 ms** | **43 recognized items** | Local multi-script (EN/ZH/JA) without VLM screenshot tax |
| Chrome 158 Raw CDP `getFullAXTree` JSON | 6.7 ms | 7.2 ms | 238,139 chars (~59.5k tokens) | Unpruned baseline |
| Chrome 158 Compact AX (`tab.ax.snapshot`) | 7.5 ms | 10.3 ms | 22,557 chars (~5.6k tokens) | **-90.5%** vs raw CDP |
| **Chrome 158 `interactiveOnly: true` AX** | — | **6.9 ms** | **4,062 chars (~1,016 tokens)** | **-98.3% vs raw CDP (-82.0% vs compact)** |
| Chrome 158 **Incremental AX Diff** (after click) | 10.0 ms | **6.6 ms** | **468 chars (~117 tokens)** | **-99.8%** vs raw CDP (dual-plane stale-ref self-heal) |
| **Chrome 158 Semantic Search (`tab.find()`)** | — | **2.2 ms** | 1 ranked hit | Shadow DOM + relevance rank + occlusion flag |
| Chrome 158 Readable Markdown (`tab.content()`) | 1.6 ms | **1.2 ms** | 971 chars (~243 tokens) | Hidden `display:none` / offscreen traps filtered |
| **Chrome 158 Structured `tab.extract()`** | — | **0.9 ms** | 1 table x 40 rows | Deterministic JSON tables, headings, fields & links |
| **Batched 5-step `cua_exec` REPL turn** | 142.6 ms | **64.3 ms** | 1 MCP call | **2.22x faster** via adaptive settle + `MutationObserver` |

## Key Capabilities

- **macOS Native Bridge (`desktop.*` -> `MacOSBridgeTransport` -> `AGY Computer Use.app`)**:
  - Signed standalone TCC bundle (`com.boulea7.agy-computer-use`, `LSUIElement: true`) with fail-closed sensitive-app blocking (`1Password`, Apple `Passwords`, `Keychain Access`, `Bitwarden`, `KeePassXC`) and `policy.json` overrides
  - Window discovery (`desktop.getState()`, `desktop.getApp()`), AX trees (`interactiveOnly` + `disableDiffing` alias + single-retry stale-ref self-healing), multi-display inventory (`listDisplays`), window framing (`setWindowFrame`, `minimizeWindow`), menu bar (`listMenus`, `clickMenu`), and Apple `Vision` OCR (`ocr`, `clickText`)
  - Unicode-safe `CGEvent` typing, `postToPid` background keys, optional `restoreCursor: true`, 220ms orange click ripple, floating HUD, global `Esc` abort (`USER_ABORTED`), Human Mouse Takeover Guard (`USER_INTERRUPTED`), SoM (`annotate: true`), and 2x `zoom(rect)`
- **Real Chrome Control (`chrome.*` -> MV3 Extension / Direct CDP)**:
  - `AGY Chrome Bridge` MV3 extension over `127.0.0.1:18792` (256-bit token + Chrome Native Messaging auto-pairing + 50s pong-timeout auto-recovery + XSS-safe popup) with `chrome.nameSession(name)` tab grouping, `{ active: false }` background tabs, and `DevToolsActivePort` / `:9222` CDP fallback
  - **Turn-Scoped Tab Cleanup**: Tracks tab `origin` (`user` vs `agent`) and `tab.markDeliverable()` / `tab.markHandoff()` / `tab.requestUserTakeover()`; `endTurn(false)` closes unmarked temporary agent tabs while releasing deliverable/user tabs open and preserving handoff tabs across one turn
  - Modular `tab-ax`, `tab-media`, `tab-session`, `locators`: auto-emitting `tab.ax.write()` vs silent `tab.ax.get()`, `paste()`, `selectText()`, `duration` hold clicks/keys, Playwright locators (`.last()`, `.filter({ hasText })`, `.innerText()`, `.isEnabled()`, `.selectOption()`, `.setChecked()`, `.dblclick()`, `.press()`, 4-quadrant occlusion checks), `tab.find()`, `tab.setViewport()`, `tab.url()`/`title()`/`waitForURL()`/`waitForLoadState()`, `tab.extract()`, `tab.webmcp()`, `tab.clipboard`, `tab.setInputFiles()`, `tab.network()`, `tab.frames()`, JS dialogs, SoM & `zoom()`
- **Guardrails, Unified CLI, Trace Replay & Control Deck (App 2.0 + CLI `agy` + IDE + SDK)**:
  - Built-in `help(topic)` / `docs.list()` (`confirmations` 4-tier friction policy, `tab-cleanup`, etc.), `LoopGuard` (120-action budget), prompt-injection scanning, offline HTML trace replay (`trace.exportHtml()`), unified `agy-cua` CLI (`status`, `doctor`, `policy --init`, `traces`), and **CUA Control Deck** (`ui://agy-cua/control-deck.html`) with `chrome.sessionName` and tab origin/mark badges. See [ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md).
