#!/usr/bin/env python3
"""Build the visual assets for the seed-42 Mainland Tiny match."""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import BinaryIO
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[2]
ENGINE = ROOT / "0ad"
MODS = ENGINE / "binaries/data/mods"
OVERLAY = ROOT / "wasm-libs/visual-assets/data/mods"

# Entities observed at startup and during the match, plus the Etxe and its
# inherited FoundationActor. Props and variants are resolved from these XMLs.
ACTORS = (
    "fauna/chicken.xml",
    "fauna/deer.xml",
    "props/flora/berry_bush.xml",
    "flora/trees/apple_bloom.xml",
    "flora/trees/oak.xml",
    "flora/trees/oak_hungarian.xml",
    "flora/trees/pine_maritime.xml",
    "props/special/common/iber_waypoint_flag.xml",
    "special/target_marker.xml",
    "structures/destruct_gaul_civic_center.xml",
    "structures/destruct_iber_cc.xml",
    "structures/destruct_stone_2x2.xml",
    "structures/iberians/civic_center.xml",
    "structures/iberians/house.xml",
    "structures/fndn_3x3.xml",
    "units/iberians/citizen_female.xml",
    "units/iberians/citizen_male.xml",
    "units/iberians/infantry_javelinist_b.xml",
    "units/iberians/infantry_swordsman_b.xml",
    "units/iberians/cavalry_javelinist_b_m.xml",
    "structures/gauls/civic_centre.xml",
    "structures/gauls/house.xml",
    "structures/gauls/stable.xml",
    "structures/gauls/storehouse.xml",
    "units/celts/citizen_female.xml",
    "units/celts/citizen_male.xml",
    "units/gauls/infantry_javelinist_b.xml",
    "units/gauls/infantry_spearman_b.xml",
    "units/gauls/cavalry_javelinist_b_m.xml",
)
SESSION_ASSETS = (
    "shaders/effects/particle.xml",
    "shaders/effects/terrain_decal.xml",
    "art/particles/construction_dust.xml",
    "art/textures/selection/outline_border.png",
    "art/textures/selection/outline_border_mask.png",
    "art/textures/ui/global/modern/white-separator.png",
    "art/textures/ui/session/bar_lighting_vertical.png",
    "art/textures/ui/session/icons/autoqueue-on.png",
    "art/textures/ui/session/icons/back-to-work.png",
    "art/textures/ui/session/icons/bell_level0.png",
    "art/textures/ui/session/icons/bell_level1.png",
    "art/textures/ui/session/icons/bkg/background_circle_gaia.png",
    "art/textures/ui/session/icons/call-to-arms.png",
    "art/textures/ui/session/icons/capture_bar.png",
    "art/textures/ui/session/icons/defeat.png",
    "art/textures/ui/session/icons/focus-attacked.png",
    "art/textures/ui/session/icons/focus-rally.png",
    "art/textures/ui/session/icons/pack_bg.png",
    "art/textures/ui/session/icons/pack_fg.png",
    "art/textures/ui/session/icons/patrol.png",
    "art/textures/ui/session/icons/ranks/Basic.png",
    "art/textures/ui/session/icons/resources/food_small.png",
    "art/textures/ui/session/icons/resources/metal_small.png",
    "art/textures/ui/session/icons/resources/population_small.png",
    "art/textures/ui/session/icons/resources/wood_small.png",
    "art/textures/ui/session/icons/stop.png",
    "art/textures/ui/session/icons/supply_bg.png",
    "art/textures/ui/session/icons/supply_fg.png",
    "art/textures/ui/session/icons/upgrade.png",
    "art/textures/ui/session/icons/victory.png",
    "art/textures/ui/session/minimap-observer-flare.png",
    "art/textures/ui/session/minimap-observer-flare-highlight.png",
    "art/textures/ui/session/portraits/gaia/flora_bush_berry.png",
    "art/textures/ui/session/portraits/gaia/flora_tree_generic.png",
    "art/textures/ui/session/portraits/technologies/cartography.png",
    "art/textures/ui/session/portraits/technologies/loom.png",
    "art/textures/ui/session/portraits/technologies/population.png",
    "art/textures/ui/session/portraits/technologies/spy_trader.png",
    "art/textures/ui/session/portraits/technologies/town_phase.png",
    "art/textures/ui/session/portraits/technologies/wives_festival.png",
    "art/textures/ui/session/portraits/units/iber/cavalry_javelinist.png",
    "art/textures/ui/session/portraits/units/iber/infantry_javelinist.png",
    "art/textures/ui/session/portraits/units/iber/infantry_swordsman.png",
    "simulation/templates/rubble/rubble_gaul_cc.xml",
    "simulation/templates/rubble/rubble_iber_cc.xml",
    "simulation/templates/rubble/rubble_stone_2x2.xml",
    "simulation/templates/special/actor.xml",
    "simulation/templates/special/filter/decay.xml",
    "simulation/templates/special/filter/mirage.xml",
    "simulation/templates/special/rallypoint.xml",
    "simulation/templates/special/rallypoints/iber.xml",
    "simulation/templates/special/target_marker.xml",
    "simulation/templates/template_formation.xml",
    "simulation/templates/template_rubble.xml",
)
FORMATIONS = (
    "null", "box", "column_closed", "line_closed", "column_open", "line_open",
    "flank", "battle_line", "skirmish", "wedge",
)


