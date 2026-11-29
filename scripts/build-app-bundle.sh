#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_PATH="$ROOT_DIR/dist/bin/agy-macos-bridge"
APP_DIR="$ROOT_DIR/dist/app/AGY Computer Use.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"

if [[ ! -x "$BIN_PATH" ]]; then
  echo "Expected built binary at $BIN_PATH" >&2
  exit 1
fi

mkdir -p "$MACOS_DIR" "$RESOURCES_DIR"
TMP_EXEC="$(mktemp "$MACOS_DIR/.agy-macos-bridge.XXXXXX")"
cp "$BIN_PATH" "$TMP_EXEC"
chmod 755 "$TMP_EXEC"
mv -f "$TMP_EXEC" "$MACOS_DIR/agy-macos-bridge"

cat > "$CONTENTS_DIR/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>AGY Computer Use</string>
  <key>CFBundleExecutable</key>
  <string>agy-macos-bridge</string>
  <key>CFBundleIdentifier</key>
  <string>com.boulea7.agy-computer-use</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>AGY Computer Use</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.8.0</string>
  <key>CFBundleVersion</key>
  <string>8</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSAccessibilityUsageDescription</key>
  <string>AGY Computer Use uses Accessibility to inspect UI trees and control desktop apps at your direction.</string>
  <key>NSScreenCaptureUsageDescription</key>
  <string>AGY Computer Use uses Screen Recording for window screenshots, Set-of-Mark overlays, and high-DPI zoom.</string>
</dict>
</plist>
PLIST

codesign --force --deep --sign - --identifier "com.boulea7.agy-computer-use" "$APP_DIR"
echo "Bundled and signed $APP_DIR"
