#!/bin/bash
# Spike 28, fase A — ¿cuánto del frame era el arnés?
#
#   bash bateria_faseA.sh [directorio-de-salida]
#
# Siete corridas en serie (regla 9 del traspaso) sobre la misma escena, con lo
# único que cambia entre ellas explícito en el nombre del fichero:
#
#   * el DOCUMENTO: index.html escribe cada línea del motor en el DOM con
#     `logDiv.textContent +=`, que es O(n^2), y además hace un console.log por
#     línea; index-sinlog.html no hace ninguna de las dos cosas;
#     index-medida.html es index-sinlog con el cronómetro.
#   * el OBSERVADOR: con Runtime.enable, cada console.log se serializa y viaja
#     por el WebSocket de CDP. Un jugador no tiene eso. Las escenas `menu` y
#     `gamesetup` se alcanzan con píxeles fijos, así que pueden medirse sin
#     observador y la diferencia queda medida en vez de supuesta.
#
# El instrumento es el mismo en las siete: lo inyecta el driver, no el
# documento (instrumento.mjs).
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

# La configuración de partida es la escena de referencia: es la más cara de las
# que se alcanzan sin leer el log (191 ms/frame en la fase 0), así que cualquier
# diferencia entre arneses se ve con holgura.
corre --arnes=index.html        --escena=gamesetup --observar=20
corre --arnes=index.html        --escena=gamesetup --observar=20 --sin-consola
corre --arnes=index-sinlog.html --escena=gamesetup --observar=20 --sin-consola
corre --arnes=index-medida.html --escena=gamesetup --observar=20 --sin-consola
corre --arnes=index-medida.html --escena=gamesetup --observar=20

# Y el menú principal, que es la escena barata: si el arnés pesara, pesaría
# proporcionalmente más aquí.
corre --arnes=index.html        --escena=menu --observar=20
corre --arnes=index-medida.html --escena=menu --observar=20 --sin-consola

echo
echo "======== fase A: resumen ========"
python3 "$SPIKE/resume_medidas.py" "$OUT"
