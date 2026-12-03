#!/usr/bin/env python3
"""Spike 25, fase A — mide el cierre de `page_gamesetup.xml` contra el índice HTTP.

El detector de assets ausentes del spike 20 (`index-faltantes.html`) sólo ve
los ENOENT que llegan a `FS`: el VFS de 0 A.D. construye su índice de
directorios al montar los mods, así que una ruta que nunca se sirvió no
produce ENOENT, sino un `CCacheLoader failed to find archived or source file`
en el log del motor. Medir el cierre *antes* de servirlo exige por tanto
seguir las dependencias declaradas en los XML de la página, que es lo que hace
este script:

* `<include file="...">` y `<script directory="...">` recursivos desde
  `gui/page_gamesetup.xml` y `gui/page_loading.xml`;
* los directorios de datos que el JS del gamesetup lee por nombre
  (`maps/random/*.json`, `simulation/data/settings`, `simulation/data/civs`);
* y el arte que el gamesetup pide por textura, separado aparte porque vive en
  Git LFS y no se puede cerrar sin autorización explícita.

Cada grupo se compara contra `asset-index.json`, de modo que el resultado es
«lo que habría que añadir», no «lo que existe upstream».

    python3 mide_cierre_gamesetup.py [--index RUTA] [--json SALIDA]
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODS = ROOT / "0ad" / "binaries" / "data" / "mods"
PUBLIC = MODS / "public"
DEFAULT_INDEX = ROOT / "build-premake-wasm" / "visual" / "bin" / "asset-index.json"

# Páginas raíz del camino «Single-player» → partida.
PAGINAS = ("gui/page_gamesetup.xml", "gui/page_loading.xml")

INCLUDE_RE = re.compile(r"<include(?:\s+file=\"([^\"]+)\")?\s*>([^<]*)</include>|<include\s+file=\"([^\"]+)\"\s*/>")
SCRIPT_DIR_RE = re.compile(r"<script\s+directory=\"([^\"]+)\"\s*/>")
SCRIPT_FILE_RE = re.compile(r"<script\s+file=\"([^\"]+)\"\s*/>")

# Directorios que el JS del gamesetup lee por nombre en tiempo de ejecución.
DATOS = {
    # `page_loading.xml` incluye los XML de reference/tips, pero los textos que
    # muestra los elige tipfiles.json y los lee por nombre.
    "gui/reference/tips (textos)": ("gui/reference/tips", "*"),
    "maps/random (metadatos)": ("maps/random", "*.json"),
    "simulation/data/settings": ("simulation/data/settings", "*"),
    "simulation/data/civs": ("simulation/data/civs", "*"),
    "simulation/ai": ("simulation/ai", "*"),
}

# Arte en Git LFS: fuera del cierre mientras no haya autorización explícita.
ARTE_LFS = {
    "previsualizaciones de mapa": ("art/textures/ui/session/icons/mappreview", "*"),
    "emblemas de civilización": ("art/textures/ui/session/portraits/emblems", "*"),
    "fondos de la pantalla de carga": ("art/textures/ui/loading", "*"),
}

# Catálogos que el cierre deja fuera a propósito: sólo se leen si el jugador
# cambia el tipo de mapa en el desplegable.
FUERA = {
    "maps/skirmishes": ("maps/skirmishes", "*.xml"),
    "maps/scenarios": ("maps/scenarios", "*.xml"),
    "maps/random (generadores)": ("maps/random", "*.js"),
}


def rutas_del_indice(index_path: Path) -> set[str]:
    idx = json.loads(index_path.read_text())
    rutas: set[str] = set()

    def anota(valor) -> None:
        if isinstance(valor, list):
            for entrada in valor:
                rutas.add(entrada["path"] if isinstance(entrada, dict) else entrada)
        elif isinstance(valor, dict):
            anota(valor.get("files", []))

    anota(idx.get("startup", []))
    for grupo in idx.get("groups", {}).values():
        anota(grupo)
    return rutas


def resolver(ref: str) -> Path | None:
    """Una ruta declarada en un XML de GUI es relativa a la raíz del mod."""
    for mod in ("public", "mod"):
        candidato = MODS / mod / ref
        if candidato.is_file():
            return candidato
    return None


def cierre_declarado(paginas: tuple[str, ...] = PAGINAS) -> tuple[set[Path], set[str]]:
    """Sigue <include> y <script directory> hasta punto fijo."""
    vistos: set[Path] = set()
    directorios: set[str] = set()
    pendientes = [ref for ref in paginas]

    while pendientes:
        ref = pendientes.pop()
        fichero = resolver(ref)
        if fichero is None or fichero in vistos:
            continue
        vistos.add(fichero)
        texto = fichero.read_text(errors="replace")

        for grupos in INCLUDE_RE.findall(texto):
            destino = next((g.strip() for g in grupos if g and g.strip()), "")
            if not destino:
                continue
            # Los includes de las páginas son relativos a gui/; los de dentro
            # de un XML de objetos ya vienen con la ruta completa del mod.
            pendientes.append(destino if "/" in destino and destino.startswith("gui/")
                              else f"gui/{destino}")
        for directorio in SCRIPT_DIR_RE.findall(texto):
            directorios.add(directorio.rstrip("/"))
        for script in SCRIPT_FILE_RE.findall(texto):
            pendientes.append(script)

    return vistos, directorios


def ficheros_de(rel: str, patron: str = "*") -> list[Path]:
    base = PUBLIC / rel
    if not base.is_dir():
        return []
    return sorted(f for f in base.rglob(patron) if f.is_file())


def vfs(fichero: Path) -> str:
    for mod in ("public", "mod"):
        raiz = MODS / mod
        if raiz in fichero.parents:
            return f"/data/mods/{mod}/{fichero.relative_to(raiz)}"
    return f"/{fichero}"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", type=Path, default=DEFAULT_INDEX)
    parser.add_argument("--json", type=Path)
    # El seguimiento de includes no tiene nada de específico del gamesetup; los
    # grupos de datos leídos por nombre sí. Al medir otra página se pasan sus
    # raíces y, salvo que se pidan a mano, los grupos del gamesetup se apagan.
    parser.add_argument("--paginas", nargs="+", metavar="XML",
                        help=f"páginas raíz (por defecto {' '.join(PAGINAS)})")
    parser.add_argument("--datos", nargs="*", metavar="GRUPO", choices=sorted(DATOS),
                        help="grupos de datos leídos por nombre a incluir")
    args = parser.parse_args()

    if not args.index.is_file():
        print(f"FATAL: no existe {args.index}", file=sys.stderr)
        return 1
    presentes = rutas_del_indice(args.index)

    raices = tuple(args.paginas) if args.paginas else PAGINAS
    if args.datos is not None:
        datos = {clave: DATOS[clave] for clave in args.datos}
    else:
        datos = {} if args.paginas else DATOS

    paginas, directorios = cierre_declarado(raices)
    # `<script directory>` carga el directorio entero: cerrarlo fichero a
    # fichero se rompería en silencio en cuanto upstream añada un .js.
    scripts: list[Path] = []
    for directorio in sorted(directorios):
        scripts.extend(ficheros_de(directorio))

    grupos: dict[str, list[Path]] = {
        "XML de página (includes)": sorted(paginas),
        "scripts de <script directory>": sorted(set(scripts)),
    }
    for etiqueta, (rel, patron) in datos.items():
        grupos[etiqueta] = ficheros_de(rel, patron)

    informe: dict[str, object] = {"index": str(args.index), "grupos": {}}
    total_faltan, total_bytes = 0, 0

    print(f"cierre declarado de {', '.join(raices)}")
    print(f"índice: {args.index} ({len(presentes)} rutas)\n")
    print(f"{'grupo':38s} {'total':>6s} {'faltan':>7s} {'bytes':>12s}")
    print("-" * 66)
    for etiqueta, ficheros in grupos.items():
        faltan = [f for f in ficheros if vfs(f) not in presentes]
        octetos = sum(f.stat().st_size for f in faltan)
        total_faltan += len(faltan)
        total_bytes += octetos
        print(f"{etiqueta:38s} {len(ficheros):6d} {len(faltan):7d} {octetos:12,d}")
        informe["grupos"][etiqueta] = {
            "total": len(ficheros),
            "faltan": [vfs(f) for f in faltan],
            "bytes": octetos,
        }
    print("-" * 66)
    print(f"{'CIERRE A SERVIR':38s} {'':6s} {total_faltan:7d} {total_bytes:12,d}\n")
    informe["cierre"] = {"ficheros": total_faltan, "bytes": total_bytes}

    for titulo, conjunto in (("arte en Git LFS (fuera del cierre)", ARTE_LFS),
                             ("catálogos excluidos a propósito", FUERA)):
        print(titulo)
        informe[titulo] = {}
        for etiqueta, (rel, patron) in conjunto.items():
            ficheros = ficheros_de(rel, patron)
            faltan = [f for f in ficheros if vfs(f) not in presentes]
            octetos = sum(f.stat().st_size for f in faltan)
            print(f"  {etiqueta:36s} {len(ficheros):6d} {len(faltan):7d} {octetos:12,d}")
            informe[titulo][etiqueta] = {
                "total": len(ficheros), "faltan": len(faltan), "bytes": octetos}
        print()

    print("Los tamaños del arte LFS son los de los punteros, no los de las texturas.")

    if args.json:
        args.json.write_text(json.dumps(informe, indent="\t", ensure_ascii=False))
        print(f"\nescrito {args.json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
