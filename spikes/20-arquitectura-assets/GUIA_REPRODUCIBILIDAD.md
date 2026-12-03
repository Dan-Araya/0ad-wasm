# Guía de reproducibilidad — Spike 20

Reproduce el cierre de la arquitectura de assets: índice determinista, build
visual sin `.data`, carga tardía visible en el VFS, Cache Storage y replay.

## A. Prerrequisitos

- rama interna `0ad/wasm-port` en el parche 0060;
- emsdk 4.0.10 y Node 22;
- `sm_full.a`, libxml2 WASM, overlay visual e ICU ya generados;
- Chrome con CDP disponible;
- manifiestos versionados de las fases A:
  `spike20-manifiesto-{menu,replay}.json.gz`.

Comprobar el estado base:

```sh
cd $WRAPPER
git -C 0ad status --short
git -C 0ad branch --show-current       # wasm-port
```

## B. Generar árbol e índice

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

Salida esperada:

```text
startup               223 files     5.28 MiB
pregame-backgrounds     4 files    10.67 MiB
replay delta         2557 files    31.37 MiB
directories           157
```

El resultado vive en
`build-premake-wasm/visual/bin/{assets/,asset-index.json}`. Ejecutar el
generador dos veces y comparar `sha256sum asset-index.json`: debe ser idéntico.

## C. Generar el workspace visual desde Premake

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
```

La línea de link debe contener `http_asset_loader.js`, las dos funciones
exportadas y `ccall`; no debe contener `preload-file`:

```sh
rg 'http_asset_loader|EXPORTED_(FUNCTIONS|RUNTIME_METHODS)|preload-file' \
  ../../../build-premake-wasm/visual/pyrogenesis.make
```

Al modificar Premake, repetir el protocolo de byte-diff nativo de la guía del
Spike 08. El diff entre las generaciones pristine y modified debe estar vacío.

## D. Construir

```sh
cd $WRAPPER/build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
```

Se esperan los 42 warnings conocidos de curl/enet/sodium y ninguno nuevo.
Los artefactos son `pyrogenesis.js` + `pyrogenesis.wasm`; no debe existir
`pyrogenesis.data`.

Si Emscripten falla creando `cache/symbol_lists/*.lock`, el enlace necesita
permiso de escritura sobre la caché del SDK; no es un error del código.

## E. Puerta local de Node

```sh
node bin/pyrogenesis.js -replay=verify_commands.txt -norender
```

Debe registrar:

```text
WASM assets: startup ready ... (2780 files; profiles: replay)
Replay complete: 200 hashes ok, 0 mismatches
```

## F. Puerta Chrome de la Fase C

Terminal 1:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2:

```sh
PROFILE=$(mktemp -d /tmp/spike20c-profile.XXXXXX)
google-chrome --headless=new --user-data-dir="$PROFILE" \
  --window-size=1280,1100 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  http://127.0.0.1:8095/index.html
```

Consultar `http://127.0.0.1:9333/json/list`, tomar el `id` de la página y:

```sh
node spikes/20-arquitectura-assets/cdp-fase-c.mjs \
  '<target-id>' /tmp/spike20c
```

El driver limpia ambas cachés, navega explícitamente al menú, prueba el grupo
tardío, recarga desde Cache Storage y finalmente navega con
`-replay=verify_commands.txt`. Resultado esperado:

```text
SPIKE 20 PHASE C OK
late VFS probe: art/textures/ui/pregame/backgrounds/kush1_1.png.cached.dds
second menu startup: 5540704 cache bytes, 0 asset network bytes
```

## G. Puertas congeladas

```sh
cd $WRAPPER
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
```

Resultados obligatorios: `REGRESSION OK (200/200)` y
`REGRESSION OK (501/501)`.

## H. Troubleshooting

| Síntoma | Causa | Acción |
|---|---|---|
| `Failed to parse URL from asset-index.json` en Node | JS antiguo de la Fase B o link incompleto | esperar el fin real del enlace y comprobar `WASM assets: startup ready` dentro de `pyrogenesis.js` |
| `Cannot find executable /system/pyrogenesis` | índice no generado o startup abortado | ejecutar el generador y revisar sus fallos |
| grupo descargado pero invisible | faltó el directorio lógico en `repopulate` | revisar el mapeo `/data/mods/<mod>/...` → ruta VFS |
| segunda visita usa red | cambió la revisión o se usó otro origen/perfil | mantener host, puerto y perfil; revisar `revision` |
| el driver empieza en replay | versión antigua usaba `Page.reload` | usar el driver actual, que navega explícitamente a `index.html` |
| miles de peticiones tardan mucho | `python -m http.server` es servidor de prueba | no interpretar ese tiempo como rendimiento de HTTP/2/3 de producción |
