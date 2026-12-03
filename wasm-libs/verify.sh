#!/bin/bash
# verify.sh — puerta de regresión de la migración WASM (Fase 0 del plan).
#
# Reproduce un replay congelado en el build WASM con los hashes golden
# incrustados (ver hash-comparison/make_verify_commands.sh). Cada turno,
# TestHash (ps/Replay.cpp) recalcula el hash de estado FULL y lo compara
# contra el valor golden nativo congelado — el mismo
# ComputeStateHash(quick=false) de los dumps -ooslog, sin el coste de
# serializar GB por MEMFS.
#
# Uso: verify.sh [REPLAY] [TURNOS]
#   REPLAY  default: verify_commands.txt   (mainland, 200 turnos, GOLDEN_native)
#   TURNOS  default: 200                   (para el segundo replay: 501)
#
# Salida: "REGRESSION OK (N/N)" o "FAILURE: first divergent turn = N".
# Exit 0 solo si todos los hashes coinciden y el replay termina completo.
#
# El binario debe estar recién construido: bash wasm-libs/build_engine.sh
# (¡ojo!: el build es incremental por EXISTENCIA de objetos — tras tocar un
# archivo del árbol hay que borrar su .o en obj-full/ o hacer build limpio).
#
# Forense tras un fallo: cd wasm-libs/build && node runner_ooslog.js oos_fail
# y comparar dumps contra la corrida nativa (WASM_LIBS.md §5).
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD="$ROOT/wasm-libs/build"
REPLAY="${1:-verify_commands.txt}"
EXPECT="${2:-200}"
LOG=$(mktemp /tmp/verify_wasm.XXXXXX.log)

if [ ! -f "$BUILD/pyrogenesis.js" ]; then
	echo "FAILURE: no existe $BUILD/pyrogenesis.js (correr build_engine.sh)"
	exit 2
fi

cd "$BUILD"
node pyrogenesis.js -replay="$REPLAY" >"$LOG" 2>&1
status=$?

OK=$(grep -c '^hash ok' "$LOG")
MISMATCH=$(grep -c '^hash MISMATCH' "$LOG")

if [ "$status" -eq 0 ] && [ "$OK" -eq "$EXPECT" ] && [ "$MISMATCH" -eq 0 ] \
	&& grep -q 'Replay complete' "$LOG"; then
	echo "REGRESSION OK ($OK/$EXPECT)"
	rm -f "$LOG"
	exit 0
fi

# Los resultados `hash …` salen en orden de turno (0..N-1): el índice del
# primer no-ok es el primer turno divergente.
if [ "$MISMATCH" -gt 0 ]; then
	turn=$(grep '^hash ' "$LOG" | grep -n -m1 -v '^hash ok' | cut -d: -f1)
	echo "FAILURE: first divergent turn = $((turn - 1)) (log: $LOG)"
else
	echo "FAILURE: replay incompleto (exit=$status, hashes ok=$OK/$EXPECT); último turno verificado = $((OK - 1)) (log: $LOG)"
fi
exit 1
