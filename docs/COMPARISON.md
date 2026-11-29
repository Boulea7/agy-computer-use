# Comparative Analysis & Benchmarks

This document compares **11 major Computer Use & browser automation approaches** in 2026 and presents **reproducible local benchmarks** captured with `npm run bench -- --json`.

---

## 1. Lessons from 2026 Benchmarks (OSWorld, ScreenSpot-Pro, Cua-Bench)

- **Pure-pixel loops struggle on high-DPI UIs**: *ScreenSpot-Pro* shows that small icons and dense toolbars in 4K creative/IDE applications cause frequent coordinate errors when agents rely exclusively on compressed full-screen images.
- **Accessibility trees + element refs transform precision**: Grounding actions on structured A11y/DOM trees reduces coordinate ambiguity while eliminating the "OCR token tax".
- **Latency dominates end-to-end UX (*OSWorld-Human*)**: Agents that perform one tool call per click suffer compounding LLM round-trip overhead. Batching multi-step flows inside a persistent **Code-Mode JS REPL** cuts both round-trips and wall-clock latency dramatically.

---

## 2. 11-System Architectural Matrix

| System / Project | Native macOS Apps | Real Logged-In Chrome | Persistent JS REPL Batching | Incremental AX Diff | Local Vision OCR / ClickText | Structured Extract / WebMCP | High-DPI Crop (`zoom`) | Interactive Safety & Audit Deck | License |
|---|---|---|---|---|---|---|---|---|---|
| **OpenAI Codex (`unified-computer-use` + `chrome`)** | Yes (`SkyComputerUseService`) | Yes (Native Messaging ext) | Yes (`cua_repl`, 3 tools) | Yes (`tab.ax.write`) | Partial | WebMCP aware | Partial (window shots) | Human interruption | Proprietary (ChatGPT.app) |
| **Claude Code (`computer_use` + Chrome)** | Yes (macOS preview) | Restricted (domain lists) | No (per-turn batching) | No | Partial | No | Yes (`zoom` tool) | Permission prompts | Proprietary |
| **AntiGravity Built-in (`browser` subagent)** | No | No (strips cookies/auth) | No | No | No | No | No | Origin prompts | Built-in isolated browser |
| **`steipete/Peekaboo`** | Yes (Swift 6 + SCK + AX) | No | No (CLI-first) | No | No (`see --annotate`) | No | No | AppleScript/AX guards | Open-source MIT |
| **`trycua/cua` (`cua-driver`)** | Yes (Rust, cross-OS) | No | No (~50 MCP tools) | No | External VLM | No | No | VM isolation | Open-source |
| **`UI-TARS` / `Midscene` / `Stagehand`** | Partial (Desktop VLM / SDK) | CDP / SDK only | SDK loops | DOM/VLM grounding | VLM / OCR heavy | `extract()` / self-heal | Crop variants | Basic | Open-source |
| **`microsoft/playwright-mcp` (Extension)** | No | Yes (Playwright ext) | No (granular MCP tools) | Full snapshots | No | No | No | No | Apache-2.0 |
| **`ChromeDevTools/chrome-devtools-mcp`** | No | Needs debug port | No | No | No | No | No | No | Open-source |
| **`BrowserMCP/mcp` / `anomalyco/browser-control`** | No | Yes (MV3 extension) | No | No | No | No | No | No | Open-source |
| **`agy-computer-use` (v0.8.0)** | **Yes (`AGY Computer Use.app` w/ `getState` + `restoreCursor`)** | **Yes (MV3 Ext w/ `nameSession` & turn cleanup + CDP)** | **Yes (`cua_exec`, 4 model tools + auto-emitting `ax.write`)** | **Yes (`AXDiffStore` + `interactiveOnly` + dual-plane self-heal)** | **Yes (Apple Vision `ocr` / `clickText`)** | **Yes (`tab.extract()`, `tab.find()`, `tab.webmcp()`)** | **Yes (`desktop.zoom`, `tab.zoom`, `locator.screenshot`)** | **Yes (4-Tier Confirmations + Guards + HTML Trace + MCP App Deck)** | **100% Clean-Room MIT** |

---

## 3. Reproducible Benchmark Results (`npm run bench`)

Measured directly on **macOS 27.0.1 (`arm64`)**, **Node.js `v26.13.1`**, and **headless Google Chrome 158** against a realistic 40-row SaaS dashboard fixture and a live Antigravity window:

### macOS Native Bridge (`AGY Computer Use.app`)

| Metric | v0.3 Baseline | **v0.8.0 Measured** | Payload / Est. Tokens | Improvement / Note |
|---|---:|---:|---:|---|
| `desktop.listWindows()` (5-run median) | 1.1 ms | **0.7 ms** | — | Parallel AX title enrichment + warm `serve` |
| `desktop.getWindowState()` initial AX tree | 22.4 ms | **7.4 ms** | 3,038 chars (~760 tokens) | **3.03x faster** (12 -> 1 Mach IPC via `CopyMultipleAttributeValues`) |
| `desktop.getWindowState()` unchanged diff | 12.9 ms | **7.5 ms** | 149 chars (~38 tokens) | **95.1% token reduction** |
| `ScreenCaptureKit` capture (`1440x810` JPEG) | 77.1 ms | **84.8 ms** | 240,545 bytes | Hardware-accelerated window/display capture |
| **Apple Vision `desktop.ocr()` (fast)** | N/A | **93.9 ms** | **43 recognized items** | Local multi-script (EN/ZH/JA) without VLM screenshot tax |

### Google Chrome 158 (40-Row SaaS Dashboard Fixture)

| Perception / Action Mode | v0.3 Baseline | **v0.8.0 Measured** | Payload / Est. Tokens | Reduction / Speedup |
|---|---:|---:|---:|---|
| Raw CDP `Accessibility.getFullAXTree` JSON | 6.7 ms | 7.2 ms | 238,139 chars (~59,535 tokens) | Baseline (raw JSON) |
| Pruned Compact AX (`tab.ax.snapshot`) | 7.5 ms | 10.3 ms | 22,557 chars (~5,640 tokens) | **-90.5% tokens** |
| **Interactive-Only AX (`interactiveOnly: true`)** | N/A | **6.9 ms** | **4,062 chars (~1,016 tokens)** | **-98.3% vs raw CDP (-82.0% vs compact)** |
| **Incremental AX Diff (after click mutation)** | 10.0 ms | **6.6 ms** | **468 chars (~117 tokens)** | **-99.8% tokens** (-97.9% vs compact) |
| **Semantic Element Search (`tab.find()`)** | N/A | **2.2 ms** | 1 ranked hit (Shadow DOM + occlusion) | Zero-shot ranked locator discovery |
| Readable Markdown (`tab.content()`) | 1.6 ms | **1.2 ms** | 971 chars (~243 tokens) | Best for article/docs reading (hidden traps stripped) |
| **Structured Data (`tab.extract()`)** | N/A | **0.9 ms** | 1 table x 40 rows | Deterministic JSON tables, headings, fields & links |
| Viewport JPEG Screenshot | 51.7 ms | **33.9 ms** | 106,197 bytes | Optional `w1..wN` SoM overlay |
| **Batched 5-step REPL turn** (`fill` + `click` + `waitFor` + `snapshot` + `network`) | 142.6 ms | **64.3 ms** | 1 MCP call | **2.22x faster (-54.9% latency)** via adaptive settle + `MutationObserver` |

Reproduce anytime on your own machine:

```bash
npm run build
npm run bench
```
