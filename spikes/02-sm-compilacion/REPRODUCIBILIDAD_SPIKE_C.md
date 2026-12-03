# REPRODUCIBILIDAD_SPIKE_C.md — Pasos para rehacer: SpiderMonkey 128 en WASM sin WASI

**Fecha:** 2026-06-21
**Objetivo:** Documentar de forma reproducible y ordenada todo lo necesario para cross-compilar SpiderMonkey 128.13.0 ESR a WASM vía Emscripten (sin WASI, single-threaded) y obtener un binario funcional que evalúa JS (`40+2=42`).

---

## PRERREQUISITOS DE ENTORNO

| Herramienta | Versión exacta | Ubicación |
|---|---|---|
| Emscripten | 4.0.10 (emcc clang 21.0.0) | `~/emsdk/` |
| Rust | 1.92.0 | `/opt/rust/` |
| Rust target | `wasm32-unknown-emscripten` | Instalado vía `rustup target add wasm32-unknown-emscripten` |
| Node.js | v22.14.0 | Sistema |
| Python | 3.13.9 | Sistema |
| llvm-objdump | LLVM 21 | `~/emsdk/upstream/bin/` |
| MozJS source | 128.13.0 ESR | `spike-etapa-c/mozjs-128.13.0.tar.xz` |

---

## PASO 1 — Extraer el tarball de SpiderMonkey

```sh
cd spike-etapa-c
tar xf mozjs-128.13.0.tar.xz
```

El directorio `spike-etapa-c/mozjs-128.13.0/` debe contener todo el árbol fuente de Firefox ESR (no solo `js/src/`).

---

## PASO 2 — Crear wrappers de toolchain Emscripten

Crear el directorio `spike-etapa-c/wasm-tools/` con 8 scripts bash que emulan los nombres de compilador que `mach` busca por convención de triple-target (`wasm32-unknown-emscripten-<tool>`).

Cada script tiene exactamente esta estructura (3 líneas):

```bash
#!/bin/bash
source ~/emsdk/emsdk_env.sh --quiet 2>/dev/null
exec <tool> "$@"
```

**Archivos a crear (todos con `chmod +x`):**

| Script | Redirige a |
|---|---|
| `wasm32-unknown-emscripten-clang` | `emcc` |
| `wasm32-unknown-emscripten-clang++` | `em++` |
| `wasm32-unknown-emscripten-ar` | `emar` |
| `wasm32-unknown-emscripten-ranlib` | `emranlib` |
| `wasm32-unknown-emscripten-c++` | `em++` |
| `wasm32-unknown-emscripten-cc` | `emcc` |
| `wasm32-emscripten-clang` | `emcc` |
| `wasm32-emscripten-clang++` | `em++` |

---

## PASO 3 — Crear archivo `mozconfig.wasm`

Ubicación: `spike-etapa-c/mozjs-128.13.0/mozconfig.wasm`

```ini
# Build only the JS engine
ac_add_options --enable-project=js

# WASM target via Emscripten
ac_add_options --target=wasm32-unknown-emscripten

# We need a shared JS lib for emscripten
ac_add_options --disable-shared-js

# Standalone SpiderMonkey can not use jemalloc
ac_add_options --disable-jemalloc

# Disable unneeded build parts
ac_add_options --without-intl-api
ac_add_options --disable-js-shell
ac_add_options --disable-tests

# Disable JIT - WASM doesn't support it
ac_add_options --disable-jit

# Pass extra options from environment
for option in ${MOZCONFIG_OPTIONS}; do
	ac_add_options "$option"
done

# Setup output dir
mk_add_options MOZ_OBJDIR=@TOPSRCDIR@/build-wasm
```

---

## PASO 4 — Aplicar parches al build system de Mozilla

Se requieren 18 modificaciones en total. Todas sobre `spike-etapa-c/mozjs-128.13.0/`.

### Parche 4A — `build/moz.configure/init.configure`
**Propósito:** Reconocer OS "Emscripten" y CPU wasm32 para emscripten.

