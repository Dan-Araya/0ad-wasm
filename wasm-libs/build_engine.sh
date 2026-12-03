#!/bin/bash
# Full engine rebuild for WASM — replaces the object set of
# spikes/03-integracion/build/obj, which is unusable because it was compiled
# against the NATIVE x86_64 SpiderMonkey headers (include-release,
# JS_PUNBOX64). SpiderMonkey-WASM is 32-bit (JS_NUNBOX32): every inline
# JS::Value accessor in those objects misreads the value tag.
#
# Differences vs the original spike build (build_all.sh):
#   - SpiderMonkey headers: wasm-libs/sm-include (materialized copy of
#     mozjs build-wasm/dist/include, JS_NUNBOX32)
#   - libxml2 headers: wasm-libs/install/include/libxml2 (WASM build, not
#     Fedora RPM x86 headers)
#   - -DCONFIG2_FILE_ENABLE_AIO=0 + aio.h shim so the 4 lib/file VFS files
#     (real_directory, io, write_buffer, archive_zip) compile
#   - additionally compiles renderer/TerrainOverlay.cpp and
#     renderer/RenderingOptions.cpp so CCmpPathfinder and CCmpUnitRenderer
#     link (they are registered components; startup calls their
#     RegisterComponentType_* unconditionally)
#   - TaskManager replaced by 0-worker inline stub
#   - entry point: wasm-libs/wasm_main.cpp (mirrors native main.cpp replay path)
#
# Output: wasm-libs/build/pyrogenesis.{js,wasm,data}
set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SPIKE="$ROOT/spikes/03-integracion"
SOURCE="$ROOT/0ad/source"
WL="$ROOT/wasm-libs"
OBJ_DIR="$WL/obj-full"
ERR_DIR="$WL/errors"
OUT_DIR="$WL/build"
SM="$ROOT/spikes/02-sm-compilacion/sm_full.a"
XML_LIB="$WL/install/lib/libxml2.a"
JOBS=$(nproc)

source ~/emsdk/emsdk_env.sh 2>/dev/null

mkdir -p "$OBJ_DIR" "$ERR_DIR" "$OUT_DIR"

FLAGS=(
  -std=c++20
  -O3                                       # spike 29: the objects used to be
                                            # compiled without any -O at all.
                                            # -O3 is what the NATIVE oracle uses
                                            # (premake, filter "Release",
                                            # optimize "Speed"), so the goldens
                                            # judge the same optimisation level
                                            # on both sides.
  -I"$SOURCE"
  -I"$SOURCE/pch/engine"
  -I"$SOURCE/pch/simulation2"
  -I"$SOURCE/pch/scriptinterface"
  -I"$SOURCE/pch/network"
  -I"$SOURCE/pch/lowlevel"
  -I"$SOURCE/pch/tinygettext"
  -I"$WL/sm-include"                        # SpiderMonkey WASM headers (NUNBOX32)
  -I"$WL/install/include/libxml2"           # libxml2 WASM headers
  -I"$SPIKE/sysroot/usr/include"            # boost/fmt/enet/sodium/curl/unicode x86 headers (header-only use)
  -I"$ROOT/0ad/libraries/source/cpp-httplib/include"
  -I"$SOURCE/third_party/tinygettext/include"
  -sUSE_SDL=2                               # SDL2 port headers for compile
  -fexceptions                              # engine uses exceptions; emcc default aborts on throw
  -D__STDC_LIMIT_MACROS
  -DUNICODE
  -DNDEBUG                                  # same release preprocessor state as
  -DCONFIG_FINAL=1                          # the NATIVE binary that produced the
                                            # goldens (premake5.lua, filter
                                            # "Release"). Added in spike 29: this
                                            # build never passed them, which is why
                                            # premake carried an emscripten
                                            # exception; the four gates prove the
                                            # hashes do not care.
  -DCONFIG2_LOBBY=0
  -DCONFIG2_AUDIO=0
  -DCONFIG2_NVTT=0
  -DCONFIG2_MINIUPNPC=0
  -DCONFIG2_ICU=0                           # no wasm icu here: L10n's icu-touching
                                            # members stay out of live code (the
                                            # replay never instantiates L10n)
  -DFMT_HEADER_ONLY
  -Wno-invalid-offsetof
  -Wno-unknown-warning-option
)

echo "=== Phase 1: generating compile job list ==="
DIRS=(maths lib third_party/tinygettext/src ps simulation2 scriptinterface network i18n)
JOBLIST="$WL/compile_jobs.txt"
: > "$JOBLIST"

for dir in "${DIRS[@]}"; do
  mod=$(echo "$dir" | tr '/' '_')
  # efreetype.cpp (FT_* stubs for the VISUAL CRenderer link) needs the
  # FreeType headers, which this headless build does not carry; nothing
  # headless references FT_*, so keep the golden object set unchanged.
  find "$SOURCE/$dir" -maxdepth 4 -name "*.cpp" ! -name "efreetype.cpp" | while read -r f; do
    echo "$f|$OBJ_DIR/${mod}_$(basename "$f" .cpp).o"
  done >> "$JOBLIST"
done

