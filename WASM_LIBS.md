# WASM_LIBS.md — Fase 1: dependencias nativas a WASM y arranque headless completo

**Fecha:** 2026-07-11
**Objetivo original:** cross-compilar libxml2, evaluar ICU, re-enlazar el motor y avanzar el arranque lo máximo posible.
**Resultado:** superó el objetivo — **el replay de 199 turnos corre COMPLETO en WASM** (`node pyrogenesis.js` → `Replay complete`, exit 0). Comparación de hashes por turno contra el nativo: ver §6.

Todo el trabajo nuevo vive en `wasm-libs/`. `0ad/` no fue tocado (los dos parches de motor necesarios son *copias* compiladas fuera del árbol, ver §4.3).

> **Actualización 2026-07-12 — migración a `wasm-port` completada.** Este
> documento describe el estado al cierre de la Fase 1; desde entonces TODOS
> los parches sombra (§4.3) se migraron a la rama `wasm-port` de `0ad/` como
> serie de commits con guards `OS_EMSCRIPTEN` (`0ad-patches/README.md`),
> verificando 200/200 hashes tras cada parche con `wasm-libs/verify.sh` y
> cerrando con un segundo replay independiente 501/501
> (anatolian_plateau, 3 AIs — `hash-comparison/GOLDEN2_native.txt`).
> `wasm-libs/patched/` y el shim `aio.h` ya no existen; el inventario
> vigente está en `0ad/BUILD_WASM.md` (rama `wasm-port`). El shim LD_PRELOAD
> (§5) sigue siendo necesario solo para el binario nativo YA compilado; los
> binarios construidos desde `wasm-port` no lo necesitan (fix de
> `psSetLogDir` migrado).

---

## 1. libxml2 2.12.10 → WASM (el desbloqueador real)

### Versión

**2.12.10** — la misma versión exacta de los headers x86_64 de Fedora 41 contra los que ya compilaban los objetos del motor (`sysroot/usr/include/libxml2/libxml/xmlversion.h` → `LIBXML_VERSION 21210`). Fuente oficial: `https://download.gnome.org/sources/libxml2/2.12/libxml2-2.12.10.tar.xz` (sha256 `c3d8c0c34aa39098f66576fe51969db12a5100b956233dc56506f7a8679be995`, guardado en `wasm-libs/downloads/`).

### Comando reproducible

```sh
source ~/emsdk/emsdk_env.sh
cd wasm-libs/libxml2-2.12.10
emconfigure ./configure \
  --host=wasm32-unknown-emscripten \
  --prefix=$HOME/Escritorio/0ad-wasm/wasm-libs/install \
  --disable-shared --enable-static \
  --without-python --without-zlib --without-lzma \
  --without-http --without-ftp \
  --without-html --without-iconv --without-icu \
  --without-modules --without-catalog --without-c14n \
  --without-debug --without-legacy --without-sax1 \
  --without-schematron --without-xinclude --without-xptr --without-xpath \
  --without-valid --without-writer --without-reader --without-pattern \
  --with-schemas --with-regexps --with-output --with-push --with-threads \
  CFLAGS="-O2"
emmake make -j8 libxml2.la
emmake make install-libLTLIBRARIES
emmake make -C include install
```

Produce `wasm-libs/install/lib/libxml2.a` (1.1 MB, objetos wasm32 verificados) y los headers en `wasm-libs/install/include/libxml2/`.

Justificación del feature set: el motor headless solo usa el parser DOM (`xmlReadMemory` con `XML_PARSE_NONET|XML_PARSE_NOCDATA` en `Xeromyces.cpp`/`XMBStorage.cpp`) y **validación RelaxNG** (`RelaxNG.cpp`) — por eso `--with-schemas --with-regexps` quedan activos y todo lo demás se apaga. Collada/Atlas (otros usuarios de libxml2) están fuera del build.

### Fricción encontrada (2 puntos)

1. **`configure` y `make` funcionaron a la primera** con `emconfigure`/`emmake` — cero fricción en el build en sí.
2. **Mismatch de configuración de headers al enlazar con el motor**: los headers de Fedora tienen `LIBXML_THREAD_ALLOC_ENABLED` (hace de `xmlFree` una macro que expande a llamada de función `(*(__xmlFree()))`), el build WASM no (deja `xmlFree` como símbolo de datos). Este era el origen del `symbol type mismatch` del spike anterior. Solución: recompilar los 3 archivos del motor que incluyen libxml2 (`ps/XMB/XMBStorage.cpp`, `ps/XML/RelaxNG.cpp`, `ps/XML/Xeromyces.cpp`) contra los headers WASM instalados. Con eso, el link ya no necesita `-Wl,--allow-undefined`.

