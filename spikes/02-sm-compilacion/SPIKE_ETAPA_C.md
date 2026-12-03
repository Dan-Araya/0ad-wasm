# SPIKE_ETAPA_C.md — Cross-compilar SpiderMonkey 128 a WASM (Emscripten)

**Fecha:** 2026-06-19 (inicio) / 2026-06-20 (completado)
**Objetivo:** Determinar si MozJS 128.13.0 ESR se puede cross-compilar a `wasm32-unknown-emscripten` y obtener un módulo WASM funcional.
**Resultado:** GO DEFINITIVO — SpiderMonkey evalúa JS en WASM. 40+2 = 42.

---

## 1. Versiones de toolchain

| Herramienta | Versión | Ubicación |
|---|---|---|
| **Emscripten** | 4.0.10 (emcc clang 21.0.0) | `~/emsdk/` |
| **Rust** | 1.92.0 | `/opt/rust/` |
| **Rust target** | `wasm32-unknown-emscripten` | Ya instalado |
| **Node.js** | v22.14.0 | Sistema |
| **Python** | 3.13.9 | Sistema |
| **llvm-objdump** | LLVM 21 (emsdk) | `~/emsdk/upstream/bin/` |
| **MozJS source** | 128.13.0 ESR (mismo tarball de WFG) | `0ad/libraries/source/spidermonkey/mozjs-128.13.0.tar.xz` |

---

## 2. Enfoque de build intentado

### Estrategia
Intentamos cross-compilar SpiderMonkey standalone a WASM usando `mach` de Mozilla con `--target=wasm32-unknown-emscripten`, el mismo fuente que usa 0 A.D. (con parches WFG adaptados).

### 2.1 Parches necesarios al build system de Mozilla

MozJS 128 ESR **no tiene soporte nativo** para `wasm32-unknown-emscripten`. Soporta `wasm32-wasi` (con `allow_wasi=True` en el proyecto `js`) pero no `emscripten`. Fueron necesarios los siguientes parches:

#### A. `init.configure` — Añadir OS "Emscripten" y CPU wasm32
```diff
+# En split_triplet, OS detection:
+elif os.startswith("emscripten"):
+    canonical_os = canonical_kernel = "Emscripten"
+
+# En CPU detection:
-elif cpu == "wasm32" and allow_wasi:
+elif cpu == "wasm32" and (allow_wasi or canonical_kernel == "Emscripten"):
```

#### B. `constants.py` — Registrar "Emscripten" en enums OS/Kernel
```diff
 class OS(EnumString):
+    "Emscripten",
 class Kernel(EnumString):
+    "Emscripten",
 kernel_preprocessor_checks = {
+    "Emscripten": "__EMSCRIPTEN__",
```

#### C. `toolchain.configure` — Buscar compilador `clang` para Emscripten
```diff
+elif host_or_target.kernel == "Emscripten":
+    supported = types = ("clang",)
```
Y añadir prefijo de toolchain para búsqueda de `clang` (no solo `gcc`):
```diff
+clang = ("clang",)
+if toolchain_prefix and host_or_target is target:
+    clang = tuple("%sclang" % p for p in toolchain_prefix) + clang
```

#### D. Wrappers para toolchain Emscripten
Creamos wrappers en `spike-etapa-c/wasm-tools/` que emulan los nombres triple-prefijados que `mach` busca:
```
wasm32-unknown-emscripten-clang  → emcc
wasm32-unknown-emscripten-clang++ → em++
wasm32-emscripten-clang          → emcc
wasm32-emscripten-clang++        → em++
```

#### E. `make-system-wrappers.py` — Undefine macros C99 de Emscripten
El `math.h` de Emscripten (musl) define `isfinite()`, `isnan()` etc. como macros C, que rompen `std::isfinite()` en FloatingPoint.h. Se modificó el generador de `system_wrappers` para undefinir estas macros tras `#include_next <math.h>`.

#### F. `Cargo.toml` — Cambiar `panic = "abort"` a `panic = "unwind"`
El target Rust `wasm32-unknown-emscripten` requiere `panic="unwind"` (la stdlib se compiló así), pero el workspace Cargo de Mozilla fuerza `panic="abort"`.

#### G. `JSONPrinter.h` y `JSONPrinter.cpp` — size_t overload para Emscripten
En wasm32, `size_t` es `unsigned long` (distinto de `unsigned int`/`uint32_t`), causando ambigüedad. La sobrecarga ya existía para `XP_DARWIN`, `__OpenBSD__` y `__wasi__`. Se añadió `__EMSCRIPTEN__`.

#### H. `PosixThread.cpp` — Stub para pthread_setname_np
Emscripten no define `__linux__`, por lo que cae en el `#else` que llama `pthread_setname_np(pthread_self(), name)`. Se añadió un `#ifdef __EMSCRIPTEN__` con `rv = 0`.

---

