#!/usr/bin/env bash
# Runs on Ike's laptop next to the recorder container (threat-city-recorder on 127.0.0.1:7860).
# Starts a Cloudflare quick tunnel (no Cloudflare account needed), tells Threat City the tunnel's
# address, and keeps telling it every 5 minutes. If the tunnel stops, it starts a new one and reports
# the new address. Nobody copies an address by hand (Ike, 1 Jan).
#
# One-time setup on the laptop:
#   mkdir -p ~/.threat-city && openssl rand -hex 32 > ~/.threat-city/recorder.key && chmod 600 ~/.threat-city/recorder.key
#   sha256sum ~/.threat-city/recorder.key | cut -c1-64     # send only this hash, never the key
# Needs: cloudflared, curl.
set -u
KEY_FILE="${KEY_FILE:-$HOME/.threat-city/recorder.key}"
ENDPOINT="https://zrzcjwnqibgowgodeimx.supabase.co/functions/v1/recorder-register"
LOCAL="http://127.0.0.1:7860"
LOG="$(mktemp)"
register() {
  curl -sS -m 30 -X POST "$ENDPOINT" -H "Content-Type: application/json" \
    -H "x-recorder-key: $(tr -d '\r\n' < "$KEY_FILE")" --data "{\"url\":\"$1\"}"
  echo
}
while true; do
  : > "$LOG"
  cloudflared tunnel --no-autoupdate --url "$LOCAL" > "$LOG" 2>&1 &
  PID=$!
  URL=""
  for _ in $(seq 1 60); do
    URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1)"
    [ -n "$URL" ] && break
    sleep 1
  done
  if [ -n "$URL" ]; then
    echo "$(date -u +%FT%TZ) tunnel up at $URL"
    sleep 5
    while kill -0 "$PID" 2>/dev/null; do
      register "$URL"
      sleep 300
    done
  fi
  echo "$(date -u +%FT%TZ) tunnel stopped; starting a new one"
  kill "$PID" 2>/dev/null
  sleep 5
done