En `split_triplet`, añadir detección de OS `emscripten`:
```diff
+elif os.startswith("emscripten"):
+    canonical_os = canonical_kernel = "Emscripten"
```

En detección de CPU:
```diff
-elif cpu == "wasm32" and allow_wasi:
+elif cpu == "wasm32" and (allow_wasi or canonical_kernel == "Emscripten"):
```

### Parche 4B — `python/mozbuild/mozbuild/configure/constants.py`
**Propósito:** Registrar "Emscripten" en los enums y preprocessor checks.

```diff
 class OS(EnumString):
+    "Emscripten",
```
```diff
 class Kernel(EnumString):
+    "Emscripten",
```
```diff
 kernel_preprocessor_checks = {
+    "Emscripten": "__EMSCRIPTEN__",
```

### Parche 4C — `build/moz.configure/toolchain.configure`
**Propósito:** Buscar compilador `clang` (emcc) para target Emscripten, sin caer en `gcc`.

Añadir branch para kernel Emscripten:
```diff
+elif host_or_target.kernel == "Emscripten":
+    supported = types = ("clang",)
```

Extender prefijos de toolchain también para `clang` (no solo para `gcc`):
```diff
+clang = ("clang",)
+if toolchain_prefix and host_or_target is target:
+    clang = tuple("%sclang" % p for p in toolchain_prefix) + clang
```

### Parche 4D — `config/make-system-wrappers.py`
**Propósito:** Undefinir macros C99 (`isfinite`, `isnan`, `isinf`, `isnormal`) tras `#include_next <math.h>`, porque rompen `std::isfinite()` en C++.

Añadir al generador de wrappers para que `math.h` incluya:
```c
#if defined(isfinite)
#undef isfinite
#endif
#if defined(isnan)
#undef isnan
#endif
#if defined(isinf)
#undef isinf
#endif
#if defined(isnormal)
#undef isnormal
#endif
```

### Parche 4E — `Cargo.toml` (raíz del repo)
**Propósito:** Cambiar `panic = "abort"` a `panic = "unwind"` porque la stdlib Rust para `wasm32-unknown-emscripten` se compiló con unwind.

En ambos perfiles `[profile.dev]` y `[profile.release]`:
```diff
-panic = "abort"
+panic = "unwind"
```

### Parche 4F — `js/src/vm/JSONPrinter.h` (~línea 56)
**Propósito:** La sobrecarga `property(const char*, size_t)` usa `size_t` que en wasm32 es `unsigned long` (distinto de `unsigned int`), causando ambigüedad. Añadir `__EMSCRIPTEN__` a la guarda.

```diff
-#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__)
+#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__) || defined(__EMSCRIPTEN__)
```

### Parche 4G — `js/src/vm/JSONPrinter.cpp` (~línea 203)
**Propósito:** Mismo cambio en la definición del método.

```diff
-#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__)
+#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__) || defined(__EMSCRIPTEN__)
```

### Parche 4H — `js/src/threading/posix/PosixThread.cpp`
**Propósito:** Emscripten no define `pthread_setname_np`. Añadir stub.

```diff
-  if (rv) {
-    rv = pthread_setname_np(
+  #ifdef __EMSCRIPTEN__
+    rv = 0;
+  #elif defined(__DragonFly__) || defined(__FreeBSD__) || defined(__OpenBSD__)
+    pthread_setname_np(pthread_self(), name);
```

### Parche 4I — `build/moz.configure/libraries.configure`
**Propósito:** Saltar detección de `pthread.h` y `pthread_create` para target Emscripten (single-threaded no los necesita).

Añadir variable:
```diff
+@depends(target)
+def target_is_emscripten(target):
+    return target.kernel == "Emscripten"
```

Usarla en las cláusulas `when=` de `pthread_create` y `pthread.h`:
```diff
-@checking("for pthread_create", when=target_is_posix | target_is_wasi, ...)
+@checking("for pthread_create", when=(target_is_posix | target_is_wasi) & ~target_is_emscripten, ...)
```

### Parche 4J — `js/src/vm/Runtime.cpp`
**Propósito:** Evitar que SpiderMonkey intente crear helper threads en Emscripten.

