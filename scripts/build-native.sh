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

cp "$BIN_PATH" "$OUT_DIR/agy-macos-bridge"
chmod 755 "$OUT_DIR/agy-macos-bridge"
echo "Built $OUT_DIR/agy-macos-bridge"
