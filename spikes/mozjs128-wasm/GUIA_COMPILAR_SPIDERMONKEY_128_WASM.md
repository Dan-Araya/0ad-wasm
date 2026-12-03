# SpiderMonkey 128.13.0 ESR en WebAssembly con Emscripten

Guía reproducible, basada únicamente en los spikes de compilación/port de
SpiderMonkey. El resultado validado es MozJS 128.13.0 ESR en
`wasm32-unknown-emscripten`, sin JIT ni threads, capaz de inicializar el
runtime y evaluar `40 + 2 = 42` bajo Node. No cubre la integración con 0 A.D.

## Resultado y decisiones de diseño

- Target: `wasm32-unknown-emscripten` con Emscripten 4.0.10 (clang 21).
- Modo: single-threaded, **sin** `-s USE_PTHREADS=1`, sin `SharedArrayBuffer`.
- Motor: intérprete; `--disable-jit` es obligatorio porque WASM no puede
  generar ni ejecutar código máquina nativo desde dentro del módulo.
- Se deshabilitan Intl, shell y tests para reducir dependencias y tamaño.
- Usa el árbol fuente **completo** de Firefox ESR, no sólo `js/src`: los
  parches necesarios viven también en `build/`, `python/`, `mozglue/` y
  `memory/`.

La regla central: Emscripten sin pthreads expone headers y símbolos POSIX que
son stubs. No hay que tratarlos como soporte real. En los puntos en que MozJS
ya tiene una ruta `__wasi__` sin threads, se debe extender a
`__EMSCRIPTEN__`.

## 1. Prerrequisitos

Versiones usadas en el spike: Emscripten 4.0.10, Rust 1.92 con el target
`wasm32-unknown-emscripten`, Node 22.14, Python 3.13 y `llvm-objdump` del
emsdk. Instalar el target de Rust antes de construir:

```sh
rustup target add wasm32-unknown-emscripten
source /ruta/al/emsdk/emsdk_env.sh
embuilder build zlib
```

El último comando es necesario: el header `zlib.h` está en el sysroot, pero
la librería del port puede no estar construida. Si se omite, el build falla
con `fatal error: 'zlib.h' file not found`.

Descargar y extraer la fuente completa de Firefox 128.13.0 ESR. Tras extraer,
deben existir `js/src/`, `build/moz.configure/`, `python/mozbuild/`,
`mozglue/`, `memory/mozalloc/` y el `Cargo.toml` raíz:

```sh
tar xf firefox-128.13.0esr.source.tar.xz
cd firefox-128.13.0
```

## 2. Wrappers del toolchain

`mach` busca ejecutables con prefijo de triple; emsdk provee `emcc` y `em++`,
no `wasm32-unknown-emscripten-clang`. Crear `wasm-tools/` fuera o dentro del
árbol y anteponerlo al `PATH`:

| Wrapper | Ejecuta |
|---|---|
| `wasm32-unknown-emscripten-clang`, `wasm32-unknown-emscripten-cc`, `wasm32-emscripten-clang` | `emcc` |
| `wasm32-unknown-emscripten-clang++`, `wasm32-unknown-emscripten-c++`, `wasm32-emscripten-clang++` | `em++` |
| `wasm32-unknown-emscripten-ar` | `emar` |
| `wasm32-unknown-emscripten-ranlib` | `emranlib` |

Cada wrapper puede ser:

```bash
#!/usr/bin/env bash
source /ruta/al/emsdk/emsdk_env.sh --quiet
exec emcc "$@" # cambiar por em++, emar o emranlib según corresponda
```

No basta con exportar `CC=emcc`: sin wrappers y sin el parche de toolchain,
configure puede escoger el `gcc` nativo en vez de Emscripten.

## 3. `mozconfig.wasm`

Crear este archivo en la raíz fuente:

```ini
ac_add_options --enable-project=js
ac_add_options --target=wasm32-unknown-emscripten
ac_add_options --disable-shared-js
ac_add_options --disable-jemalloc
ac_add_options --without-intl-api
ac_add_options --disable-js-shell
ac_add_options --disable-tests
ac_add_options --disable-jit
mk_add_options MOZ_OBJDIR=@TOPSRCDIR@/build-wasm
```

`--disable-shared-js` produce una biblioteca estática apta para enlazar con
Emscripten; jemalloc no es apropiado para este target. Si se necesita
`Intl.*`, habrá que reintroducir ICU: no está validado por este procedimiento.

## 4. Parches requeridos a MozJS 128

Los contextos exactos pueden desplazarse entre revisiones; aplicar cada
cambio por intención y revisar el diff. Son 16 archivos/18 ediciones.

