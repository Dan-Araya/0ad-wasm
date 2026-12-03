# Spike 08 — Guía de reproducibilidad (target Emscripten en Premake)

Camino feliz para replicar el resultado: un binario headless WASM generado
por Premake que clava los goldens congelados (200/200 y 501/501), más el
target visual, **sin romper ninguno de los verdes previos**. Cada paso
referencia el problema que evita (bitácora en este directorio, `P1`–`P7`;
hallazgos del informe, `../SPIKE_BUILDSYSTEM.md` §N).

Todo lo de código/build ya vive commiteado: rama `wasm-port` en el commit
`0019` ("Add an Emscripten workspace mode to premake") o posterior. Esta
guía es el camino para *usarlo* — y, en §9, el protocolo para *modificarlo*
sin contaminar el oráculo.

## 0. Prerrequisitos

Los mismos del build manual (`0ad/BUILD_WASM.md`) — el workspace premake
consume los mismos artefactos preconstruidos, a propósito (§2.1 del
informe: coexistencia, no reemplazo):

- emsdk **4.0.10** en `~/emsdk`; Node.js 22.
- `spikes/02-sm-compilacion/sm_full.a` (SpiderMonkey wasm32/NUNBOX32) y
  `wasm-libs/sm-include/` a juego. **Nunca** mezclar con los headers
  nativos PUNBOX64 — regla de siempre del proyecto.
- `wasm-libs/install/lib/libxml2.a` (libxml2 wasm32).
- `spikes/03-integracion/sysroot/usr/include` (headers header-only de
  boost/fmt/enet/sodium/curl/icu) y `spikes/03-integracion/assets/`
  (los replays de verificación viajan DENTRO del `.data` — spike 07 P5:
  hay que saber qué archivo transporta el oráculo).
- Ports de Emscripten cacheados (sdl2, zlib, libpng): ya lo están en esta
  máquina por los builds manuales; en una máquina limpia el primer build
  los descarga (única necesidad de red, idéntica a la de los scripts).
- Rama `wasm-port` limpia (`git -C 0ad status` sin cambios).

## 1. Baseline: verificar los verdes ANTES de tocar nada

```sh
cd ~/Escritorio/0ad-wasm
bash wasm-libs/verify.sh                # → REGRESSION OK (200/200)
```

**Por qué:** la regla sagrada del spike es no romper lo que funciona; sin
baseline previa, un rojo posterior no distingue "lo rompí yo" de "ya
estaba roto". (Es la misma Fase 0 del spike 06.) El binario manual NO se
regenera para esto: `verify.sh` corre el que ya está en `wasm-libs/build/`.

## 2. Generar el workspace headless

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/headless --emscripten=headless \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
```

Qué evita cada pieza:

- **El binario premake bundled** (`libraries/source/premake-core/bin/`),
  no uno del sistema: el comportamiento de beta7 está calibrado (P2 es
  específico de versión).
- **`--emscripten=headless`**: activa la rama nueva. Sin la opción no se
  ejecuta ni una línea del módulo (§1.5: así se garantiza la
  no-contaminación del nativo).
- **`--minimal-flags`**: suprime `optimize Speed`, `-Wall`,
  `-fstack-protector`, `-march=`, `-fPIC` y el
  `-Wl,--no-undefined/--as-needed/-z,relro` — flags que emcc no debe ver
  (el `--no-undefined` además contradice el `-sERROR_ON_UNDEFINED_SYMBOLS=0`
  que el link headless aún necesita, §6.5 del informe).
- **`--without-pch`**: define `CONFIG_ENABLE_PCH=0` — el mismo valor
  efectivo que los scripts manuales (que no lo definen y caen al 0 del
  `#if`). PCH con emcc queda sin explorar a propósito: una variable menos
  frente a los goldens.
- **Los `--without-*`**: espejo exacto de los `-DCONFIG2_*=0` de
  `build_engine.sh`. No es opcional: son los defines con los que se
  verificaron los goldens.
- **NO `--strip-binaries`**: pone `symbols "Off"` y el toolset emite un
  `-s` pelado que emcc malparsea (P2). El módulo ya se encarga
  (`symbols "On"` + `-g0`).
- **`--outpath` fuera de `0ad/`**: el workspace, sus objetos y el
  `targetdir` (`<outpath>/bin`) no pisan `binaries/system`, `obj-full/` ni
  `obj-visual/` (regla de coexistencia).

## 3. Pre-flight del makefile (30 segundos que ahorran un ciclo de link)

