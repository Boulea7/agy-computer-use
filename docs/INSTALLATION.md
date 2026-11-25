# Installation & Setup Guide

## Prerequisites
- **macOS 14.0+** (tested on **macOS 27.0.1 arm64**)
- **Xcode Command Line Tools / Swift 5.10+** (`swift --version`)
- **Node.js 20+** (`node --version`)
- **Google Chrome** (optional, for browser automation)

---

## 1. Clone & Build

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm install
npm run build
npm run test:ts
```

`npm run build` compiles:
1. `dist/bin/agy-macos-bridge` (Swift arm64 Release binary)
2. `dist/app/AGY Computer Use.app` (signed `LSUIElement` TCC carrier bundle)
3. `dist/` (TypeScript MCP server, REPL, Chrome relay, Native Messaging host, and `doctor` CLI)

---

## 2. Install into Your AI Client

### Option A: Google AntiGravity (Full Native Plugin)

```bash
npm run install:agy
npm run doctor
```

This installs the plugin bundle (MCP server, `Stop` hook, rules, `SKILL.md`, and `cua-operator` subagent) into `~/.gemini/config/plugins/agy-computer-use/` without touching `~/.gemini/config/config.json`.

Reload or toggle **AGY Computer Use** under AntiGravity Customizations (`customization://agy-computer-use`).

### Option B: Claude Code CLI

```bash
claude mcp add agy_cua -s user --transport stdio -- node /ABSOLUTE/PATH/TO/agy-computer-use/dist/index.js
```

### Option C: OpenAI Codex CLI

Append to `~/.codex/config.toml`:

```toml
[mcp_servers.agy_cua]
command = "node"
args = ["/ABSOLUTE/PATH/TO/agy-computer-use/dist/index.js"]
```

### Option D: Cursor / Other MCP Clients

Add a stdio MCP server pointing to:
- **Command**: `node`
- **Args**: `["/ABSOLUTE/PATH/TO/agy-computer-use/dist/index.js"]`

---

## 3. macOS TCC Permissions

1. **Accessibility** (`System Settings > Privacy & Security > Accessibility`):
   Required for `desktop.*` AX inspection, window title enrichment, menu bar control, and mouse/keyboard injection. Grant to your terminal / AntiGravity app (and `AGY Computer Use.app` if prompted).
2. **Screen Recording** (`System Settings > Privacy & Security > Screen & System Audio Recording`):
   Required for `desktop.screenshot()`, `annotate: true`, and `desktop.zoom()`. Structural AX queries (`getWindowState`, `listWindows`, `listMenus`) continue working even if Screen Recording is turned off.

---

## 4. Chrome Real-Browser Bridge (Optional)

### Mode A: AGY Chrome Bridge MV3 Extension (Recommended — Preserves Logins)

1. Open `chrome://extensions` in Google Chrome and toggle **Developer mode** ON.
2. Click **Load unpacked** and select `<repo>/packages/chrome-extension/`.
3. Open the **AGY Chrome Bridge** popup and copy the displayed 32-character Extension ID.
4. Register the Native Messaging host once for zero-copy pairing:
   ```bash
   npm run pair:chrome -- --extension-id <your-extension-id>
   ```
5. Click **Auto-Pair** in the extension popup (status changes to **Connected**).

> **Manual fallback**: Run `npm run doctor -- --show-token`, paste the token into the popup, verify port `18792`, and click **Save & Connect**.

### Mode B: Direct CDP Fallback (No Extension)

Start a Chromium instance with `--remote-debugging-port=9222` (or set `AGY_CUA_CDP_URL=http://127.0.0.1:<port>`). If `AGY Chrome Bridge` is disconnected, `chrome.*` automatically connects via CDP (or reads Chrome's `DevToolsActivePort`).

---

## 5. Verification

```bash
npm run doctor
```

Confirm:
- `swiftBinary.ok === true` and points to `AGY Computer Use.app`
- `macosPermissions.axTrusted === true`
- `replSelfTest.ok === true`
- `antigravityPlugin.installed === true`
