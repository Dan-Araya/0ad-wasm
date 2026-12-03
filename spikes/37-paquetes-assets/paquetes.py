#!/usr/bin/env python3
"""Measure and package Spike 37 assets without writing into the reference."""

import argparse
from collections import defaultdict
import gzip
import hashlib
import json
from pathlib import Path
import shutil

MAX_BYTES = 6 * 1024 * 1024


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def sha(data):
    return hashlib.sha256(data).hexdigest()


def family(entry):
    return Path(entry["path"]).suffix.lower() or "(sin extensión)"


def pack_batches(entries):
    batch, size = [], 0
    for entry in sorted(entries, key=lambda item: item["path"]):
        if entry["size"] > MAX_BYTES:
            raise ValueError(f'Archivo excede el límite: {entry["path"]}')
        if batch and size + entry["size"] > MAX_BYTES:
            yield batch
            batch, size = [], 0
        batch.append(entry)
        size += entry["size"]
    if batch:
        yield batch


def make_packs(root, target, entries, tag, sample=False):
    packs = []
    for batch in pack_batches(entries):
        body = bytearray()
        for entry in batch:
            content = (root / entry["path"].lstrip("/")).read_bytes()
            if len(content) != entry["size"] or sha(content) != entry["sha256"]:
                raise ValueError(f'Referencia inválida: {entry["path"]}')
            body.extend(content)
        compressed = gzip.compress(body, compresslevel=6, mtime=0)
        use_gzip = len(compressed) <= len(body) * 0.98
        payload = compressed if use_gzip else body
        name = f'/packs/{tag}-{len(packs):03d}-{sha(payload)[:16]}'
        path = target / name.lstrip("/")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(payload)
        if sample:
            (target / (name.lstrip("/") + ".raw")).write_bytes(body)
        packs.append({
            "path": name, "gzip": use_gzip, "wireSize": len(payload),
            "size": len(body), "sha256": sha(payload),
            "files": [entry["path"] for entry in batch],
        })
    return packs


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("sample", "candidate"))
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    args = parser.parse_args()
    source, target = args.source.resolve(), args.target.resolve()
    catalog = (source / "asset-index.json").read_bytes()
    if sha(catalog) != "fcc345963a09384496f6fce941cb73f47fdbf977721e68b62f3adbd5be67cadb":
        raise ValueError("El archivo de índice original cambió")
    index = json.loads(catalog)
    if index["revision"] != "6129c5db1aac1d37c97e10bffed6869674bb3a1567b2a48e7653972a6808318b":
        raise ValueError("Índice de referencia inesperado")
    entries = {}
    for entry in index["startup"] + [row for group in index["groups"].values() for row in group["files"]]:
        path = entry["path"]
        if entries.setdefault(path, entry) != entry:
            raise ValueError(f"Metadatos inconsistentes para {path}")
    assert len(entries) == 6962
    assert sum(entry["size"] for entry in entries.values()) == 465522439
    root = source / index["base"]
    target.mkdir()
    assets = target / index["base"]
    assets.mkdir()
    script = Path(__file__).resolve().parent
    bundle_bytes = (source / "pyrogenesis-corregido.js").read_bytes()
    if sha(bundle_bytes) != "6f07d972592c135012118e4fc0a4ee50e4d1134f357240e5a739e262089951ce":
        raise ValueError("El JavaScript del paquete de referencia cambió")
    bundle = bundle_bytes.decode("utf-8")
    if args.mode == "sample":
        families = defaultdict(list)
        for entry in entries.values():
            families[family(entry)].append(entry)
        selection = {}
        for kind, records in sorted(families.items()):
            ordered = sorted(records, key=lambda item: (item["size"], item["path"]))
            selection[kind] = [ordered[min(i + 4, len(ordered) - 1)] for i in range(0, len(ordered), 8)]
        sample = [entry for selected in selection.values() for entry in selected]
        inventory = {}
        for kind, selected in selection.items():
            for entry in selected:
                relative = entry["path"].lstrip("/")
                link = assets / relative
                link.parent.mkdir(parents=True, exist_ok=True)
                link.symlink_to(root / relative)
            inventory[kind] = {
                "populationFiles": len(families[kind]),
                "populationBytes": sum(entry["size"] for entry in families[kind]),
                "sampleFiles": len(selected),
                "sampleBytes": sum(entry["size"] for entry in selected),
                "sampleGzipBytes": sum(len(gzip.compress((root / entry["path"].lstrip("/")).read_bytes(),
                                                        compresslevel=6, mtime=0)) for entry in selected),
            }
        packs = make_packs(root, assets, sample, "muestra", sample=True)
        sample_index = {"revision": index["revision"], "files": sample, "packs": packs, "inventory": inventory}
        (target / "asset-index.json").write_bytes(encode(sample_index))
        (target / "index.html").write_text(
            '<!doctype html><meta charset="utf-8"><title>Muestra de assets</title>'
            '<script src="pyrogenesis-corregido.js"></script>'
        )
        start = bundle.index("const WASM_ASSET_INDEX_URL")
        end = bundle.index("var arguments_=", start)
        sample_js = (script / "muestra.js").read_text()
        (target / "pyrogenesis-corregido.js").write_text(bundle[:start] + sample_js + "\n" + bundle[end:])
        shutil.copyfile(source / "pyrogenesis-corregido.wasm", target / "pyrogenesis-corregido.wasm")
        print(json.dumps(inventory, indent=2))
        return

    # The groups must remain independently loadable for the other existing
    # search profiles. Pack together files with identical group membership.
    membership = defaultdict(set)
    for entry in index["startup"]:
        membership[entry["path"]].add("startup")
    for name, group in index["groups"].items():
        for entry in group["files"]:
            membership[entry["path"]].add(name)
    buckets = defaultdict(list)
    for path, groups in membership.items():
        buckets[tuple(sorted(groups))].append(entries[path])
    index["packs"] = [pack for number, (_, bucket) in enumerate(sorted(buckets.items()))
                      for pack in make_packs(root, assets, bucket, str(number))]
    index["revision"] = sha(encode(index))
    (target / "asset-index.json").write_bytes(encode(index))
    shutil.copyfile(source / "index.html", target / "index.html")
    shutil.copyfile(source / "pyrogenesis-corregido.wasm", target / "pyrogenesis-corregido.wasm")
    start = bundle.index("async function wasmFetchAsset(")
    end = bundle.index("function wasmCreateAssetDirectories(", start)
    replaced = bundle[start:end]
    if not replaced.startswith("async function wasmFetchAsset(") or "async function wasmDownloadEntries(" not in replaced:
        raise ValueError("No se identificó el cargador original")
    (target / "pyrogenesis-corregido.js").write_text(bundle[:start] + (script / "cargar.js").read_text() + "\n" + bundle[end:])
    print(f'{len(index["packs"])} paquetes, {sum(pack["wireSize"] for pack in index["packs"])} bytes')


if __name__ == "__main__":
    main()