### 4.1 Enseñar Emscripten al configure

1. En `build/moz.configure/init.configure`, reconocer el OS:

```python
elif os.startswith("emscripten"):
    canonical_os = canonical_kernel = "Emscripten"
```

Y aceptar CPU wasm32 para él:

```diff
-elif cpu == "wasm32" and allow_wasi:
+elif cpu == "wasm32" and (allow_wasi or canonical_kernel == "Emscripten"):
```

2. En `python/mozbuild/mozbuild/configure/constants.py`, añadir
`"Emscripten"` a `OS` y `Kernel`, más:

```python
kernel_preprocessor_checks = {
    # ...
    "Emscripten": "__EMSCRIPTEN__",
}
```

Sin ambos cambios aparece `ValueError: Unknown OS: wasm32-unknown-emscripten`.

3. En `build/moz.configure/toolchain.configure`, para el kernel Emscripten
forzar clang:

```python
elif host_or_target.kernel == "Emscripten":
    supported = types = ("clang",)
```

Además, hacer que la búsqueda de clang aplique el prefijo del toolchain al
target, igual que GCC:

```python
clang = ("clang",)
if toolchain_prefix and host_or_target is target:
    clang = tuple("%sclang" % p for p in toolchain_prefix) + clang
```

Esto evita la forma incorrecta: compilar accidentalmente con GCC nativo.

### 4.2 C++ y Rust

4. En `config/make-system-wrappers.py`, hacer que el wrapper generado para
`math.h`, justo después de `#include_next <math.h>`, incluya:

```c
#ifdef isfinite
# undef isfinite
#endif
#ifdef isnan
# undef isnan
#endif
#ifdef isinf
# undef isinf
#endif
#ifdef isnormal
# undef isnormal
#endif
```

Musl define esas macros C99 y el preprocesador rompe `std::isfinite`, dando
`expected unqualified-id` en `mozilla/FloatingPoint.h`. Quitar las macros no
quita las funciones `std::` de C++.

5. En el `Cargo.toml` raíz cambiar en **ambos** perfiles `dev` y `release`:

```diff
-panic = "abort"
+panic = "unwind"
```

La stdlib Rust para este target fue compilada con `unwind`; mezclarla con
`abort` provoca `crate core requires panic strategy 'unwind'`.

6. En `js/src/vm/JSONPrinter.h` y `.cpp`, extender la guarda de la sobrecarga
`size_t`:

```diff
-#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__)
+#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__) || defined(__EMSCRIPTEN__)
```

En wasm32, `size_t` y `uint32_t` miden 32 bits pero son tipos distintos;
sin la sobrecarga, `property(..., offset)` es ambigua.

7. En `js/src/threading/posix/PosixThread.cpp`, añadir antes de las ramas
de plataformas de `pthread_setname_np`:

```cpp
#ifdef __EMSCRIPTEN__
  rv = 0;
#elif defined(__DragonFly__) || defined(__FreeBSD__) || defined(__OpenBSD__)
  pthread_setname_np(pthread_self(), name);
```

Sin este no-op, la rama por defecto asume Linux y el link falla por
`undefined symbol: pthread_setname_np`.

### 4.3 Desactivar pthreads de verdad (fundamental)

La alternativa incorrecta es dejar que configure detecte `pthread.h` porque
está presente, o intentar arreglarlo sólo con `-s USE_PTHREADS=1`. En el
spike, el Rust archive no se construyó con las features atomics/bulk-memory
necesarias y, sin `USE_PTHREADS`, TLS es un stub. El síntoma es
`JS_NewContext()` devolviendo `NULL` con cualquier heap.

8. En `build/moz.configure/libraries.configure`:

```python
@depends(target)
def target_is_emscripten(target):
    return target.kernel == "Emscripten"
```

Excluir ese target de las detecciones de `pthread_create` y `pthread.h`; por
ejemplo:

```diff
-when=target_is_posix | target_is_wasi
+when=(target_is_posix | target_is_wasi) & ~target_is_emscripten
```

9. En `js/src/moz.build` y `mozglue/misc/moz.build`, añadir `"Emscripten"`
a las listas de `OS_ARCH` que seleccionan los backends `threading/noop`,
`Mutex_noop.cpp` y `ConditionVariable_noop.cpp`, en vez de los POSIX.

10. En `mozglue/misc/MutexPlatformData_noop.h`:

```diff
-#if !defined(__wasi__)
-#error This code is for WASI only.
+#if !defined(__wasi__) && !defined(__EMSCRIPTEN__)
+#error This code is for WASI and Emscripten only.
```

