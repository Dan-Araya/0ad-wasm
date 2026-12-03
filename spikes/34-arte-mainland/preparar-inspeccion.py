#!/usr/bin/env python3
"""Crea una copia aislada con la ruta de cámaras de inspección."""
import argparse
import errno
import hashlib
import json
import os
import shutil
from pathlib import Path


def gallery(inventory):
    entities = inventory["entidades"]
    groups = []
    for prefix, owner, spacing, page_size in (
        ("units/iber/", 1, 11, 9), ("units/gaul/", 2, 11, 9),
        ("structures/iber/", 1, 46, 4), ("structures/gaul/", 2, 46, 4),
        ("decay|rubble/", 0, 38, 4), ("gaia/", 0, 20, 6),
    ):
        names = sorted(name for name, assets in entities.items() if name.startswith(prefix)
                       and any(asset.startswith("art/actors/") for asset in assets))
        groups.extend({"owner": owner, "spacing": spacing, "names": names[i:i + page_size]}
                      for i in range(0, len(names), page_size))
        foundations = sorted("foundation|" + name for name in names if name.startswith("structures/")
                             and name != "structures/gaul/rotarymill"
                             and any("/fndn_" in path or "found.xml" in path for path in entities[name]))
        groups.extend({"owner": owner, "spacing": spacing, "names": foundations[i:i + page_size]}
                      for i in range(0, len(foundations), page_size))
    return groups


def append_script(package, index, path, script):
    target = package / "assets" / path.lstrip("/")
    data = target.read_bytes() + b"\n" + script
    target.unlink()
    target.write_bytes(data)
    for group in index["groups"].values():
        for entry in group["files"]:
            if entry["path"] == path:
                entry.update(size=len(data), sha256=hashlib.sha256(data).hexdigest())


def link_or_copy(source, destination):
    try:
        return os.link(source, destination)
    except OSError as error:
        if error.errno != errno.EXDEV:
            raise
        return shutil.copy2(source, destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paquete", type=Path)
    parser.add_argument("destino", type=Path)
    parser.add_argument("--inventario", type=Path)
    args = parser.parse_args()
    script = Path(__file__).with_name("inspeccion.js").read_bytes()

    shutil.copytree(args.paquete, args.destino, copy_function=link_or_copy)
    index_path = args.destino / "asset-index.json"
    index = json.loads(index_path.read_text())
    if args.inventario:
        groups = gallery(json.loads(args.inventario.read_text()))
        print(f"{len(groups)} páginas de galería")
        groups_js = f"const mainlandGallery = {json.dumps(groups)};\n".encode()
        script = groups_js + Path(__file__).with_name("galeria-gui.js").read_bytes() + b"\n" + script
    path = "/data/mods/public/simulation/components/GuiInterface.js"
    append_script(args.destino, index, path, Path(__file__).with_name("galeria-simulacion.js").read_bytes())
    append_script(args.destino, index, "/data/mods/public/gui/session/session.js", script)
    index.pop("revision")
    index["revision"] = hashlib.sha256(json.dumps(index, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    index_path.unlink()
    index_path.write_text(json.dumps(index, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
