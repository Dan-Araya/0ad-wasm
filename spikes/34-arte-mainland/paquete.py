#!/usr/bin/env python3
"""Cierra el arte de Mainland templado para íberos y galos sobre la alfa."""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "20-arquitectura-assets"))
import mainland_art as art


PUBLIC = art.MODS / "public"
TEMPLATES = Path("simulation/templates")
PORTRAITS = Path("art/textures/ui/session/portraits")
SELECTION = Path("art/textures/selection")
ACTORS = Path("art/actors")
BIOME = PUBLIC / "maps/random/rmbiome"
TECHNOLOGIES = Path("simulation/data/technologies")
CIVS = ("iber", "gaul")
WATER_SHADER = Path("public/shaders/glsl/model_water.fs")


@lru_cache(maxsize=None)
def template_layers(name):
    """Apply parent and mixin layers in the engine's order."""
    layer, more, parent = name.partition("|")
    if more:
        inherited = template_layers(parent)
    else:
        inherited = ()
    for folder in ("special/filter", "mixins", ""):
        path = TEMPLATES / folder / (layer + ".xml")
        if (PUBLIC / path).is_file():
            break
    root = ET.parse(PUBLIC / path).getroot()
    ancestors = template_layers(root.attrib["parent"]) if "parent" in root.attrib else ()
    return (*inherited, *ancestors, (path, root))


def fields(nodes, prefix=(), values=None):
    if values is None:
        values = {}
    for node in nodes:
        key = (*prefix, node.tag)
        if "disable" in node.attrib or "replace" in node.attrib:
            for previous in tuple(values):
                if previous[:len(key)] == key:
                    del values[previous]
        if "disable" in node.attrib:
            continue
        if len(node):
            fields(node, key, values)
        elif node.text and node.text.strip():
            text = node.text.strip()
            if node.get("datatype") == "tokens":
                tokens = values.get(key, "").split()
                for token in text.split():
                    if token.startswith("-"):
                        tokens = [item for item in tokens if item != token[1:]]
                    elif token not in tokens:
                        tokens.append(token)
                text = " ".join(tokens)
            values[key] = text
    return values


def biome_roots():
    default = json.loads((BIOME / "defaultbiome.json").read_text())
    temperate = json.loads((BIOME / "generic/temperate.json").read_text())
    sections = {name: default[name] | temperate[name]
                for name in ("Gaia", "Decoratives", "Terrains")}
    gaia = {value for key, value in sections["Gaia"].items() if key != "fish"}
    gaia.update(("gaia/fauna_goat", "gaia/fauna_sheep"))
    decor = {ACTORS / sections["Decoratives"][key].split("|", 1)[1]
             for key in ("grass", "grassShort", "rockLarge", "rockMedium", "bushMedium", "bushSmall")}
    terrain_names = {name for value in sections["Terrains"].values()
                     for name in ([value] if isinstance(value, str) else value)}
    terrains = set()
    for name in sorted(terrain_names):
        definitions = list(PUBLIC.glob(f"art/terrains/*/{name}.xml"))
        if len(definitions) != 1:
            raise ValueError(f"Definición ambigua o ausente: {name} {definitions}")
        terrains.add(definitions[0].relative_to(PUBLIC))
    return gaia, decor | terrains


