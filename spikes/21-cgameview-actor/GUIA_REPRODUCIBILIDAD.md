# Guía de reproducibilidad — Spike 21

Objetivo: reproducir el primer actor real dibujado por `CGameView`, conservar
los cuatro goldens WASM y generar la misma evidencia/índice byte a byte.

## 1. Prerrequisitos

- repo wrapper en `$WRAPPER`;
- repo interno `0ad/` en la rama `wasm-port`;
- emsdk 4.0.10 en `~/emsdk` y Node 22;
- build nativo de `0ad/binaries/system/pyrogenesis`;
- Git LFS, ImageMagick (`magick`), Python 3 y Chrome;
- artefactos de los spikes anteriores ya generados.

Comprobar el punto de partida:

```sh
cd $WRAPPER
git -C 0ad branch --show-current
git -C 0ad status --short
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
```

Esperado: rama `wasm-port`, worktree interno limpio y ambas regresiones
verdes. Los goldens no se regeneran.

## 2. Descargar solo los cinco objetos LFS

Desde `0ad/`:

```sh
git lfs pull --include='binaries/data/mods/public/art/meshes/gaia/grass_la_tall_a.dae,binaries/data/mods/public/art/meshes/gaia/grass_la_tall_b.dae,binaries/data/mods/public/art/textures/skins/gaia/grass_field.dds,binaries/data/mods/public/art/textures/skins/default_norm.png,binaries/data/mods/public/art/textures/skins/null_black.dds' --exclude=''
```

No usar globs: este pull es la frontera auditable del actor. El script del
paso siguiente aborta si cualquiera sigue siendo un pointer LFS.

## 3. Generar PMD, DDS y shaders

```sh
cd $WRAPPER
bash wasm-libs/gen_actor_assets.sh
```

El archive builder nativo convierte los dos DAE dentro de un mini-mod
temporal; ImageMagick produce los tres caches DDS. El resultado ignorado en
Git queda bajo `wasm-libs/visual-assets/data/mods/` y debe enumerar 13
archivos del grupo.

El script usa raíces XDG temporales para no depender de la configuración del
usuario. No sustituir el archive builder por una copia de los DAE: el target
WASM no enlaza el conversor COLLADA.

## 4. Generar el árbol HTTP

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

Esperado:

```text
startup               223 files    5.28 MiB
replay delta         2559 files   31.38 MiB
replay grass actor     13 files    0.04 MiB
```

Los dos archivos extra del delta respecto del Spike 20 son los entry points
de Anatolian Plateau, necesarios para el golden visual de 501 turnos.

## 5. Build visual canónico

Si el workspace no existe, regenerarlo:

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

Son esperables dos warnings por miembros host de `sm_full.a` y 42 undefined
de curl/enet/sodium. Un símbolo nuevo es regresión.

## 6. Puertas Node del visual

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
node pyrogenesis.js -replay=verify_commands.txt -norender
node pyrogenesis.js -replay=verify2_commands.txt -norender
```

Esperado: 200/200 y 501/501, respectivamente. Ejecutarlas en serie: cada
módulo reserva memoria considerable y correr ambas a la vez puede agotar el
host sin indicar divergencia de hashes.

## 7. Puerta Chrome y captura

En una terminal:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

En otra:

```sh
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/0ad-spike21-profile \
  http://127.0.0.1:8095/index.html
```

Obtener el `id` de la página desde
`http://127.0.0.1:9333/json/list` y ejecutar:

```sh
cd $WRAPPER
node spikes/21-cgameview-actor/cdp-spike21.mjs \
  ID_DE_LA_PAGINA /tmp/spike21
```

El driver navega con `-replay=verify_commands.txt -noguidraw`, exige el log
de foco del pasto, espera el hito determinista del turno 50 antes de capturar
y termina solo después de 200/200. También rechaza errores del XML, PMD,
textura o shader del cierre elegido.

La captura debe mostrar hojas de pasto 3D en primer plano, no solo la textura
plana del terreno.

## 8. Headless y compatibilidad nativa

El build headless manual es incremental por existencia. Forzar el único
objeto materialmente cambiado:

```sh
cd $WRAPPER
rm -f wasm-libs/obj-full/ps_Game.o
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
```

Para compilar la rama no-Emscripten del constructor:

```sh
cd 0ad/build/workspaces/gcc
make -j4 config=release pyrogenesis \
  CXXFLAGS='-isystem $WRAPPER/native-sysroot/usr/include' \
  LDFLAGS='-L$WRAPPER/native-sysroot/usr/lib64'
```

Si el workspace gcc fue usado históricamente por otro toolchain, comprobar
los objetos con `file`: un `.o` WebAssembly dentro de `obj/*_Release` produce
`file format not recognized` o undefined engañosos en el enlace nativo.

## 9. Reproducibilidad de generadores

Guardar hashes de `wasm-libs/visual-assets/data/mods`, repetir
`gen_actor_assets.sh` y comparar. Hacer lo mismo con
`build-premake-wasm/visual/bin/asset-index.json` alrededor de dos ejecuciones
de `gen_assets_http.py`. `cmp` debe salir 0 en ambos casos.

Chequeos ligeros finales:

```sh
bash -n wasm-libs/gen_actor_assets.sh
node --check spikes/21-cgameview-actor/cdp-spike21.mjs
python3 -m py_compile spikes/20-arquitectura-assets/gen_assets_http.py
git diff --check
git -C 0ad diff --check
```

## 10. Resultado esperado

- `CGameView`/`ObjectManager` activos solo en el visual con device;
- pasto 3D visible, sin errores de su cierre de 13 archivos;
- navegador 200/200;
- visual Node 200/200 y 501/501;
- headless 200/200 y 501/501;
- build nativo enlazado;
- overlay e índice byte-idénticos al regenerar.
