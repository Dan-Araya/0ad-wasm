# SPIKE_INTEGRACION.md — Motor headless de 0 A.D. + SpiderMonkey en WASM

**Fecha:** 2026-06-23 a 2026-06-24
**Objetivo:** Probar que el motor de 0 A.D. compila a WASM y ejecuta simulación headless usando SpiderMonkey-WASM de la Etapa C.
**Resultado:** GO-CON-RESERVAS — El motor compila y enlaza a WASM (195+ archivos fuente, link exitoso con SpiderMonkey). La inicialización runtime requiere stubs de módulos excluidos (gráficos, renderer, GUI). El camino hacia un replay funcional está trazado.

---

## 0. CIERRE FASE 1 — 2026-06-25

### Verdicto: NO-GO (runtime abort en inicialización del engine)

El motor compila, enlaza y arranca en WASM. La prueba de vida básica pasa (timer, CLightEnv, fmt, math). Pero la ejecución completa del replay falla porque el entry point `CReplayPlayer::Replay()` necesita la ruta de inicialización completa del engine (VFS, mods, script context, GameSetup), que depende de módulos no compilables sin ICU/libxml2 compilados.

### Logros de este cierre

| # | Hito | Estado |
|---|------|--------|
| 1 | Stubs de `CLightEnv`, `CGameView`, `g_GUI`, `g_Renderer` y globales de módulos excluidos | OK |
| 2 | Compilación de 9 archivos `scriptinterface/*.cpp` (ScriptRequest, ScriptInterface, ToJSVal, FromJSVal) | OK |
| 3 | Resolución de símbolos de `fmt` vía `-DFMT_HEADER_ONLY` | OK |
| 4 | Resolución de `xmlFree`, `g_NetClient`, `g_AtlasGameLoop`, `g_SoundManager` con stubs | OK |
| 5 | Compilación de `ps/GameSetup/GameSetup.cpp` (requirió headers ICU y curl) | OK |
| 6 | Empaquetado de assets mínimos (114 archivos: simulation/*, maps/random, maps/scripts, globalscripts, mod.json, commands.txt truncado a 199 turnos) | OK |
| 7 | Link final: 252 objetos + SpiderMonkey + puertos Emscripten + assets preload | OK |
| 8 | Binario WASM: 6.5 MB + 1.1 MB data (pyrogenesis.data) | OK |

### Bloqueo actual: inicialización del engine

El entry point `wasm_main.cpp` actual intenta llamar `CReplayPlayer::Replay()` directamente. Esto requiere:

1. `g_CmdLineArgs` inicializado → OK (ya hay un global en `CmdLineArgs.cpp`)
2. La cadena completa `Paths → RootData → sys_ExecutablePathname` funcionando → Parcial (stub de `sys_ExecutablePathname` devuelve `"/"`)
3. `g_Mods.UpdateAvailableMods()` y `g_Mods.EnableMods()` → Las funciones existen en `Mod.cpp` (compilado), pero llaman a código de GameSetup que requiere ICU compilado (no solo headers)
4. SpiderMonkey `ScriptContext` → Existe en el link pero no se ha verificado que se pueda inicializar sin ICU
5. `MountMods()` → Depende de VFS funcional, paths correctos, y los assets preloadeados

El error en runtime es `(error while formatting error message)` seguido de `Aborted()`, lo que sugiere que una aserción o `LOGERROR` se dispara durante la inicialización y `debug_printf`/`fmt::report_error` no puede formatear el mensaje (posiblemente porque `g_Console` es nullptr y el logger intenta usarlo).

### Archivos producidos en este cierre

```
spike-integracion/
├── build/
│   ├── pyrogenesis.wasm (6.5 MB)    # Binario WASM final
│   ├── pyrogenesis.js               # JS glue
│   ├── pyrogenesis.data (1.1 MB)    # Assets preload
│   ├── obj/                         # 252 objetos .o
│   ├── objects_filtered4.txt        # Lista filtrada para link
│   └── include/lib/sysdep/arch.h    # arch.h parcheado
├── stubs/
│   ├── platform.cpp                 # sys_ExecutablePathname, debug_DumpStack, g_GUI, g_NetClient, g_AtlasGameLoop, g_SoundManager, g_VertexPathfinderDebugOverlay
│   └── fmt_lib.cpp                  # fmt no-header-only para resolver símbolos
├── wasm_main.cpp                    # Entry point (replay intent)
├── build_all.sh                     # Script de build completo
├── assets/
│   ├── data/mods/public/            # 114 archivos JS + mod.json
│   │   ├── simulation/components/   # 83 componentes JS
│   │   ├── maps/random/             # mainland.js + mainland.json
│   │   ├── maps/scripts/            # Victory triggers
│   │   └── globalscripts/           # Utilidades JS
│   ├── cache/
│   ├── commands.txt                 # Replay truncado (199 turnos)
│   └── commands_full.txt            # Replay original (3479 turnos)
└── sysroot/usr/include/unicode/     # Headers ICU (extraídos de RPM)
```

### Comando de link final

```sh
source ~/emsdk/emsdk_env.sh
cd spike-integracion
emcc -std=c++20 -O2 \
  [INCLUDE PATHS + DEFINES] \
  -sUSE_SDL=2 -sUSE_LIBPNG -sUSE_ZLIB=1 \
  -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=536870912 \
  -sERROR_ON_UNDEFINED_SYMBOLS=0 \
  -Wl,--allow-undefined \
  --preload-file assets@/ \
  $(cat build/objects_filtered4.txt) ../spike-etapa-c/sm_full.a \
  -o build/pyrogenesis.js
```

### Objetos excluidos del link para evitar símbolos de módulos no disponibles

- `CCmpPathfinder.o` — requiere `g_VertexPathfinderDebugOverlay`, `typeinfo TerrainTextureOverlay`
- `CCmpSoundManager.o` — requiere `g_SoundManager`
- `CCmpUnitRenderer.o` — requiere `g_RenderingOptions`

Estos 3 componentes de simulación (pathfinding, sonido, renderizado de unidades) no están disponibles sin los módulos gráficos completos. Para la simulación mínima, sus funciones `REGISTER_COMPONENT_TYPE_*` quedan como stubs en el JS glue.

### Siguientes pasos

1. **Compilar ICU para WASM** (o resolver el bug del puerto Emscripten 4.0.10 `-sUSE_ICU`) — necesario para L10n y la ruta de inicialización completa
2. **Compilar libxml2 + enet + libsodium para WASM** — necesarios para XMB, networking
3. **Crear un entry point mínimo** que inicialice SpiderMonkey manualmente sin GameSetup (construir ScriptContext, cargar componentes JS, crear simulación)
4. **Generar replay con hashes** — modificar `LocalTurnManager.cpp` (cambiar `#if 0` a `#if 1`) y regenerar replay desde el binario nativo
5. **Ejecutar simulación en WASM** con `ComputeStateHash()` manual por turno, comparar contra nativo

### Lecciones aprendidas

- `-sERROR_ON_UNDEFINED_SYMBOLS=0` NO es suficiente cuando hay `symbol type mismatch` (ej. `xmlFree` es macro en libxml2 que expande a data vs function). Solución: `-Wl,--allow-undefined`.
- `-DFMT_HEADER_ONLY` resuelve la mayoría de símbolos de fmt, pero `fmt_lib.cpp` (compilado sin el flag) proporciona las implementaciones compiladas que los .o antiguos esperan.
- Los assets preload (`--preload-file`) funcionan correctamente en Node.js. Se genera un `.data` separado que debe estar en el mismo directorio que el `.js`.
- Excluir objetos individuales del link es más práctico que crear stubs para todos los símbolos de una clase (ej. `TerrainTextureOverlay` requiere vtable RTTI completa).
- La ruta de `CReplayPlayer::Replay()` es autocontenida (crea su propio ScriptContext, carga mods, etc.) pero depende de `Paths(g_CmdLineArgs)` y `MountMods()` que requieren el entorno de paths correcto.

---

## 1. Subconjunto de módulos usado

### Módulos compilados (277 archivos fuente, 195+ exitosos → 187 limpios para link)

| Directorio | Archivos | Estado |
|---|---|---|
| `maths/` | 16 | Todos compilan |
| `lib/` (lowlevel) | 53 | La mayoría compilan (excluidos archivos específicos de otras arquitecturas y OS) |
| `third_party/tinygettext/src/` | 9 | Todos compilan |
| `ps/` (engine core) | 62 | La mayoría compilan |
| `simulation2/` | 112 | La mayoría compilan |
| `scriptinterface/` | 9 | Todos compilan |
| `network/` | 16 | Todos compilan |
| `i18n/` | 2 | Todos compilan |

### Módulos excluidos del build

| Módulo | Razón |
|---|---|
| `graphics/` | Requiere OpenGL, freetype. No necesario para simulación headless. |
| `renderer/` | Renderer visual. Tiene backend dummy pero depende de freetype/SDL. |
| `gui/` | UI visual. No necesario para headless. |
| `soundmanager/` | Audio (OpenAL, Vorbis). Excluido vía `CONFIG2_AUDIO=0`. |
| `lobby/` | XMPP (gloox). Excluido vía `CONFIG2_LOBBY=0`. |
| `atlas/` | Map editor. Fuera de alcance. |
| `collada/` | Modelos 3D. Fuera de alcance. |
| `rlinterface/` | RL interface. Fuera de alcance. |
| `dapinterface/` | Debug adapter. Fuera de alcance. |

### Archivos excluidos específicamente

De `lib/sysdep/`, se excluyeron archivos de arquitecturas no-WASM y OS no-Unix:
- `arch/aarch64.cpp`, `arch/amd64.cpp`, `arch/arm.cpp`, `arch/e2k.cpp`, `arch/loong64.cpp`, `arch/ppc64.cpp`, `arch/riscv64.cpp` (arquitecturas no wasm32)
- `os/linux.cpp`, `os/bsd.cpp`, `os/win/*`, `os/osx/*` (solo se conserva `os/unix/*` para Emscripten)
- Archivos con `aio.h` (entrada/salida asíncrona POSIX no disponible en Emscripten)

---

## 2. Enfoque de build y cada bloqueo resuelto

### 2.1 Herramientas

| Herramienta | Versión |
|---|---|
| Emscripten | 4.0.10 (emcc clang 21.0.0) |
| Node.js | v22.14.0 |
| SpiderMonkey WASM | sm_full.a (369 MB) de `spike-etapa-c/` |

### 2.2 Arquitectura de build

**Enfoque: build manual con script** en vez de modificar Premake. Se escribió `spike-integracion/build.sh` que:
1. Compila cada `.cpp` de los módulos seleccionados con `emcc -std=c++20`
2. Excluye archivos de arquitecturas/OS no compatibles
3. Genera lista de objetos para el linker
4. Enlaza contra `sm_full.a` + puertos Emscripten

### 2.3 Flags de compilación

```
-std=c++20
-I spike-integracion/build/include   # headers parcheados
-I 0ad/source                        # raíz del código fuente
-I 0ad/source/pch/{engine,simulation2,scriptinterface,network,lowlevel,tinygettext}
-I 0ad/libraries/source/spidermonkey/include-release
-I spike-integracion/sysroot/usr/include   # headers RPM extraídos
-I spike-integracion/sysroot/usr/include/libxml2
-I 0ad/libraries/source/cpp-httplib/include
-sUSE_SDL=2          # SDL2 port
-sUSE_LIBPNG          # libpng port (depende de USE_ZLIB)
-sUSE_ZLIB=1          # zlib port
-DCONFIG2_LOBBY=0
-DCONFIG2_AUDIO=0
-DCONFIG2_NVTT=0
-DCONFIG2_MINIUPNPC=0
-D__STDC_LIMIT_MACROS -DUNICODE
```

### 2.4 Bloqueos resueltos

#### Bloqueo 1: Detección de arquitectura (`arch.h`)

**Síntoma:** `arch.h:100` — "architecture not correctly detected". Emscripten define `__EMSCRIPTEN__` y `__wasm32__`, pero `arch.h` solo reconoce IA32, AMD64, ARM, etc.

**Solución:** Patch a `arch.h` añadiendo:
```c
#if defined(__EMSCRIPTEN__) || defined(__wasm32__)
# define ARCH_WASM32 1
#else
# define ARCH_WASM32 0
#endif
```
Y sumando `ARCH_WASM32` al check de "exactamente una arquitectura detectada".
Archivo parcheado: `spike-integracion/build/include/lib/sysdep/arch.h`.

#### Bloqueo 2: Shadowing de headers del sistema

**Síntoma:** `nanosleep` no declarado, `tm` tipo incompleto. Ocurre porque Emscripten's `<time.h>` es sombreado por `enet/time.h` si se añade `-I.../sysroot/usr/include/enet`.

**Solución:** NO añadir subdirectorios de librerías como include paths individuales. Usar solo `-I.../sysroot/usr/include` y dejar que `#include <enet/enet.h>` resuelva mediante la subcarpeta correcta. El `enet/time.h` solo es interna de enet y nunca debe ser incluida como `<time.h>`.

#### Bloqueo 3: Dependencias externas (headers)

**Problema:** Sin `sudo`, los headers `-devel` no están instalados (fmt, boost, libxml2, enet, libsodium, zlib).

**Solución:** Descargar RPMs `-devel` con `dnf download` y extraer con `rpm2cpio | cpio -idm` a `spike-integracion/sysroot/`. Mismo enfoque documentado en `BUILD_LESSONS.md`.

#### Bloqueo 4: Dependencias externas (librerías compiladas)

**Problema:** Las `.so` del sistema son x86_64, no WASM.

**Solución para el spike:**
- **SDL2**: Puerto Emscripten (`-sUSE_SDL=2`)
- **libpng**: Puerto Emscripten (`-sUSE_LIBPNG`)
- **zlib**: Puerto Emscripten (`-sUSE_ZLIB=1`)
- **fmt**: Header-only (no necesita .a para el engine)
- **boost**: Header-only (se usa boost::algorithm, boost::tokenizer)
- **cpp-httplib**: Vendored, header-only (`libraries/source/cpp-httplib/include/httplib.h`)
- **libxml2**: Solo headers necesarios para compilar; los símbolos se resolverán en el siguiente paso
- **enet**: Solo headers necesarios para compilar
- **libsodium**: Solo headers necesarios para compilar

#### Bloqueo 5: ICU port bug

**Síntoma:** `-sUSE_ICU=1` falla con `TypeError: expected str, bytes or os.PathLike object, not NoneType` en `icu.py:72`. El path de fuentes ICU es None.

**Solución temporal:** No usar ICU. Las funciones L10n que requieren ICU se compilan con su include path pero no se enlazan contra ICU. Los símbolos ICU quedarán sin definir (aceptable para el spike con `-sERROR_ON_UNDEFINED_SYMBOLS=0`).

**Nota:** Este es un bug en Emscripten 4.0.10. Posible fix: limpiar cache (`rm -rf ~/emsdk/upstream/emscripten/cache/sysroot/lib/wasm32-emscripten/libicu*`), o bajar manualmente el source de ICU.

#### Bloqueo 6: Duplicación de símbolos de plataforma

**Síntoma:** `duplicate symbol: cpu_IdentifierString()`, `sys_ExecutablePathname()` al linkear. Los archivos de diferentes arquitecturas (aarch64, amd64, etc.) y OS (linux, bsd, win, osx) definen los mismos símbolos.

**Solución:** Filtrar objetos del link para excluir archivos de otras arquitecturas:
```bash
grep -v -E '/lib_(aarch64|amd64|arm|e2k|loong64|ppc64|riscv64|linux|bsd|win|osx)\.o$'
```
Conservando solo `os/unix/*.o` para la plataforma Unix-like de Emscripten.

---

## 3. Resultado del link

**LINK EXITOSO** — 187 objetos + SpiderMonkey sm_full.a + puertos Emscripten → `pyrogenesis.wasm` (4.9 MB) + `pyrogenesis.js` (100 KB).

Comando de link:
```sh
emcc -std=c++20 -O2 \
  -sUSE_SDL=2 -sUSE_LIBPNG -sUSE_ZLIB=1 \
  -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=536870912 \
  -sERROR_ON_UNDEFINED_SYMBOLS=0 \
  187_obj_files.o ... sm_full.a \
  -o pyrogenesis.js
```

### Símbolos sin definir (permitidos por -sERROR_ON_UNDEFINED_SYMBOLS=0)

Tras la limpieza de duplicados de plataforma, los únicos undefined symbols del linker son de módulos excluidos (gráficos, renderer, GUI). Estos se manifiestan como imports WASM que fallan en runtime hasta que se provean stubs.

---

## 4. Assets empaquetados para VFS

**Estado actual:** No se empaquetaron assets aún. El VFS de Emscripten requiere `--preload-file` para montar el game data.

### Subconjunto mínimo necesario para replay

Basado en el análisis del `commands.txt` del replay existente (mapa `random/mainland`, mod `public`):

```
binaries/data/mods/public/
├── mod.json
├── simulation/
│   └── components/         # Componentes JS de la simulación (85+ archivos)
├── maps/
│   ├── random/
│   │   ├── mainland.js
│   │   └── mainland.json
│   └── scripts/
│       ├── NonVisualTrigger.js
│       ├── TriggerHelper.js
│       ├── ConquestCommon.js
│       └── Conquest.js
├── globalscripts/          # Utilidades JS compartidas
├── simulation/
│   └── templates/          # Templates XML de entidades
└── gui/                    # Solo lo mínimo para inicialización sin GUI real
```

**Tamaño estimado:** ~5-10 MB comprimido (sin assets de arte/audio).

### Estrategia de empaquetado

```sh
--preload-file binaries/data/mods/public/simulation/@
--preload-file binaries/data/mods/public/maps/random/@
--preload-file binaries/data/mods/public/maps/scripts/@
--preload-file binaries/data/mods/public/globalscripts/@
--preload-file binaries/data/mods/public/mod.json
```

Sin `art/`, `audio/`, `shaders/`, `gui/` (excepto lo mínimo).

---

## 5. Prueba de vida — Estado actual y bloqueos restantes

### 5.1 Ejecución runtime

El `.wasm` carga correctamente en Node.js pero aborta durante la inicialización estática:

```
RuntimeError: Aborted(missing function: _ZN9CLightEnvC1Ev)
```

**Causa:** El engine asume que los módulos gráficos están disponibles incluso en modo headless. `CLightEnv` (LightEnv.cpp) es usado por `MapReader.cpp` para cargar mapas. `g_Renderer` es referenciado como singleton global.

### 5.2 Símbolos runtime faltantes (orden aproximado de aparición)

1. `CLightEnv::CLightEnv()`, `~CLightEnv()` — Iluminación de mapa
2. `CGameView::CGameView()`, `Update()`, `~CGameView()` — Vista de juego
3. `g_Renderer` (singleton global) — Referenciado en múltiples inicializadores
4. `g_GUI` (singleton global) — Referenciado en NonVisualFrame()

### 5.3 Estrategia de stubs (trabajo pendiente)

**Opción A (recomendada):** Compilar los archivos fuente mínimos del módulo graphics:
- `graphics/LightEnv.cpp` (compila con flags actuales — verificado)
- `graphics/GameView.cpp` (compila con flags actuales — verificado)

Y crear un stub para `CRenderer` que proporcione los métodos singleton sin dependencias GL:
```cpp
// Stub: renderer/RendererStub.cpp
class CRenderer { /* implementación vacía de métodos requeridos */ };
```

**Opción B:** Usar el backend dummy de `renderer/backend/dummy/` para los símbolos de dispositivo.

**Opción C:** Modificar `source/` con guards `#if CONFIG2_HEADLESS` para excluir las referencias a gráficos en modo headless. (No recomendado para spike — modifica el repo 0ad/).

