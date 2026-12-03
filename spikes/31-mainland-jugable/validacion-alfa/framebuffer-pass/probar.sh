#!/usr/bin/env bash
set -euo pipefail

alfa=spikes/31-mainland-jugable/validacion-alfa
modo=${1:?usar predeterminado, x11-gl o x11-vulkan}
paquete=${2:?ruta del paquete servido en el puerto 18196}
salida=${3:?directorio nuevo de evidencia}
acciones=${4:?ruta de las acciones para medir.mjs}
puerto=${CDP_PORT:-19396}
flags=()
case "$modo" in
	predeterminado) ;;
	x11-gl) flags=(--ozone-platform=x11) ;;
	x11-vulkan) flags=(--ozone-platform=x11 --use-angle=vulkan --enable-features=Vulkan) ;;
	*) printf 'Modo desconocido: %s\n' "$modo" >&2; exit 2 ;;
esac

mkdir -p build-premake-wasm/alpha-perfiles
mkdir "$salida"
perfil=$(mktemp -d "$PWD/build-premake-wasm/alpha-perfiles/framebuffer-pass.XXXXXX")
google-chrome --remote-debugging-port="$puerto" --user-data-dir="$perfil" \
	--no-first-run --no-default-browser-check --window-size=1280,1100 \
	"${flags[@]}" about:blank >"$salida/chrome.log" 2>&1 &
chrome_pid=$!
trap 'kill "$chrome_pid" 2>/dev/null || true' EXIT
for _ in {1..100}; do
	if curl -fs "http://127.0.0.1:$puerto/json/version" >/dev/null; then
		break
	fi
	sleep .2
done
page="http://127.0.0.1:18196/${paquete}?arg=-gamesetup&arg=-session-gui"
timeout 420 node "$alfa/medir.mjs" "$puerto" "$page" "$salida" < "$acciones" 2>&1 | tee "$salida/acciones.log"
