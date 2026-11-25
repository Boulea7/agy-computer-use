# Architecture & Protocols

`agy-computer-use` is designed around a **4-tool persistent JavaScript REPL** backed by two decoupled execution planes (`desktop.*` for native macOS apps and `chrome.*` for real Chrome browsers) unified under one **AX Diff & Ref Recycling Engine**. See [PROJECT_INDEX.md](PROJECT_INDEX.md) for the complete module map and dependency DAG.

---

## 1. System Topology

```mermaid
flowchart LR
    Host["MCP Client (AntiGravity / Claude Code / Codex / Cursor)"] -->|"MCP stdio (4 tools)"| Server["agy-cua-mcp (Node.js)"]
    Hook["AntiGravity Stop Hook (on-stop.sh)"] -->|"Unix IPC sockets/mcp-<pid>.sock"| Server

    subgraph Core["Persistent Core Runtime"]
        REPL["Persistent VM REPL (acorn AST)"]
        AX["AXDiffStore (Prune + Stable Refs + Diff)"]
        Safety["Safety Guards (URL / Upload / Redaction)"]
    end

    Server --> Core

    Core -->|"NDJSON stdio (warm serve)"| Swift["AGY Computer Use.app (Swift 6 arm64)"]
    Swift --> AXUI["AXUIElement + MenuBar + SnapshotStore"]
    Swift --> SCK["ScreenCaptureKit + SoM + 2x Zoom"]
    Swift --> CGE["CGEvent (Foreground + postToPid) + HUD/Esc"]

    Core -->|"WS 127.0.0.1:18792 (256-bit token)"| Ext["AGY Chrome Bridge MV3 (chrome.debugger)"]
    Ext -->|"Native Messaging (4B LE framing)"| NM["native-host.js"]
    Core -->|"Direct CDP Fallback (9222 / DevToolsActivePort)"| CDP["Google Chrome CDP"]
```

---

## 2. Core Engineering Layers

### 2.1 Persistent JS REPL (`src/core/repl.ts`)
- Parses submitted code with `acorn` (`allowAwaitOutsideFunction`, `allowReturnOutsideFunction`).
- Rewrites top-level `const` / `let` / `var` (including object/array destructuring), `function`, and `class` declarations into `globalThis` assignments inside an isolated `vm.Context` while avoiding TDZ errors on re-declarations.
- Captures `console.*`, `emitText(...)`, and `emitImage(...)`, automatically stripping multi-kilobyte raw base64 payloads from text logs while emitting native MCP `{ type: "image", mimeType: "image/jpeg", data }` content blocks.

### 2.2 Unified AX Pruning, Stable Ref Recycling & Diff (`src/core/ax-diff.ts`)
- Normalizes both macOS `AXUIElement` trees and Chromium CDP `Accessibility.getFullAXTree` flat graphs into `NormalizedAXNode`.
- Collapses redundant transparent containers (`AXGroup`, `generic`, `div`, `ignored`) while preserving interactive widgets and semantic text.
- **Stable Ref Recycling**: Keys nodes by `dom:<backendDOMNodeId>:<role>#occ` (Chrome) or `path:<parent>/<role>:<identifier|name>#occ` (macOS). Inserting or updating elements near the top of a page **never shifts existing `eN` refs below**, ensuring accurate incremental diffs (`-` removed, `+` added, `... (N unchanged lines)`).

### 2.3 Native macOS Bridge (`native/macos-bridge/`)
- Packaged as a signed `LSUIElement` bundle `dist/app/AGY Computer Use.app` (`com.boulea7.agy-computer-use`) so macOS TCC permissions (`Accessibility` & `Screen Recording`) attach to a stable bundle identifier.
- Built with atomic `mktemp` + `codesign` + `mv -f` replacement to allocate a fresh APFS inode on every rebuild (preventing arm64 code-signature vnode cache kills).
- Runs in persistent `serve` mode with `RunLoop.main.run()` on the OS main thread and stdin reading on a dedicated worker thread, enabling:
  - `AXUIElement` tree capture & `snapshotId`-bound actions (`ax_click`, `ax_set_value`, `ax_action`)
  - `AXMenuBar` inspection (`list_menus`, `click_menu`) with 150ms per-app messaging timeouts
  - `CGWindowList` + AX title enrichment even when `screenRecording == false`
  - `ScreenCaptureKit` JPEG capture (`maxDimension: 1440`), Set-of-Mark overlays, and 2x `zoom(rect)`
  - Non-activating floating HUD (`NSPanel`) + global `Esc` abort (`AbortState`) + optional `CGEvent.postToPid` background keystrokes.

