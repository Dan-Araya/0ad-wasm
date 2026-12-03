#!/bin/bash
# Spike 25 — assets del camino «Single-player» → partida del mod `public`.
#
# Copia al overlay visual (wasm-libs/visual-assets/) el cierre de ficheros de
# texto que exigen las dos páginas del camino:
#
#   data/mods/public/gui/page_gamesetup.xml  la página de configuración
#   data/mods/public/gui/gamesetup/          <script directory="gui/gamesetup/">
#                                            y sus catorce subdirectorios de
#                                            scripts, más los XML incluidos de
#                                            Pages/{LoadingPage,GameSetupPage,
#                                            AIConfigPage,MapBrowserPage}
#   data/mods/public/gamesettings/           <script directory="gamesettings/">
#                                            y gamesettings/attributes/ — ojo:
#                                            cuelgan de la raíz del mod, no de
#                                            gui/
#   data/mods/public/gui/page_loading.xml    la pantalla de carga
#   data/mods/public/gui/loading/            su árbol de scripts
#   data/mods/public/gui/reference/tips/     los consejos que dibuja la
#                                            pantalla de carga; tipfiles.json
#                                            elige los .txt por nombre, así
#                                            que va el directorio entero
#   data/mods/public/gui/text/quotes.txt     QuoteDisplay.js lo lee entero al
#                                            abrir la pantalla de carga
#   data/mods/public/maps/random/*.json      los metadatos que el desplegable
#                                            de mapas lee para listar y
#                                            filtrar el catálogo aleatorio
#
# `gui/common/` (entero) lo copia gen_pregame_assets.sh y `gui/maps/` lo copia
# gen_session_assets.sh; `simulation/data/{settings,civs}` y `simulation/ai/`
# ya viajan en el bundle headless.
#
# Se copian directorios completos y no un cierre por fichero a propósito, por
# la misma razón que en gen_session_assets.sh: <script directory="..."> carga
# todo el directorio, así que una lista fichero a fichero se rompería en
# silencio en cuanto upstream añada un .js.
#
# De maps/ sólo entran los .json del catálogo aleatorio. Los generadores
# (maps/random/*.js, 1,0 MiB) sólo hacen falta para el mapa que se juegue —
# mainland.js ya viaja en el grupo `replay` — y los catálogos de escenarios y
# escaramuzas (26 MiB y 66 MiB de .xml con terreno prehecho) sólo se leen si
# se cambia el tipo de mapa en el desplegable: quedan fuera del alcance.
#
# Aquí no hay ni un binario. Las previsualizaciones de mapa y los emblemas de
# civilización son harina de otro costal (Git LFS + conversión a DDS) y quedan
# fuera: sin ellos el CTextureManager sirve su textura de reemplazo y registra
# el fallo una vez, que es la misma reserva declarada del spike 24B.
#
# Idempotente: se puede ejecutar tantas veces como haga falta.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODS="$ROOT/0ad/binaries/data/mods"
OVERLAY="$ROOT/wasm-libs/visual-assets"

DEST_PUBLIC="$OVERLAY/data/mods/public"
DEST_GUI="$DEST_PUBLIC/gui"
DEST_MAPS="$DEST_PUBLIC/maps/random"

mkdir -p "$DEST_GUI" "$DEST_MAPS"

cp "$MODS/public/gui/page_gamesetup.xml" "$DEST_GUI/"
cp "$MODS/public/gui/page_loading.xml" "$DEST_GUI/"

for directory in gamesetup loading; do
	rm -rf "${DEST_GUI:?}/$directory"
	cp -r "$MODS/public/gui/$directory" "$DEST_GUI/$directory"
done

# De gui/reference/ sólo tips/: las páginas de referencia (árbol de
# estructuras, resumen de civilizaciones) no entran en el alcance.
rm -rf "$DEST_GUI/reference"
mkdir -p "$DEST_GUI/reference"
cp -r "$MODS/public/gui/reference/tips" "$DEST_GUI/reference/tips"

rm -rf "${DEST_PUBLIC:?}/gamesettings"
cp -r "$MODS/public/gamesettings" "$DEST_PUBLIC/gamesettings"

