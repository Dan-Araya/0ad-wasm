#!/bin/bash
# Spike 27 — lanza una puerta de navegador sobre un Chrome limpio.
#
#   bash corre_puerta.sh <driver.mjs> <directorio-de-salida> [args del driver...]
#
# Existe por la regla 14 del traspaso, que costó dos problemas de bitácora:
#
#   * si queda un Chrome anterior escuchando en 9333, el nuevo arranca igual
#     —sobre IPv6— y `curl` devuelve el target del viejo: la puerta corre sobre
#     un perfil sucio y nadie se entera (P6 del spike 25);
#   * si quedan procesos hijos del anterior cerrando sockets, la puerta
#     siguiente muere en el arranque con «Failed to fetch» en un puñado de
#     assets al azar (P5 del spike 26).
#
# Por eso no basta con esperar a que el puerto se libere: hay que esperar a que
# no quede ningún proceso `chrome`.
#
# El servidor es serve_assets.py y no `python3 -m http.server`: el backlog de 5
# de este último no aguanta las peticiones del perfil gamesetup.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DRIVER="${1:?uso: corre_puerta.sh <driver.mjs> <salida> [args...]}"
OUT="${2:?uso: corre_puerta.sh <driver.mjs> <salida> [args...]}"
PROFILE=/tmp/0ad-spike27-gate
PORT=8095
CDP=9333

# Por nombre exacto de proceso y no `pgrep -f chrome`: el conector de GNOME es
# un python3 con «chrome-extension://…» en la línea de órdenes y no se va nunca,
# así que un patrón por línea de órdenes esperaría para siempre.
# `pgrep -x` compara con el nombre del proceso, que el núcleo trunca a 15
# caracteres: el crashpad handler no cabe y hay que buscarlo por línea completa.
vivos() { pgrep -x chrome; pgrep -f chrome_crashpad_handler; }

pkill -x chrome 2>/dev/null || true
for _ in $(seq 1 60); do
	vivos >/dev/null || break
	sleep 1
done
if vivos >/dev/null; then
	echo "FALLO: sigue habiendo procesos chrome; la puerta no arranca sobre un perfil sucio" >&2
	vivos >&2
	exit 1
fi

if ! curl -s --max-time 2 "http://127.0.0.1:$PORT/index.html" >/dev/null; then
	echo "== arrancando serve_assets.py en $PORT"
	python3 "$ROOT/spikes/25-partida-single-player/serve_assets.py" "$PORT" \
		"$ROOT/build-premake-wasm/visual/bin" &
	sleep 2
fi

rm -rf "$PROFILE"
google-chrome --headless=new --remote-debugging-port=$CDP \
	--user-data-dir="$PROFILE" --no-first-run \
	--window-size=1280,1100 --use-angle=swiftshader-webgl about:blank \
	>/tmp/chrome-spike27.log 2>&1 &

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
mkdir -p "$OUT"
set +e
node "$DRIVER" "$TARGET" "$OUT" "${@:3}"
status=$?
set -e

pkill -x chrome 2>/dev/null || true
exit $status
