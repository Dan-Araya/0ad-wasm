#!/usr/bin/env python3
"""Build a local staged package from the measured Spike 34 reference."""

import hashlib
import json
import re
import shutil
import sys
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
REFERENCE = "6129c5db1aac1d37c97e10bffed6869674bb3a1567b2a48e7653972a6808318b"
PUBLIC = "/data/mods/public/"
EARLY_PREFIXES = (
    "art/terrains/", "art/textures/terrain/alphamaps/", "art/textures/ui/global/", "art/textures/ui/pregame/",
    "art/textures/ui/session/icons/mappreview/", "art/textures/ui/session/icons/resources/",
    "art/textures/ui/session/portraits/emblems/", "gui/pregame/", "gui/maps/", "shaders/",
    "simulation/data/", "simulation/templates/special/players/",
)
SETUP_LATER = (
    "gui/loading/", "gui/reference/tips/", "simulation/templates/",
)
SETUP_LATER_FILES = {"gui/page_loading.xml", "gui/text/quotes.txt"}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"Expected a single occurrence of {old!r} in the reference package")
    return text.replace(old, new, 1)


def logical_path(path):
    parts = PurePosixPath(path).parts
    if parts[1:3] == ("data", "mods"):
        return PurePosixPath(*parts[4:]).as_posix()
    if parts[1:3] in (("data", "config"), ("data", "l10n")):
        return PurePosixPath(*parts[2:]).as_posix()
    raise ValueError(f"Late path needs explicit VFS mapping: {path}")


def variants(source, early, later):
    def entry(path):
        return source / "assets" / path.lstrip("/")

    bg_prefix = PUBLIC + "gui/pregame/backgrounds/"
    backgrounds = {texture for path in early if path.startswith(bg_prefix) and path.endswith(".xml")
                   for image in ET.parse(entry(path)).iter("image")
                   if (texture := image.get("texture"))}
    assert len(backgrounds) == 14
    for texture in backgrounds:
        assert PUBLIC + "art/textures/ui/" + texture + ".cached.dds" in early, texture

    tip_prefix = PUBLIC + "gui/reference/tips/"
    tips = json.loads(entry(tip_prefix + "tipfiles.json").read_text())
    assert tip_prefix + "tipfiles.json" in later
    assert any(category["loadingScreenOccurrence_SP"] > 0 for category in tips)
    unavailable = []
    for category in tips:
        for tip in category["files"]:
            assert tip_prefix + "texts/" + tip["textFile"] in later, tip
            for image in tip["imageFiles"]:
                if PUBLIC + "art/textures/ui/tips/" + image + ".cached.dds" not in later:
                    assert category["loadingScreenOccurrence_SP"] == 0, image
                    unavailable.append(image)
    return {"fondos": sorted(backgrounds), "consejos": tips, "imagenes_multijugador_ausentes": unavailable}


def stage(source):
    index_path = source / "asset-index.json"
    index = json.loads(index_path.read_text())
    if index.pop("revision") != REFERENCE:
        raise ValueError("Se requiere la revisión de referencia de Spike 34")
    profiles = index["profiles"]
    original = {item["path"]: item for item in index["startup"]}
    for name in dict.fromkeys(profiles["session"] + profiles["gamesetup"]):
        original.update((item["path"], item) for item in index["groups"][name]["files"])

    menu = {item["path"] for item in index["startup"]}
    setup = {item["path"] for item in index["groups"]["gamesetup"]["files"]
             if not logical_path(item["path"]).startswith(SETUP_LATER)
             and logical_path(item["path"]) not in SETUP_LATER_FILES}
    mounts = {}
    for directory in index["dirs"]:
        parts = PurePosixPath(directory).parts
        if parts[1:3] == ("data", "mods") and len(parts) > 4:
            mounts.setdefault(PurePosixPath(*parts[4:]), set()).add(parts[3])

    for path in original:
        if not path.startswith(("/data/mods/", "/data/config/", "/data/l10n/")):
            setup.add(path)
        if path.startswith("/data/mods/"):
            logical = logical_path(path)
            # RepopulateDirectory refreshes the highest-priority physical mount.
            # Keep lower-priority files that share their directory with public.
            if path.startswith("/data/mods/mod/") and len(mounts[PurePosixPath(logical).parent]) > 1:
                setup.add(path)
            if (logical.startswith(EARLY_PREFIXES) or logical == "simulation/templates/template_player.xml"
                    or re.fullmatch(r"simulation/ai/[^/]+/data\.json", logical)):
                setup.add(path)
            if logical.startswith(("art/textures/ui/pregame/", "gui/pregame/")):
                menu.add(path)

    early = {path: item for path, item in original.items() if path in menu | setup}
    later = {path: item for path, item in original.items() if path not in early}
    probes = sorted({logical_path(path) for path in later})
    report = variants(source, early, later)
    report["etapas"] = {"menu": sorted(menu), "configuracion": sorted(early.keys() - menu),
                        "partida": sorted(later)}

    index.update(
        generatedBy="spikes/36-arranque-diferido/preparar.py",
        startup=list(early.values()),
        profiles={"gamesetup": [], "session": []},
        groups={
            "mainland-match": {
                "files": list(later.values()),
                "repopulate": sorted({str(PurePosixPath(path).parent) + "/" for path in probes}),
                "probes": probes,
            }
        },
    )
    index["revision"] = digest(json.dumps(index, ensure_ascii=False, sort_keys=True).encode())
    return index, report


def main():
    source, target = (Path(value).resolve() for value in sys.argv[1:])
    index, report = stage(source)
    glue_name = "pyrogenesis-corregido.js"
    glue = (source / glue_name).read_text()
    glue = replace_once(glue, "++stats.files}catch(error)", """
const processed = ++stats.files + stats.failures.length;
if (processed % 40 === 0 || processed === entries.length)
  Module["onAssetProgress"]?.(stats.label, processed, entries.length);
}catch(error)""")
    glue = replace_once(glue, "promise.finally(()=>wasmAssetGroupPromises.delete(name));",
                        """const clearPending = () => wasmAssetGroupPromises.delete(name);
promise.then(clearPending, clearPending);""")
    glue = replace_once(glue, "if(stats.failures.length)throw new Error",
                        'Module["onAssetAttempt"]?.(stats);if(stats.failures.length)throw new Error')
    glue = replace_once(glue, "const stats=await wasmDownloadEntries(index,group.files,",
                        """const missing = group.files.filter(entry => !FS.analyzePath(entry.path).exists);
const stats=await wasmDownloadEntries(index,missing,""")
    html = (source / "index.html").read_text()
    html = replace_once(html, f'<script src="{glue_name}"></script>',
                        f'<script src="arranque.js"></script>\n<script src="{glue_name}"></script>')
    target.mkdir()
    (target / "assets").symlink_to(source / "assets", target_is_directory=True)
    shutil.copyfile(source / "pyrogenesis-corregido.wasm", target / "pyrogenesis-corregido.wasm")
    shutil.copyfile(HERE / "arranque.js", target / "arranque.js")
    (target / "index.html").write_text(html)
    (target / glue_name).write_text(glue)
    (target / "asset-index.json").write_text(json.dumps(index, ensure_ascii=False, sort_keys=True,
                                                      separators=(",", ":")) + "\n")
    target.with_suffix(".etapas.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
