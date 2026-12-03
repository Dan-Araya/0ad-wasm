# Spike — Sistema de build: target Emscripten en Premake

**Fecha:** 2026-07-12 · **Rama del motor:** `wasm-port` (commits 0016–0019) ·
**Estado:** **GO** — el headless premake clava los goldens (200/200 y
501/501) y los verdes previos quedan intactos

Bitácora de problemas: `08-buildsystem-premake/BITACORA_PROBLEMAS.md` ·
Camino feliz: `08-buildsystem-premake/GUIA_REPRODUCIBILIDAD.md`

## 0. Contexto y objetivo

Los builds WASM (headless y visual) dependen de scripts manuales
(`wasm-libs/build_engine.sh`, `wasm-libs/build_visual.sh`) que compilan una
lista adivinada de archivos sin seguimiento real de dependencias. El modo de
fallo está demostrado (bitácora spike 07, P2/P3): un archivo ausente de la
lista no rompe el link — por `-sERROR_ON_UNDEFINED_SYMBOLS=0` — sino que
aborta en runtime con `Aborted(missing function: ...)` críptico en el
navegador. Con el renderer entrando en su fase "decenas de archivos", esto
es EL bloqueador.

Objetivo de este spike: que **Premake calcule la lista real de archivos y
sus dependencias** para el target WASM, coexistiendo con los scripts (que
no se tocan). Enfoque pragmático decidido de antemano: **ninguna
toolset/platform Emscripten global** ni reescritura de `extern_libs5.lua`;
una configuración que reusa la lógica existente de qué-se-compila y emite
flags de emcc.

Regla sagrada: los tres verdes (nativo / headless WASM / visual WASM) no se
rompen. El nativo es el oráculo: cualquier cambio a premake debe dejar su
generación **byte-idéntica**.

---

## 1. Fase A — Reconocimiento (sin modificar nada)

### 1.1 Cómo define proyectos el Premake de 0 A.D.

`build/premake/premake5.lua` (1673 líneas, Premake **5.0.0-beta7** bundled
en `libraries/source/premake-core/bin/premake5`):

- **Un workspace** `pyrogenesis` (`configurations { "Release", "Debug" }`),
  `location` = opción `--outpath` (así genera `update-workspaces.sh` en
  `build/workspaces/gcc/`). `targetdir` global → `binaries/system`.
- **El motor se parte en static libs** (`setup_all_libs()`): `network`,
  `rlinterface`, `dapinterface`*, `tinygettext`, `lobby` (variante stub con
  `--without-lobby`), `simulation2`, `scriptinterface`, `engine` (ps +
  soundmanager + maths + i18n), `graphics` (graphics + renderer + backends
  gl/vulkan/dummy + mikktspace/ogre3d_preprocessor/vma), `atlas`
  (GameInterface, **incondicional** — no lo quita `--without-atlas`),
  `gui`, `lowlevel` (lib/ + sysdep por arch/OS), `gladwrapper` (loaders
  glad por plataforma).
- **Cada proyecto declara `source_dirs`** y `project_add_contents()` hace
  `files { dir .. "*.cpp", ... }` por directorio — la lista de archivos la
  computa Premake al generar, y los makefiles gmake resultantes compilan
  con `-MF obj.d` (dependencias reales por objeto: tocar un header
  recompila lo que corresponde). Esto es exactamente lo que los scripts no
  tienen.
- **`setup_main_exe()`**: proyecto `pyrogenesis` = `main.cpp` + link de
  todas las static libs (`linkgroups 'On'` → `--start-group ... --end-group`,
  que wasm-ld acepta y además resuelve archives sin sensibilidad al orden).

### 1.2 Dónde vive la selección de plataforma/toolset

- **OS**: `os.istarget("windows"|"linux"|"macosx"|"bsd")` disperso +
  la tabla `sysdep_dirs = { linux = { "lib/sysdep/os/linux", "lib/sysdep/os/unix" }, ... }`
  indexada por `os.target()`, + `lib/sysdep/os/unix/x` para X11 en linux.
- **Arquitectura**: variable global `arch` detectada con `cc -dumpmachine`
  (o forzada: `--android` ⇒ `arch = "arm"`); selecciona
  `lib/sysdep/arch/<arch>/`. No existe `lib/sysdep/arch/wasm32/` — con
  `arch = "wasm32"` ninguna rama matchea y no se agrega ningún dir de arch
  (coincide con el binario golden: los umbrella de arch se filtran del
  link en el script manual).
