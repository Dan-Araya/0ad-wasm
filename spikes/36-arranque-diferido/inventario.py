#!/usr/bin/env python3
"""Cross-reference the stage assignment with the inventory and VFS probe."""

import gzip
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

from preparar import logical_path, stage

ROOT = Path(__file__).resolve().parents[2]
SPIKE34 = ROOT / "spikes/34-arte-mainland/evidencia"


def load(path):
    with gzip.open(path, "rt") as file:
        return json.load(file)


def report(source):
    index, assignment = stage(source)
    inventory = load(SPIKE34 / "inventario.json.gz")
    observations = load(SPIKE34 / "conquista/sonda.json.gz")
    entries = {entry["path"]: entry for entry in index["startup"] +
               index["groups"]["mainland-match"]["files"]}
    by_logical = defaultdict(set)
    for phase, paths in assignment["etapas"].items():
        for path in paths:
            if path.startswith(("/data/mods/", "/data/config/", "/data/l10n/")):
                by_logical[logical_path(path)].add(phase)

    observations = [row.split("|", 2) for row in observations]
    scenes = {}
    for scene, kind, logical in observations:
        counts = scenes.setdefault(scene, Counter())
        counts["faltantes"] += 1
        # A missing loose texture can be satisfied by a localized fallback,
        # an archive DDS, or both. Record these as candidates, not hits.
        fallback = logical.replace("/l10n/en/", "/")
        phases = by_logical.get(fallback, set()) | by_logical.get(fallback + ".cached.dds", set())
        for phase in phases:
            counts["alternativa_en_" + phase] += 1

    for phase, paths in assignment["etapas"].items():
        indexed_art = [row for row in inventory["assets"] if row.get("http") in paths]
        yield phase, {
            "archivos": len(paths),
            "bytes": sum(entries[path]["size"] for path in paths),
            "inventario_arte_spike34": len(indexed_art),
            "estado_inventario_spike34": dict(Counter(row["estado"] for row in indexed_art)),
        }
    yield "sonda_spike34", scenes
    yield "fondos", assignment["fondos"]
    yield "consejos", [
        {"categoria": category["name"], "peso_SP": category["loadingScreenOccurrence_SP"],
         "entradas": len(category["files"]),
         "imagenes": len({image for tip in category["files"] for image in tip["imageFiles"]})}
        for category in assignment["consejos"]
    ]
    yield "imagenes_multijugador_ausentes", assignment["imagenes_multijugador_ausentes"]


if __name__ == "__main__":
    print(json.dumps(dict(report(Path(sys.argv[1]))), ensure_ascii=False, indent=2))
