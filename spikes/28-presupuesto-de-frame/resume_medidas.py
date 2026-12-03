#!/usr/bin/env python3
"""Spike 28 — junta las medidas de cdp-frame.mjs en una tabla.

    python3 resume_medidas.py [directorio]

Lee todos los `spike28-*.json` que dejó el driver (menos los de la fase 0, que
tienen otra forma) y los imprime ordenados por escena y coste. Existe porque
comparar siete corridas abriendo siete JSON a mano es justo la clase de tarea
en la que se cuela un error de lectura.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path


def main() -> int:
    directorio = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    filas = []
    for ruta in sorted(directorio.glob("spike28-*.json")):
        if "fase0" in ruta.name:
            continue
        try:
            d = json.loads(ruta.read_text())
        except json.JSONDecodeError:
            continue
        if "resumen" not in d or "fps" not in d.get("resumen", {}):
            continue
        r = d["resumen"]
        filas.append(
            {
                "escena": d["escena"],
                "arnes": d["arnes"].replace("index", "").replace(".html", "") or "(base)",
                "consola": "no" if d.get("sinConsola") else "sí",
                # La columna que importa desde la fase B: si glGetError iba al
                # driver o devolvía NO_ERROR sin salir de la página.
                "geterror": "NEUTRAL" if d.get("sinGetError") else "vivo",
                "lienzo": "x".join(str(v) for v in (d.get("lienzo") or {}).get("css", [])) or "-",
                "gl": (d.get("gl") or {}).get("modo", "-"),
                "fps": r["fps"],
                "p50": r["cpuFrameMs"]["p50"],
                "p95": r["cpuFrameMs"]["p95"],
                "ocup": r["ocupacion"] * 100,
                "n": r["n"],
                "fuera": r.get("longtaskMsFuera", 0),
                "glcalls": (d.get("gl") or {}).get("llamadasPorFrame"),
                "glms": (d.get("gl") or {}).get("msPorFrame"),
            }
        )

    if not filas:
        print("no hay medidas en", directorio)
        return 1

    filas.sort(key=lambda f: (f["escena"], f["p50"]))
    cab = (
        f"{'escena':<12} {'arnés':<10} {'consola':<8} {'glGetError':<11} {'lienzo':<9} "
        f"{'fps':>7} {'p50 ms':>8} {'p95 ms':>8} {'ocup%':>6} {'frames':>7}"
    )
    print(cab)
    print("-" * len(cab))
    escena = None
    for f in filas:
        if escena is not None and f["escena"] != escena:
            print()
        escena = f["escena"]
        linea = (
            f"{f['escena']:<12} {f['arnes']:<10} {f['consola']:<8} {f['geterror']:<11} "
            f"{f['lienzo']:<9} "
            f"{f['fps']:>7.2f} {f['p50']:>8.1f} {f['p95']:>8.1f} {f['ocup']:>6.0f} {f['n']:>7}"
        )
        if f["glcalls"]:
            linea += f"   GL {f['glcalls']:.0f} llamadas/frame"
            if f["glms"]:
                linea += f", {f['glms']:.1f} ms/frame"
        print(linea)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