- **Toolset**: no se fija — los makefiles generados llevan
  `ifeq ($(origin CC), default) CC = gcc endif` (ídem CXX/AR), o sea que
  `emmake make` (o `make CC=emcc CXX=em++ AR=emar`) los redirige a
  Emscripten **sin tocar Premake**. `LINKCMD = $(CXX) -o $@ $(OBJECTS)
  $(ALL_LDFLAGS) $(LIBS)` → em++ linkea y emite `.js+.wasm+.data`.
- **Libs externas**: `extern_libs5.lua` define la tabla global
  `extern_lib_defs` con closures `compile_settings` / `link_settings` por
  lib; en linux casi todas llaman `pkgconfig.add_includes/add_links` (corre
  pkg-config del host **en tiempo de generación**). `link_settings` solo se
  aplica a proyectos no-StaticLib (el exe). Si pkg-config falla, el módulo
  captura salida vacía y sigue (no aborta) — relevante porque el entorno de
  generación nativo original ya no existe (§1.6).

### 1.3 Mecanismos stock reutilizables (el 80 % del trabajo ya existe)

| Opción stock | Efecto que necesitamos |
|---|---|
| `--minimal-flags` | quita `optimize Speed`, `-Wall/-Wextra`, `-fstack-protector-strong`, FORTIFY, `-march=`, `-fPIC`, `-Wl,--no-undefined/--as-needed/-z,relro` — casi todo lo que emcc no debe ver |
| `--strip-binaries` | `symbols Off` → sin `-g` (como los scripts) |
| `--without-pch` | sin PCH; define `CONFIG_ENABLE_PCH=0` (los scripts lo dejan indefinido ⇒ mismo valor efectivo en `#if`) |
| `--gles` | `CONFIG2_GLES=1` global + gladwrapper usa `glad/src/gles2.cpp` — exactamente el modo del build visual |
| `--without-audio/-lobby/-nvtt/-miniupnpc` | los mismos `CONFIG2_*=0` que definen los scripts (lobby además compila el stub de XmppClient del commit `3db02d3f`) |
| `--without-tests/-atlas/-dap-interface` | menos proyectos (sin cxxtestgen, sin wx-config, sin dapinterface) |
| `--android` | **precedente de diseño**: modo cross-compile pragmático vía `newoption` + guardas puntuales, sin toolset nueva |

### 1.4 Qué compila el script a mano vs. qué computaría Premake

El set efectivo del script **no es su lista**: es "lo que sobrevivió".
`build_engine.sh` compila 8 dirs con `find -maxdepth 4` + 35 singles de
graphics/renderer, con `|| true` (el error de compilación se traga) y link
de "todos los `.o` que existan" tras un filtro por nombre. Auditoría de
`obj-full/` (333 objetos) contra el árbol:

- **`ps/GameSetup/HWDetect.cpp` falló en silencio desde siempre** (no
  encuentra `freetype/fttypes.h`) — el binario golden NO lo contiene y
  nadie lo supo hasta esta auditoría. Mismo mecanismo exacto que P2/P3 del
  spike 07 (`lib/ogl.cpp`, `graphics/Color.cpp`).
- **`simulation2/docs/*.cpp`** (ejemplos de documentación) se intentan
  compilar — Premake nativo jamás los incluye (sus `source_dirs` son
  explícitos).
- **Colisión de nombres de objeto**: `os/bsd/dir_watch.cpp` y
  `os/osx/dir_watch.cpp` mapean ambos a `lib_dir_watch.o` (se pisan; hoy
  irrelevante porque ambos fallan, pero el esquema lo permite en paralelo).
- **Strays**: quedan linkeados `lib_simd.o` (¡`arch/x86_x64/simd.cpp`!),
  `lib_acpi.o` (`os/win/acpi.cpp`) y `lib_lcpu.o` (`os/linux/lcpu.cpp`)
  porque compilan bajo emcc y el filtro por nombre no los conoce. `lcpu`
  es además **necesario** (implementa `os_cpu_*`;
  `os/emscripten/emscripten.cpp` solo aporta `sys_ExecutablePathname`).