def archive_path(relative: Path) -> Path:
    if relative.suffix == ".dae":
        suffix = {"meshes": ".cached.pmd", "animation": ".cached.psa"}[relative.parts[2]]
    elif relative.suffix in (".png", ".dds", ".tga", ".jpg"):
        suffix = ".cached.dds"
    else:
        return relative
    return relative.with_name(relative.name + suffix)


def source_paths(extra: tuple[Path, ...] = ()) -> list[Path]:
    pending = [Path("art/actors") / actor for actor in ACTORS]
    pending.extend(map(Path, SESSION_ASSETS))
    pending.extend(extra)
    for formation in FORMATIONS:
        pending.append(Path(f"simulation/templates/special/formations/{formation}.xml"))
        pending.append(Path(f"art/textures/ui/session/icons/formations/{formation}.png"))
    seen = set()
    while pending:
        relative = pending.pop()
        path = Path("public") / relative
        if not (MODS / path).is_file():
            path = Path("mod") / relative
        if path in seen:
            continue
        seen.add(path)
        if path.suffix in (".vs", ".fs", ".h"):
            pending.extend(
                Path("shaders/glsl") / include
                for include in re.findall(
                    r'^#include "([^"]+)"', (MODS / path).read_text(encoding="utf-8"), re.M
                )
            )
        if path.suffix != ".xml":
            continue
        root = ET.parse(MODS / path).getroot()
        for node in root.iter():
            if node.tag in ("mesh", "material") and node.text and node.text.strip():
                directory = "meshes" if node.tag == "mesh" else "materials"
                pending.append(Path("art") / directory / node.text.strip())
            elif node.tag == "variant" and "file" in node.attrib:
                pending.append(Path("art/variants") / node.attrib["file"])
            elif node.tag == "prop" and node.get("actor"):
                pending.append(Path("art/actors") / node.attrib["actor"])
            elif node.tag == "animation" and node.get("file"):
                pending.append(Path("art/animation") / node.attrib["file"])
            elif node.tag == "texture" and node.get("file"):
                directory = "terrain" if relative.parts[:2] == ("art", "terrains") else "skins"
                pending.append(Path("art/textures") / directory / node.attrib["file"])
            elif node.tag == "texture" and node.text and node.text.strip():
                pending.append(Path(node.text.strip()))
            elif node.tag == "particles" and node.get("file"):
                pending.append(Path("art/particles") / node.attrib["file"])
            elif node.tag == "alternative" and node.get("material"):
                pending.append(Path("art/materials") / node.attrib["material"])
            elif node.tag == "shader" and node.get("effect"):
                pending.append(Path("shaders/effects") / (node.attrib["effect"] + ".xml"))
            elif node.tag == "pass" and node.get("shader"):
                pending.append(Path("shaders/glsl") / (node.attrib["shader"] + ".xml"))
            elif node.tag in ("vertex", "fragment") and node.get("file"):
                pending.append(Path("shaders") / node.attrib["file"])
    return sorted(seen)


