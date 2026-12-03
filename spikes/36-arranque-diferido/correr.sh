#!/usr/bin/env bash
set -euo pipefail
spike=spikes/36-arranque-diferido
http=spikes/35-entrega-http
package=$(realpath "$1")
out=$(realpath "$2")
port=$3
cdp=$4
visit=$5
profile=${WASM_PROFILE:-"$out/chrome"}
query=${WASM_QUERY:-'arg=-gamesetup&arg=-session-gui'}
mkdir "$out/$visit"
python3 -u "$http/servidor.py" "$port" "$package" >"$out/$visit/http.jsonl" 2>"$out/$visit/servidor.log" &
server=$!
chrome=
cleanup() {
  if [[ -n $chrome ]]; then kill "$chrome" 2>/dev/null || true; wait "$chrome" || true; fi
  kill "$server" 2>/dev/null || true
}
trap cleanup EXIT
server_ready=0
for _ in {1..150}; do
  if (true >"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then server_ready=1; break; fi
  kill -0 "$server"
  sleep .2
done
[[ $server_ready == 1 ]]
google-chrome --remote-debugging-port="$cdp" --user-data-dir="$profile" \
  --no-first-run --no-default-browser-check --disable-background-networking \
  --disable-background-timer-throttling --disable-renderer-backgrounding \
  --disable-backgrounding-occluded-windows --force-device-scale-factor=0.8 --start-maximized \
  --window-size=1280,1100 about:blank >"$out/$visit/chrome.log" 2>&1 &
chrome=$!
ready=0
for _ in {1..100}; do
  if curl -fs "http://127.0.0.1:$cdp/json/list" | rg -q about:blank; then ready=1; break; fi
  kill -0 "$chrome" "$server"
  sleep .2
done
[[ $ready == 1 ]]
WASM_FAIL_FAST=1 WASM_HASH_RESPONSES=1 WASM_CDP_OBSERVER="${WASM_OBSERVER:-$spike/red.mjs}" WASM_CHROME_PID="$chrome" \
  WASM_HTTP_ROUTE="$(realpath "${WASM_ROUTE:-$spike/recorrido.mjs}")" \
  node spikes/31-mainland-jugable/validacion-alfa/medir.mjs "$cdp" \
  "http://127.0.0.1:$port/index.html?$query" "$out/$visit" \
  <"${WASM_ACTIONS:-$http/medir.txt}" | tee "$out/$visit/acciones.log"