```diff
-    gCanUseExtraThreads = false;
-  #if !defined(__wasi__)
+  #if !defined(__wasi__) && !defined(__EMSCRIPTEN__)
+    gCanUseExtraThreads = false;
```

### Parche 4K — `js/src/moz.build`
**Propósito:** Seleccionar backend de threading noop (no posix) para Emscripten.

Añadir `"Emscripten"` al branch:
```diff
-if CONFIG["OS_ARCH"] in ("WASI", ...):
+if CONFIG["OS_ARCH"] in ("WASI", "Emscripten", ...):
     # usa threading/noop/NoopThread.cpp + threading/noop/CpuCount.cpp
     # en vez de threading/posix/
```

### Parche 4L — `mozglue/misc/moz.build`
**Propósito:** Seleccionar backend de mutex/CV noop para Emscripten.

Añadir `"Emscripten"` al branch que selecciona `Mutex_noop.cpp` + `ConditionVariable_noop.cpp`.

### Parche 4M — `mozglue/misc/MutexPlatformData_noop.h`
**Propósito:** El archivo tiene un `#error` que impide usarlo fuera de WASI.

```diff
-#if !defined(__wasi__)
-#error This code is for WASI only.
+#if !defined(__wasi__) && !defined(__EMSCRIPTEN__)
+#error This code is for WASI and Emscripten only.
```

### Parche 4N — `js/src/util/NativeStack.cpp`
**Propósito:** Usar `__builtin_frame_address(0)` (ruta WASI) para Emscripten, en vez de `pthread_getattr_np()` que falla en single-threaded.

En los `#include` y en la función `GetNativeStackBaseImpl()`:
```diff
-#elif defined(__wasi__)
+#elif defined(__wasi__) || defined(__EMSCRIPTEN__)
```

### Parche 4O — `js/src/gc/Memory.cpp`
**Propósito:** Usar `posix_memalign`/`free` (ruta WASI) para Emscripten. `mmap(MAP_ANON)` de Emscripten no asigna correctamente en single-threaded.

Tres sitios a modificar:
1. `MapInternal()` — `posix_memalign` en vez de `MozTaggedAnonymousMmap`
2. `UnmapInternal()` — `free()` en vez de `munmap()`
3. `MapAlignedPages()` — `posix_memalign` en vez de `MapMemory()`/`MapAlignedPagesRandom()`

En cada caso: añadir `|| defined(__EMSCRIPTEN__)` a los guards `__wasi__`.

### Parche 4P — `memory/mozalloc/mozalloc_abort.cpp`
**Propósito:** Romper la recursión infinita del handler de `abort()`.

Dos cambios:

1. La redefinición de `abort()` no debe activarse en Emscripten:
```diff
-#if defined(XP_WIN) || defined(MOZ_WIDGET_ANDROID)
+#if defined(XP_WIN) || defined(MOZ_WIDGET_ANDROID) || defined(__EMSCRIPTEN__)
```

2. En `mozalloc_abort()`, usar `emscripten_force_exit()`:
```diff
-    MOZ_CRASH_UNSAFE(msg);
+    #ifdef __EMSCRIPTEN__
+    emscripten_force_exit(1);
+    #else
+    MOZ_CRASH_UNSAFE(msg);
+    #endif
```

---

## PASO 5 — Compilar zlib de Emscripten (si no está ya)

```sh
embuilder build zlib
```

---

## PASO 6 — Compilar SpiderMonkey con `mach`

```sh
cd spike-etapa-c/mozjs-128.13.0

# Asegurarse de tener Rust en PATH
export PATH="/opt/rust/bin:$PATH"

MOZCONFIG=mozconfig.wasm \
BUILD_DIR=build-wasm \
CC=wasm32-unknown-emscripten-clang \
CXX=wasm32-unknown-emscripten-clang++ \
HOST_CC=gcc \
HOST_CXX=g++ \
PATH="$PWD/../wasm-tools:$HOME/emsdk/upstream/bin:$PATH" \
./mach build
```