```sh
cd ../../../build-premake-wasm/headless
grep -m1 "ALL_LDFLAGS +=" pyrogenesis.make
grep -m1 "DEFINES +="     simulation2.make
```

Verificar: (a) `sm_full.a` y `libxml2.a` aparecen como **rutas absolutas**
(no `-lsm_full.a` — P1); (b) **no hay un `-s` suelto** entre `-L…` y la
primera ruta (P2); (c) los DEFINES llevan los `CONFIG2_*=0` y **no**
llevan `NDEBUG`/`CONFIG_FINAL` (paridad con los scripts verificados,
§2.1). Esta inspección es lo que cazó P1/P2 sin quemar links.

## 4. Compilar con emmake, en modo cosecha

```sh
source ~/emsdk/emsdk_env.sh
emmake make -k -j"$(nproc)" config=release
```

- **`emmake`** y no `make`: los makefiles son toolchain-neutros
  (`ifeq ($(origin CC), default)`); emmake inyecta `CC/CXX/AR` de
  Emscripten sin que Premake sepa nada de toolsets (decisión de alcance
  §1.5 — nada de toolset global).
- **`-k`** (keep-going) en el primer build: cosecha TODAS las clases de
  error en una pasada. Así se triaron P3/P4/P6 juntos en un solo ciclo en
  vez de en tres. En rebuilds incrementales ya no hace falta.
- Con la rama en `0019`+ **no deberías ver ningún error**: P3–P6 están
  corregidos en los commits `0016`–`0018`. Si aparece uno nuevo, el
  protocolo es el de la bitácora: leer el PRIMER error (un header roto
  tumba N dependientes, P3), fix chico guardado con `OS_EMSCRIPTEN`,
  y — si cambias una firma condicionada — grep de cada parámetro suprimido
  en el cuerpo ANTES de rebuildear (P5 costó un ciclo por saltárselo).
- El rebuild tras tocar un header es automático: los makefiles llevan
  `-MD -MF obj.d` por objeto. La trampa del build manual («incremental por
  EXISTENCIA de objetos»: tocar un archivo y olvidar borrar su `.o` deja
  el cambio sin compilar, cabecera de `verify.sh`) no existe aquí — es el
  valor central del spike.
- Tiempos orientativos (8 cores, 7 GB RAM): ~10–15 min de compilación
  (-O0) + ~2 min de link (em++ -O2 corre binaryen).

Al terminar: `bin/pyrogenesis.{js,wasm,data}`. Chequeo barato: el `.data`
debe ser **byte-idéntico** al del build manual
(`cmp bin/pyrogenesis.data ../../wasm-libs/build/pyrogenesis.data`) —
mismos assets, mismo empaquetado.

## 5. Smoke test ANTES de la verificación larga

```sh
cd bin && timeout 60 node pyrogenesis.js -replay=verify_commands.txt 2>&1 | head
```

Debe arrancar y ponerse a generar el mapa ("Creating playerbases…"). **Por
qué este paso existe:** con `-sERROR_ON_UNDEFINED_SYMBOLS=0`, un archive
caído del link es *silencioso* (spike 07 P2/P3: abort críptico en
runtime). Que el mapa se genere prueba que SpiderMonkey entró de verdad al
binario — los scripts de mapa random son JS. No fiarse del tamaño del
`.wasm` para esto (9.3 MB parecía "sin SM"… el manual mide 9.2 MB).

## 6. Verificación contra los goldens (la puerta del GO)

Réplica manual de la semántica de `verify.sh` — el script NO se toca
(coexistencia; sigue clavado a `wasm-libs/build/`):

```sh
node pyrogenesis.js -replay=verify_commands.txt   # ~6 min
#   → 200 líneas "hash ok", "Replay complete", exit 0
node pyrogenesis.js -replay=verify2_commands.txt  # ~15 min
#   → 501 líneas "hash ok", "Replay complete", exit 0
```

Criterio idéntico al del gate: N × `hash ok`, cero `hash MISMATCH`,
`Replay complete`, exit 0. Los replays se resuelven dentro del MEMFS
(viajan en el `.data`) — no dependen del cwd del host. Si diverge: el
índice del primer no-ok es el turno divergente; forense con `-ooslog`
(WASM_LIBS.md §5).

**Cuidado con los predicados scripteados** al automatizar esto: un
`grep -c` que legítimamente cuenta 0 sale con código 1 y fabrica falsos
rojos (P7) — el veredicto debe ser el exit del replay + el conteo
explícito, no el exit heredado del último grep.

## 7. Re-atestar los verdes previos

