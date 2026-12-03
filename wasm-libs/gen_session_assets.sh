#!/bin/bash
# Spike 24B — assets de la página de sesión del mod `public`.
#
# Copia al overlay visual (wasm-libs/visual-assets/) el cierre de ficheros de
# texto que exige page_session.xml:
#
#   data/mods/public/gui/page_session.xml   la página
#   data/mods/public/gui/session/           <script directory="gui/session/">
#                                           y sus ocho subdirectorios de
#                                           scripts, más setup/sprites/styles
#                                           y los XML incluidos
#   data/mods/public/gui/maps/              <script directory="gui/maps/">
#   data/mods/public/gui/hotkeys/spec/      input.js:
#                                           Engine.ReadJSONFile("gui/hotkeys/
#                                           spec/{selection,structures}.json")
#
# `gui/common/` (con campaigns/) ya lo copia gen_pregame_assets.sh entero, y
# los tres XML de `common/modern/` viven en el mod base `mod`, que va entero
# en el bundle headless.
#
# Se copian directorios completos y no un cierre por fichero a propósito:
# <script directory="..."> carga todo el directorio, así que una lista fichero
# a fichero se rompería en silencio en cuanto upstream añada un .js.
#
# Aquí no hay ni un binario: el árbol gui/session son .js, .xml y .json. Las
# texturas de los paneles de sesión son harina de otro costal (Git LFS +
# conversión a DDS) y quedan fuera del alcance del spike: sin ellas el
# CTextureManager sirve su textura de reemplazo y registra el fallo una vez,
# que es exactamente la reserva declarada de «sin exigir todavía todos los
# paneles ni el minimapa completo».
#
# Idempotente: se puede ejecutar tantas veces como haga falta.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODS="$ROOT/0ad/binaries/data/mods"
OVERLAY="$ROOT/wasm-libs/visual-assets"

DEST_GUI="$OVERLAY/data/mods/public/gui"

mkdir -p "$DEST_GUI"

cp "$MODS/public/gui/page_session.xml" "$DEST_GUI/"

for directory in session maps; do
	rm -rf "${DEST_GUI:?}/$directory"
	cp -r "$MODS/public/gui/$directory" "$DEST_GUI/$directory"
done

# De gui/hotkeys/ solo las especificaciones que input.js lee por nombre; la
# página de configuración de atajos no entra en el alcance.
rm -rf "$DEST_GUI/hotkeys"
mkdir -p "$DEST_GUI/hotkeys/spec"
cp "$MODS/public/gui/hotkeys/spec/"*.json "$DEST_GUI/hotkeys/spec/"

# Ningún puntero de Git LFS puede colarse en el overlay: el motor lo leería
# como si fuera el fichero real.
if grep -rlq "^version https://git-lfs" "$DEST_GUI/session" "$DEST_GUI/maps" \
	"$DEST_GUI/hotkeys" "$DEST_GUI/page_session.xml"; then
	echo "FATAL: hay punteros de Git LFS sin materializar en el overlay" >&2
	exit 1
fi

files=$(find "$DEST_GUI/session" "$DEST_GUI/maps" "$DEST_GUI/hotkeys" -type f | wc -l)
echo "Session GUI overlay generated ($((files + 1)) files)"