def resolve_source(relative: Path, extra_sources: Path | None) -> Path:
    source = MODS / relative
    with source.open("rb") as handle:
        header = handle.read(256)
    if not header.startswith(b"version https://git-lfs.github.com/spec/v1\n"):
        return source
    digest = header.split(b"oid sha256:", 1)[1].splitlines()[0].decode("ascii")
    candidates = [ENGINE / ".git/lfs/objects" / digest[:2] / digest[2:4] / digest]
    if extra_sources is not None and relative.parts[0] == "public":
        candidates.append(extra_sources / relative.relative_to("public"))
    for candidate in candidates:
        if candidate.is_file() and hashlib.sha256(candidate.read_bytes()).hexdigest() == digest:
            return candidate
    raise FileNotFoundError(f"Git LFS object {digest} for {relative}")


def install_asset(source: BinaryIO, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as staged:
        pending = Path(staged.name)
        try:
            shutil.copyfileobj(source, staged)
            staged.close()
            pending.chmod(0o644)
            pending.replace(target)
        finally:
            pending.unlink(missing_ok=True)


def build_archives(models: dict[Path, Path], work: Path, output: Path = OVERLAY) -> None:
    mini_mod = work / "mainland"
    for path, source in models.items():
        staged = mini_mod / path.relative_to("public")
        staged.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, staged)
    env = os.environ.copy()
    for name in ("DATA", "CACHE", "CONFIG", "STATE"):
        env[f"XDG_{name}_HOME"] = str(work / name.lower())
    (work / "data/0ad/mods").mkdir(parents=True)
    (work / "state/0ad/log").mkdir(parents=True)
    archive = work / "mainland.zip"
    subprocess.run(
        [
            str(ENGINE / "binaries/system/pyrogenesis"),
            "-mod=mod", "-mod=public",
            f"-archivebuild={mini_mod}", f"-archivebuild-output={archive}",
        ],
        check=True, cwd=ENGINE, env=env,
    )
    with ZipFile(archive) as packed:
        for path in models:
            target = archive_path(path)
            with packed.open(target.relative_to("public").as_posix()) as source:
                install_asset(source, output / target)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list-sources", action="store_true")
    parser.add_argument("--public-lfs", type=Path, help="public mod from another checkout")
    args = parser.parse_args()
    paths = source_paths()
    if args.list_sources:
        print(*(path.as_posix() for path in paths), sep="\n")
        return
    missing = []
    sources = {}
    for path in paths:
        # Reuse caches made by earlier spikes for these same assets.
        if path != archive_path(path) and (OVERLAY / archive_path(path)).is_file():
            continue
        try:
            sources[path] = resolve_source(path, args.public_lfs)
        except FileNotFoundError as exc:
            missing.append(str(exc))
    if missing:
        parser.exit(1, "\n".join(missing) + "\n")
    models = {path: source for path, source in sources.items() if path.suffix == ".dae"}
    with tempfile.TemporaryDirectory(prefix="0ad-mainland-") as temp:
        if models:
            build_archives(models, Path(temp))
        for path, source in sources.items():
            if path in models:
                continue
            out = OVERLAY / archive_path(path)
            if path.suffix in (".png", ".tga", ".jpg"):
                # LFS storage paths have no extension. ImageMagick detects the input.
                staging = Path(temp) / "texture.dds"
                subprocess.run(
                    ["magick", str(source), "-define", "dds:compression=dxt5",
                     "-define", "dds:mipmaps=0", str(staging)],
                    check=True,
                )
                source = staging
            with source.open("rb") as handle:
                install_asset(handle, out)
    print(f"Mainland visual closure: {len(paths)} files")


if __name__ == "__main__":
    main()