- El set visual = objetos headless + 18 archivos GLES + entry visual, con
  **mezcla ODR deliberada** (solo esos 18 ven `CONFIG2_GLES=1`).

Premake, con sus `source_dirs` de siempre, computa el set completo por
proyecto: `ogl.cpp` y `Color.cpp` (los dos aborts del spike 07) están en
él **por construcción**. La diferencia exacta script-vs-premake se mide en
la Fase C con las listas de objetos de los makefiles generados.

### 1.5 Punto de inyección elegido

**`newoption --emscripten[=headless|visual]`** en `premake5.lua` (análogo a
`--android`), con toda la lógica nueva en un módulo aparte
**`build/premake/emscripten5.lua`** cargado solo bajo la opción. Razones:

1. **Riesgo de contaminación mínimo y demostrable**: sin la opción no se
   ejecuta ni una línea nueva; la prueba es un byte-diff de la generación
   nativa pristine-vs-modificada (§2).
2. **Nada de toolset/platform global** (decisión de alcance): el redirect a
   emcc lo hace `emmake` sobre los makefiles generados (mecanismo
   `$(origin CC)` estándar de Premake, §1.2).
3. **`extern_libs5.lua` intacto**: `extern_lib_defs` es una tabla global;
   el módulo la **sobreescribe entrada por entrada después del `dofile`**
   (spidermonkey → `wasm-libs/sm-include` + `sm_full.a`; libxml2 → build
   wasm; sdl/zlib/libpng → ports de emcc; boost/fmt/icu/enet/curl/sodium →
   headers del sysroot del spike 03 header-only, sin link — el mismo patrón
   verificado del binario golden).
4. **Workspace separado** vía `--outpath` (fuera de `0ad/`:
   `0ad-wasm/build-premake-wasm/<modo>/`), `targetdir` propio → jamás pisa
   `binaries/system`, `obj-full/` ni `obj-visual/`.
5. Dos modos = dos generaciones (headless/visual) reusando los mismos
   proyectos; solo cambian entry point, `--gles` y flags de link WebGL.

Descartados: platform/toolset Premake global (prohibido por alcance y beta7
no trae toolset emcc); `--os=emscripten` (requiere registrar un system
nuevo = platform global); reescribir listas de archivos por modo (repetiría
la curaduría manual que queremos matar).

### 1.6 Hallazgo colateral (bloqueador humano potencial)

Los makefiles nativos existentes (`build/workspaces/gcc`, jun 18) referencian
`-isystem /tmp/sysroot/...` — el sysroot de RPMs extraídos con el que se
generó el build nativo de referencia (receta en
`spikes/01-findings/BUILD_LESSONS.md`). **/tmp/sysroot ya no existe**: el
binario nativo sigue válido (y es intocable), pero un rebuild incremental
nativo hoy fallaría por headers ausentes hasta reconstruir ese entorno.
Independiente de este spike; conviene decidir si mover ese sysroot a una
ruta persistente.

---

## 2. Fase B — Configuración Emscripten en Premake

### 2.1 Qué se añadió (rama `wasm-port`)

1. **`build/premake/emscripten5.lua` (archivo nuevo, ~150 líneas)** — todo
   el conocimiento WASM en un solo lugar:
   - Overrides de `extern_lib_defs` (tras el `dofile` de
     `extern_libs5.lua`, que queda **intacto**): spidermonkey →
     `wasm-libs/sm-include` + `sm_full.a`; libxml2 → build wasm; sdl/zlib/
     libpng → ports de Emscripten (`-sUSE_*`); boost/enet/icu/curl/sodium/
     fmt → headers del sysroot spike 03, sin link (patrón golden);
     iconv/openal/vorbis/miniupnpc/valgrind/freetype → neutralizados (nada
     de pkg-config del host en los makefiles wasm).
   - `emscripten_set_build_flags()`: `-fexceptions`, sin debug info.
   - `emscripten_setup_main_exe()`: `targetextension(".js")` y la línea de
     link exacta de los scripts verificados (`-O2`, `-sUSE_SDL=2`,
     `-sUSE_LIBPNG`, `-sUSE_ZLIB=1`, `-sSTACK_SIZE=8M`,
     `-sINITIAL_MEMORY=512M`, `-sALLOW_MEMORY_GROWTH=1`,
     `-sERROR_ON_UNDEFINED_SYMBOLS=0`, `--preload-file assets@/`; visual
     añade `-sMIN/MAX_WEBGL_VERSION=2`).

