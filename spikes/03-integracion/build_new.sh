#!/bin/bash
set -e

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SOURCE="$ROOT/0ad/source"
SYSROOT="$ROOT/spike-integracion/sysroot/usr"
PATCH_INC="$ROOT/spike-integracion/build/include"
SM_INC="$ROOT/0ad/libraries/source/spidermonkey/include-release"
CPPHTTPLIB="$ROOT/0ad/libraries/source/cpp-httplib/include"
BUILD_DIR="$ROOT/spike-integracion/build"
OBJ_DIR="$BUILD_DIR/obj"
ERR_DIR="$BUILD_DIR/errors"
STUBS_DIR="$ROOT/spike-integracion/stubs"

rm -rf "$OBJ_DIR" "$ERR_DIR"
mkdir -p "$OBJ_DIR" "$ERR_DIR"

source ~/emsdk/emsdk_env.sh 2>/dev/null

COMMON_FLAGS=(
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
  -I"$SYSROOT/include"
  -I"$SYSROOT/include/libxml2"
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

echo "=== Compiling scriptinterface files ==="
for f in $(find "$SOURCE/scriptinterface" -maxdepth 1 -name "*.cpp" 2>/dev/null); do
  base=$(basename "$f" .cpp)
  out="$OBJ_DIR/scriptinterface_${base}.o"
  echo "  $base"
  emcc "${COMMON_FLAGS[@]}" -I"$SOURCE/pch/scriptinterface" -c "$f" -o "$out" 2>"$ERR_DIR/si_${base}.err"
done

echo ""
echo "=== Compiling graphics files ==="
for f in "$SOURCE/graphics/LightEnv.cpp" "$SOURCE/graphics/GameView.cpp"; do
  base=$(basename "$f" .cpp)
  out="$OBJ_DIR/graphics_${base}.o"
  echo "  $base"
  emcc "${COMMON_FLAGS[@]}" -I"$SOURCE/pch/engine" -c "$f" -o "$out" 2>"$ERR_DIR/gfx_${base}.err"
done

echo ""
echo "=== Compiling stubs ==="
for sf in "$STUBS_DIR/platform.cpp"; do
  base=$(basename "$sf" .cpp)
  out="$OBJ_DIR/stubs_${base}.o"
  echo "  $base"
  emcc "${COMMON_FLAGS[@]}" -c "$sf" -o "$out" 2>"$ERR_DIR/stubs_${base}.err"
done

echo ""
echo "=== Compiling engine modules (parallel) ==="

DIRS=(
  "maths:engine"
  "lib:lowlevel"
  "third_party/tinygettext/src:tinygettext"
  "ps:engine"
  "simulation2:simulation2"
  "network:network"
  "i18n:engine"
)

for entry in "${DIRS[@]}"; do
  dir="${entry%%:*}"
  pch="${entry##*:}"
  pch_flag="$SOURCE/pch/$pch"
  mod=$(echo "$dir" | tr '/' '_')

  for f in $(find "$SOURCE/$dir" -maxdepth 4 -name "*.cpp" 2>/dev/null); do
    base=$(basename "$f" .cpp)
    out="$OBJ_DIR/${mod}_${base}.o"
    # Skip if already exists from this run
    if [ -f "$out" ]; then continue; fi
    emcc "${COMMON_FLAGS[@]}" -I"$pch_flag" -c "$f" -o "$out" 2>"$ERR_DIR/${mod}_${base}.err" &
  done
done

echo ""
echo "=== Compiling network files ==="
for f in $(find "$SOURCE/network" -maxdepth 4 -name "*.cpp" 2>/dev/null); do
  base=$(basename "$f" .cpp)
  out="$OBJ_DIR/network_${base}.o"
  emcc "${COMMON_FLAGS[@]}" -I"$SOURCE/pch/network" -c "$f" -o "$out" 2>"$ERR_DIR/net_${base}.err" &
done

echo "Waiting for compilation to finish..."
wait

echo ""
TOTAL=$(find "$OBJ_DIR" -name "*.o" | wc -l)
echo "Total objects: $TOTAL"

find "$OBJ_DIR" -name "*.o" | sort > "$BUILD_DIR/objects_all.txt"

grep -v -E '/lib_(aarch64|amd64|arm|e2k|loong64|ppc64|riscv64|linux|bsd|win|osx)\.o$' \
  "$BUILD_DIR/objects_all.txt" > "$BUILD_DIR/objects_filtered.txt"

echo "Filtered objects (after removing other arch/platforms): $(wc -l < "$BUILD_DIR/objects_filtered.txt")"
