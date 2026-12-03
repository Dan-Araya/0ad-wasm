#!/usr/bin/env bash
set -euo pipefail
spike=spikes/35-entrega-http
package=$(realpath "$1")
out=$(realpath "$2")
port=${3:-18135}
cdp=${4:-19335}
visit=${5:?indicar fria o cache}
query='arg=-gamesetup&arg=-session-gui'
copy="$out/paquete"
profile="$out/chrome"
case "$visit" in
  fria) [[ ! -e $profile && ! -e $out/fria ]] ;;
  cache) [[ -d $profile && -f $out/fria/03-base-gala.webp && ! -e $out/cache ]] ;;
  *) exit 2 ;;
esac
if [[ ! -e $copy ]]; then
  cp -a --reflink=auto "$package" "$copy"
else
  python3 "$spike/integridad.py" "$copy"
fi
(cd "$copy" && sha256sum -c "$OLDPWD/spikes/34-arte-mainland/evidencia/paquete.sha256")
python3 -u "$spike/servidor.py" "$port" "$copy" >"$out/http-$visit.jsonl" 2>"$out/servidor-$visit.log" &
server=$!
chrome=
cleanup() {
  if [[ -n $chrome ]]; then kill "$chrome" 2>/dev/null || true; wait "$chrome" || true; fi
  kill "$server" 2>/dev/null || true
}
trap cleanup EXIT
mkdir "$out/$visit"
google-chrome --remote-debugging-port="$cdp" --user-data-dir="$profile" \
  --no-first-run --no-default-browser-check --disable-background-networking \
  --disable-background-timer-throttling --disable-renderer-backgrounding \
  --disable-backgrounding-occluded-windows --force-device-scale-factor=0.8 --start-maximized \
  --window-size=1280,1100 about:blank >"$out/$visit/chrome.log" 2>&1 &
chrome=$!
ready=0
for _ in {1..100}; do
  if curl -fs "http://127.0.0.1:$cdp/json/list" | rg -q about:blank; then ready=1; break; fi
  kill -0 "$chrome" "$server" 2>/dev/null
  sleep .2
done
[[ $ready == 1 ]]
WASM_FAIL_FAST=1 WASM_HASH_RESPONSES=1 WASM_CDP_OBSERVER="$spike/red.mjs" \
  WASM_HTTP_ROUTE="$(realpath "$spike/recorrido.mjs")" \
  node spikes/31-mainland-jugable/validacion-alfa/medir.mjs "$cdp" \
  "http://127.0.0.1:$port/index.html?$query" "$out/$visit" \
  <"$spike/medir.txt" | tee "$out/$visit/acciones.log"
