#!/usr/bin/env python3

import gzip
import json
import sys
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit


def timing(requests, lower, upper):
    started = [row for row in requests if lower <= row["start"] <= upper]
    completed = [row for row in requests if lower <= row.get("end", -1) <= upper]
    statuses = Counter(row["http"]["status"] for row in completed if row.get("http"))
    return {
        "solicitudes_cdp_iniciadas": len(started),
        "respuestas_http_por_estado": dict(sorted(statuses.items())),
        "solicitudes_con_error": [
            [row["url"], row["error"]] for row in completed if "error" in row
        ],
        "bytes_cdp_respuestas_terminadas": sum(row.get("transferred", 0) for row in completed),
        "respuestas_sin_estado_http_real": sum(not row.get("http") for row in completed),
    }


def load_jsonl(file):
    with (gzip.open(file, "rt") if file.suffix == ".gz" else file.open()) as source:
        return [json.loads(line) for line in source]


def visit(root, manifest):
    events_path = root / "eventos.jsonl"
    events = load_jsonl(events_path if events_path.exists() else events_path.with_suffix(".jsonl.gz"))
    requests = load_jsonl(root / "peticiones.jsonl.gz")

    def event(label):
        return next(row for row in events if row["label"] == label)

    def console(pattern):
        return next(row for row in events if isinstance(row["data"], str) and pattern in row["data"])

    nav = event("navegación")["ms"]
    startup = console("WASM assets: startup ready")["ms"]
    frame = event("arranque")["data"]["frame"]
    main = event("menú principal")["data"]
    menu = event("menú utilizable")["data"]["ms"]
    start = next(row["ms"] for row in events if row["label"] == "clic" and row["data"]["label"] == "Start Game!")
    live = console("live match started")["ms"]
    gather = event("primera orden aceptada")["data"]["ms"]
    asset_network = [row for row in requests if "/assets/" in row["url"] and row.get("http")]
    asset_first = min((row["start"] for row in asset_network), default=None)
    asset_last = max((row["end"] for row in asset_network if "end" in row), default=None)
    hashes = [row["data"] for row in events if row["label"] == "respuesta HTTP recibida"]
    actual = {row["name"]: row["sha256"] for row in hashes}
    if actual != manifest:
        raise ValueError(f"SHA-256 HTTP distintos en {root}: {actual}")
    entry_rows = {}
    for row in requests:
        name = urlsplit(row["url"]).path.lstrip("/")
        if name in actual:
            entry_rows[name] = dict(row, sha256_decodificado=actual[name])
    return {
        "ms_desde_navegacion": {
            "primer_frame": frame - nav,
            "menu_principal": main["ms"] - nav if main else None,
            "configuracion_habilitada": menu - nav,
            "start_game": start - nav,
            "sesion_activa": live - nav,
            "orden_aceptada": gather - nav,
            "primer_asset_http": round(asset_first - nav) if asset_first is not None else None,
            "ultimo_asset_http": round(asset_last - nav) if asset_last is not None else None,
            "assets_listos": startup - nav,
        },
        "ms_start_game_a_sesion": live - start,
        "ms_start_game_a_orden": gather - start,
        "ms_sesion_a_orden": gather - live,
        "hasta_menu": timing(requests, nav - 1, menu),
        "hasta_orden": timing(requests, nav - 1, gather),
        "entre_start_game_y_orden": timing(requests, start, gather),
        "visita_completa": timing(requests, nav - 1, float("inf")),
        "activos_http": {
            "respuestas": len(asset_network),
            "bytes_cdp": sum(row.get("transferred", 0) for row in asset_network),
        },
        "entradas_http": entry_rows,
        "arranque": event("arranque")["data"],
        "confirmacion_orden": event("primera orden aceptada")["data"]["data"],
        "avisos_webgl_invalid_enum": sum("INVALID_ENUM" in str(row["data"]) for row in events),
    }


if __name__ == "__main__":
    root = Path(sys.argv[1])
    manifest_file = Path("spikes/34-arte-mainland/evidencia/paquete.sha256")
    manifest = {name: digest for digest, name in map(str.split, manifest_file.read_text().splitlines())}
    print(json.dumps({name: visit(root / name, manifest) for name in ("fria", "cache")},
                     indent=2, ensure_ascii=False))
