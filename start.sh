#!/usr/bin/env bash
# Starts the photobooth and opens it in Chrome kiosk mode. Ctrl+C stops everything.
#   ./start.sh            event mode: one server (FastAPI :8000) serves the API and the pre-built screen
#   KIOSK=0 ./start.sh    same, in a normal browser window
#   DEV=1 ./start.sh      development: Vite dev server on :5173 with hot reload (+ FastAPI :8000)
set -euo pipefail
cd "$(dirname "$0")"
# Homebrew first: an old Node 16 in /usr/local/bin cannot run Vite/TypeScript.
export PATH="/opt/homebrew/bin:$PATH"
pkill -f "uvicorn app.main:app" 2>/dev/null || true

# Homebrew upgrades can remove the Python the venv was built on (happened with 3.14).
if ! .venv/bin/python -c "import fastapi, cv2" 2>/dev/null; then
  echo "Python environment is missing or broken. Rebuild it with:"
  echo "  rm -rf .venv && /opt/homebrew/opt/python@3.13/bin/python3.13 -m venv .venv"
  echo "  .venv/bin/pip install -r backend/requirements.txt"
  exit 1
fi

PIDS=()
if [ "${DEV:-0}" = "1" ]; then
  URL=http://127.0.0.1:5173
else
  URL=http://127.0.0.1:8000
  # Rebuild the screen only when its source changed since the last build (takes a few seconds).
  if [ ! -f frontend/dist/index.html ] || \
     [ -n "$(find frontend/src frontend/public frontend/index.html -newer frontend/dist/index.html -print -quit)" ]; then
    echo "Building the booth screen..."
    (cd frontend && npm run build --silent) || { echo "Screen build failed (see above)."; exit 1; }
  fi
fi

.venv/bin/uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8000 &
BACK=$!
PIDS+=("$BACK")
if [ "${DEV:-0}" = "1" ]; then
  (cd frontend && npx vite --strictPort) &
  PIDS+=("$!")
fi
caffeinate -dimsu -w "$BACK" &
trap 'kill "${PIDS[@]}" 2>/dev/null' EXIT INT TERM

for i in {1..30}; do curl -sf http://127.0.0.1:8000/api/config >/dev/null && break; sleep 0.5; done
if [ -d "/Applications/Google Chrome.app" ] && [ "${KIOSK:-1}" = "1" ]; then
  open -na "Google Chrome" --args --kiosk --user-data-dir="$PWD/output/chrome-kiosk" "$URL"
else
  open "$URL"
fi
echo "Booth running at $URL  (Ctrl+C to stop)"
wait