2. **`build/premake/premake5.lua` — 17 retoques guardados** con
   `_OPTIONS["emscripten"]`, todos inertes sin la opción:
   `newoption --emscripten[=headless|visual]`; `arch = "wasm32"` (rama
   nueva del if de detección, como `--android`); `dofile("emscripten5.lua")`;
   sin `NDEBUG/CONFIG_FINAL` (paridad con los scripts); hook de flags;
   `sysdep_dirs.emscripten = { os/emscripten, os/unix }` + `lcpu.cpp`
   explícito (impl. `os_cpu_*`, el mismo objeto del binario golden); sin
   X11/EGL/GLX; entry `main_wasm[_visual].cpp` en vez de `main.cpp`; sin
   `rt/dl/-pthread/-rpath/--no-undefined`; `targetdir` = `<outpath>/bin`
   (jamás `binaries/system`); sin `Collada`; `removefiles` de los 6
   archivos FreeType-dependientes (HWDetect, Font, FontManager,
   FontMetrics, TextRenderer, Renderer — ninguno está en los links
   verificados; estrategia FreeType pendiente, spike 07 §6).

### 2.2 Generación y build

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/headless --emscripten=headless \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
# (visual: --emscripten=visual --gles y otro --outpath)

source ~/emsdk/emsdk_env.sh
cd ../../../build-premake-wasm/headless
emmake make -j$(nproc) config=release    # emmake fija CC/CXX/AR=em(cc|++|ar)
```

El redirect de toolchain no necesita nada de Premake: los makefiles llevan
`ifeq ($(origin CC), default)` y `emmake` los resuelve. Los objetos se
compilan con `-MD -MP -MF obj.d` → **dependencias reales por header**, el
valor central del spike. 13 proyectos, workspace y objetos íntegramente en
`build-premake-wasm/` (ni `obj-full/` ni `obj-visual/` ni
`binaries/system` se tocan).

### 2.3 Trampas de generación encontradas (y resueltas)

| Trampa | Síntoma | Resolución |
|---|---|---|
| `links { "/abs/foo.a" }` se parte en `-L dir -lfoo.a` | `-lsm_full.a` ilegible para wasm-ld | pasar los `.a` por `linkoptions` (lld resuelve archives sin sensibilidad al orden) |
| el toolset gcc de beta7 emite **`-s` pelado** al link salvo `symbols "On"` | emcc lo parsearía como inicio de setting `-s X=Y` | `symbols "On"` + `buildoptions -g0` posterior (gana el último `-g*`) |
| `--strip-binaries` = `symbols Off` | mismo `-s` | no usar la opción en generación wasm |

### 2.4 Regla sagrada — verificación de no-contaminación

Tras **cada** cambio a `premake5.lua`: regeneración nativa
pristine-vs-modificada en directorios scratch con los argumentos del build
nativo de referencia (`--without-audio --without-lobby --without-nvtt
--without-atlas --without-tests`) y `diff -r` → **byte-idéntica en todas
las iteraciones**. `build/workspaces/gcc/`, `binaries/system/` y los
árboles de objetos manuales no se tocaron en ningún momento (la
generación wasm escribe solo en `build-premake-wasm/`).

## 3. Fase C — Build de prueba y verificación contra goldens

### 3.1 El build headless compila, linkea y VERIFICA — GO

Primer build completo (`emmake make -k -j8 config=release`): **~700
archivos, solo 3 clases de error** — y las tres son exactamente la clase de
problema que el spike existe para hacer visible (antes eran fallos
silenciosos del `|| true` o aborts en runtime):

| Error | Causa raíz | Fix (rama `wasm-port`) |
|---|---|---|
| `posix_aio.h:59: field has incomplete type 'struct sigevent'` (4 objetos de lib/file) | el `time.h` de musl solo forward-declara `sigevent`; la definición vive en `signal.h`. El build manual lo tapaba por orden de includes distinto (pch de engine para todos) | `#include <signal.h>` bajo `OS_EMSCRIPTEN` en el stub de `aiocb` |
| `Device.cpp: no matching function for call to 'ogl_Init'` | bajo Emscripten los headers SDL no definen `SDL_VIDEO_DRIVER_X11/WAYLAND`, así que Device.cpp llama la variante de 1 argumento — pero `ogl.h` declaraba la de 3 (display/subsystem) por ser `!OS_MACOSX && !CONFIG2_GLES` | Emscripten usa la variante solo-loader: `!OS_EMSCRIPTEN` en la selección de prototipo (`ogl.h`, `ogl.cpp` ×2) |
| `SoundGroup.cpp:127: no member named 'numbers' in std` | `#include <numbers>` estaba dentro de `#if CONFIG2_AUDIO`, pero `std::numbers::pi_v` se usa en el constructor (fuera del guard); libstdc++ lo arrastraba transitivamente, libc++ no | mover el include fuera del guard (fix portable sin guard, upstreameable) |

