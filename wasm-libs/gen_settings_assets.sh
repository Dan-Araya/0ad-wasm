#!/bin/bash
# Spike 19 — páginas reales de idioma y opciones del mod `public`.
#
# Copia al overlay visual el cierre de XML/JS/JSON necesario para abrir desde
# el menú principal:
#
#   page_locale.xml          selector de idioma
#   page_locale_advanced.xml selector avanzado, hijo directo del anterior
#   page_options.xml         opciones de usuario
#   page_colormixer.xml      selector de color, hijo directo de opciones,
#                            ya presente en el bundle del mod base
#
# `common/` y los estilos/sprites del mod base ya los aporta
# gen_pregame_assets.sh. Las páginas de este spike no añaden texturas fuera
# de ese cierre.
#
# Idempotente: se puede ejecutar tantas veces como haga falta.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PUBLIC_GUI="$ROOT/0ad/binaries/data/mods/public/gui"
DEST_GUI="$ROOT/wasm-libs/visual-assets/data/mods/public/gui"

mkdir -p "$DEST_GUI"

for page in \
	page_locale.xml \
	page_locale_advanced.xml \
	page_options.xml
do
	cp "$PUBLIC_GUI/$page" "$DEST_GUI/"
done

for directory in locale locale_advanced options
do
	rm -rf "$DEST_GUI/$directory"
	cp -r "$PUBLIC_GUI/$directory" "$DEST_GUI/$directory"
done

files=$(find \
	"$DEST_GUI/locale" \
	"$DEST_GUI/locale_advanced" \
	"$DEST_GUI/options" \
	-maxdepth 2 -type f | wc -l)
bytes=$(du -sb \
	"$DEST_GUI/locale" \
	"$DEST_GUI/locale_advanced" \
	"$DEST_GUI/options" | awk '{s+=$1} END {print s}')

echo "=== Spike 19: assets de idioma y opciones ==="
echo "  destino: $DEST_GUI"
echo "  ficheros de contenido: $files"
echo "  tamaño: $bytes bytes"

# Guardia del primer nivel de includes. Los common/modern/* viven en `mod`;
# common/* ya lo copia gen_pregame_assets.sh; el resto tiene que haber quedado
# materializado por este script.
missing=0
for page in \
	page_locale.xml \
	page_locale_advanced.xml \
	page_options.xml
do
	while read -r include
	do
		case "$include" in
			common/modern/*)
				[ -f "$ROOT/0ad/binaries/data/mods/mod/gui/$include" ] ||
					{ echo "  FALTA (mod base): $include"; missing=1; }
				;;
			common/*)
				[ -f "$DEST_GUI/$include" ] ||
					{ echo "  FALTA (pregame): $include"; missing=1; }
				;;
			*)
				[ -f "$DEST_GUI/$include" ] ||
					{ echo "  FALTA: $include"; missing=1; }
				;;
		esac
	done < <(grep -oE '<include>[^<]*</include>' "$DEST_GUI/$page" |
		sed 's|<include>||;s|</include>||')
	[ "$missing" -eq 0 ] && echo "  árbol de includes de $page: completo"
done

# `options.js` abre esta página del mod base si se edita una opción de color.
# No se copia al overlay porque el bundle base ya contiene su cierre completo.
for base_file in \
	gui/page_colormixer.xml \
	gui/colormixer/colormixer.xml \
	gui/colormixer/colormixer.js
do
	[ -f "$ROOT/spikes/03-integracion/assets/data/mods/mod/$base_file" ] ||
		{ echo "  FALTA (bundle mod base): $base_file"; missing=1; }
done
[ "$missing" -eq 0 ] && echo "  página hija page_colormixer.xml: presente en mod base"

[ "$missing" -eq 0 ] ||
	{ echo "ERROR: el árbol de includes está incompleto"; exit 1; }
