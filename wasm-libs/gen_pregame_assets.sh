#!/bin/bash
# Spike 16 — assets del menú principal del mod `public`.
#
# Copia al overlay visual (wasm-libs/visual-assets/) el cierre exacto de
# ficheros que exige page_pregame.xml del mod public, más la configuración
# por defecto del motor:
#
#   data/mods/public/gui/page_pregame.xml   la página
#   data/mods/public/gui/common/            <script directory="gui/common/">
#                                           + campaigns/ + los XML incluidos
#                                           (setup/sprites/styles/global)
#   data/mods/public/gui/pregame/           mainmenu + módulos ES + fondos
#   data/config/default.cfg                 CONFIG_Init (Config.cpp:111)
#
# Los 3 XML restantes del árbol (common/modern/{setup,styles,sprites}.xml)
# viven en el mod base `mod`, que ya va entero en el bundle headless.
#
# Las texturas son harina de otro costal: van por gen_ui_cache.sh /
# gen_pregame_cache.sh porque necesitan pull de Git LFS y conversión a DDS.
#
# Idempotente: se puede ejecutar tantas veces como haga falta.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODS="$ROOT/0ad/binaries/data/mods"
DATA="$ROOT/0ad/binaries/data"
OVERLAY="$ROOT/wasm-libs/visual-assets"

DEST_GUI="$OVERLAY/data/mods/public/gui"
DEST_CFG="$OVERLAY/data/config"

mkdir -p "$DEST_GUI" "$DEST_CFG"

# El árbol GUI: XML + JS, sin binarios. Se copia entero `common/` y
# `pregame/` porque <script directory="..."> carga todo el directorio: un
# cierre por fichero se rompería en silencio al añadir upstream un .js nuevo.
cp "$MODS/public/gui/page_pregame.xml" "$DEST_GUI/"
rm -rf "$DEST_GUI/common" "$DEST_GUI/pregame"
cp -r "$MODS/public/gui/common" "$DEST_GUI/common"
cp -r "$MODS/public/gui/pregame" "$DEST_GUI/pregame"

# page_credits.xml es la página hija del spike: el item «Credits» del menú
# la abre con Engine.OpenChildPage en un solo click (MainMenuItems.js:382),
# y su árbol de includes no añade ni una textura nueva.
cp "$MODS/public/gui/page_credits.xml" "$DEST_GUI/"
rm -rf "$DEST_GUI/credits"
cp -r "$MODS/public/gui/credits" "$DEST_GUI/credits"

# userreport/: initUserReport() lee Terms_and_Conditions.txt al arrancar el
# menú. Sin él, un ERROR de CVFSFile en cada arranque.
rm -rf "$DEST_GUI/userreport"
cp -r "$MODS/public/gui/userreport" "$DEST_GUI/userreport"

# splashscreen/: spike 17. Con el arranque real, InitPs pasa isStartup=true y
# SplashscreenHandler.js abre page_splashscreen.xml en el primer tick del
# menú — es la primera página hija del arranque nativo, no una que el arnés
# pida. Su árbol de includes no añade ninguna textura nueva.
cp "$MODS/public/gui/page_splashscreen.xml" "$DEST_GUI/"
rm -rf "$DEST_GUI/splashscreen"
cp -r "$MODS/public/gui/splashscreen" "$DEST_GUI/splashscreen"

# La configuración por defecto. El VFS la monta como config/ (RData()/config),
# igual que InitVfs en el flujo nativo.
cp "$DATA/config/default.cfg" "$DEST_CFG/default.cfg"

files=$(find "$DEST_GUI" "$DEST_CFG" -type f | wc -l)
bytes=$(du -sb "$DEST_GUI" "$DEST_CFG" | awk '{s+=$1} END {print s}')

echo "=== Spike 16: assets del pregame ==="
echo "  destino: $OVERLAY"
echo "  ficheros: $files"
echo "  tamaño:   $bytes bytes"

# Guardia: el árbol de includes de page_pregame.xml debe estar resuelto.
# Los tres common/modern/* los aporta el mod base; el resto tiene que estar
# aquí o el parseo de la página fallará en runtime sin decir por qué.
missing=0
for page in page_pregame.xml page_credits.xml page_splashscreen.xml; do
	while read -r inc; do
		case "$inc" in
			common/modern/*)
				[ -f "$MODS/mod/gui/$inc" ] || { echo "  FALTA (mod base): $inc"; missing=1; } ;;
			*/)
				[ -d "$DEST_GUI/$inc" ] || { echo "  FALTA (directorio): $inc"; missing=1; } ;;
			*)
				[ -f "$DEST_GUI/$inc" ] || { echo "  FALTA: $inc"; missing=1; } ;;
		esac
	done < <(grep -oE '<include>[^<]*</include>' "$DEST_GUI/$page" |
		sed 's|<include>||;s|</include>||')
	[ "$missing" -eq 0 ] && echo "  árbol de includes de $page: completo"
done

[ "$missing" -eq 0 ] || { echo "ERROR: el árbol de includes está incompleto"; exit 1; }
