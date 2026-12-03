# Spike 17 — Guía de reproducibilidad

Cómo llegar desde un checkout limpio al menú principal de 0 A.D. abierto
por el arranque real del motor, y cómo comprobar los otros tres modos.

Todo lo de esta guía se ejecutó tal cual el 2026-08-08.

---

## A. Prerrequisitos

| Pieza | Comprobación | Si falta |
|---|---|---|
| Rama del motor | `cd 0ad && git branch --show-current` → `wasm-port` | `git checkout wasm-port` |
| Emscripten 4.0.10 | `source ~/emsdk/emsdk_env.sh && emcc -v` | `spikes/02-sm-compilacion/GUIA_SPIDERMONKEY_WASM.md` |
| SpiderMonkey | `ls -l spikes/02-sm-compilacion/sm_full.a` (369 MB) | idem (caro: horas) |
| libxml2 | `ls -l wasm-libs/install/lib/libxml2.a` | `WASM_LIBS.md §1` |
| Datos ICU | `ls -l wasm-libs/visual-assets/icu/icudt68l.dat` (1,3 MB) | `bash wasm-libs/gen_icu_data.sh` |
| Node | `node --version` → ≥ 22 (el driver CDP usa `WebSocket` global) | — |
| ImageMagick | `magick --version` | necesario solo si hay que regenerar `.cached.dds` |

Salud del headless antes de empezar:

```sh
cd $WRAPPER
bash wasm-libs/verify.sh        # REGRESSION OK (200/200)
```

---

## B. Assets

Dos pasos, ambos idempotentes. El primero copia el árbol GUI al overlay;
el segundo codifica los DDS que el build sin NVTT necesita.

```sh
cd $WRAPPER
bash wasm-libs/gen_pregame_assets.sh   # incluye ya splashscreen/
bash wasm-libs/gen_ui_cache.sh         # mod base: DXT5 SIN mipmaps
bash wasm-libs/gen_pregame_cache.sh    # public:   DXT5 CON mipmaps
```

`gen_pregame_assets.sh` debe terminar con «árbol de includes completo»
para las tres páginas (`page_pregame`, `page_credits`, `page_splashscreen`).

### B.1 Pull de LFS (solo la primera vez)

Las texturas del splash son punteros de Git LFS en el checkout. **Lista
explícita, nunca un glob:**

```sh
cd $WRAPPER/0ad
git lfs pull --include="binaries/data/mods/public/art/textures/ui/pregame/icons/experimental.png,binaries/data/mods/public/art/textures/ui/pregame/icons/lag.png,binaries/data/mods/public/art/textures/ui/pregame/icons/map.png,binaries/data/mods/mod/art/textures/ui/global/modern/gold-separator.png,binaries/data/mods/mod/art/textures/ui/global/modern/tick-on.png"
```

Comprobación (los punteros pesan 128–129 bytes):

```sh
file binaries/data/mods/public/art/textures/ui/pregame/icons/map.png
# -> PNG image data, 32 x 32
```

Los `gen_*_cache.sh` abortan por su cuenta si encuentran un puntero.

---

## C. Build

```sh
cd $WRAPPER/build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j"$(nproc)"
cp ../../wasm-libs/visual/index.html bin/index.html
```

**Dos trampas del build incremental:**

- Es incremental **por existencia de objeto**. Tras editar un fichero del
  árbol hay que borrar su `.o`:
  `rm -f obj/<proyecto>_Release/<fichero>.o` (los `.d` dicen qué depende
  de qué). Para cambios de cabecera o de flags, borrar `obj/` entero.
- **El bundle es entrada del *enlace*, no de la compilación.** Si cambió
  el overlay hay que borrar el *target* para forzar el relink:
  `rm -f bin/pyrogenesis.js` (borrar solo `bin/pyrogenesis.data` no
  sirve: make mira el `.js`).

---

## D. Ejecución en Chrome

Terminal 1:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2 — **la receta exacta, sin flags de más**. Añadir
`--use-gl=swiftshader` o `--disable-gpu-sandbox` rompe la creación del
contexto EGL y el GUI no llega a abrirse:

```sh
google-chrome --headless=new \
  --user-data-dir=/tmp/spike17-profile \
  --window-size=1280,1100 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  http://127.0.0.1:8095/index.html
```

Si hay que matar una instancia previa, el `pkill` va **en su propio
comando**, nunca en la misma línea que el `google-chrome` que se lanza
después: el patrón estaría en la línea de órdenes del propio shell y se
mataría a sí mismo.