# Graphics/renderer singles needed headless: CWorld constructs
# CTerrain/CUnitManager/CMapReader; the random-map path needs MapGenerator;
# CCmpVisualActor pulls Unit/Object*/Mesh/SkeletonAnim managers.
for f_rel in graphics/LightEnv.cpp graphics/GameView.cpp \
             graphics/Terrain.cpp graphics/Patch.cpp \
             graphics/MapReader.cpp graphics/MapIO.cpp graphics/MapGenerator.cpp \
             graphics/TerrainProperties.cpp graphics/Camera.cpp \
             graphics/HeightMipmap.cpp graphics/Unit.cpp graphics/UnitManager.cpp \
             graphics/UnitAnimation.cpp graphics/ObjectBase.cpp \
             graphics/ObjectEntry.cpp graphics/ObjectManager.cpp \
             graphics/MeshManager.cpp graphics/SkeletonAnimManager.cpp \
             graphics/Model.cpp graphics/Decal.cpp graphics/ModelDef.cpp \
             graphics/ModelAbstract.cpp \
             graphics/MiniPatch.cpp graphics/TerrainTextureManager.cpp \
             graphics/TerrainTextureEntry.cpp graphics/TextureManager.cpp \
             graphics/Material.cpp graphics/MaterialManager.cpp \
             graphics/ShaderDefines.cpp graphics/Overlay.cpp \
             graphics/ParticleManager.cpp graphics/ParticleEmitter.cpp \
             graphics/ParticleEmitterType.cpp graphics/TerritoryBoundary.cpp \
             renderer/TerrainOverlay.cpp renderer/RenderingOptions.cpp; do
  mod=$(dirname "$f_rel" | tr '/' '_')
  echo "$SOURCE/$f_rel|$OBJ_DIR/${mod}_$(basename "$f_rel" .cpp).o" >> "$JOBLIST"
done

echo "  $(wc -l < "$JOBLIST") files"

echo "=== Phase 2: compiling (parallel x$JOBS) ==="
# No spaces in any path, so plain command lines are safe.
FLAGS_STR="${FLAGS[*]}"
CMDS="$WL/compile_cmds.txt"
: > "$CMDS"
while IFS='|' read -r src out; do
  [ -f "$out" ] && continue  # incremental: skip existing objects
  errf="$ERR_DIR/$(basename "$out" .o).err"
  echo "emcc $FLAGS_STR -c $src -o $out 2>$errf || true" >> "$CMDS"
done < "$JOBLIST"
echo "  $(wc -l < "$CMDS") to compile (rest cached)"
xargs -P "$JOBS" -I{} bash -c '{}' < "$CMDS"

TOTAL=$(wc -l < "$JOBLIST")
BUILT=$(find "$OBJ_DIR" -name "*.o" | wc -l)
echo "  built $BUILT/$TOTAL objects"

echo "=== Phase 3: stubs + entry point ==="
emcc "${FLAGS[@]}" -c "$SOURCE/main_wasm.cpp" -o "$OBJ_DIR/main_wasm.o"
emcc "${FLAGS[@]}" -c "$WL/stubs/PlatformStubs.cpp" -o "$OBJ_DIR/zz_stubs_Platform.o"

echo "=== Phase 4: object list (platform filter) ==="
find "$OBJ_DIR" -name "*.o" | sort > "$OUT_DIR/objects_all.txt"
# Same platform filter as the original spike (objects_filtered4): remove
# per-arch and per-OS duplicates (Emscripten keeps os/unix/* and
# os/emscripten/*). Most other platform files fail to compile and are
# absent anyway. The BSD dir_watch stub also compiles, but Emscripten
# provides the same functions through edir_watch.cpp.
grep -v -E '/lib_(aarch64|amd64|arm|e2k|loong64|ppc64|riscv64|linux|bsd|win|osx|dir_watch)\.o$' \
  "$OUT_DIR/objects_all.txt" \
  > "$OUT_DIR/link_objects.txt"
echo "  $(wc -l < "$OUT_DIR/link_objects.txt") objects to link"

echo "=== Phase 5: linking ==="
cd "$SPIKE"  # --preload-file uses relative path assets@/
emcc -std=c++20 -O2 -fexceptions \
  -sUSE_SDL=2 -sUSE_LIBPNG -sUSE_ZLIB=1 \
  -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=536870912 -sALLOW_MEMORY_GROWTH=1 \
  -sERROR_ON_UNDEFINED_SYMBOLS=0 \
  ${LINK_EXTRA:-} \
  --preload-file assets@/ \
  --preload-file "$ROOT/spikes/23-human-command/spike23-commands.txt@/spike23_commands.txt" \
  --preload-file "$ROOT/spikes/24b-seleccion-sesion/spike24b-commands.txt@/spike24b_commands.txt" \
  @"$OUT_DIR/link_objects.txt" \
  "$XML_LIB" \
  "$SM" \
  -o "$OUT_DIR/pyrogenesis.js" 2> >(grep -vE "^warning: undefined symbol" >&2)

echo "=== Done ==="
ls -lh "$OUT_DIR/pyrogenesis.wasm" "$OUT_DIR/pyrogenesis.js" "$OUT_DIR/pyrogenesis.data"
