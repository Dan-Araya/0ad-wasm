#!/usr/bin/env python3
"""Prepara una copia de diagnóstico para reproducir los comandos grabados."""
import argparse
import gzip
import hashlib
import json
import shutil
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paquete", type=Path)
    parser.add_argument("replay", type=Path)
    parser.add_argument("destino", type=Path)
    args = parser.parse_args()

    replay = gzip.decompress(args.replay.read_bytes())
    shutil.copytree(args.paquete, args.destino)
    name = "mainland-spike33.commands.txt"
    (args.destino / "assets" / name).write_bytes(replay)
    index_path = args.destino / "asset-index.json"
    index = json.loads(index_path.read_text())
    index["profiles"]["replay"] = index["profiles"]["gamesetup"]
    index["startup"].append({"path": "/" + name, "size": len(replay),
                             "sha256": hashlib.sha256(replay).hexdigest()})
    index.pop("revision")
    index["revision"] = hashlib.sha256(json.dumps(index, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    index_path.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
