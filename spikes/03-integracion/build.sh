#!/bin/bash
# set -e  # Don't stop on errors - we want to count them

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SOURCE="$ROOT/0ad/source"
SYSROOT="$ROOT/spike-integracion/sysroot/usr"
PATCH_INC="$ROOT/spike-integracion/build/include"
SM_INC="$ROOT/0ad/libraries/source/spidermonkey/include-release"
CPPHTTPLIB="$ROOT/0ad/libraries/source/cpp-httplib/include"
BUILD_DIR="$ROOT/spike-integracion/build"
OBJ_DIR="$BUILD_DIR/obj"
ERR_DIR="$BUILD_DIR/errors"

rm -rf "$OBJ_DIR" "$ERR_DIR"
mkdir -p "$OBJ_DIR" "$ERR_DIR"

# Source emsdk
source ~/emsdk/emsdk_env.sh 2>/dev/null

source ~/emsdk/emsdk_env.sh 2>/dev/null

# Base include flags (without -s since those are linker flags and not needed for -c)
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
)

WARNINGS=(
  -Wno-invalid-offsetof
  -Wno-unknown-warning-option
)

echo "=== Phase 1: Compiling all engine source files ==="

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

FAILED=$((TOTAL - SUCCESS))
echo ""
echo "=== Results ==="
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

# Write file list for linker
find "$OBJ_DIR" -name "*.o" | sort > "$BUILD_DIR/objects.txt"
echo ""
echo "Object files: $(wc -l < "$BUILD_DIR/objects.txt")"