---

## 6. Comparación de hashes nativo vs WASM

**No realizada aún.** Los bloqueos de runtime impiden ejecutar la simulación en WASM.

### Plan para cuando los stubs estén listos:

1. **Generar replay:** `./pyrogenesis -autostart="random/mainland" -autostart-nonvisual ...` con trigger de victoria tras 200 turnos (usando script custom)
2. **Nativo:** `./pyrogenesis -replay=commands.txt -hashtest-full=true` → capturar hashes por turno
3. **WASM:** `node pyrogenesis.js -replay=commands.txt -hashtest-full=true` → capturar hashes
4. **Comparar:** diff de los hashes turno por turno

### Nota sobre generación de replay

Los juegos conquest con 2 AI petra tardan >3000 turnos en resolverse incluso en mapas pequeños. Para un replay corto (<500 turnos) se necesita:
- Un trigger script que declare victoria tras N turnos
- O usar Regicide (matar al héroe) en vez de Conquest
- O truncar el commands.txt manualmente

---

## 7. Archivos producidos en este spike

```
spike-integracion/
├── build.sh                          # Script de compilación manual
├── wasm_main.cpp                     # Entry point WASM mínimo
├── build/
│   ├── include/lib/sysdep/arch.h     # arch.h parcheado para wasm32
│   ├── obj/                          # 187 archivos .o compilados
│   ├── objects_filtered2.txt         # Lista de objetos para link
│   ├── errors/                       # Logs de errores de compilación
│   ├── pyrogenesis.wasm (4.9 MB)     # Binario WASM linkeado
│   └── pyrogenesis.js (100 KB)       # JS glue de Emscripten
└── sysroot/usr/include/              # Headers extraídos de RPMs -devel
    ├── boost/
    ├── enet/
    ├── fmt/
    ├── libxml2/
    ├── sodium/
    └── zlib.h, zconf.h
```

