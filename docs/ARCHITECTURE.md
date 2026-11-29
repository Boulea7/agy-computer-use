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
        Safety["Safety Guards (URL / Upload / App & Domain Policy / Injection / LoopGuard)"]
        Trace["TraceRecorder (150-step / 25-thumb -> Offline HTML Replay)"]
        UI["MCP App Control Deck (ui://agy-cua/control-deck.html)"]
    end

    Server --> Core

    Core -->|"NDJSON stdio (warm serve)"| Swift["AGY Computer Use.app (Swift 6 arm64)"]
    Swift --> AXUI["AXUIElement + MenuBar + Displays + SnapshotStore"]
    Swift --> SCK["ScreenCaptureKit + Vision OCR + SoM + 2x Zoom"]
    Swift --> CGE["CGEvent (Foreground + postToPid) + Ripple + Takeover Guard"]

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
  - `CGWindowList` + `NSScreen` multi-display inventory (`list_displays`), `set_window_frame`, `minimize_window`, and AX title enrichment even when `screenRecording == false`
  - `ScreenCaptureKit` JPEG capture (`maxDimension: 1440`), `displayId` targeting, Set-of-Mark overlays, 2x `zoom(rect)`, and local Apple `Vision` (`VNRecognizeTextRequest` EN/ZH-Hans/ZH-Hant/JA) `ocr` + `click_text`
  - Non-activating floating HUD (`NSPanel`), 220ms orange click ripple indicator, global `Esc` abort (`AbortState`), Human Mouse Takeover Guard (`USER_INTERRUPTED` when manual pointer moves >80px outside agent motion), optional `restoreCursor` pointer restoration, macOS stale-ref self-healing in `desktop.click`, and optional `CGEvent.postToPid` background keystrokes.

### 2.4 Dual-Mode Chrome Bridge (`src/chrome/` + `packages/chrome-extension/`)
- **Mode A (Recommended)**: Unpacked MV3 extension `AGY Chrome Bridge` maintains a resilient WebSocket connection to `ws://127.0.0.1:<port>/ext?token=<token>` kept alive by `chrome.alarms`, 20s heartbeats with 50s pong-timeout auto-recovery, and zero-copy Chrome Native Messaging (`com.boulea7.agy_chrome_bridge`). Supports dynamic `chrome.nameSession(name)` Chrome tab group naming and `"USER"` handoff badge notices.
- **Mode B (Direct CDP Fallback)**: Automatically connects to `AGY_CUA_CDP_URL`, `http://127.0.0.1:9222`, or Chrome's `DevToolsActivePort` when no extension is attached.
- **Modular Tab Architecture & Lifecycle Cleanup**: Decoupled across `tab-ax.ts`, `tab-media.ts`, `tab-session.ts`, and `locators.ts`:
  - **Turn-Scoped Tab Cleanup**: Tracks tab `origin` (`user` vs `agent`) and turn-scoped marks (`tab.markDeliverable()`, `tab.markHandoff()`, `tab.requestUserTakeover()`); `endTurn(false)` closes unmarked temporary agent tabs while releasing deliverable/user tabs open and preserving handoff tabs across one turn.
  - **Codex AX & Playwright Locators**: `tab.ax.get()` (silent), `tab.ax.write()` (auto-emitting AX state/diffs), `tab.ax.paste()`, `tab.ax.selectText()`, press-and-hold `duration` on `click`/`pressKey`, plus `.last()`, `.filter({ hasText })`, `.innerText()`, `.isEnabled()`, `.dblclick()`, `.press()`, `.selectOption()`, `.setChecked()`, 4-quadrant occlusion checks, `tab.find()`, `tab.setViewport()`, `tab.waitForURL()`, `tab.waitForLoadState()`, `tab.extract()`, `tab.webmcp()`, and `tab.clipboard`.

