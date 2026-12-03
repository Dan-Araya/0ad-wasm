# Guía de reproducibilidad — Spike 24B

Camino feliz para abrir la página de sesión real del mod `public` sobre la
sesión controlada, seleccionar la unidad con un clic y ordenarla por el flujo
propio del mod, sin que C++ elija nada.

## 1. Estado esperado

```sh
cd $WRAPPER
git -C 0ad branch --show-current       # wasm-port
git -C 0ad rev-list --count main..wasm-port  # 74
git -C 0ad status --short              # vacío
find 0ad-patches -maxdepth 1 -name '*.patch' | wc -l  # 74
```

Prerrequisitos: emsdk 4.0.10, Node 22, ImageMagick, Chrome con WebGL2, el
binario nativo `0ad/binaries/system/pyrogenesis` y todos los artefactos de las
guías anteriores (`sm_full.a`, libxml2, ICU, overlay visual, unidad 151).

## 2. Traer los tres objetos LFS medidos

`MouseEventMask.cpp` no dibuja con estas texturas: las descomprime en CPU y usa
su canal alfa como forma clicable. Sin la primera, asignar `mouse_event_mask`
desde JS lanza y mata el `init()` de la página de sesión.

```sh
cd 0ad
git lfs pull --include=binaries/data/mods/public/art/textures/ui/session/minimap-diplomacy-on.png,binaries/data/mods/public/art/textures/ui/session/minimap-idle.png,binaries/data/mods/public/art/textures/ui/session/minimap-player-flare.png --exclude=
```

No usar `git lfs pull` sin `--include`: el arte de sesión son 1.273 objetos y
el spike solo necesita estos tres.

## 3. Generar el overlay de la sesión

```sh
cd $WRAPPER
bash wasm-libs/gen_session_assets.sh   # 188 ficheros de texto (gui/session, maps, hotkeys/spec)
bash wasm-libs/gen_session_cache.sh    # 3 .cached.dds DXT5 sin mipmaps
```

Salida esperada:

```text
Session GUI overlay generated (188 files)
...
  minimap-diplomacy-on.png.cached.dds 16512 bytes
```

`git -C 0ad status --short` debe seguir vacío: el smudge de LFS no es un cambio
versionado.

## 4. Índice HTTP y build visual

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

Exigir la línea `session gui   198 files   0.62 MiB`. El grupo `session-gui`
vive en su propio perfil (`session`), que el cargador solo pide cuando la línea
de comandos trae `-session-gui`; las puertas 200/501 no pagan por él.

```sh
cd build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
```

Los dos miembros host de `sm_full.a` y los 42 símbolos de curl/enet/sodium son
warnings conocidos.

## 5. Chrome y puerta 24B

Terminal 1:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2 (perfil limpio por corrida; el índice cambia de revisión y con él la
Cache Storage):

```sh
rm -rf /tmp/0ad-spike24b-profile
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/0ad-spike24b-profile --no-first-run \
  --window-size=1280,1100 --use-angle=swiftshader-webgl \
  http://127.0.0.1:8095/index.html
curl -s http://127.0.0.1:9333/json/list
```

Con el `id` del target `page`, **desde la raíz del wrapper** (el driver lee el
oráculo del Spike 23 con ruta relativa):

```sh
cd $WRAPPER
node spikes/24b-seleccion-sesion/cdp-spike24b.mjs TARGET_ID spikes/24b-seleccion-sesion
```

Esperado:

```text
SPIKE 24B BROWSER GATE OK
session closure: 198 files, 647358 bytes
selection by gesture: entity 151 at SDL pixel 466,354
order from the mod: cmd 1 {"type":"walk","entities":[151],...,"formation":"special/formations/box"}
```

El driver navega con `-replay=verify_commands.txt -command-probe -session-gui`,
espera la barrera del turno 50, hace clic izquierdo sobre la unidad, exige que
`g_Selection` devuelva `[151]`, hace clic derecho sobre el píxel congelado del
destino y exige exactamente un comando, movimiento y 60 hashes. Sobreescribe
`spike24b-commands.txt`, `spike24b-evidence.json` y las tres PNG.

Dos detalles del arnés que conviene entender antes de tocarlo:

- **Píxeles SDL, no CDP.** Las coordenadas congeladas —(466, 354) para la
  unidad y (717, 445) para el destino— están en el espacio que reporta el
  motor. Entre la coordenada de página de CDP y la que entrega el port SDL2 hay
  el desplazamiento del canvas (`rect.left`), que la maquetación todavía mueve
  después de cargar: si aparece la barra de desplazamiento, el canvas centrado
  se corre media barra. El driver lo **mide** con clics izquierdos inofensivos
  sobre la misma unidad y solo dispara el clic derecho —irreversible— cuando el
  observador del motor reporta exactamente el píxel pedido.
- **Todo clic lleva su `mouseMoved` delante.** El port SDL2 entrega la última
  posición conocida del ratón, no la que trae el evento de botón: sin el
  movimiento previo se hace clic a ciegas, donde quedara el cursor.
