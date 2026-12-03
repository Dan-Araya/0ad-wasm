#!/usr/bin/env bash
set -euo pipefail

package=$(realpath "$1")
out=$(realpath -m "$2")
actions=$(realpath "$3")
port=${4:-18134}
cdp=${5:-19334}
query=${6:-'arg=-gamesetup&arg=-session-gui&arg=-asset-probe'}
case "${MAINLAND_CHROME:-grafico}" in
  grafico) chrome_flags=() ;;
  grafico-compacto) chrome_flags=(--force-device-scale-factor=0.8 --start-maximized) ;;
  swiftshader) chrome_flags=(--headless=new --use-angle=swiftshader-webgl --enable-unsafe-swiftshader) ;;
  *) printf 'Modo de Chrome desconocido: %s\n' "$MAINLAND_CHROME" >&2; exit 2 ;;
esac
mkdir "$out"
profile=$(mktemp -d "$out/chrome.XXXXXX")

(cd "$package" && sha256sum index.html pyrogenesis-corregido.js pyrogenesis-corregido.wasm asset-index.json) > "$out/paquete.sha256"
cp "$actions" "$out/acciones.txt"
python3 spikes/25-partida-single-player/serve_assets.py "$port" "$package" >"$out/http.log" 2>&1 &
server=$!
google-chrome "${chrome_flags[@]}" --remote-debugging-port="$cdp" --user-data-dir="$profile" \
  --no-first-run --no-default-browser-check --disable-background-timer-throttling \
  --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
  --window-size=1280,1100 about:blank >"$out/chrome.log" 2>&1 &
chrome=$!
trap 'kill "$chrome" "$server" 2>/dev/null || true' EXIT
ready=0
for i in {1..100}; do
  if curl -fs "http://127.0.0.1:$cdp/json/list" | grep -q about:blank; then
    ready=1
    break
  fi
  kill -0 "$chrome" "$server" 2>/dev/null
  sleep .2
done
[[ $ready == 1 ]]
WASM_FAIL_FAST=1 WASM_HASH_RESPONSES=1 node spikes/31-mainland-jugable/validacion-alfa/medir.mjs "$cdp" \
  "http://127.0.0.1:$port/index.html?$query" "$out" \
  < "$out/acciones.txt" 2>&1 | tee "$out/acciones.log"
