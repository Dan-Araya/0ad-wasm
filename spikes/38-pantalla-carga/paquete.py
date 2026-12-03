#!/usr/bin/env python3
"""Añade la pantalla de carga al paquete de referencia verificado."""
import hashlib
import shutil
import subprocess
import sys
from pathlib import Path

SPIKE = Path(__file__).resolve().parent
ROOT = SPIKE.parents[1]
INTEGRITY_CHECK = SPIKE.parent / "35-entrega-http" / "integridad.py"

LOADER_SHA256 = "d685bc15ca3da1f88d5b08ac001501bcc02a3339b76aa8d7fb076b43ea1162a8"


def make_package(source, target):
    javascript = "pyrogenesis-corregido.js"
    bundle = (source / javascript).read_text()
    start = bundle.index("async function wasmFetchAsset(")
    end = bundle.index("function wasmCreateAssetDirectories(", start)
    if hashlib.sha256(bundle[start:end].encode()).hexdigest() != LOADER_SHA256:
        raise ValueError("El cargador de entrada difiere del validado en la alfa de Mainland")
    shutil.copytree(source, target)
    subprocess.run([sys.executable, str(INTEGRITY_CHECK), str(target.resolve())],
                   cwd=ROOT, check=True)
    (target / javascript).write_text(bundle[:start] + (SPIKE / "cargador.js").read_text() + "\n" + bundle[end:])
    html = (ROOT / "wasm-libs/visual/index.html").read_text()
    (target / "index.html").write_text(html.replace("pyrogenesis.js", javascript))


if __name__ == "__main__":
    make_package(*map(Path, sys.argv[1:]))
