# Guía de reproducibilidad — Fase 1: replay headless determinista en WASM

**Objetivo de la guía:** replicar de principio a fin el resultado de la fase (replay de 199 turnos corriendo completo en WASM + comparación de hashes por turno contra el nativo con resultado 200/200 idénticos) **sin caer en ninguno de los errores** documentados en `BITACORA_PROBLEMAS.md`. Cada paso indica qué problema(s) previene con la notación (→ Bitácora #N).

La guía usa las piezas ya escritas en `wasm-libs/` (scripts, stubs, copias parcheadas). No hay que reescribir nada: el camino feliz es ejecutar los pasos en orden. `0ad/` no se toca en ningún momento.

---

## 0. Prerrequisitos y estado esperado del árbol

| Requisito | Detalle |
|---|---|
| Emscripten | emsdk **4.0.10** en `~/emsdk/` (no hace falta actualizar; ICU no se usa → Bitácora #3-4) |
| Node.js | v22.x (`node --version`) |
| Compilador nativo | g++ del sistema (solo para el shim LD_PRELOAD de §7) |
| gdb (opcional) | Solo para diagnóstico |
| Sin sudo | Nada de esta guía lo requiere |

Del árbol del proyecto se necesitan estos artefactos previos (heredados de spikes anteriores):

```
spikes/02-sm-compilacion/sm_full.a                          # SpiderMonkey WASM (369 MB, Spike C)
spikes/02-sm-compilacion/mozjs-128.13.0/build-wasm/dist/    # headers generados por el build WASM
spikes/03-integracion/build/include/lib/sysdep/arch.h       # arch.h parcheado (ARCH_WASM32)
spikes/03-integracion/sysroot/usr/include/                  # headers x86 extraídos de RPMs (boost, fmt, enet, sodium, curl, unicode)
spikes/03-integracion/assets/commands.txt                   # replay truncado (199 turnos)
0ad/binaries/data/mods/{public,mod}/                        # datos del juego (fuente de assets, solo lectura)
0ad/binaries/system/pyrogenesis                             # binario nativo (para la comparación de §7)
```

Piezas de esta fase (ya en el repo):

```
wasm-libs/build_engine.sh            # build canónico completo
wasm-libs/wasm_main.cpp              # entry point
wasm-libs/stubs/                     # TaskManagerStub.cpp, PlatformStubs.cpp
wasm-libs/patched/                   # debug.cpp, ScriptContext.cpp (copias, ver Bitácora #14, #18-19)
wasm-libs/include/aio.h              # shim de tipos
wasm-libs/native-shim/               # fs_status_shim.cpp (para el nativo, §7)
wasm-libs/build/runner_ooslog.js     # extractor de dumps OOS desde MEMFS
wasm-libs/test_libxml2.c             # smoke test de libxml2
```

En toda la guía: `ROOT=~/Escritorio/0ad-wasm` y el entorno emsdk activo:

```sh
export ROOT=~/Escritorio/0ad-wasm
source ~/emsdk/emsdk_env.sh
```

---

## 1. Headers de SpiderMonkey: materializar los del build WASM

**Por qué es el paso 1:** es el error más caro de la fase. Los headers de `0ad/libraries/source/spidermonkey/include-release` son del build **nativo x86_64** (`JS_PUNBOX64`); compilar el motor wasm32 contra ellos corrompe todos los accessors inline de `JS::Value` y produce fallos absurdos mucho más tarde (→ Bitácora #10). Además, los headers correctos del árbol mozjs son symlinks absolutos rotos si el directorio se ha movido (→ Bitácora #11).

```sh
cd "$ROOT"

# 1a. Symlinks de compatibilidad (reparan el árbol mozjs entero de un golpe;
#     los .md y scripts antiguos también vuelven a funcionar)
ln -sfn spikes/02-sm-compilacion spike-etapa-c
ln -sfn spikes/03-integracion   spike-integracion

# 1b. Verificar que ya no hay enlaces rotos
find spikes/02-sm-compilacion/mozjs-128.13.0/build-wasm/dist/include -xtype l | wc -l
# → debe imprimir 0

# 1c. Materializar una copia estable (inmune a futuros renombrados)
rm -rf wasm-libs/sm-include
cp -rL spikes/02-sm-compilacion/mozjs-128.13.0/build-wasm/dist/include wasm-libs/sm-include

# 1d. VERIFICACIÓN CRÍTICA: deben ser los headers NUNBOX32
grep "define JS_NUNBOX32 1" wasm-libs/sm-include/js-config.h
# → #define JS_NUNBOX32 1        (si no aparece, NO seguir: headers equivocados)
```

---

## 2. ICU: nada que hacer (y por qué)

No hay paso de ICU. La ruta headless del replay **nunca construye L10n** (verificado: `CReplayPlayer::Replay()` no pasa por el `Init()` de GameSetup, y ningún usuario de `g_L10n` es alcanzable → Bitácora #4). Los símbolos ICU quedan como imports indefinidos que jamás se llaman.

**No** pasar `-sUSE_ICU=1` con emsdk 4.0.10: el port está roto en esa versión (`icu_source_path=None`; corregido upstream 2026-05-28, PR #27019 → Bitácora #3). Cuando llegue la fase GUI: actualizar emsdk primero.

---

## 3. libxml2 2.12.10 → WASM

**Versión exacta 2.12.10** (la de los headers de Fedora 41 contra los que se validó el motor). Fuente: `https://download.gnome.org/sources/libxml2/2.12/libxml2-2.12.10.tar.xz` — sha256 `c3d8c0c34aa39098f66576fe51969db12a5100b956233dc56506f7a8679be995` (tarball guardado en `wasm-libs/downloads/`).

```sh
cd "$ROOT/wasm-libs"
tar xf downloads/libxml2-2.12.10.tar.xz
cd libxml2-2.12.10

emconfigure ./configure \
  --host=wasm32-unknown-emscripten \
  --prefix="$ROOT/wasm-libs/install" \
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

emmake make -j"$(nproc)" libxml2.la
emmake make install-libLTLIBRARIES
emmake make -C include install
```

**Reglas que NO violar:**
- `--with-schemas --with-regexps` deben quedar activos: el motor valida **RelaxNG** (`ps/XML/RelaxNG.cpp`). (→ Bitácora #1)
- No compilar `make` a secas (intentaría linkear `xmllint`); los tres targets de arriba bastan.
- No mezclar estos headers con los de Fedora del sysroot: el build del motor (§5) usa `wasm-libs/install/include/libxml2` y eso resuelve el histórico `symbol type mismatch: xmlFree` (`LIBXML_THREAD_ALLOC_ENABLED` → Bitácora #2).

**Smoke test** (parse + RelaxNG, las mismas APIs que usa el motor):

```sh
cd "$ROOT/wasm-libs"
emcc -O2 test_libxml2.c -I install/include/libxml2 install/lib/libxml2.a -o test_libxml2.js
node test_libxml2.js
# Esperado:
#   parsed root=<a> child=<b>
#   relaxng validate ret=0 (0=valid)
#   OK: libxml2 2.12.10 works in WASM
```

---

## 4. Las piezas fuera de `0ad/` (qué son y qué previenen)

No hay que escribirlas (ya existen); esta sección es el mapa para entender qué compila el script de §5 además del motor.

### 4.1 `wasm-libs/wasm_main.cpp` — entry point

Replica la ruta `-replay` del `main.cpp` nativo, en este orden exacto:
`EarlyInit()` → `CmdLineArgs`/`g_CmdLineArgs` → `ScriptEngine` (JS_Init) → `CXeromycesEngine` (xmlInitParser) → `TaskManager` → creación de directorios XDG en MEMFS (`UserData/mods`, `Cache`, `Config`, `Logs`) → `psSetLogDir(paths.Logs())` → VFS + mount de `cache/` → `CReplayPlayer::Load/Replay` con try/catch que imprime `e.what()`.

Previene: assert de ScriptEngine (→ #5), `filesystem_error` por dirs inexistentes (→ #15), recursión infinita de `-ooslog` (→ #22), aborts mudos por excepciones escapadas (→ #14). Flags CLI soportados: `-replay=PATH` (default `commands.txt`), `-ooslog`, `-hashtest-full=BOOL`, `-hashtest-quick=BOOL`.

### 4.2 `wasm-libs/stubs/`

- `PlatformStubs.cpp`: `sys_ExecutablePathname()` → **`/system/pyrogenesis`** (el dummy empaquetado en assets; `Paths::Root()` verifica que exista y deriva `/data` → #7), `debug_SetThreadName`, `XInitThreads`, `dir_watch_Add/Poll` no-op (→ #6, #9), `debug_DumpStack`, y SOLO los globales que ningún objeto real define (`g_GUI`, `g_AtlasGameLoop`, `g_SoundManager`) — no añadir aquí nada que ya provea un objeto del link o habrá `duplicate symbol` (→ #13).
- `TaskManagerStub.cpp`: **sustituye** a `ps/TaskManager.cpp` (que exige ≥3 threads y tiene privado el ctor de N): 0 workers y `PushTask` inline. Determinista (→ #17).

### 4.3 `wasm-libs/patched/` — copias de 2 archivos del motor

Compiladas desde fuera del árbol, excluyendo el objeto original del link. `0ad/` intacto.

- `debug.cpp`: `%hs` → `%s` (musl rechaza `%hs` en `vswprintf`; sin esto TODOS los mensajes de error salen como "(error while formatting error message)" → #14).
- `ScriptContext.cpp`: JSContext **compartido con refcount** entre ScriptContexts coexistentes + JobQueue compartida. Sin esto, la generación del mapa random aborta (`MOZ_RELEASE_ASSERT(!TlsContext.get())` — SM permite 1 contexto por thread) o cuelga la carga del módulo RMS ("takes too long") (→ #18, #19). Restricción: el primer ScriptContext creado debe destruirse el último (la ruta del replay lo cumple).

### 4.4 `wasm-libs/include/aio.h`

Shim de solo-tipos (struct `aiocb`, `LIO_*`): Emscripten no tiene `<aio.h>` y 4 archivos del VFS lo incluyen vía `posix_aio.h` (→ #8). Se usa junto a `-DCONFIG2_FILE_ENABLE_AIO=0` — **ojo**: el default sería 1 porque Emscripten no es `OS_LINUX`.

---

## 5. Build completo del motor: `build_engine.sh`

### 5.1 Ejecutar

```sh
cd "$ROOT"
bash wasm-libs/build_engine.sh
```

Es **incremental** (salta objetos existentes). Para un build desde cero (obligatorio si cambian flags de compilación, p.ej. `-fexceptions`):

```sh
rm -rf wasm-libs/obj-full wasm-libs/errors
bash wasm-libs/build_engine.sh
```

Salida esperada (~4-5 min desde cero, 8 cores):

```
=== Phase 1 ===  ~345 files
=== Phase 2 ===  built ~319/345 objects      ← los ~26 que fallan son por-OS (win/osx/bsd/e2k) — ESPERADO
=== Phase 3 ===  stubs + entry point + patched
=== Phase 4 ===  ~310 objects to link
=== Phase 5 ===  linking
=== Done ===     pyrogenesis.wasm ~7.2 MB, pyrogenesis.data ~5.9 MB
```

Para depurar con stacks simbolizados: `LINK_EXTRA="-sASSERTIONS=1 --profiling-funcs" bash wasm-libs/build_engine.sh`.

### 5.2 Flags críticos (y qué error evita cada uno)

| Flag | Evita |
|---|---|
| `-I wasm-libs/sm-include` (y NUNCA `include-release`) | Corrupción JS::Value PUNBOX64/NUNBOX32 (→ #10) |
| `-I wasm-libs/install/include/libxml2` (antes del sysroot) | `xmlFree` type mismatch (→ #2) |
| `-fexceptions` (compile Y link) | Todo `throw` del motor aborta (default emcc `-fignore-exceptions`) (→ #14) |
| `-sUSE_SDL=2` **también al compilar** | `#error To use the emscripten port of SDL…` en ~15 archivos ps/network (→ #12) |
| `-I source/third_party/tinygettext/include` | tinygettext no compila (→ #12) |
| `-DCONFIG2_FILE_ENABLE_AIO=0` + `-I wasm-libs/include` | VFS sin `real_directory/io/write_buffer/archive_zip`, o llamadas a `aio_*` inexistentes (→ #8) |
| `-sERROR_ON_UNDEFINED_SYMBOLS=0` | Permite imports indefinidos de módulos excluidos. OJO: solo cubre FUNCIONES; una vtable indefinida sigue siendo error duro de link (→ #16, #26) |
| `-sSTACK_SIZE=8388608` | Stack overflow en init de SpiderMonkey (herencia Spike C) |
| `-sINITIAL_MEMORY=536870912 -sALLOW_MEMORY_GROWTH=1` | OOM (el ScriptContext pide 384 MB; con -ooslog el MEMFS crece ~1 GB) |
| Filtro de objetos `lib_(aarch64\|amd64\|…)\.o` + exclusión de `ps_TaskManager`, `lib_debug`, `scriptinterface_ScriptContext` | Duplicados de plataforma; da paso a los stubs/copias parcheadas |

### 5.3 Graphics compilados de verdad (no stubs)

El script compila ~32 archivos de `graphics/` + 2 de `renderer/` (lista completa dentro del propio script). Razón: `CWorld` construye `CTerrain/CUnitManager/CMapReader` y la simulación **usa** esos datos — stubearlos rompería el determinismo (→ #16). Todos compilan sin modificar. Si al añadir features aparece `missing function: <símbolo de graphics>` en runtime, el patrón es: probar a compilar el archivo correspondiente y añadirlo a la lista del script (las vtables indefinidas se detectan ya en el link).

---

## 6. Assets

El `.data` debe contener la simulación completa de `public` **y el mod base `mod/`** (aporta `globalscripts/l10n.js` con `markForTranslation*` → #20), más el dummy del ejecutable (→ #7) y el replay:

```sh
cd "$ROOT"
A=spikes/03-integracion/assets; M=0ad/binaries/data/mods

rsync -a --delete "$M/public/simulation/"  "$A/data/mods/public/simulation/"
rsync -a --delete "$M/public/globalscripts/" "$A/data/mods/public/globalscripts/"
rsync -a --delete "$M/public/maps/random/"  "$A/data/mods/public/maps/random/"
rsync -a --delete "$M/public/maps/scripts/" "$A/data/mods/public/maps/scripts/"
cp "$M/public/mod.json" "$A/data/mods/public/mod.json"
rsync -a --delete "$M/mod/" "$A/data/mods/mod/"

mkdir -p "$A/system"
echo "wasm dummy executable for Paths::Root()" > "$A/system/pyrogenesis"
# commands.txt (199 turnos) ya está en $A/
```

El empaquetado real lo hace el link (`--preload-file assets@/` dentro de `build_engine.sh`) — tras tocar assets basta relanzar el script (relink solo, ~1 min). Total esperado: ~5.9 MB apparent size, ~2950 archivos.

**No** empaquetar `art/`, `audio/`, `gui/` de public: no se usan headless y algunos son punteros Git-LFS sin contenido (→ #22).

---

## 7. Ejecutar y comparar hashes

### 7.0 El replay a secas (verificación GO/NO-GO rápida)

```sh
cd "$ROOT/wasm-libs/build"
node pyrogenesis.js 2>&1 | tee /tmp/run.log
```

Hitos esperados (total ~7 min):

```
0 A.D. WASM - headless replay entry
Loading replay: commands.txt
Setting biome generic/temperate.        ← mainland.js corriendo EN WASM
Total map generation time: ~6.5s
Total entities: 808, Terrain entities: 498, Textures: 9
Turn 0 (200)… Turn 199 (200)…
Replay complete                          ← exit 0
```

Ruido NORMAL que no hay que perseguir: `warning: unsupported syscall: __syscall_madvise` / `__syscall_getrusage`.

### 7.1 Referencia nativa con `-ooslog` (necesita el shim)

`-replay -ooslog` segfaultea en el binario nativo por un bug upstream (psLogDir vacío → recursión infinita → #22). El shim lo corta sin tocar `0ad/`:

```sh
cd "$ROOT/wasm-libs/native-shim"
g++ -shared -fPIC -std=c++17 -O2 fs_status_shim.cpp -o fs_status_shim.so -ldl

cd "$ROOT/0ad/binaries/system"
rm -rf oos_logs
LD_PRELOAD="$ROOT/wasm-libs/native-shim/fs_status_shim.so" \
  ./pyrogenesis -replay="$ROOT/spikes/03-integracion/assets/commands.txt" -ooslog
# → "Writing ooslogs to oos_logs/<fecha>" y exit 0 (~2 min)
# → 200 .txt + 200 .dat (~1 GB) en oos_logs/<fecha>/
```

**No** intentar `-replay-visual -conf=ooslog:true` como alternativa: crashea por los assets Git-LFS (→ #22).

### 7.2 Corrida WASM con `-ooslog` + extracción de MEMFS

El build debe haberse linkeado con `LINK_EXTRA` conteniendo `-sEXPORTED_RUNTIME_METHODS=FS` (si no: relink con `LINK_EXTRA="-sEXPORTED_RUNTIME_METHODS=FS" bash wasm-libs/build_engine.sh`).

```sh
cd "$ROOT/wasm-libs/build"
rm -rf oos_wasm
node runner_ooslog.js oos_wasm 2>&1 | tail -5
# → "Replay complete" + "[runner] OOS logs copied to oos_wasm" (~25-30 min: serializa 1 GB por MEMFS)
```

El runner existe porque tres trampas de Emscripten+Node impiden hacerlo "a mano" (→ #23): `global.Module` predefinido se ignora por hoisting (los args van reescribiendo `process.argv`; el Module real llega por `module.exports`), `onExit` no dispara sin `EXIT_RUNTIME`, y `FS` requiere export explícito.

### 7.3 Comparar

```sh
N=$(find "$ROOT/0ad/binaries/system/oos_logs" -mindepth 1 -maxdepth 1 -type d | head -1)
W=$(find "$ROOT/wasm-libs/build/oos_wasm"     -mindepth 1 -maxdepth 1 -type d | head -1)
echo "native=$N"; echo "wasm=$W"    # ← verificar que son dos rutas DISTINTAS (→ #24)

for f in $(ls "$N"/*.txt | xargs -n1 basename | sort); do echo "$f $(head -1 "$N/$f")"; done > /tmp/hashes_native.txt
for f in $(ls "$W"/*.txt | xargs -n1 basename | sort); do echo "$f $(head -1 "$W/$f")"; done > /tmp/hashes_wasm.txt

wc -l /tmp/hashes_native.txt /tmp/hashes_wasm.txt   # 200 y 200
diff /tmp/hashes_native.txt /tmp/hashes_wasm.txt && echo "GO: 200/200 IDENTICOS"

# Verificación reforzada (estado binario serializado completo, byte a byte):
cmp "$N/00199.txt" "$W/00199.txt" && cmp "$N/00199.dat" "$W/00199.dat" && cmp "$N/00100.dat" "$W/00100.dat" \
  && echo "dumps completos byte-identicos"

# Sanity: el hash EVOLUCIONA (200 valores distintos; campo 4 = hex)
cut -d' ' -f4 /tmp/hashes_native.txt | sort -u | wc -l    # → 200
```

Resultado de referencia obtenido (2026-07-11): `diff` vacío, turno 0 = `ab2d513462b51b0b5e4ac4b297cd2427`, turno 199 = `1f72579f1cec45ba22833050eecdbf12`, dumps `.dat` byte-idénticos. Copias archivadas en `wasm-libs/hash-comparison/`.

Limpieza (los dumps pesan ~1 GB por lado):

```sh
rm -rf "$ROOT/0ad/binaries/system/oos_logs" "$ROOT/wasm-libs/build/oos_wasm"
```

---

## 8. Tabla rápida de troubleshooting

| Síntoma | Causa probable | Ir a |
|---|---|---|
| `Script value conversion check failed … (got type string)` o valores JS "imposibles" | Headers SM del build nativo (PUNBOX64) | §1 (y rebuild §5) |
| `fatal error: 'js/Modules.h' file not found` con el archivo "visible" | Symlinks absolutos rotos del dist mozjs | §1a |
| `symbol type mismatch: xmlFree` | Objetos compilados contra headers libxml2 de Fedora | §3 / §5.2 |
| `Aborted()` sin mensaje, o `(error while formatting error message)` | `-fignore-exceptions` y/o `%hs` en musl | §5.2 / §4.3 |
| `To use the emscripten port of SDL…` al compilar | Falta `-sUSE_SDL=2` en COMPILACIÓN | §5.2 |
| `missing function: <CTerrain/CMiniPatch/…>` en runtime | Archivo de graphics no incluido | §5.3 |
| `undefined symbol: vtable for <X>` en el LINK | Clase con vtable fuera del link (las vtables no se stubean) | §5.3 |
| `MOZ_RELEASE_ASSERT(!TlsContext.get())` / mapgen aborta | No se está usando la copia parcheada de ScriptContext | §4.3 |
| `Loading module … takes too long` | JobQueue no compartida (copia parcheada desactualizada) | §4.3 |
| `Error enumerating simulation/…` o `markForTranslation… is not defined` | Assets incompletos (falta sim completa o el mod `mod/`) | §6 |
| Segfault nativo instantáneo con `-ooslog` | Falta el `LD_PRELOAD` del shim | §7.1 |
| `[runner] OOS extraction failed … reading 'readdir'` | Link sin `-sEXPORTED_RUNTIME_METHODS=FS` o runner viejo (global.Module) | §7.2 |
| El run "ignora" un fix recién hecho | Binario stale (link falló antes) o cwd en un build viejo | Bitácora #25-26 |
| `node … \| grep` no muestra nada durante minutos | Block buffering | Redirigir a archivo |

---

## 9. Inventario de resultados esperados

| Artefacto | Valor esperado |
|---|---|
| `wasm-libs/install/lib/libxml2.a` | ~1.1 MB, miembros wasm32 |
| `wasm-libs/build/pyrogenesis.wasm` | ~7.2 MB (-O2) |
| `wasm-libs/build/pyrogenesis.data` | ~5.9 MB (~2950 archivos) |
| Objetos linkeados | ~310 |
| Replay WASM | 199 turnos, `Replay complete`, exit 0, ~7 min (sin ooslog) |
| Mapgen WASM | ~6.5 s, 808 entidades (nativo: ~1.5 s — sin JIT en ambos) |
| Comparación | **200/200 hashes idénticos**; `.dat` byte-idénticos |

**Documentos relacionados:** `../../WASM_LIBS.md` (ejecutivo de la fase), `BITACORA_PROBLEMAS.md` (los 27 problemas con causa raíz), Spike C (`../02-sm-compilacion/`) para reconstruir `sm_full.a` desde cero si hiciera falta.
