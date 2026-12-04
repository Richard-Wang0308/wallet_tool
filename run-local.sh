#!/usr/bin/env bash
# TAO Gateway: run it on THIS computer only, and open it in your browser.
#
#   How to use:  open a terminal in this folder and type   bash run-local.sh
#   How to stop: press Ctrl+C in that terminal (or close it).
#
# Only this computer can open the page. To let anyone on the internet open it,
# use run-public.sh instead.
#
# Needs: Python 3 (already on Linux; on a Mac, the first run of "python3"
# offers to install it).

set -euo pipefail

# Keep this port fixed. The browser saves wallets per page address, so if the
# address changes (another port), wallets made before will not show up.
PORT=8765
URL="http://127.0.0.1:${PORT}/"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say()  { printf '%s\n' "$*"; }
fail() { printf '\n[!] %s\n\n' "$*" >&2; exit 1; }

# ---------- Find Python 3 ----------
PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 7) else 1)' >/dev/null 2>&1; then
    PY="$c"; break
  fi
done
[ -n "$PY" ] || fail "Python 3 is not installed.
    Mac:            run  python3  once in Terminal and accept the install offer.
    Ubuntu/Debian:  sudo apt install python3
    Then run this script again."

[ -f "$DIR/index.html" ] || fail "index.html is missing next to this script. Run it from the TAO Gateway folder."

# Answers: "ours" (TAO Gateway already running here), "other" (port taken by
# another program) or "free".
port_state() {
  "$PY" - "$URL" "$PORT" <<'PYEOF'
import socket, sys, urllib.request
url, port = sys.argv[1], int(sys.argv[2])
s = socket.socket()
s.settimeout(1)
try:
    s.connect(("127.0.0.1", port))
except OSError:
    print("free"); sys.exit()
finally:
    s.close()
try:
    body = urllib.request.urlopen(url, timeout=3).read(4096).decode("utf-8", "replace")
    print("ours" if "TAO Gateway" in body else "other")
except Exception:
    print("other")
PYEOF
}

open_browser() {
  local url="$1"
  # $BROWSER is set by remote editors (VS Code, Cursor): it opens the page on
  # your own computer and forwards the port for you.
  if [ -n "${BROWSER:-}" ] && "$BROWSER" "$url" >/dev/null 2>&1; then return 0; fi
  case "$(uname -s)" in
    Darwin) open "$url" >/dev/null 2>&1 && return 0 ;;
    MINGW*|MSYS*|CYGWIN*) cmd.exe /c start "" "$url" >/dev/null 2>&1 && return 0 ;;
  esac
  if grep -qi microsoft /proc/version 2>/dev/null; then   # Windows (WSL)
    { command -v wslview >/dev/null 2>&1 && wslview "$url" >/dev/null 2>&1; } && return 0
    cmd.exe /c start "" "$url" >/dev/null 2>&1 && return 0
  fi
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 && return 0
  fi
  return 1
}

show_url() {
  if open_browser "$URL"; then
    say "Opened in your browser:  $URL"
  else
    say "Open this address in your browser:  $URL"
  fi
}

case "$(port_state)" in
  ours)
    say "TAO Gateway is already running."
    show_url
    exit 0 ;;
  other)
    fail "Port $PORT is used by another program, so TAO Gateway cannot start.
    Close that program and run this script again." ;;
esac

# ---------- Start the web server ----------
mkdir -p "$DIR/.server"
LOG="$DIR/.server/local.log"
"$PY" -m http.server "$PORT" --bind 127.0.0.1 --directory "$DIR" >"$LOG" 2>&1 &
SERVER_PID=$!

stop_server() {
  trap - INT TERM EXIT
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
  say ""
  say "TAO Gateway stopped."
}
trap stop_server INT TERM EXIT

# Wait until the page answers (up to 10 seconds).
for _ in $(seq 1 40); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    trap - INT TERM EXIT
    fail "The web server stopped right away. Details:
$(tail -n 5 "$LOG")"
  fi
  [ "$(port_state)" = "ours" ] && break
  sleep 0.25
done

say ""
say "TAO Gateway is running on this computer."
show_url
say ""
say "Keep this window open while you use it. Press Ctrl+C to stop."
say "Your wallets are saved in this browser at this exact address. Keep using the same address."

wait "$SERVER_PID"
