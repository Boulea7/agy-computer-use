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
npm install
npm run build
npm run test:ts
```

Before opening a pull request, please verify:

1. **Clean-Room Standard**: All contributions must be original clean-room implementations or MIT-compatible. Never copy proprietary code, docs, or binaries.
2. **Security & Privacy**: Never commit personal paths, tokens, cookies, credentials, or local config files. Any new browser or filesystem control surface must include safety validation and tests.
3. **Code Quality**: Follow `.editorconfig` and TypeScript `strict: true` conventions. Extract shared helpers rather than duplicating logic.
4. **Verification**: Add `node:test` unit or headless Chrome integration coverage for new behavior, and confirm `npm run build`, `npm run test:ts`, and `node --check` on Chrome extension scripts pass cleanly.

## Commit Messages

Use Conventional Commits where practical (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
