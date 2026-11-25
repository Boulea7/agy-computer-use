# Privacy Policy

`agy-computer-use` runs **100% locally on your machine** and includes **no telemetry, analytics, or third-party cloud relay**.

## Data Handling

- **Screenshots & Zoom Crops**: Saved locally under `~/.cache/agy-computer-use/screenshots/` (`0700` directory, `0600` files), auto-pruned to the latest 50 captures for desktop snapshots, and returned directly to your configured local AI host (AntiGravity / Claude Code / Codex / Cursor) over MCP stdio.
- **Pairing Secrets & Sockets**: Stored locally under `~/.config/agy-computer-use/` (`pairing.json` at mode `0600`, `control.sock` at mode `0600`).
- **Network & Console Inspection**: `tab.network()` and `tab.logs()` stay in bounded in-memory ring buffers (max 100 items per tab) and are discarded when tabs detach or the process exits. Cookies, `Authorization` headers, request/response bodies, and sensitive URL query parameters are never retained.
- **External Communication**: The MCP server never initiates outbound internet connections; all network traffic originates solely from websites you instruct your browser to visit.
