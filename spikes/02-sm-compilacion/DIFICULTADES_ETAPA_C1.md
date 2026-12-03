# DIFICULTADES_ETAPA_C.md — Problemas al cross-compilar SpiderMonkey 128 a WASM

**Fecha:** 2026-06-19

Cada dificultad está documentada con el síntoma, la causa raíz y la solución aplicada (o el estado si quedó pendiente).

---

## 1. MozJS 128 no reconoce `wasm32-unknown-emscripten`

**Síntoma:** Al pasar `--target=wasm32-unknown-emscripten`, el configure de Mozilla aborta con `ValueError: Unknown OS: wasm32-unknown-emscripten`.

**Causa:** `build/moz.configure/init.configure` solo reconoce el CPU `wasm32` cuando el flag `allow_wasi` está activo (línea 606). El OS `emscripten` no existe en la lista de kernels reconocidos (solo `Linux`, `Darwin`, `WINNT`, `WASI`, etc.).

**Solución:** Parchear `init.configure` para aceptar OS `emscripten` y CPU `wasm32` sin exigir `allow_wasi`. Parchear `constants.py` para registrar `Emscripten` en los enums `OS` y `Kernel`.

**Archivos:** `build/moz.configure/init.configure`, `python/mozbuild/mozbuild/configure/constants.py`

---

## 2. El build system no encuentra el compilador Emscripten

**Síntoma:** `checking for the target C compiler... /usr/bin/gcc` — usa el GCC del sistema en vez de `emcc`.

**Causa:** `toolchain.configure` busca compiladores por nombre triple-prefijado (ej. `wasm32-unknown-emscripten-gcc`) o genérico (`gcc`, `clang`). Para kernels que no son `WINNT`, `Darwin` ni `WASI`, busca tanto `gcc` como `clang`, y encuentra `gcc` del sistema primero. Además, el prefijo de toolchain solo se aplicaba a `gcc`, no a `clang`.

**Solución:**
- Añadir `kernel == "Emscripten"` como caso especial que solo busca `clang`.
- Extender el prefijo de toolchain también a `clang`.
- Crear wrappers en `spike-etapa-c/wasm-tools/` con los nombres esperados (`wasm32-unknown-emscripten-clang`, `wasm32-emscripten-clang`, etc.) que redirigen a `emcc`/`em++`.

**Archivos:** `build/moz.configure/toolchain.configure`, `wasm-tools/*`

---

## 3. El compilador host intenta usar emcc también

**Síntoma:** `emcc: error: unsupported target: x86_64-linux-gnu (emcc only supports wasm32...)`

**Causa:** Tras encontrar `wasm32-unknown-emscripten-clang` como compilador target, el build system lo reutiliza como compilador host (para compilar herramientas nativas). Pero `emcc` solo compila a WASM, no a x86_64.

**Solución:** Configurar explícitamente `HOST_CC=gcc` y `HOST_CXX=g++` en el entorno al invocar `mach`.

**Archivos:** Ninguno (flags de entorno).

---

## 4. El configure no encuentra `llvm-objdump`

**Síntoma:** `ERROR: Cannot find llvm-objdump`

**Causa:** SpiderMonkey requiere `llvm-objdump` para el build. Emscripten SDK lo incluye en `upstream/bin/`, pero no está en el PATH por defecto.

**Solución:** Añadir `~/emsdk/upstream/bin` al PATH.

**Archivos:** Ninguno (flags de entorno).

---

## 5. Error `zlib.h` no encontrado

**Síntoma:** `fatal error: 'zlib.h' file not found` en `build-wasm/dist/system_wrappers/zlib.h`.

**Causa:** El build de Mozilla crea un `system_wrappers/zlib.h` que hace `#include_next <zlib.h>`. Emscripten incluye `zlib.h` en su sysroot (`sysroot/include/zlib.h`), pero esa ruta no estaba siendo alcanzada por `#include_next` en las primeras configuraciones. Además, el port zlib de Emscripten no estaba compilado.