```sh
pkill -f "[r]emote-debugging-port=9333"
```

Y usar un `--user-data-dir` nuevo tras cambiar `index.html`: Chrome
cachea el HTML entre ejecuciones con el mismo perfil.

Terminal 3, con el `id` que devuelva `http://127.0.0.1:9333/json`:

```sh
node $WRAPPER/spikes/17-arranque-real/cdp-arranque.mjs \
  TARGET_ID /tmp/spike17
```

---

## E. Evidencia esperada

El driver imprime, en orden:

```
SPIKE: Init() done (locale '<locale>', 1 dictionary loaded)
SPIKE: InitGraphics() done (1024x768, 1 page(s) on the stack)
SPIKE: GUI page stack depth is now 2      <- splash, lo abre el mod
SPIKE: GUI page stack depth is now 1      <- cerrado con btnOK
SPIKE: GUI page stack depth is now 2      <- click en «Credits»
SPIKE: GUI page stack depth is now 1      <- cerrado con «Close»
```

Y deja cinco capturas: `-splash`, `-menu`, `-hover`, `-child`, `-closed`.

**Las dos comprobaciones que importan:**

- `InitGraphics() done` debe decir **1024x768**. Si dice 1026x770, el
  `index.html` servido es el viejo (borde CSS en vez de `outline`).
- La sección «texturas que faltan» del driver debe salir **vacía**.

El único `ERROR` esperado es
`File 'gui/credits/texts/translators.json' does not exist`, que es
preexistente (ese fichero se genera desde Transifex).

---

## F. Los otros tres modos

```sh
cd $WRAPPER/build-premake-wasm/visual/bin

# Replay con el terreno dibujado y el GUI encima
sed "s/arguments: \[\]/arguments: ['-replay']/" index.html > index-replay.html

# Replay con el terreno limpio (sin dibujar el GUI)
sed "s/arguments: \[\]/arguments: ['-replay', '-noguidraw']/" \
  index.html > index-replay-terreno.html

# El msgbox de los spikes 12-15
sed "s/arguments: \[\]/arguments: ['-msgbox', '-locale=es']/" \
  index.html > index-msgbox.html
```

Para los dos de replay, el driver es
`spikes/17-arranque-real/cdp-replay.mjs` (misma invocación). Debe
imprimir `Game started; terrain is available` y avanzar hasta
`Turn 50 done`.

La puerta de determinismo en Node no necesita navegador:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
node pyrogenesis.js -norender      # -> "Replay complete", exit 0
```

---

## G. Regresión (obligatorio antes de commitear)

Los parches tocan `GameSetup.cpp` y `Game.cpp`, que **también entran en
el build headless**. Hay que reconstruirlo borrando sus objetos:

```sh
cd $WRAPPER
rm -f wasm-libs/obj-full/ps_Game.o wasm-libs/obj-full/ps_GameSetup.o
source ~/emsdk/emsdk_env.sh
bash wasm-libs/build_engine.sh

bash wasm-libs/verify.sh                            # REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501   # REGRESSION OK (501/501)
```

Los goldens de `wasm-libs/hash-comparison/GOLDEN*_native.txt` son
`chmod 444` y no se regeneran jamás.

---

## H. Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| `InitGraphics() done (1026x770, ...)` | Chrome sirve el `index.html` cacheado, con `border` en vez de `outline` | `--user-data-dir` nuevo y `cp wasm-libs/visual/index.html bin/` |
| Cuadrados magenta en el splash | Falta el `.cached.dds` de esa textura | `gen_pregame_cache.sh` / `gen_ui_cache.sh` y **relink borrando `bin/pyrogenesis.js`** |
| `Failed to decode texture ... Unknown texture format` | El PNG es un puntero LFS | Pull selectivo (§B.1) |
| `Aborted(missing function: <símbolo>)` | Se alcanzó un camino guardado o uno nuevo con símbolo ausente | Desmanglar con `c++filt` y decidir guard o enlace real |
| `Cannot find module .../cdp-*.mjs` | El cwd persiste entre llamadas al shell | Rutas absolutas |
| El driver hace timeout esperando la pila | El splash está encima y absorbe el click | Es el orden esperado: cerrar el splash primero |
| Oleada de `CObjectManager::FindActorDef()` | Se está creando `CGameView` | Revisar el guard de `Game.cpp` (spike 17, §4 del informe) |
