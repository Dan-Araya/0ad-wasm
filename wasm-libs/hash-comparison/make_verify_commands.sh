#!/bin/bash
# Genera un replay de verificación: un commands.txt con los hashes golden de
# estado full incrustados como líneas `hash <hex>` tras el `end` de cada
# turno.
#
# Al reproducirlo con -hashtest-full=true (default en main_wasm.cpp),
# CReplayPlayer::TestHash recalcula ComputeStateHash(quick=false) — el mismo
# hash con el que empiezan los dumps de -ooslog — y imprime `hash ok (<hex>)`
# o `hash MISMATCH (<calculado> != <esperado>)` por turno. N × `hash ok`
# equivale al diff vacío contra el golden, sin serializar GB de dumps por
# MEMFS. Para forense tras un fallo: correr con -ooslog y comparar dumps
# (WASM_LIBS.md §5).
#
# Uso: make_verify_commands.sh [GOLDEN] [COMMANDS] > verify_commands.txt
#   GOLDEN   default: GOLDEN_native.txt   (líneas "NNNNN.txt State hash: <hex>")
#   COMMANDS default: spikes/03-integracion/assets/commands.txt
set -eu
HERE=$(dirname "$(readlink -f "$0")")
GOLDEN="${1:-$HERE/GOLDEN_native.txt}"
SRC="${2:-$HERE/../../spikes/03-integracion/assets/commands.txt}"

awk 'NR==FNR { h[$1+0]=$4; next }
     { print }
     $1=="turn" { t=$2 }
     $1=="end"  { print "hash " h[t] }' "$GOLDEN" "$SRC"
