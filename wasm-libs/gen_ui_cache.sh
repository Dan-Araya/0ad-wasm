#!/usr/bin/env bash
# Generates the UI texture cache for the GUI spike (spikes/SPIKE_GUI.md).
#
# Same oracle as gen_terrain_cache.sh (spike 10): the WASM build has no NVTT,
# so CTextureManager can only load textures that already have an archive-cache
# DDS co-located in the VFS (<file>.png.cached.dds, CCacheLoader). The DDS are
# encoded with ImageMagick; only the encoder differs from production.
#
# Conversion settings come from mod/art/textures/ui/textures.xml
# (mipmap="false" alpha="transparency") + the root textures.xml default
# (format="dxt5"): DXT5, no mipmaps. WebGL2 decodes them through the same
# WEBGL_compressed_texture_s3tc extension already proven with DXT1 terrain.
#
# The 16 PNGs are the ModernDialog (7) + ModernButtonRed (9) sprite sets of
# page_msgbox.xml — the selective LFS pull is listed in SPIKE_GUI.md §7.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODERN="$ROOT/0ad/binaries/data/mods/mod/art/textures/ui/global/modern"
OVERLAY="$ROOT/wasm-libs/visual-assets/data/mods/mod/art/textures/ui/global/modern"

TEXTURES=(
  background.png shadow-low.png border.png
  dialog-deco-top.png dialog-deco-bottom.png
  titlebar-middle.png titlebar-left.png
  button/red-unselected-left-top.png
  button/red-unselected-left-center.png
  button/red-unselected-left-bottom.png
  button/red-unselected-center-top.png
  button/red-unselected-center-center.png
  button/red-unselected-center-bottom.png
  button/red-unselected-right-top.png
  button/red-unselected-right-center.png
  button/red-unselected-right-bottom.png
  # Spike 17: the splash screen the real startup opens draws a separator
  # and a tick box, both from the base mod's modern theme.
  gold-separator.png
  tick-on.png
  # Spike 19: el selector de idioma y el panel de opciones usan el indicador
  # del dropdown y un separador blanco. Ambos son objetos LFS pequeños pero,
  # sin su cache DDS, CTextureManager intenta decodificar el puntero textual.
  dropdown-arrow.png
  white-separator.png
)

echo "=== 1/2 Checking the LFS objects are real files ==="
for f in "${TEXTURES[@]}"; do
  if head -c 60 "$MODERN/$f" | grep -q "git-lfs"; then
    echo "ERROR: $MODERN/$f is still a Git LFS pointer." >&2
    echo "Run the selective pull from spikes/SPIKE_GUI.md §7 first." >&2
    exit 1
  fi
done

echo "=== 2/2 Encoding DXT5 no-mipmap .cached.dds (ImageMagick) ==="
for f in "${TEXTURES[@]}"; do
  out="$OVERLAY/$f.cached.dds"
  [ -s "$out" ] && { echo "  (cached) $f"; continue; }
  echo "  $f"
  mkdir -p "$(dirname "$out")"
  magick "$MODERN/$f" -define dds:compression=dxt5 -define dds:mipmaps=0 "$out"
done

echo "Overlay contents:"
find "$OVERLAY" -type f | sed "s|$OVERLAY/||" | sort
du -sh "$OVERLAY"

cat <<'EOF'

Done. Re-link the visual build so the new files enter pyrogenesis.data:
  cd build-premake-wasm/visual && rm -f bin/pyrogenesis.js && \
    emmake make config=release pyrogenesis
EOF
