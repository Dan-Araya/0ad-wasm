# Spike 16 — Guía de reproducibilidad

Camino feliz para llegar al menú principal del mod `public` dibujado en el
navegador, con el porqué de cada paso y el problema que evita. Informe
completo: `../SPIKE_MENU_PRINCIPAL.md`.

---

## A. Prerrequisitos

- Repo wrapper en `$WRAPPER`, rama `main`.
- Repo interno `0ad/` en la rama `wasm-port` (parches 0048–0050 incluidos).
- emsdk 4.0.10 en `~/emsdk`; Node ≥ 22; ImageMagick (`magick`); Chrome.
- Workspace visual generado en `build-premake-wasm/visual` (spike 08).
- Assets de los spikes 10–15 ya regenerados, incluido
  `wasm-libs/visual-assets/icu/icudt68l.dat`.

**Baseline de verdes antes de tocar nada** — si no se parte de verde, no
se sabe qué rompió qué:

```sh
cd $WRAPPER
bash wasm-libs/verify.sh                              # REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501     # REGRESSION OK (501/501)
```

---

## B. Assets: XML, JS y configuración

```sh
cd $WRAPPER
bash wasm-libs/gen_pregame_assets.sh
```

Copia al overlay visual el árbol de `page_pregame.xml` (60 ficheros),
`page_credits.xml` con su directorio, y `binaries/data/config/default.cfg`.

Por qué así:

- **`common/` y `pregame/` se copian enteros**, no fichero a fichero:
  `<script directory="gui/common/"/>` carga *todo* el directorio, y un
  cierre por fichero se rompería en silencio en cuanto upstream añadiera
  un `.js`.
- **`default.cfg` va al overlay** porque el parche 0048 monta `config/`
  desde `RData()/config` y llama `CONFIG_Init`. Sin él,
  `Engine.ConfigDB_GetValue` devuelve vacío para todas las claves.
- El script **falla si el árbol de includes está incompleto**. Los tres
  `common/modern/*` los aporta el mod base, que ya va entero en el bundle
  headless; el resto tiene que estar en el overlay o la página fallaría en
  runtime sin explicar por qué.

---

## C. Pull selectivo de Git LFS (bloqueador humano)

Lista explícita, nunca un glob global (regla del spike 10). Son 25
texturas: 11 de UI, 3 de hover y 14 de fondo — 26,2 MB.

```sh
cd $WRAPPER/0ad
git lfs pull --include="binaries/data/mods/public/art/textures/ui/global/border/line_corner_bottom_left.png,binaries/data/mods/public/art/textures/ui/global/border/line_corner_bottom_right.png,binaries/data/mods/public/art/textures/ui/global/border/line_corner_top_left.png,binaries/data/mods/public/art/textures/ui/global/border/line_corner_top_right.png,binaries/data/mods/public/art/textures/ui/global/border/line_horiz.png,binaries/data/mods/public/art/textures/ui/global/border/line_vert.png,binaries/data/mods/public/art/textures/ui/global/button/button_stone_unselected.png,binaries/data/mods/public/art/textures/ui/global/button/button_stone_selected.png,binaries/data/mods/public/art/textures/ui/global/button/button_stone_selected_left_trim.png,binaries/data/mods/public/art/textures/ui/global/button/button_stone_selected_right_trim.png,binaries/data/mods/public/art/textures/ui/global/tile/stone_background.png,binaries/data/mods/public/art/textures/ui/pregame/shading/menu_panel_background_shading.png,binaries/data/mods/public/art/textures/ui/pregame/shell/logo/0ad_logo.png,binaries/data/mods/public/art/textures/ui/pregame/shell/logo/wfg_logo_white.png,binaries/data/mods/public/art/textures/ui/pregame/backgrounds/*"
```

De dónde sale esa lista: **de ejecutar el motor**, no de leer los
`sprites.xml`. Los sprites del árbol declaran 83 texturas y el menú dibuja
28; y las tres de hover no aparecen hasta que el ratón pasa por encima de
un item (bitácora, problema 5). El paso F cierra el ciclo comprobando que
una corrida completa no deja ni un `CCacheLoader failed`.

Los cuatro fondos van todos porque `MainMenuPage` elige el bioma con
`pickRandom` dentro de `init()`, que corre síncrono dentro de
`SwitchPage`: no hay ventana para fijar `Math.random` desde el arnés
(bitácora, problema 1).

---

## D. Caché de texturas y enlazado

