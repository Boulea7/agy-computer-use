#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG_DIR="$ROOT_DIR/native/macos-bridge"
OUT_DIR="$ROOT_DIR/dist/bin"

mkdir -p "$OUT_DIR"
swift build --package-path "$PKG_DIR" -c release

BIN_PATH="$(swift build --package-path "$PKG_DIR" -c release --show-bin-path)/agy-macos-bridge"
if [[ ! -x "$BIN_PATH" ]]; then
  echo "Expected built binary at $BIN_PATH" >&2
  exit 1
fi

# Atomic replacement guarantees a fresh inode so macOS arm64 code-signing cache never kills with SIGKILL (-9).
TMP_BIN="$(mktemp "$OUT_DIR/.agy-macos-bridge.XXXXXX")"
cp "$BIN_PATH" "$TMP_BIN"
chmod 755 "$TMP_BIN"
codesign --force --sign - "$TMP_BIN"
mv -f "$TMP_BIN" "$OUT_DIR/agy-macos-bridge"
echo "Built $OUT_DIR/agy-macos-bridge"

bash "$ROOT_DIR/scripts/build-app-bundle.sh"
