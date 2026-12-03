#!/bin/bash
# Spike 26 — assets de la pantalla de resumen del mod `public`.
#
# Copia al overlay visual (wasm-libs/visual-assets/) el cierre de ficheros de
# texto que exige el camino de vuelta de una partida:
#
#   data/mods/public/gui/page_summary.xml  la página de resumen a la que
#                                          endGame(true) entrega el control
#   data/mods/public/gui/summary/          <script directory="gui/summary/">
#                                          (counters.js, layout.js, summary.js)
#                                          y el summary.xml que la página
#                                          incluye
#
# Casi todo lo demás del camino de salida —el panel de menú de la sesión, sus
# botones, QuitConfirmation y el propio session.js— ya viaja en el grupo
# `session-gui`, y page_pregame.xml en el manifiesto de arranque.
#
# La excepción es page_msgbox.xml del mod base, que el diálogo de confirmación
# abre en tiempo de ejecución con Engine.OpenChildPage: ningún recorrido de
# <include> puede verlo, así que no aparece en ningún cierre declarado. Aquí no
# se copia porque ya está en el bundle base; lo que faltaba era seleccionarlo,
# y eso lo hace gen_assets_http.py (bitácora P3).
#
# Se copia el directorio entero y no un cierre por fichero, por la misma razón
# que en gen_session_assets.sh y gen_gamesetup_assets.sh: <script directory>
# carga todo el directorio, así que una lista fichero a fichero se rompería en
# silencio en cuanto upstream añada un .js.
#
# Aquí no hay ni un binario. El resumen pinta el emblema de cada civilización
# (summary.js: `civIcon.sprite = "stretched:" + Emblem`) y esos 24 ficheros
# están en Git LFS: quedan fuera, con la misma reserva declarada desde el spike
# 24B — sin ellos el CTextureManager sirve su textura de reemplazo y registra
# el fallo una vez.
#
# Idempotente: se puede ejecutar tantas veces como haga falta.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODS="$ROOT/0ad/binaries/data/mods"
OVERLAY="$ROOT/wasm-libs/visual-assets"

DEST_GUI="$OVERLAY/data/mods/public/gui"

mkdir -p "$DEST_GUI"

cp "$MODS/public/gui/page_summary.xml" "$DEST_GUI/"

rm -rf "${DEST_GUI:?}/summary"
cp -r "$MODS/public/gui/summary" "$DEST_GUI/summary"

printf 'overlay del resumen: %s ficheros\n' \
	"$(find "$DEST_GUI/summary" -type f | wc -l)"