11. En `js/src/vm/Runtime.cpp`, incluir `__EMSCRIPTEN__` en la condición
que deja `gCanUseExtraThreads` deshabilitado, igual que WASI. No permitir
que GC o compilación off-thread intenten crear helper threads.

12. En `js/src/util/NativeStack.cpp`, tanto en includes como en
`GetNativeStackBaseImpl()`, extender la ruta WASI:

```diff
-#elif defined(__wasi__)
+#elif defined(__wasi__) || defined(__EMSCRIPTEN__)
```

Usa `__builtin_frame_address(0)` en vez de `pthread_getattr_np`, que es stub
y termina en `MOZ_CRASH("pthread_attr_getstack failed")`.

13. En los tres puntos de `js/src/gc/Memory.cpp` (`MapInternal`,
`UnmapInternal`, `MapAlignedPages`) extender la condición `__wasi__` a
`__EMSCRIPTEN__`. Esto selecciona `posix_memalign`/`free` en lugar de
`mmap(MAP_PRIVATE|MAP_ANON)`/`munmap`. El `mmap` single-threaded no garantiza
la alineación que exige el GC y aborta durante `Nursery::init()`.

14. En `memory/mozalloc/mozalloc_abort.cpp`, impedir que el wrapper de
`abort()` se aplique a Emscripten y, en `mozalloc_abort()`, terminar con
`emscripten_force_exit(1)` bajo `__EMSCRIPTEN__` en vez de
`MOZ_CRASH_UNSAFE(msg)`. De otro modo `abort → mozalloc_abort → crash → abort`
entra en un bucle que agota el stack y oculta el error original.

## 5. Compilar

Desde la raíz fuente, con los wrappers visibles:

```sh
MOZCONFIG=mozconfig.wasm \
CC=wasm32-unknown-emscripten-clang \
CXX=wasm32-unknown-emscripten-clang++ \
HOST_CC=gcc HOST_CXX=g++ \
PATH="/ruta/a/wasm-tools:/ruta/al/emsdk/upstream/bin:$PATH" \
./mach build
```

`HOST_CC` y `HOST_CXX` son críticos: `mach` también construye herramientas
ejecutables en la máquina local. Si heredan `emcc`, falla con
`unsupported target: x86_64-linux-gnu`. El segundo directorio del `PATH`
aporta `llvm-objdump`; sin él configure falla.

Los artefactos principales son `build-wasm/js/src/build/libjs_static.a` y
`build-wasm/wasm32-unknown-emscripten/release/libjsrust.a`.

## 6. Construir un archive enlazable

Enlazar sólo las dos bibliotecas es incorrecto: quedan objetos de `mfbt`,
`mozglue` y `memory` sueltos. Combinar todo, excluyendo los objetos host:

```sh
mkdir -p link && cd link
rm -f sm_full.a *.o
emar x ../build-wasm/js/src/build/libjs_static.a
emar x ../build-wasm/wasm32-unknown-emscripten/release/libjsrust.a
find ../build-wasm -name '*.o' ! -name 'host_*' -exec cp {} . \;
emar crs sm_full.a *.o
rm -f *.o
```

Borrar `sm_full.a` antes de `emar crs` es esencial: ar no elimina miembros
viejos y un arreglo puede parecer ineficaz porque se enlazan objetos stale.
El filtro `host_*` evita `archive member ... is neither Wasm object nor LLVM
bitcode` por herramientas x86_64 usadas durante el build.

## 7. Prueba de vida y enlace

Crear un stub opcional para suprimir la syscall no implementada `madvise`:

```c
#include <sys/mman.h>
int madvise(void* a, size_t n, int advice) {
  (void)a; (void)n; (void)advice; return 0;
}
```

Compilarlo con `emcc -c stubs.c -o stubs.o`. El ejecutable de prueba debe
ejercitar en este orden `JS_Init`, `JS_NewContext`, configuración GC,
`JS::InitSelfHostedCode`, global/realm y `JS::Evaluate("40 + 2")`:

