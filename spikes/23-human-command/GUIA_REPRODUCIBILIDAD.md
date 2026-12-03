# Guía de reproducibilidad — Spike 23

Camino feliz para capturar y verificar una orden humana sincronizada.

## 1. Estado esperado

```sh
cd $WRAPPER
git -C 0ad branch --show-current
git -C 0ad rev-list --count main..wasm-port
git -C 0ad status --short
```

Esperado: `wasm-port`, 70 commits y worktree interno limpio. Prerrequisitos:
emsdk 4.0.10, Node 22, Chrome con WebGL2 y los artefactos descritos en la guía
del Spike 22.

## 2. Generar el perfil HTTP

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

El perfil replay precarga ahora 2.796 archivos: el único incremento es
`/spike23_commands.txt`, el tercer replay versionado. El visual sigue sin
`.data`.

## 3. Build visual

```sh
cd build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
```

Esperado: dos miembros host ignorados de `sm_full.a` y los 42 undefined
`curl`/`enet`/`sodium` conocidos; ningún símbolo adicional.

## 4. Chrome y captura

Servir:

```sh
cd build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Abrir Chrome:

```sh
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/0ad-spike23-profile --no-first-run \
  --window-size=1280,1100 --use-angle=swiftshader-webgl \
  http://127.0.0.1:8095/index.html
```

Obtener el target `page`:

```sh
curl -s http://127.0.0.1:9333/json/list
```

Ejecutar el gate:

```sh
node spikes/23-human-command/cdp-spike23.mjs \
  TARGET_ID spikes/23-human-command
```

Esperado:

```text
SPIKE 23 BROWSER GATE OK
human command replay turn: 50
replay sha256: ...
evidence: spikes/23-human-command/spike23-evidence.json
```

El driver navega con `-replay=verify_commands.txt -command-probe`, espera la
barrera del turno 50, calcula el rect real del canvas, hace un clic derecho,
exige publicación en ejecución 51, movimiento, 60 hashes y un solo comando.
Después lee el replay directamente de MEMFS y lo preserva en el wrapper.

## 5. Replay visual en Node

Regenerar el índice después de capturar, porque su revisión contiene el hash
del replay:

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
cd build-premake-wasm/visual/bin
node pyrogenesis.js -replay=spike23_commands.txt -norender
```

Esperado:

```text
Replay complete: 60 hashes ok, 0 mismatches
```

## 6. Replay nativo

El binario nativo escribe perfiles bajo XDG. Usar raíces temporales explícitas
evita contaminar el perfil del usuario y garantiza un directorio escribible:

```sh
mkdir -p /tmp/spike23-native-data/0ad/mods \
  /tmp/spike23-native-cache /tmp/spike23-native-config \
  /tmp/spike23-native-state/0ad/log

cd 0ad
XDG_DATA_HOME=/tmp/spike23-native-data \
XDG_CACHE_HOME=/tmp/spike23-native-cache \
XDG_CONFIG_HOME=/tmp/spike23-native-config \
XDG_STATE_HOME=/tmp/spike23-native-state \
./binaries/system/pyrogenesis \
  -replay=$WRAPPER/spikes/23-human-command/spike23-commands.txt
```

Exigir 60 líneas `hash ok` y cero `hash MISMATCH`. El reproductor nativo no
usa el mismatch como exit code, por lo que el conteo es parte de la puerta.

## 7. Headless canónico

`build_engine.sh` empaqueta el replay bajo `/spike23_commands.txt` sin tocar
los goldens:

```sh
cd $WRAPPER
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh spike23_commands.txt 60
```

Esperado: `REGRESSION OK (60/60)`.

## 8. Regresiones obligatorias

```sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501

cd build-premake-wasm/visual/bin
node pyrogenesis.js -replay=verify_commands.txt -norender
node pyrogenesis.js -replay=verify2_commands.txt -norender
```

Esperado: 200/200 y 501/501 en ambos ejecutables WASM.

Con Chrome aún abierto, la puerta del Spike 22 debe seguir pasando:

```sh
node spikes/22-camera-frame/cdp-spike22.mjs \
  TARGET_ID /tmp/spike23-camera-regression
```

## 9. Oráculos finales

```sh
node --check spikes/23-human-command/cdp-spike23.mjs
git diff --check
git -C 0ad diff --check
git -C 0ad rev-list --count main..wasm-port
find 0ad-patches -maxdepth 1 -name '*.patch' | wc -l
```

Esperado: 70 commits internos, 70 parches, sin errores de sintaxis/formato.

## Troubleshooting

| Síntoma | Causa probable | Acción |
|---|---|---|
| El gate queda esperando el turno 50 | mapa/renderer aún cargando o excepción previa | revisar las últimas líneas `SPIKE:`/`FATAL:` del driver |
| El clic se ignora por distancia | punto demasiado cerca del foco | mantener el 70%/58% del rect o elegir otro punto del terreno |
| Nativo diverge antes del comando | se alteraron `PlayerData[].AI` u otros atributos | conservar el header Mainland original; ver bitácora P3 |
| `Profiler2.cpp` aserta al terminar nativo | `XDG_STATE_HOME` no escribible | crear y pasar `/tmp/spike23-native-state` |
| Node no encuentra el replay | índice/bundle anterior a la captura | regenerar assets; reconstruir headless |
| La unidad no aparece | actor fuera del perfil | reserva conocida; validar movimiento por posición/hash |