## 3. Resultado: BUILD EXITOSO

### Artefactos generados

| Archivo | Tamaño | Contenido |
|---|---|---|
| `build-wasm/js/src/build/libjs_static.a` | 359 MB | C++ de SpiderMonkey compilado a WASM (135 objetos) |
| `build-wasm/wasm32-unknown-emscripten/release/libjsrust.a` | 24 MB | Rust de SpiderMonkey compilado a WASM (jsrust + mozglue-static) |
| `spike-etapa-c/test_sm.wasm` | 6 MB | Binario WASM con test de vida + SpiderMonkey linkado |
| `spike-etapa-c/test_sm.js` | 177 KB | JS glue de Emscripten |

### Comando de build exitoso
```sh
cd spike-etapa-c/mozjs-128.13.0
MOZCONFIG=mozconfig.wasm BUILD_DIR=build-wasm \
  CC=wasm32-unknown-emscripten-clang \
  CXX=wasm32-unknown-emscripten-clang++ \
  HOST_CC=gcc HOST_CXX=g++ \
  PATH="$PWD/../wasm-tools:$HOME/emsdk/upstream/bin:$PATH" \
  ./mach build
```

### Configuración mozconfig.wasm
```
--enable-project=js
--target=wasm32-unknown-emscripten
--disable-shared-js
--disable-jemalloc
--without-intl-api
--disable-js-shell
--disable-tests
--disable-jit
```

---

## 4. Prueba de vida: COMPLETA (2026-06-20)

### Resultado: GO DEFINITIVO

SpiderMonkey 128.13.0 ESR corre en WASM (Node.js) single-threaded. Evalúa JS correctamente.

```
Step 1: JS_Init...
JS_Init OK
Step 2: JS_NewContext(2MB)...
JS_NewContext OK (maxbytes=2097152)
Step 3: Configuring GC...
GC configured
Step 4: InitSelfHostedCode...
InitSelfHostedCode OK
Step 5: Creating global...
JS_NewGlobalObject OK
Step 6: InitRealmStandardClasses...
InitRealmStandardClasses OK
Step 7: Evaluating '40+2'...
Result: 40 + 2 = 42
SUCCESS: SpiderMonkey WASM is alive!
```

### Fixes aplicados para cerrar el bloqueo de JS_NewContext()

El diagnóstico original era correcto: la detección de `pthread.h` en el configure de Mozilla
para target Emscripten activaba `MOZ_USE_PTHREADS=1`, pero el runtime single-threaded de
Emscripten no provee TLS/pthreads reales. Se aplicaron 5 tipos de fix:

#### Fix 1: Deshabilitar detección de pthreads para Emscripten
**Archivo:** `build/moz.configure/libraries.configure`
Añadido `target_is_emscripten` y usado para saltar la detección de `pthread_create` y `pthread.h`.
Esto evita `-DHAVE_PTHREAD_H` y `MOZ_USE_PTHREADS=1` en el build.

#### Fix 2: Usar backends noop para threading y mutexes
**Archivos:** `js/src/moz.build`, `mozglue/misc/moz.build`
Se añadió `"Emscripten"` al branch `OS_ARCH in ("WASI", ...)` que selecciona:
- `threading/noop/` (NoopThread.cpp, CpuCount.cpp) en vez de `threading/posix/`
- `Mutex_noop.cpp` + `ConditionVariable_noop.cpp` en vez de las versiones posix

#### Fix 3: Guards `__EMSCRIPTEN__` en código C++
**Archivos modificados:**
- `js/src/vm/Runtime.cpp` — `gCanUseExtraThreads = false` para Emscripten (evita crear threads)
- `js/src/util/NativeStack.cpp` — usar `__builtin_frame_address(0)` (igual que WASI) en vez de `pthread_getattr_np()`
- `js/src/gc/Memory.cpp` — usar `posix_memalign()`/`free()` (ruta WASI) en vez de `mmap(MAP_ANON)`/`munmap()`
- `mozglue/misc/MutexPlatformData_noop.h` — permitir Emscripten (el `#error` era solo para WASI)
- `memory/mozalloc/mozalloc_abort.cpp` — usar `emscripten_force_exit()` en vez de `MOZ_CRASH_UNSAFE()` para evitar recursión infinita en el handler de abort

#### Fix 4: Build archive limpio
El `sm_full.a` anterior acumulaba objetos stale de builds previos. Se reconstruyó desde cero
extrayendo objetos de `libjs_static.a` + `libjsrust.a` + objetos sueltos del directorio `build-wasm/`.

#### Fix 5: Stack size
Se usó `-s STACK_SIZE=8388608` (8MB) en el link final. El default de Emscripten (64KB) es
insuficiente para la inicialización de SpiderMonkey.

### Warnings observados (no críticos)
- `unsupported syscall: __syscall_getrusage` — el GC intenta medir page faults. Inofensivo.
- `archive member 'host_*.o' is neither Wasm object file nor LLVM bitcode` — objetos host descartados por el linker.