### 2.5 Cross-Surface Multiplexing, Trace Replay & MCP App Control Deck (`v0.4.0`–`v0.8.0`)
- **Primary / Peer Chrome Relay**: The first running MCP process binds `127.0.0.1:18792` (`role: "primary"`), serving both `/ext` (MV3 extension) and `/peer` (sibling `agy_cua` servers from CLI/IDE/SDK). Secondary processes attach to `/peer` (`role: "peer"`, `state: "proxied"`) and automatically promote to Primary with jittered backoff if the Primary shuts down.
- **Per-PID IPC Sockets**: Each server binds `~/.config/agy-computer-use/sockets/mcp-<pid>.sock` after pruning dead PIDs; `on-stop.sh` broadcasts `end_turn` across all live sockets without interfering with sibling sessions.
- **Minimal-PATH GUI Launchers**: `antigravity-plugin/scripts/launch-mcp.sh` and `hooks/on-stop.sh` probe `mise`, `nvm`, Homebrew, and `/usr/bin` paths so Electron GUI hosts (`Antigravity.app`, `Antigravity IDE.app`) start reliably without interactive shell init.
- **Interactive Control Deck & Trace Replay (`src/ui/` -> `ui://agy-cua/control-deck.html`)**: Bundled into a single self-contained strict-CSP HTML file (`text/html;profile=mcp-app`) via `esbuild` + `@modelcontextprotocol/ext-apps`. Exposed on `cua_status` (`aux_pane` entrypoint + `structuredContent`) with app-only `cua_deck_action` (`refresh`, `hide_hud`, `clear_abort`, `release_tabs`, `toggle_takeover_guard`, `export_trace`), client-side audit filters, live `Safety & Guardrails` summary, and `trace.exportHtml()` offline session replay.

---

## 3. Security Boundaries

1. **Localhost-only pairing**: Relay listens strictly on `127.0.0.1`; pairing tokens are 256-bit random hex strings stored at `~/.config/agy-computer-use/pairing.json` (`0600`) and verified with `crypto.timingSafeEqual`.
2. **Fail-closed `claimTab`, Sensitive App & Domain Policies**: Rejects any tab whose live `url` or `title` drifted from `chrome.user.openTabs()`, blocks password managers (`1Password`, Apple `Passwords`/`密码`, `Keychain Access`, `Bitwarden`, `KeePassXC`) by default, and enforces wildcard `allowDomains` / `denyDomains` / `readOnlyDomains` configured in `~/.config/agy-computer-use/policy.json`.
3. **Indirect Prompt-Injection Defense & LoopGuard**: Strips CSS/offscreen/`aria-hidden` hidden DOM injection traps from page extraction, flags suspicious injection instructions across web/AX/OCR payloads (`[SECURITY WARNING: ...]`), caps `cua_exec` to 120 actions (`ACTION_BUDGET_EXCEEDED`), and warns on 3x repeated failures or 3x unchanged UI mutations.
4. **Human Control Priority**: Pressing `Esc` (`USER_ABORTED`) or moving the mouse away from the agent cursor (`USER_INTERRUPTED`) halts automated desktop input cleanly.
5. **Blocked schemes & protected paths**: Blocks `chrome://`, `chrome-extension://`, `devtools://`, `javascript:`, `data:`, and system `file://` URLs; `setInputFiles` blocks `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/agy-computer-use`, `~/.codex`, `~/.claude`, `~/.gemini`, `/System`, `/Library`, and `/etc`.
6. **Sanitized telemetry & Audit Log**: Network logs drop `Authorization`/`Cookie`/`Set-Cookie` headers and bodies, while `ActionLog` & `TraceRecorder` redact sensitive tokens, cookies, and query parameters (`token`, `api_key`, `secret`, `auth`, `password`, etc.).
7. **Policy guardrails**: AntiGravity rules & `cua-operator` prohibit solving CAPTCHAs/anti-bot checks or executing payments/credential entries/destructive actions without explicit human approval.
