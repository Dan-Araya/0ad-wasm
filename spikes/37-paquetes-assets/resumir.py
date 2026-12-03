#!/usr/bin/env python3
"""Summarize boot stages and distinguish time on the wire from overlapping work."""

import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
from urllib.parse import urlsplit


def read_rows(path):
    if path.suffix == ".gz":
        with gzip.open(path, "rt") as stream:
            return [json.loads(line) for line in stream]
    return [json.loads(line) for line in path.read_text().splitlines()]


def union_ms(intervals):
    duration = 0
    end = 0
    for start, finish in sorted(intervals):
        duration += max(0, finish - max(start, end))
        end = max(end, finish)
    return round(duration, 1)


def network(rows):
    return {
        "requests": len(rows),
        "bytesCDP": sum(row.get("transferred", 0) for row in rows),
        "statuses": dict(Counter(str(row.get("http", {}).get("status", row.get("status"))) for row in rows)),
    }


def summarize(folder):
    events = read_rows(folder / "eventos.jsonl")
    rows = read_rows(folder / "peticiones.jsonl.gz")
    labels = {event["label"]: event for event in events}
    if "muestra" in labels:
        return {**labels["muestra"]["data"], "http": network(rows)}

    navigation = labels["navegación"]["ms"]
    menu = labels["menú principal"].get("data")
    setup = labels["menú utilizable"]["data"]["ms"]
    start = next(event["ms"] for event in events if event["label"] == "clic" and event["data"]["label"] == "Start Game!")
    order = labels["primera orden aceptada"]["data"]["ms"]
    startup = labels["arranque"]["data"]
    assets = [row for row in rows if urlsplit(row["url"]).path.startswith("/assets/")]
    complete = [row for row in assets if "headersAt" in row and "end" in row]
    browser_clock = bool(complete) and all(
        all(key in row for key in ("chromeStart", "chromeHeaders", "chromeEnd")) for row in complete
    )
    if browser_clock:
        waiting = [(row["chromeStart"] * 1000, row["chromeHeaders"] * 1000) for row in complete]
        transfer = [(row["chromeHeaders"] * 1000, row["chromeEnd"] * 1000) for row in complete]
    else:
        waiting = [(row["start"], row["headersAt"]) for row in complete]
        transfer = [(row["headersAt"], row["end"]) for row in complete]
    waiting_ms = union_ms(waiting)
    transfer_ms = union_ms(transfer)
    busy_ms = union_ms(waiting + transfer)
    asset_span = 0
    if complete:
        asset_span = max(finish for _, finish in transfer) - min(start for start, _ in waiting)
    memory = json.loads((folder / "memoria.json").read_text())
    memory = [row for row in memory if navigation <= row["ms"] <= order and row["processes"]]
    timing = {
        "navigationToMenuMs": menu["ms"] - navigation if menu else None,
        "navigationToSetupMs": setup - navigation,
        "setupToStartClickMs": start - setup,
        "startToOrderMs": order - start,
        "navigationToOrderMs": order - navigation,
        "navigationToFrameMs": startup["frame"] - navigation,
    }
    session = next((event["ms"] for event in events if event["label"].startswith("consola ")
                    and "live match started" in str(event.get("data"))), None)
    if session is not None:
        timing.update(startToSessionMs=session - start, sessionToOrderMs=order - session)
    result = {
        "timing": timing,
        "webgl": startup["gl"],
        "startup": startup["stats"]["startup"],
        "local": labels.get("preparación local", {}).get("data"),
        "httpToOrder": network([row for row in rows if row.get("end", float("inf")) <= order]),
        "httpAssets": {
            **network(assets),
            "wallMs": round(asset_span, 1),
            "waitingUnionMs": waiting_ms,
            "transferUnionMs": transfer_ms,
            "waitingAndTransferOverlapMs": round(waiting_ms + transfer_ms - busy_ms, 1),
            "clock": "Chrome" if browser_clock else "recepción CDP",
            "waitingLaneMs": round(sum(end - start for start, end in waiting), 1),
            "transferLaneMs": round(sum(end - start for start, end in transfer), 1),
        },
        "memory": {
            "samples": len(memory),
            "peakChromePssKiB": max((row["pssKiB"] for row in memory), default=None),
            "peakRendererPssKiB": max((row["rendererPssKiB"] for row in memory), default=None),
        },
        "scenario": labels.get("escenario y orden confirmados", {}).get("data"),
        "mounted": labels.get("SHA-256 de MEMFS", {}).get("data"),
        "recovered": labels.get("fallo recuperable", {}).get("data"),
    }
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("visits", metavar="LABEL=DIR", nargs="+")
    args = parser.parse_args()
    visits = {}
    for value in args.visits:
        label, path = value.split("=", 1)
        visits[label] = summarize(Path(path))
    print(json.dumps(visits, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
