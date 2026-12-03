#!/usr/bin/env python3
"""Comprueba el contenido indexado y los archivos de entrada de las copias."""

import hashlib
import json
import sys
from pathlib import Path

REVISION_FILES = {
    "fdf7d2011114b6a40405f4dff4287f4fe6cdfc2ac5e50d4816cfaa90d1f7da66": (
        4794, "spikes/33-coste-ia-compartida/validacion-alfa/paquete.sha256"
    ),
    "6129c5db1aac1d37c97e10bffed6869674bb3a1567b2a48e7653972a6808318b": (
        6962, "spikes/34-arte-mainland/evidencia/paquete.sha256"
    ),
}


def digest(file):
    with file.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


for arg in sys.argv[1:]:
    root = Path(arg)
    index = json.loads((root / "asset-index.json").read_bytes())
    count, manifest = REVISION_FILES[index["revision"]]
    entries = {}
    for entry in index["startup"] + [
        entry for group in index["groups"].values() for entry in group["files"]
    ]:
        previous = entries.setdefault(entry["path"], entry)
        if previous["size"] != entry["size"] or previous["sha256"] != entry["sha256"]:
            sys.exit(f"Metadatos contradictorios en {entry['path']}")
    if len(entries) != count:
        sys.exit(f"Número inesperado de rutas en {root}: {len(entries)}")
    for relative, entry in entries.items():
        file = root / index["base"] / relative.lstrip("/")
        if file.stat().st_size != entry["size"] or digest(file) != entry["sha256"]:
            sys.exit(f"Activo distinto del índice: {file}")
    for line in Path(manifest).read_text().splitlines():
        expected, relative = line.split(maxsplit=1)
        if digest(root / relative) != expected:
            sys.exit(f"Archivo distinto del manifiesto: {root / relative}")
    print(root.name, index["revision"], len(entries), "entradas verificadas; manifiesto OK")