**Variables de entorno explicadas:**
- `MOZCONFIG=mozconfig.wasm` — usa nuestra config personalizada con target WASM
- `BUILD_DIR=build-wasm` — directorio de salida
- `CC`/`CXX` — wrappers que redirigen a `emcc`/`em++`
- `HOST_CC`/`HOST_CXX` — forzados a GCC nativo (emcc no compila a x86_64)
- `PATH` — wrappers primero, luego binarios de emsdk para `llvm-objdump`

**Artefactos esperados tras build exitoso:**

| Archivo | Tamaño aprox. | Contenido |
|---|---|---|
| `build-wasm/js/src/build/libjs_static.a` | 359 MB | C++ de SpiderMonkey compilado a WASM (~135 objetos) |
| `build-wasm/wasm32-unknown-emscripten/release/libjsrust.a` | 24 MB | Rust de SpiderMonkey (jsrust + mozglue) |

---

## PASO 7 — Crear archive combinado `sm_full.a`

El build de Mozilla separa objetos de `js/src/`, `mfbt/`, `mozglue/` y `memory/`. Los dos últimos no se archivean automáticamente. Hay que combinarlos todos:

```sh
cd spike-etapa-c

# Borrar archive previo si existe
rm -f sm_full.a

# Extraer objetos de libjs_static.a (js/src/)
emar x mozjs-128.13.0/build-wasm/js/src/build/libjs_static.a

# Extraer objetos de libjsrust.a (Rust)
emar x mozjs-128.13.0/build-wasm/wasm32-unknown-emscripten/release/libjsrust.a

# Copiar TODOS los .o del árbol de build (mfbt/, mozglue/, memory/, etc.)
# excluyendo objetos host (host_*)
find mozjs-128.13.0/build-wasm -name '*.o' ! -name 'host_*' -exec cp {} . \;

# Crear archive combinado
emar crs sm_full.a *.o

# Limpiar .o sueltos (opcional)
rm -f *.o
```

---

## PASO 8 — Crear archivo stub `stubs.c`

Emscripten no implementa `madvise`. El GC de SpiderMonkey lo llama y causa un warning no fatal, pero es más limpio proveer un stub:

```c
#include <sys/mman.h>

int madvise(void* addr, size_t length, int advice) {
    (void)addr;
    (void)length;
    (void)advice;
    return 0;
}
```

Compilar:
```sh
cd spike-etapa-c
emcc -c stubs.c -o stubs.o
```

---

## PASO 9 — Crear programa de prueba `test_sm.cpp`

Programa que valida la secuencia completa de inicialización y ejecución JS:

