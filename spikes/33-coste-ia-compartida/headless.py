#!/usr/bin/env python3
"""Reempaqueta el preload de Emscripten y registra qué módulos lee el VFS."""
import argparse
import gzip
import json
import re
import shutil
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("script", type=Path)
    parser.add_argument("--replay", type=Path)
    parser.add_argument("--name", help="nombre del módulo dentro del preload")
    args = parser.parse_args()

    js = (args.base / "pyrogenesis.js").read_text()
    data = (args.base / "pyrogenesis.data").read_bytes()
    metadata = re.search(r"loadPackage\(\{files:\[(.*?)\],remote_package_size:(\d+)\}\)", js)
    if not metadata or int(metadata[2]) != len(data):
        parser.error("No se encontró el índice del preload o su tamaño no coincide")

    filename = "/data/mods/public/simulation/ai/common-api/" + (args.name or args.script.name)
    files = re.findall(r'\{filename:("(?:[^"\\]|\\.)*"),start:(\d+),end:(\d+)([^{}]*)\}', metadata[1])
    if not files or not any(json.loads(name) == filename for name, _, _, _ in files):
        parser.error(f"Archivo ausente del preload: {filename}")
    chunks, entries = [], []
    cursor = 0

    def add(name, content, attributes=""):
        nonlocal cursor
        end = cursor + len(content)
        entries.append(f"{{filename:{name},start:{cursor},end:{end}{attributes}}}")
        chunks.append(content)
        cursor = end

    source = args.script.read_bytes()
    original_end = 0
    for name, start, end, attributes in files:
        start, end = int(start), int(end)
        if start != original_end or end < start:
            parser.error("Índice discontinuo en el preload de referencia")
        original_end = end
        add(name, source if json.loads(name) == filename else data[start:end], attributes)
    if original_end != len(data):
        parser.error("El índice no cubre el preload de referencia")
    if args.replay:
        add('"/spike33_commands.txt"', gzip.decompress(args.replay.read_bytes()))

    replacement = "loadPackage({files:[" + ",".join(entries) + f"],remote_package_size:{cursor}}})"
    js = js[:metadata.start()] + replacement + js[metadata.end():]
    # Registrar las lecturas POSIX del cargador, desde fuera de SpiderMonkey.
    # El hook verifica los bytes del nodo que el motor realmente abrió.
    trace = """
        const originalFsRead = FS.read;
        const scriptPath = %s;
        let seen = false;
        FS.read = function (stream, buffer, offset, length, position) {
            const size = originalFsRead.call(FS, stream, buffer, offset, length, position);
            if (!seen && stream.path === scriptPath && size > 0) {
                seen = true;
                const bytes = FS.readFile(scriptPath);
                console.log("SPIKE33 VFS " + require("node:crypto").createHash("sha256").update(bytes).digest("hex") + " " + scriptPath);
            }
            return size;
        };
    """ % json.dumps(filename)
    marker = 'function preRun(){'
    if js.count(marker) != 1:
        parser.error("Punto de instalación de la verificación VFS ambiguo")
    js = js.replace(marker, marker + trace, 1)

    args.output.mkdir()
    shutil.copy2(args.base / "pyrogenesis.wasm", args.output)
    (args.output / "pyrogenesis.js").write_text(js)
    (args.output / "pyrogenesis.data").write_bytes(b"".join(chunks))


if __name__ == "__main__":
    main()