def declared_roots():
    gaia, sources = biome_roots()
    sources.update(Path("art/textures/ui/session") / name for name in (
        "minimap-idle-disabled.png", "panel_phase_emblems_hidden.png",
        "icons/occupy-turret.png", "icons/ranks/Advanced.png", "icons/ranks/Elite.png",
    ))
    tipfiles = json.loads((PUBLIC / "gui/reference/tips/tipfiles.json").read_text())
    sources.update(Path("art/textures/ui/tips") / image
                   for category in tipfiles if category["loadingScreenOccurrence_SP"] > 0
                   for tip in category["files"] for image in tip["imageFiles"])
    templates = {(civ, p.relative_to(PUBLIC / TEMPLATES).with_suffix("").as_posix())
                 for civ in CIVS for kind in ("units", "structures")
                 for p in (PUBLIC / TEMPLATES / kind / civ).glob("*.xml")
                 if not p.name.startswith(("ship_", "dock", "shipyard", "catafalque"))}
    templates.update(("", name) for name in gaia)
    sources.update(TEMPLATES / f"special/rallypoints/{civ}.xml" for civ in CIVS)
    sources.update((ACTORS / "props/special/common/gaul_waypoint_flag.xml",))
    entities = {}
    technologies = set()
    seen = set()
    while templates:
        civ, name = min(templates)
        templates.remove((civ, name))
        if (civ, name) in seen:
            continue
        seen.add((civ, name))
        values = {}
        for path, root in template_layers(name):
            sources.add(path)
            fields(root, values=values)
        direct = set()
        for key, value in values.items():
            if key[-1] in ("Actor", "FoundationActor", "ActorName", "ImpactActorName") and value.endswith(".xml"):
                for phenotype in values.get(("Identity", "Phenotype"), "").split() or [""]:
                    path = value.replace("{phenotype}", phenotype).replace("{civ}", civ)
                    direct.add(ACTORS / path)
            elif key == ("Identity", "Icon"):
                direct.add(PORTRAITS / value)
            elif key == ("Minimap", "Icon"):
                direct.add(Path("art/textures/ui/session/icons/minimap") / value)
            elif key[-1] in ("MainTexture", "MainTextureMask", "LineTexture", "LineTextureMask") and value.endswith(".png"):
                direct.add(Path(value) if value.startswith("art/textures/") else SELECTION / value)
            elif key[-1] == "SpawnEntityOnDeath":
                templates.add((civ, value))
            elif key[-1] == "Technologies":
                technologies.update(token.replace("{civ}", civ).replace("{native}", civ)
                                    for token in value.split())
            elif key[-1] in ("Entities", "Entity", "SpawnEntity", "PromotionEntity", "Template"):
                for token in value.split():
                    token = token.replace("{civ}", civ).replace("{native}", civ)
                    if token.startswith("gaia/") or token.startswith("units/merc/"):
                        if (PUBLIC / TEMPLATES / (token + ".xml")).is_file():
                            templates.add((civ, token))
        sources.update(direct)
        entities[name] = sorted(map(str, direct))

    technologies.update(p.stem for p in (PUBLIC / TECHNOLOGIES).glob("phase_*.json")
                        if p.stem.endswith(("_generic", "_iber", "_gaul")))
    seen_techs = set()
    while technologies:
        name = min(technologies)
        technologies.remove(name)
        if name in seen_techs:
            continue
        seen_techs.add(name)
        path = TECHNOLOGIES / (name + ".json")
        if not (PUBLIC / path).is_file():
            continue
        technology = json.loads((PUBLIC / path).read_text())
        sources.add(path)
        if "icon" in technology:
            sources.add(PORTRAITS / "technologies" / technology["icon"])
        technologies.update(technology[key] for key in ("top", "bottom", "supersedes")
                            if isinstance(technology.get(key), str))
    return sources, entities