```cpp
#include "js/Initialization.h"
#include "jsapi.h"
#include "jsfriendapi.h"
#include "js/CompilationAndEvaluation.h"
#include "js/Conversions.h"
#include "js/Exception.h"
#include "js/SourceText.h"
#include "js/RealmOptions.h"
#include "js/GlobalObject.h"
#include "js/GCAPI.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>

static const JSClass global_class = {
    "global", JSCLASS_GLOBAL_FLAGS, &JS::DefaultGlobalClassOps
};

int main() {
    printf("Step 1: JS_Init...\n");
    if (!JS_Init()) { printf("JS_Init failed\n"); return 1; }
    printf("JS_Init OK\n");

    printf("Step 2: JS_NewContext(2MB)...\n");
    JSContext* cx = JS_NewContext(2 * 1024 * 1024);
    if (!cx) { cx = JS_NewContext(1 * 1024 * 1024); }
    if (!cx) { cx = JS_NewContext(512 * 1024); }
    if (!cx) { printf("JS_NewContext failed completely\n"); return 1; }
    printf("JS_NewContext OK (maxbytes=%u)\n",
           JS_GetGCParameter(cx, JSGC_MAX_BYTES));

    printf("Step 3: Configuring GC...\n");
    JS_SetGCParameter(cx, JSGC_INCREMENTAL_GC_ENABLED, false);
    JS_SetGCParameter(cx, JSGC_COMPACTING_ENABLED, false);
    printf("GC configured\n");

    printf("Step 4: InitSelfHostedCode...\n");
    if (!JS::InitSelfHostedCode(cx)) {
        printf("InitSelfHostedCode failed\n");
        JS_DestroyContext(cx); return 1;
    }
    printf("InitSelfHostedCode OK\n");

    JS_SetContextPrivate(cx, NULL);

    printf("Step 5: Creating global...\n");
    JS::RealmCreationOptions creationOpt;
    creationOpt.setNewCompartmentAndZone();
    JS::RealmOptions opt(creationOpt, JS::RealmBehaviors{});
    JS::RootedObject global(cx,
        JS_NewGlobalObject(cx, &global_class, nullptr,
            JS::OnNewGlobalHookOption::FireOnNewGlobalHook, opt));
    if (!global) {
        printf("JS_NewGlobalObject failed\n");
        JS_DestroyContext(cx); return 1;
    }
    printf("JS_NewGlobalObject OK\n");

    {
        JSAutoRealm ar(cx, global);
        printf("Step 6: InitRealmStandardClasses...\n");
        if (!JS::InitRealmStandardClasses(cx)) {
            printf("InitRealmStandardClasses failed\n");
            JS_DestroyContext(cx); return 1;
        }
        printf("InitRealmStandardClasses OK\n");

        printf("Step 7: Evaluating '40+2'...\n");
        const char* code = "40 + 2";
        JS::SourceText<mozilla::Utf8Unit> srcBuf;
        if (!srcBuf.init(cx, code, strlen(code),
                         JS::SourceOwnership::Borrowed)) {
            JS_DestroyContext(cx); return 1;
        }
        JS::RootedValue rval(cx);
        if (!JS::Evaluate(cx, JS::CompileOptions(cx), srcBuf, &rval)) {
            printf("Evaluate failed\n");
            JS_DestroyContext(cx); return 1;
        }
        int32_t result;
        JS::ToInt32(cx, rval, &result);
        printf("Result: %s = %d\n", code, result);
    }

    JS_DestroyContext(cx);
    JS_ShutDown();
    printf("SUCCESS: SpiderMonkey WASM is alive!\n");
    return 0;
}
```

---

## PASO 10 — Linkear binario WASM final

```sh
cd spike-etapa-c

emcc -O2 \
  -s WASM=1 \
  -s STACK_SIZE=8388608 \
  -s INITIAL_MEMORY=64MB \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s NO_EXIT_RUNTIME=0 \
  -s NO_FILESYSTEM=1 \
  -o test_sm.js \
  test_sm.cpp stubs.o sm_full.a
```

**Flags críticas explicadas:**
- `STACK_SIZE=8388608` (8MB): el default 64KB es insuficiente para la inicialización de SpiderMonkey
- `INITIAL_MEMORY=64MB`: suficiente para el heap JS + runtime
- `ALLOW_MEMORY_GROWTH=1`: el heap puede expandirse dinámicamente
- `NO_FILESYSTEM=1`: no necesitamos FS virtual (ahorra código, basta para eval)
- `NO_EXIT_RUNTIME=0`: permite que `main()` retorne y el runtime se cierre

**Artefactos generados:**

| Archivo | Tamaño aprox. |
|---|---|
| `test_sm.wasm` | 4.8 MB |
| `test_sm.js` | 180 KB |

---

## PASO 11 — Ejecutar prueba de vida

```sh
cd spike-etapa-c
node test_sm.js
```

**Salida esperada:**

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

---

## RESUMEN DEL ORDEN DE EJECUCIÓN

| # | Paso | Depende de |
|---|---|---|
| 0 | Instalar prerrequisitos (emsdk, Rust, Node, Python) | Nada |
| 1 | Extraer tarball `mozjs-128.13.0.tar.xz` | Paso 0 |
| 2 | Crear wrappers en `wasm-tools/` | Paso 0 |
| 3 | Crear `mozconfig.wasm` | Paso 1 |
| 4A–4P | Aplicar los 18 parches al build system de Mozilla | Paso 1 |
| 5 | `embuilder build zlib` | Paso 0 |
| 6 | Ejecutar `./mach build` con entorno configurado | Pasos 1–5 |
| 7 | Crear `sm_full.a` combinando todos los `.o` | Paso 6 |
| 8 | Compilar `stubs.c` → `stubs.o` | Paso 0 |
| 9 | Escribir `test_sm.cpp` | Nada |
| 10 | Linkear con `emcc -s STACK_SIZE=8MB ...` → `test_sm.wasm` + `test_sm.js` | Pasos 7, 8, 9 |
| 11 | Ejecutar `node test_sm.js` y verificar `40+2=42` | Paso 10 |

