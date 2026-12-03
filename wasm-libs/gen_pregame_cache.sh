#!/usr/bin/env bash
# Spike 16 — caché de texturas del menú principal del mod `public`.
#
# Mismo oráculo que gen_terrain_cache.sh (spike 10) y gen_ui_cache.sh (spike
# 12): el build WASM no tiene NVTT, así que CTextureManager solo puede cargar
# texturas que ya tengan un DDS de archive-cache al lado en el VFS
# (<file>.png.cached.dds, CCacheLoader). Los DDS los codifica ImageMagick;
# solo el codificador difiere del de producción.
#
# Los ajustes salen de public/art/textures/textures.xml, que no tiene
# override para ui/: format="dxt5" mipmap="true". A diferencia del mod base
# (mipmap="false", spike 12), aquí SÍ se generan mipmaps: los sprites del
# menú se muestrean con un sampler que los espera y en WebGL2 una textura sin
# la cadena completa quedaría incompleta.
#
# La lista es exactamente lo que el menú pidió en runtime (los ERROR de
# CCacheLoader de la primera corrida), no el cierre estático de los
# sprites.xml: de las 83 texturas que declaran, el menú dibuja 25.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/0ad/binaries/data/mods/public/art/textures/ui"
OVERLAY="$ROOT/wasm-libs/visual-assets/data/mods/public/art/textures/ui"

TEXTURES=(
  global/border/line_corner_bottom_left.png
  global/border/line_corner_bottom_right.png
  global/border/line_corner_top_left.png
  global/border/line_corner_top_right.png
  global/border/line_horiz.png
  global/border/line_vert.png
  global/button/button_stone_unselected.png
  # Estado hover de los items del menú (StoneButtonFancyOver en
  # common/sprites.xml). Sin ellas el item bajo el ratón sale magenta.
  global/button/button_stone_selected.png
  global/button/button_stone_selected_left_trim.png
  global/button/button_stone_selected_right_trim.png
  global/tile/stone_background.png
  pregame/shading/menu_panel_background_shading.png
  pregame/shell/logo/0ad_logo.png
  pregame/shell/logo/wfg_logo_white.png
  # Spike 17: los tres iconos del splash screen. Con el arranque real,
  # InitPs pasa isStartup=true y el mod abre page_splashscreen.xml en el
  # primer tick del menú, así que estas se piden en todo arranque.
  pregame/icons/experimental.png
  pregame/icons/lag.png
  pregame/icons/map.png
)

# Los cuatro biomas de fondo. MainMenuPage elige uno con pickRandom() dentro
# de init(), que corre síncrono dentro de SwitchPage: no hay ventana para
# fijar Math.random desde el arnés sin tocar ficheros del mod, así que van
# los cuatro y el fondo sale siempre.
for bg in "$SRC"/pregame/backgrounds/*.png; do
  TEXTURES+=("pregame/backgrounds/$(basename "$bg")")
done

echo "=== 1/2 Comprobando que los objetos LFS son ficheros reales ==="
for f in "${TEXTURES[@]}"; do
  if head -c 60 "$SRC/$f" | grep -q "git-lfs"; then
    echo "ERROR: $SRC/$f sigue siendo un puntero de Git LFS." >&2
    echo "Ejecuta antes el pull selectivo (ver GUIA_REPRODUCIBILIDAD.md)." >&2
    exit 1
  fi
done

echo "=== 2/2 Codificando DXT5 con mipmaps (ImageMagick) ==="
for f in "${TEXTURES[@]}"; do
  out="$OVERLAY/$f.cached.dds"
  [ -s "$out" ] && { echo "  (en caché) $f"; continue; }
  echo "  $f"
  mkdir -p "$(dirname "$out")"
  magick "$SRC/$f" -define dds:compression=dxt5 "$out"
done

echo
echo "Contenido del overlay:"
find "$OVERLAY" -type f -name "*.cached.dds" | sed "s|$OVERLAY/||" | sort
echo
echo "texturas: $(find "$OVERLAY" -name '*.cached.dds' | wc -l)"
du -sh "$OVERLAY"

cat <<'EOF'

Hecho. Relinkea el build visual para que entren en pyrogenesis.data:
  cd build-premake-wasm/visual && rm -f bin/pyrogenesis.data bin/pyrogenesis.js && \
    emmake make config=release pyrogenesis
EOF
