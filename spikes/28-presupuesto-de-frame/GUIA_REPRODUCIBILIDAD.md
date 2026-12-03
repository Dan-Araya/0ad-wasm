# Guía de reproducibilidad — Spike 28 (presupuesto de frame)

Cómo repetir, paso a paso, las medidas que reparten el frame del visual en el
navegador. El spike **no optimiza nada**: produce números y una recomendación.

## 1. Prerrequisitos

| Pieza | Comprobación |
|---|---|
| Rama del motor | `git -C 0ad branch --show-current` → `wasm-port` (85 commits sobre `main`) |
| Build visual | `build-premake-wasm/visual/bin/pyrogenesis.{js,wasm}` y `assets/` + `asset-index.json` |
| Objetos del visual | `build-premake-wasm/visual/obj/pyrogenesis_Release/main_wasm_visual.o` (para el binario con símbolos) |
| Emscripten | `~/emsdk` 4.0.10 (`source ~/emsdk/emsdk_env.sh`) |
| Node | 22 (el driver usa `WebSocket` global y `findLastIndex`) |
| Chrome | 149 con GPU accesible (`/dev/dri`) |
| Espacio | **`df -h /tmp`**: cada perfil de Chrome ocupa ~270 MB; `corre_medida.sh` aborta por debajo de 600 MB |

**El escenario importa.** Todas las medidas van sobre GPU real, no sobre
SwiftShader (ver P1 de la bitácora). Para comprobar cuál se está usando, el
JSON de la fase 0 trae el `renderer` que ve WebGL2; debe decir
`ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)`.

## 2. El camino feliz

Todo se lanza desde la raíz del repo (`$WRAPPER`). El
lanzador arranca `serve_assets.py` si no está, mata cualquier Chrome anterior y
**espera a que no quede ningún proceso** (regla 14), copia los arneses al árbol
servido y levanta un Chrome headless limpio.

```sh
# Fase 0 — la línea de tiempo del arranque y el fps de cada escena (~4 min)
GPU=gpu bash spikes/28-presupuesto-de-frame/corre_medida.sh \
    spikes/28-presupuesto-de-frame/cdp-fase0.mjs \
    spikes/28-presupuesto-de-frame

# Fase A — el arnés y el observador, siete corridas en serie (~15 min)
bash spikes/28-presupuesto-de-frame/bateria_faseA.sh

# Fase B — el binario con nombres de función, y luego las corridas
bash spikes/28-presupuesto-de-frame/enlaza_con_simbolos.sh   # ~5 min
bash spikes/28-presupuesto-de-frame/bateria_faseB.sh         # ~35 min
SALTAR_PERFIL=1 bash spikes/28-presupuesto-de-frame/bateria_faseB.sh  # sin re-perfilar
```

`enlaza_con_simbolos.sh` **no recompila nada**: enlaza los mismos objetos a un
segundo ejecutable con `--profiling-funcs --emit-symbol-map`, para que el
perfil pueda nombrar funciones en vez de decir `wasm-function[12345]`. El
binario de las puertas (`bin/pyrogenesis.js`) no se toca.

Una corrida suelta, para mirar una escena concreta:

```sh
GPU=gpu bash spikes/28-presupuesto-de-frame/corre_medida.sh \
    spikes/28-presupuesto-de-frame/cdp-frame.mjs /tmp/salida \
    --arnes=index-medida.html --escena=sesion --observar=30 --gl=contar
```

Opciones de `cdp-frame.mjs`:

| opción | para qué |
|---|---|
| `--arnes=` | `index.html` (espejo de log), `index-sinlog.html`, `index-medida.html` |
| `--escena=` | `splash`, `menu`, `gamesetup`, `sesion` |
| `--observar=N` | segundos de ventana quieta |
| `--perfil` | perfil de muestreo de Chrome a 250 µs → `.cpuprofile` |
| `--gl=contar\|medir` | envuelve el contexto WebGL2 y cuenta (o cronometra) cada llamada |
| `--modulo=` | ejecutable alternativo (`pyrogenesis-perfil.js`) |
| `--res=512x384` | fuerza la resolución del lienzo |
| `--sin-consola` | no habilita `Runtime`: mide sin observador conectado |
| `--sin-geterror` | `glGetError` devuelve `GL_NO_ERROR` sin ir al driver: la medida diferencial de lo que haría `NDEBUG` |

`GPU=swiftshader` reproduce el escenario de las puertas de los spikes 26/27.
`INTENTOS=n` cambia cuántas veces se repite una corrida cuyo arranque muere
pidiendo assets (por defecto 3; ver P2 de la bitácora).

