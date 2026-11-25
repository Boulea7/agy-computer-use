# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 27 passed](https://img.shields.io/badge/tests-27%20passed-brightgreen.svg)](../tests/)

Languages: [`简体中文`](../README.md) · [`繁體中文`](README_ZH-TW.md) · [`日本語`](README_JA.md)

> Clean-room open-source **macOS Native Desktop + Real Chrome Computer Use runtime** and **Google AntiGravity native plugin**.
>
> Unifies OpenAI Codex-style **persistent JS REPL & incremental AX diffs**, Peekaboo/cua-driver-style **Swift 6 native desktop control + Apple Vision OCR**, Claude Code-style **high-DPI `zoom`**, **prompt-injection/domain/loop guardrails**, **offline HTML trace replay**, and an interactive **AntiGravity Control Deck MCP App** inside just **4 core model tools**.

---

## Why `agy-computer-use`?

- **AntiGravity built-in `browser` subagent** is browser-only, strips cookies/auth headers, lacks macOS desktop app control, lacks persistent REPL batching, lacks Vision OCR, and lacks `zoom`.
- **Standalone OSS tools (`Peekaboo`, `cua-driver`, `agent-browser`, `Stagehand`, `Midscene`)** each solve pieces of OS or web automation, yet separate desktop from Chrome or lack unified safety guardrails and live cockpit UI.
- **`agy-computer-use` v0.7** unifies `desktop.*`, `chrome.*`, and `trace.*` in one persistent JS REPL (`cua_exec`), adding **`interactiveOnly` first-turn pruning**, **hit-test occlusion detection & `tab.find()`**, **hidden injection filtering + `LoopGuard` circuit breaker**, **wildcard domain policies**, **`restoreCursor` pointer safety**, and **offline HTML replay**.

### Measured Local Benchmarks (`npm run bench`)

> Tested on macOS 27.0.1 (`arm64`), Node.js `v26.13.1`, and headless Google Chrome 158 (40-row SaaS dashboard fixture + live Antigravity window):

| Benchmark | v0.3 | **v0.7 Measured** | Payload / Est. Tokens | Notes |
|---|---:|---:|---:|---|
| macOS `desktop.listWindows()` (median) | 1.1 ms | **0.6 ms** | — | Parallel AX title enrichment + warm `serve` |
| macOS `desktop.getWindowState()` initial / unchanged | 22.4 / 12.9 ms | **6.4 / 5.7 ms** | 2,440 / **148 chars** | **3.50x faster** (batched AX IPC); **-93.9%** diff tokens |
| macOS `ScreenCaptureKit` capture (`1440x810` JPEG) | 77.1 ms | **82.7 ms** | 220.7 KB | Hardware-accelerated, on-demand |
| **Apple Vision `desktop.ocr()` (fast)** | — | **90.6 ms** | **43 recognized items** | Local multi-script (EN/ZH/JA) without VLM screenshot tax |
| Chrome 158 Raw CDP `getFullAXTree` JSON | 6.7 ms | 8.2 ms | 238,139 chars (~59.5k tokens) | Unpruned baseline |
| Chrome 158 Compact AX (`tab.ax.snapshot`) | 7.5 ms | 8.0 ms | 22,557 chars (~5.6k tokens) | **-90.5%** vs raw CDP |
| **Chrome 158 `interactiveOnly: true` AX** | — | **6.9 ms** | **4,062 chars (~1,016 tokens)** | **-98.3% vs raw CDP (-82.0% vs compact)** |
| Chrome 158 **Incremental AX Diff** (after click) | 10.0 ms | **6.5 ms** | **468 chars (~117 tokens)** | **-99.8%** vs raw CDP (dual-plane stale-ref self-heal) |
| **Chrome 158 Semantic Search (`tab.find()`)** | — | **1.7 ms** | 1 ranked hit | Shadow DOM + relevance rank + occlusion flag |
| Chrome 158 Readable Markdown (`tab.content()`) | 1.6 ms | **1.5 ms** | 971 chars (~243 tokens) | Hidden `display:none` / offscreen traps filtered |
| **Chrome 158 Structured `tab.extract()`** | — | **0.9 ms** | 1 table x 40 rows | Deterministic JSON tables, headings, fields & links |
| **Batched 5-step `cua_exec` REPL turn** | 142.6 ms | **65.2 ms** | 1 MCP call | **2.19x faster** via adaptive settle + `MutationObserver` |

---

## Key Capabilities

- **macOS Native Bridge (`desktop.*` -> `AGY Computer Use.app`)**:
  - Signed standalone TCC bundle (`com.boulea7.agy-computer-use`, `LSUIElement: true`) with fail-closed sensitive-app blocking (`1Password`, Apple `Passwords`, `Keychain Access`, `Bitwarden`, `KeePassXC`) and `policy.json` overrides
  - AX trees with `interactiveOnly` pruning and single-retry stale-ref self-healing, multi-display inventory (`listDisplays`), window framing (`setWindowFrame`, `minimizeWindow`), and menu bar control (`listMenus`, `clickMenu`)
  - Local Apple `Vision` OCR (`desktop.ocr`, `desktop.clickText`) across English, Simplified/Traditional Chinese, and Japanese
  - Unicode-safe `CGEvent` typing, `postToPid` background keys, optional `restoreCursor: true`, 220ms orange click ripple, floating HUD, global `Esc` abort (`USER_ABORTED`), Human Mouse Takeover Guard (`USER_INTERRUPTED`), SoM (`annotate: true`), and 2x `zoom(rect)`
- **Real Chrome Control (`chrome.*` -> MV3 Extension / Direct CDP)**:
  - `AGY Chrome Bridge` MV3 extension over `127.0.0.1:18792` (256-bit token + Chrome Native Messaging auto-pairing + `{ active: false }` quiet background tabs) + `DevToolsActivePort` / `:9222` CDP fallback
  - Fail-closed `chrome.user.claimTab(tab)`, wildcard domain `allowDomains`/`denyDomains`/`readOnlyDomains`, `tab.ax.click()` self-healing, and hidden CSS/offscreen injection filtering
  - Playwright-style locators w/ 4-quadrant `elementFromPoint` occlusion checks (`{ force: true }` override), `tab.find()`, `tab.setViewport()`, `tab.selectOption()`, `tab.extract()`, `tab.webmcp()` (`navigator.modelContext`), `tab.setInputFiles()`, sanitized `tab.network()`, `tab.frames()`, JS dialogs, `tab.drag()`, `tab.content()`, Web SoM, and 2x `tab.zoom()`
- **Guardrails, Offline Trace Replay & Control Deck (App 2.0 + CLI `agy` + IDE + SDK)**:
  - Passes `agy plugin validate --strict` with 0 findings, protects against runaway loops (`LoopGuard`, 120-action budget) & prompt injections, exports standalone filterable HTML trace replays via `trace.exportHtml()`, and mounts the **Safety & Guardrails** **CUA Control Deck** (`ui://agy-cua/control-deck.html`) on `cua_status`. See [ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md).

---

## Quick Start

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
npm run install:agy
npm run doctor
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
