# Comparative Analysis & Benchmarks

This document compares **11 major Computer Use & browser automation approaches** in 2026 and presents **reproducible local benchmarks** captured with `npm run bench -- --json`.

---

## 1. Lessons from 2026 Benchmarks (OSWorld, ScreenSpot-Pro, Cua-Bench)

- **Pure-pixel loops struggle on high-DPI UIs**: *ScreenSpot-Pro* shows that small icons and dense toolbars in 4K creative/IDE applications cause frequent coordinate errors when agents rely exclusively on compressed full-screen images.
- **Accessibility trees + element refs transform precision**: Grounding actions on structured A11y/DOM trees reduces coordinate ambiguity while eliminating the "OCR token tax".
- **Latency dominates end-to-end UX (*OSWorld-Human*)**: Agents that perform one tool call per click suffer compounding LLM round-trip overhead. Batching multi-step flows inside a persistent **Code-Mode JS REPL** cuts both round-trips and wall-clock latency dramatically.

---

## 2. 11-System Architectural Matrix

| System / Project | Native macOS Apps | Real Logged-In Chrome | Persistent JS REPL Batching | Incremental AX Diff | High-DPI Crop (`zoom`) | Menu Bar & Background Keys | Distribution & License |
|---|---|---|---|---|---|---|---|
| **OpenAI Codex (`unified-computer-use` + `chrome`)** | Yes (`SkyComputerUseService`) | Yes (Native Messaging ext) | Yes (`cua_repl`, 3 tools) | Yes (`tab.ax.write`) | Partial (window shots) | Yes / Partial | Proprietary, requires ChatGPT.app |
| **Claude Code (`computer_use` + Chrome)** | Yes (macOS preview) | Restricted (domain allow/blocklists) | No (per-turn batching) | No | Yes (`zoom` tool) | Hotkeys | Proprietary, Claude CLI/Desktop |
| **AntiGravity Built-in (`browser` subagent)** | No | No (strips cookies/auth) | No | No | No | No | Built-in isolated browser |
| **`steipete/Peekaboo`** | Yes (Swift 6 + SCK + AX) | No | No (CLI-first) | No | No (`see --annotate`) | Yes | Open-source MIT (macOS 15+) |
| **`trycua/cua` (`cua-driver`)** | Yes (Rust, cross-OS) | No | No (~50 MCP tools) | No | No | Window-scoped | Open-source |
| **`amontlabs/lcu`** | Yes (wraps Codex runtime) | No | Depends on harness | Reuses Codex | No | Reuses Codex | Open-source wrapper over proprietary ChatGPT.app |
| **`microsoft/playwright-mcp` (Extension)** | No | Yes (Playwright ext) | No (granular MCP tools) | Full snapshots | No | No | Open-source Apache-2.0 |
| **`ChromeDevTools/chrome-devtools-mcp`** | No | Needs debug port | No | No | No | No | Open-source |
| **`BrowserMCP/mcp` / `anomalyco/browser-control`** | No | Yes (MV3 extension) | No | No | No | No | Open-source |
| **`Browser-Use` / `Stagehand`** | No | Via CDP setup | SDK / custom loops | No | No | No | Open-source frameworks |
| **`agy-computer-use` (v0.3)** | **Yes (`AGY Computer Use.app`)** | **Yes (MV3 Ext + Direct CDP)** | **Yes (`cua_exec`, 4 tools)** | **Yes (`AXDiffStore` w/ stable ref recycling)** | **Yes (`desktop.zoom`, `tab.zoom`, `locator.screenshot`)** | **Yes (`listMenus`/`clickMenu` + `postToPid`)** | **100% Clean-Room MIT** |

---

## 3. Reproducible Benchmark Results (`npm run bench`)

Measured directly on **macOS 27.0.1 (`arm64`)**, **Node.js `v26.13.1`**, and **headless Google Chrome 158** against a realistic 40-row SaaS dashboard fixture and a live Antigravity window:

### macOS Native Bridge (`AGY Computer Use.app`)

| Metric | v0.3 Baseline | **v0.5 Optimized** | Payload / Est. Tokens | Improvement |
|---|---:|---:|---:|---|
| `desktop.listWindows()` (5-run median) | 1.1 ms | **0.8 ms** | — | Parallel AX title enrichment + warm `serve` |
| `desktop.getWindowState()` initial AX tree | 22.4 ms | **6.1 ms** | 2,606 chars (~652 tokens) | **-72.8% latency** (12 -> 1 Mach IPC via `CopyMultipleAttributeValues`) |
| `desktop.getWindowState()` unchanged diff | 12.9 ms | **5.6 ms** | 148 chars (~37 tokens) | **-56.6% latency**, **94.3% token reduction** |
| `ScreenCaptureKit` capture (`1440x810` JPEG) | 77.1 ms | **76.9 ms** | 171,824 bytes | Hardware-accelerated window/display capture |

### Google Chrome 158 (40-Row SaaS Dashboard Fixture)

| Perception / Action Mode | v0.3 Baseline | **v0.5 Optimized** | Payload / Est. Tokens | Reduction / Speedup |
|---|---:|---:|---:|---|
| Raw CDP `Accessibility.getFullAXTree` JSON | 6.7 ms | 7.1 ms | 238,139 chars (~59,535 tokens) | Baseline (raw JSON) |
| Pruned Compact AX (`tab.ax.snapshot`) | 7.5 ms | 8.2 ms | 22,557 chars (~5,640 tokens) | **-90.5% tokens** |
| **Incremental AX Diff (after click mutation)** | 10.0 ms | **7.6 ms** | **468 chars (~117 tokens)** | **-99.8% tokens** (-97.9% vs compact) |
| Readable Markdown (`tab.content()`) | 1.6 ms | **1.5 ms** | 971 chars (~243 tokens) | Best for article/docs reading |
| Viewport JPEG Screenshot | 51.7 ms | 53.2 ms | 106,197 bytes | Optional `w1..wN` SoM overlay |
| **Batched 5-step REPL turn** (`fill` + `click` + `waitFor` + `snapshot` + `network`) | 142.6 ms | **69.0 ms** | 1 MCP call | **2.07x faster (-51.6% latency)** via adaptive settle + `MutationObserver` |

Reproduce anytime on your own machine:

```bash
npm run build
npm run bench
```
