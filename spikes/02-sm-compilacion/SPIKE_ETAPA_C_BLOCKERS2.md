# SPIKE_ETAPA_C_BLOCKERS.md — Bloqueos encontrados y su resolución

**Fecha:** 2026-06-20
**Contexto:** Cierre de la prueba de vida de SpiderMonkey 128.13.0 ESR en WASM vía Emscripten, single-threaded.

---

## Bloqueo 1: `JS_NewContext()` retorna NULL — TLS/pthreads

**Síntoma:** `JS_Init()` funciona, pero `JS_NewContext()` devuelve NULL sistemáticamente, incluso con heaps grandes (512KB–32MB).

**Causa raíz:** El configure de Mozilla detectaba `pthread.h` en el sysroot de Emscripten (vía `check_symbol_in_libs("pthread_create")`) y seteaba `MOZ_USE_PTHREADS=1` + `HAVE_PTHREAD_H=1`. Pero el binario se compilaba sin `-s USE_PTHREADS=1`, así que las funciones pthread eran stubs que no inicializaban TLS ni creaban threads reales. SpiderMonkey necesita TLS funcional para `TlsContext` y `TlsGCContext`.

**Fix:** 4 cambios coordinados:
1. `build/moz.configure/libraries.configure` — Añadir `target_is_emscripten` y usarlo en `when=... & ~target_is_emscripten` para saltar la detección de `pthread_create`.
2. `js/src/vm/Runtime.cpp` — `#if !defined(__wasi__) && !defined(__EMSCRIPTEN__)` para que `gCanUseExtraThreads = false` (evita intentar crear helper threads).
3. `js/src/moz.build` — Añadir `"Emscripten"` al branch `OS_ARCH in ("WASI", ...)` que selecciona `threading/noop/` en vez de `threading/posix/`.
4. `mozglue/misc/moz.build` — Ídem para `Mutex_noop.cpp` + `ConditionVariable_noop.cpp`.

---

## Bloqueo 2: `MutexPlatformData_noop.h` — `#error` "WASI only"

**Síntoma:** Error de compilación:
```
MutexPlatformData_noop.h:11:4: error: This code is for WASI only.
```

**Causa raíz:** El archivo `MutexPlatformData_noop.h` tiene un guard `#if !defined(__wasi__) #error This code is for WASI only.` que impedía usarlo con Emscripten, incluso después de que el moz.build lo seleccionara.

**Fix:** Cambiar el guard a `#if !defined(__wasi__) && !defined(__EMSCRIPTEN__)`.

---

## Bloqueo 3: `GetNativeStackBaseImpl()` → `MOZ_CRASH` (pthread_getattr_np)

**Síntoma:** `JS_NewContext()` llamaba a `abort()` durante `JSContext::init()`.

**Causa raíz:** `js/src/util/NativeStack.cpp` tiene tres implementaciones de `GetNativeStackBaseImpl()`:
- Windows (`XP_WIN`)
- WASI (`__wasi__`) — usa `__builtin_frame_address(0)`
- ELSE — usa `pthread_getattr_np()` + `pthread_attr_getstack()`

Emscripten caía en el ELSE. En modo single-threaded, `pthread_getattr_np` es un stub que falla, y el código llama `MOZ_CRASH("call to pthread_attr_getstack failed...")`.

**Fix:** Añadir `|| defined(__EMSCRIPTEN__)` al guard de WASI en los `#include` y en la implementación, para que use `__builtin_frame_address(0)`.

---

## Bloqueo 4: `MapAlignedPages()` → `abort()` (mmap MAP_ANON)

**Síntoma:** `JS_NewContext()` llamaba a `abort()` durante `GCRuntime::init()` → `Nursery::init()` → `allocateNextChunk()` → `MapAlignedPages()`.

**Causa raíz:** `js/src/gc/Memory.cpp` tiene tres backends de memoria:
- Windows (`XP_WIN`) — `VirtualAlloc`
- WASI (`__wasi__`) — `posix_memalign`
- ELSE — `mmap(MAP_PRIVATE | MAP_ANON)`

Emscripten caía en el ELSE. En modo single-threaded, `mmap(MAP_ANON)` de Emscripten no asigna correctamente memoria alineada para chunks del GC, causando un `MOZ_RELEASE_ASSERT` o fallo de puntero.

