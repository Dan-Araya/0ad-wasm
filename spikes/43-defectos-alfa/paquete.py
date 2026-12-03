#!/usr/bin/env python3
"""Genera una alfa de Mainland con las páginas de referencia y sus recursos."""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

SPIKES = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SPIKES / "34-arte-mainland"))
from paquete import PUBLIC, TECHNOLOGIES, TEMPLATES, fields, template_layers, art

CIVS = ("iber", "gaul")
PORTRAITS = Path("art/textures/ui/session/portraits")
UI = Path("art/textures/ui")
HUD = (
    "art/textures/ui/session/icons/groups.png",
    "art/textures/ui/session/icons/production.png",
    "art/textures/ui/session/portraits/emblems/states/hover.png",
)
REPLACEMENTS = (
    Path("public/gui/session/top_panel/CivIcon.js"),
    Path("mod/shaders/glsl/terrain_common.fs"),
)


def gui_dependencies():
    pending = [Path(f"gui/page_{name}.xml") for name in ("structree", "civinfo", "viewer")]
    visited = set()
    while pending:
        path = pending.pop()
        if path in visited:
            continue
        visited.add(path)
        yield path
        source = PUBLIC / path
        if not source.is_file():
            source = art.MODS / "mod" / path
        if source.suffix != ".xml":
            continue
        root = ET.parse(source).getroot()
        for node in root.iter():
            if node.tag == "include":
                name = node.get("file") or node.text.strip()
                dependency = Path(name if name.startswith("gui/") else "gui/" + name)
                if name.endswith("/"):
                    for mod in (PUBLIC, art.MODS / "mod"):
                        pending.extend(item.relative_to(mod) for item in (mod / dependency).glob("*.xml"))
                else:
                    pending.append(dependency)
            if node.tag == "script":
                if name := node.get("file"):
                    pending.append(Path(name))
                if directory := node.get("directory"):
                    for mod in (PUBLIC, art.MODS / "mod"):
                        pending.extend(item.relative_to(mod) for item in (mod / directory).glob("*.js"))
            if texture := node.get("texture"):
                yield UI / texture
            for value in node.attrib.values():
                if value.startswith("stretched:"):
                    yield UI / value.removeprefix("stretched:")


def templates_and_portraits(civ):
    """Follow the production, construction and wall templates used by TemplateLister."""
    pending = [p.relative_to(PUBLIC / TEMPLATES).with_suffix("").as_posix()
               for kind in ("structures", "units")
               for p in (PUBLIC / TEMPLATES / kind / civ).glob("*.xml")]
    pending.append("special/players/" + civ)
    seen = set()
    techs = set()
    while pending:
        name = pending.pop()
        if name in seen:
            continue
        seen.add(name)
        values = {}
        for path, root in template_layers(name):
            yield path
            fields(root, values=values)
        if icon := values.get(("Identity", "Icon")):
            yield PORTRAITS / icon
        for key, value in values.items():
            expanded = value.replace("{civ}", civ).replace("{native}", civ)
            if key == ("Auras",):
                for aura in expanded.split():
                    yield Path("simulation/data/auras") / (aura + ".json")
            if key == ("Researcher", "Technologies"):
                techs.update(expanded.split())
            if key[-1] in ("Entities", "Entity") or key[:2] == ("WallSet", "Templates"):
                pending.extend(token for token in expanded.split() if
                               (PUBLIC / TEMPLATES / (token + ".xml")).is_file())

    for tech in (PUBLIC / TECHNOLOGIES).rglob("*.json"):
        data = json.loads(tech.read_text())
        if data.get("autoResearch"):
            yield tech.relative_to(PUBLIC)
    done = set()
    while techs:
        name = techs.pop()
        if name in done:
            continue
        done.add(name)
        path = TECHNOLOGIES / (name + ".json")
        if not (PUBLIC / path).is_file():
            continue
        yield path
        data = json.loads((PUBLIC / path).read_text())
        if icon := data.get("icon"):
            yield PORTRAITS / "technologies" / icon
        techs.update(data[key] for key in ("top", "bottom", "supersedes") if key in data)


