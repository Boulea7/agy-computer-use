# Contributing Guide

[简体中文](../CONTRIBUTING.md)

Thank you for your interest in contributing to `agy-computer-use`! Bug reports, documentation improvements, tests, and pull requests are all welcome.

---

## Prerequisites

- macOS 14.0+ (Apple Silicon `arm64` recommended)
- Swift 5.10+ / Xcode Command Line Tools
- Node.js 20+ and npm

## Local Workflow

```bash
git clone https://github.com/Boulea7/agy-computer-use.git
cd agy-computer-use
npm ci
npm run build
npm run test:ts
```

Before opening a pull request, please verify:

1. **Clean-Room Standard**: All contributions must be original clean-room implementations or MIT-compatible. Never copy proprietary code, docs, or binaries.
2. **Security & Privacy**: Never commit personal paths, tokens, cookies, credentials, or local config files. Any new browser or filesystem control surface must include safety validation and tests.
3. **Code Quality**: Follow `.editorconfig` and TypeScript `strict: true` conventions. Extract shared helpers rather than duplicating logic.
4. **Verification**: Add `node:test` unit or headless Chrome integration coverage for new behavior, and confirm `npm run build`, `npm run test:ts`, and `node --check` on Chrome extension scripts pass cleanly.

## Trace a change and check its impact

Start at [MCP tool registration](../src/mcp/server.ts). Desktop requests pass through the [TypeScript client](../src/desktop/macos-client.ts) to the [Swift bridge](../native/macos-bridge/Sources/AgyMacOSBridge/). The [Chrome client](../src/chrome/browser-client.ts) routes browser requests to the extension or CDP.

The full suite includes a [real Chrome test](../tests/chrome-cdp-real.test.ts) that expects Google Chrome in `/Applications`. [CI](../.github/workflows/ci.yml) runs a subset. Check the extension and manifests with the commands below. Use the [PR template](../.github/PULL_REQUEST_TEMPLATE.md) to describe the impact, reproduction steps, checks run and any gaps. Update examples and translated READMEs for public API changes.

```bash
node --check packages/chrome-extension/background.js
node --check packages/chrome-extension/popup.js
jq . packages/chrome-extension/manifest.json antigravity-plugin/plugin.json \
  antigravity-plugin/hooks.json antigravity-plugin/mcp_config.json >/dev/null
```

## Commit Messages

Use Conventional Commits where practical (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
