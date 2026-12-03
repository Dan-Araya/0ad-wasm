#!/usr/bin/env python3
"""Copy the indexed package to a new local directory and verify each copied body."""

import concurrent.futures
import hashlib
import json
import shutil
import sys
from pathlib import Path

ENTRY_FILES = (
    "index.html", "asset-index.json", "pyrogenesis-corregido.js", "pyrogenesis-corregido.wasm",
)


def copy_package(source, target):
    target.mkdir()
    for name in ENTRY_FILES:
        shutil.copyfile(source / name, target / name)
    index = json.loads((target / "asset-index.json").read_text())
    entries = {item["path"]: item for item in index["startup"] +
               [item for group in index["groups"].values() for item in group["files"]]}

    def copy_asset(entry):
        relative = Path(index["base"]) / entry["path"].lstrip("/")
        data = (source / relative).read_bytes()
        if len(data) != entry["size"] or hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise ValueError(f"Contenido inesperado: {relative}")
        dest = target / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)

    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as workers:
        tasks = [workers.submit(copy_asset, entry) for entry in entries.values()]
        for count, task in enumerate(concurrent.futures.as_completed(tasks), 1):
            task.result()
            if count % 1000 == 0:
                print(f"{count}/{len(entries)}", flush=True)
    print(f"{len(entries)} archivos verificados y copiados")


if __name__ == "__main__":
    copy_package(*map(Path, sys.argv[1:]))
