#!/usr/bin/env bash
# Generates the terrain texture cache for the visual WASM spike
# (spikes/SPIKE_TERRENO_REAL.md).
#
# The WASM build has no NVTT (CONFIG2_NVTT=0), so it can only load textures
# that already have an archive-cache DDS next to them in the VFS
# (<file>.png.cached.dds, see CCacheLoader/CTextureManager). The stock
# generator would be `pyrogenesis -archivebuild` on a mini-mod, but the
# spike-09 native oracle binary is itself built --without-nvtt and cannot
# convert (verified: its ArchiveBuilder run asserts and produces no DDS).
# Rebuilding the oracle with NVTT is out of the spike's scope, so the DDS
# are encoded with ImageMagick instead: standard DXT1 + full mip chain,
# decoded by the very same engine path (CCacheLoader archive-cache hit ->
# tex_dds -> BC1 upload or software S3TC decompress). Only the encoder
# differs from production; noted as a spike reservation.
#
# Prerequisites (see "Bloqueadores para el humano" in the spike doc):
#   git-lfs + the selective LFS pull of the 16 diffuse PNGs and the 14
#   standard alphamaps; ImageMagick (stock on Fedora).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PUB="$ROOT/0ad/binaries/data/mods/public"
OVERLAY="$ROOT/wasm-libs/visual-assets/data/mods/public"

# Union of the Terrains blocks of defaultbiome.json + generic/temperate.json,
# resolved through art/terrains/biome-temperate-europe/*.xml (baseTex only;
# materialmgr.quality=3 selects the terrain_base material, so no norm/spec).
DIFFUSE=(
  cliff_01.png cliff_02.png
  forestfloor_003.png forestfloor_004.png
  grass_01.png grass_02.png grass_03.png grass_04.png
  grass_dirt_01.png grass_dirt_02.png grass_dirt_03.png
  grass_mud_01.png mud_01.png
  paving_001.png paving_003.png
  rocks_dirt_01.png
)

TYPES_DIR="$PUB/art/textures/terrain/types/temperate"
ALPHA_DIR="$PUB/art/textures/terrain/alphamaps/standard"

echo "=== 1/3 Checking the LFS objects are real files ==="
for f in "${DIFFUSE[@]}"; do
  if head -c 60 "$TYPES_DIR/$f" | grep -q "git-lfs"; then
    echo "ERROR: $TYPES_DIR/$f is still a Git LFS pointer." >&2
    echo "Run the selective pull from spikes/SPIKE_TERRENO_REAL.md first." >&2
    exit 1
  fi
done
if head -c 60 "$ALPHA_DIR/blendcircle.png" | grep -q "git-lfs"; then
  echo "ERROR: alphamaps are still Git LFS pointers." >&2
  exit 1
fi

echo "=== 2/3 Encoding DXT1 .cached.dds (ImageMagick) ==="
OUT_TYPES="$OVERLAY/art/textures/terrain/types/temperate"
mkdir -p "$OUT_TYPES"
for f in "${DIFFUSE[@]}"; do
  out="$OUT_TYPES/$f.cached.dds"
  [ -s "$out" ] && { echo "  (cached) $f"; continue; }
  echo "  $f"
  magick "$TYPES_DIR/$f" -define dds:compression=dxt1 -define dds:mipmaps=12 "$out"
done

echo "=== 3/3 Installing the alphamaps (direct-decoded PNGs) ==="
mkdir -p "$OVERLAY/art/textures/terrain/alphamaps/standard"
cp "$ALPHA_DIR"/*.png "$OVERLAY/art/textures/terrain/alphamaps/standard/"

echo "Overlay contents:"
find "$OVERLAY/art/textures" -type f | sed "s|$OVERLAY/||" | sort
du -sh "$OVERLAY"

cat <<'EOF'

Done. Re-link the visual build so the new files enter pyrogenesis.data:
  cd build-premake-wasm/visual && rm -f bin/pyrogenesis.js && \
    emmake make config=release pyrogenesis
EOF