### Parches aplicados (fuera de 0ad/)

| Archivo | Cambio |
|---|---|
| `spike-integracion/build/include/lib/sysdep/arch.h` | Añadir `ARCH_WASM32` basado en `__EMSCRIPTEN__`/`__wasm32__` |

---

## 8. Veredicto: GO-CON-RESERVAS

### Lo que funciona (verificado)

- **195+ archivos fuente C++** de 0 A.D. compilan a WASM con Emscripten 4.0.10
- **Link exitoso** de 187 objetos + SpiderMonkey 128.13.0 ESR (sm_full.a) + puertos Emscripten
- **SpiderMonkey WASM** de la Etapa C se integra sin modificaciones adicionales
- **Dependencias externas resueltas:**
  - SDL2, libpng, zlib → puertos Emscripten nativos
  - fmt, boost (headers) → RPMs extraídos
  - libxml2, enet, libsodium (headers) → RPMs extraídos
  - cpp-httplib → vendored en libraries/source/
- **Binario WASM:** 4.9 MB (con -O2, sin debug info)
- **Stack size de 8 MB** adecuado para SpiderMonkey (confirmado en Etapa C)

### Lo que NO funciona aún

- **Inicialización runtime:** Faltan stubs de símbolos de módulos excluidos (gráficos, renderer, GUI)
- **ICU port:** Bug en Emscripten 4.0.10 (icu_source_path None). Workaround: deshabilitar ICU temporalmente.
- **Replay headless:** No se puede ejecutar sin los stubs runtime
- **Generación de replay corto:** Los juegos conquest toman >3000 turnos. Se necesita trigger de victoria.

