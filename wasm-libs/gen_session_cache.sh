#!/usr/bin/env bash
# Spike 24B — caché DDS de las tres máscaras de ratón del minimapa.
#
# Mismo oráculo que gen_ui_cache.sh (spike 12): el build WASM no lleva NVTT,
# así que CTextureManager solo puede cargar texturas que ya tengan su DDS de
# archive-cache al lado en el VFS (<file>.png.cached.dds, CCacheLoader).
#
# Aquí además hace falta para algo que no es dibujar: MouseEventMask.cpp carga
# la textura por CCacheLoader, la descomprime en CPU (tex.transform) y usa su
# canal alfa como forma clicable. Sin el fichero, asignar `mouse_event_mask`
# desde JS lanza — y eso es exactamente lo que mataba el init() de
# page_session.xml en MiniMapDiplomacyColorsButton.js:11.
#
# Las tres son el cierre mínimo medido: la primera la asigna el JS (lanza si
# falta) y las otras dos las declara MiniMap.xml (hoy registran ERROR).
# El resto del arte de los paneles de sesión queda deliberadamente fuera: sin
# él CTextureManager sirve su textura de reemplazo, que es la reserva
# declarada del spike.
#
# Los objetos LFS se traen con la lista explícita de
# spikes/24b-seleccion-sesion/GUIA_REPRODUCIBILIDAD.md §2.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE="$ROOT/0ad/binaries/data/mods/public/art/textures/ui/session"
OVERLAY="$ROOT/wasm-libs/visual-assets/data/mods/public/art/textures/ui/session"

TEXTURES=(
  minimap-diplomacy-on.png
  minimap-idle.png
  minimap-player-flare.png
)

echo "=== 1/2 Checking the three selective Git LFS objects ==="
for f in "${TEXTURES[@]}"; do
  if head -c 60 "$SOURCE/$f" | grep -q "git-lfs"; then
    echo "ERROR: $SOURCE/$f is still a Git LFS pointer." >&2
    echo "Run the selective pull from the Spike 24B guide first." >&2
    exit 1
  fi
done

echo "=== 2/2 Encoding DXT5 no-mipmap .cached.dds (ImageMagick) ==="
mkdir -p "$OVERLAY"
for f in "${TEXTURES[@]}"; do
  out="$OVERLAY/$f.cached.dds"
  [ -s "$out" ] && { echo "  (cached) $f"; continue; }
  echo "  $f"
  magick "$SOURCE/$f" -define dds:compression=dxt5 -define dds:mipmaps=0 "$out"
done

echo "Session minimap mask overlay:"
find "$OVERLAY" -type f -printf '  %f %s bytes\n' | sort