Tras los fixes, el **seguimiento real de dependencias hizo su trabajo**:
tocar `posix_aio.h` / `ogl.h` recompiló automáticamente sus dependientes
(los `.d` por objeto), sin borrar objetos a mano — la trampa documentada en
la cabecera de `verify.sh` («el build es incremental por EXISTENCIA de
objetos») desaparece.

Artefactos: `build-premake-wasm/headless/bin/pyrogenesis.{js,wasm,data}` —
wasm 9.28 MB (manual: 9.18 MB), **`.data` byte-idéntico** al del build
manual (mismos assets, mismo empaquetado).

### 3.2 Verificación contra los goldens congelados

Réplica exacta de la semántica de `verify.sh` (que no se toca) sobre el
binario premake:

| Replay | Turnos | Resultado | Exit |
|---|---|---|---|
| `verify_commands.txt` (mainland, 2 petra) | 200 | **200/200 `hash ok`, 0 mismatch, `Replay complete`** | 0 |
| `verify2_commands.txt` (anatolian, 3 petra) | 501 | **501/501 `hash ok`, 0 mismatch, `Replay complete`** | 0 |

**GO: el build premake es funcionalmente idéntico al manual frente al
oráculo.** Y con una propiedad extra: el binario premake linkea *más*
código que el golden (gui completo, atlas GameInterface, soundmanager
stub-audio, backend gl+vulkan, rlinterface, lobby stub — los módulos que
`PlatformStubs.cpp` sustituía; los globals `g_GUI`/`g_AtlasGameLoop`/
`g_SoundManager` ahora son los reales) y los hashes siguen clavados
701/701: el código muerto adicional no perturba el determinismo.

### 3.3 La comparación de listas (el porqué del spike, cuantificado)

Fuentes que computa premake para el target: **493** `.cpp`. Objetos del
link golden manual: **325**. Diferencia: **172 archivos que premake compila
y el build manual no conocía** — cada uno un abort críptico en potencia al
crecer el renderer: `renderer/backend/` 37 (incl. vulkan), `tools/atlas/`
23, `gui/` 32, `soundmanager/` 10, singles de `renderer/` (WaterManager,
VertexBuffer*, ParticleRenderer…), `lobby/scripting` 3, mikktspace/glad/
ogre3d, `rlinterface`. Los dos aborts del spike 07 (`lib/ogl.cpp`,
`graphics/Color.cpp`) están en el set premake **por construcción**.

En sentido inverso solo quedan fuera: `lib_simd.o` y `lib_acpi.o` (strays
de arch ajena que el script linkeaba por accidente, muertos en el replay) y
`zz_stubs_Platform.o` (innecesario: los módulos reales aportan los
globals). Bonus estructural: los tres `Device.cpp` (gl/vulkan/dummy)
conviven como `Device.o/Device1.o/Device2.o` — el esquema manual de
nombres los habría pisado entre sí en paralelo.

### 3.4 Build visual premake — compila completo y es determinista en Node

`--emscripten=visual --gles` (workspace `build-premake-wasm/visual/`):

- Compila el set **completo** bajo `CONFIG2_GLES=1` — gui, graphics,
  renderer (sin `Renderer.cpp`), backend gl GLES2 **y vulkan**, atlas,
  soundmanager — con **cero errores nuevos**: el único bit-rot GLES de
  compilación conocido ya estaba parcheado (commit 0014, spike 07). La
  "cola de bit-rot" temida resultó vacía *en compilación*; lo que quede
  aparecerá al ejecutar rutas GL en navegador, no al compilar.