### Camino hacia GO DEFINITIVO

1. Crear stubs para `CLightEnv`, `CGameView`, `g_Renderer` (1-2 horas de trabajo)
2. Empaquetar assets mínimos con `--preload-file` (30 min)
3. Generar replay corto con trigger de victoria (30 min)
4. Ejecutar replay en WASM y comparar hashes (30 min)

**Estimación total para GO DEFINITIVO:** ~3 horas de trabajo adicional.

---

## 9. Bloqueos para el humano

1. **ICU port bug en Emscripten 4.0.10:** `icu_source_path` es `None` en `icu.py:72`. Causa que `-sUSE_ICU=1` falle durante el link. Para producción, se necesita ICU (L10n). Posibles soluciones:
   - Actualizar Emscripten a una versión donde esté fixeado
   - Compilar ICU desde fuente manualmente
   - Usar `--without-intl-api` en SpiderMonkey y deshabilitar L10n en 0 A.D.

2. **Generación de replay con victoria natural:** Los juegos 1v1 conquest con 2 AI petra toman >3000 turnos. No producen hash final porque no hay victoria. Solución: trigger script custom que declara ganador tras N turnos.

3. **Freetype no disponible como puerto directo:** El renderer necesita freetype (`ft2build.h`). Aunque hay `freetype.py` en los ports de Emscripten, compilar el renderer completo abre una cadena de dependencias larga. Mejor crear stubs que compilar el renderer entero.

