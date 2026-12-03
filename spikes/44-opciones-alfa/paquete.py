#!/usr/bin/env python3
"""Construye el paquete de la alfa con las opciones de Mainland bloqueadas."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

REFERENCE_REVISION = "19efe24b95ab7ab5b1861a6dc4e5656cca8e1c897bcce9e8848fa750fa5b464a"
SAVED_PRESET = "/data/config/matchsettings.json"
ALPHA_PRESET = "/data/mods/public/gui/gamesetup/alpha-matchsettings.json"
PATCH = Path(__file__).with_name("interfaz.patch").resolve()


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    if args.target.exists() or args.target.is_symlink():
        parser.error(f"El destino debe ser nuevo: {args.target}")

    index = json.loads((args.reference / "asset-index.json").read_bytes())
    if index.pop("revision") != REFERENCE_REVISION:
        parser.error("El paquete de referencia debe ser el Spike 43")

    changed = {"/" + line.removeprefix("+++ b/") for line in PATCH.read_text().splitlines()
               if line.startswith("+++ b/")}
    entries = {}
    for item in index["startup"] + [item for group in index["groups"].values() for item in group["files"]]:
        entries.setdefault(item["path"], []).append(item)
    if missing := changed - entries.keys():
        parser.error(f"Rutas del parche que faltan en el índice: {sorted(missing)}")

    with tempfile.TemporaryDirectory(dir=args.target.parent) as temporary:
        package = Path(temporary) / "package"
        shutil.copytree(args.reference, package)
        assets = package / index["base"]
        for path in changed:
            source = assets / path.lstrip("/")
            if any(digest(source) != entry["sha256"] for entry in entries[path]):
                raise ValueError(f"El activo de referencia fue modificado: {path}")

        subprocess.run(["patch", "-p1", "--batch", "--forward", "--fuzz=0", "-i", PATCH],
                       cwd=assets, check=True)
        for path in changed:
            source = assets / path.lstrip("/")
            for item in entries[path]:
                item.update(size=source.stat().st_size, sha256=digest(source))

        # The user VFS also mounts config/ from browser persistence. The alpha
        # preset belongs to the shipped mod, where previous visits cannot shadow it.
        shutil.copyfile(assets / SAVED_PRESET.lstrip("/"), assets / ALPHA_PRESET.lstrip("/"))
        preset = dict(entries[SAVED_PRESET][0], path=ALPHA_PRESET)
        entries[ALPHA_PRESET] = [preset]
        group = index["groups"]["gamesetup"]
        group["files"].append(preset)
        group["files"].sort(key=lambda item: item["path"])

        index["revision"] = hashlib.sha256(json.dumps(index, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        (package / "asset-index.json").write_text(
            json.dumps(index, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
        )
        for path, metadata in entries.items():
            source = assets / path.lstrip("/")
            size, sha256 = source.stat().st_size, digest(source)
            if any((size, sha256) != (item["size"], item["sha256"]) for item in metadata):
                raise ValueError(f"El activo final no coincide con el índice: {path}")

        package.rename(args.target)

    print(f"{len(changed)} cambios de interfaz, {len(entries)} activos verificados, revisión {index['revision']}")


if __name__ == "__main__":
    main()
