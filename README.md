# agy-computer-use (v0.2)

Clean-room **macOS Desktop + Real Chrome Computer Use** runtime & **Google AntiGravity** plugin bundle.

It combines:
- **OpenAI Codex-style Persistent JS REPL (`cua_exec`)** with cross-turn variable persistence, batched multi-step actions, **incremental AX tree diffs**, Playwright-style web locators (`tab.locator`, `tab.getByRole`, `tab.getByLabel`, `tab.getByText`), smart waiting (`tab.waitFor` / `desktop.waitFor`), Markdown content extraction (`tab.content()`), and JS dialog control (`tab.getDialog()` / `tab.handleDialog()`).
- **Peekaboo / cua-driver-style Native Swift 6 Bundle (`AGY Computer Use.app`)** using macOS `AXUIElement` (including AX-enriched window titles even without Screen Recording), `ScreenCaptureKit`, `CGEvent`, snapshot-bound `snapshotId` validation, Set-of-Mark `annotate` overlays, and a non-activating **floating HUD + global `Esc` emergency abort**.
- **Claude Code-style High-DPI `zoom(rect)`** (desktop & web) and an isolated **`cua-operator` subagent** to protect main conversation context.
- **Dual-Mode Chrome Bridge**: a clean-room MV3 Chrome extension (`AGY Chrome Bridge`) with **Native Messaging zero-copy auto-pairing** + token-authenticated `127.0.0.1` WebSocket relay (fail-closed `claimTab` verification), plus `DevToolsActivePort` / `--remote-debugging-port` CDP fallback.

See [docs/RESEARCH_REPORT.md](docs/RESEARCH_REPORT.md) for the full technical survey of the 2026 Computer Use ecosystem, OpenAI Codex internals, open-source alternatives, and AntiGravity adaptation design.

## Architecture

```text
AntiGravity (Plugin: rules + skill + Stop hook + cua-operator subagent)
  └── MCP stdio: agy_cua (cua_exec, cua_reset, cua_status, cua_end_turn)
        ├── Persistent VM JS REPL + Unified AX Diff Store
        ├── desktop.* -> AGY Computer Use.app (`agy-macos-bridge serve`)
        │                  (AXUIElement + ScreenCaptureKit + CGEvent + Floating HUD/Esc)
        └── chrome.*  -> WebSocket Relay (127.0.0.1:18792) <-> AGY Chrome Bridge MV3
                      -> Direct CDP Fallback (127.0.0.1:9222 / DevToolsActivePort)
```

## Quick Start

```bash
npm install
npm run build
npm run test:ts
npm run install:agy
npm run doctor
```

### 1. macOS Permissions (TCC)
The native bridge is packaged as a signed standalone bundle `dist/app/AGY Computer Use.app` (`com.boulea7.agy-computer-use`) so macOS TCC permissions persist cleanly across rebuilds:
- **Accessibility**: Required for `desktop.*` AX inspection, window title enrichment, and input (`System Settings > Privacy & Security > Accessibility`).
- **Screen Recording**: Required for `desktop.screenshot()`, `annotate: true`, and `desktop.zoom()` (`System Settings > Privacy & Security > Screen & System Audio Recording`). AX tree queries and window titles continue working even when Screen Recording is off.

### 2. Real Chrome Control (Optional)
1. Open `chrome://extensions` in Google Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `packages/chrome-extension/`.
3. **Zero-copy Auto-Pair (recommended)**: Copy the extension ID shown in the AGY Chrome Bridge popup and run once:
   ```bash
   npm run pair:chrome -- --extension-id <your-32-char-extension-id>
   ```
   Then click **Auto-Pair** in the extension popup.
   *(Manual fallback: run `npm run doctor -- --show-token` and paste the token into the popup.)*

### 3. AntiGravity Plugin
Running `npm run install:agy` installs the plugin bundle into `~/.gemini/config/plugins/agy-computer-use/` (leaving your `config.json` untouched). Reload or open AntiGravity Customizations to toggle **AGY Computer Use**.

## Security Model
- Local relay binds strictly to `127.0.0.1` and authenticates via a 256-bit random token stored at `~/.config/agy-computer-use/pairing.json` (`0600`).
- `chrome.user.claimTab(tabObj)` is **fail-closed**: it verifies exact `tabId`, `url`, and `title` against live tabs and blocks `chrome://`, `chrome-extension://`, `devtools://`, `javascript:`, and system `file://` URLs.
- Built-in safety rules prohibit bypassing CAPTCHAs/anti-bot checks or executing payments/credentials/destructive actions without explicit user confirmation.
