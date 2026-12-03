#!/bin/bash
# Relink pyrogenesis.wasm with the WASM-native libxml2 (wasm-libs/install).
#
# 1. Recompiles the 3 engine files that include libxml2 headers against the
#    WASM libxml2 headers (the old objects were compiled against Fedora's
#    x86_64 headers, which have LIBXML_THREAD_ALLOC_ENABLED -> xmlFree is a
#    function-call macro there, a data symbol here => symbol type mismatch).
# 2. Reuses every other object from spikes/03-integracion/build/obj (untouched).
# 3. Links against wasm-libs/install/lib/libxml2.a + SpiderMonkey sm_full.a.
#
# Output: wasm-libs/build/pyrogenesis.{js,wasm,data}
set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SPIKE="$ROOT/spikes/03-integracion"
SOURCE="$ROOT/0ad/source"
SYSROOT="$SPIKE/sysroot/usr"
PATCH_INC="$SPIKE/build/include"
SM_INC="$ROOT/0ad/libraries/source/spidermonkey/include-release"
CPPHTTPLIB="$ROOT/0ad/libraries/source/cpp-httplib/include"
XML_INC="$ROOT/wasm-libs/install/include/libxml2"
XML_LIB="$ROOT/wasm-libs/install/lib/libxml2.a"
SM="$ROOT/spikes/02-sm-compilacion/sm_full.a"
OBJ_DIR="$ROOT/wasm-libs/obj"
OUT_DIR="$ROOT/wasm-libs/build"

mkdir -p "$OBJ_DIR" "$OUT_DIR"
source ~/emsdk/emsdk_env.sh 2>/dev/null

# Same flags as the original spike build (build_all.sh), with the WASM libxml2
# include path substituted for the extracted-RPM one. No -O flag at compile
# time, matching the original objects.
FLAGS=(
  -std=c++20
  -I"$PATCH_INC"
  -I"$SOURCE"
  -I"$SOURCE/pch/engine"
  -I"$SOURCE/pch/simulation2"
  -I"$SOURCE/pch/scriptinterface"
  -I"$SOURCE/pch/network"
  -I"$SOURCE/pch/lowlevel"
  -I"$SOURCE/pch/tinygettext"
  -I"$SM_INC"
  -I"$XML_INC"
  -I"$SYSROOT/include"
  -I"$CPPHTTPLIB"
  -D__STDC_LIMIT_MACROS
  -DUNICODE
  -DCONFIG2_LOBBY=0
  -DCONFIG2_AUDIO=0
  -DCONFIG2_NVTT=0
  -DCONFIG2_MINIUPNPC=0
  -DFMT_HEADER_ONLY
  -Wno-invalid-offsetof
  -Wno-unknown-warning-option
)

echo "=== Recompiling libxml2-consuming engine objects ==="
XML_SOURCES=(
  "ps/XMB/XMBStorage.cpp:ps_XMBStorage"
  "ps/XML/RelaxNG.cpp:ps_RelaxNG"
  "ps/XML/Xeromyces.cpp:ps_Xeromyces"
)
for entry in "${XML_SOURCES[@]}"; do
  src="${entry%%:*}"
  obj="${entry##*:}"
  echo "  $src"
  emcc "${FLAGS[@]}" -c "$SOURCE/$src" -o "$OBJ_DIR/$obj.o"
done

echo "=== Compiling WASM entry point + stubs ==="
emcc "${FLAGS[@]}" -c "$ROOT/wasm-libs/wasm_main.cpp" -o "$OBJ_DIR/wasm_main.o"
emcc "${FLAGS[@]}" -c "$ROOT/wasm-libs/stubs/TaskManagerStub.cpp" -o "$OBJ_DIR/stubs_TaskManagerStub.o"
emcc "${FLAGS[@]}" -c "$ROOT/wasm-libs/stubs/PlatformStubs.cpp" -o "$OBJ_DIR/stubs_PlatformStubs.o"

echo "=== Compiling VFS files skipped by the original build (aio.h) ==="
# These 4 never compiled in the spike: lib/posix/posix_aio.h includes <aio.h>,
# absent in Emscripten. wasm-libs/include provides a types-only shim, and
# -DCONFIG2_FILE_ENABLE_AIO=0 keeps io.cpp on the synchronous path (its
# default would be 1 because Emscripten is not detected as OS_LINUX).
AIO_SOURCES=(
  "lib/file/common/real_directory.cpp:lib_real_directory"
  "lib/file/io/io.cpp:lib_io"
  "lib/file/io/write_buffer.cpp:lib_write_buffer"
  "lib/file/archive/archive_zip.cpp:lib_archive_zip"
)
for entry in "${AIO_SOURCES[@]}"; do
  src="${entry%%:*}"
  obj="${entry##*:}"
  echo "  $src"
  emcc "${FLAGS[@]}" -I"$ROOT/wasm-libs/include" -DCONFIG2_FILE_ENABLE_AIO=0 \
    -c "$SOURCE/$src" -o "$OBJ_DIR/$obj.o"
done

echo "=== Building link object list ==="
# objects_filtered4.txt has paths relative to the spike dir; make them
# absolute, then swap out objects we rebuild here:
#  - the 3 stale libxml2 users (recompiled against WASM libxml2 headers)
#  - wasm_main.o (new entry point mirroring native main.cpp replay path)
#  - ps_TaskManager.o (replaced by 0-worker inline stub)
sed "s|^build/|$SPIKE/build/|" "$SPIKE/build/objects_filtered4.txt" \
  | grep -v -E '/(ps_XMBStorage|ps_RelaxNG|ps_Xeromyces|wasm_main|ps_TaskManager|stubs_platform)\.o$' \
  > "$OUT_DIR/link_objects.txt"
for entry in "${XML_SOURCES[@]}"; do
  echo "$OBJ_DIR/${entry##*:}.o" >> "$OUT_DIR/link_objects.txt"
done
echo "$OBJ_DIR/wasm_main.o" >> "$OUT_DIR/link_objects.txt"
echo "$OBJ_DIR/stubs_TaskManagerStub.o" >> "$OUT_DIR/link_objects.txt"
echo "$OBJ_DIR/stubs_PlatformStubs.o" >> "$OUT_DIR/link_objects.txt"
for entry in "${AIO_SOURCES[@]}"; do
  echo "$OBJ_DIR/${entry##*:}.o" >> "$OUT_DIR/link_objects.txt"
done
echo "  $(wc -l < "$OUT_DIR/link_objects.txt") objects"

echo "=== Linking ==="
cd "$SPIKE"  # --preload-file uses a relative path
emcc -std=c++20 -O2 \
  -sUSE_SDL=2 -sUSE_LIBPNG -sUSE_ZLIB=1 \
  -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=536870912 \
  -sERROR_ON_UNDEFINED_SYMBOLS=0 \
  --preload-file assets@/ \
  @"$OUT_DIR/link_objects.txt" \
  "$XML_LIB" \
  "$SM" \
  -o "$OUT_DIR/pyrogenesis.js"

echo "=== Done ==="
ls -lh "$OUT_DIR/pyrogenesis.wasm" "$OUT_DIR/pyrogenesis.js" "$OUT_DIR/pyrogenesis.data"