```cpp
#include "js/Initialization.h"
#include "jsapi.h"
#include "js/CompilationAndEvaluation.h"
#include "js/Conversions.h"
#include "js/SourceText.h"
#include "js/RealmOptions.h"
#include "js/GlobalObject.h"
#include "js/GCAPI.h"
#include <cstdio>
#include <cstring>

static const JSClass global_class = {
  "global", JSCLASS_GLOBAL_FLAGS, &JS::DefaultGlobalClassOps
};

int main() {
  if (!JS_Init()) return 1;
  JSContext* cx = JS_NewContext(2 * 1024 * 1024);
  if (!cx) cx = JS_NewContext(1024 * 1024);
  if (!cx) cx = JS_NewContext(512 * 1024);
  if (!cx) { std::puts("JS_NewContext failed"); return 1; }

  JS_SetGCParameter(cx, JSGC_INCREMENTAL_GC_ENABLED, false);
  JS_SetGCParameter(cx, JSGC_COMPACTING_ENABLED, false);
  if (!JS::InitSelfHostedCode(cx)) { JS_DestroyContext(cx); return 1; }

  JS::RealmCreationOptions creation;
  creation.setNewCompartmentAndZone();
  JS::RealmOptions options(creation, JS::RealmBehaviors{});
  JS::RootedObject global(cx, JS_NewGlobalObject(
      cx, &global_class, nullptr,
      JS::OnNewGlobalHookOption::FireOnNewGlobalHook, options));
  if (!global) { JS_DestroyContext(cx); return 1; }

  {
    JSAutoRealm realm(cx, global);
    if (!JS::InitRealmStandardClasses(cx)) { JS_DestroyContext(cx); return 1; }
    const char* code = "40 + 2";
    JS::SourceText<mozilla::Utf8Unit> source;
    if (!source.init(cx, code, std::strlen(code), JS::SourceOwnership::Borrowed)) {
      JS_DestroyContext(cx); return 1;
    }
    JS::RootedValue value(cx);
    if (!JS::Evaluate(cx, JS::CompileOptions(cx), source, &value)) {
      JS_DestroyContext(cx); return 1;
    }
    int32_t answer;
    if (!JS::ToInt32(cx, value, &answer)) { JS_DestroyContext(cx); return 1; }
    std::printf("Result: %s = %d\\n", code, answer);
  }
  JS_DestroyContext(cx);
  JS_ShutDown();
  std::puts("SUCCESS: SpiderMonkey WASM is alive!");
}
```

Enlazar así (ajustar paths):

```sh
emcc -O2 -I build-wasm/dist/include \
  -s WASM=1 -s STACK_SIZE=8388608 -s INITIAL_MEMORY=64MB \
  -s ALLOW_MEMORY_GROWTH=1 -s NO_EXIT_RUNTIME=0 -s NO_FILESYSTEM=1 \
  -o test_sm.js test_sm.cpp stubs.o link/sm_full.a
node test_sm.js
```

`STACK_SIZE=8MB` no es opcional para la prueba: el default de 64 KB no
alcanza la cadena `JS_NewContext → GCRuntime → Nursery → self-hosted code`.
La salida final esperada contiene `Result: 40 + 2 = 42` y
`SUCCESS: SpiderMonkey WASM is alive!`.

## Diagnóstico rápido

| Síntoma | Corrección |
|---|---|
| `Unknown OS` | Parches de detección OS/CPU y enums (4.1). |
| GCC elegido en vez de emcc | Parchar `toolchain.configure` y usar wrappers. |
| `unsupported target x86_64` | Fijar `HOST_CC=gcc HOST_CXX=g++`. |
| Falta `llvm-objdump` | Añadir `emsdk/upstream/bin` al `PATH`. |
| Falta `zlib.h` | `embuilder build zlib`. |
| `FloatingPoint.h` / `unqualified-id` | Undefinir macros de `math.h`. |
| `panic strategy unwind` | Rust `panic = "unwind"` en ambos perfiles. |
| `JSONPrinter property is ambiguous` | Habilitar sobrecarga `size_t` para Emscripten. |
| `pthread_setname_np` indefinido | Stub no-op específico. |
| `JS_NewContext() == NULL` | Excluir pthreads y usar backends noop; no activar pthreads a medias. |
| `pthread_attr_getstack failed` | Ruta `NativeStack` de WASI/Emscripten. |
| Abort del GC | Ruta `posix_memalign` en `Memory.cpp`. |
| Loop `Redirecting call to abort()` | `emscripten_force_exit` en mozalloc. |
| Símbolos indefinidos al link | Reconstruir `sm_full.a` con todos los objetos. |
| Cambio no se refleja | Borrar archive antes de recrearlo. |
| Stack overflow al iniciar | `-s STACK_SIZE=8388608`. |

## Límites conocidos

No se validaron JIT, threads reales, `Intl`, shell, múltiples realms
concurrentes ni carga de producción. Para threads reales habría que usar
`-s USE_PTHREADS=1`, servir COOP/COEP para `SharedArrayBuffer`, compilar Rust
con atomics/bulk-memory y revisar/revertir la estrategia noop: no es una
extensión menor de este build single-threaded.