def probe_roots(path):
    """Use observed art lookups with sources, including archive-cache lookups."""
    records = json.loads(path.read_text())
    sources = set()
    for record in records:
        _, kind, name = record.split("|", 2)
        if kind == "dir" or not name.startswith(("art/", "shaders/")):
            continue
        for suffix in (".cached.dds", ".cached.pmd", ".cached.psa"):
            name = name.removesuffix(suffix)
        if (PUBLIC / name).is_file() or (art.MODS / "mod" / name).is_file():
            sources.add(Path(name))
    return sources


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--public-lfs", type=Path)
    parser.add_argument("--probe", type=Path, action="append", default=[])
    parser.add_argument("--inventario", type=Path, required=True)
    parser.add_argument("--plan", action="store_true")
    args = parser.parse_args()
    if not args.plan and args.output.exists():
        parser.error("El destino del paquete debe ser nuevo")

    inventory = json.loads((args.base / "asset-index.json").read_text())
    baseline_entries = inventory["startup"] + [
        entry for group in inventory["groups"].values() for entry in group["files"]
    ]
    baseline = {entry["path"]: entry for entry in baseline_entries}
    declared, entities = declared_roots()
    declared.add(WATER_SHADER.relative_to("public"))
    observed = set().union(*(probe_roots(path) for path in args.probe))
    dependencies = art.source_paths(tuple(declared | observed))

    rows = []
    inputs = {}
    for path in dependencies:
        target = art.archive_path(path)
        served = "/data/mods/" + target.as_posix()
        row = {"fuente": str(path), "http": served, "estado": "referencia"}
        rows.append(row)
        if served in baseline and (path != WATER_SHADER or digest(art.MODS / path) == baseline[served]["sha256"]):
            continue
        try:
            inputs[path] = art.resolve_source(path, args.public_lfs)
            row["estado"] = "actualizado" if served in baseline else "nuevo"
        except FileNotFoundError as exc:
            row.update(estado="faltante", detalle=str(exc))

    report = {
        "revision_base": inventory["revision"],
        "entidades": entities,
        "raices_sonda": sorted(map(str, observed)),
        "assets": rows,
    }
    missing = [row for row in rows if row["estado"] == "faltante"]
    new_entries = []
    changed_bytes = 0
    if not args.plan and not missing:
        with tempfile.TemporaryDirectory(prefix="0ad-arte-", dir=args.output.parent) as temp:
            work = Path(temp)
            package = work / "paquete"
            shutil.copytree(args.base, package)
            destination = package / "assets/data/mods"
            models = {path: source for path, source in inputs.items() if path.suffix == ".dae"}
            if models:
                art.build_archives(models, work, destination)
            for path, source in inputs.items():
                out = destination / art.archive_path(path)
                out.parent.mkdir(parents=True, exist_ok=True)
                if path.suffix in (".png", ".tga", ".jpg"):
                    terrain = path.parts[2:5] == ("textures", "terrain", "types")
                    subprocess.run(["magick", str(source), "-define", "dds:compression=dxt5",
                                    "-define", f"dds:mipmaps={12 if terrain else 0}", str(out)], check=True)
                elif path not in models:
                    shutil.copyfile(source, out)
                entry = {"path": "/data/mods/" + art.archive_path(path).as_posix(),
                         "size": out.stat().st_size, "sha256": digest(out)}
                if entry["path"] in baseline:
                    changed_bytes += entry["size"] - baseline[entry["path"]]["size"]
                    for original in baseline_entries:
                        if original["path"] == entry["path"]:
                            original.update(entry)
                else:
                    new_entries.append(entry)

            group = inventory["groups"]["mainland-art"]
            group["files"] = sorted(group["files"] + new_entries, key=lambda entry: entry["path"])
            vfs_dirs = {Path(*Path(entry["path"]).parts[4:-1]).as_posix() + "/"
                        for entry in new_entries}
            group["repopulate"] = sorted(set(group["repopulate"]) | vfs_dirs)
            folders = {str(parent) for entry in new_entries for parent in Path(entry["path"]).parents}
            inventory["dirs"] = sorted(set(inventory["dirs"]) | (folders - {"/"}))
            inventory.pop("revision")
            revision = hashlib.sha256(json.dumps(inventory, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
            inventory["revision"] = revision
            (package / "asset-index.json").write_text(
                json.dumps(inventory, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
            for entry in [*baseline.values(), *new_entries]:
                source = package / "assets" / entry["path"].lstrip("/")
                if source.stat().st_size != entry["size"] or digest(source) != entry["sha256"]:
                    raise ValueError(f"Activo no coincide con el índice: {source}")
            report.update(revision=revision, archivos_nuevos=len(new_entries),
                          bytes_nuevos=sum(entry["size"] for entry in new_entries),
                          bytes_actualizados=changed_bytes,
                          bytes_indice=(package / "asset-index.json").stat().st_size -
                          (args.base / "asset-index.json").stat().st_size)
            package.rename(args.output)
    args.inventario.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(f"{len(entities)} entidades, {len(dependencies)} rutas, {len(inputs)} fuentes nuevas, "
          f"{len(missing)} faltantes, {len(new_entries)} archivos instalados")
    if missing:
        sys.exit(1)


if __name__ == "__main__":
    main()
