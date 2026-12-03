# Guía de reproducibilidad — Spike 29 (cobrar la palanca del frame)

El Spike 28 midió dónde se iba el frame del visual y no tocó nada. Éste cobra
lo que aquél midió: tres cambios, en orden de riesgo creciente, cada uno con
sus puertas y su medida antes/después.

La guía va en el orden en que hay que ejecutarlo. Los problemas están en
`BITACORA_PROBLEMAS.md` y el veredicto en `../SPIKE_PALANCA_FRAME.md`.

## 1. Prerrequisitos

| Pieza | Comprobación |
|---|---|
| Rama del motor | `git -C 0ad branch --show-current` → `wasm-port` |
| Emscripten | `~/emsdk` 4.0.10 (`source ~/emsdk/emsdk_env.sh`) |
| Node | 22 |
| Chrome | 149 con GPU accesible (`ls /dev/dri`) |
| Espacio | `df -h /tmp` — cada perfil de Chrome ocupa ~270 MB y el lanzador aborta por debajo de 600 MB |
| Instrumento | `spikes/28-presupuesto-de-frame/` entero: este spike **no trae medidor propio**, usa el del 28 |

Medir sobre la GPU real y no sobre SwiftShader (regla 18 del traspaso): el
síntoma que abrió los dos spikes aparece con GPU. `corre_medida.sh` ya usa
`GPU=gpu` por defecto.

## 2. La tanda de medida, que es la unidad de trabajo

```sh
bash spikes/29-palanca-de-frame/bateria_medida.sh <etiqueta>
```

Tres escenas en serie —menú, configuración de partida y sesión—, siempre con
los mismos parámetros, sobre Chrome limpio. Deja
`spike29-<etiqueta>-<escena>.json` y su captura en `spikes/29-palanca-de-frame/`.
Tarda unos 12 minutos.

`menu` y `gamesetup` se miden **sin observador** (`--sin-consola`); `sesion` no
puede, porque el botón de empezar partida lo publica el motor por el log. Esa
asimetría viene del instrumento del 28 y se conserva para que las tandas sean
comparables entre sí.

La tabla comparativa:

```sh
python3 spikes/29-palanca-de-frame/resume.py spikes/29-palanca-de-frame --base antes
```

**Una tanda «antes» primero, y de la misma sesión.** La dispersión entre
arranques distintos de Chrome en esta máquina es del orden del 10 %, así que
las conclusiones se sacan comparando tandas de la misma tarde, no contra
números publicados en otro spike.

## 3. El camino feliz, en el orden en que se ejecutó

```sh
# 0 — línea base con el binario de antes de tocar nada
bash spikes/29-palanca-de-frame/bateria_medida.sh antes

# A — vaciar ogl_WarnIfError bajo Emscripten
#     (parche «Never call glGetError under Emscripten»)
rm -f wasm-libs/obj-full/lib_ogl.o
bash wasm-libs/build_engine.sh                       # headless, incremental
cd build-premake-wasm/visual && emmake make config=release pyrogenesis -j8
bash spikes/29-palanca-de-frame/puertas_headless.sh  # las cuatro
bash spikes/29-palanca-de-frame/bateria_medida.sh faseA

# B1 — NDEBUG y CONFIG_FINAL en el build WASM
#      (parche «Give the WASM release build the same NDEBUG…» + build_engine.sh)
rm -rf wasm-libs/obj-full && bash wasm-libs/build_engine.sh   # completo
cd build-premake-wasm/visual && rm -rf obj && emmake make config=release pyrogenesis -j8
bash spikes/29-palanca-de-frame/puertas_headless.sh
bash spikes/29-palanca-de-frame/bateria_medida.sh ndebug

# B2 — los objetos a -O3
#      (parche «Optimise the Emscripten objects…» + build_engine.sh)
rm -rf wasm-libs/obj-full && bash wasm-libs/build_engine.sh
cd build-premake-wasm/visual && rm -rf obj && emmake make config=release pyrogenesis -j8
bash spikes/29-palanca-de-frame/puertas_headless.sh
bash spikes/29-palanca-de-frame/bateria_medida.sh o3
```

Dos trampas de build que cuestan una tanda entera si se pasan por alto:

* **`build_engine.sh` es incremental por EXISTENCIA de objetos.** Tocar un
  `-D` o un `-O` no recompila nada: hay que borrar `wasm-libs/obj-full/`.
  Tocar un fichero suelto, sólo su `.o`.
* **El makefile de premake tampoco reacciona a un cambio de flags**, sólo a un
  cambio de fuentes o cabeceras (`-MMD`). Cambiar `premake5.lua` obliga a
  regenerar el workspace **y** a borrar `build-premake-wasm/visual/obj/`.

## 4. Tocar premake: la comprobación obligatoria

Las fases B1 y B2 cambian `build/premake/premake5.lua`, que es el generador del
build **nativo** —el que produce los goldens—. La regla 6 del traspaso exige
demostrar que la generación nativa no se movió:

```sh
cd 0ad/build/premake
# 1. Con el árbol aún limpio:
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=/tmp/premake-diff/pristine --without-audio --without-lobby \
  --without-nvtt --without-atlas --without-tests gmake
# 2. Tras cada cambio:
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=/tmp/premake-diff/modified --without-audio --without-lobby \
  --without-nvtt --without-atlas --without-tests gmake
diff -r /tmp/premake-diff/pristine /tmp/premake-diff/modified   # ← VACÍO o STOP
```

