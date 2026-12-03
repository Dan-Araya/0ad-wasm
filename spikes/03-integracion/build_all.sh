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

echo "=== Phase 1: Compiling engine modules ==="

BASE_INC=(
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
)

DEFINES=(
  -D__STDC_LIMIT_MACROS
  -DUNICODE
  -DCONFIG2_LOBBY=0
  -DCONFIG2_AUDIO=0
  -DCONFIG2_NVTT=0
  -DCONFIG2_MINIUPNPC=0
  -DFMT_HEADER_ONLY
)

WARNINGS=(
  -Wno-invalid-offsetof
  -Wno-unknown-warning-option
)

DIRS=(
  "maths:engine"
  "lib:lowlevel"
  "third_party/tinygettext/src:tinygettext"
  "ps:engine"
  "simulation2:simulation2"
  "scriptinterface:scriptinterface"
  "network:network"
  "i18n:engine"
)

TOTAL=0
SUCCESS=0
declare -a FAILED_FILES=()

for entry in "${DIRS[@]}"; do
  dir="${entry%%:*}"
  pch="${entry##*:}"
  pch_flag="$SOURCE/pch/$pch"

  for f in $(find "$SOURCE/$dir" -maxdepth 4 -name "*.cpp" 2>/dev/null); do
    TOTAL=$((TOTAL + 1))
    base=$(basename "$f" .cpp)
    mod=$(echo "$dir" | tr '/' '_')
    out="$OBJ_DIR/${mod}_${base}.o"
    err="$ERR_DIR/${mod}_${base}.err"

    if emcc -std=c++20 "${BASE_INC[@]}" -I"$pch_flag" "${DEFINES[@]}" "${WARNINGS[@]}" \
        -c "$f" -o "$out" 2>"$err"; then
      SUCCESS=$((SUCCESS + 1))
    else
      FAILED_FILES+=("$f")
    fi
  done
done

echo ""
echo "=== Phase 2: Compiling specific graphics files ==="

GFX_FILES=(
  "graphics/LightEnv.cpp"
  "graphics/GameView.cpp"
)

for f_rel in "${GFX_FILES[@]}"; do
  TOTAL=$((TOTAL + 1))
  f="$SOURCE/$f_rel"
  base=$(basename "$f" .cpp)
  mod=$(echo "$(dirname "$f_rel")" | tr '/' '_')
  out="$OBJ_DIR/${mod}_${base}.o"
  err="$ERR_DIR/${mod}_${base}.err"

  echo "  Compiling $f_rel..."
  if emcc -std=c++20 "${BASE_INC[@]}" -I"$SOURCE/pch/engine" "${DEFINES[@]}" "${WARNINGS[@]}" \
      -c "$f" -o "$out" 2>"$err"; then
    SUCCESS=$((SUCCESS + 1))
  else
    FAILED_FILES+=("$f")
    echo "    FAILED"
  fi
done

echo ""
echo "=== Phase 3: Compiling stubs ==="

STUBS_FILES=(
  "platform"
)

for s in "${STUBS_FILES[@]}"; do
  TOTAL=$((TOTAL + 1))
  f="$STUBS_DIR/${s}.cpp"
  out="$OBJ_DIR/stubs_${s}.o"
  err="$ERR_DIR/stubs_${s}.err"
  if emcc -std=c++20 "${BASE_INC[@]}" "${DEFINES[@]}" "${WARNINGS[@]}" \
      -c "$f" -o "$out" 2>"$err"; then
    SUCCESS=$((SUCCESS + 1))
  else
    FAILED_FILES+=("$f")
  fi
done

FAILED=$((TOTAL - SUCCESS))
echo ""
echo "=== Compilation Results ==="
echo "Total: $TOTAL"
echo "Success: $SUCCESS"
echo "Failed: $FAILED"

if [ $FAILED -gt 0 ]; then
  echo ""
  echo "=== Failed files ==="
  for f in "${FAILED_FILES[@]}"; do
    echo "  $f"
  done
  echo ""
  echo "=== Error samples (first 10) ==="
  count=0
  for ef in "$ERR_DIR"/*.err; do
    if [ -s "$ef" ]; then
      count=$((count + 1))
      if [ $count -le 10 ]; then
        base=$(basename "$ef" .err)
        echo "--- $base ---"
        head -5 "$ef"
      fi
    fi
  done
fi

echo ""
echo "=== Phase 4: Filtering platform objects ==="

find "$OBJ_DIR" -name "*.o" | sort > "$BUILD_DIR/objects_all.txt"

grep -v -E '/lib_(aarch64|amd64|arm|e2k|loong64|ppc64|riscv64|linux|bsd|win|osx)\.o$' \
  "$BUILD_DIR/objects_all.txt" > "$BUILD_DIR/objects_filtered.txt"

echo "Total objects: $(wc -l < "$BUILD_DIR/objects_all.txt")"
echo "Filtered objects: $(wc -l < "$BUILD_DIR/objects_filtered.txt")"

echo ""
echo "=== Phase 5: Linking WASM ==="

OBJS=$(cat "$BUILD_DIR/objects_filtered.txt" | tr '\n' ' ')
WASM_MAIN="$ROOT/spike-integracion/wasm_main.cpp"
SM="$ROOT/spike-etapa-c/sm_full.a"

emcc -std=c++20 -O2 \
  "${BASE_INC[@]}" \
  "${DEFINES[@]}" \
  "${WARNINGS[@]}" \
  -sUSE_SDL=2 -sUSE_LIBPNG -sUSE_ZLIB=1 \
  -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=536870912 \
  -sERROR_ON_UNDEFINED_SYMBOLS=0 \
  $WASM_MAIN $OBJS $SM \
  -o "$BUILD_DIR/pyrogenesis.js"

echo ""
echo "=== Done ==="
echo "WASM: $BUILD_DIR/pyrogenesis.wasm"
echo "JS:   $BUILD_DIR/pyrogenesis.js"
ls -lh "$BUILD_DIR/pyrogenesis.wasm" "$BUILD_DIR/pyrogenesis.js"
