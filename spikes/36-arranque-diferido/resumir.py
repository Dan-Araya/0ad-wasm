#!/usr/bin/env python3
"""Summarize comparable milestones, HTTP responses and asset preparation."""

import gzip
import json
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import unquote, urlsplit


def rows(path):
    if not path.exists():
        path = path.with_suffix(path.suffix + ".gz")
    with (gzip.open(path, "rt") if path.suffix == ".gz" else path.open()) as file:
        return [json.loads(line) for line in file]


def summarize(directory, manifest):
    events = rows(directory / "eventos.jsonl")
    wire = directory / "peticiones.jsonl.gz"
    requests = rows(wire) if wire.exists() else []
    start = {}
    attempts = []
    entries = {}
    render = None

    for event in events:
        label, data, ms = event["label"], event.get("data"), event["ms"]
        marks = {
            "navegación": "navegacion",
            "menú principal": "menu",
            "menú utilizable": "configuracion",
            "primera orden aceptada": "orden",
        }
        if label in marks and data is not None:
            start[marks[label]] = data["ms"] if isinstance(data, dict) else ms
        if label == "respuesta HTTP recibida":
            entries[data["name"]] = data
        if label == "arranque":
            render = data["gl"]
            start["primer_frame"] = data["frame"]
            stats = data["stats"]["startup"]
            if not attempts:
                attempts.append(stats)
        if label == "clic" and data["label"] == "Start Game!":
            start["start_game"] = ms
        if label.startswith("consola ") and isinstance(data, str):
            if data.startswith("SPIKE36: preparación "):
                attempts.append(json.loads(data.removeprefix("SPIKE36: preparación ")))
            if "WASM assets: startup ready" in data:
                start["inicio_preparado"] = ms
            if "WASM assets: late group mainland-match ready" in data:
                start["partida_preparada"] = ms
            if "live match started" in data:
                start["sesion"] = ms

    origin = start["navegacion"]
    result = {
        "ms_desde_navegacion": {key: value - origin for key, value in start.items()},
        "preparacion": attempts,
        "entradas_http": entries,
        "webgl": render,
    }
    if "orden" in start and "start_game" in start:
        result["ms_start_game_a_orden"] = start["orden"] - start["start_game"]

    def http(selected):
        statuses = Counter(row.get("http", {}).get("status", row.get("status")) for row in selected)
        return {
            "peticiones": len(selected),
            "bytes_cdp": sum(row.get("transferred", 0) for row in selected),
            "estados": {str(status): count for status, count in statuses.items()},
            "fallos_cdp": sum("error" in row for row in selected),
        }

    result["http_por_ventana"] = {}
    for key in ("menu", "configuracion", "start_game", "orden"):
        if key in start:
            result["http_por_ventana"]["hasta_" + key] = http(
                [row for row in requests if row.get("end", float("inf")) <= start[key]]
            )
    if "orden" in start and "start_game" in start:
        result["http_por_ventana"]["start_game_a_orden"] = http(
            [row for row in requests if start["start_game"] < row.get("end", float("inf")) <= start["orden"]]
        )

    stage = {path: name for name, paths in manifest["etapas"].items() for path in paths}
    by_stage = {}
    for row in requests:
        path = unquote(urlsplit(row["url"]).path)
        bucket = stage[path.removeprefix("/assets")] if path.startswith("/assets/") else "entrada"
        by_stage.setdefault(bucket, []).append(row)
    result["http_por_grupo"] = {
        key: {
            **http(values),
            "primer_inicio_ms_desde_navegacion": round(min(row["start"] for row in values) - origin),
            "ultimo_fin_ms_desde_navegacion": round(
                max(row.get("end", row["start"]) for row in values) - origin),
        }
        for key, values in by_stage.items()
    }
    result["http_total"] = http(requests)
    result["servidor_por_estado"] = dict(Counter(
        str(row["status"]) for row in rows(directory / "http.jsonl")
    ))
    for label in ("validación de montaje", "progreso visible al pulsar Start Game",
                  "fallo recuperable", "escenario y orden confirmados"):
        result[label] = next((row.get("data") for row in events if row["label"] == label), None)
    return result


if __name__ == "__main__":
    manifest = json.loads(Path(sys.argv[1]).read_text())
    visits = {name: summarize(Path(path), manifest) for name, path in
              (value.split("=", 1) for value in sys.argv[2:])}
    print(json.dumps(visits, ensure_ascii=False, indent=2))