---

## BLOQUEOS ENCONTRADOS Y CÓMO SE RESOLVIERON

| # | Bloqueo | Síntoma | Causa raíz | Fix (parche) |
|---|---|---|---|---|
| 1 | MozJS no reconoce `wasm32-unknown-emscripten` | `ValueError: Unknown OS` | `init.configure` solo acepta wasm32 con `allow_wasi` | Parches 4A + 4B |
| 2 | Build system no encuentra emcc | Usa GCC del sistema | `toolchain.configure` no busca clang para emscripten | Parches 4C + wrappers (Paso 2) |
| 3 | Host compiler incorrecto | `emcc: unsupported target x86_64` | `mach` reutiliza el compilador target como host | `HOST_CC=gcc HOST_CXX=g++` (Paso 6) |
| 4 | No encuentra `llvm-objdump` | `ERROR: Cannot find llvm-objdump` | No está en PATH | `PATH` incluye `~/emsdk/upstream/bin` (Paso 6) |
| 5 | `zlib.h` no encontrado | `fatal error: zlib.h` | Port zlib no compilado en emsdk | `embuilder build zlib` (Paso 5) |
| 6 | Macros C99 rompen `std::isfinite()` | `expected unqualified-id` en FloatingPoint.h | `math.h` de musl define `isfinite`/`isnan`/etc como macros | Parche 4D |
| 7 | Rust `panic = "abort"` incompatible | `error: requires panic strategy unwind` | stdlib emscripten usa unwind, workspace fuerza abort | Parche 4E |
| 8 | Ambigüedad `size_t` en JSONPrinter | `call to member function 'property' is ambiguous` | En wasm32 `size_t` ≠ `uint32_t`, guardas no incluían Emscripten | Parches 4F + 4G |
| 9 | `pthread_setname_np` indefinido | `wasm-ld: undefined symbol: pthread_setname_np` | Emscripten no define `__linux__`, cae en `#else` que asume Linux | Parche 4H |
| 10 | `JS_NewContext()` retorna NULL | Fallo tras `JS_Init()` exitoso | `configure` detectó `pthread.h` → `MOZ_USE_PTHREADS=1` sin `-s USE_PTHREADS=1` → TLS roto | Parches 4I, 4J, 4K, 4L (conjunto TLS/pthreads) |
| 11 | `MutexPlatformData_noop.h` rechaza Emscripten | `#error This code is for WASI only` | Guard no incluía `__EMSCRIPTEN__` | Parche 4M |
| 12 | Crash en `GetNativeStackBaseImpl` | `MOZ_CRASH("pthread_attr_getstack failed")` | Caía en ruta pthreads, `pthread_getattr_np` es stub | Parche 4N |
| 13 | Crash en `MapAlignedPages` | `abort()` durante init del GC | Caía en ruta `mmap(MAP_ANON)` que no funciona en single-threaded | Parche 4O |
| 14 | Recursión infinita en handler de abort | Loop infinito "Redirecting call to abort()" | `mozalloc_abort` redefine `abort()` → `MOZ_CRASH_UNSAFE` → `abort()` → loop | Parche 4P |
| 15 | Archive `sm_full.a` contaminado | Símbolos viejos pese a recompilar | `llvm-ar crs` no elimina objetos existentes | Borrar antes de reconstruir (Paso 7) |
| 16 | Stack overflow al inicializar | Crash durante init de SM | Default 64KB de stack insuficiente | `-s STACK_SIZE=8MB` (Paso 10) |

---

## LECCIONES CLAVE

