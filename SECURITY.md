# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `0.3.x` | Yes |
| `< 0.3.0` | Upgrade recommended |

---

## Security Architecture Summary

`agy-computer-use` operates with high-privilege OS (`Accessibility`, `Screen Recording`) and browser (`chrome.debugger`) capabilities. By design:

- **Localhost-only WebSocket Relay**: Binds strictly to `127.0.0.1` and requires a 256-bit random pairing token (`~/.config/agy-computer-use/pairing.json`, mode `0600`), verified using constant-time comparison (`crypto.timingSafeEqual`).
- **Fail-Closed Tab Claiming**: `chrome.user.claimTab` refuses attachment if `url` or `title` drifted since `openTabs()`.
- **Blocked Schemes & Sensitive Upload Paths**: Blocks `chrome://`, `chrome-extension://`, `devtools://`, `javascript:`, `data:`, and system `file://` URLs. `tab.setInputFiles` blocks `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/agy-computer-use`, `~/.codex`, `~/.claude`, `~/.gemini`, `/System`, `/Library`, and `/etc`.
- **Sanitized Network & Console Logs**: Network inspection drops cookies, `Authorization` headers, and payloads, and redacts sensitive URL query parameters (`token`, `api_key`, `secret`, `auth`, `password`, etc.).
- **Human-in-the-Loop & Emergency Abort**: Floating HUD + global `Esc` abort (`AbortState`), plus explicit guardrails prohibiting CAPTCHA bypass or unapproved payments/deletions.

---

## Reporting a Vulnerability

Please **do not** open a public issue for security vulnerabilities.

Instead, report privately through **GitHub Security Advisories** (`Security > Advisories > Report a vulnerability`) or contact the maintainer `@Boulea7` directly with:

1. Affected component (`AGY Computer Use.app`, MCP REPL, Chrome extension, Native Messaging host)
2. Minimal reproduction steps
3. Potential security impact

We aim to acknowledge reports within 48 hours and release fixes promptly.
