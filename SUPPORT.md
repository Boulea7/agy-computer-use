# Support & Troubleshooting

## Before Opening an Issue

1. Run the built-in diagnostic check:
   ```bash
   npm run doctor
   ```
2. Check [docs/INSTALLATION.md](docs/INSTALLATION.md) for:
   - macOS TCC permissions (`Accessibility` & `Screen Recording`)
   - Chrome Native Messaging auto-pairing (`npm run pair:chrome -- --extension-id <id>`)
   - AntiGravity plugin registration (`npm run install:agy`)

## Where to Ask Questions

- **Bug Reports**: Use the Bug Report issue template and include the redacted output of `npm run doctor` (never include raw tokens from `pairing.json` or `doctor --show-token`).
- **Feature Requests**: Use the Feature Request issue template.
- **Security Issues**: Follow [SECURITY.md](SECURITY.md) rather than filing a public issue.
