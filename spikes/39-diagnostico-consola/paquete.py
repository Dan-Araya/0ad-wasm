#!/usr/bin/env python3
"""Empaqueta el motor reconstruido con los assets y el cargador del Spike 38."""

import hashlib
import shutil
import sys
import tempfile
from pathlib import Path

SPIKES = Path(__file__).resolve().parents[1]
LOADING_SPIKE = SPIKES / "38-pantalla-carga"
HTML = SPIKES.parent / "wasm-libs/visual/index.html"
JAVASCRIPT = "pyrogenesis-corregido.js"
WASM = "pyrogenesis-corregido.wasm"
RAW_LOADER_SHA256 = "d685bc15ca3da1f88d5b08ac001501bcc02a3339b76aa8d7fb076b43ea1162a8"


def loader_bounds(bundle):
    start = bundle.index("async function wasmFetchAsset(")
    return start, bundle.index("function wasmCreateAssetDirectories(", start)


def make_package(reference, engine, target):
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    loader = (LOADING_SPIKE / "cargador.js").read_text() + "\n"
    original = (reference / JAVASCRIPT).read_text()
    start, end = loader_bounds(original)
    if original[start:end] != loader[loader.index("async function wasmFetchAsset("):]:
        raise ValueError("La referencia debe usar el cargador del Spike 38")

    bundle = (engine / JAVASCRIPT).read_text()
    start, end = loader_bounds(bundle)
    if hashlib.sha256(bundle[start:end].encode()).hexdigest() != RAW_LOADER_SHA256:
        raise ValueError("El bloque de descarga de Premake cambió")
    if not (engine / WASM).is_file():
        raise FileNotFoundError(engine / WASM)
    html = HTML.read_text().replace("pyrogenesis.js", JAVASCRIPT)

    with tempfile.TemporaryDirectory(dir=target.parent) as temporary:
        package = Path(temporary) / "package"
        shutil.copytree(reference, package)
        shutil.copyfile(engine / WASM, package / WASM)
        (package / JAVASCRIPT).write_text(bundle[:start] + loader + bundle[end:])
        (package / "index.html").write_text(html)
        package.rename(target)


if __name__ == "__main__":
    make_package(*map(Path, sys.argv[1:]))
