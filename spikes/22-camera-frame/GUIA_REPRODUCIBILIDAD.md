# Guía de reproducibilidad — Spike 22

Camino feliz para reconstruir y verificar cámara humana + frame nativo.

## 1. Estado esperado

```sh
cd $WRAPPER
git status --short
git -C 0ad branch --show-current
git -C 0ad status --short
git -C 0ad rev-list --count main..wasm-port
```

Esperado tras el cierre: wrapper limpio, rama interna `wasm-port`, worktree
interno limpio y 67 commits.

Prerrequisitos: emsdk 4.0.10, Node 22, Chrome con WebGL2, `sm_full.a`,
libxml2 WASM y el árbol HTTP generado por el Spike 20.

## 2. Puertas headless

```sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
```

Esperado:

```text
REGRESSION OK (200/200)
REGRESSION OK (501/501)
```

## 3. Generar assets HTTP

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

El perfil replay debe conservar 2.795 archivos totales al arrancar. Este spike
no añade arte: las texturas de agua que descubre el renderer completo siguen
fuera del perfil y sus fuentes son punteros LFS.

## 4. Build visual canónico

Si no existe el workspace:

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
```

Compilar:

```sh
cd $WRAPPER/build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
```

Son conocidos dos warnings por miembros host de `sm_full.a` y 42 símbolos
undefined de curl/enet/sodium. Un símbolo adicional es regresión.

## 5. Puertas Node del visual

Ejecutarlas en serie:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
node pyrogenesis.js -replay=verify_commands.txt -norender
node pyrogenesis.js -replay=verify2_commands.txt -norender
```

Esperado: 200/200 y 501/501, ambos con cero mismatches.

## 6. Servir y abrir Chrome

Terminal 1:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2:

```sh
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/0ad-spike22-profile --no-first-run \
  --window-size=1280,1100 --use-angle=swiftshader-webgl \
  http://127.0.0.1:8095/index.html
```

Obtener el target de tipo `page`:

```sh
curl -s http://127.0.0.1:9333/json/list
```

## 7. Puerta integral de cámara

Desde la raíz, sustituir `<TARGET_ID>` por el `id` de la página:

```sh
node spikes/22-camera-frame/cdp-spike22.mjs \
  <TARGET_ID> spikes/22-camera-frame/spike22
```

El driver:

1. navega con `-replay=verify_commands.txt -camera-probe`;
2. espera `CGameView`, primer frame nativo y turno 50;
3. lleva el scroll de la página a cero y calcula el centro desde
   `getBoundingClientRect()`;
4. envía rueda y exige `SDL_MOUSEWHEEL` +
   `camera.zoom.wheel.out` + delta numérico de zoom;
5. envía drag central y exige movimiento SDL + `camera.pan` + delta del
   pivote;
6. toma tres capturas y espera el cierre 200/200;
7. falla si reaparece cualquier ausencia del actor probado o su shader.

Salida esperada:

```text
SPIKE 22 BROWSER GATE OK
zoom delta: 32.000
pan pivot delta: 27.174
evidence: spikes/22-camera-frame/spike22-evidence.json
```

La distancia exacta de paneo puede variar levemente con el ritmo de frames;
el gate exige más de una unidad. El zoom por rueda es un paso configurado de
32 unidades.

## 8. Build nativo

```sh
cd $WRAPPER/0ad/build/workspaces/gcc
make config=release pyrogenesis -j4
```

Esperado: enlace de `binaries/system/pyrogenesis`, exit 0. Si una edición
temporal y restaurada de un header dejó solo su mtime nuevo, no usar ese falso
positivo para forzar una reconstrucción: comprobar primero que `git diff` es
vacío. El host de cierre no tenía `boost-devel`; el build válido reutilizó los
objetos correspondientes al contenido sin cambios.

## 9. Oráculos finales

```sh
node --check spikes/22-camera-frame/cdp-spike22.mjs
git diff --check
git -C 0ad diff --check
git status --short
git -C 0ad status --short
```

Los dos status deben quedar vacíos después de commitear el informe y los
parches.
