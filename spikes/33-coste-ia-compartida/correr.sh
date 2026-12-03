#!/usr/bin/env bash
set -euo pipefail

# Ejecutar desde la raíz del wrapper. Cada corrida tiene su propio perfil.
package=$(realpath "$1")
out=$(realpath -m "$2")
port=${3:-18098}
cdp=${4:-19398}
mkdir "$out"
profile=$(mktemp -d "$out/chrome.XXXXXX")
script_path=/data/mods/public/simulation/ai/common-api/shared.js
map_path=/data/mods/public/simulation/ai/common-api/map-module.js
revision=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["revision"])' "$package/asset-index.json")
shared_hash=$(sha256sum "$package/assets$script_path" | cut -d' ' -f1)
map_hash=$(sha256sum "$package/assets$map_path" | cut -d' ' -f1)

(cd "$package" && sha256sum index.html pyrogenesis-corregido.js pyrogenesis-corregido.wasm asset-index.json) > "$out/paquete.sha256"
bash spikes/32-tirones-alfa/acciones.sh control |
  sed "s@e.label===\"WebGL del lienzo\"));@e.label===\"WebGL del lienzo\"), \"$revision\");@" > "$out/acciones.txt"
# Observar la lectura real del VFS durante el arranque del mapa. El hook
# se quita al verificar los módulos y queda fuera de las ventanas.
sed -e "s|@SHARED_PATH@|$script_path|g" -e "s|@MAP_PATH@|$map_path|g" \
  > "$out/observar-js.txt" <<'ACCIONES'
await evaluate(`(() => {const read=FS.read; const paths=["@SHARED_PATH@","@MAP_PATH@"]; const opened={}; const hook=FS.read=function (stream,...args) {const size=read.call(this,stream,...args); if(size>0 && paths.includes(stream.path) && !(stream.path in opened)) {opened[stream.path]=null; opened[stream.path]=crypto.subtle.digest("SHA-256",FS.readFile(stream.path));} return size;}; window.spike33Vfs={opened,stop:()=>{if(FS.read===hook) FS.read=read;}};})()`)
ACCIONES
sed -i '/^const instr = /r '"$out/observar-js.txt" "$out/acciones.txt"
# Comprobar los bytes montados y la respuesta que alimentó la caché antes
# de medir. Se hace después de la entrada genuina al mapa.
sed -e "s/@REVISION@/$revision/g" -e "s/@CACHE@/${revision:0:16}/g" \
  -e "s/@SHARED_HASH@/$shared_hash/g" -e "s/@MAP_HASH@/$map_hash/g" \
  -e "s|@SHARED_PATH@|$script_path|g" -e "s|@MAP_PATH@|$map_path|g" \
  > "$out/comprobar-js.txt" <<'ACCIONES'
for (const [asset,expected] of [["@SHARED_PATH@","@SHARED_HASH@"],["@MAP_PATH@","@MAP_HASH@"]]) {const source=await evaluate(`(async()=>{const path=${JSON.stringify(asset)}; const url="/assets"+path+"?v=@REVISION@"; const cache=await caches.open("0ad-assets-@CACHE@"); const response=await cache.match(url); if(!response?.ok) throw Error("Sin respuesta HTTP en caché: "+path); const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,"0")).join(""); const read=window.spike33Vfs; read.stop(); if(!read.opened[path]) throw Error("El VFS no leyó "+path); return {path,url,status:response.status,response:hex(await crypto.subtle.digest("SHA-256",await response.arrayBuffer())),vfs:hex(await read.opened[path])}})()`); if(source.vfs!==expected || source.response!==expected) throw Error("Bytes de IA inesperados: "+JSON.stringify(source)); record("JS de IA recibido y leído por el VFS",source)}
ACCIONES
sed -i '/live match started/r '"$out/comprobar-js.txt" "$out/acciones.txt"
sed -i '/trabajadora 151/c\const selected=logs.length; await click(303,414,"left","trabajadora 151"); try { await until("selection is now [151]",selected,2500); } catch { await click(303,424,"left","reintentar selección de la trabajadora 151"); await until("selection is now [151]",selected,5000); } await sleep(260); const since=logs.length; await click(761,246,"right","recolectar bayas"); return await until("session command accepted",since,5000)' "$out/acciones.txt"
if [[ ${SPIKE33_WINDOWS:-1} == 2 ]]; then
  sed -i '/medicion.sample("avanzada-base"/a await medicion.sample("avanzada-repeticion-base","base",30,6035)' "$out/acciones.txt"
fi
if [[ ${ALFA_CONQUISTA:-0} == 1 ]]; then
  previo=spikes/31-mainland-jugable/validacion-alfa/chrome-predeterminado/reintento/acciones.txt
  sed -n '21,24p' "$previo" > "$out/acciones-combate.txt"
  sed -i '/^await speed("2×"/r '"$out/acciones-combate.txt" "$out/acciones.txt"
  sed -i '/^return record("umbral previo/c\const deadline=performance.now()+1800000; let checkpoint=0; let current; while ((current=await turn()) < 5780) {const now=performance.now(); if(now>deadline) throw Error("La simulación no llegó al turno 5780"); if(now>=checkpoint) {await replay(); record("progreso a 2×",current); checkpoint=now+25000;} await sleep(2500);} return record("umbral previo a volver a 1×",current)' "$out/acciones.txt"
  sed -n '30,34p' "$previo" >> "$out/acciones.txt"
fi

python3 spikes/25-partida-single-player/serve_assets.py "$port" "$package" >"$out/http.log" 2>&1 &
server=$!
google-chrome --remote-debugging-port="$cdp" --user-data-dir="$profile" \
  --no-first-run --no-default-browser-check --window-size=1280,1100 about:blank >"$out/chrome.log" 2>&1 &
chrome=$!
trap 'kill "$chrome" "$server" 2>/dev/null || true' EXIT
for i in {1..100}; do
  if curl -fs "http://127.0.0.1:$cdp/json/list" | grep -q about:blank; then break; fi
  sleep .2
done
WASM_FAIL_FAST=1 WASM_HASH_RESPONSES=1 node spikes/31-mainland-jugable/validacion-alfa/medir.mjs "$cdp" \
  "http://127.0.0.1:$port/index.html?arg=-gamesetup&arg=-session-gui" "$out" \
  < "$out/acciones.txt" 2>&1 | tee "$out/acciones.log"
