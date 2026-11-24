# agy-computer-use

Clean-room **macOS Desktop + Real Chrome Computer Use** runtime & **Google AntiGravity** plugin bundle.

It combines:
- **OpenAI Codex-style Persistent JS REPL (`cua_exec`)** with cross-turn variable persistence, batched multi-step actions, and **incremental AX tree diffs**.
- **Peekaboo / cua-driver-style Native Swift 6 Bridge (`agy-macos-bridge`)** using macOS `AXUIElement`, `ScreenCaptureKit`, and `CGEvent` (plus snapshot-bound `snapshotId` validation and Set-of-Mark `annotate` overlays).
- **Claude Code-style High-DPI `zoom(rect)`** and an isolated **`cua-operator` subagent** to protect main conversation context.
- **Dual-Mode Chrome Bridge**: a clean-room MV3 Chrome extension (`AGY Chrome Bridge`) communicating over a token-authenticated `127.0.0.1` WebSocket relay (with fail-closed `claimTab` verification), plus direct `--remote-debugging-port` CDP fallback.

See [docs/RESEARCH_REPORT.md](docs/RESEARCH_REPORT.md) for the full technical survey of the 2026 Computer Use ecosystem, OpenAI Codex internals, open-source alternatives, and AntiGravity adaptation design.

## Architecture

```text
AntiGravity (Plugin: rules + skill + Stop hook + cua-operator subagent)
  └── MCP stdio: agy_cua (cua_exec, cua_reset, cua_status, cua_end_turn)
        ├── Persistent VM JS REPL + Unified AX Diff Store
        ├── desktop.* -> agy-macos-bridge serve (Swift 6: AX + ScreenCaptureKit + CGEvent)
        └── chrome.*  -> WebSocket Relay (127.0.0.1:18792) <-> AGY Chrome Bridge MV3
                      -> Direct CDP Fallback (127.0.0.1:9222)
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
- **Accessibility**: Required for `desktop.*` AX inspection and input (`System Settings > Privacy & Security > Accessibility`).
- **Screen Recording**: Required for `desktop.screenshot()`, `annotate: true`, and `desktop.zoom()` (`System Settings > Privacy & Security > Screen & System Audio Recording`). AX tree queries continue working even when Screen Recording is off.

### 2. Real Chrome Control (Optional)
1. Open `chrome://extensions` in Google Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select `packages/chrome-extension/`.
3. Print your local pairing token:
   ```bash
   npm run doctor -- --show-token
   ```
4. Open the **AGY Chrome Bridge** extension popup, verify port `18792`, paste the pairing token, and click **Save & Connect**.

### 3. AntiGravity Plugin
Running `npm run install:agy` installs the plugin bundle into `~/.gemini/config/plugins/agy-computer-use/` (leaving your `config.json` untouched). Reload or open AntiGravity Customizations to toggle **AGY Computer Use**.

## Security Model
- Local relay binds strictly to `127.0.0.1` and authenticates via a 256-bit random token stored at `~/.config/agy-computer-use/pairing.json` (`0600`).
- `chrome.user.claimTab(tabObj)` is **fail-closed**: it verifies exact `tabId`, `url`, and `title` against live tabs and blocks `chrome://`, `chrome-extension://`, `devtools://`, `javascript:`, and system `file://` URLs.
- Built-in safety rules prohibit bypassing CAPTCHAs/anti-bot checks or executing payments/credentials/destructive actions without explicit user confirmation.
