# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 30 passed](https://img.shields.io/badge/tests-30%20passed-brightgreen.svg)](../tests/)

Languages: [`简体中文`](../README.md) · [`繁體中文`](README_ZH-TW.md) · [`日本語`](README_JA.md)

> Clean-room open-source **macOS Native Desktop + Real Chrome Computer Use runtime** and **Google AntiGravity native plugin**.
>
> Unifies OpenAI Codex-parity **persistent JS REPL (auto-emitting `tab.ax.write()`, turn-scoped tab cleanup, 4-tier confirmations, `help(topic)`)**, Peekaboo/cua-driver-style **Swift 6 native control + Apple Vision OCR**, Claude Code-style **high-DPI `zoom`**, **prompt-injection/domain/loop guardrails**, **offline HTML trace replay**, a unified **`agy-cua` CLI**, and an interactive **AntiGravity Control Deck MCP App** inside just **4 core model tools**.

---

## Why `agy-computer-use`?

- **AntiGravity built-in `browser` subagent** is browser-only, strips cookies/auth headers, lacks macOS desktop app control, lacks persistent REPL batching, lacks Vision OCR, lacks offline trace replay, and lacks `zoom`.
- **Standalone OSS tools (`Peekaboo`, `cua-driver`, `agent-browser`, `Stagehand`, `Midscene`)** solve isolated OS or web primitives, yet separate desktop from Chrome or lack unified guardrails and live cockpit UI.
- **`agy-computer-use` v0.8** unifies `desktop.*`, `chrome.*`, `trace.*`, and `docs.*` cleanly across modular layers (`bridge-transport`, `tab-ax`, `tab-media`), pairing full **Codex parity** (`nameSession`, `markDeliverable`/`markHandoff`, `tab.ax.get`/`write`/`paste`/`selectText`/`duration`, `desktop.getState`/`getApp`, `agy-cua` CLI) with **`interactiveOnly` pruning**, **hit-test occlusion detection**, and **HTML trace replay**.

### Measured Local Benchmarks (`npm run bench`)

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

---

## Key Capabilities

- **macOS Native Bridge (`desktop.*` -> `MacOSBridgeTransport` -> `AGY Computer Use.app`)**:
  - Signed standalone TCC bundle (`com.boulea7.agy-computer-use`, `LSUIElement: true`) with fail-closed sensitive-app blocking (`1Password`, Apple `Passwords`, `Keychain Access`, `Bitwarden`, `KeePassXC`) and `policy.json` overrides
  - Codex-parity discovery (`desktop.getState()`, `desktop.getApp()`), AX trees (`interactiveOnly` + `disableDiffing` alias + single-retry stale-ref self-healing), multi-display inventory (`listDisplays`), window framing (`setWindowFrame`, `minimizeWindow`), menu bar (`listMenus`, `clickMenu`), and Apple `Vision` OCR (`ocr`, `clickText`)
  - Unicode-safe `CGEvent` typing, `postToPid` background keys, optional `restoreCursor: true`, 220ms orange click ripple, floating HUD, global `Esc` abort (`USER_ABORTED`), Human Mouse Takeover Guard (`USER_INTERRUPTED`), SoM (`annotate: true`), and 2x `zoom(rect)`
- **Real Chrome Control (`chrome.*` -> MV3 Extension / Direct CDP)**:
  - `AGY Chrome Bridge` MV3 extension over `127.0.0.1:18792` (256-bit token + Chrome Native Messaging auto-pairing + 50s pong-timeout auto-recovery + XSS-safe popup) with `chrome.nameSession(name)` tab grouping, `{ active: false }` background tabs, and `DevToolsActivePort` / `:9222` CDP fallback
  - **Turn-Scoped Tab Cleanup**: Tracks tab `origin` (`user` vs `agent`) and `tab.markDeliverable()` / `tab.markHandoff()` / `tab.requestUserTakeover()`; `endTurn(false)` closes unmarked temporary agent tabs while releasing deliverable/user tabs open and preserving handoff tabs across one turn
  - Modular `tab-ax`, `tab-media`, `tab-session`, `locators`: auto-emitting `tab.ax.write()` vs silent `tab.ax.get()`, `paste()`, `selectText()`, `duration` hold clicks/keys, Playwright locators (`.last()`, `.filter({ hasText })`, `.innerText()`, `.isEnabled()`, `.selectOption()`, `.setChecked()`, `.dblclick()`, `.press()`, 4-quadrant occlusion checks), `tab.find()`, `tab.setViewport()`, `tab.url()`/`title()`/`waitForURL()`/`waitForLoadState()`, `tab.extract()`, `tab.webmcp()`, `tab.clipboard`, `tab.setInputFiles()`, `tab.network()`, `tab.frames()`, JS dialogs, SoM & `zoom()`
- **Guardrails, Unified CLI, Trace Replay & Control Deck (App 2.0 + CLI `agy` + IDE + SDK)**:
  - Built-in `help(topic)` / `docs.list()` (`confirmations` 4-tier friction policy, `tab-cleanup`, etc.), `LoopGuard` (120-action budget), prompt-injection scanning, offline HTML trace replay (`trace.exportHtml()`), unified `agy-cua` CLI (`status`, `doctor`, `policy --init`, `traces`), and **CUA Control Deck** (`ui://agy-cua/control-deck.html`) with `chrome.sessionName` and tab origin/mark badges. See [ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md).

---

## Quick Start

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
npm run install:agy
npm run cli -- status
```

See [INSTALLATION.md](INSTALLATION.md) for Chrome Native Messaging pairing, macOS TCC setup, Claude Code / Codex / Cursor configs, and [EXAMPLES.md](EXAMPLES.md) for runnable recipes.

---

## Documentation

- [Project Index & Module Map](PROJECT_INDEX.md)
- [Comparative Matrix & Benchmarks](COMPARISON.md)
- [Architecture & Protocols](ARCHITECTURE.md)
- [Installation Guide](INSTALLATION.md)
- [REPL Examples Cookbook](EXAMPLES.md)
- [Deep Research Report (Chinese)](RESEARCH_REPORT.md)
- [Changelog](../CHANGELOG.md) · [Contributing](../docs/CONTRIBUTING_EN.md) · [Security](../SECURITY.md) · [Privacy](../PRIVACY.md)

## License

MIT License — see [LICENSE](../LICENSE).