1. **Emscripten ≠ WASI.** Ambos son wasm32, pero Emscripten tiene stubs de `pthread.h`, `mmap`, `munmap` que compilan pero no funcionan correctamente en single-threaded. La ruta WASI (`posix_memalign`, `__builtin_frame_address`, noop threads) es la correcta.

2. **El patrón `__wasi__` es la guía.** Donde WASI tiene un camino alternativo, Emscripten single-threaded casi siempre debe seguirlo. Buscar `__wasi__` en el código y añadir `|| defined(__EMSCRIPTEN__)` cubre la mayoría de los casos.

3. **No usar `mmap` en Emscripten single-threaded.** Aunque el símbolo existe, `mmap(MAP_ANON)` no asigna correctamente. Usar `posix_memalign`/`malloc`/`free`.

4. **Limpiar artifacts entre builds.** Los archives `.a` acumulan objetos si no se borran antes de `llvm-ar crs`.

5. **Stack size grande.** SpiderMonkey necesita al menos 8MB de stack en WASM.

6. **El handler de `abort()` causa recursión infinita.** `mozalloc_abort.cpp` redefine `abort()` → llama a `MOZ_CRASH_UNSAFE` → llama a `abort()` → bucle infinito. Para Emscripten, usar `emscripten_force_exit()`.

7. **Forzar compilador host nativo.** `mach` reutiliza el compilador target como host si no se especifica `HOST_CC`/`HOST_CXX`. `emcc` no compila a x86_64.

8. **El build de Mozilla separa objetos en directorios.** `libjs_static.a` solo contiene `js/src/build/`. Los objetos de `mfbt/`, `mozglue/`, `memory/` están sueltos en el árbol. Hay que combinarlos manualmente en `sm_full.a`.

---

## LO QUE FUNCIONA Y LO QUE NO

### Funciona
- Build system de Mozilla adaptado para target `wasm32-unknown-emscripten`
- C++ de SpiderMonkey compila a WASM
- Rust de SpiderMonkey (jsrust, mozglue) cross-compila a `wasm32-unknown-emscripten`
- `JS_Init()`, `JS_NewContext()`, `InitSelfHostedCode()`, evaluación JS — todo operativo
- Intérprete JS (sin JIT) funcional
- Sin dependencia de `SharedArrayBuffer`, COOP/COEP, ni `-s USE_PTHREADS`

### No probado / fuera del alcance de este spike
- JIT (deshabilitado en build: `--disable-jit`)
- Threads (single-threaded por diseño)
- Intl API (deshabilitada: `--without-intl-api`)
- Shell interactivo (no compilado: `--disable-js-shell`)
- Múltiples realms/compartments concurrentes
- Integración con el engine de 0 A.D.

---

## ARCHIVOS GENERADOS EN EL SPIKE

| Archivo | Propósito |
|---|---|
| `spike-etapa-c/wasm-tools/` (8 scripts) | Wrappers triple-prefijados para emcc/em++/emar/emranlib |
| `spike-etapa-c/mozjs-128.13.0/mozconfig.wasm` | Configuración de `mach` para target WASM |
| `spike-etapa-c/mozjs-128.13.0/build-wasm/` | Directorio de build de mach |
| `spike-etapa-c/sm_full.a` | Archive combinado (~369 MB) de todos los objetos compilados |
| `spike-etapa-c/test_sm.cpp` | Programa de prueba de vida (evalúa 40+2) |
| `spike-etapa-c/stubs.c` | Stub para `madvise` |
| `spike-etapa-c/stubs.o` | Objeto compilado del stub |
| `spike-etapa-c/test_sm.wasm` | Binario WASM final (~4.8 MB) |
| `spike-etapa-c/test_sm.js` | JS glue de Emscripten (~180 KB) |

---

## ARCHIVOS MODIFICADOS EN MOZJS-128.13.0 (18 archivos)