### Prueba de vida standalone

`wasm-libs/test_libxml2.c` (parse + RelaxNG, las mismas APIs que usa el motor):

```
$ emcc -O2 test_libxml2.c -I install/include/libxml2 install/lib/libxml2.a -o test_libxml2.js
$ node test_libxml2.js
parsed root=<a> child=<b>
relaxng validate ret=0 (0=valid)
OK: libxml2 2.12.10 works in WASM
```

---

## 2. ICU — evaluación (no se compiló, y no hace falta)

### (a) ¿Está arreglado el port de Emscripten? — SÍ, upstream

El bug exacto del spike (`icu_source_path` = `None` → `TypeError` en `icu.py:72`) está **corregido upstream desde 2026-05-28** (PR emscripten-core/emscripten#27019, *"[ports] Initialize ICU source path early in get()"*). La causa era que `create_libicu_stubdata`/`create_libicu_i18n` no llamaban a `prepare_build()`: si `libicu_common` estaba en caché pero las otras no, el path quedaba `None`. Cualquier emsdk posterior a mayo 2026 lo incluye; alternativamente son ~5 líneas cherry-pickeables sobre el `icu.py` de 4.0.10. **No actualicé emsdk** (regla: avisar antes) — y no hizo falta, por (b).

### (b) ¿El headless necesita ICU? — NO (verificado)

- `CReplayPlayer::Replay()` hace su propia inicialización mínima y **nunca llama a `Init()` de GameSetup**, que es donde vive `new L10n` (GameSetup.cpp:620). L10n jamás se construye en la ruta del replay.
- Usuarios de `g_L10n` en todo `source/`: FontManager, CGUI, GUIRenderer, COList, XmppClient, GlooxConversion, Renderer (todos en módulos excluidos), ModIo y JSInterface_* (solo alcanzables desde GUI JS), y el propio GameSetup Init/Shutdown (no ejecutados). **Ninguno está en la ruta headless.**
- Los símbolos ICU de `L10n.o`/`JSInterface_L10n.o` quedan como imports indefinidos (`-sERROR_ON_UNDEFINED_SYMBOLS=0`) que **nunca se llaman**. El replay completo de 199 turnos lo confirma empíricamente.

### Veredicto

**Camino elegido: (b) sin ICU** para toda la fase headless. Cuando llegue la fase GUI/L10n: actualizar emsdk (post-mayo-2026) y usar `-sUSE_ICU=1` (port = ICU 68.2), o build manual en dos etapas si se necesita un ICU más nuevo. El build manual NO se intentó (no se cumplió la condición "(a) y (b) fallan").

---

## 3. Hallazgo mayor: ABI mismatch de SpiderMonkey (bloqueaba todo lo demás)

Con libxml2 resuelto, el arranque llegó hasta el parseo JSON del replay y falló con `Script value conversion check failed: v.isString() ... (got type string)`. Causa raíz:

- Los ~250 objetos del motor del spike anterior se compilaron contra `0ad/libraries/source/spidermonkey/include-release` — headers **generados por el build NATIVO x86_64**, con `js-config.h` definiendo **`JS_PUNBOX64`**.
- El SpiderMonkey WASM (wasm32) usa **`JS_NUNBOX32`**. Todos los accessors inline de `JS::Value` (isString/isObject/toInt32…) leían los bits de tag con el layout equivocado.

Los headers correctos existen en el árbol del Spike C: `mozjs-128.13.0/build-wasm/dist/include`. Dos problemas adicionales al usarlos:

1. **323 de 327 symlinks rotos** — apuntan a rutas absolutas `…/spike-etapa-c/…`, directorio renombrado a `spikes/02-sm-compilacion/` al reorganizar. Fix: symlinks de compatibilidad en la raíz (`spike-etapa-c` → `spikes/02-sm-compilacion`, ídem `spike-integracion`) + copia materializada estable en `wasm-libs/sm-include/` (`cp -rL`).
2. Consecuencia: **rebuild completo del motor** (el pch incluye headers de SM, así que todos los objetos estaban envenenados). Automatizado en `wasm-libs/build_engine.sh` (~360 archivos, paralelo x8; ~13 min
desde el Spike 29, que le añadió `-O3` — antes compilaba sin optimizar y tardaba
~4).

---

## 4. Re-link y arranque: de abort inmediato a replay completo

`wasm-libs/build_engine.sh` es el build canónico actual (compila TODO + linkea + empaqueta assets). La secuencia de bloqueos que se fueron resolviendo, en orden de aparición:

| # | Bloqueo | Fix |
|---|---|---|
| 1 | `ScriptEngine must be initialized before ScriptContexts` | `wasm_main.cpp` nuevo replica la ruta `-replay` del `main.cpp` nativo: `EarlyInit → CmdLineArgs → ScriptEngine → CXeromycesEngine → TaskManager → Paths/VFS/cache → Replay()` |
| 2 | `missing function: debug_SetThreadName` | Solo existe en ldbg/bdbg/odbg/wdbg (por-OS, excluidos) → stub no-op en `stubs/PlatformStubs.cpp` |
| 3 | `missing function: XInitThreads` | GameSetup.o se compila con `MUST_INIT_X11=1` → stub `return 1` |
| 4 | `Cannot find executable (expected at '/')` + abort en `Paths.cpp:193` | `Paths::Root()` quita 2 componentes al path del ejecutable y `RootData()` añade `data/`. Stub `sys_ExecutablePathname()` → `/system/pyrogenesis` (+ archivo dummy empaquetado, porque `FileExists` se verifica) ⇒ raíz de datos = `/data` = layout del preload |
| 5 | `missing function: RealDirectory::RealDirectory` | 4 archivos del VFS nunca compilaron por `aio.h` inexistente en Emscripten (`real_directory`, `io`, `write_buffer`, `archive_zip`). Fix: shim `wasm-libs/include/aio.h` (solo tipos) + `-DCONFIG2_FILE_ENABLE_AIO=0` (¡ojo: el default sería 1 porque Emscripten no es `OS_LINUX`!) |
| 6 | Aborts silenciosos / `(error while formatting error message)` | Dos causas: (a) emcc default `-fignore-exceptions` → cualquier `throw` del motor aborta; fix `-fexceptions` global. (b) `debug.cpp` usa `%hs` (glibc-ismo) que el `vswprintf` de musl rechaza → TODOS los mensajes de error salían vacíos; fix: copia parcheada `wasm-libs/patched/debug.cpp` (`%hs`→`%s`) |
| 7 | `filesystem_error` en `Mod::UpdateAvailableMods` | `$HOME/.local/share/0ad/mods` no existe en MEMFS → `wasm_main` crea los dirs XDG (`UserData/mods`, `Cache`, `Config`, `Logs`) con `CreateDirectories()` del propio motor |
| 8 | `missing function: CTerrain::CTerrain` (en `CWorld`) | La sim necesita graphics *reales* (no stubs): se compilan 26 archivos de `graphics/` (Terrain, Patch, MiniPatch, MapReader, MapGenerator, Unit*, Object*, Model*, Texture*, Overlay, Particle*, …) + `renderer/TerrainOverlay.cpp` y `renderer/RenderingOptions.cpp`. Todos compilan sin cambios |
| 9 | `TaskManager` nativo exige ≥3 worker threads (privado el ctor de 0) | `stubs/TaskManagerStub.cpp` reemplaza `ps/TaskManager.cpp`: 0 workers, `PushTask` ejecuta inline. `CCmpRangeManager` con 0 workers usa su ruta main-thread existente (determinista por diseño multiplayer) |
| 10 | `MOZ_RELEASE_ASSERT(!TlsContext.get())` — segundo `JS_NewContext` aborta | SpiderMonkey permite **un** JSContext vivo por thread; la generación de mapa random crea su propio ScriptContext (nativo: en otro thread). Fix: copia parcheada `wasm-libs/patched/ScriptContext.cpp` que **comparte el JSContext** entre ScriptContexts coexistentes (refcount; varios realms/globals en un contexto es embedding estándar). Incluye compartir el JobQueue: el wait-loop de `MapGenerator.cpp:397` bombea `RunJobs()` de SU instancia, y los jobs de módulos ES caen en la cola instalada en el cx compartido — sin esto: `Loading module "maps/random/mainland.js" takes too long` |
| 11 | `Error enumerating simulation/components/interfaces/` y `markForTranslationWithContext is not defined` | Assets incompletos: se re-empaquetó `simulation/` completo + `globalscripts/` + `maps/{random,scripts}` del mod `public` **y el mod base `mod/`** (que aporta `globalscripts/l10n.js`). Total preload: ~5.9 MB (`pyrogenesis.data`) |

### 4.1 Resultado

```
$ node pyrogenesis.js
...
Total map generation time: 6.5s  ← mainland.js corrió EN WASM (SpiderMonkey)
Total entities: 808, Terrain entities: 498, Textures: 9
Turn 0 (200)... Turn 1 (200)... ... Turn 199 (200)...
Replay complete   (exit 0)
```

Binario: `wasm-libs/build/pyrogenesis.wasm` (~7.2 MB -O2) + `pyrogenesis.js` + `pyrogenesis.data` (5.9 MB). 310 objetos del motor + `libxml2.a` + `sm_full.a`.

### 4.2 Reproducir

```sh
bash wasm-libs/build_engine.sh          # compila (incremental) + linkea + empaqueta
cd wasm-libs/build && node pyrogenesis.js   # replay 199 turnos
# flags soportados: -replay=PATH -ooslog -hashtest-full=BOOL -hashtest-quick=BOOL
```

### 4.3 Inventario de piezas nuevas (todas fuera de `0ad/`)

| Pieza | Rol |
|---|---|
| `wasm-libs/build_engine.sh` | Build completo canónico (env `LINK_EXTRA` para flags de link extra) |
| `wasm-libs/wasm_main.cpp` | Entry point (réplica de la ruta `-replay` nativa + dirs XDG + `psSetLogDir`) |
| `wasm-libs/stubs/TaskManagerStub.cpp` | TaskManager 0-workers, PushTask inline |
| `wasm-libs/stubs/PlatformStubs.cpp` | `sys_ExecutablePathname`, `debug_SetThreadName`, `XInitThreads`, `dir_watch_*`, `debug_DumpStack`, globales de módulos excluidos |
| `wasm-libs/patched/debug.cpp` | Copia de `lib/debug.cpp` con `%hs`→`%s` (musl) |
| `wasm-libs/patched/ScriptContext.cpp` | Copia con JSContext/JobQueue compartidos (límite 1 cx/thread) |
| `wasm-libs/include/aio.h` | Shim de tipos para `posix_aio.h` |
| `wasm-libs/sm-include/` | Headers SM del build WASM materializados (NUNBOX32) |
| `wasm-libs/install/` | libxml2 WASM (lib + headers) |
| `wasm-libs/build/runner_ooslog.js` | Runner Node que extrae los dumps OOS de MEMFS al disco |
| `wasm-libs/native-shim/fs_status_shim.cpp` | LD_PRELOAD para el binario nativo (ver §5) |
| `spike-etapa-c`, `spike-integracion` (symlinks raíz) | Compatibilidad con rutas pre-reorganización (arreglan los symlinks del árbol mozjs) |

Los 2 archivos "patched" son **copias** compiladas fuera del árbol y excluyendo el objeto original del link — `0ad/` queda intacto. Para el port definitivo, ambos cambios son upstreameables con guards `#ifdef __EMSCRIPTEN__`.

---

## 5. Mecanismo de comparación de hashes

`commands.txt` y `commands_full.txt` **no contienen líneas `hash`** (se grabaron sin ellas), así que `-hashtest-full` no tiene contra qué comparar y `hash_compare.sh` no aplica tal cual. Mecanismo usado en su lugar: **`-ooslog`**, que serializa el estado COMPLETO de la simulación cada turno; cada `oos_logs/<fecha>/NNNNN.txt` empieza con `State hash: <md5>` (hash de estado *full*, el mismo `ComputeStateHash(…, quick=false)`). Es la comparación de hashes por turno, con forense incluido (el dump debug muestra *dónde* diverge si diverge).

Dos bugs bloqueaban `-ooslog`:

1. **Upstream, ambos binarios**: la ruta `-replay` nunca llama `psSetLogDir` → `psLogDir()` vacío → `CreateDirectoriesImpl("")` recursión infinita → stack overflow (segfault nativo verificado con gdb).
   - WASM: fix limpio en `wasm_main.cpp` (`psSetLogDir(paths.Logs())`).
   - Nativo (binario ya compilado, `0ad/` intocable): `wasm-libs/native-shim/fs_status_shim.so` vía `LD_PRELOAD` — interpone `std::filesystem::status(path, error_code&)` (llega por PLT a libstdc++, interponible) y reporta el path vacío como directorio existente, cortando la recursión; los logs caen en `$CWD/oos_logs/`. (`-replay-visual`, que sí inicializa todo, no sirve aquí: los assets binarios de arte son punteros Git-LFS y el arranque visual crashea.)
2. El runner Node (`runner_ooslog.js`) extrae los dumps de MEMFS al terminar (en CommonJS `global.Module` es sombreado por hoisting — hay que capturar `module.exports`).

### Comandos

```sh
# Nativo (referencia):
cd 0ad/binaries/system
LD_PRELOAD=…/wasm-libs/native-shim/fs_status_shim.so \
  ./pyrogenesis -replay=…/spikes/03-integracion/assets/commands.txt -ooslog
# → oos_logs/<fecha>/00000.txt … 00199.txt (200 dumps, ~1 GB)

# WASM:
cd wasm-libs/build && node runner_ooslog.js oos_wasm
# → oos_wasm/<fecha>/00000.txt … 00199.txt

# Comparar:
for f in $(ls *.txt); do echo "$f $(head -1 $f)"; done   # en cada lado
diff hashes_native.txt hashes_wasm.txt
```

---

## 6. Resultado de la comparación de hashes — **GO: 200/200 IDÉNTICOS**

**Los 200 hashes de estado full (turnos 0–199) son IDÉNTICOS entre nativo x86_64 y WASM32.**

```
$ diff hashes_native.txt hashes_wasm.txt
(sin diferencias)

turno 0:   ab2d513462b51b0b5e4ac4b297cd2427
turno 199: 1f72579f1cec45ba22833050eecdbf12
hashes distintos a lo largo de 200 turnos: 200 (el estado evoluciona cada turno)
```

Verificación reforzada (más fuerte que el hash):

- `cmp` **byte a byte** de los dumps completos de estado: `00199.txt` (debug dump textual), `00199.dat` y `00100.dat` (**estado binario serializado completo**, `SerializeState`) — **idénticos** entre ambas plataformas.
- Provenance verificada: corridas independientes (nativo 16:54, WASM 17:10, 400 archivos por lado, ~1 GB cada una).
- Evidencia archivada en `wasm-libs/hash-comparison/{hashes_native.txt,hashes_wasm.txt}`.

Interpretación: la simulación de 0 A.D. (fixed-point + fdlibm en SpiderMonkey + rutas main-thread del RangeManager con 0 workers) es **bit-determinista entre x86_64 nativo y wasm32** para este replay de 199 turnos con 2 AIs petra y generación de mapa random incluida. No hubo que documentar divergencia alguna: **GO definitivo para la Fase 1.**

---

## 7. Bloqueos para el humano

1. **emsdk**: el fix del port ICU requiere actualizar emsdk (release posterior a 2026-05-28) **cuando llegue la fase GUI**. No lo actualicé sin avisar. Alternativa: cherry-pick de 5 líneas en `~/emsdk/upstream/emscripten/tools/ports/icu.py` (PR #27019).
2. **Parches upstreameables**: `debug.cpp` (`%hs`), `ScriptContext.cpp` (cx compartido o mapgen síncrono en WASM), `psSetLogDir` en la ruta `-replay` (bug también nativo), `arch.h` (`ARCH_WASM32`, ya del spike anterior). Cuando se decida tocar `0ad/` (rama `wasm-port`), conviene migrarlos con guards `#ifdef __EMSCRIPTEN__` y retirar las copias.
3. **`pyrogenesis.data` y assets**: el preload actual (~5.9 MB) cubre exactamente el replay mainland; otros mapas/mods necesitarán re-empaquetar (el paso está en `build_engine.sh`, es un `rsync` + relink).
4. **Símbolos aún indefinidos** (imports JS que abortan si se llaman): HWDetect, UserReport/ModIo (curl), JSInterface_Debug (ICU), y vtables/funciones de renderer/GUI no compiladas. Ninguno se alcanza en headless; cualquier feature nueva que los toque los hará visibles de inmediato (abort con nombre de símbolo).
5. **Rendimiento**: mapgen ~6.5 s en WASM vs ~1.5 s nativo; el replay completo tarda ~7 min en WASM (sin -ooslog) vs ~1 min nativo. Sin JIT en ambos casos (0 A.D. desactiva Ion/Baseline por diseño). Optimización = fase posterior.
6. **Threads**: todo el port actual es single-threaded (TaskManager inline, mapgen síncrono, SM sin helper threads). Si el juego completo lo exige, evaluar `-pthread` + SharedArrayBuffer (rebuild de SM incluido) — trabajo mayor.