def source_paths():
    return {Path("public") / path for path in (
        *gui_dependencies(), *map(Path, HUD),
        *(path for civ in CIVS for path in templates_and_portraits(civ)),
    )} | set(REPLACEMENTS)


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def resolve_source(path, storage):
    try:
        return art.resolve_source(path, None)
    except FileNotFoundError:
        if storage is None or not (art.MODS / path).is_file():
            raise
        header = (art.MODS / path).read_text()
        oid = header.split("oid sha256:", 1)[1].splitlines()[0]
        candidate = storage / "objects" / oid[:2] / oid[2:4] / oid
        if not candidate.is_file() or digest(candidate) != oid:
            raise
        return candidate


def install_assets(package, index, changes):
    group = index["groups"]["mainland-art"]
    entries = {}
    for item in index["startup"] + [item for group in index["groups"].values() for item in group["files"]]:
        entries.setdefault(item["path"], []).append(item)

    for destination, source in sorted(changes.items()):
        output = package / "assets" / destination.lstrip("/")
        output.parent.mkdir(parents=True, exist_ok=True)
        if destination.endswith(".cached.dds"):
            subprocess.run(["magick", str(source), "-define", "dds:compression=dxt5",
                            "-define", "dds:mipmaps=0", str(output)], check=True)
        else:
            shutil.copyfile(source, output)
        entry = {"path": destination, "size": output.stat().st_size, "sha256": digest(output)}
        if destination in entries:
            for item in entries[destination]:
                item.update(entry)
        else:
            group["files"].append(entry)
            vfs_directory = Path(*Path(destination).parts[4:-1]).as_posix() + "/"
            group["repopulate"].append(vfs_directory)
            index["dirs"].extend(str(parent) for parent in Path(destination).parents if parent != Path("/"))
    group["files"].sort(key=lambda entry: entry["path"])
    group["repopulate"] = sorted(set(group["repopulate"]))
    index["dirs"] = sorted(set(index["dirs"]))
    del index["revision"]
    index["revision"] = hashlib.sha256(json.dumps(index, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    (package / "asset-index.json").write_text(json.dumps(index, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("engine", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--lfs-storage", type=Path)
    parser.add_argument("--plan", action="store_true")
    args = parser.parse_args()
    index = json.loads((args.reference / "asset-index.json").read_text())
    entries = {item["path"] for item in index["startup"]}
    entries.update(item["path"] for group in index["groups"].values() for item in group["files"])
    changes = {}
    missing = []
    for path in sorted(source_paths()):
        if not (art.MODS / path).is_file():
            # Shared GUI includes can come from the engine's mod.
            path = Path("mod") / path.relative_to("public")
        destination = "/data/mods/" + art.archive_path(path).as_posix()
        if destination in entries and path not in REPLACEMENTS:
            continue
        try:
            changes[destination] = resolve_source(path, args.lfs_storage)
        except FileNotFoundError as exc:
            missing.append((str(path), str(exc)))
    if args.plan or missing:
        print(json.dumps({"files": sorted(changes), "missing": missing}, indent=2))
        return int(bool(missing))
    if args.target.exists() or args.target.is_symlink():
        raise FileExistsError(args.target)

    with tempfile.TemporaryDirectory(dir=args.target.parent) as temporary:
        package = Path(temporary) / "package"
        shutil.copytree(args.reference, package)
        bundle = "pyrogenesis-corregido"
        for suffix in (".js", ".wasm"):
            name = bundle + suffix
            shutil.copyfile(args.engine / name, package / name)
        # Preserve the exact HTML and the loader behavior of the reference package.
        js = package / (bundle + ".js")
        prefix = "async function wasmFetchAsset("
        end = "function wasmCreateAssetDirectories("

        def boundaries(value):
            first = value.index(prefix)
            return first, value.index(end, first)

        original, compiled = (args.reference / js.name).read_text(), js.read_text()
        old_start, old_end = boundaries(original)
        start, stop = boundaries(compiled)
        js.write_text(compiled[:start] + original[old_start:old_end] + compiled[stop:])
        install_assets(package, index, changes)
        package.rename(args.target)
    print(f"{len(changes)} rutas actualizadas, revisión {index['revision']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
