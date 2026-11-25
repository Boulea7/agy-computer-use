# AGY Computer Use Plugin

Native Google AntiGravity plugin bundle providing:

- `mcp_config.json` -> `agy_cua` persistent JS REPL MCP server (`cua_exec`, `cua_reset`, `cua_status`, `cua_end_turn`)
- `hooks.json` -> `Stop` hook cleanly hiding the desktop HUD and resetting extension indicators
- `rules/AGENTS.md` -> Routing, batching, and safety guardrails
- `skills/agy-computer-use/SKILL.md` -> Full `desktop.*` & `chrome.*` playbook
- `agents/cua-operator.md` -> Context-isolated subagent for multi-step GUI workflows

Install via `npm run install:agy` from the repository root and manage under AntiGravity Customizations (`customization://agy-computer-use`).
