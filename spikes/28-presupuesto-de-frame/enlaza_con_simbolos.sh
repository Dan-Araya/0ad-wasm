#!/bin/bash
# Spike 28, fase B — un segundo binario del visual, con nombres de función.
#
#   bash enlaza_con_simbolos.sh
#
# El perfilador de Chrome sabe repartir el tiempo entre funciones, pero sólo
# puede nombrarlas si el .wasm trae la tabla de nombres. El visual se enlaza
# con -g0, así que el perfil de hoy diría «wasm-function[12345]» tres mil
# veces. Esto enlaza el MISMO conjunto de objetos —no se recompila nada— a un
# segundo ejecutable que sí los trae:
#
#   bin/pyrogenesis-perfil.js / .wasm          el binario con nombres
#   bin/pyrogenesis-perfil.js.symbols          el mapa índice → nombre
#
# El binario de las puertas (bin/pyrogenesis.js) no se toca: las puertas
# visuales del 26/27 siguen midiendo exactamente lo que medían.
#
# Los flags salen del propio pyrogenesis.make por sustitución de variables y no
# copiados a mano, para que no puedan desincronizarse: `make` recibe TARGET y
# LDFLAGS por línea de órdenes, que tienen precedencia sobre las asignaciones
# del makefile.
#
#   --profiling-funcs  conserva los nombres de función en el .wasm
#   --emit-symbol-map  además escribe el mapa, por si el perfil llega crudo
#
# Ninguno de los dos cambia la optimización: es el mismo -O2 de siempre. Lo que
# sí cambia es el inlining observable, porque las funciones que Binaryen funde
# no pueden aparecer por separado en el perfil; por eso el reparto se lee por
# TOTAL y no sólo por SELF.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUILD="$ROOT/build-premake-wasm/visual"

# shellcheck disable=SC1091
source ~/emsdk/emsdk_env.sh >/dev/null 2>&1

cd "$BUILD"
if [ ! -f obj/pyrogenesis_Release/main_wasm_visual.o ]; then
	echo "FALLO: no hay objetos en obj/pyrogenesis_Release; el visual no está construido" >&2
	exit 1
fi

echo "== enlazando bin/pyrogenesis-perfil.js (mismos objetos, con nombres)"
time emmake make -f pyrogenesis.make config=release \
	TARGET=bin/pyrogenesis-perfil.js \
	LDFLAGS="--profiling-funcs --emit-symbol-map"

ls -la bin/pyrogenesis-perfil.js bin/pyrogenesis-perfil.wasm \
	bin/pyrogenesis-perfil.js.symbols 2>/dev/null || true

echo "== comprobando que el .wasm trae nombres"
if strings -n 8 bin/pyrogenesis-perfil.wasm | grep -q "MainLoopIteration"; then
	echo "OK: la tabla de nombres está (MainLoopIteration aparece en el binario)"
else
	echo "AVISO: no se encontró MainLoopIteration; el perfil dependerá del .symbols" >&2
fi
