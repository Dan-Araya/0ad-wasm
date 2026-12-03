# Guía de reproducibilidad — Spike 25

Camino feliz para iniciar una partida desde el menú principal real del mod
`public` —«Single-player» → «Matches» → «Start Game!»— y quedarse en una sesión
jugable en la que la unidad se selecciona y se ordena con gestos del ratón.

Nada de esto lo decide C++: el motor sólo abre el menú, drena la cola del
cargador cuando el mod le pide una partida, y publica dónde ha dibujado el mod
los objetos que el arnés va a pulsar.

## 1. Estado esperado

```sh
cd $WRAPPER
git -C 0ad branch --show-current       # wasm-port
git -C 0ad rev-list --count main..wasm-port  # 77
git -C 0ad status --short              # vacío
find 0ad-patches -maxdepth 1 -name '*.patch' | wc -l  # 77
```

Prerrequisitos: emsdk 4.0.10, Node 22, ImageMagick, Chrome con WebGL2, el
binario nativo `0ad/binaries/system/pyrogenesis` y todos los artefactos de las
guías anteriores (`sm_full.a`, libxml2, ICU, overlay visual, unidad 151, GUI de
sesión).

Este spike **no** amplía el pull de Git LFS. Los tres objetos del spike 24B
siguen siendo los únicos necesarios.

## 2. Medir el cierre antes de servirlo (fase A)

```sh
python3 spikes/25-partida-single-player/mide_cierre_gamesetup.py \
  --json spikes/25-partida-single-player/spike25-cierre.json
```

Sigue `<include>` y `<script directory>` recursivos desde
`gui/page_gamesetup.xml` y `gui/page_loading.xml`, añade los directorios que el
JS lee por nombre, y compara todo contra `asset-index.json`. Salida esperada:

```text
CIERRE A SERVIR                                   409      387,477
```

409 ficheros y 378 KiB: la mitad en bytes del grupo `session-gui`. Los
catálogos de escaramuza (66 MiB) y escenario (26 MiB) quedan fuera y el script
los lista aparte para que la decisión sea explícita.

**El detector de assets ausentes del spike 20 no sirve aquí.**
`index-faltantes.html` envuelve `FS.stat/open/readdir` y anota los ENOENT, pero
el VFS de 0 A.D. construye su índice de directorios al montar: una ruta que
nunca se sirvió no genera ENOENT, sino un `CCacheLoader failed to find archived
or source file` en el log del motor. Sirve para confirmar que el gesto llega
(`cdp-fase-a.mjs`), no para cerrar la lista.

## 3. Generar el overlay y el índice HTTP

```sh
bash wasm-libs/gen_gamesetup_assets.sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

Salida esperada:

```text
  matchsettings.json: maps/random/mainland (random), 2 jugadores
Gamesetup overlay generated (361 files)
...
  gamesetup             395 files     0.42 MiB
```

Dos cosas que conviene entender antes de tocar el generador:

- **`config/matchsettings.json` no es un atajo, es el mecanismo del juego.**
  `g_MapTypes` marca «skirmish» como tipo por defecto y su catálogo está fuera
  del cierre; sin un solo mapa de ese tipo `init()` lanza y la página muere
  (bitácora P2). `persistmatchsettings = true` viene en `default.cfg`, así que
  gamesetup restaura los ajustes de la última partida. El fichero se sirve en
  la capa de sólo lectura del VFS (`paths.RData()/config/`, `GameSetup.cpp:224`),
  donde el juego nunca escribe.
- **Su contenido sale del golden.** El generador lee la cabecera `start` de
  `wasm-libs/hash-comparison/verify_commands.txt`, así que la partida que
  arranca desde el menú son exactamente los ajustes del oráculo congelado:
  Mainland, semilla 42, dos jugadores, iber y gaul. Ése es también el motivo de
  que su cierre de simulación ya esté servido por el grupo `replay`.

El perfil `gamesetup` arrastra `gamesetup`, `replay`, `replay-grass-actor`,
`replay-unit-151` y `session-gui`: 3.416 ficheros en total.

## 4. Build visual

```sh
cd build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
```

Los dos miembros host de `sm_full.a` y los 42 símbolos de curl/enet/sodium son
warnings conocidos.

## 5. Chrome y puerta 25

Terminal 1:

```sh
cd $WRAPPER
python3 spikes/25-partida-single-player/serve_assets.py 8095 build-premake-wasm/visual/bin
```

**No usar `python3 -m http.server`.** Su backlog de socket es 5 y las 3.416
peticiones del perfil `gamesetup` producen «Failed to fetch» a la primera
corrida (P7). `serve_assets.py` es el mismo handler con la cola en 256, que es
lo que permite arrancar con el perfil de Chrome limpio que exigen las guías.

Terminal 2:

```sh
rm -rf /tmp/0ad-spike25-profile
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/0ad-spike25-profile --no-first-run \
  --window-size=1280,1100 --use-angle=swiftshader-webgl \
  "http://127.0.0.1:8095/index.html?arg=-gamesetup&arg=-session-gui"
