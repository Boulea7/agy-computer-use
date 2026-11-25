#!/usr/bin/env bash
set -euo pipefail

CONFIG_DIR="${AGY_CUA_CONFIG_DIR:-$HOME/.config/agy-computer-use}"

PY_BIN=""
for cand in "$(command -v python3 2>/dev/null || true)" "/usr/bin/python3" "/opt/homebrew/bin/python3" "/usr/local/bin/python3"; do
  if [[ -n "$cand" && -x "$cand" ]]; then
    PY_BIN="$cand"
    break
  fi
done

if [[ -n "$PY_BIN" ]]; then
  AGY_CFG_DIR="$CONFIG_DIR" "$PY_BIN" - <<'PY' >/dev/null 2>&1 || true
import fcntl, glob, os, select, socket, sys

try:
    fd = sys.stdin.fileno()
    fl = fcntl.fcntl(fd, fcntl.F_GETFL)
    fcntl.fcntl(fd, fcntl.F_SETFL, fl | os.O_NONBLOCK)
    while select.select([fd], [], [], 0.015)[0]:
        if not os.read(fd, 4096):
            break
except Exception:
    pass

cfg = os.environ.get("AGY_CFG_DIR", "")
candidates = []
if cfg:
    candidates.extend(sorted(glob.glob(os.path.join(cfg, "sockets", "*.sock"))))
    legacy = os.path.join(cfg, "control.sock")
    if os.path.exists(legacy):
        candidates.append(legacy)

for sock_path in candidates:
    if not os.path.exists(sock_path):
        continue
    try:
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.settimeout(0.35)
        s.connect(sock_path)
        s.sendall(b'{"action":"end_turn"}\n')
        s.recv(256)
        s.close()
    except ConnectionRefusedError:
        try:
            os.unlink(sock_path)
        except Exception:
            pass
    except Exception:
        pass
PY
fi

printf '%s\n' '{}'
