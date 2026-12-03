#!/usr/bin/env python3
"""Clasifica el cierre observado del Spike 27 y mide lo que costaría servirlo.

Entrada: el JSON que escribe `cdp-spike27.mjs`, es decir, la lista de rutas que
el VFS no encontró durante el recorrido de las cuatro escenas y que SEGUÍAN
ausentes al final de la corrida.

Salida por pantalla y, con --json, a fichero:

* la clasificación en interfaz / contenido / escena / otros, que es la que
  decide qué se sirve y qué no;
* el tamaño REAL de cada fichero, leído del puntero de Git LFS cuando el árbol
  sólo tiene el puntero (128 bytes que no dicen nada sobre lo que hay detrás);
* el coste en peticiones, que es el número que decide el spike siguiente: si el
  perfil más pesado supera las ~4.500 peticiones, el Spike 28 empieza por
  empaquetado por escena en lugar de por guardar/cargar.

No descarga nada ni toca Git LFS: eso necesita autorización explícita (regla 8).
"""

from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODS = ROOT / "0ad" / "binaries" / "data" / "mods"
INDEX = ROOT / "build-premake-wasm" / "visual" / "bin" / "asset-index.json"

LFS_POINTER = re.compile(rb"^version https://git-lfs\.github\.com/spec/v1\n"
                         rb"oid sha256:[0-9a-f]+\nsize (\d+)\n")

# El orden importa: la primera regla que casa gana.
CATEGORIAS = (
    ("interfaz-sesion", ("art/textures/ui/session/",)),
    ("interfaz", ("art/textures/ui/", "art/textures/cursors/")),
    ("contenido-retratos", ("art/textures/ui/portraits/",)),
    ("escena-actores", ("art/actors/", "art/meshes/", "art/animation/",
                        "art/variants/", "art/skeletons/")),
    ("escena-texturas", ("art/textures/skins/", "art/textures/terrain/",
                         "art/textures/particles/", "art/textures/animated/",
                         "art/textures/selection/")),
    ("escena-materiales", ("art/materials/", "shaders/")),
    ("guiones", ("gui/", "globalscripts/", "simulation/")),
    ("mapas", ("maps/",)),
    ("audio", ("audio/",)),
    ("caché", ("cache/",)),
    ("configuración", ("config/", "l10n/", "saves/", "screenshots/", "mods/")),
)


def categoria(path: str) -> str:
    for nombre, prefijos in CATEGORIAS:
        if path.startswith(prefijos):
            return nombre
    return "otros"


def fuente(path: str) -> Path | None:
    """La ruta real detrás de una ruta del VFS, mirando los mods por prioridad."""
    for mod in ("public", "mod"):
        candidate = MODS / mod / path
        if candidate.exists():
            return candidate
    return None


def tamano_real(candidate: Path) -> tuple[int, bool]:
    """(bytes, es_puntero_lfs). El puntero dice el tamaño del fichero real."""
    size = candidate.stat().st_size
    if size < 200:
        head = candidate.read_bytes()
        match = LFS_POINTER.match(head)
        if match:
            return int(match.group(1)), True
    return size, False