**Solución:** 
- `embuilder build zlib` para compilar el port.
- Añadir `-isystem $EMSCRIPTEN_SYSROOT/include` a CFLAGS/CXXFLAGS (luego se retiró porque causaba el problema #6).

**Archivos:** Ninguno (flags de entorno + `embuilder`).

---

## 6. Macros C99 de `math.h` rompen `std::isfinite()` en C++

**Síntoma:** `error: expected unqualified-id` en `mozilla/FloatingPoint.h:331` (`std::isfinite`, `std::isnan`).

**Causa:** El `math.h` de Emscripten (basado en musl) define `isfinite(x)`, `isnan(x)`, `isinf(x)`, `isnormal(x)` como macros del preprocesador (C99). El código Mozilla usa las versiones C++ con namespace (`std::isfinite`). Cuando el preprocesador expande `isnan` como macro, `std::isnan` se convierte en `std.(__builtin_isnan(x))` que es sintaxis inválida.

El `system_wrappers/math.h` de Mozilla solo hace `#include_next <math.h>` sin undefinir las macros.

**Solución:** Modificar `config/make-system-wrappers.py` para que el wrapper de `math.h` incluya undefines de las macros C99 después del `#include_next`:
```c
#ifdef isfinite
#undef isfinite
#endif
// ... isnan, isinf, isnormal
```

**Archivo:** `config/make-system-wrappers.py`

---

## 7. Rust: `panic = "abort"` incompatible con `wasm32-unknown-emscripten`

**Síntoma:**
```
error: the crate `core` requires panic strategy `unwind` which is incompatible
with this crate's strategy of `abort`
```

**Causa:** El `Cargo.toml` raíz de Mozilla fuerza `panic = "abort"` en los perfiles `dev` y `release`. Pero la stdlib de Rust para `wasm32-unknown-emscripten` está compilada con `panic = "unwind"`. Cargo exige que todos los crates en un binario compartan la misma estrategia de panic.

**Solución:** Cambiar `panic = "abort"` a `panic = "unwind"` en ambos perfiles del `Cargo.toml` raíz.

**Archivo:** `Cargo.toml`

---

## 8. `size_t` causa ambigüedad de sobrecarga en `JSONPrinter`

**Síntoma:**
```
error: call to member function 'property' is ambiguous
candidate: void property(const char*, int32_t)
candidate: void property(const char*, uint32_t)
candidate: void property(const char*, int64_t)
candidate: void property(const char*, uint64_t)
```

**Causa:** En wasm32, `size_t` es `unsigned long` (32 bits). `uint32_t` es `unsigned int`. Aunque ambos son 32 bits, son **tipos distintos** para el compilador. El código llama `json.property("id", offset)` donde `offset` es `size_t`, pero las sobrecargas existentes no incluyen `size_t` en Emscripten.

La sobrecarga `property(const char*, size_t)` YA EXISTÍA en el código, pero estaba condicionada a `#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__)`. En macOS, OpenBSD y WASI, `size_t` también es un tipo distinto de `uint32_t`. Faltaba `__EMSCRIPTEN__`.

**Solución:** Añadir `|| defined(__EMSCRIPTEN__)` a la guarda en `JSONPrinter.h:56` y `JSONPrinter.cpp:203`.

**Archivos:** `js/src/vm/JSONPrinter.h`, `js/src/vm/JSONPrinter.cpp`

---

## 9. `pthread_setname_np` no existe en Emscripten

**Síntoma:** `wasm-ld: error: undefined symbol: pthread_setname_np`

**Causa:** `PosixThread.cpp` tiene una cadena de `#ifdef`s para llamar a `pthread_setname_np` con distintas firmas según la plataforma. El último `#else` asume Linux (`pthread_setname_np(pthread_self(), name)`). Emscripten no define `__linux__`, pero tampoco define `__DragonFly__`, `__FreeBSD__`, `__OpenBSD__`, `__NetBSD__`, ni `XP_DARWIN`, así que cae en el `#else` que llama una función inexistente.

**Solución:** Añadir `#ifdef __EMSCRIPTEN__` al principio de la cadena con `rv = 0` (no-op). También se creó un stub en `stubs.c` como alternativa.

**Archivos:** `js/src/threading/posix/PosixThread.cpp`, `stubs.c`

---

## 10. `JS_NewContext()` falla en runtime (PENDIENTE)

**Síntoma:** El módulo WASM carga y `JS_Init()` funciona, pero `JS_NewContext()` retorna `NULL` para cualquier tamaño de heap (512KB, 1MB, 2MB, 32MB).

**Causa probable:** El configure de Mozilla detectó `pthread.h` en el sysroot de Emscripten y habilitó `MOZ_USE_PTHREADS=1`. Pero:
- El código se compiló sin `-s USE_PTHREADS=1` (modo single-threaded de Emscripten).
- Las funciones pthread en modo single-threaded son stubs que no inicializan correctamente thread-local storage (TLS).
- SpiderMonkey depende de TLS para `TlsContext.get()` y la inicialización de `JSRuntime`.
- Al intentar linkear con `-s USE_PTHREADS=1`, falla porque `libjsrust.a` se compiló sin atomics/bulk-memory features.

**Advertencia relacionada:** `warning: unsupported syscall: __syscall_madvise` — el GC usa `madvise()` que Emscripten no implementa. No es fatal (retorna `-ENOSYS`), pero contribuye a un entorno degradado.

**Estado:** PENDIENTE. Fix planeado: falsificar detección de `pthread.h` en el configure (ej. renombrando `pthread.h` en el sysroot durante el configure) para compilar SpiderMonkey sin pthreads.

---

## 11. `libjs_static.a` no incluye objetos de `mfbt/` ni `mozglue/`

**Síntoma:** Al linkear solo `libjs_static.a`, el linker reporta cientos de símbolos indefinidos (`gMozCrashReason`, `moz_arena_malloc`, `mozilla::SIMD::memchr64`, etc.).

**Causa:** El build de Mozilla separa los objetos en directorios (`js/src/build/`, `mfbt/`, `mozglue/`). `libjs_static.a` solo contiene los objetos de `js/src/build/`. Los objetos de `mfbt/` y `mozglue/` se compilan pero no se archivean porque el build espera linkearlos directamente en el binario final.

**Solución:** Crear un archive combinado `sm_full.a` con `emar rcs` a partir de todos los `.o` del árbol de build (162 objetos en total), excluyendo herramientas host.

**Archivos:** `sm_full.a` (generado)

---

## 12. Objetos host contaminan el archive combinado

**Síntoma:** `wasm-ld: warning: archive member 'host_pathsub.o' is neither Wasm object file nor LLVM bitcode`

**Causa:** El build de Mozilla compila algunas herramientas nativas para el host (ej. `host_pathsub`, `host_nsinstall`) que quedan como `.o` en el árbol. Al combinarlos en `sm_full.a`, el linker de WASM los rechaza.

**Solución:** Inofensivo — `wasm-ld` ignora estos miembros con un warning. No afecta el binario final.

---

## Resumen de severidad

| # | Dificultad | Severidad | Estado |
|---|---|---|---|
| 1 | OS `emscripten` no reconocido | Crítica | Resuelta |
| 2 | Compilador emcc no encontrado | Crítica | Resuelta |
| 3 | Host compiler usa emcc | Crítica | Resuelta |
| 4 | `llvm-objdump` no encontrado | Media | Resuelta |
| 5 | `zlib.h` no encontrado | Media | Resuelta |
| 6 | Macros C99 vs `std::isfinite` | Alta | Resuelta |
| 7 | Rust `panic = "abort"` | Crítica | Resuelta |
| 8 | Ambigüedad `size_t` en JSONPrinter | Alta | Resuelta |
| 9 | `pthread_setname_np` indefinido | Alta | Resuelta |
| 10 | `JS_NewContext()` falla en runtime | Crítica | **Pendiente** |
| 11 | `libjs_static.a` incompleto | Alta | Resuelta |
| 12 | Objetos host en archive | Baja | Resuelta |

**Total:** 12 dificultades encontradas, 11 resueltas, 1 pendiente.