mkdir -p "$DEST_GUI/text"
cp "$MODS/public/gui/text/quotes.txt" "$DEST_GUI/text/"

# Los ajustes de partida de arranque, por el mecanismo del propio juego.
#
# `g_MapTypes` (gui/common/settings.js) marca «skirmish» como tipo por defecto,
# y su catálogo son 66 MiB de .xml con terreno prehecho que este cierre deja
# fuera. Sin un solo mapa de ese tipo, MapFilter.checkMapTypeChange llama a
# prepareForDropdown([]) y lee `.Name` de un objeto vacío: init() lanza y la
# página muere antes de dibujarse (bitácora P2).
#
# En vez de pagar el catálogo o de tocar el mod, se aprovecha lo que el juego
# ya hace: `persistmatchsettings = true` en default.cfg, así que gamesetup
# restaura los ajustes de la última partida desde config/matchsettings.json.
# Ese fichero se sirve en la capa de sólo lectura del VFS
# (paths.RData()/config/, GameSetup.cpp:224), donde el juego nunca escribe: al
# pulsar «Start Game!» guarda su copia en la capa de usuario, de mayor
# prioridad, sin tocar ésta.
#
# Su contenido no se inventa: sale de la cabecera `start` del golden Mainland,
# de modo que la partida que arranca desde el menú son exactamente los ajustes
# del oráculo congelado —mismo mapa, misma semilla, mismas dos civilizaciones—
# y por tanto el mismo cierre de assets que el grupo `replay` ya mide.
mkdir -p "$OVERLAY/data/config"
python3 - "$ROOT/wasm-libs/hash-comparison/verify_commands.txt" \
	"$OVERLAY/data/config/matchsettings.json" <<'PYTHON'
import json
import sys

replay, destination = sys.argv[1], sys.argv[2]
with open(replay, encoding="utf-8") as handle:
    header = handle.readline()
if not header.startswith("start "):
    raise SystemExit(f"FATAL: {replay} no empieza por 'start'")
attributes = json.loads(header[len("start "):])

# Sólo lo que GameSettings.fromInitAttributes sabe leer; matchID y timestamp
# pertenecen a la grabación, no a la configuración.
persisted = {
    key: attributes[key]
    for key in ("settings", "map", "mapType", "script", "gameSpeed")
    if key in attributes
}
# El filtro del desplegable: sin él MapFilter elegiría el suyo por defecto.
persisted["guiData"] = {"mapFilter": {"filter": "default"}}

with open(destination, "w", encoding="utf-8") as handle:
    json.dump({
        "attributes": persisted,
        "engine_info": {
            "engine_version": attributes["engine_serialization_version"],
            "engine_serialization_version": attributes["engine_serialization_version"],
            "mods": attributes["mods"],
        },
    }, handle, indent="\t", ensure_ascii=False)
print(f"  matchsettings.json: {persisted['map']} ({persisted['mapType']}), "
      f"{len(persisted['settings']['PlayerData'])} jugadores")
PYTHON

# El catálogo aleatorio: sólo metadatos, nunca los generadores.
find "$DEST_MAPS" -maxdepth 1 -name '*.json' -delete
cp "$MODS/public/maps/random/"*.json "$DEST_MAPS/"

# Ningún puntero de Git LFS puede colarse en el overlay: el motor lo leería
# como si fuera el fichero real.
if grep -rlq "^version https://git-lfs" \
	"$DEST_GUI/gamesetup" "$DEST_GUI/loading" "$DEST_GUI/reference" \
	"$DEST_PUBLIC/gamesettings" "$DEST_GUI/page_gamesetup.xml" \
	"$DEST_GUI/page_loading.xml"; then
	echo "FATAL: hay punteros de Git LFS sin materializar en el overlay" >&2
	exit 1
fi

files=$(find "$DEST_GUI/gamesetup" "$DEST_GUI/loading" "$DEST_GUI/reference" \
	"$DEST_GUI/text" "$DEST_PUBLIC/gamesettings" -type f | wc -l)
maps=$(find "$DEST_MAPS" -maxdepth 1 -name '*.json' | wc -l)
echo "Gamesetup overlay generated ($((files + maps + 2)) files)"
