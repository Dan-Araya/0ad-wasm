#!/bin/bash
# Visual spike build (spike 07 — renderer/WebGL2 feasibility).
#
# Reuses the headless object set (obj-full/, produced by build_engine.sh)
# untouched and adds a small GLES-compiled set in obj-visual/:
#   - renderer/backend/gl/* + backend common + lib/ogl.cpp, compiled with
#     -DCONFIG2_GLES=1 (glad GLES2 loader -> WebGL through Emscripten)
#   - glad gles2 loader, shader preprocessor (ogre3d) + wrapper
#   - main_wasm_visual.cpp (async main loop + spike terrain renderer)
# The headless entry point (main_wasm.o) is excluded from the link.
#
# Output: wasm-libs/build-visual/pyrogenesis.{js,wasm,data} + index.html
# Serve over HTTP (see index.html header) — file:// won't work.
set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SPIKE="$ROOT/spikes/03-integracion"
SOURCE="$ROOT/0ad/source"
WL="$ROOT/wasm-libs"
OBJ_FULL="$WL/obj-full"
OBJ_DIR="$WL/obj-visual"
OUT_DIR="$WL/build-visual"
SM="$ROOT/spikes/02-sm-compilacion/sm_full.a"
XML_LIB="$WL/install/lib/libxml2.a"
JOBS=$(nproc)

source ~/emsdk/emsdk_env.sh 2>/dev/null

mkdir -p "$OBJ_DIR" "$OUT_DIR"

# Same base flags as build_engine.sh plus CONFIG2_GLES + glad includes.
FLAGS=(
  -std=c++20
  -I"$SOURCE"
  -I"$SOURCE/pch/engine"
  -I"$SOURCE/pch/simulation2"
  -I"$SOURCE/pch/scriptinterface"
  -I"$SOURCE/pch/network"
  -I"$SOURCE/pch/lowlevel"
  -I"$SOURCE/pch/tinygettext"
  -I"$WL/sm-include"
  -I"$WL/install/include/libxml2"
  -I"$SPIKE/sysroot/usr/include"
  -I"$ROOT/0ad/libraries/source/cpp-httplib/include"
  -I"$SOURCE/third_party/tinygettext/include"
  -I"$SOURCE/third_party/glad/include"
  -sUSE_SDL=2
  -fexceptions
  -D__STDC_LIMIT_MACROS
  -DUNICODE
  -DCONFIG2_LOBBY=0
  -DCONFIG2_AUDIO=0
  -DCONFIG2_NVTT=0
  -DCONFIG2_MINIUPNPC=0
  -DCONFIG2_ICU=0                           # this script's target is the spike 07
                                            # terrain build (no GUI, no L10n); the
                                            # icu port lives in the premake visual
                                            # workspace (emscripten5.lua)
  -DCONFIG2_GLES=1
  -DFMT_HEADER_ONLY
  -Wno-invalid-offsetof
  -Wno-unknown-warning-option
)

VISUAL_SOURCES=(
  renderer/backend/CompareOp.cpp
  renderer/backend/PipelineState.cpp
  renderer/backend/Sampler.cpp
  renderer/backend/gl/Buffer.cpp
  renderer/backend/gl/Device.cpp
  renderer/backend/gl/DeviceCommandContext.cpp
  renderer/backend/gl/Framebuffer.cpp
  renderer/backend/gl/Mapping.cpp
  renderer/backend/gl/PipelineState.cpp
  renderer/backend/gl/ShaderProgram.cpp
  renderer/backend/gl/SwapChain.cpp
  renderer/backend/gl/Texture.cpp
  graphics/Color.cpp
  graphics/PreprocessorWrapper.cpp
  lib/ogl.cpp
  third_party/glad/src/gles2.cpp
  third_party/ogre3d_preprocessor/OgreGLSLPreprocessor.cpp
  main_wasm_visual.cpp
)

echo "=== Compiling visual set (${#VISUAL_SOURCES[@]} files, parallel x$JOBS) ==="
FLAGS_STR="${FLAGS[*]}"
CMDS="$WL/compile_cmds_visual.txt"
: > "$CMDS"
for f_rel in "${VISUAL_SOURCES[@]}"; do
  mod=$(dirname "$f_rel" | tr '/.' '__')
  out="$OBJ_DIR/${mod}_$(basename "$f_rel" .cpp).o"
  [ -f "$out" ] && [ "$out" -nt "$SOURCE/$f_rel" ] && continue
  echo "emcc $FLAGS_STR -c $SOURCE/$f_rel -o $out" >> "$CMDS"
done
echo "  $(wc -l < "$CMDS") to compile (rest cached)"
xargs -P "$JOBS" -I{} bash -c '{}' < "$CMDS"

echo "=== Object list: obj-full (minus main_wasm.o) + obj-visual ==="
{
  find "$OBJ_FULL" -name "*.o" | grep -v '/main_wasm\.o$'
  find "$OBJ_DIR" -name "*.o"
} | sort | grep -v -E '/lib_(aarch64|amd64|arm|e2k|loong64|ppc64|riscv64|linux|bsd|win|osx)\.o$' \
  > "$OUT_DIR/link_objects.txt"
echo "  $(wc -l < "$OUT_DIR/link_objects.txt") objects to link"

echo "=== Linking ==="
cd "$SPIKE"  # --preload-file uses relative path assets@/
emcc -std=c++20 -O2 -fexceptions \
  -sUSE_SDL=2 -sUSE_LIBPNG -sUSE_ZLIB=1 \
  -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=536870912 -sALLOW_MEMORY_GROWTH=1 \
  -sERROR_ON_UNDEFINED_SYMBOLS=0 \
  -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 \
  ${LINK_EXTRA:-} \
  --preload-file assets@/ \
  @"$OUT_DIR/link_objects.txt" \
  "$XML_LIB" \
  "$SM" \
  -o "$OUT_DIR/pyrogenesis.js" 2> >(grep -vE "^warning: undefined symbol" >&2)

cp "$WL/visual/index.html" "$OUT_DIR/index.html"

echo "=== Done ==="
ls -lh "$OUT_DIR/pyrogenesis.wasm" "$OUT_DIR/pyrogenesis.js" "$OUT_DIR/pyrogenesis.data"
echo "Serve with:  cd $OUT_DIR && python3 -m http.server 8080"
echo "Then open:   http://localhost:8080/"