```sh
cd ~/Escritorio/0ad-wasm
bash wasm-libs/verify.sh                              # REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501     # REGRESSION OK (501/501)
cd 0ad/binaries/system && ./pyrogenesis \
  -replay=$HOME/Escritorio/0ad-wasm/wasm-libs/hash-comparison/verify_commands.txt \
  -hashtest-full=true 2>&1 | grep -c '^hash ok'       # → 200, exit 0
```

El replay nativo reutiliza los goldens incrustados del mismo
`verify_commands.txt` (el `TestHash` de `ps/Replay.cpp` es código
compartido). Nota §1.6 del informe: NO intentes *regenerar* el build
nativo — sus makefiles referencian `/tmp/sysroot`, que ya no existe
(bloqueador humano); el binario existente es el oráculo y no se toca.

## 8. Target visual (opcional, mejor esfuerzo)

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
cd ../../../build-premake-wasm/visual && emmake make -j"$(nproc)" config=release
node bin/pyrogenesis.js -replay=verify_commands.txt -norender
#   → "Replay complete: 200 hashes ok, 0 mismatches", exit 0
```

- **`--gles` además de `--emscripten=visual`**: reusa la opción stock que
  pone `CONFIG2_GLES=1` global y hace que gladwrapper compile
  `glad/src/gles2.cpp` (§1.3) — a diferencia del build manual visual, que
  mezclaba objetos GLES y no-GLES (ODR deliberado del spike 07); aquí todo
  el árbol es GLES uniforme.
- **`-norender`** (herramienta del spike 07 P4): valida el determinismo
  del binario visual en Node, donde no hay WebGL — cada riesgo en el
  entorno que puede expresarlo.
- Los píxeles siguen siendo paso manual/humano: harness del spike 07
  (`cp wasm-libs/visual/index.html bin/ && python3 -m http.server`, o su
  receta de Chrome headless).

## 9. Protocolo para MODIFICAR el premake (la regla sagrada, operativa)

Si tocas `premake5.lua` o `emscripten5.lua`:

```sh
cd 0ad/build/premake
# 1. Snapshot pristine — con el árbol AÚN LIMPIO, antes de editar nada
#    (si ya editaste: git stash push -- build/premake, generar, stash pop):
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=/tmp/premake-diff/pristine --without-audio --without-lobby \
  --without-nvtt --without-atlas --without-tests gmake
# 2. Tras CADA cambio, regenerar y byte-diffear:
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=/tmp/premake-diff/modified --without-audio --without-lobby \
  --without-nvtt --without-atlas --without-tests gmake
diff -r /tmp/premake-diff/pristine /tmp/premake-diff/modified   # ← VACÍO o STOP
```

- **Por qué esos argumentos**: son los del build nativo de referencia,
  inferidos de su línea de link (§1.2 del informe) — el diff debe cubrir
  la configuración que produjo el oráculo.
- **Por qué byte-diff y no "recompilar y ver"**: makefiles idénticos ⇒
  build nativo demostrablemente intacto, en 2 segundos y sin depender del
  entorno `/tmp/sysroot` perdido (§1.6). Es la prueba que se corrió tras
  cada iteración del spike.
- pkg-config puede fallar en este host sin abortar la generación (el
  módulo captura vacío); es inocuo para el diff porque afecta igual a
  ambos lados.
- Cambios al motor: commit por parche en `wasm-port` con guard
  `OS_EMSCRIPTEN`, verificación de goldens antes de commitear, y
  `git format-patch --no-signature -o ../0ad-patches main..wasm-port`
  (regenera TODA la serie: el numerador `[PATCH x/N]` cambia en los
  parches viejos — es diff esperado, no corrupción).

## 10. Checklist de cierre (resultados esperados)

| Check | Esperado |
|---|---|
| `diff -r` pristine vs modificado (generación nativa) | vacío |
| Headless premake, replay 200 | `200 × hash ok`, `Replay complete`, exit 0 |
| Headless premake, replay 501 | `501 × hash ok`, `Replay complete`, exit 0 |
| `cmp` de `pyrogenesis.data` premake vs manual | byte-idéntico |
| `verify.sh` (build manual, intocado) | `REGRESSION OK (200/200)` y `(501/501)` |
| Replay nativo con goldens incrustados | 200 × `hash ok`, exit 0 |
| Visual premake `-norender` en Node | `200 hashes ok, 0 mismatches`, exit 0 |
| `git -C 0ad status` | limpio (todo en commits de `wasm-port`) |

Si todas las filas dan lo esperado, reprodujiste el estado GO del spike:
cuatro verdes verificados y el quinto (píxeles del visual premake) listo
para el paso humano en navegador.
