# Spike 26 — Guía de reproducibilidad

Dos tramos. La **fase 0** arregla las tres puertas visuales, que hasta aquí
pasaban por suerte y una de ellas ya no pasaba. La **fase B** cierra una
partida por el camino del mod y arranca otra detrás.

Prerrequisitos: emsdk 4.0.10, Node 22, Chrome con WebGL2, `sm_full.a`,
`wasm-libs/install/lib/libxml2.a` y el árbol de assets HTTP del spike 20.

## 1. Fase 0 — la maquetación del arnés

El diagnóstico completo está en `BITACORA_PROBLEMAS.md` (P1). Lo que cambia es
una regla de CSS en `wasm-libs/visual/index.html`:

```css
html { overflow-y: scroll; }
#canvas { display: block; margin: 8px; /* … antes: margin: 8px auto */ }
```

Un canvas centrado tiene su origen en `(ancho_útil − 1024) / 2`, así que cada
aparición o desaparición de la barra de desplazamiento lo mueve 7,5 px. El port
SDL2 de Emscripten traduce cada evento con `clientX − rect.left` **releído en
ese instante** (`libhtml5.js:468`) y sin escalar (`SDL_emscriptenevents.c:625`
calcula `window->w / client_w` = 1024/1024), de modo que un arnés que lee el
rect antes del clic y lo entrega después mide un desfase que no existe.

`index.html` no lo despliega ningún generador; se copia a mano:

```sh
cp wasm-libs/visual/index.html build-premake-wasm/visual/bin/index.html
```

Con el canvas anclado, `CDP_TO_SDL_X` en `cdp-spike24b.mjs` pasa de 8 a 0: la
conversión página→SDL es la identidad y el primer clic ya pide el píxel
congelado en vez de acertarlo por el vecindario de `tryPixel`.

### Cómo se midió (y cómo repetirlo)

`aim()` en `cdp-spike24b.mjs` registra, en cada clic, la geometría antes y
después del gesto. Queda en el driver y escribe `spike24b-geometry.json` tanto
si la puerta pasa como si falla. Las dos corridas están versionadas aquí:

| fichero | qué muestra |
|---|---|
| `geometria-antes.json` | `rect.x 128 → 120,5` en dos de los tres clics |
| `geometria-despues.json` | `rect.x 8 → 8` en los tres, offset 0, orden en 717,445 |

## 2. Fase B — el cierre de partida

### 2.1 Assets del resumen

```sh
bash wasm-libs/gen_summary_assets.sh          # page_summary.xml + gui/summary/
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

El grupo nuevo se llama `summary`: **5 ficheros, 0,05 MiB**. Va dentro del
perfil `gamesetup` y no en uno propio, porque una partida que se puede iniciar
es una partida que se puede cerrar. Todo lo demás del camino de salida —el
panel del menú de sesión, sus botones, `QuitConfirmation`, `session.js`— ya
viajaba en `session-gui`, y `page_pregame.xml` en el manifiesto de arranque.

El cierre se mide con el medidor del spike 25, ya generalizado:

```sh
python3 spikes/25-partida-single-player/mide_cierre_gamesetup.py \
  --paginas gui/page_summary.xml
```

### 2.2 Sonda del camino de salida

`PollExitPath()` y `ObserveMatchLifetime()` en `source/main_wasm_visual.cpp`.
La primera publica, cuando cambia, la caja y el rótulo de los botones que la
página activa tiene puestos: `menuButton`, las entradas del panel del menú de
sesión, los tres del msgbox de confirmación y el `continueButton` del resumen.
La segunda se entera de que `Engine.EndGame` destruyó `CGame` y limpia los
flags de partida viva, que es lo que permite que arranque una segunda.

Ninguna de las dos pulsa nada: el arnés decide, como desde el spike 24B.

### 2.3 Compilar y servir

```sh
cd build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
```

Servidor, desde la raíz del wrapper y **no** con `python3 -m http.server`
(su backlog de 5 no aguanta las peticiones del perfil `gamesetup`):

```sh
python3 spikes/25-partida-single-player/serve_assets.py 8095 build-premake-wasm/visual/bin
```

### 2.4 La puerta

```sh
rm -rf /tmp/0ad-spike26-gate
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/0ad-spike26-gate --no-first-run \
  --window-size=1280,1100 --use-angle=swiftshader-webgl about:blank
curl -s http://127.0.0.1:9333/json/list     # tomar el id del target «page»

node spikes/26-puertas-y-cierre/cdp-spike26.mjs TARGET_ID \
  spikes/26-puertas-y-cierre
```

Hay que asegurarse de que no queda ningún Chrome anterior escuchando en 9333:
el nuevo arrancaría igual, sobre IPv6, y `curl` devolvería el target del viejo
(bitácora P2).

El driver hace estos gestos, todos sobre objetos que la página sitúa:

1. cerrar el splashscreen, «Single-player», «Matches», «Start Game!»;
2. clic izquierdo sobre la unidad para comprobar que la partida es jugable;
3. `menuButton` → «Exit» → «Quit and View Summary»;
4. `continueButton` del resumen → menú principal;
5. y otra vez «Single-player» → «Matches» → «Start Game!» → selección.

## 3. Regresiones obligatorias

Las cuatro puertas headless (el motor headless no cambia en este spike, pero se
corren igual, antes y después):

```sh
bash wasm-libs/verify.sh                          # 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501 # 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60  # 60/60
bash wasm-libs/verify.sh spike24b_commands.txt 60 # 60/60
```

Y las tres puertas visuales anteriores, cada una con Chrome limpio y en serie:

```sh
node spikes/24b-seleccion-sesion/cdp-spike24b.mjs TARGET_ID /tmp/regress24b
node spikes/24-unidad-animada/cdp-spike24a.mjs    TARGET_ID /tmp/regress24a
node spikes/22-camera-frame/cdp-spike22.mjs       TARGET_ID /tmp/regress22
```

Las tres se lanzan con sus propios argumentos, no con `-gamesetup`: ese modo es
exclusivo con `-replay` y con `-norender`, y el motor lo rechaza en `main()`.
