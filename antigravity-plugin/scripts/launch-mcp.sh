#!/bin/sh
set -eu

find_node() {
  if [ -n "${AGY_CUA_NODE_BIN:-}" ] && [ -x "${AGY_CUA_NODE_BIN}" ]; then
    printf '%s\n' "${AGY_CUA_NODE_BIN}"
    return 0
  fi
  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi
  for cand in \
    "$HOME/.local/share/mise/shims/node" \
    "$HOME/.nvm/current/bin/node" \
    "/opt/homebrew/bin/node" \
    "/usr/local/bin/node"; do
    if [ -x "$cand" ]; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

NODE_BIN="$(find_node)" || {
  echo "agy_cua: unable to locate node >= 20 binary in PATH or standard locations" >&2
  exit 1
}

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname "$0")" && pwd)"
PLUGIN_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"
ENTRY_JS="${AGY_CUA_ENTRY:-}"

if [ -z "$ENTRY_JS" ] || [ ! -f "$ENTRY_JS" ]; then
  if [ -f "$PLUGIN_DIR/runtime/dist/index.js" ]; then
    ENTRY_JS="$PLUGIN_DIR/runtime/dist/index.js"
  elif [ -f "$PLUGIN_DIR/../dist/index.js" ]; then
    ENTRY_JS="$PLUGIN_DIR/../dist/index.js"
  elif [ -f "$HOME/Developer/Personal/agy-computer-use/dist/index.js" ]; then
    ENTRY_JS="$HOME/Developer/Personal/agy-computer-use/dist/index.js"
  else
    echo "agy_cua: built dist/index.js not found. Run 'npm run build && npm run install:agy'." >&2
    exit 1
  fi
fi

ROOT_DIR="$(CDPATH= cd -- "$(dirname "$ENTRY_JS")/.." && pwd)"
APP_BRIDGE="$ROOT_DIR/dist/app/AGY Computer Use.app/Contents/MacOS/agy-macos-bridge"
if [ -z "${AGY_CUA_BRIDGE_PATH:-}" ] && [ -x "$APP_BRIDGE" ]; then
  export AGY_CUA_BRIDGE_PATH="$APP_BRIDGE"
fi

exec "$NODE_BIN" "$ENTRY_JS"
