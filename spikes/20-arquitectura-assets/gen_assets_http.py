#!/usr/bin/env python3
"""Generate the reproducible HTTP asset tree and scene index for Spike 20.

The menu and replay manifests measured in phase A are the source of truth.
The generated index contains:

* ``startup``: the minimum set fetched before ``main()``;
* ``pregame-backgrounds``: a real late-load group used to prove that files
  downloaded after the mods were mounted become visible to the VFS;
* ``replay``: the delta needed by ``-replay``, selected automatically by the
  browser loader before ``main()``.
* ``replay-grass-actor``: the explicit, reproducible closure for the first
  CGameView actor, also selected before ``main()`` for visual replays.
* ``replay-unit-151``: the measured actor, skin and observed skeletal
  animation closure for Spike 24A's Iberian civilian.
* ``session-gui``: the script/XML closure of ``page_session.xml`` plus the
  minimap effects and mouse-event masks its init() needs (Spike 24B). It has
  its own ``session`` profile so only the runs that open the page pay for it.
* ``gamesetup``: the script/XML closure of ``page_gamesetup.xml`` and
  ``page_loading.xml``, the random-map catalogue metadata (Spike 25), and
  the template filters used for building placement, construction and deaths. Its
  ``gamesetup`` profile also pulls the replay and session groups, because a
  match started from the menu ends up in the same simulation and session page.
* ``summary``: the way out of a match (Spike 26) — the closure of
  ``page_summary.xml``, the page ``endGame(true)`` hands over to, plus the base
  mod's ``page_msgbox.xml``, which the exit confirmation opens at runtime. It
  rides in the ``gamesetup`` profile rather than in one of its own: a match that
  can be started is a match that can be closed.
* ``mainland-art``: actors and archive caches for resources, buildings, and
  units exercised in the Mainland Tiny match started through gamesetup.

The served ``assets/`` tree is an overlay of ``wasm-libs/visual-assets`` over
the frozen headless bundle, matching the old ``--preload-file`` precedence.
Both gzip-compressed and plain JSON manifests are accepted.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
from pathlib import Path, PurePosixPath
from typing import Any

import mainland_art


ROOT = Path(__file__).resolve().parents[2]
OVERLAY = ROOT / "wasm-libs" / "visual-assets"
BASE = ROOT / "spikes" / "03-integracion" / "assets"
DEFAULT_BIN = ROOT / "build-premake-wasm" / "visual" / "bin"
DEFAULT_MENU_MANIFEST = Path(__file__).with_name("spike20-manifiesto-menu.json.gz")
DEFAULT_REPLAY_MANIFEST = Path(__file__).with_name("spike20-manifiesto-replay.json.gz")
SPIKE23_REPLAY = ROOT / "spikes" / "23-human-command" / "spike23-commands.txt"
SPIKE24B_REPLAY = ROOT / "spikes" / "24b-seleccion-sesion" / "spike24b-commands.txt"

BACKGROUND_DIR = "/data/mods/public/art/textures/ui/pregame/backgrounds/"
DO_NOT_SERVE = ("/home/web_user/", "/data/cache/")
EXISTENCE_ONLY = ("/system/pyrogenesis",)
REPLAY_CONTROL_FILES = (
    "/commands.txt",
    "/verify_commands.txt",
    "/commands2.txt",
    "/verify2_commands.txt",
    "/spike23_commands.txt",
    "/spike24b_commands.txt",
    # The phase-A replay trace was measured with Mainland. Keep the second
    # frozen golden independently runnable instead of relying on that trace
    # to have opened its random-map entry point by chance.
    "/data/mods/public/maps/random/anatolian_plateau.js",
    "/data/mods/public/maps/random/anatolian_plateau.json",
)
GRASS_ACTOR_FILES = (
    "/data/mods/mod/art/actors/actor.rng",
    "/data/mods/public/art/actors/props/flora/grass_soft_large.xml",
    "/data/mods/public/art/materials/basic_trans_wind_grain_norm_spec.xml",
    "/data/mods/public/art/meshes/gaia/grass_la_tall_a.dae.cached.pmd",
    "/data/mods/public/art/meshes/gaia/grass_la_tall_b.dae.cached.pmd",
    "/data/mods/public/art/textures/skins/gaia/grass_field.dds.cached.dds",
    "/data/mods/public/art/textures/skins/default_norm.png.cached.dds",
    "/data/mods/public/art/textures/skins/null_black.dds.cached.dds",
    "/data/mods/public/shaders/effects/model_transparent.xml",
    "/data/mods/public/shaders/glsl/model_common.xml",
    "/data/mods/public/shaders/glsl/model_common.vs",
    "/data/mods/public/shaders/glsl/model_common.fs",
    "/data/mods/public/shaders/glsl/model_common.h",
)
UNIT_151_FILES = (
    "/data/mods/mod/art/actors/actor.rng",
    "/data/mods/mod/art/materials/material.rng",
    "/data/mods/public/art/actors/units/iberians/citizen_female.xml",
    "/data/mods/public/art/actors/props/units/heads/new/head_achae_fem_1.xml",
    "/data/mods/public/art/actors/props/units/helmets/iber_helmet_02.xml",
    "/data/mods/public/art/variants/biped/female_base_walk.xml",
    "/data/mods/public/art/variants/biped/female_carry_food.xml",
    "/data/mods/public/art/variants/biped/female_carry_meat.xml",
    "/data/mods/public/art/variants/biped/female_carry_wood.xml",
    "/data/mods/public/art/variants/biped/female_carry_stone.xml",
    "/data/mods/public/art/variants/biped/female_carry_metal.xml",
    "/data/mods/public/art/variants/biped/approach_tree.xml",
    "/data/mods/public/art/variants/biped/approach_grain.xml",
    "/data/mods/public/art/variants/biped/approach_fruit.xml",
    "/data/mods/public/art/variants/biped/approach_meat.xml",
    "/data/mods/public/art/variants/biped/approach_rock.xml",
    "/data/mods/public/art/variants/biped/approach_ore.xml",
    "/data/mods/public/art/variants/biped/approach_ruins.xml",
    "/data/mods/public/art/variants/biped/approach_praise.xml",
    "/data/mods/public/art/variants/biped/attack_capture.xml",
    "/data/mods/public/art/variants/biped/attack_melee_female.xml",
    "/data/mods/public/art/variants/biped/attack_slaughter.xml",
    "/data/mods/public/art/variants/biped/female_death.xml",
    "/data/mods/public/art/variants/biped/death_infantry.xml",
    "/data/mods/public/art/variants/biped/base_death_infantry.xml",
    "/data/mods/public/art/variants/biped/female_gather_tree.xml",
    "/data/mods/public/art/variants/biped/female_gather_grain.xml",
    "/data/mods/public/art/variants/biped/female_gather_fruit.xml",
    "/data/mods/public/art/variants/biped/female_gather_meat.xml",
    "/data/mods/public/art/variants/biped/female_gather_rock.xml",
    "/data/mods/public/art/variants/biped/female_gather_ore.xml",
    "/data/mods/public/art/variants/biped/female_gather_ruins.xml",
    "/data/mods/public/art/variants/biped/gather_praise.xml",
    "/data/mods/public/art/variants/biped/female_build.xml",
    "/data/mods/public/art/variants/biped/female_build_farm.xml",
    "/data/mods/public/art/materials/player_trans_norm_spec.xml",
    "/data/mods/public/art/materials/objectcolor_norm_spec.xml",
    "/data/mods/public/art/materials/objectcolor.xml",
    "/data/mods/public/art/meshes/skeletal/new/f_dress.dae.cached.pmd",
    "/data/mods/public/art/meshes/props/new/dudette_head_a.dae.cached.pmd",
    "/data/mods/public/art/meshes/props/new/head_female_d.dae.cached.pmd",
    "/data/mods/public/art/meshes/props/helmet/old/iberian_02.dae.cached.pmd",
    "/data/mods/public/art/animation/biped/citizen/idle_relax_f.dae.cached.psa",
    "/data/mods/public/art/animation/biped/citizen/idle_relax_f_long.dae.cached.psa",
    "/data/mods/public/art/animation/biped/citizen/idle_relax_f_short.dae.cached.psa",
    "/data/mods/public/art/animation/biped/citizen/walk_relax_f.dae.cached.psa",
    "/data/mods/public/art/animation/biped/citizen/run.dae.cached.psa",
    "/data/mods/public/art/animation/biped/gatherer/idle_carry_meat_f.dae.cached.psa",
    "/data/mods/public/art/animation/biped/gatherer/carry_meat_f.dae.cached.psa",
    "/data/mods/public/art/animation/biped/gatherer/slaughter.dae.cached.psa",
    "/data/mods/public/art/animation/biped/gatherer/gather_meat.dae.cached.psa",
    "/data/mods/public/art/textures/skins/skeletal/iber/dress_female_01_04.png.cached.dds",
    "/data/mods/public/art/textures/skins/props/head/achae_fem_a.dds.cached.dds",
    "/data/mods/public/art/textures/skins/props/helmet/old/iber_02.dds.cached.dds",
    "/data/mods/public/art/textures/skins/default_norm.png.cached.dds",
    "/data/mods/public/art/textures/skins/null_black.dds.cached.dds",
    "/data/mods/public/shaders/effects/model.xml",
    "/data/mods/public/shaders/glsl/model_common.xml",
    "/data/mods/public/shaders/glsl/model_common.vs",
    "/data/mods/public/shaders/glsl/model_common.fs",
    "/data/mods/public/shaders/glsl/model_common.h",
)
# Spike 24B: the session page. ``<script directory="...">`` loads whole
# directories, so the closure is expressed as prefixes (everything the
# wasm-libs/gen_session_assets.sh overlay carries) plus the page itself.
SESSION_GUI_FILES = (
    "/data/mods/public/gui/page_session.xml",
    # The <object type="minimap"> of MiniMap.xml renders through the base mod's
    # own minimap effects; without them CMiniMapTexture asserts inside
    # ShaderTechnique instead of drawing.
    "/data/mods/mod/shaders/effects/minimap.xml",
    "/data/mods/mod/shaders/effects/minimap_los.xml",
    "/data/mods/mod/shaders/glsl/minimap.xml",
    "/data/mods/mod/shaders/glsl/minimap.vs",
    "/data/mods/mod/shaders/glsl/minimap.fs",
    "/data/mods/mod/shaders/glsl/minimap.h",
    # MapCache reads the map's own metadata when the session page builds the
    # match-settings summary.
    "/data/mods/public/maps/random/mainland.json",
    # MouseEventMask reads these through CCacheLoader and turns their alpha
    # into the clickable shape; assigning mouse_event_mask from JS throws
    # without them (wasm-libs/gen_session_cache.sh).
    "/data/mods/public/art/textures/ui/session/minimap-diplomacy-on.png.cached.dds",
    "/data/mods/public/art/textures/ui/session/minimap-idle.png.cached.dds",
    "/data/mods/public/art/textures/ui/session/minimap-player-flare.png.cached.dds",
)
SESSION_GUI_PREFIXES = (
    "/data/mods/public/gui/session/",
    "/data/mods/public/gui/maps/",
    "/data/mods/public/gui/hotkeys/spec/",
)
# Spike 25: the «Single-player» → match path. Same shape as the session group
# (prefixes, because <script directory="..."> loads whole directories) over
# what wasm-libs/gen_gamesetup_assets.sh puts in the overlay.
GAMESETUP_FILES = (
    "/data/mods/public/gui/page_gamesetup.xml",
    "/data/mods/public/gui/page_loading.xml",
    # QuoteDisplay.js reads it whole when the loading page opens.
    "/data/mods/public/gui/text/quotes.txt",
    # The read-only config layer (paths.RData()/config/) carries the starting
    # match settings, so gamesetup opens on the frozen golden's own Mainland
    # instead of on the empty skirmish catalogue its default map type would
    # look for. See wasm-libs/gen_gamesetup_assets.sh.
    "/data/config/matchsettings.json",
)
# The live match asks for these filters by name when an action happens.
# A deterministic replay trace may never take those paths. Source them from
# the same mod bundle as the rest of the simulation and preload with gamesetup.
GAMESETUP_FILTER_FILES = (
    "/data/mods/public/simulation/templates/special/filter/preview.xml",
    "/data/mods/public/simulation/templates/special/filter/foundation.xml",
    "/data/mods/public/simulation/templates/special/filter/construction.xml",
    "/data/mods/public/simulation/templates/special/filter/corpse.xml",
)
GAMESETUP_PREFIXES = (
    "/data/mods/public/gui/gamesetup/",
    "/data/mods/public/gui/loading/",
    "/data/mods/public/gui/reference/tips/",
    "/data/mods/public/gamesettings/",
    # The resource icons the settings summary reads; gen_pregame_assets.sh
    # already copies them, but the menu manifest never opened them.
    "/data/mods/public/gui/common/resources/",
)
# Spike 26: the way back out of a match. Most of it —the session menu panel, its
# buttons, QuitConfirmation, session.js— already travels in the session group,
# and page_pregame.xml in the startup manifest.
#
# page_msgbox.xml of the base mod is here and not in any declared closure
# because nothing declares it: SessionMessageBox opens it at runtime with
# Engine.OpenChildPage, which no <include> crawler can see. Without it the Exit
# button works, the mod asks for the confirmation dialog, and the only trace is
# one CCacheLoader line in the engine log (bitácora P3).
SUMMARY_FILES = (
    "/data/mods/public/gui/page_summary.xml",
    "/data/mods/mod/gui/page_msgbox.xml",
)
SUMMARY_PREFIXES = (
    "/data/mods/public/gui/summary/",
    "/data/mods/mod/gui/msgbox/",
)
# Spike 27: the art of the four scenes the port walks, and the first group whose
# membership was not derived from declarations but observed. Its source is the
# list the engine's own probe produced -- every path the VFS was asked for and
# did not have, re-checked at the end of the run -- so it cannot miss what a
# closure crawler misses: a directory read by name, or a page opened with a
# string.
#
# Textures are served as their archive cache (<file>.png.cached.dds) because the
# WASM build carries no NVTT and CCacheLoader is the only path that can load
# them; everything else is served as it is.
SCENE_ART_LIST = ROOT / "spikes" / "27-arte-de-escena" / "arte-de-escena.txt"


def scene_art_paths(selected: dict[str, Path]) -> tuple[list[str], set[str]]:
    if not SCENE_ART_LIST.is_file():
        return [], set()
    paths: list[str] = []
    verbatim: set[str] = set()
    for line in SCENE_ART_LIST.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # «raw:» sirve el fichero tal cual: el skybox se carga con LoadFile
        # directo y no por CCacheLoader, así que pide el .dds de verdad.
        raw = line.startswith("raw:")
        served = f"/data/mods/{line.removeprefix('raw:')}"
        if served.endswith("/"):
            # A directory the engine enumerates, not a file it opens: the blind
            # spot no declared closure has. Serving only the entries that were
            # asked for once would be a declared closure again, in disguise.
            expanded = [path for path, source in selected.items()
                        if path.startswith(served) and source.is_file()]
            paths.extend(expanded)
            if raw:
                verbatim.update(expanded)
        elif not raw and served.endswith((".png", ".dds")):
            paths.append(served + ".cached.dds")
        else:
            paths.append(served)
            if raw:
                verbatim.add(served)
    return paths, verbatim


# The map dropdown lists and filters the random catalogue from its metadata.
# The generators themselves (maps/random/*.js, 1.0 MiB) are not part of the
# closure: only the map actually played needs one, and mainland.js already
# travels in the `replay` group.
GAMESETUP_SUFFIX_PREFIXES = (
    ("/data/mods/public/maps/random/", ".json"),
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--menu-manifest", type=Path, default=DEFAULT_MENU_MANIFEST)
    parser.add_argument("--replay-manifest", type=Path, default=DEFAULT_REPLAY_MANIFEST)
    parser.add_argument("--bin", type=Path, default=DEFAULT_BIN)
    return parser.parse_args()


def load_manifest(path: Path) -> dict[str, Any]:
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as handle:
        return json.load(handle)


def source_map() -> dict[str, Path]:
    """Return every servable path, with the visual overlay taking priority."""
    selected: dict[str, Path] = {}
    for source in (BASE, OVERLAY):
        if not source.is_dir():
            raise SystemExit(f"missing asset source: {source}")
        for path in source.rglob("*"):
            if path.is_file() or path.is_dir():
                selected["/" + path.relative_to(source).as_posix()] = path
    if SPIKE23_REPLAY.is_file():
        selected["/spike23_commands.txt"] = SPIKE23_REPLAY
    if SPIKE24B_REPLAY.is_file():
        selected["/spike24b_commands.txt"] = SPIKE24B_REPLAY
    return selected


def link_asset_tree(selected: dict[str, Path], tree: Path) -> tuple[int, int]:
    """Materialize the selected union as symlinks without touching real assets."""
    tree.mkdir(parents=True, exist_ok=True)
    created = 0
    reused = 0
    for virtual_path, source in sorted(selected.items()):
        if source.is_dir():
            continue
        destination = tree / virtual_path.lstrip("/")
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.is_symlink():
            if destination.resolve() == source.resolve():
                reused += 1
                continue
            destination.unlink()
        elif destination.exists():
            raise SystemExit(f"refusing to replace non-generated asset: {destination}")
        destination.symlink_to(source.resolve())
        created += 1
    return created, reused


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def entry(path: str, selected: dict[str, Path]) -> dict[str, Any] | None:
    source = selected.get(path)
    if source is None:
        return None
    return {
        "path": path,
        "size": source.stat().st_size,
        "sha256": sha256(source),
    }


def measured_files(
    manifest: dict[str, Any], selected: dict[str, Path]
) -> tuple[list[dict[str, Any]], set[str], list[str]]:
    rows = sorted(manifest["files"], key=lambda row: row["firstSeq"])
    files: list[dict[str, Any]] = []
    opened_directories: set[str] = set()
    absent: list[str] = []
    seen: set[str] = set()
    for row in rows:
        path = row["path"]
        if (
            row["fase"] == "nunca-leido"
            or row["opens"] <= 0
            or path.startswith(DO_NOT_SERVE)
            or path in seen
        ):
            continue
        seen.add(path)
        source = selected.get(path)
        if source is None:
            absent.append(path)
        elif source.is_dir():
            opened_directories.add(path)
        else:
            files.append(entry(path, selected))
    return files, opened_directories, absent


def parent_directories(paths: set[str]) -> list[str]:
    directories: set[str] = set()
    for path in paths:
        current = PurePosixPath(path)
        if not path.endswith("/"):
            current = current.parent
        while str(current) not in (".", "/"):
            directories.add(str(current))
            current = current.parent
    return sorted(directories)


def logical_path(physical_path: str) -> str | None:
    parts = PurePosixPath(physical_path).parts
    if len(parts) >= 5 and parts[1:3] == ("data", "mods"):
        return PurePosixPath(*parts[4:]).as_posix()
    if len(parts) >= 3 and parts[1] == "data" and parts[2] in ("l10n", "config"):
        return PurePosixPath(*parts[2:]).as_posix()
    return None


def repopulate_directories(files: list[dict[str, Any]]) -> list[str]:
    directories: set[str] = set()
    for file in files:
        logical = logical_path(file["path"])
        if logical:
            directories.add(str(PurePosixPath(logical).parent) + "/")
    return sorted(directories)


def logical_probes(files: list[dict[str, Any]]) -> list[str]:
    return sorted(filter(None, (logical_path(file["path"]) for file in files)))


def unique_entries(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return list({item["path"]: item for item in entries}.values())


def main() -> None:
    args = parse_args()
    selected = source_map()
    tree = args.bin / "assets"
    created, reused = link_asset_tree(selected, tree)

    menu, menu_dirs, menu_absent = measured_files(
        load_manifest(args.menu_manifest), selected
    )
    replay, replay_dirs, replay_absent = measured_files(
        load_manifest(args.replay_manifest), selected
    )

    for path in EXISTENCE_ONLY:
        item = entry(path, selected)
        if item:
            menu.append(item)
    for path in REPLAY_CONTROL_FILES:
        item = entry(path, selected)
        if item:
            replay.append(item)

    menu = unique_entries(menu)
    replay = unique_entries(replay)
    grass_actor: list[dict[str, Any]] = []
    actor_absent: list[str] = []
    for path in GRASS_ACTOR_FILES:
        item = entry(path, selected)
        if item:
            grass_actor.append(item)
        else:
            actor_absent.append(path)
    if actor_absent:
        raise SystemExit(
            "missing generated grass actor assets (run "
            "wasm-libs/gen_actor_assets.sh): " + ", ".join(actor_absent)
        )

    unit_151: list[dict[str, Any]] = []
    unit_151_absent: list[str] = []
    for path in UNIT_151_FILES:
        item = entry(path, selected)
        if item:
            unit_151.append(item)
        else:
            unit_151_absent.append(path)
    if unit_151_absent:
        raise SystemExit(
            "missing generated unit 151 assets (run "
            "wasm-libs/gen_unit_151_assets.sh): " + ", ".join(unit_151_absent)
        )

    session_gui: list[dict[str, Any]] = []
    session_absent: list[str] = []
    for path in SESSION_GUI_FILES:
        item = entry(path, selected)
        if item:
            session_gui.append(item)
        else:
            session_absent.append(path)
    for path, source in sorted(selected.items()):
        if source.is_file() and path.startswith(SESSION_GUI_PREFIXES):
            session_gui.append(entry(path, selected))
    if session_absent or not session_gui:
        raise SystemExit(
            "missing session GUI assets (run wasm-libs/gen_session_assets.sh): "
            + ", ".join(session_absent or SESSION_GUI_PREFIXES)
        )
    session_gui = unique_entries(session_gui)

    gamesetup: list[dict[str, Any]] = []
    gamesetup_absent: list[str] = []
    for path in GAMESETUP_FILES:
        item = entry(path, selected)
        if item:
            gamesetup.append(item)
        else:
            gamesetup_absent.append(path)
    for path, source in sorted(selected.items()):
        if not source.is_file():
            continue
        if path.startswith(GAMESETUP_PREFIXES) or any(
            path.startswith(prefix) and path.endswith(suffix)
            for prefix, suffix in GAMESETUP_SUFFIX_PREFIXES
        ):
            gamesetup.append(entry(path, selected))
    if gamesetup_absent or not gamesetup:
        raise SystemExit(
            "missing gamesetup assets (run wasm-libs/gen_gamesetup_assets.sh): "
            + ", ".join(gamesetup_absent or GAMESETUP_PREFIXES)
        )
    for path in GAMESETUP_FILTER_FILES:
        item = entry(path, selected)
        if item is None:
            raise SystemExit(f"missing gamesetup filter template in the mod bundle: {path}")
        gamesetup.append(item)
    gamesetup = unique_entries(gamesetup)

    summary: list[dict[str, Any]] = []
    summary_absent: list[str] = []
    for path in SUMMARY_FILES:
        item = entry(path, selected)
        if item:
            summary.append(item)
        else:
            summary_absent.append(path)
    for path, source in sorted(selected.items()):
        if source.is_file() and path.startswith(SUMMARY_PREFIXES):
            summary.append(entry(path, selected))
    if summary_absent or not summary:
        raise SystemExit(
            "missing summary assets (run wasm-libs/gen_summary_assets.sh): "
            + ", ".join(summary_absent or SUMMARY_PREFIXES)
        )
    summary = unique_entries(summary)

    # Whatever the observed closure asked for and the DDS generator produced.
    # Paths another group already carries are dropped rather than duplicated:
    # the number this project watches is requests, not megabytes.
    already = {
        item["path"]
        for group in (menu, replay, grass_actor, unit_151, session_gui,
                      gamesetup, summary)
        for item in group
    }
    scene_art: list[dict[str, Any]] = []
    scene_art_absent: list[str] = []
    scene_art_wanted, scene_art_verbatim = scene_art_paths(selected)
    wanted = set(scene_art_wanted)
    # A texture whose archive cache is being served must not be served twice:
    # expanding a directory picks up both the source and the .cached.dds beside
    # it, and the engine only ever reads the second. 182 requests the browser
    # made and threw away, which is exactly the kind of weight that turns into
    # "Failed to fetch" under a single-threaded test server.
    # Menos las marcadas «raw:», que están en la lista precisamente porque el
    # motor lee el fichero de verdad: el skybox tiene su .cached.dds al lado y
    # quitarlo por duplicado lo deja invisible otra vez.
    wanted -= {p for p in wanted
               if p + ".cached.dds" in wanted and p not in scene_art_verbatim}
    for path in sorted(wanted):
        if path in already:
            continue
        item = entry(path, selected)
        if item:
            scene_art.append(item)
        else:
            scene_art_absent.append(path)
    scene_art = unique_entries(scene_art)

    already.update(item["path"] for item in scene_art)
    mainland: list[dict[str, Any]] = []
    missing_mainland = []
    for source in mainland_art.source_paths():
        path = f"/data/mods/{mainland_art.archive_path(source).as_posix()}"
        if path in already:
            continue
        item = entry(path, selected)
        if item is None:
            missing_mainland.append(path)
        else:
            mainland.append(item)
    if missing_mainland:
        raise SystemExit(
            "missing Mainland assets (run mainland_art.py):\n"
            + "\n".join(missing_mainland)
        )

    backgrounds = [item for item in menu if item["path"].startswith(BACKGROUND_DIR)]
    startup = [item for item in menu if item not in backgrounds]
    startup_paths = {item["path"] for item in startup}
    replay_delta = [item for item in replay if item["path"] not in startup_paths]

    groups = {
        "pregame-backgrounds": {
            "files": backgrounds,
            "repopulate": repopulate_directories(backgrounds),
            "probes": logical_probes(backgrounds),
        },
        "replay": {
            "files": replay_delta,
            "repopulate": repopulate_directories(replay_delta),
            "probes": [],
        },
        "replay-grass-actor": {
            "files": grass_actor,
            "repopulate": repopulate_directories(grass_actor),
            "probes": logical_probes(grass_actor),
        },
        "replay-unit-151": {
            "files": unit_151,
            "repopulate": repopulate_directories(unit_151),
            "probes": logical_probes(unit_151),
        },
        "session-gui": {
            "files": session_gui,
            "repopulate": repopulate_directories(session_gui),
            "probes": logical_probes(session_gui),
        },
        "gamesetup": {
            "files": gamesetup,
            "repopulate": repopulate_directories(gamesetup),
            "probes": logical_probes(gamesetup),
        },
        "summary": {
            "files": summary,
            "repopulate": repopulate_directories(summary),
            "probes": logical_probes(summary),
        },
        "scene-art": {
            "files": scene_art,
            "repopulate": repopulate_directories(scene_art),
            "probes": logical_probes(scene_art),
        },
        "mainland-art": {
            "files": mainland,
            "repopulate": repopulate_directories(mainland),
            "probes": logical_probes(mainland),
        },
    }
    all_paths = {
        item["path"]
        for item in startup
        + backgrounds
        + replay_delta
        + grass_actor
        + unit_151
        + session_gui
        + gamesetup
        + summary
        + scene_art
        + mainland
    } | menu_dirs | replay_dirs
    index: dict[str, Any] = {
        "format": 1,
        "generatedBy": "spikes/20-arquitectura-assets/gen_assets_http.py",
        "base": "assets",
        "dirs": parent_directories(all_paths),
        "startup": startup,
        "groups": groups,
        "profiles": {
            "replay": ["replay", "replay-grass-actor", "replay-unit-151"],
            # Only the runs that open page_session.xml pay for its closure.
            "session": ["session-gui", "scene-art"],
            # A match started from «Single-player» needs the setup page, the
            # session page it hands over to, and the whole Mainland simulation
            # closure the replay group already measures.
            "gamesetup": [
                "gamesetup",
                "replay",
                "replay-grass-actor",
                "replay-unit-151",
                "session-gui",
                # A match that can be started is a match that can be closed.
                "summary",
                # The art of every scene that path walks through.
                "scene-art",
                "mainland-art",
                # The main menu picks its background at random from all fifteen,
                # so a run that only serves the ones a previous run happened to
                # ask for shows a magenta screen roughly eleven times out of
                # fifteen. This group was born in spike 20 as the late-load
                # demonstration and never belonged to a profile; the menu is a
                # scene like any other and this is its art.
                "pregame-backgrounds",
            ],
        },
    }
    canonical = json.dumps(index, ensure_ascii=False, sort_keys=True).encode()
    index["revision"] = hashlib.sha256(canonical).hexdigest()

    args.bin.mkdir(parents=True, exist_ok=True)
    output = args.bin / "asset-index.json"
    output.write_text(
        json.dumps(index, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )

    mib = lambda values: sum(item["size"] for item in values) / 1048576
    print(f"servable tree: {created} links created, {reused} reused")
    print(f"index: {output} (revision {index['revision'][:16]})")
    print(f"  startup             {len(startup):5} files  {mib(startup):7.2f} MiB")
    print(f"  pregame-backgrounds {len(backgrounds):5} files  {mib(backgrounds):7.2f} MiB")
    print(f"  replay delta        {len(replay_delta):5} files  {mib(replay_delta):7.2f} MiB")
    print(f"  replay grass actor  {len(grass_actor):5} files  {mib(grass_actor):7.2f} MiB")
    print(f"  replay unit 151     {len(unit_151):5} files  {mib(unit_151):7.2f} MiB")
    print(f"  session gui         {len(session_gui):5} files  {mib(session_gui):7.2f} MiB")
    print(f"  gamesetup           {len(gamesetup):5} files  {mib(gamesetup):7.2f} MiB")
    print(f"  summary             {len(summary):5} files  {mib(summary):7.2f} MiB")
    print(f"  scene art           {len(scene_art):5} files  {mib(scene_art):7.2f} MiB")
    print(f"  Mainland art       {len(mainland):5} files  {mib(mainland):7.2f} MiB")
    print(f"  directories         {len(index['dirs']):5}")
    absent = sorted(set(menu_absent + replay_absent))
    if absent:
        print("  expected non-assets  " + ", ".join(absent))


if __name__ == "__main__":
    main()
