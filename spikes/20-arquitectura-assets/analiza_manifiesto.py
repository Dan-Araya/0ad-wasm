#!/usr/bin/env python3
"""Spike 20, fase A: analiza el manifiesto que produce cdp-manifiesto.mjs.

Responde las cuatro preguntas que decidirán la arquitectura de assets:

1. ¿Cuánto del bundle actual se lee de verdad para llegar al menú?
2. ¿Cómo se reparte lo leído entre las fases del arranque?
3. ¿Se leen los archivos enteros o por trozos? (¿sirven los Range requests?)
4. ¿Cuántos directorios enumera el VFS? (el índice que un servidor debe dar)

Uso:  python3 analiza_manifiesto.py <manifiesto.json> [--top N]
"""

import collections
import json
import os
import sys

MB = 1024 * 1024


def mb(n):
    return f"{n / MB:8.2f} MB"


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    ruta = sys.argv[1]
    top = int(sys.argv[sys.argv.index("--top") + 1]) if "--top" in sys.argv else 15

    with open(ruta) as fh:
        d = json.load(fh)

    files = d["files"]
    leidos = [f for f in files if f["fase"] != "nunca-leido" and f["opens"] > 0]
    nunca = [f for f in files if f["fase"] == "nunca-leido"]
    size = lambda f: max(0, f["size"])  # noqa: E731 — -1 = archivo desaparecido

    total = sum(size(f) for f in files)
    total_leido = sum(size(f) for f in leidos)

    print(f"=== {os.path.basename(ruta)} (modo: {d['modo']}) ===\n")
    print(f"archivos en MEMFS tocados : {len(files)}")
    print(f"  leidos por el motor     : {len(leidos):6}  {mb(total_leido)}")
    print(f"  nunca leidos            : {len(nunca):6}  {mb(sum(size(f) for f in nunca))}")
    print(f"peso total del bundle     : {mb(total)}")
    if total:
        print(f"  -> desperdicio actual   : {100 * (total - total_leido) / total:.1f}%")

    print("\n--- 1. reparto por fase (primera lectura) ---")
    porfase = collections.defaultdict(lambda: [0, 0])
    for f in leidos:
        porfase[f["fase"]][0] += 1
        porfase[f["fase"]][1] += size(f)
    for fase in sorted(porfase):
        n, b = porfase[fase]
        print(f"  {fase:20} {n:5} archivos  {mb(b)}")

    print(f"\n--- 2. los {top} archivos leidos mas pesados ---")
    for f in sorted(leidos, key=size, reverse=True)[:top]:
        pct = 100 * f["bytesRead"] / size(f) if size(f) else 0
        print(f"  {mb(size(f))}  leido {pct:5.1f}%  x{f['opens']:<3} {f['fase']:18} {f['path']}")

    print(f"\n--- 3. los {top} directorios de lo NUNCA leido ---")
    peso = collections.defaultdict(lambda: [0, 0])
    for f in nunca:
        d3 = "/".join(f["path"].split("/")[:5])
        peso[d3][0] += 1
        peso[d3][1] += size(f)
    for k, (n, b) in sorted(peso.items(), key=lambda kv: -kv[1][1])[:top]:
        print(f"  {mb(b)}  {n:5} archivos  {k}")

    print("\n--- 4. lectura parcial (¿sirven los Range requests?) ---")
    # bytesRead < size significa que el motor solo miró una parte del archivo:
    # ahi un Range request ahorra transferencia real.
    parciales = [f for f in leidos if size(f) > 65536 and f["bytesRead"] < size(f) * 0.9]
    completos = [f for f in leidos if size(f) > 0 and f["bytesRead"] >= size(f) * 0.9]
    print(f"  leidos casi enteros (>=90%): {len(completos):5}  {mb(sum(size(f) for f in completos))}")
    print(f"  leidos parcialmente (>64KB): {len(parciales):5}  "
          f"{mb(sum(size(f) for f in parciales))} en disco, "
          f"{mb(sum(f['bytesRead'] for f in parciales))} leidos")
    for f in sorted(parciales, key=size, reverse=True)[:5]:
        print(f"    {mb(size(f))} -> {mb(f['bytesRead'])}  {f['path']}")

    print("\n--- 5. enumeracion de directorios (el indice que hace falta servir) ---")
    dirs = d["dirs"]
    print(f"  directorios enumerados: {len(dirs)}   FS.stat totales: {d['stats']}")
    for e in sorted(dirs, key=lambda e: -e["readdirs"])[:top]:
        print(f"    x{e['readdirs']:<4} {e['path']}")

    print("\n--- 6. extensiones de lo leido ---")
    ext = collections.defaultdict(lambda: [0, 0])
    for f in leidos:
        e = os.path.splitext(f["path"])[1].lower() or "(sin ext)"
        ext[e][0] += 1
        ext[e][1] += size(f)
    for k, (n, b) in sorted(ext.items(), key=lambda kv: -kv[1][1])[:top]:
        print(f"  {mb(b)}  {n:5} archivos  {k}")


if __name__ == "__main__":
    main()
