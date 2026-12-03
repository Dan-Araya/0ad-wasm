#!/bin/bash
# Spike 28, fase B — el frame, por partes.
#
#   bash bateria_faseB.sh [directorio-de-salida]
#   SALTAR_PERFIL=1 bash bateria_faseB.sh    # sin re-tomar los .cpuprofile
#
# Cuatro instrumentos sobre las mismas escenas, porque miden cosas distintas y
# ninguno solo cierra el reparto:
#
#   1. El PERFILADOR de Chrome sobre un binario enlazado con nombres de
#      función (enlaza_con_simbolos.sh). Dice qué función quema el tiempo,
#      incluido lo que el motor no puede verse a sí mismo: el glue de
#      Emscripten, el driver GL, la recolección de basura.
#   2. El CONTADOR de llamadas WebGL, que parchea el prototipo del contexto.
#      Dice cuántas veces por frame se cruza de wasm a JS para hablar con la
#      GPU, que es el peaje que un port a WebGL paga y un binario nativo no.
#   3. La MEDIDA DIFERENCIAL de `glGetError`. El perfil señala a
#      `ogl_WarnIfError()`, que sólo es un no-op bajo NDEBUG y el build WASM no
#      define NDEBUG a propósito. Neutralizar `getError` desde la página —que
#      devuelva GL_NO_ERROR sin ir al driver— es exactamente lo que vería el
#      motor compilado con NDEBUG, y convierte la lectura del perfil en un
#      número. Las corridas van en pares consecutivos, con y sin, para que la
#      deriva entre arranques (~10 %) afecte a las dos por igual.
#   4. La RESOLUCIÓN del lienzo, a un cuarto de los píxeles: si el coste no
#      baja al dibujar cuatro veces menos píxeles, no es relleno de píxeles.
#
# Las corridas van en serie (regla 9) y sobre Chrome limpio cada vez.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SPIKE="$ROOT/spikes/28-presupuesto-de-frame"
OUT="${1:-$SPIKE}"

corre() {
	echo
	echo "######## $* ########"
	GPU=gpu bash "$SPIKE/corre_medida.sh" "$SPIKE/cdp-frame.mjs" "$OUT" "$@" ||
		echo "!!!! falló: $*"
}

PERFIL="--modulo=pyrogenesis-perfil.js"

if [ -z "${SALTAR_PERFIL:-}" ]; then
	# 0. Control: index-medida.html carga el módulo con un <script> dinámico
	#    desde que admite --modulo. Si el control no reprodujera los ~66-69 ms
	#    del menú de la fase A, el arnés habría dejado de ser comparable.
	corre --arnes=index-medida.html --escena=menu --observar=20 --sin-consola --etiqueta=control-menu

	# 1. El perfil, en las tres escenas. El menú es la barata y la que prueba
	#    que el problema no necesita una partida; la sesión es la del síntoma.
	corre --arnes=index-medida.html --escena=menu      --observar=30 --perfil $PERFIL --etiqueta=perfil-menu
	corre --arnes=index-medida.html --escena=gamesetup --observar=30 --perfil $PERFIL --etiqueta=perfil-gamesetup
	corre --arnes=index-medida.html --escena=sesion    --observar=45 --perfil $PERFIL --etiqueta=perfil-sesion
fi

# 2. El camino GL y la diferencial de glGetError, en pares.
corre --arnes=index-medida.html --escena=menu      --observar=20 --gl=contar
corre --arnes=index-medida.html --escena=menu      --observar=20 --gl=contar --sin-geterror
corre --arnes=index-medida.html --escena=gamesetup --observar=20 --gl=contar
corre --arnes=index-medida.html --escena=gamesetup --observar=20 --gl=contar --sin-geterror
corre --arnes=index-medida.html --escena=sesion    --observar=30 --gl=contar
corre --arnes=index-medida.html --escena=sesion    --observar=30 --gl=contar --sin-geterror

# 3. Un cuarto de los píxeles, sobre el splashscreen.
#
#    La escena es el splash y no la sesión por una razón de método: cambiar la
#    resolución cambia el reparto de la interfaz —los objetos del GUI están
#    anclados, no escalados—, así que los píxeles fijos con los que se navega
#    el menú dejarían de apuntar a donde apuntaban. El splash es la única
#    escena a la que se llega sin pulsar nada, de modo que es la única en la
#    que la resolución es lo ÚNICO que cambia entre las dos corridas.
corre --arnes=index-medida.html --escena=splash --observar=20 --etiqueta=splash-1024
corre --arnes=index-medida.html --escena=splash --observar=20 --res=512x384 --etiqueta=splash-512

echo
echo "======== fase B: resumen de medidas ========"
python3 "$SPIKE/resume_medidas.py" "$OUT"

echo
for p in "$OUT"/spike28-perfil-*.cpuprofile; do
	[ -e "$p" ] || continue
	echo
	echo "======== $p ========"
	python3 "$SPIKE/analiza_perfil.py" "$p" \
		--symbols "$ROOT/build-premake-wasm/visual/bin/pyrogenesis-perfil.js.symbols" \
		--top 25
done