- **El gesto decide, el motor solo informa.** `-session-gui` no registra el
  handler nativo del Spike 23. La entidad ordenada sale de
  `Engine.PickEntityAtPoint` → `g_Selection` y la orden de
  `unit_actions.js["move"].execute` → `Engine.PostNetworkCommand`. C++ envuelve
  la tabla `g_UnitActions` del propio mod para leer lo que decidió (las
  funciones `Engine.*` se registran `JSPROP_READONLY | JSPROP_PERMANENT` y no
  se pueden envolver) y delega siempre en la original.

## 6. Replay visual en Node

Regenerar el índice después de capturar: su revisión contiene el hash del
replay nuevo.

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
cd build-premake-wasm/visual/bin
node pyrogenesis.js -replay=spike24b_commands.txt -norender
node pyrogenesis.js -replay=spike23_commands.txt -norender
node pyrogenesis.js -replay=verify_commands.txt -norender
node pyrogenesis.js -replay=verify2_commands.txt -norender
```

Esperado: 60, 60, 200 y 501 hashes ok, cero mismatches.

## 7. Replay nativo (el cruce obligatorio)

```sh
mkdir -p /tmp/spike24b-native-data/0ad/mods /tmp/spike24b-native-cache \
  /tmp/spike24b-native-config /tmp/spike24b-native-state/0ad/log

cd 0ad
XDG_DATA_HOME=/tmp/spike24b-native-data \
XDG_CACHE_HOME=/tmp/spike24b-native-cache \
XDG_CONFIG_HOME=/tmp/spike24b-native-config \
XDG_STATE_HOME=/tmp/spike24b-native-state \
./binaries/system/pyrogenesis \
  -replay=$WRAPPER/spikes/24b-seleccion-sesion/spike24b-commands.txt
```

Exigir 60 líneas `hash ok` y cero `hash MISMATCH`. El reproductor nativo no usa
el mismatch como código de salida: el conteo es parte de la puerta.

## 8. Headless canónico

`build_engine.sh` empaqueta el replay nuevo bajo `/spike24b_commands.txt`. Tras
tocar `CLogger.cpp` y `ProfileViewer.cpp` hay que invalidar sus objetos: el
build es incremental por existencia.

```sh
cd $WRAPPER
rm -f wasm-libs/obj-full/ps_CLogger.o wasm-libs/obj-full/ps_ProfileViewer.o
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh spike24b_commands.txt 60
```

Esperado: `REGRESSION OK (60/60)`.

## 9. Regresiones obligatorias

```sh
bash wasm-libs/verify.sh                          # 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501 # 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60  # 60/60
```

Y, con un Chrome limpio por corrida, las puertas visuales anteriores:

```sh
node spikes/24-unidad-animada/cdp-spike24a.mjs TARGET_ID /tmp/regress24a
node spikes/22-camera-frame/cdp-spike22.mjs   TARGET_ID /tmp/regress22
```

## 10. Qué prueba el resultado

| Afirmación | Evidencia |
|---|---|
| La página de sesión real abre sobre la sesión viva | `SPIKE: switched to page_session.xml (1 page(s) on the stack)` |
| El gesto elige la entidad, no C++ | `session selection is now [151]`; sin `-session-gui` el handler nativo ni se registra |
| La orden nace en el mod | el comando grabado trae `"formation":"special/formations/box"` (el default de `g_AutoFormation`) y no el marcador `spike23` que construía el arnés |
| La GUI de sesión es inerte para la simulación | los 50 hashes anteriores a la orden son byte a byte los del oráculo del Spike 23; el primero que cambia es el turno 51, el de ejecución |
| El comando cruza arquitecturas | el binario nativo x86_64 reproduce los 60 hashes del replay grabado en el navegador |

El encabezado `start` del replay solo difiere del Spike 23 en `timestamp`
(reloj de pared de la grabación); todos los atributos que alimentan la
simulación son idénticos.

## Troubleshooting

| Síntoma | Causa probable | Acción |
|---|---|---|
| `WASM asset startup failed: ... Failed to fetch` | el servidor de pruebas de Python se quedó corto con ~3.000 peticiones | reintentar; la Cache Storage conserva lo ya bajado |
| `no candidate pixel selected an entity` | la cámara enmarca en otro sitio | leer `entity 151 projects to X Y` en el log y congelar ese `SELECTION_PIXEL` |
| `the order click landed on SDL pixel …` | la maquetación movió el canvas entre la calibración y la orden | el driver relee el rect en cada clic; comprobar que ninguna captura de pantalla queda entre medias |
| `could not calibrate the CDP to SDL canvas offset` | la maquetación de la página movió el canvas entre clics | ampliar los intentos o fijar el ancho del canvas en `index.html` |
| `the session GUI perturbed the simulation` | algo de la GUI escribió en estado serializado | comparar hash a hash contra el Spike 23 y aislar el componente |
| `Could not create shape for: texture:session/...` | falta el `.cached.dds` de esa máscara | correr `gen_session_cache.sh` tras el pull selectivo |
| Miles de `CTextRenderer::Printf vswprintf failed` | binario anterior al fix de `%hs` | reconstruir; `CLogger` dibuja en pantalla cada error de la sesión |
| El motor asserta en `ShaderTechnique.cpp:81` | falta `shaders/effects/minimap_los.xml` | regenerar el índice: el grupo `session-gui` incluye los efectos del minimapa del mod base |
