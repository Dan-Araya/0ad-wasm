#!/usr/bin/env bash
set -euo pipefail
spike=spikes/37-paquetes-assets
runner=spikes/36-arranque-diferido/correr.sh
ref=$(realpath "$1")
candidate=$(realpath "$2")
out=$(realpath "$3")
port=${4:-18176}
cdp=${5:-19376}
export WASM_OBSERVER="$spike/red.mjs" WASM_ROUTE="$spike/recorrido.mjs"
export WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-asset-probe'

run() {
  local name=$1 package=$2 check_bases=$3
  mkdir "$out/$name"
  local profile
  profile=$(mktemp -d "$out/$name/chrome.XXXXXX")
  WASM_PROFILE="$profile" WASM_CHECK_BASES="$check_bases" bash "$runner" "$package" "$out/$name" "$port" "$cdp" fria
  WASM_PROFILE="$profile" WASM_CHECK_BASES=0 bash "$runner" "$package" "$out/$name" "$port" "$cdp" cache
  rm -rf -- "$profile"
}
run ref1 "$ref" 1
run cand1 "$candidate" 1
run cand2 "$candidate" 0
run ref2 "$ref" 0
python3 "$spike/resumir.py" \
  ref1-fria="$out/ref1/fria" ref1-cache="$out/ref1/cache" \
  cand1-fria="$out/cand1/fria" cand1-cache="$out/cand1/cache" \
  cand2-fria="$out/cand2/fria" cand2-cache="$out/cand2/cache" \
  ref2-fria="$out/ref2/fria" ref2-cache="$out/ref2/cache" >"$out/comparacion.json"
