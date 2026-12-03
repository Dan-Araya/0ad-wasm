#!/bin/bash
# Spike 29 — las cuatro puertas headless seguidas, con veredicto al final.
#
#   bash puertas_headless.sh
#
# Existe porque en este spike se corren cinco veces y encadenarlas a mano es
# justo la clase de tarea en la que se olvida la cuarta. Ninguna sustituye a
# otra: las dos primeras comparan contra los goldens congelados (mainland 200 y
# el replay independiente de 501), y las dos últimas son los replays humanos
# aditivos, verificados también en nativo.
#
# El binario tiene que estar recién construido; build_engine.sh es incremental
# por EXISTENCIA de objetos, así que tras cambiar un flag hay que borrar
# wasm-libs/obj-full/ o esto mide el binario anterior sin decirlo.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fallos=0

corre() {
	printf '%-34s ' "verify.sh ${*:-(mainland 200)}"
	salida=$(bash "$ROOT/wasm-libs/verify.sh" "$@" 2>&1)
	echo "$salida"
	[[ "$salida" == REGRESSION\ OK* ]] || fallos=$((fallos + 1))
}

corre
corre verify2_commands.txt 501
corre spike23_commands.txt 60
corre spike24b_commands.txt 60

if [ "$fallos" -eq 0 ]; then
	echo "== las cuatro puertas headless en verde"
else
	echo "== $fallos puerta(s) en rojo" >&2
fi
exit "$fallos"
