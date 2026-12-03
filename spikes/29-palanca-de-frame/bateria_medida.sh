#!/bin/bash
# Spike 29 — la tanda de medida que se repite antes y después de cada cambio.
#
#   bash bateria_medida.sh <etiqueta>   # p.ej. «antes», «faseA», «ndebug», «o2»
#
# Tres escenas, siempre las mismas y siempre con los mismos parámetros: si el
# «antes» y el «después» no comparten escenario, la diferencia que se mide es
# la del escenario. Las tres corridas van en serie sobre Chrome limpio (regla
# 14) y con la GPU real (regla 18), que es donde apareció el síntoma.
#
# menu y gamesetup se alcanzan por píxeles fijos, así que se miden SIN
# observador conectado (`--sin-consola`); `sesion` no puede, porque el botón de
# empezar partida lo publica el motor por el log. Esa asimetría es del
# instrumento del spike 28 y se conserva tal cual para poder comparar.
#
# Salida: spikes/29-palanca-de-frame/spike29-<etiqueta>-<escena>.json (+ .png)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
S28="$ROOT/spikes/28-presupuesto-de-frame"
S29="$ROOT/spikes/29-palanca-de-frame"
ETQ="${1:?uso: bateria_medida.sh <etiqueta>}"
TMP=$(mktemp -d /tmp/spike29-medida.XXXXXX)

corre() {
	local escena="$1" observar="$2"
	shift 2
	echo "=== [$ETQ] escena=$escena observar=${observar}s $*"
	# Dos intentos, y no por manía: el reintento de corre_medida.sh sólo se
	# dispara con el código 3, que el driver emite cuando LEE en la consola el
	# «Failed to fetch» del arranque. Con --sin-consola no hay consola que
	# leer, así que el mismo flake de sockets del spike 26 llega aquí
	# disfrazado de «el motor nunca empezó a dibujar frames» y tumba la tanda
	# entera en la primera escena.
	local intento
	for intento in 1 2; do
		GPU=gpu bash "$S28/corre_medida.sh" "$S28/cdp-frame.mjs" "$TMP" \
			--arnes=index-medida.html --escena="$escena" \
			--observar="$observar" --etiqueta="$escena" "$@" && break
		[ "$intento" = 2 ] && { echo "FALLO: $escena no midió en dos intentos" >&2; exit 1; }
		echo "== $escena no arrancó; se repite"
		sleep 5
	done
	# cdp-frame.mjs escribe con prefijo «spike28-»: es su herramienta, no su
	# spike. Se renombra al cerrar cada corrida para no mezclar evidencias.
	for ext in json png; do
		[ -f "$TMP/spike28-$escena.$ext" ] &&
			mv "$TMP/spike28-$escena.$ext" "$S29/spike29-$ETQ-$escena.$ext"
	done
}

corre menu      15 --sin-consola
corre gamesetup 20 --sin-consola
corre sesion    30

echo "=== tanda «$ETQ» completa"
python3 "$S29/resume.py" "$S29" --filtro "$ETQ"