### Binario final
| Archivo | Tamaño |
|---|---|
| `test_sm.wasm` | 4.8 MB |
| `test_sm.js` | 180 KB |
| `sm_full.a` | 369 MB |

---

## 5. Veredicto: GO DEFINITIVO

SpiderMonkey 128.13.0 ESR cross-compila y ejecuta en WASM vía Emscripten, **single-threaded**.
La prueba de vida pasa completa: `JS_Init` → `JS_NewContext` → crear global → evaluar `40+2` → **42**.

### Lo que funciona
- Build system de Mozilla adaptado para target `wasm32-unknown-emscripten`
- C++ de SpiderMonkey compila a WASM
- Rust de SpiderMonkey (jsrust, mozglue) cross-compila a `wasm32-unknown-emscripten`
- `JS_Init()`, `JS_NewContext()`, `InitSelfHostedCode()`, evaluación JS — todo operativo
- Intérprete JS (sin JIT) funcional
- Sin dependencia de `SharedArrayBuffer`, COOP/COEP, ni `-s USE_PTHREADS`

### Reservas resueltas
1. **Pthreads/TLS** — RESUELTO. SpiderMonkey construido sin pthreads, usando backend noop.
2. **`madvise`** — RESUELTO. Reemplazado `mmap(MAP_ANON)` por `posix_memalign()` para Emscripten.
3. **Self-hosted code** — RESUELTO. `InitSelfHostedCode()` carga desde XDR embebido en el binario.
4. **Guards `__EMSCRIPTEN__`** — RESUELTO. Añadidos donde había `__wasi__` (NativeStack, Memory, MutexPlatformData, Runtime).
5. **`mozalloc_abort` recursion** — RESUELTO. Parcheado para usar `emscripten_force_exit()`.

### Observaciones
- El tamaño del binario WASM es 4.8 MB (con dead-code elimination, sin debug info).
- Stack size de 8MB necesario para la inicialización.
- `getrusage` no implementado en Emscripten (warning inofensivo).

---

## 6. Próximo paso

El spike de SpiderMonkey está cerrado. SpiderMonkey 128 single-threaded funciona en WASM.
Próximo paso: integrar SpiderMonkey WASM con el engine de 0 A.D. (fuera del alcance de este spike).

---

## Anexo: Archivos modificados en este spike (completado)

Todos los cambios están en `spike-etapa-c/mozjs-128.13.0/` (copia del tarball):

| Archivo | Cambio |
|---|---|
| `build/moz.configure/init.configure` | Añadir OS "Emscripten", CPU wasm32 para emscripten |
| `build/moz.configure/toolchain.configure` | Kernel Emscripten → buscar clang, prefijos clang |
| `build/moz.configure/libraries.configure` | Añadir `target_is_emscripten`, saltar detección pthread |
| `python/mozbuild/mozbuild/configure/constants.py` | Registrar Emscripten en OS/Kernel enums |
| `config/make-system-wrappers.py` | Undefine macros C99 en wrapper math.h |
| `Cargo.toml` | `panic = "unwind"` (era `"abort"`) |
| `js/src/vm/JSONPrinter.h` | `size_t` overload para `__EMSCRIPTEN__` |
| `js/src/vm/JSONPrinter.cpp` | `size_t` overload para `__EMSCRIPTEN__` |
| `js/src/threading/posix/PosixThread.cpp` | Stub `pthread_setname_np` para Emscripten |
| `js/src/vm/Runtime.cpp` | `gCanUseExtraThreads = false` para `__EMSCRIPTEN__` |
| `js/src/util/NativeStack.cpp` | Usar `__builtin_frame_address` para `__EMSCRIPTEN__` |
| `js/src/gc/Memory.cpp` | Usar `posix_memalign`/`free` (ruta WASI) para `__EMSCRIPTEN__` |
| `js/src/moz.build` | Añadir Emscripten al branch threading noop |
| `mozglue/misc/moz.build` | Añadir Emscripten al branch mutex/CV noop |
| `mozglue/misc/MutexPlatformData_noop.h` | Permitir `__EMSCRIPTEN__` (no solo WASI) |
| `memory/mozalloc/mozalloc_abort.cpp` | `emscripten_force_exit()` en vez de `MOZ_CRASH_UNSAFE` |

Archivos auxiliares en `spike-etapa-c/`:
| Archivo | Propósito |
|---|---|
| `wasm-tools/` | Wrappers triple-prefijados para emcc/em++/emar |
| `test_sm.cpp` | Programa de prueba de vida (evalúa 40+2) |
| `stubs.c` | Stub para `madvise` (Emscripten no lo implementa) |
| `sm_full.a` | Archive combinado de todos los objetos compilados |
| `mozconfig.wasm` | Configuración de mach para WASM |
