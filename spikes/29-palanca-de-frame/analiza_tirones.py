#!/usr/bin/env python3
"""Los tirones: qué hay dentro del 1,9 % de frames que se lleva el 20 % del tiempo.

    python3 analiza_tirones.py spike29-faseC-sesion.json
    python3 analiza_tirones.py spike29-faseC-sesion.json \\
        --perfil spike29-perfil-sesion-o3.cpuprofile \\
        --symbols ../../build-premake-wasm/visual/bin/pyrogenesis-perfil.js.symbols

Nace después de cerrar el Spike 29, cuando el port ya iba a 55 fps de mediana y
aun así se pegaba a ratos. Es la herramienta que faltaba: `resume.py` publica
p50 y p95, y **un promedio no ve un tirón**.

Hace dos cosas, y la segunda sólo si se le da un `.cpuprofile`:

1. **La cola de la distribución.** Cuántos frames pasan de cada umbral, qué
   fracción del tiempo se llevan y —lo que resultó ser la pista— **cómo se
   separan entre sí**. Si las separaciones son múltiplos de `turnLength`
   (200 ms en 0 A.D.), el tirón está en la simulación y no en el dibujado.

2. **Qué se ejecuta durante el tirón.** Recorre las muestras del perfil en
   orden temporal y agrupa en rachas contiguas las que caen bajo una rama
   dada. Una ráfaga de 240 ms de `CAIWorker::GetCommands` en el mismo instante
   que un frame de 240 ms no deja mucho que interpretar.

El perfil hay que tomarlo con el ejecutable que trae la tabla de nombres
(`enlaza_con_simbolos.sh` del Spike 28) o todo se llamará `wasm-function[…]`.
"""

from __future__ import annotations

import argparse
import json
import statistics
from pathlib import Path

# Las ramas que interesa cronometrar por separado. El orden importa: se
# clasifica por el primer ancestro que casa, y el render envuelve a todo.
RAMAS = {
    "CAIWorker::GetCommands": "IA (Petra)",
    "CSimulation2::Update": "simulación",
    "CRenderer::RenderFrameImpl": "render",
}
UMBRALES = (16.7, 25.0, 33.3, 50.0, 80.0)


def cola_de_la_distribucion(medida: dict) -> None:
    frames = medida["frames"]
    # El JSON trae la corrida entera; la ventana quieta son los últimos
    # resumen.n frames. Sin recortar, el frame de 9,8 s de la generación del
    # mapa domina cualquier estadística y no dice nada del juego.
    n_obs = medida["resumen"]["n"]
    obs = frames[-n_obs:]
    t = [f[0] for f in obs]
    dur = [f[1] for f in obs]
    ventana = (t[-1] - t[0]) / 1000.0
    ordenado = sorted(dur)

    def q(p: float) -> float:
        return ordenado[min(len(ordenado) - 1, int(len(ordenado) * p))]

    print(f"ventana quieta: {n_obs} frames en {ventana:.1f} s "
          f"({n_obs / ventana:.1f} fps medios)")
    print(f"  p50 {q(.50):.1f}  p75 {q(.75):.1f}  p90 {q(.90):.1f}  "
          f"p95 {q(.95):.1f}  p99 {q(.99):.1f}  max {ordenado[-1]:.1f} ms")

    total = sum(dur)
    print("\ncola de la distribución (el promedio no la ve):")
    for umbral in UMBRALES:
        malos = [d for d in dur if d > umbral]
        if not malos:
            continue
        print(f"  > {umbral:5.1f} ms: {len(malos):4d} frames "
              f"({100 * len(malos) / len(dur):4.1f} %) se llevan "
              f"{100 * sum(malos) / total:4.1f} % del tiempo; peor {max(malos):.1f} ms")

    picos = [t[i] for i, d in enumerate(dur) if d > 25]
    if len(picos) > 2:
        sep = [picos[i + 1] - picos[i] for i in range(len(picos) - 1)]
        print(f"\npicos > 25 ms: {len(picos)} en {ventana:.0f} s "
              f"(uno cada {ventana * 1000 / len(picos):.0f} ms)")
        print(f"  separaciones (ms, ordenadas): {sorted(round(s) for s in sep)[:20]}")
        print(f"  mediana {statistics.median(sep):.0f} ms")
        print("  → si son múltiplos de 200 ms, caen en frontera de turno")

    print("\npeores frames (t relativo, duración):")
    for i in sorted(sorted(range(len(dur)), key=lambda j: -dur[j])[:12]):
        print(f"  {(t[i] - t[0]) / 1000:6.2f} s   {dur[i]:7.1f} ms")


def rachas_del_perfil(perfil: Path, symbols: Path | None) -> None:
    p = json.loads(perfil.read_text())
    nodos = {n["id"]: n for n in p["nodes"]}
    mapa: dict[str, str] = {}
    if symbols and symbols.exists():
        for linea in symbols.read_text().splitlines():
            if ":" in linea:
                k, v = linea.split(":", 1)
                mapa[k] = v

    def nombre(nid: int) -> str:
        f = nodos[nid]["callFrame"]["functionName"]
        if f.startswith("wasm-function["):
            return mapa.get(f[len("wasm-function["):].split("]")[0], f)
        return f or "(anon)"

    padre: dict[int, int] = {}
    for n in p["nodes"]:
        for hijo in n.get("children", []):
            padre[hijo] = n["id"]

    def clasifica(nid: int) -> str | None:
        actual: int | None = nid
        while actual is not None:
            n = nombre(actual)
            for prefijo, etiqueta in RAMAS.items():
                if n.startswith(prefijo):
                    return etiqueta
            actual = padre.get(actual)
        return None

    t = 0.0
    serie = []
    for muestra, delta in zip(p["samples"], p["timeDeltas"]):
        t += delta / 1000.0  # us → ms
        serie.append((t, clasifica(muestra)))

    total = len(serie)
    reparto: dict[str, int] = {}
    for _, c in serie:
        if c:
            reparto[c] = reparto.get(c, 0) + 1
    print("\nreparto por rama (muestras del perfil):")
    for k, v in sorted(reparto.items(), key=lambda x: -x[1]):
        print(f"  {k:14s} {100 * v / total:5.1f} %")

    for etiqueta in ("IA (Petra)", "simulación"):
        rachas, actual = [], None
        for tt, c in serie:
            if c == etiqueta:
                actual = [tt, tt] if actual is None else [actual[0], tt]
            elif actual is not None and tt - actual[1] > 5:
                rachas.append(actual)
                actual = None
        if actual:
            rachas.append(actual)
        largas = [r for r in rachas if r[1] - r[0] > 20]
        if not largas:
            continue
        print(f"\n«{etiqueta}»: {len(rachas)} rachas contiguas, "
              f"{len(largas)} de más de 20 ms")
        for r in largas[:12]:
            print(f"  t={r[0] / 1000:6.2f} s   {r[1] - r[0]:6.1f} ms")
        if len(largas) > 1:
            sep = [largas[i + 1][0] - largas[i][0] for i in range(len(largas) - 1)]
            print(f"  separación entre rachas largas (ms): "
                  f"{sorted(round(s) for s in sep)}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("medida", type=Path, help="spike29-<tanda>-<escena>.json")
    ap.add_argument("--perfil", type=Path, help=".cpuprofile de la misma escena")
    ap.add_argument("--symbols", type=Path, help="pyrogenesis-perfil.js.symbols")
    a = ap.parse_args()

    cola_de_la_distribucion(json.loads(a.medida.read_text()))
    if a.perfil:
        rachas_del_perfil(a.perfil, a.symbols)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