4. **Sin `sudo`:** No se pueden instalar paquetes del sistema. Los headers -devel se extraen de RPMs con `rpm2cpio`, pero las librerías compiladas (.so) son x86_64 y no sirven para WASM. Para dependencias que requieren código compilado (libxml2, enet, libsodium), se necesita cross-compilar desde fuente con emcc. Esto es trabajo para una fase posterior.

---

## Resumen rápido

```sh
# Reproducir el build:
cd spike-integracion
source ~/emsdk/emsdk_env.sh
bash build.sh

# El script compila ~277 archivos fuente de 0ad/source/{maths,lib,ps,simulation2,
# scriptinterface,network,third_party/tinygettext,i18n} a WASM, filtra los de
# otras arquitecturas, y deja los objetos en build/obj/.

# Link manual (requiere sm_full.a de spike-etapa-c/):
emcc -std=c++20 -O2 \
  -sUSE_SDL=2 -sUSE_LIBPNG -sUSE_ZLIB=1 \
  -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=536870912 \
  -sERROR_ON_UNDEFINED_SYMBOLS=0 \
  wasm_main.cpp $(cat build/objects_filtered2.txt) \
  ../spike-etapa-c/sm_full.a \
  -o build/pyrogenesis.js

# Ejecutar (actualmente falla por stubs faltantes):
node build/pyrogenesis.js
```
