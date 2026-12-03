#!/bin/bash
# Spike 28 — lanza una MEDIDA de navegador sobre un Chrome limpio.
#
#   bash corre_medida.sh <driver.mjs> <directorio-de-salida> [args del driver...]
#
# Es corre_puerta.sh del spike 27 con dos diferencias deliberadas.
#
# PRIMERA: el modo de GPU se elige con la variable GPU y por defecto es la GPU
# REAL, no SwiftShader.
#
#   GPU=gpu          ANGLE sobre la Intel UHD del equipo (por defecto)
#   GPU=swiftshader  el rasterizador por software de las puertas del 27
#
# El motivo es el síntoma que abrió este spike: «en un Chrome con GPU real va
# mortalmente lento». Medir eso en SwiftShader mediría otra cosa. Se comprobó
# que --headless=new alcanza la GPU real en este equipo:
#   ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)
# frente al de las puertas:
#   ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader)
#
# SEGUNDA: reintenta cuando el arranque muere pidiendo assets. El driver sale
# con código 3 cuando el motor abortó con «Failed to fetch» —el P5 del spike 26,
# sockets del Chrome anterior—, que no es una medida fallida sino una corrida
# que no llegó a empezar. Sin esto, una batería de doce corridas pierde tres.
#
# Lo demás se conserva palabra por palabra del 27, porque las razones siguen
# valiendo (regla 14 del traspaso, y dos problemas de bitácora detrás):
#
#   * si queda un Chrome anterior escuchando en 9333, el nuevo arranca igual
#     —sobre IPv6— y `curl` devuelve el target del viejo: la medida corre sobre
#     un perfil sucio y nadie se entera (P6 del spike 25);
#   * si quedan procesos hijos del anterior cerrando sockets, la corrida
#     siguiente muere en el arranque con «Failed to fetch» en un puñado de
#     assets al azar (P5 del spike 26).
#
# El servidor es serve_assets.py y no `python3 -m http.server`: el backlog de 5
# de este último no aguanta las peticiones del perfil gamesetup.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DRIVER="${1:?uso: corre_medida.sh <driver.mjs> <salida> [args...]}"
OUT="${2:?uso: corre_medida.sh <driver.mjs> <salida> [args...]}"
PROFILE=/tmp/0ad-spike28-gate
PORT=8095
CDP=9333
GPU="${GPU:-gpu}"
INTENTOS="${INTENTOS:-3}"

case "$GPU" in
	gpu) GPU_FLAGS=(--use-angle=default --ignore-gpu-blocklist) ;;
	swiftshader) GPU_FLAGS=(--use-angle=swiftshader-webgl) ;;
	*) echo "GPU debe ser 'gpu' o 'swiftshader', no '$GPU'" >&2; exit 2 ;;
esac

# Por nombre exacto de proceso y no `pgrep -f chrome`: el conector de GNOME es
# un python3 con «chrome-extension://…» en la línea de órdenes y no se va nunca,
# así que un patrón por línea de órdenes esperaría para siempre.
# `pgrep -x` compara con el nombre del proceso, que el núcleo trunca a 15
# caracteres: el crashpad handler no cabe y hay que buscarlo por línea completa.
vivos() { pgrep -x chrome; pgrep -f chrome_crashpad_handler; }

espera_chrome_muerto() {
	pkill -x chrome 2>/dev/null || true
	for _ in $(seq 1 60); do
		vivos >/dev/null || break
		sleep 1
	done
	if vivos >/dev/null; then
		echo "FALLO: sigue habiendo procesos chrome; la medida no arranca sobre un perfil sucio" >&2
		vivos >&2
		exit 1
	fi
}

mkdir -p "$OUT"
status=0
for intento in $(seq 1 "$INTENTOS"); do
	espera_chrome_muerto

	# Regla 15 del traspaso: cada perfil de Chrome ocupa ~270 MB y /tmp es un
	# tmpfs de 3,8 G. Una medida que muere por disco lleno parece un fallo de
	# código durante media hora.
	LIBRE=$(df -m --output=avail /tmp | tail -1)
	if [ "$LIBRE" -lt 600 ]; then
		echo "FALLO: sólo quedan ${LIBRE} MB en /tmp; borra perfiles viejos antes de medir" >&2
		exit 1
	fi

	if ! curl -s --max-time 2 "http://127.0.0.1:$PORT/index.html" >/dev/null; then
		echo "== arrancando serve_assets.py en $PORT"
		python3 "$ROOT/spikes/25-partida-single-player/serve_assets.py" "$PORT" \
			"$ROOT/build-premake-wasm/visual/bin" &
		sleep 2
	fi

	# Los arneses de medida viven en wasm-libs/visual/ y se copian al árbol
	# servido en cada corrida: misma disciplina que el resto del port, y evita
	# medir una copia vieja.
	cp "$ROOT/wasm-libs/visual/index-medida.html" "$ROOT/build-premake-wasm/visual/bin/"
	cp "$ROOT/wasm-libs/visual/index-sinlog.html" "$ROOT/build-premake-wasm/visual/bin/"

	rm -rf "$PROFILE"
	echo "== Chrome headless con GPU=$GPU ${GPU_FLAGS[*]} (intento $intento/$INTENTOS)"
	google-chrome --headless=new --remote-debugging-port=$CDP \
		--user-data-dir="$PROFILE" --no-first-run \
		--window-size=1280,1100 "${GPU_FLAGS[@]}" about:blank \
		>/tmp/chrome-spike28.log 2>&1 &

	TARGET=""
	for _ in $(seq 1 60); do
		TARGET=$(curl -s "http://127.0.0.1:$CDP/json/list" 2>/dev/null |
			python3 -c 'import json,sys
try:
	for t in json.load(sys.stdin):
		if t["type"] == "page":
			print(t["id"]); break
except Exception:
	pass' || true)
		[ -n "${TARGET:-}" ] && break
		sleep 1
	done
	if [ -z "${TARGET:-}" ]; then
		echo "FALLO: Chrome no expuso ningún target «page» en $CDP" >&2
		exit 1
	fi

	echo "== target $TARGET; driver $DRIVER"
	set +e
	GPU_MODO="$GPU" node "$DRIVER" "$TARGET" "$OUT" "${@:3}"
	status=$?
	set -e

	# 3 = el motor abortó pidiendo assets: no llegó a medirse nada.
	[ "$status" -ne 3 ] && break
	echo "== arranque roto por assets; se repite la corrida"
	sleep 5
done

pkill -x chrome 2>/dev/null || true
exit $status