Y regenerar el workspace visual, que sí debe cambiar:

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
```

Lo que debe aparecer en `engine.make`, configuración Release:
`-DNDEBUG -DCONFIG_FINAL=1` en `DEFINES` y `-O3` al principio de
`ALL_CXXFLAGS`. Son exactamente los que ya tiene el workspace nativo
(`0ad/build/workspaces/gcc/simulation2.make`), que es el argumento entero de
las dos fases: el binario que produjo los goldens compila así.

## 5. Las puertas

Las cuatro headless, tras **cada** cambio de motor o de build:

```sh
bash wasm-libs/verify.sh                          # 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501 # 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60  # 60/60
bash wasm-libs/verify.sh spike24b_commands.txt 60 # 60/60
```

Las cuatro visuales, en serie y con Chrome limpio cada una:

```sh
for d in 26-puertas-y-cierre/cdp-spike26 24b-seleccion-sesion/cdp-spike24b \
         24-unidad-animada/cdp-spike24a 22-camera-frame/cdp-spike22; do
  bash spikes/27-arte-de-escena/corre_puerta.sh "spikes/$d.mjs" "/tmp/regress-$(basename "$d")"
done
```

## 6. El coste de la simulación, medido aparte

El frame no es lo único que `-O3` cambia: el replay determinista también corre
en el navegador y en Node. Se mide con el método del Spike 28
(`MEDICIONES_PREVIAS.md`): dos replays de la misma cabecera y distinto número
de turnos, y se separa arranque de régimen resolviendo
`t(n) = arranque + n · coste_por_turno`.

```sh
cd wasm-libs/build
/usr/bin/time node pyrogenesis.js -replay=commands.txt        # 200 turnos
/usr/bin/time node pyrogenesis.js -replay=commands_full.txt   # 3.481 turnos
```

## 7. Qué evidencia deja

En `spikes/29-palanca-de-frame/`:

| Fichero | Contenido |
|---|---|
| `spike29-<tanda>-<escena>.json` | fps, CPU/frame p50/p95, ocupación y serie completa de frames de una corrida. Están las cinco tandas |
| `spike29-<tanda>-<escena>.png` | captura del lienzo. Se conservan sólo las de `antes` y `faseC`, que son las que importan: **la misma imagen, 63× más rápida**. Las intermedias son idénticas y se borran |
| `bateria_medida.sh` | la tanda de tres escenas, siempre igual |
| `puertas_headless.sh` | las cuatro puertas seguidas, con el resumen al final |
| `resume.py` | la tabla comparativa, con el factor contra la tanda base |
| `analiza_tirones.py` | la **cola** de la distribución y qué se ejecuta durante un tirón (ver §8) |
| `spike29-perfil-sesion-o3.cpuprofile.gz` | perfil de la sesión a `-O3`; `gunzip -c` para abrirlo en DevTools |
| `spike29-perfil-sesion-o3.json` | el resumen de esa misma corrida perfilada |

## 8. Mirar la cola, no la mediana

`resume.py` publica p50 y p95, y **un promedio no ve un tirón**. Jugar el port
después de cerrar el spike destapó que con la mediana en 5,7 ms hay frames de
268 ms que se notan. `analiza_tirones.py` es lo que faltaba:

```sh
python3 spikes/29-palanca-de-frame/analiza_tirones.py \
    spikes/29-palanca-de-frame/spike29-faseC-sesion.json \
    --perfil <(gunzip -c spikes/29-palanca-de-frame/spike29-perfil-sesion-o3.cpuprofile.gz) \
    --symbols build-premake-wasm/visual/bin/pyrogenesis-perfil.js.symbols
```

Recorta la corrida a la ventana quieta —sin eso, el frame de 9,8 s de la
generación del mapa domina cualquier estadística—, publica cuántos frames pasan
de cada umbral y **cómo se separan entre sí**; si las separaciones son múltiplos
de 200 ms, el tirón está en la simulación. Con `--perfil` además agrupa las
muestras en rachas contiguas por rama, que es lo que identificó a la IA.

El perfil hay que tomarlo con el ejecutable que trae la tabla de nombres:
`bash spikes/28-presupuesto-de-frame/enlaza_con_simbolos.sh` y luego
`--modulo=pyrogenesis-perfil.js --perfil` en `cdp-frame.mjs`.

## 9. Troubleshooting

| Síntoma | Causa |
|---|---|
| `Aborted(WASM asset startup failed … Failed to fetch)` | El flake de sockets del spike 26. No es una medida lenta: es una corrida que no empezó. `corre_medida.sh` reintenta solo. |
| La medida sale idéntica al «antes» tras recompilar | Casi siempre el build no recompiló nada: `obj-full/` o `visual/obj/` sin borrar tras cambiar flags. |
| Un `pgrep -f` que dice que el build sigue vivo cuando ya terminó | El patrón se encuentra a sí mismo en la línea de órdenes del propio `pgrep`. Ver P2 de la bitácora. |
| Las cifras bailan un 10 % entre corridas | Dispersión normal entre arranques de Chrome. Comparar sólo tandas de la misma sesión. |
