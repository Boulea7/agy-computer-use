# agy-computer-use

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](../LICENSE)
[![Platform: macOS arm64](https://img.shields.io/badge/macOS-14.0%2B%20(arm64)-000000.svg)](../native/macos-bridge/Package.swift)
[![Swift 6](https://img.shields.io/badge/Swift-6-F05138.svg)](../native/macos-bridge/Package.swift)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](../package.json)
[![Tests: 20 passed](https://img.shields.io/badge/tests-20%20passed-brightgreen.svg)](../tests/)

Languages: [`简体中文`](../README.md) · [`繁體中文`](README_ZH-TW.md) · [`日本語`](README_JA.md)

> Clean-room open-source **macOS Native Desktop + Real Chrome Computer Use runtime** and **Google AntiGravity native plugin**.
>
> Combines OpenAI Codex-style **persistent JS REPL & incremental AX diffs**, Peekaboo/cua-driver-style **Swift 6 native desktop control**, Claude Code-style **high-DPI `zoom`**, and **real logged-in Chrome control** inside just **4 MCP tools**.

---

## Why `agy-computer-use`?

- **AntiGravity built-in `browser` subagent** is browser-only, strips cookies/auth headers, lacks macOS desktop app control, lacks persistent REPL batching, and lacks `zoom`.
- **Standalone OSS tools (`Peekaboo`, `cua-driver`, `playwright-mcp`)** already deliver 85–90% of raw OS/browser primitives, yet separate desktop from browser and expose dozens of stateless tools that multiply LLM round-trips and context bloat.
- **`agy-computer-use` v0.3** unifies `desktop.*` and `chrome.*` inside a single persistent JS REPL (`cua_exec`), cutting context overhead by up to **99.8%** on incremental UI updates while running multi-step flows in one turn.

### Measured Local Benchmarks (`npm run bench`)

> Tested on macOS 27.0.1 (`arm64`), Node.js `v26.13.1`, and headless Google Chrome 158 (40-row SaaS dashboard fixture):

| Benchmark | v0.3 | **v0.5** | Payload / Est. Tokens | Notes |
|---|---:|---:|---:|---|
| macOS `desktop.listWindows()` (median) | 1.1 ms | **0.8 ms** | — | Parallel AX title enrichment + warm `serve` |
| macOS `desktop.getWindowState()` initial / unchanged | 22.4 / 12.9 ms | **6.1 / 5.6 ms** | 2,606 / **148 chars** | **-72.8% latency** (batched AX IPC); **-94.3%** diff tokens |
| macOS `ScreenCaptureKit` capture (`1440x810` JPEG) | 77.1 ms | **76.9 ms** | 171.8 KB | Hardware-accelerated, on-demand |
| Chrome 158 Raw CDP `getFullAXTree` JSON | 6.7 ms | 7.1 ms | 238,139 chars (~59.5k tokens) | Unpruned baseline |
| Chrome 158 Compact AX (`tab.ax.snapshot`) | 7.5 ms | 8.2 ms | 22,557 chars (~5.6k tokens) | **-90.5%** vs raw CDP |
| Chrome 158 **Incremental AX Diff** (after click) | 10.0 ms | **7.6 ms** | **468 chars (~117 tokens)** | **-99.8%** vs raw CDP (stable `eN` refs) |
| Chrome 158 Readable Markdown (`tab.content()`) | 1.6 ms | **1.5 ms** | 971 chars (~243 tokens) | Ideal for reading & research |
| **Batched 5-step `cua_exec` REPL turn** | 142.6 ms | **69.0 ms** | 1 MCP call | **2.07x faster** via adaptive settle + `MutationObserver` |

---

## Key Capabilities

- **macOS Native Bridge (`desktop.*` -> `AGY Computer Use.app`)**:
  - Signed standalone TCC bundle (`com.boulea7.agy-computer-use`, `LSUIElement: true`)
  - AX trees with snapshot-bound `snapshotId` verification & AX window title enrichment (works even when Screen Recording is off)
  - Menu bar inspection & clicking (`desktop.listMenus`, `desktop.clickMenu`)
  - Unicode-safe `CGEvent` typing, shortcuts, drag/scroll, plus optional `postToPid` background keystrokes
  - `ScreenCaptureKit` window/display capture + Set-of-Mark (`annotate: true`) + 2x `zoom(rect)` + floating HUD & global `Esc` abort
- **Real Chrome Control (`chrome.*` -> MV3 Extension / Direct CDP)**:
  - `AGY Chrome Bridge` MV3 extension over `127.0.0.1:18792` (256-bit token + Chrome Native Messaging zero-copy auto-pairing) + `DevToolsActivePort` / `:9222` CDP fallback
  - Fail-closed `chrome.user.claimTab(tab)` verifying `tabId + title + url`
  - Playwright-style locators (`locator`, `getByRole`, `getByText`, `getByLabel`, `getByPlaceholder`, `getByTestId`) with Shadow DOM piercing, trusted mouse events, and element `.screenshot()`
  - `tab.setInputFiles()` (blocking `~/.ssh`, `~/.aws`, `/etc`, etc.), sanitized `tab.network()`, `tab.frames()` / `tab.evalInFrame()`, `tab.getDialog()` / `handleDialog()`, `tab.drag()`, `tab.content()`, Web SoM, and 2x `tab.zoom()`
- **Deep AntiGravity Cross-Surface Integration (App 2.0 + CLI `agy` + IDE + SDK)**:
  - Passes `agy plugin validate --strict` with 0 findings (`plugin.json`, `mcp_config.json` with `cua_exec`/`cua_status` `eager: true`, `Stop` hook `on-stop.sh`, `AGENTS.md`, `SKILL.md`, and `cua-operator` agent usable as both subagent and `agy --agent cua-operator`).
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
