#!/usr/bin/env bash
set -euo pipefail

# verify.sh usa su build canónico. Redirigir únicamente el proceso Node
# a la copia reempaquetada, conservando el verificador y los goldens.
export SPIKE33_NODE=$(command -v node)
export SPIKE33_BUILD=$(realpath "$1")
dest=$(realpath -m "$2")
expected=$3
mkdir "$dest"

node() (
  set -o pipefail
  cd "$SPIKE33_BUILD"
  "$SPIKE33_NODE" "$@" 2>&1 | tee "$SPIKE33_LOG"
)
export -f node

hashes=spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
sha256sum -c "$hashes" | tee "$dest/goldens-antes.txt"
rc=0
run() {
  local name=$1
  shift
  export SPIKE33_LOG="$dest/$name.raw.log"
  printf '%s\n' "$*" | tee "$dest/$name.txt"
  "$@" | tee -a "$dest/$name.txt" || rc=1
  if ! grep -F "SPIKE33 VFS $expected " "$SPIKE33_LOG" | tee -a "$dest/$name.txt"; then
    rc=1
    printf '%s\n' 'El replay terminó sin evidencia de lectura del JS candidato' | tee -a "$dest/$name.txt"
  fi
}
run mainland bash wasm-libs/verify.sh
run tres-ia bash wasm-libs/verify.sh verify2_commands.txt 501
run orden-humana bash wasm-libs/verify.sh spike23_commands.txt 60
run orden-gui bash wasm-libs/verify.sh spike24b_commands.txt 60
sha256sum -c "$hashes" | tee "$dest/goldens-despues.txt"
exit "$rc"