def peticiones_del_perfil(perfil: str) -> int | None:
    """Cuántos ficheros pide hoy un perfil del índice de assets."""
    if not INDEX.exists():
        return None
    index = json.loads(INDEX.read_text(encoding="utf-8"))
    grupos = index["profiles"].get(perfil)
    if grupos is None:
        return None
    rutas = {item["path"] for item in index["startup"]}
    for grupo in grupos:
        rutas |= {item["path"] for item in index["groups"][grupo]["files"]}
    return len(rutas)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("inventario", type=Path,
                        help="spike27-cierre-observado.json")
    parser.add_argument("--json", type=Path, default=None,
                        help="escribe la clasificación a este fichero")
    parser.add_argument("--lista", type=Path, default=None,
                        help="escribe la lista «<mod>/<ruta>» que consumen el "
                             "pull selectivo de LFS y gen_scene_art_assets.sh")
    parser.add_argument("--excluir", default="",
                        help="prefijos separados por comas que la lista omite")
    parser.add_argument("--tipos", default="cache,load,dir",
                        help="tipos de fallo a clasificar (por defecto los que "
                             "significan que algo falta de verdad; 'stat' es "
                             "una comprobación de existencia y es legítimamente "
                             "negativa casi siempre)")
    args = parser.parse_args()

    datos = json.loads(args.inventario.read_text(encoding="utf-8"))
    tipos = set(args.tipos.split(","))

    # ruta -> {escenas, tipos}
    rutas: dict[str, dict[str, set[str]]] = defaultdict(
        lambda: {"escenas": set(), "tipos": set()})
    for escena, por_tipo in datos["escenas"].items():
        for tipo, lista in por_tipo.items():
            if tipo not in tipos:
                continue
            for path in lista:
                rutas[path]["escenas"].add(escena)
                rutas[path]["tipos"].add(tipo)

    clasificado: dict[str, list[dict]] = defaultdict(list)
    for path, info in sorted(rutas.items()):
        candidate = fuente(path)
        size, es_puntero = (tamano_real(candidate) if candidate and candidate.is_file()
                            else (0, False))
        clasificado[categoria(path)].append({
            "ruta": path,
            "escenas": sorted(info["escenas"]),
            "tipos": sorted(info["tipos"]),
            "existe_en_el_arbol": candidate is not None,
            "bytes": size,
            "lfs": es_puntero,
        })

    print(f"cierre observado: {len(rutas)} rutas ({', '.join(sorted(tipos))})\n")
    print(f"{'categoría':22} {'ficheros':>8} {'bytes reales':>14} {'en LFS':>7} {'ausentes':>9}")
    total_bytes = total_lfs = total_ausentes = 0
    for nombre, items in sorted(clasificado.items(),
                                key=lambda kv: -sum(i["bytes"] for i in kv[1])):
        bytes_ = sum(i["bytes"] for i in items)
        lfs = sum(1 for i in items if i["lfs"])
        ausentes = sum(1 for i in items if not i["existe_en_el_arbol"])
        total_bytes += bytes_
        total_lfs += lfs
        total_ausentes += ausentes
        print(f"{nombre:22} {len(items):8} {bytes_:14,} {lfs:7} {ausentes:9}")
    print(f"{'TOTAL':22} {len(rutas):8} {total_bytes:14,} {total_lfs:7} {total_ausentes:9}")
    print(f"\n(«en LFS» = el árbol sólo tiene el puntero; los bytes son los del "
          f"fichero real, leídos del propio puntero)")
    print(f"(«ausentes» = ni siquiera hay puntero: la ruta no existe en el árbol "
          f"del mod, así que no hay nada que servir)")

    hoy = peticiones_del_perfil("gamesetup")
    if hoy is not None:
        servibles = sum(1 for items in clasificado.values() for i in items
                        if i["existe_en_el_arbol"])
        print(f"\ncoste: el perfil gamesetup pide hoy {hoy} ficheros; servir el "
              f"cierre observado añadiría hasta {servibles} más "
              f"→ {hoy + servibles} peticiones")
        print(f"umbral fijado de antemano: ~4.500 peticiones "
              f"({'SE SUPERA' if hoy + servibles > 4500 else 'no se supera'})")

    if args.lista:
        excluidos = tuple(p for p in args.excluir.split(",") if p)
        lineas = ["# Cierre observado del Spike 27, medido por la sonda del motor.",
                  "# Generado por clasifica_inventario.py --lista; no editar a mano.",
                  "# Cada línea es «<mod>/<ruta dentro del mod>»."]
        if excluidos:
            lineas.append("# Excluido a propósito: " + ", ".join(excluidos))
        total = 0
        for nombre, items in sorted(clasificado.items()):
            seleccion = [i for i in items
                         if i["existe_en_el_arbol"]
                         and not i["ruta"].startswith(excluidos)]
            if not seleccion:
                continue
            lineas.append(f"\n# {nombre} ({len(seleccion)} ficheros, "
                          f"{sum(i['bytes'] for i in seleccion):,} bytes)")
            for item in seleccion:
                candidate = fuente(item["ruta"])
                mod = candidate.relative_to(MODS).parts[0]
                lineas.append(f"{mod}/{item['ruta']}")
                total += 1
        args.lista.write_text("\n".join(lineas) + "\n", encoding="utf-8")
        print(f"\nescrito {args.lista} ({total} ficheros)")

    if args.json:
        args.json.write_text(json.dumps({
            "tipos": sorted(tipos),
            "categorias": clasificado,
            "totales": {
                "rutas": len(rutas),
                "bytes": total_bytes,
                "en_lfs": total_lfs,
                "sin_fuente": total_ausentes,
                "peticiones_gamesetup_hoy": hoy,
            },
        }, ensure_ascii=False, indent="\t"), encoding="utf-8")
        print(f"\nescrito {args.json}")


if __name__ == "__main__":
    main()