### 2.4 Dual-Mode Chrome Bridge (`src/chrome/` + `packages/chrome-extension/`)
- **Mode A (Recommended)**: Unpacked MV3 extension `AGY Chrome Bridge` maintains a resilient WebSocket connection to `ws://127.0.0.1:<port>/ext?token=<token>` kept alive by `chrome.alarms` + 20s heartbeats, with zero-copy auto-pairing over Chrome Native Messaging (`com.boulea7.agy_chrome_bridge`).
- **Mode B (Direct CDP Fallback)**: Automatically connects to `AGY_CUA_CDP_URL`, `http://127.0.0.1:9222`, or Chrome's `DevToolsActivePort` when no extension is attached.
- **Shared Tab Surface**: Both transports share `TabLocator` (Shadow DOM piercing + trusted `Input.dispatchMouseEvent` + element `screenshot()`), `tab.ax.snapshot/write`, `tab.waitFor`, `tab.content()`, `tab.setInputFiles()`, `tab.frames()` / `tab.evalInFrame()`, `tab.network()` (with sensitive query redaction and zero header/cookie capture), `tab.getDialog()` / `tab.handleDialog()`, `tab.drag()`, and `tab.zoom()`.

### 2.5 Cross-Surface Multiplexing & Failover (`v0.4.0`)
- **Primary / Peer Chrome Relay**: The first running MCP process binds `127.0.0.1:18792` (`role: "primary"`), serving both `/ext` (MV3 extension) and `/peer` (sibling `agy_cua` servers from CLI/IDE/SDK). Secondary processes attach to `/peer` (`role: "peer"`, `state: "proxied"`) and automatically promote to Primary with jittered backoff if the Primary shuts down.
- **Per-PID IPC Sockets**: Each server binds `~/.config/agy-computer-use/sockets/mcp-<pid>.sock` after pruning dead PIDs; `on-stop.sh` broadcasts `end_turn` across all live sockets without interfering with sibling sessions.
- **Minimal-PATH GUI Launchers**: `antigravity-plugin/scripts/launch-mcp.sh` and `hooks/on-stop.sh` probe `mise`, `nvm`, Homebrew, and `/usr/bin` paths so Electron GUI hosts (`Antigravity.app`, `Antigravity IDE.app`) start reliably without interactive shell init.

---

## 3. Security Boundaries

1. **Localhost-only pairing**: Relay listens strictly on `127.0.0.1`; pairing tokens are 256-bit random hex strings stored at `~/.config/agy-computer-use/pairing.json` (`0600`) and verified with `crypto.timingSafeEqual`.
2. **Fail-closed `claimTab`**: Rejects any tab whose live `url` or `title` drifted from the snapshot returned by `chrome.user.openTabs()`.
3. **Blocked schemes & protected paths**: Blocks `chrome://`, `chrome-extension://`, `devtools://`, `javascript:`, `data:`, and system `file://` URLs; `setInputFiles` blocks `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/agy-computer-use`, `~/.codex`, `~/.claude`, `~/.gemini`, `/System`, `/Library`, and `/etc`.
4. **Sanitized telemetry**: Network logs drop `Authorization`/`Cookie`/`Set-Cookie` headers and bodies, and redact sensitive query parameters (`token`, `api_key`, `secret`, `auth`, `password`, etc.).
5. **Policy guardrails**: AntiGravity rules & `cua-operator` prohibit solving CAPTCHAs/anti-bot checks or executing payments/credential entries/destructive actions without explicit human approval.
