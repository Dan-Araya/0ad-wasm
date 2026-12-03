# Bitácora de problemas — Fase 1: libs nativas, replay completo y determinismo

**Fecha:** 2026-07-11
**Contexto:** partiendo del cierre del Spike 03 (motor enlazado a WASM pero abortando en la inicialización por falta de libxml2/ICU compilados), esta fase debía cross-compilar libxml2, evaluar ICU y avanzar el arranque. Terminó yendo mucho más lejos: replay de 199 turnos completo en WASM y comparación de hashes contra el nativo con **GO definitivo (200/200 idénticos)**.

Este documento recoge los problemas reales en el orden en que aparecieron, con su síntoma, causa raíz y resolución. Cada uno enlaza a la sección de `GUIA_REPRODUCIBILIDAD.md` donde ya está resuelto de antemano. El documento ejecutivo con el resultado es `../../WASM_LIBS.md`.

---

## Oleada 1 — libxml2 (el problema que resultó fácil)

### 1. El build en sí: cero fricción

**Lo esperable era pelearse con autotools; no hizo falta.** `emconfigure ./configure --host=wasm32-unknown-emscripten` + `emmake make` funcionaron a la primera con libxml2 2.12.10. El `config.sub` de esa versión ya reconoce el triple de Emscripten.

**Única decisión relevante:** qué features apagar. El motor headless solo usa `xmlReadMemory` (parser DOM) y **validación RelaxNG** — así que `--with-schemas --with-regexps` deben quedar ACTIVOS (RelaxNG vive dentro de "schemas" en el configure de 2.12) y todo lo demás se puede apagar. Apagar `--without-schemas` por exceso de celo rompe `ps/XML/RelaxNG.cpp` en el link.

**Resuelto en la guía:** Sección 3.

### 2. `xmlFree` symbol type mismatch (el misterio del Spike 03, explicado)

**Síntoma (heredado):** en el Spike 03, linkear contra libxml2 daba `symbol type mismatch: xmlFree` y obligó a `-Wl,--allow-undefined`.

**Causa raíz encontrada ahora:** los headers x86_64 de Fedora tienen `LIBXML_THREAD_ALLOC_ENABLED`, que convierte `xmlFree` en una macro que expande a una **llamada de función** `(*(__xmlFree()))`. El build WASM (configure por defecto) NO define esa macro y exporta `xmlFree` como **símbolo de datos**. Los objetos del motor compilados contra los headers de Fedora referenciaban `__xmlFree` (función) que no existe en la librería WASM.

**Resolución:** recompilar los 3 archivos del motor que incluyen headers de libxml2 (`ps/XMB/XMBStorage.cpp`, `ps/XML/RelaxNG.cpp`, `ps/XML/Xeromyces.cpp`) contra los headers generados por el build WASM (`wasm-libs/install/include/libxml2`). Tras esto, `-Wl,--allow-undefined` deja de ser necesario. Los usuarios *transitivos* (que solo ven `XMBStorage.h`/`RelaxNG.h`) no necesitan recompilarse por esto: esos headers solo usan tipos puntero, cuyo layout no depende de la configuración.

**Resuelto en la guía:** Sección 3 (el rebuild completo de la Sección 5 lo subsume de todos modos).

---

## Oleada 2 — ICU (la evaluación que evitó días de trabajo)

### 3. El bug del port de Emscripten, diagnosticado y arreglado upstream

**Síntoma (heredado del Spike 03):** `-sUSE_ICU=1` → `TypeError: expected str, bytes or os.PathLike object, not NoneType` en `icu.py:72`.

**Causa raíz (leyendo `~/emsdk/upstream/emscripten/tools/ports/icu.py`):** `icu_source_path` solo se inicializa dentro de `prepare_build()`, y los creators `create_libicu_stubdata` y `create_libicu_i18n` **no lo llaman**. Si `libicu_common` está en caché pero las otras librerías no, `prepare_build()` nunca corre y el path queda `None`. Es un bug de estado de caché — por eso era intermitente.

