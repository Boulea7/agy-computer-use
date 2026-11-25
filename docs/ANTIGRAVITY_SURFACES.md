# AntiGravity Cross-Surface Compatibility Guide (v0.4.0)

`agy-computer-use` is engineered and verified across every Google AntiGravity surface — including running **multiple surfaces simultaneously on the same Mac**:

| Surface | Tested Version | Plugin / MCP Discovery Path | Eager Tools & Instructions | `cua-operator` Agent | Stop Hook & Relay Coexistence |
|---|---|---|---|---|---|
| **AntiGravity App 2.0** | `2.34.0` | `~/.gemini/config/plugins/agy-computer-use/` (or `<ws>/.agents/plugins/`) | `cua_exec`, `cua_status` eager; schema cached in `~/.gemini/antigravity/mcp/` | Subagent (`invoke_subagent`) + Primary selector | Primary or Peer on `18792` + `sockets/mcp-<pid>.sock` |
| **AntiGravity CLI (`agy`)** | `1.5.16` | `~/.gemini/config/plugins/agy-computer-use/` (auto-synced with App) | `cua_exec`, `cua_status` eager; schema cached in `~/.gemini/antigravity-cli/mcp/` | `agy agents` & `agy --agent cua-operator` | Primary or Peer on `18792` + `sockets/mcp-<pid>.sock` |
| **AntiGravity IDE** | `2.8.0` | `~/.gemini/config/plugins/agy-computer-use/` & `<ws>/.agents/plugins/` | `cua_exec`, `cua_status` eager; `instructions.md` injected | Sidebar agent panel & `invoke_subagent` | Primary or Peer on `18792` + `sockets/mcp-<pid>.sock` |
| **IDE Extensions** (VS Code / JetBrains / Xcode / Zed) | Current | Global `~/.gemini/config/plugins/` or workspace `.agents/plugins/` | Supported via standard plugin loader | Supported | Primary or Peer on `18792` + `sockets/mcp-<pid>.sock` |
| **Antigravity Python SDK** | `google-antigravity` | `<project>/.agents/mcp_config.json` (`--sdk-mcp <dir>`) | Supported via `mcp_config.json` | Inherited via workspace `.agents/` | Primary or Peer on `18792` + `sockets/mcp-<pid>.sock` |

---

## 1. How Simultaneous App + CLI + IDE Execution Works

When you run **Antigravity App**, **`agy` CLI**, and **Antigravity IDE** at the same time, each surface launches its own `agy_cua` MCP child process:

1. **Chrome Relay Multiplexing & Automatic Failover (`src/chrome/relay-server.ts`)**:
   - The first `agy_cua` process binds `127.0.0.1:18792` as **Primary** and exposes `/ext` (for `AGY Chrome Bridge`) and `/peer` (for other local `agy_cua` servers, authenticated with the same 256-bit `pairing.json` token).
   - Subsequent `agy_cua` processes (e.g., CLI or IDE) detect `EADDRINUSE`, verify `/healthz`, and transparently attach to `/peer` as **Peers** (`state: "proxied"`).
   - If the Primary surface exits, surviving Peers perform jittered failover (`120–370ms`), elect a new Primary on `127.0.0.1:18792`, and `AGY Chrome Bridge` reconnects automatically without losing pairing config.
2. **Per-PID IPC Sockets (`src/core/ipc-control.ts`)**:
   - Each `agy_cua` instance listens on `~/.config/agy-computer-use/sockets/mcp-<pid>.sock` (pruning only dead PIDs on startup).
   - `hooks/on-stop.sh` broadcasts `{"action":"end_turn"}` to all live sockets in `sockets/` so one client's turn cleanup never breaks another client.
3. **Minimal-PATH GUI Wrapper (`antigravity-plugin/scripts/launch-mcp.sh`)**:
   - GUI Electron apps (`Antigravity.app`, `Antigravity IDE.app`) spawn MCP servers without interactive shell `PATH` hooks (`mise` / `nvm` / Homebrew). `launch-mcp.sh` checks `AGY_CUA_NODE_BIN`, `PATH`, `~/.local/share/mise/shims/node`, `~/.nvm/current/bin/node`, `/opt/homebrew/bin/node`, and `/usr/local/bin/node`, while `on-stop.sh` checks `/usr/bin/python3` and `/opt/homebrew/bin/python3`.

---

## 2. Installing Per Surface

### Global (Recommended — Syncs App 2.0, CLI, and IDE Automatically)
```bash
npm run install:agy
agy plugin validate --strict ~/.gemini/config/plugins/agy-computer-use --json
agy plugin list --json
agy agents
```

### Workspace-Scoped (IDE Projects & Antigravity Python SDK)
```bash
node scripts/install-antigravity-plugin.mjs --workspace /path/to/your/project --sdk-mcp /path/to/your/project
```
This creates `<project>/.agents/plugins/agy-computer-use/` and merges `agy_cua` into `<project>/.agents/mcp_config.json` without overwriting other MCP servers.

### CLI Quick Launch with Dedicated Agent
```bash
agy --agent cua-operator
```

---

## 3. Sandbox & Permission Notes Across Surfaces

- **Terminal Sandbox (`--sandbox`)**: In CLI/App sandbox mode, `run_command` may be restricted, whereas the MCP server `agy_cua` runs as a host `stdio` plugin process managed by the client and still accesses `AGY Computer Use.app` and `127.0.0.1:18792` cleanly.
- **macOS TCC Permissions**: Grant **Accessibility** (and optionally **Screen Recording**) to `Antigravity.app`, `Antigravity IDE.app`, and your terminal app (for `agy` CLI) in **System Settings > Privacy & Security**. `AGY Computer Use.app` (`com.boulea7.agy-computer-use`) carries a consistent ad-hoc bundle identifier across rebuilds.
