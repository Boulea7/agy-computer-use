# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 22 passed](https://img.shields.io/badge/tests-22%20passed-brightgreen.svg)](../tests/)

Languages: [`简体中文`](../README.md) · [`繁體中文`](README_ZH-TW.md) · [`日本語`](README_JA.md)

> Clean-room open-source **macOS Native Desktop + Real Chrome Computer Use runtime** and **Google AntiGravity native plugin**.
>
> Combines OpenAI Codex-style **persistent JS REPL & incremental AX diffs**, Peekaboo/cua-driver-style **Swift 6 native desktop control + Apple Vision OCR**, Claude Code-style **high-DPI `zoom`**, **real logged-in Chrome control**, and an interactive **AntiGravity Control Deck MCP App** inside just **4 core model tools**.

---

## Why `agy-computer-use`?

- **AntiGravity built-in `browser` subagent** is browser-only, strips cookies/auth headers, lacks macOS desktop app control, lacks persistent REPL batching, lacks Vision OCR, and lacks `zoom`.
- **Standalone OSS tools (`Peekaboo`, `cua-driver`, `playwright-mcp`, `Stagehand`)** cover individual primitives, yet separate desktop from browser or expose dozens of stateless tools that multiply round-trips and context bloat.
- **`agy-computer-use` v0.6** unifies `desktop.*` and `chrome.*` inside a single persistent JS REPL (`cua_exec`), adding local **Apple Vision OCR**, **Human Takeover Guard**, **password-manager protection**, **structured `extract()` & `WebMCP`**, **stale-ref self-healing**, and an interactive **Control Deck UI**.

### Measured Local Benchmarks (`npm run bench`)

> Tested on macOS 27.0.1 (`arm64`), Node.js `v26.13.1`, and headless Google Chrome 158 (40-row SaaS dashboard fixture + live Antigravity window):

| Benchmark | v0.3 | **v0.6 Measured** | Payload / Est. Tokens | Notes |
|---|---:|---:|---:|---|
| macOS `desktop.listWindows()` (median) | 1.1 ms | **0.8 ms** | — | Parallel AX title enrichment + warm `serve` |
| macOS `desktop.getWindowState()` initial / unchanged | 22.4 / 12.9 ms | **6.1 / 5.5 ms** | 2,522 / **148 chars** | **3.67x faster** (batched AX IPC); **-94.1%** diff tokens |
| macOS `ScreenCaptureKit` capture (`1440x810` JPEG) | 77.1 ms | **80.7 ms** | 142.6 KB | Hardware-accelerated, on-demand |
| **Apple Vision `desktop.ocr()` (fast)** | — | **98.0 ms** | **39 recognized items** | Local multi-script (EN/ZH/JA) without VLM screenshot tax |
| Chrome 158 Raw CDP `getFullAXTree` JSON | 6.7 ms | 6.2 ms | 238,139 chars (~59.5k tokens) | Unpruned baseline |
| Chrome 158 Compact AX (`tab.ax.snapshot`) | 7.5 ms | 9.5 ms | 22,557 chars (~5.6k tokens) | **-90.5%** vs raw CDP |
| Chrome 158 **Incremental AX Diff** (after click) | 10.0 ms | **7.7 ms** | **468 chars (~117 tokens)** | **-99.8%** vs raw CDP (stable `eN` refs + self-heal) |
| Chrome 158 Readable Markdown (`tab.content()`) | 1.6 ms | **1.0 ms** | 971 chars (~243 tokens) | Ideal for reading & research |
| **Chrome 158 Structured `tab.extract()`** | — | **1.0 ms** | 1 table x 40 rows | Deterministic JSON tables, headings, fields & links |
| **Batched 5-step `cua_exec` REPL turn** | 142.6 ms | **63.3 ms** | 1 MCP call | **2.25x faster** via adaptive settle + `MutationObserver` |

---

## Key Capabilities

- **macOS Native Bridge (`desktop.*` -> `AGY Computer Use.app`)**:
  - Signed standalone TCC bundle (`com.boulea7.agy-computer-use`, `LSUIElement: true`) with fail-closed sensitive-app blocking (`1Password`, Apple `Passwords`, `Keychain Access`, `Bitwarden`, `KeePassXC`, overridable in `policy.json`)
  - AX trees (`snapshotId`-bound), multi-display inventory (`listDisplays`), window framing (`setWindowFrame`, `minimizeWindow`), and menu bar control (`listMenus`, `clickMenu`)
  - Local Apple `Vision` OCR (`desktop.ocr`, `desktop.clickText`) across English, Simplified/Traditional Chinese, and Japanese
  - Unicode-safe `CGEvent` typing, `postToPid` background keys, 220ms orange click ripple, floating HUD, global `Esc` abort (`USER_ABORTED`), Human Mouse Takeover Guard (`USER_INTERRUPTED`), SoM (`annotate: true`), and 2x `zoom(rect)`
- **Real Chrome Control (`chrome.*` -> MV3 Extension / Direct CDP)**:
  - `AGY Chrome Bridge` MV3 extension over `127.0.0.1:18792` (256-bit token + Chrome Native Messaging zero-copy auto-pairing) + `DevToolsActivePort` / `:9222` CDP fallback
  - Fail-closed `chrome.user.claimTab(tab)` verifying `tabId + title + url`, plus single-retry stale-ref self-healing in `tab.ax.click()`
  - Playwright-style locators (`locator`, `getByRole`, `getByText`, `getByLabel`, `getByPlaceholder`, `getByTestId`), `tab.selectOption()`, `tab.extract()`, `tab.webmcp()` (`navigator.modelContext`), `tab.setInputFiles()`, sanitized `tab.network()`, `tab.frames()` / `evalInFrame()`, `tab.getDialog()` / `handleDialog()`, `tab.drag()`, `tab.content()`, Web SoM, and 2x `tab.zoom()`
- **Deep AntiGravity Cross-Surface Integration & Control Deck (App 2.0 + CLI `agy` + IDE + SDK)**:
  - Passes `agy plugin validate --strict` with 0 findings, ships `cua-operator` agent, and mounts the single-file strict-CSP **CUA Control Deck MCP App** (`ui://agy-cua/control-deck.html`) on `cua_status` (`aux_pane` entrypoint + `structuredContent`) with a unified 200-entry redacted `ActionLog` and interactive buttons (`Refresh`, `Hide HUD`, `Clear Abort`, `Release Chrome Tabs`).
  - Simultaneous App + CLI + IDE coexistence via Primary/Peer Chrome relay multiplexing + automatic failover, per-PID IPC sockets (`sockets/mcp-<pid>.sock`), and PATH-resilient GUI launch scripts — see [ANTIGRAVITY_SURFACES.md](ANTIGRAVITY_SURFACES.md).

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