curl -s http://127.0.0.1:9333/json/list
```

Con el `id` del target `page`, desde la raíz del wrapper:

```sh
node spikes/25-partida-single-player/cdp-spike25.mjs TARGET_ID \
  spikes/25-partida-single-player
```

Esperado:

```text
SPIKE: gamesetup page ready; startGameButton {"left":860,...,"map":"maps/random/mainland","mapType":"random","players":2,"civs":"iber,gaul"}
SPIKE: live match started from the mod's gamesetup page
SPIKE: live match unit 151 of player 1 template units/iber/support_civilian projects to 303 424
SPIKE: session selection is now [151]
SPIKE: session command accepted current turn 16 execution turn 17 entity 151 ...
SPIKE 25 BROWSER GATE OK
```

El driver hace cinco gestos —cerrar el splashscreen, «Single-player»,
«Matches», «Start Game!», clic izquierdo sobre la unidad y clic derecho sobre
el destino— y escribe `spike25-evidence.json` y cinco PNG.

Tres detalles del arnés que conviene entender antes de tocarlo:

- **Ningún píxel de la partida está congelado.** El botón de arranque lo sitúa
  la propia página (`getComputedSize()`), y la unidad la sitúa el motor con
  `CCamera::GetScreenCoordinates`. Ambos llegan por el log.
- **Un píxel medido una sola vez caduca.** A diferencia del spike 23, esta
  partida corre en tiempo real desde que arranca: la ciudadana camina en
  cuanto la IA la manda a recolectar. El motor republica su proyección cada 30
  frames y el arnés pulsa siempre la última, reintentando hasta ocho veces
  (bitácora P6).
- **Todo clic lleva su `mouseMoved` delante**, por la razón del spike 24B: el
  port SDL2 entrega la última posición conocida del ratón, no la del evento de
  botón.

## 6. Regresiones obligatorias

`ps/Game.cpp` y `ps/Game.h` son compartidos con el headless, así que el build
canónico se reconstruye entero (el build es incremental por existencia de
objetos y el cambio es de cabecera):

```sh
cd $WRAPPER
rm -rf wasm-libs/obj-full
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh                          # 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501 # 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60  # 60/60
bash wasm-libs/verify.sh spike24b_commands.txt 60 # 60/60
```

Y, con un Chrome limpio por corrida, las puertas visuales anteriores:

```sh
node spikes/24-unidad-animada/cdp-spike24a.mjs    TARGET_ID /tmp/regress24a  # OK
node spikes/22-camera-frame/cdp-spike22.mjs       TARGET_ID /tmp/regress22   # OK
node spikes/24b-seleccion-sesion/cdp-spike24b.mjs TARGET_ID /tmp/regress24b  # falla, ver P8
```

Las tres se lanzan con sus propios argumentos, no con `-gamesetup`: el modo
nuevo es exclusivo con `-replay` y con `-norender`, y el motor lo rechaza en
`main()` antes de arrancar.

**La puerta del 24B falla, y no por este spike.** Su clic derecho cae en el
píxel SDL 710 en vez del congelado 717. Se comprobó guardando los cuatro
ficheros del spike con `git stash`, recompilando el visual desde `HEAD` y
corriendo la misma puerta: **falla igual con el binario anterior**. La causa es
la que su propio troubleshooting nombra —el desfase página→SDL se mueve con la
maquetación y el offset calibrado contra el píxel de la unidad caduca antes del
clic de la orden—, y arreglarla toca decisiones sobre el cuarto oráculo que
quedan fuera de este alcance. El determinismo está cubierto por la puerta
headless `verify.sh spike24b_commands.txt 60`, que sí pasa.

## 7. Qué prueba el resultado

| Afirmación | Evidencia |
|---|---|
| La partida nace en el menú, no en C++ | sin `-replay` no hay `ReplayStartGame`; el log `live match started` sale de `PS::Loader` completando la cola que encoló `Engine.StartGame` |
| La configuración es la del oráculo | `startGameButton {..."map":"maps/random/mainland","players":2,"civs":"iber,gaul"}` |
| La partida corre en tiempo real | el comando se acepta en el turno 16, no en una barrera fijada por C++ |
| El gesto elige la entidad | `session selection is now [151]`; la entidad sale de `Engine.PickEntityAtPoint` → `g_Selection` |
| La orden nace en el mod | `session action from the mod: {"action":"move",...}` viene de envolver `g_UnitActions`, y la ejecución la hace la original |
| La sesión es la real | el panel inferior identifica «Iltirse (Iberian Townsperson) — web_user» |

La unidad ordenada es la 151, la misma del spike 24A: mismo mapa y misma
semilla dan la misma ciudadana íbera, ahora alcanzada por el camino del
jugador en vez de por los atributos congelados de un replay.

## Troubleshooting

| Síntoma | Causa probable | Acción |
|---|---|---|
| `WASM asset startup failed: ... Failed to fetch` | el servidor de Python se queda corto con las 3.416 peticiones del perfil | reintentar sin borrar el perfil de Chrome: la Cache Storage conserva lo ya bajado |
| `TypeError: values.Name is undefined` en `MapFilter.js` | falta `config/matchsettings.json` y el tipo por defecto es un catálogo vacío | correr `gen_gamesetup_assets.sh` y regenerar el índice |
| `FATAL: -gamesetup is exclusive with -replay and -norender` | se mezclaron los dos modos | quitar `-replay`; el modo nuevo no reproduce nada |
| `ningún clic sobre la proyección seleccionó una entidad` | la unidad camina más rápido que los reintentos | subir el número de intentos o bajar `liveUnitReportCooldown` |
| La sesión abre pero no avanza ningún turno | falta el `g_Game->Update` del bucle | comprobar que `liveGameStarted` se puso a true |
| `CObjectManager::FindActorDef: Cannot find actor` | el cierre de arte sólo cubre la unidad 151 y el actor de hierba | reserva declarada: el resto de la escena usa la textura de reemplazo |

## 8. Comprobación de construcción y bajas

Desde la raíz, regenera el índice del build visual existente y sírvelo por
HTTP. Usa un perfil limpio de Chrome con WebGL2 para cargar la revisión del
índice y la configuración de partida de este build.

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
python3 spikes/25-partida-single-player/serve_assets.py 8095 \
    build-premake-wasm/visual/bin
```

