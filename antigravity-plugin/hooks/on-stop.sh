#!/usr/bin/env bash
set -euo pipefail

CONFIG_DIR="${AGY_CUA_CONFIG_DIR:-$HOME/.config/agy-computer-use}"
SOCK_PATH="$CONFIG_DIR/control.sock"

if command -v python3 >/dev/null 2>&1; then
  AGY_SOCK="$SOCK_PATH" python3 - <<'PY' >/dev/null 2>&1 || true
import fcntl, os, select, socket, sys

try:
    fd = sys.stdin.fileno()
    fl = fcntl.fcntl(fd, fcntl.F_GETFL)
    fcntl.fcntl(fd, fcntl.F_SETFL, fl | os.O_NONBLOCK)
    while select.select([fd], [], [], 0.02)[0]:
        if not os.read(fd, 4096):
            break
except Exception:
    pass

sock_path = os.environ.get("AGY_SOCK", "")
if sock_path and os.path.exists(sock_path):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(0.5)
    s.connect(sock_path)
    s.sendall(b'{"action":"end_turn"}\n')
    s.recv(256)
    s.close()
PY
fi

printf '%s\n' '{}'