**Estado upstream:** corregido el **2026-05-28** (PR emscripten-core/emscripten#27019, *"[ports] Initialize ICU source path early in get()"*) exactamente con este diagnóstico. Cualquier emsdk posterior lo trae; también es cherry-pickeable (~5 líneas) sobre 4.0.10.

### 4. ICU no hace falta en headless (verificado, no asumido)

**El trace que lo demuestra:**
- `CReplayPlayer::Replay()` (ps/Replay.cpp) hace su propia inicialización mínima: ScriptContext → mods → `MountMods` → `CGame`. **Nunca llama al `Init()` de GameSetup**, que es donde vive el único `new L10n` (GameSetup.cpp:620).
- Grep de `g_L10n` sobre todo `source/`: FontManager, CGUI, GUIRenderer, COList (gui/graphics, excluidos), XmppClient, GlooxConversion (lobby, excluido), Renderer (excluido), ModIo y JSInterface_Debug/L10n (solo alcanzables desde GUI JS), GameSetup Init/Shutdown (no ejecutados). **Cero usuarios en la ruta del replay.**
- Los símbolos ICU de `L10n.o` quedan como imports indefinidos que **nunca se invocan** (`-sERROR_ON_UNDEFINED_SYMBOLS=0`). El replay completo lo confirmó empíricamente.

**Decisión:** no compilar ICU. El build manual en dos etapas (`--with-cross-build`) queda documentado como no-necesario. Para la fase GUI: actualizar emsdk.

**Resuelto en la guía:** Sección 2 (nota) — no hay paso de ICU en la guía, y esa es la gracia.

---

## Oleada 3 — El arranque: del abort mudo a errores legibles

### 5. `ScriptEngine must be initialized before constructing any ScriptContexts!`

**Cuándo:** primer run tras enlazar libxml2.

**Causa raíz:** el `wasm_main.cpp` del Spike 03 llamaba a `CReplayPlayer::Replay()` directamente. El `main.cpp` nativo construye antes `ScriptEngine` (que hace `JS_Init()`), `CXeromycesEngine` (que hace `xmlInitParser()`), `TaskManager` y monta el cache en el VFS.

**Resolución:** `wasm-libs/wasm_main.cpp` nuevo que replica la ruta `-replay` nativa paso a paso: `EarlyInit() → CmdLineArgs → ScriptEngine → CXeromycesEngine → TaskManager → Paths/VFS/cache → Replay()`. `EarlyInit()` ya existe en GameSetup.o — basta llamarla.

**Resuelto en la guía:** Sección 4.1.

### 6. `missing function: debug_SetThreadName` y `XInitThreads`

**Causa raíz:** `debug_SetThreadName` solo existe en los archivos por-OS (`ldbg/bdbg/odbg/wdbg.cpp`), todos excluidos del build WASM. `XInitThreads` aparece porque GameSetup.o se compiló con `MUST_INIT_X11=1` (detección de Linux).

**Resolución:** stubs no-op en `wasm-libs/stubs/PlatformStubs.cpp` (`XInitThreads` devuelve 1 = éxito Xlib).

**Resuelto en la guía:** Sección 4.2 (los stubs ya están escritos).

### 7. `Cannot find executable (expected at '/')` + abort en `Paths.cpp:193`

**Causa raíz:** `Paths::Root()` toma `sys_ExecutablePathname()`, **verifica que el archivo exista**, le quita 2 componentes (`system/binario`) y `RootData()` le añade `data/`. El stub viejo devolvía `/`, que ni existe como archivo ni produce una raíz útil.

**Resolución:** el stub devuelve `/system/pyrogenesis` y se empaqueta un **archivo dummy** en esa ruta de los assets (porque `FileExists` se comprueba de verdad). Así la raíz queda `/` y los datos en `/data` — exactamente el layout del `--preload-file assets@/`.

**Resuelto en la guía:** Secciones 4.2 y 6.

### 8. `missing function: RealDirectory::RealDirectory` — el VFS nunca se compiló entero

**Causa raíz:** 4 archivos de `lib/file/` (`real_directory.cpp`, `io/io.cpp`, `io/write_buffer.cpp`, `archive/archive_zip.cpp`) nunca compilaron en el Spike 03: `lib/posix/posix_aio.h` hace `#include <aio.h>`, que no existe en Emscripten (solo Windows/Android/OpenBSD tienen rama alternativa).

**Trampa adicional:** `CONFIG2_FILE_ENABLE_AIO` por defecto es `0` solo en `OS_LINUX || OS_OPENBSD`. Emscripten NO es `OS_LINUX` ⇒ el default sería **1** y `io.cpp` llamaría a funciones `aio_*` de verdad. Hay que forzar `-DCONFIG2_FILE_ENABLE_AIO=0` explícitamente (afecta solo al interior de `io.cpp` — sin riesgo ODR, verificado).

**Resolución:** shim de solo-tipos `wasm-libs/include/aio.h` (struct `aiocb` + defines `LIO_*`, calcado de la rama Android/OpenBSD del propio posix_aio.h) + el define global.

**Resuelto en la guía:** Sección 5.2 (flags) — el shim ya existe.

### 9. `dir_watch_Add` indefinido al montar mods

**Causa raíz:** `MountMods` monta con `VFS_MOUNT_WATCH`, y las implementaciones de `dir_watch` son por-OS (inotify/FSEvents/RDCW) — ninguna compila en Emscripten.

**Resolución:** stubs no-op (`dir_watch_Add` resetea el PDirWatch, `dir_watch_Poll` limpia la lista). El hot-reload queda inerte, que es lo correcto headless.

**Resuelto en la guía:** Sección 4.2.

---

## Oleada 4 — El grande: ABI de SpiderMonkey (PUNBOX64 vs NUNBOX32)

### 10. `Script value conversion check failed: v.isString() ... (got type string)`

**Síntoma:** con el arranque ya funcionando, el parseo del JSON del replay falla en `Script::GetProperty(…, "mods", …)` con un mensaje absurdo: el check `v.isString() || v.isNumber() || v.isBoolean()` falla **para un valor que el propio mensaje dice que es string**.

**Causa raíz (la más importante de la fase):** los ~250 objetos del motor del Spike 03 se compilaron con `-I 0ad/libraries/source/spidermonkey/include-release`, cuyos headers los generó el **build NATIVO x86_64**: su `js-config.h` define **`JS_PUNBOX64`**. El SpiderMonkey WASM (wasm32) usa **`JS_NUNBOX32`**. Los accessors de `JS::Value` son **inline en headers**: todo el código del motor leía los bits de tag con el layout equivocado. Las llamadas *out-of-line* al JSAPI (parsear, crear contextos) funcionaban — por eso el spike llegó tan lejos sin destaparlo; solo los checks inline mentían.

**Consecuencia:** **rebuild completo del motor**. No hay reutilización posible: el pch de engine incluye headers de SM, así que TODOS los objetos estaban envenenados, incluso los de `maths/` o `lib/`.

**Resolución:** compilar contra los headers generados por el build WASM del Spike C: `mozjs-128.13.0/build-wasm/dist/include` (verificar `#define JS_NUNBOX32 1` en su `js-config.h`). Script de rebuild completo: `wasm-libs/build_engine.sh` (~340 archivos, paralelo, ~4 min).

**Resuelto en la guía:** Secciones 1 (headers) y 5.

### 11. 323 symlinks rotos en `dist/include`

**Síntoma:** `fatal error: 'js/Modules.h' file not found` — pese a que `ls` muestra el archivo.

**Causa raíz:** los headers de `dist/include` son symlinks **con ruta absoluta** hacia `…/spike-etapa-c/…`, y ese directorio se renombró a `spikes/02-sm-compilacion/` al reorganizar el repo. 323 de 327 enlaces rotos.

**Resolución:** (a) symlinks de compatibilidad en la raíz del proyecto (`spike-etapa-c → spikes/02-sm-compilacion`, `spike-integracion → spikes/03-integracion`) que reparan el árbol entero de un golpe, y (b) copia **materializada** (`cp -rL`) en `wasm-libs/sm-include/` para que futuros renombrados no vuelvan a romperlo.

**Lección:** los install-manifests de mozbuild usan symlinks absolutos; cualquier build de Mozilla que se mueva de sitio queda roto en silencio.

**Resuelto en la guía:** Sección 1.

### 12. Regresiones del rebuild: SDL y tinygettext

**Síntoma:** al recompilar todo desde cero fallan ~25 archivos que "antes compilaban": `To use the emscripten port of SDL use -sUSE_SDL=2` (ps_GameSetup, ps_Globals, network_NetClient…) y `'tinygettext/dictionary.hpp' file not found`.

**Causa raíz:** el estado de objetos del Spike 03 se había acumulado **a través de varias pasadas con flags distintos** (los scripts saltaban objetos ya existentes). El build limpio destapó que: (a) `-sUSE_SDL=2` hace falta **también en compilación** (añade el include path del port), no solo en link; (b) faltaba `-I source/third_party/tinygettext/include`.

**Resolución:** ambos flags añadidos a `FLAGS` de `build_engine.sh`. Lección: los builds incrementales con flags cambiantes mienten; el script canónico compila todo con un único set de flags.

**Resuelto en la guía:** Sección 5.2.

### 13. Símbolos duplicados al entrar objetos nuevos

**Síntoma:** `duplicate symbol: g_VertexPathfinderDebugOverlay` y luego `g_NetClient`.

**Causa raíz:** los stubs del Spike 03 definían globales de módulos "excluidos"… que en el rebuild ya no están excluidos (`simulation2/helpers/VertexPathfinder.cpp` define el primero; `network/NetClient.cpp` — que ahora compila gracias al fix de SDL — define el segundo).

**Resolución:** quitar del stub todo global que ya provea un objeto real. Regla práctica: el stub de plataforma solo debe contener lo que NINGÚN objeto del link define.

**Resuelto en la guía:** Sección 4.2 (el stub actual ya está depurado).

---

## Oleada 5 — Errores por fin legibles, y el runtime de la simulación

### 14. Aborts mudos y `(error while formatting error message)`

**Dos causas independientes que se tapaban entre sí:**

(a) **Excepciones:** el default de emcc es `-fignore-exceptions` — los `try/catch` compilan pero cualquier `throw` aborta el programa. 0 A.D. usa excepciones como control de flujo (PSERROR, filesystem_error…). Fix: `-fexceptions` **global** (compilación y link). Cambia el codegen ⇒ obliga a rebuild completo (borrar `obj-full/`).

(b) **`%hs` en musl:** `debug_BuildErrorMessage` (lib/debug.cpp) usa `%hs` en `vswprintf` — un glibc-ismo que musl rechaza, haciendo fallar el formateo de TODOS los mensajes de assert/error → "(error while formatting error message)". Fix: copia parcheada `wasm-libs/patched/debug.cpp` con `%hs`→`%s` (válido en ambos), compilada desde fuera y excluyendo `lib_debug.o` del link. `0ad/` intacto.

Además, `wasm_main` envuelve `Replay()` en try/catch e imprime `e.what()` — sin esto, una excepción escapando dejaba solo un assert críptico de `~ScriptEngine` ("All contexts must be destroyed…").

**Resuelto en la guía:** Secciones 4.3 y 5.2.

### 15. `filesystem_error` en `Mod::UpdateAvailableMods`

**Causa raíz:** MEMFS arranca solo con `/data` (preload) y `/home/web_user`. El motor escanea `paths.UserData()/mods` (`$HOME/.local/share/0ad/mods`) sin crearlo antes → `directory_iterator` lanza.

**Resolución:** `wasm_main` crea los directorios XDG (UserData/mods, Cache, Config, Logs) con el `CreateDirectories()` del propio motor antes de tocar el VFS.

**Resuelto en la guía:** Sección 4.1.

### 16. `missing function: CTerrain::CTerrain()` — la sim necesita graphics DE VERDAD

**Cuándo:** `CGame → CWorld`, que construye `CTerrain`, `CUnitManager` y `CMapReader` incondicionalmente.

**Decisión clave:** NO stubear. El terreno alimenta la simulación (alturas, passability) — un stub rompería el determinismo. En su lugar se compilan los archivos reales de `graphics/` que la ruta headless usa. **Todos compilan sin modificación** con los flags del build; simplemente nunca se había intentado.

La lista se descubrió iterativamente (cada run revela el siguiente símbolo; los candidatos se pre-compilan en lote para no quemar ciclos de link): Terrain, Patch, MiniPatch, MapReader, MapIO, MapGenerator, TerrainProperties, Camera, HeightMipmap, Unit, UnitManager, UnitAnimation, ObjectBase, ObjectEntry, ObjectManager, MeshManager, SkeletonAnimManager, Model, ModelAbstract, ModelDef, Decal, TerrainTextureManager, TerrainTextureEntry, TextureManager, Material, MaterialManager, ShaderDefines, Overlay, ParticleManager, ParticleEmitter, ParticleEmitterType, TerritoryBoundary + `renderer/TerrainOverlay.cpp` (vtable de `TerrainTextureOverlay` que CCmpPathfinder necesita) + `renderer/RenderingOptions.cpp` (`g_RenderingOptions` para CCmpUnitRenderer).

**Matiz del linker que ayudó a cazarlos:** `-sERROR_ON_UNDEFINED_SYMBOLS=0` convierte **funciones** indefinidas en stubs JS que abortan al llamarse (con el nombre del símbolo — diagnóstico gratis), pero las **vtables son datos** y siguen siendo error duro de link. Por eso `ObjectEntry.o` forzó a añadir `Model/Decal/ModelAbstract/ModelDef` de inmediato.

**Resuelto en la guía:** Sección 5.3 (la lista ya está en el script).

### 17. TaskManager exige ≥3 threads y su ctor de N workers es privado

**Causa raíz:** `Threading::TaskManager` por defecto crea `Clamp(hw-1, MIN_WORKERS=3, 32)` threads reales → aborto en WASM single-thread. El ctor `TaskManager(size_t)` es **privado**, así que no se puede pedir 0.

**Resolución:** `stubs/TaskManagerStub.cpp` **reemplaza** a `ps/TaskManager.cpp` en el link: 0 workers, `PushTask` ejecuta la tarea inline. Es semánticamente seguro y determinista: `CCmpRangeManager` hace `numFutures = min(GetNumberOfWorkers(), …) = 0` y usa su ruta main-thread ya existente (0 A.D. garantiza resultados independientes del nº de workers por requisito multiplayer); los `Future` se completan dentro del propio `PushTask`.

**Resuelto en la guía:** Sección 4.2.

### 18. Segundo `JS_NewContext` aborta: `MOZ_RELEASE_ASSERT(!TlsContext.get())`

**Cuándo:** la generación del mapa random (`CMapReader::RunMapGeneration`) construye **su propio ScriptContext** — en nativo vive en un worker thread con su TLS propio. En single-thread, SpiderMonkey impone **un** JSContext vivo por thread (js/src/vm/JSContext.cpp:161).

**Resolución (sin recompilar SM, sin tocar 0ad/):** copia parcheada `wasm-libs/patched/ScriptContext.cpp` que **comparte el JSContext** entre ScriptContexts coexistentes con refcount: el primero lo crea y configura, los siguientes lo reutilizan (varios globals/realms en un contexto es embedding estándar de SM), solo el último lo destruye. Restricción documentada: el primero creado debe morir el último (se cumple: `g_ScriptContext` del replay envuelve al de mapgen). Registro en ScriptEngine solo en creación/destrucción real (su `UnRegisterContext` usa `list::remove`, que borra TODOS los duplicados).

### 19. `Loading module "maps/random/mainland.js" takes too long`

**Cuándo:** justo tras el fix anterior — el RMS se carga como **módulo ES** y `MapGenerator.cpp:397` espera su promesa bombeando `scriptInterface.GetContext().RunJobs()`.

**Causa raíz:** con el contexto compartido, los jobs de promesas caen en la **JobQueue instalada en el cx** (la del ScriptContext creador = el del replay), pero `RunJobs()` de la instancia de mapgen bombeaba SU cola (vacía) → la promesa nunca resolvía.

**Resolución:** compartir también la JobQueue en la copia parcheada: `RunJobs()` bombea siempre la cola registrada en el contexto compartido.

**Resuelto en la guía (18-19):** Sección 4.3.

### 20. Assets incompletos: `interfaces/` y `markForTranslationWithContext`

**Síntomas encadenados:** `Error enumerating simulation/components/interfaces/` (el ComponentManager enumera ese subdirectorio, ausente del empaquetado mínimo del Spike 03) y después `markForTranslationWithContext is not defined` en BuildRestrictions.js.

**Causa raíz del segundo (no obvia):** esas funciones globales JS viven en `globalscripts/l10n.js`… **del mod base `mod/`**, no de `public`. `MountMods` monta `mods/mod` siempre, por debajo de todo — y no estaba empaquetado.

**Resolución:** re-empaquetado completo: `simulation/` entero + `globalscripts/` + `maps/{random,scripts}` de `public` **más el mod `mod/` completo** (rsync desde `0ad/binaries/data`, que es solo-lectura). Total: ~5.9 MB de `pyrogenesis.data`. Con esto: mapa generado (808 entidades), 199 turnos, `Replay complete`, exit 0.

**Resuelto en la guía:** Sección 6.

---

## Oleada 6 — La comparación de hashes

### 21. Los replays no tienen líneas `hash`

**Síntoma:** `-hashtest-full=true` no compara nada: ni `commands.txt` ni `commands_full.txt` contienen líneas `hash` (la partida se grabó sin ellas). El `hash_compare.sh` del Spike 03 asumía que existían.

**Resolución:** usar **`-ooslog`**: serializa el estado COMPLETO cada turno a `oos_logs/<fecha>/NNNNN.txt`, y la primera línea es `State hash: <md5>` — el mismo `ComputeStateHash(quick=false)`. Mejor que las líneas `hash`: da 200 puntos de comparación y, si divergiera, el dump debug dice DÓNDE.

### 22. `-replay -ooslog` segfaultea… también el binario nativo (bug upstream)

**Síntoma:** el nativo revienta al instante con `-ooslog`; backtrace (gdb): recursión infinita en `CreateDirectoriesImpl(path="")`.

**Causa raíz:** la ruta `-replay` de main.cpp **nunca llama a `psSetLogDir`** (eso lo hace `InitVfs`, que el replay no ejecuta) → `psLogDir()` vacío → `psLogDir()/"oos_logs"` relativo → `CreateDirectoriesImpl` recurre sobre el padre de `""` que es `""`… hasta reventar el stack. Es un bug upstream: `-replay -ooslog` no puede funcionar en esta versión.

**Resolución en WASM:** `psSetLogDir(paths.Logs())` en `wasm_main.cpp` (una línea).

**Resolución en nativo (binario ya compilado, `0ad/` intocable):** `LD_PRELOAD` con `wasm-libs/native-shim/fs_status_shim.so`: interpone `std::filesystem::status(const path&, error_code&)` — el binario la llama **vía PLT hacia libstdc++.so** (el backtrace lo confirma), así que es interponible — y reporta el path vacío como directorio existente, cortando la recursión. Los logs caen en `$CWD/oos_logs/`.

**Callejón sin salida descartado:** `-replay-visual` sí inicializa todo (psLogDir, ConfigDB → `-conf=ooslog:true`)… pero crashea porque los assets de arte (fuentes, cursores) son **punteros Git-LFS** sin contenido (problema conocido del Spike 01).

**Resuelto en la guía:** Sección 7.1-7.2.

### 23. El runner de Node: `Module` no es lo que parece

**Tres trampas encadenadas para extraer los dumps de MEMFS:**

1. **`global.Module` predefinido se ignora**: el JS generado empieza con `var Module = typeof Module != "undefined" ? Module : {}`. En un módulo CommonJS, `var Module` **hoistea** y sombrea al global → `typeof Module` ve la var local (undefined) → objeto nuevo. (En navegador funciona porque el script comparte scope global.) Consecuencia: ni `Module.arguments` ni `Module.onExit` predefinidos sirven.
   - Args del motor: reescribir `process.argv` antes del require (Emscripten toma `argv.slice(2)`).
   - El `Module` real: lo devuelve `require('./pyrogenesis.js')` vía `module.exports`.
2. **`onExit` no dispara** con `EXIT_RUNTIME=0` (default). Usar `process.on('exit', …)` de Node.
3. **`FS` no está expuesto** por defecto en -O2: linkear con `-sEXPORTED_RUNTIME_METHODS=FS` (vía `LINK_EXTRA`).

Con eso, `runner_ooslog.js` copia `oos_logs/` de MEMFS al disco al terminar (~1 GB, 400 archivos; MEMFS lo aguantó con `-sALLOW_MEMORY_GROWTH=1`).

**Resuelto en la guía:** Sección 7.3.

### 24. Resultado: 200/200 idénticos (y las verificaciones paranoicas)

`diff` de las dos series: **vacío**. 200 hashes distintos entre sí (el estado evoluciona cada turno — no es un hash congelado). `cmp` byte a byte de los dumps completos de los turnos 100 y 199 (`.txt` y `.dat` — el estado binario serializado entero): **idénticos**. Corridas independientes verificadas por timestamps.

**Casi-error a documentar:** en el primer intento de extracción, un `cd` a una variable vacía dejó el shell en el directorio de dumps NATIVO y "las dos" series eran el mismo archivo. Se detectó porque `find` no devolvió nada y la extracción del runner había fallado. Lección: en las comparaciones, rutas absolutas siempre, y verificar la procedencia (timestamps, conteos) antes de cantar victoria.

---

## Meta-problemas (higiene de proceso)

### 25. Correr el binario equivocado (dos veces)

El cwd persistente del shell + tres copias de `pyrogenesis.js` en el árbol (build viejo de junio en `spikes/03-integracion/build/`, build nuevo en `wasm-libs/build/`) hicieron que dos iteraciones evaluaran un binario stale — con síntomas de errores "ya arreglados". Detección: el path del stack trace de Node. Lección: `cd` absoluto + verificar mtime del artefacto antes de interpretar un run.

### 26. Un link que falla en silencio parece un run que falla

Cuando el link aborta por vtables indefinidas (error duro, ver #16), el `node` posterior ejecuta el binario ANTERIOR. Revisar el exit del build antes de leer el output del run.

### 27. Buffering de stdout bajo pipe

`node … | grep` puede no mostrar nada durante minutos (block buffering). Redirigir SIEMPRE a archivo y leer el archivo; los `Turn N` aparecen a ráfagas.

---

## Resumen: problema → sección de la guía

| # | Problema | Guía |
|---|---|---|
| 1-2 | libxml2: features + xmlFree/THREAD_ALLOC | §3 |
| 3-4 | ICU: bug del port / no necesario headless | §2 |
| 5 | Cadena de init del entry point | §4.1 |
| 6-7 | Stubs de plataforma + ruta del ejecutable | §4.2 |
| 8 | aio.h + CONFIG2_FILE_ENABLE_AIO=0 | §5.2 |
| 9 | dir_watch | §4.2 |
| 10-11 | **ABI PUNBOX64/NUNBOX32 + symlinks rotos** | §1, §5 |
| 12 | -sUSE_SDL=2 y tinygettext en compilación | §5.2 |
| 13 | Duplicados stub vs objeto real | §4.2 |
| 14 | -fexceptions + %hs de musl | §4.3, §5.2 |
| 15 | Directorios XDG en MEMFS | §4.1 |
| 16 | Graphics reales para la sim (lista completa) | §5.3 |
| 17 | TaskManager 0-workers inline | §4.2 |
| 18-19 | JSContext único por thread + JobQueue compartida | §4.3 |
| 20 | Assets: sim completa + mod base `mod/` | §6 |
| 21-22 | ooslog: sin líneas hash + bug psSetLogDir (shim nativo) | §7.1-7.2 |
| 23 | Runner Node (hoisting de Module, onExit, FS) | §7.3 |
| 25-27 | Higiene: binarios stale, cwd, buffering | §8 |