```sh
cd $WRAPPER
bash wasm-libs/gen_pregame_cache.sh        # 28 .cached.dds, 39 MB

cd build-premake-wasm/visual
rm -f bin/pyrogenesis.data bin/pyrogenesis.js
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j"$(nproc)"
ls -lh bin/pyrogenesis.data                # ~91 MB
```

Notas:

- **Con mipmaps**, a diferencia del spike 12:
  `public/art/textures/textures.xml` dice `mipmap="true"` y en WebGL2 una
  textura sin la cadena completa queda incompleta bajo un sampler que la
  espera. El script aborta si algún fuente sigue siendo puntero LFS.
- Hay que borrar `bin/pyrogenesis.data`: el bundle es entrada del enlace,
  no de la compilación de C++, y si no se borra los assets nuevos no
  entran.
- El enlace avisa de `curl_*`, `enet_*` y `sodium_*` sin resolver. Es
  esperado desde el parche 0049 (§7 del informe): `GuiScriptingInit`
  vuelve vivos `UserReport`, `ModIo` y `Network`.

---

## E. Ejecución en Chrome

El HTML del arnés se deriva de `index.html`, como en el spike 14 — solo
cambia `Module.arguments`:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
sed "s/arguments: \[\]/arguments: ['-pregame', '-locale=es']/" \
  index.html > index-pregame.html
```

Terminal 1:

```sh
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2 — **la receta exacta, sin flags de más**. Añadir
`--use-gl=swiftshader` o `--disable-gpu-sandbox` rompe la creación del
contexto EGL, el renderer falla y el GUI no llega a abrirse (bitácora,
problema 2):

```sh
google-chrome --headless=new \
  --user-data-dir=/tmp/spike16-profile \
  --window-size=1280,1100 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  http://127.0.0.1:8095/index-pregame.html
```

Si hay que matar una instancia previa, el `pkill` va **en su propio
comando**, nunca en la misma línea que el `google-chrome` que se va a
lanzar — si no, se mata a sí mismo (bitácora, problema 3):

```sh
pkill -f "[r]emote-debugging-port=9333"
```

Terminal 3, con el `id` que devuelva `http://127.0.0.1:9333/json`:

```sh
node $WRAPPER/spikes/16-menu-principal/cdp-pregame.mjs \
  TARGET_ID /tmp/spike16
```

El driver espera el menú, captura, hace hover sobre «Credits», lo pulsa y
espera el log de la pila. Salida esperada:

```
SPIKE: GUI page loaded (1 page(s) on the stack)
SPIKE: first CRenderer frame presented
SPIKE: GUI page stack depth is now 2
SPIKE: GUI page stack depth is now 1
--- texturas que faltan ---
(vacío)
```

El `2` es «Credits» abriendo `page_credits.xml`; el `1` es su botón
«Close» resolviendo la promesa y el `CGUIManager` desapilando. La sección
de texturas debe salir **vacía**: es la puerta que cierra el paso C.

Genera `/tmp/spike16-{menu,hover,hover-item,child,closed,settled}.png`. La
última es el diagnóstico del problema 8: `closed` lleva el tooltip
congelado y `settled` es el frame siguiente a un movimiento de ratón, ya
sin él.

---

## F. Puertas de regresión

```sh
cd $WRAPPER
bash wasm-libs/verify.sh                              # REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501     # REGRESSION OK (501/501)
```

Los tres parches viven en `main_wasm_visual.cpp`, que el build headless no
compila: las puertas son insensibles por construcción. Se ejecutan igual,
antes y después, porque el coste es bajo y la alternativa es confiar en un
razonamiento en vez de en una medición.

Y la puerta que sí puede romperse con estos cambios — que el camino de los
spikes 12–15 siga vivo, ya que `GuiScriptingInit` ahora corre también para
el msgbox:

```sh
# mismo binario, sin -pregame
google-chrome --headless=new --user-data-dir=/tmp/spike16b-profile \
  --window-size=1280,1100 --remote-debugging-port=9334 \
  --enable-logging=stderr --no-first-run \
  http://127.0.0.1:8095/index-es.html
node ../14-icu-l10n/cdp-l10n.mjs TARGET_ID /tmp/spike16-msgbox.png
# esperado: SPIKE: mbButton1 caption = 'Aceptar'
```

(el driver del spike 14 apunta al puerto 9333; para usar otro puerto hay
que ajustarlo.)

No se toca premake, así que la generación nativa no cambia y el protocolo
del byte-diff no aplica en este spike.
