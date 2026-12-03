#!/bin/bash
# Script para comparar hashes de simulacion nativo vs WASM
# Requiere que el binario nativo acepte -replay y que el WASM tenga --preload-file con el replay.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NATIVE_BIN="$ROOT/0ad/binaries/system/pyrogenesis"
WASM_JS="$ROOT/spike-integracion/build/pyrogenesis.js"
REPLAY="$ROOT/spike-integracion/assets/commands.txt"

echo "=== Hash Comparison Script ==="
echo ""

# 1. Ejecutar replay en nativo y capturar output
echo "[1] Running native replay..."
NATIVE_LOG=$(mktemp)
cd "$(dirname "$NATIVE_BIN")"
timeout 60 ./pyrogenesis -replay="$REPLAY" -hashtest-full=true 2>&1 | tee "$NATIVE_LOG" | grep -E "^(Turn|hash|hash-quick|GAME|ERROR|MISMATCH)" | head -30
echo "Native log saved to: $NATIVE_LOG"

# 2. Ejecutar replay en WASM
echo ""
echo "[2] Running WASM replay..."
WASM_LOG=$(mktemp)
cd "$(dirname "$WASM_JS")"
timeout 60 node pyrogenesis.js -replay="$REPLAY" -hashtest-full=true 2>&1 | tee "$WASM_LOG" | grep -E "^(Turn|hash|hash-quick|MISMATCH|ERROR)" | head -30
echo "WASM log saved to: $WASM_LOG"

# 3. Comparar hashes
echo ""
echo "[3] Comparing hashes..."
echo "Extracting hashes from native log..."
grep -E "^hash " "$NATIVE_LOG" | while read line; do
    echo "NATIVE: $line"
done

echo ""
echo "Extracting hashes from WASM log..."
grep -E "^hash " "$WASM_LOG" | while read line; do
    echo "WASM:   $line"
done

echo ""
echo "=== Comparison Complete ==="
echo "Native log: $NATIVE_LOG"
echo "WASM log:   $WASM_LOG"
