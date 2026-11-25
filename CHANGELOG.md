# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