### Lo que debe salir

Con GPU real, mapa Mainland de dos jugadores y lienzo de 1024×768:

| escena | hoy | con `--sin-geterror` |
|---|---|---|
| menú | ~67 ms/frame · ~14,7 fps | **~9 ms · ~60 fps** |
| configuración | ~180 ms · ~5,5 fps | **~17 ms · ~54 fps** |
| sesión | ~337 ms · ~2,9 fps | **~180 ms · ~4,9 fps** |

Si la diferencial no da esos factores, lo primero que hay que comprobar es que
el JSON trae `"sinGetError": true` y un `getErrorLlamadas` distinto de cero: un
instrumento que no llegó a instalarse mide exactamente lo mismo que el original.

## 3. Qué evidencia deja

En `spikes/28-presupuesto-de-frame/`:

| Fichero | Contenido |
|---|---|
| `spike28-fase0-gpu.json` | línea de tiempo del arranque, red por tramo, fps de las cinco escenas, serie de frames |
| `spike28-<escena>-<arnés>[-sinconsola][-gl…].json` | resumen de una corrida: fps, CPU/frame p50/p95, ocupación, serie completa |
| `spike28-perfil-<escena>.cpuprofile.gz` | perfil de muestreo de Chrome. Se versiona comprimido (12 MB → 1,2 MB); `gunzip -k` para abrirlo en DevTools |
| `spike28-perfil-<escena>.txt` | el mismo perfil ya repartido por categoría, SELF y TOTAL: es lo que se lee |
| `spike28-*.png` | captura del lienzo: la prueba de qué escena se midió. Se conserva una por escena; las corridas repetidas de la misma escena producen la misma imagen |

Herramientas de lectura:

```sh
python3 spikes/28-presupuesto-de-frame/resume_medidas.py spikes/28-presupuesto-de-frame
python3 spikes/28-presupuesto-de-frame/analiza_perfil.py \
    spikes/28-presupuesto-de-frame/spike28-perfil-sesion.cpuprofile \
    --symbols build-premake-wasm/visual/bin/pyrogenesis-perfil.js.symbols --top 25
```

## 4. Cómo se mide un frame, y por qué así

El bucle del motor es `emscripten_set_main_loop(MainLoopIteration, 0, 0)`, que
en el navegador es un `requestAnimationFrame`. El instrumento **envuelve ese
callback**, de modo que mide la iteración entera del motor sin tocar una línea
de C++:

* `dur` — CPU dentro del bucle: el trabajo del frame.
* el hueco entre dos `t` — el periodo: los fps de verdad.
* `ocupacion = Σdur / ventana` — si vale ~1, el hilo principal está saturado
  por el propio bucle y no espera por red, GPU ni compositor.

Y lo inyecta **el driver**, no el documento (`instrumento.mjs` vía
`Page.addScriptToEvaluateOnNewDocument`): si cada arnés trajera su cronómetro,
la fase A habría medido las diferencias entre cronómetros.

## 5. Regresiones

Este spike **no toca el motor**: no hay commits en `wasm-port` y las cuatro
puertas headless no cambian de resultado. Lo único que se añade al árbol de
build es un segundo ejecutable (`bin/pyrogenesis-perfil.*`), que ningún arnés
carga si no se le pide con `--modulo=`; `bin/pyrogenesis.js`, el de las puertas
visuales, se queda como estaba.

Si aun así se quiere la comprobación completa:

```sh
bash wasm-libs/verify.sh                          # 200 turnos
bash wasm-libs/verify.sh verify2_commands.txt 501 # 501 turnos
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
```

## 6. Troubleshooting

**«Aborted(WASM asset startup failed: … Failed to fetch)».** No es lentitud: el
motor abortó (P2 de la bitácora, y P5 del spike 26). Repetir la corrida.
Comprobar antes que no quedan procesos `chrome` y que `serve_assets.py` sigue
vivo con un puñado de hilos, no con miles.

**«el motor nunca empezó a dibujar frames».** El driver espera 300 s a ver
cinco frames. Si expira, mirar el final del log: casi siempre hay un `Aborted`
encima.

**Las cifras bailan un 10 % entre corridas.** Es la dispersión normal entre
arranques distintos de Chrome en esta máquina (la misma escena dio 191,3 ms y
172,8 ms en dos corridas). Conclusiones sólo con diferencias grandes, y
comparando corridas de la misma tanda.

**Una medida de resolución que no comprueba el lienzo no mide lo que cree.** El
JSON trae `lienzo: {css, buffer}`; si `--res` no llegó a aplicarse, ahí se ve.
