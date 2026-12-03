#!/usr/bin/env python3
"""Clona la alfa y actualiza el inventario HTTP de los scripts reemplazados."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("scripts", nargs="+", type=Path)
    parser.add_argument("--append", action="store_true")
    args = parser.parse_args()

    inventory = json.loads((args.base / "asset-index.json").read_text())
    inventory.pop("revision")
    entries = inventory["startup"] + [
        entry for group in inventory["groups"].values() for entry in group["files"]
    ]
    for script in args.scripts:
        name = "shared.js" if args.append else script.name
        path = f"/data/mods/public/simulation/ai/common-api/{name}"
        if not any(entry["path"] == path for entry in entries):
            parser.error(f"Script ausente del índice: {path}")

    shutil.copytree(args.base, args.output)
    for script in args.scripts:
        name = "shared.js" if args.append else script.name
        path = f"/data/mods/public/simulation/ai/common-api/{name}"
        target = args.output / "assets" / path[1:]
        data = script.read_bytes()
        if args.append:
            data = target.read_bytes() + b"\n" + data
        target.write_bytes(data)
        for entry in entries:
            if entry["path"] == path:
                entry["sha256"] = sha(data)
                entry["size"] = len(data)
        print(sha(data), path)

    inventory["revision"] = sha(json.dumps(inventory, ensure_ascii=False, sort_keys=True).encode())
    (args.output / "asset-index.json").write_text(
        json.dumps(inventory, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
    )
    print(inventory["revision"], "revisión")


if __name__ == "__main__":
    main()