**Fix:** Añadir `|| defined(__EMSCRIPTEN__)` en 3 sitios de `Memory.cpp`:
- `MapInternal()` — usar `posix_memalign` en vez de `MozTaggedAnonymousMmap`
- `UnmapInternal()` — usar `free()` en vez de `munmap()`
- `MapAlignedPages()` — usar `posix_memalign` en vez de `MapMemory()`/`MapAlignedPagesRandom()`

---

## Bloqueo 5: Recursión infinita en el handler de `abort()`

**Síntoma:** Al encontrar cualquier `MOZ_CRASH`/`MOZ_RELEASE_ASSERT`, el programa imprimía "Redirecting call to abort() to mozalloc_abort" en bucle infinito hasta stack overflow.

**Causa raíz:** `memory/mozalloc/mozalloc_abort.cpp` redefine `abort()` para llamar a `mozalloc_abort()`, que imprime el mensaje y llama a `MOZ_CRASH_UNSAFE()`, que llama a `abort()` otra vez → bucle infinito.

**Fix:**
1. `mozalloc_abort.cpp` — Añadir `&& !defined(__EMSCRIPTEN__)` al guard de la redefinición de `abort()`, para que Emscripten use el `abort()` del sistema.
2. `mozalloc_abort.cpp` — En `mozalloc_abort()`, usar `emscripten_force_exit(1)` en vez de `MOZ_CRASH_UNSAFE(msg)` para Emscripten, rompiendo la recursión si se llama directamente.

---

## Bloqueo 6: Archivo `sm_full.a` contaminado con objetos stale

**Síntoma:** Después de recompilar con los fixes, el binario seguía teniendo el `abort()` redefinido y otros símbolos viejos.

**Causa raíz:** `llvm-ar crs sm_full.a` no elimina objetos existentes en el archive si no se borra primero. Los objetos de builds anteriores se acumulaban.

**Fix:** Borrar `sm_full.a` antes de cada reconstrucción, y asegurarse de extraer de los archives correctos (`libjs_static.a` + `libjsrust.a` + objetos sueltos de `build-wasm/`).

---

## Bloqueo 7: Stack size insuficiente

**Síntoma:** Stack overflow durante la inicialización de SpiderMonkey (el default de Emscripten es 64KB).

**Causa raíz:** La inicialización de SpiderMonkey (JS_Init → NewContext → GCRuntime::init → Nursery::init → InitSelfHostedCode → InitRealmStandardClasses) tiene call stacks profundos que no caben en 64KB.

**Fix:** `-s STACK_SIZE=8388608` (8MB) en el link final.

---

## Resumen de archivos modificados

| # | Archivo | Tipo de fix |
|---|---------|------------|
| 1 | `build/moz.configure/libraries.configure` | Saltar detección pthread |
| 2 | `js/src/vm/Runtime.cpp` | `gCanUseExtraThreads = false` |
| 3 | `js/src/moz.build` | Threading noop |
| 4 | `mozglue/misc/moz.build` | Mutex/CV noop |
| 5 | `mozglue/misc/MutexPlatformData_noop.h` | Permitir Emscripten |
| 6 | `js/src/util/NativeStack.cpp` | `__builtin_frame_address` |
| 7 | `js/src/gc/Memory.cpp` | `posix_memalign` (3 sitios) |
| 8 | `memory/mozalloc/mozalloc_abort.cpp` | `emscripten_force_exit` |
| 9 | `spike-etapa-c/test_sm.cpp` | Custom abort + 40+2 |
| 10 | `spike-etapa-c/stubs.c` | Stub `madvise` |

## Lecciones

1. **Emscripten ≠ WASI.** Aunque ambos son wasm32, Emscripten tiene `pthread.h`, `mmap`, `munmap`, etc. como stubs que compilan pero no funcionan correctamente en single-threaded. La ruta WASI (`posix_memalign`, `__builtin_frame_address`, noop threads) es más adecuada para single-threaded.

2. **El patrón de guards `__wasi__` es la guía.** Donde WASI tiene un camino alternativo, Emscripten single-threaded casi siempre debe seguirlo. Buscar `__wasi__` en el código y añadir `|| defined(__EMSCRIPTEN__)` cubre la mayoría de los casos.

3. **No usar `mmap` en Emscripten single-threaded.** Aunque el símbolo existe, `mmap(MAP_ANON)` no asigna correctamente. Usar `posix_memalign`/`malloc`/`free`.

4. **Limpiar artifacts entre builds.** Los archives `.a` acumulan objetos si no se borran antes de `llvm-ar crs`.

5. **Stack size grande.** SpiderMonkey necesita al menos 8MB de stack en WASM.
