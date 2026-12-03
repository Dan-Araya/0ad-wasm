#!/usr/bin/env python3
"""Spike 29 — junta las tandas de medida en una tabla comparable.

    python3 resume.py [directorio] [--filtro etiqueta] [--base antes]

Lee los `spike29-<etiqueta>-<escena>.json` que deja `bateria_medida.sh` y los
imprime agrupados por escena, en el orden en que se tomaron las tandas. Con
`--base` añade el factor contra esa tanda, que es el número del spike: cuánto
se cobró de la palanca que midió el 28.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

# El orden del recorrido, no el alfabético: el menú es lo primero que se ve.
ORDEN_ESCENA = {"splash": 0, "menu": 1, "gamesetup": 2, "sesion": 3}


def main() -> int:
    args = sys.argv[1:]
    directorio = Path(args[0]) if args and not args[0].startswith("--") else Path(".")

    def opcion(nombre: str) -> str | None:
        if nombre in args:
            i = args.index(nombre)
            if i + 1 < len(args):
                return args[i + 1]
        return None

    filtro = opcion("--filtro")
    base = opcion("--base")

    filas: list[dict] = []
    for ruta in sorted(directorio.glob("spike29-*.json")):
        nombre = ruta.stem[len("spike29-") :]
        if "-" not in nombre:
            continue
        etiqueta, escena = nombre.rsplit("-", 1)
        if escena not in ORDEN_ESCENA:
            continue
        if filtro and etiqueta != filtro:
            continue
        try:
            d = json.loads(ruta.read_text())
        except json.JSONDecodeError:
            continue
        r = d.get("resumen") or {}
        if "fps" not in r:
            continue
        filas.append(
            {
                "etiqueta": etiqueta,
                "escena": escena,
                "fps": r["fps"],
                "p50": r["cpuFrameMs"]["p50"],
                "p95": r["cpuFrameMs"]["p95"],
                "ocup": r["ocupacion"] * 100,
                "n": r["n"],
                "orden": ruta.stat().st_mtime,
            }
        )

    if not filas:
        print("no hay medidas en", directorio)
        return 1

    referencia = {
        f["escena"]: f["p50"] for f in filas if base and f["etiqueta"] == base
    }

    filas.sort(key=lambda f: (ORDEN_ESCENA[f["escena"]], f["orden"]))
    cab = f"{'escena':<11} {'tanda':<12} {'fps':>7} {'p50 ms':>8} {'p95 ms':>8} {'ocup%':>6} {'frames':>7}"
    if referencia:
        cab += f" {'factor':>7}"
    print(cab)
    print("-" * len(cab))
    escena_previa = None
    for f in filas:
        if escena_previa and f["escena"] != escena_previa:
            print()
        escena_previa = f["escena"]
        linea = (
            f"{f['escena']:<11} {f['etiqueta']:<12} {f['fps']:>7.2f} "
            f"{f['p50']:>8.1f} {f['p95']:>8.1f} {f['ocup']:>6.0f} {f['n']:>7}"
        )
        if referencia:
            r = referencia.get(f["escena"])
            linea += f" {r / f['p50']:>6.2f}x" if r else f" {'-':>7}"
        print(linea)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