| # | Archivo | Tipo de cambio |
|---|---|---|
| 1 | `build/moz.configure/init.configure` | Añadir OS "Emscripten", CPU wasm32 para emscripten |
| 2 | `build/moz.configure/toolchain.configure` | Kernel Emscripten → buscar clang, prefijos clang |
| 3 | `build/moz.configure/libraries.configure` | `target_is_emscripten`, saltar detección pthread |
| 4 | `python/mozbuild/mozbuild/configure/constants.py` | Registrar Emscripten en OS/Kernel enums |
| 5 | `config/make-system-wrappers.py` | Undefine macros C99 en wrapper math.h |
| 6 | `Cargo.toml` | `panic = "unwind"` (era `"abort"`) |
| 7 | `js/src/vm/JSONPrinter.h` | `size_t` overload para `__EMSCRIPTEN__` |
| 8 | `js/src/vm/JSONPrinter.cpp` | `size_t` overload para `__EMSCRIPTEN__` |
| 9 | `js/src/threading/posix/PosixThread.cpp` | Stub `pthread_setname_np` para Emscripten |
| 10 | `js/src/vm/Runtime.cpp` | `gCanUseExtraThreads = false` para `__EMSCRIPTEN__` |
| 11 | `js/src/util/NativeStack.cpp` | `__builtin_frame_address` para `__EMSCRIPTEN__` |
| 12 | `js/src/gc/Memory.cpp` | `posix_memalign`/`free` (ruta WASI) para `__EMSCRIPTEN__` |
| 13 | `js/src/moz.build` | Añadir Emscripten al branch threading noop |
| 14 | `mozglue/misc/moz.build` | Añadir Emscripten al branch mutex/CV noop |
| 15 | `mozglue/misc/MutexPlatformData_noop.h` | Permitir `__EMSCRIPTEN__` (no solo WASI) |
| 16 | `memory/mozalloc/mozalloc_abort.cpp` | `emscripten_force_exit()` en vez de recursión |
| 17 | `js/src/threading/posix/PosixThread.cpp` | Ver parche 4H |
| 18 | `js/src/vm/Runtime.cpp` | Ver parche 4J |

---

## COMANDO RÁPIDO PARA REHACER TODO

```sh
#!/bin/bash
set -e

# === Prerrequisitos ===
# Asegurar que ~/emsdk está instalado y activado
# Asegurar que /opt/rust/bin está en PATH
# Asegurar que rustup target add wasm32-unknown-emscripten ya se ejecutó

cd spike-etapa-c

# 1. Extraer tarball
tar xf mozjs-128.13.0.tar.xz

# 2. Crear wrappers (asumiendo que ya existen en wasm-tools/)
chmod +x wasm-tools/*

# 3. Copiar mozconfig.wasm al directorio fuente (ya está en mozjs-128.13.0/)

# 4. APLICAR PARCHES — MANUAL, no automatizado aquí
#    (Ver PASO 4 arriba para cada archivo)

# 5. zlib
embuilder build zlib

# 6. Build con mach
cd mozjs-128.13.0
export PATH="/opt/rust/bin:$PATH"
MOZCONFIG=mozconfig.wasm \
BUILD_DIR=build-wasm \
CC=wasm32-unknown-emscripten-clang \
CXX=wasm32-unknown-emscripten-clang++ \
HOST_CC=gcc \
HOST_CXX=g++ \
PATH="$PWD/../wasm-tools:$HOME/emsdk/upstream/bin:$PATH" \
./mach build
cd ..

# 7. Archive combinado
rm -f sm_full.a
emar x mozjs-128.13.0/build-wasm/js/src/build/libjs_static.a
emar x mozjs-128.13.0/build-wasm/wasm32-unknown-emscripten/release/libjsrust.a
find mozjs-128.13.0/build-wasm -name '*.o' ! -name 'host_*' -exec cp {} . \;
emar crs sm_full.a *.o
rm -f *.o

# 8. Stub
emcc -c stubs.c -o stubs.o

# 9. Link final
emcc -O2 \
  -s WASM=1 \
  -s STACK_SIZE=8388608 \
  -s INITIAL_MEMORY=64MB \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s NO_EXIT_RUNTIME=0 \
  -s NO_FILESYSTEM=1 \
  -o test_sm.js \
  test_sm.cpp stubs.o sm_full.a

# 10. Prueba
node test_sm.js
```