Abre [el menú del build visual](http://127.0.0.1:8095/index.html?arg=-gamesetup&arg=-session-gui).
Una vez dibujado el menú, consulta en DevTools la revisión y los cuatro
filtros en el VFS, antes de pulsar «Start Game!».

```js
Module.wasmAssetStats.revision
Object.fromEntries(["preview", "foundation", "construction", "corpse"].map(name => [
    name,
    Module.ccall("WasmVfsFileExists", "number", ["string"],
        [`simulation/templates/special/filter/${name}.xml`])
]))
```

Los cuatro deben devolver `1`. En la revisión anterior `preview` y `corpse`
devolvían `0`.

1. Abre «Single-player» → «Matches» y comprueba que la partida sea Mainland
   Tiny con semilla 42, iberos frente a galos, Petra y dos jugadores.
2. Selecciona una trabajadora y elige **Etxe** en el panel. Coloca la casa
   en terreno libre dentro del territorio propio. En el lienzo de 1024×768
   de esta prueba, la trabajadora inicial estaba en `(303, 414)`, el botón
   en `(686, 626)` y el destino en `(820, 516)`. Verifica que haya cimientos
   y que el límite de población suba de 20 a 25 al terminar.
3. Pulsa `/` para seleccionar un guerrero ocioso y comprueba que se eligió
   el espadachín inicial. Guárdalo con `Ctrl+1` y envíalo con clic derecho
   al este, cerca de la base rival. En la prueba el clic en el minimapa fue
   `(156, 658)`. Pulsa `Esc` para deseleccionarlo y pulsa `1` al llegar para
   comprobar el grupo. Después de la baja, el grupo ya no debe seleccionarlo.
4. Puedes comprobar la simulación desde la consola del juego (`F9`) con
   consultas de solo lectura. `Engine.GuiInterfaceCall("GetEntityState", 155)`
   debe devolver `null` después de la muerte del espadachín. Consulta los
   últimos valores de `unitsLost.Unit` y `enemyUnitsKilled.Unit` en
   `Engine.GuiInterfaceCall("GetExtendedSimulationState").players[i].sequences`
   para el perdedor y el atacante respectivamente. En la consola de Chrome,
   busca `cmpOwnership is null` y `cmpPositionCorpse is null`. La corrida
   corregida debe terminar sin coincidencias.

Si falta el modelo de la casa, comprueba la entidad
`structures/iber/house` sin componente de cimientos y su salud completa
mediante `GetPlayerEntities` y `GetEntityState`. Registra las rutas de los
actores ausentes si falla la selección visual.

```sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
```

Los resultados esperados son `REGRESSION OK` con 200, 501, 60 y 60 hashes.