- Link OK → `bin/pyrogenesis.{js,wasm,data}` (wasm 9.77 MB).
- Determinismo (la mitad del target verificable en Node, flag `-norender`
  del spike 07): `node bin/pyrogenesis.js -replay=verify_commands.txt
  -norender` → **`Replay complete: 200 hashes ok, 0 mismatches`, exit 0.**
- Pendiente (humano / fase terreno real): validación de píxeles en
  navegador con este binario — sirve el harness del spike 07
  (`cp wasm-libs/visual/index.html build-premake-wasm/visual/bin/ &&
  python3 -m http.server`), incluida su receta de Chrome headless.

## 4. Estado de los verdes

| Verde | Evidencia (2026-07-12) |
|---|---|
| **Nativo** | Generación premake pristine-vs-modificada **byte-idéntica** (diff -r vacío, en cada iteración); `binaries/system/pyrogenesis` intocado (jun 18); replay nativo contra goldens incrustados HOY: **200/200 `hash ok`, exit 0** |
| **Headless WASM (manual)** | binario y `verify.sh` intocados; corrido HOY: **`REGRESSION OK (200/200)` y `REGRESSION OK (501/501)`** |
| **Visual WASM (manual)** | `wasm-libs/build-visual/` y `build_visual.sh` intocados. Nota: un rebuild limpio futuro recogería los fixes de árbol de esta sesión; los tres son inocuos para él (el de `ogl` preserva la rama GLES, `signal.h` es aditivo, SoundGroup no se compila ahí) |
| **Headless WASM (premake, NUEVO)** | **200/200 + 501/501** contra los goldens congelados, exit 0 |
| **Visual WASM (premake, NUEVO)** | compila completo (cero errores), y `-norender` en Node: **200 hashes ok, 0 mismatches, exit 0**; píxeles en navegador pendientes (§3.4) |

## 5. Recomendación sobre los scripts manuales

**Mantener la coexistencia; no retirar nada todavía** (decisión humana,
fuera de esta sesión). Criterios propuestos para retirar:

1. `build_engine.sh` puede retirarse cuando (a) alguien decida el wrapper
   de `verify.sh` para apuntar al binario premake (hoy replica sus pasos a
   mano; el script sigue clavado a `wasm-libs/build/`), y (b) el equipo
   haya corrido el flujo premake un tiempo. Funcionalmente ya es
   equivalente (mismos goldens) y superior (dependencias reales, errores
   ruidosos).
2. `build_visual.sh` solo cuando el target visual premake compile completo
   (cola de bit-rot GLES + estrategia FreeType, §6) y el terreno se haya
   validado en navegador con ese binario.
3. Los goldens y `verify.sh` no se tocan en ningún escenario.

## 6. Bloqueadores humanos

1. **Estrategia FreeType** (heredado del spike 07 §6, sigue abierto):
   cross-compilar freetype2-wasm32 (~1 lib más, mecánica como libxml2),
   usar el port de emcc (`-sUSE_FREETYPE=1`, requiere red la primera vez),
   o stubear CFontManager. Hoy `--emscripten` excluye 6 archivos
   (`HWDetect`, `Font*`, `TextRenderer`, `Renderer.cpp`) vía `removefiles`
   declarado; la decisión levanta esas exclusiones.
2. **Entorno de generación nativo volátil**: los makefiles nativos
   referencian `/tmp/sysroot` (ya inexistente). El binario nativo sigue
   válido, pero un rebuild incremental nativo fallaría hasta reconstruir
   ese sysroot (receta: `spikes/01-findings/BUILD_LESSONS.md`). Decidir
   ubicación persistente.
3. **Retiro de los scripts**: criterios en §5; la decisión es humana.
4. **Cola de bit-rot GLES del target visual** (lista §3.4): presupuestarla
   como parte de la fase "terreno real".
5. **`-sERROR_ON_UNDEFINED_SYMBOLS=1`**: alcanzable cuando icu/curl/enet/
   sodium dejen de ser header-only (builds wasm32 reales o exclusión a
   nivel de código); hoy el =0 sigue siendo necesario y los símbolos
   ausentes son los mismos del build manual verificado.
