#!/usr/bin/env bash
set -euo pipefail

spike=spikes/43-defectos-alfa
visit=${1:?Uso: correr.sh antes|despues|fallo}
output=${2:-"$(mktemp -d "$PWD/build-premake-wasm/qa-defectos.XXXXXX")"}
mkdir -p "$output"

export WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-asset-probe&arg=-camera-probe'
export WASM_FAST_DIAGNOSTIC=1
export WASM_ACTIONS=spikes/40-vista-adaptable/medir.txt
export WASM_ROUTE="$spike/recorrido.mjs"

case "$visit" in
  antes) package=build-premake-wasm/alpha-mainland-pantalla-completa ;;
  despues) package=build-premake-wasm/alpha-mainland-defectos ;;
  fallo)
    package=build-premake-wasm/alpha-mainland-defectos
    export WASM_ROUTE=spikes/42-pantalla-completa/recorrido.mjs
    export WASM_FAIL_ASSET=/icu/icudt68l.dat
    ;;
  *) printf 'Visita inválida: %s\n' "$visit" >&2; exit 2 ;;
esac

printf '%s\n' "$output/$visit"
bash spikes/36-arranque-diferido/correr.sh "$package" "$output" "${WASM_HTTP_PORT:-18248}" "${WASM_CDP_PORT:-19448}" "$visit"
