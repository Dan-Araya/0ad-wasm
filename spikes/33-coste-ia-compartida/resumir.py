#!/usr/bin/env python3
"""Resume las muestras originales del Spike 32 y el diagnóstico de IA."""
import argparse
import gzip
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "32-tirones-alfa"))
from analizar import analyze


def run(sample):
    directory = sample.parent
    summary, _ = analyze(sample, {}, None, None)
    data = json.loads(sample.read_bytes())
    frames = data["frames"]
    gaps = [b[1] - a[1] for a, b in zip(frames, frames[1:])]
    pauses = [gap for gap in gaps if gap >= 150]
    first, last = summary["turnos_en_ventana"]
    metrics = summary["cadencia_callbacks"] | {
        "pausas_ge150": len(pauses),
        "exceso_ge150_ms": round(sum(gap - 150 for gap in pauses), 2),
        "tiempo_en_pausas_ge150_ms": round(sum(pauses), 2),
        "turno_inicial": first,
        "turno_final": last,
        "turnos_avanzados": last - first,
        "visibilidad": data["visibility"],
        "recursos_http": len(data["resources"]),
    }
    replay = directory / "partida.commands.txt.gz"
    if replay.exists():
        turn = None
        orders = []
        for line in gzip.decompress(replay.read_bytes()).decode().splitlines():
            if line.startswith("turn "):
                turn = int(line.split()[1])
            if line.startswith("cmd 1 "):
                orders.append([turn, json.loads(line.removeprefix("cmd 1 "))])
        metrics["ordenes_humanas"] = orders

    rows = []
    for at, *args in data["consoleEvents"]:
        message = " ".join(args)
        if frames[0][1] <= at <= frames[-1][1] and message.startswith("SPIKE33 {"):
            row = json.loads(message.removeprefix("SPIKE33 "))
            rows.append({"at": at, **row})
    if rows:
        keys = [key for key in rows[0] if key not in {"at", "simMs", "entities"}]
        metrics["diagnostico"] = {
            "n": len(rows),
            "suma": {key: sum(row[key] for row in rows) for key in keys},
            "max": {key: max(row[key] for row in rows) for key in keys},
            "picos": sorted(rows, key=lambda row: row["totalMs"], reverse=True)[:8],
        }
    return metrics


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runs", nargs="+", type=Path)
    args = parser.parse_args()
    samples = {
        directory.name: {sample.stem: run(sample)
                         for sample in sorted(directory.glob("avanzada*-base.json"))}
        for directory in args.runs
    }
    if any(not run_samples for run_samples in samples.values()):
        parser.error("Cada corrida debe contener una ventana avanzada")
    print(json.dumps(samples, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
