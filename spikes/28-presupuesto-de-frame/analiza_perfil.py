#!/usr/bin/env python3
"""Spike 28 — reparte un .cpuprofile de Chrome por función.

    python3 analiza_perfil.py <fichero.cpuprofile> [--symbols mapa.symbols] [--top N]

El perfilador de Chrome devuelve un árbol de nodos y una serie de muestras. Lo
que interesa aquí son dos lecturas distintas del mismo perfil:

  * SELF: milisegundos en los que la función estaba ejecutándose ella misma.
    Contesta «¿dónde se quema el tiempo?».
  * TOTAL: milisegundos en los que la función estaba en la pila. Contesta
    «¿de quién es la culpa?», que es la pregunta del reparto de un frame.

El tiempo se toma de `timeDeltas` y no de `hitCount`: el muestreo no es
perfectamente regular y a 250 µs las diferencias se acumulan.

Sobre los nombres: si el .wasm se enlazó sin tabla de nombres, las funciones
salen como `wasm-function[1234]`. `--symbols` acepta el fichero que genera
`--emit-symbol-map` y los traduce; los nombres de C++ se desmanglan con
`c++filt` si está disponible.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

WASM_FUNC = re.compile(r"^wasm-function\[(\d+)\]$")


def carga_symbols(ruta: Path) -> dict[str, str]:
    """El mapa de --emit-symbol-map: «indice:nombre» por línea."""
    mapa = {}
    for linea in ruta.read_text(errors="replace").splitlines():
        if ":" in linea:
            idx, _, nombre = linea.partition(":")
            mapa[idx.strip()] = nombre.strip()
    return mapa


def desmangla(nombres: list[str]) -> dict[str, str]:
    """Un solo c++filt para todos: arrancarlo por nombre cuesta más que el resto."""
    if not shutil.which("c++filt"):
        return {}
    candidatos = [n for n in nombres if n.startswith("_Z") or n.startswith("__Z")]
    if not candidatos:
        return {}
    salida = subprocess.run(
        ["c++filt"], input="\n".join(candidatos), capture_output=True, text=True, check=False
    ).stdout.splitlines()
    return dict(zip(candidatos, salida, strict=False))


def categoria(nombre: str, url: str) -> str:
    """Un techo grueso por origen, para leer el perfil de un vistazo."""
    if nombre.startswith("(") and nombre.endswith(")"):
        return nombre.strip("()")
    if nombre.startswith("_gl") or nombre.startswith("gl") and "(" not in nombre:
        return "glue GL (JS)"
    if WASM_FUNC.match(nombre) or url.endswith(".wasm"):
        return "wasm (motor)"
    if "pyrogenesis.js" in url:
        return "glue Emscripten (JS)"
    if url.startswith("http") and url.endswith(".html"):
        return "arnés (JS)"
    return "otro JS"


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    ruta = Path(sys.argv[1])
    top = int(sys.argv[sys.argv.index("--top") + 1]) if "--top" in sys.argv else 30
    symbols = {}
    if "--symbols" in sys.argv:
        symbols = carga_symbols(Path(sys.argv[sys.argv.index("--symbols") + 1]))

    perfil = json.loads(ruta.read_text())
    nodos = {n["id"]: n for n in perfil["nodes"]}
    padre: dict[int, int] = {}
    for n in perfil["nodes"]:
        for hijo in n.get("children", []):
            padre[hijo] = n["id"]

    def nombre_de(node_id: int) -> tuple[str, str]:
        cf = nodos[node_id]["callFrame"]
        nombre = cf.get("functionName") or "(anónima)"
        url = cf.get("url", "")
        m = WASM_FUNC.match(nombre)
        if m and symbols:
            nombre = symbols.get(m.group(1), nombre)
        return nombre, url

    self_ms: dict[int, float] = defaultdict(float)
    muestras = perfil["samples"]
    deltas = perfil["timeDeltas"]
    for i, nodo in enumerate(muestras):
        # timeDeltas[i] es el hueco ANTES de la muestra i (µs).
        self_ms[nodo] += deltas[i] / 1000.0 if i < len(deltas) else 0.0

    # SELF y TOTAL agregados por nombre de función (no por nodo: la misma
    # función aparece en muchas ramas del árbol).
    self_por_nombre: dict[str, float] = defaultdict(float)
    total_por_nombre: dict[str, float] = defaultdict(float)
    self_por_categoria: dict[str, float] = defaultdict(float)
    for node_id, ms in self_ms.items():
        nombre, url = nombre_de(node_id)
        self_por_nombre[nombre] += ms
        self_por_categoria[categoria(nombre, url)] += ms
        # Subir por la pila, sin contar dos veces una función recursiva.
        vistos = set()
        actual = node_id
        while actual is not None:
            n2, _ = nombre_de(actual)
            if n2 not in vistos:
                total_por_nombre[n2] += ms
                vistos.add(n2)
            actual = padre.get(actual)

    todos = list(set(self_por_nombre) | set(total_por_nombre))
    limpio = desmangla(todos)
    bonito = lambda n: limpio.get(n, n)  # noqa: E731

    duracion = (perfil["endTime"] - perfil["startTime"]) / 1000.0
    total = sum(self_ms.values())
    print(f"{ruta.name}: {duracion / 1000:.1f} s de perfil, "
          f"{len(muestras)} muestras, {total / 1000:.1f} s atribuidos")
    if symbols:
        print(f"símbolos: {len(symbols)} nombres del mapa")
    print()

    print("=== por categoría (self) ===")
    for cat, ms in sorted(self_por_categoria.items(), key=lambda e: -e[1]):
        print(f"  {ms / total * 100:5.1f} %  {ms / 1000:8.2f} s  {cat}")
    print()

    print(f"=== top {top} SELF (dónde se quema el tiempo) ===")
    for nombre, ms in sorted(self_por_nombre.items(), key=lambda e: -e[1])[:top]:
        print(f"  {ms / total * 100:5.1f} %  {ms / 1000:8.2f} s  {bonito(nombre)[:110]}")
    print()

    print(f"=== top {top} TOTAL (quién lo llama) ===")
    for nombre, ms in sorted(total_por_nombre.items(), key=lambda e: -e[1])[:top]:
        print(f"  {ms / total * 100:5.1f} %  {ms / 1000:8.2f} s  {bonito(nombre)[:110]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
