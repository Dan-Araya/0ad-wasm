# Bitácora de problemas — SpiderMonkey 128 → WASM

Este documento recoge los problemas reales que aparecieron al hacer este
build por primera vez (documentados en el spike original), en el orden en
que fueron apareciendo. Cada uno enlaza al paso exacto de
`GUIA_SPIDERMONKEY_WASM.md` donde ya está resuelto de antemano — si sigues
la guía en orden, no deberías encontrarte con ninguno de estos; esto es
más bien el "por qué la guía tiene esa forma" y una referencia para cuando
algo se desvíe de lo esperado.

---

## Oleada 1 — El build system ni siquiera reconoce el target

### 1. `ValueError: Unknown OS: wasm32-unknown-emscripten`

**Cuándo aparece:** al invocar `mach build` con
`--target=wasm32-unknown-emscripten` por primera vez, antes de compilar
una sola línea de C++.

**Causa raíz:** Mozilla soporta `wasm32-wasi` de forma nativa, pero nunca
le enseñaron a su lógica de detección de plataforma que "Emscripten" es un
sistema operativo válido. El `init.configure` aborta apenas intenta
interpretar el triple del target.

**Resuelto en la guía:** Sección 5.1 (`build/moz.configure/init.configure`)
+ Sección 5.2 (`python/mozbuild/mozbuild/configure/constants.py`). El
primero enseña a reconocer el string `emscripten` como OS; el segundo lo
registra en los enums internos que el resto del sistema usa para validar
comparaciones — sin el segundo, el primero no es suficiente, porque
cualquier `when=target_is_algo` posterior seguiría rechazando el valor.

---

### 2. El configure usa el `gcc` del sistema en vez de `emcc`

**Cuándo aparece:** después de resolver el problema 1, en el paso donde
`mach` busca qué compilador usar. El log muestra
`checking for the target C compiler... /usr/bin/gcc`.

**Causa raíz:** para plataformas que no son un caso especial reconocido
(Windows, macOS, WASI), la búsqueda de compilador prueba tanto `gcc` como
`clang`, y en un Linux normal encuentra el `gcc` nativo del sistema
primero — que evidentemente no genera WASM.

**Resuelto en la guía:** Sección 5.3 (`build/moz.configure/toolchain.configure`),
que fuerza que para el kernel "Emscripten" solo se busque `clang`, combinada
con la Sección 3 (los wrappers), que hacen que ese `clang` buscado en
realidad sea `emcc`/`em++` bajo el nombre triple-prefijado que `mach`
espera encontrar.

---

### 3. El compilador *host* intenta usar `emcc` también

**Cuándo aparece:** justo después de resolver el problema 2 — el build
avanza un poco más y luego falla con
`emcc: error: unsupported target: x86_64-linux-gnu`.

**Causa raíz:** parte del proceso de `mach build` compila pequeñas
herramientas auxiliares que corren en tu propia máquina (el "host"), no en
WASM — pero por defecto reutiliza el mismo compilador que configuraste
para el target. `emcc` solo sabe generar WASM y rechaza cualquier target
nativo.

**Resuelto en la guía:** Sección 8, en las variables de entorno del
comando `mach build`: `HOST_CC=gcc HOST_CXX=g++` fuerza explícitamente que
las herramientas host se compilen con el compilador nativo del sistema.

---

## Oleada 2 — Compila parcialmente, pero con fricciones de C/C++ y Rust

### 4. `Cannot find llvm-objdump`

**Causa raíz:** SpiderMonkey usa `llvm-objdump` como parte de su proceso
de build/verificación. Existe dentro de la instalación de emsdk
(`emsdk/upstream/bin/`), pero no está en el `PATH` por defecto.

**Resuelto en la guía:** Sección 8, en la construcción del `PATH` pasado a
`mach build` (`PATH="...:$HOME/emsdk/upstream/bin:$PATH"`).

---

### 5. `fatal error: 'zlib.h' file not found`

**Causa raíz:** el *header* `zlib.h` sí está en el sysroot de Emscripten,
pero la *librería compilada* del puerto zlib no se construye
automáticamente la primera vez que se necesita.

**Resuelto en la guía:** Sección 7 (`embuilder build zlib`), un paso
independiente antes de invocar `mach build`.

---

### 6. `error: expected unqualified-id` en `mozilla/FloatingPoint.h` (sobre `std::isfinite`)

**Causa raíz:** el `math.h` de Emscripten (musl libc) define `isfinite`,
`isnan`, `isinf`, `isnormal` como macros de preprocesador C99. El código de
Mozilla usa las versiones con namespace de C++ (`std::isfinite`). El
preprocesador expande la macro antes de que el compilador vea el
namespace, produciendo sintaxis inválida.

**Resuelto en la guía:** Sección 5.4
(`config/make-system-wrappers.py`), que añade `#undef` de esas cuatro
macros justo después de incluir `math.h`, sin afectar las funciones reales
de la librería estándar de C++.

---

### 7. Rust: `error: the crate 'core' requires panic strategy 'unwind'`

**Causa raíz:** el `Cargo.toml` raíz de Mozilla fuerza `panic = "abort"`
en los perfiles `dev`/`release` (comportamiento normal en Firefox nativo).
La stdlib de Rust precompilada para `wasm32-unknown-emscripten` se compiló
con `panic = "unwind"`. Cargo exige que todos los crates de un binario
compartan la misma estrategia.

**Resuelto en la guía:** Sección 5.5 — cambiar `panic = "abort"` a
`panic = "unwind"` en ambos perfiles del `Cargo.toml` raíz.

---

### 8. `error: call to member function 'property' is ambiguous` (`JSONPrinter`)

**Causa raíz:** en `wasm32`, `size_t` (`unsigned long`) y `uint32_t`
(`unsigned int`) son tipos distintos pese a medir lo mismo. La llamada
`json.property("id", offset)` con `offset` de tipo `size_t` no encajaba en
ninguna sobrecarga existente sin ambigüedad. La sobrecarga correcta ya
existía en el código, pero condicionada solo a `XP_DARWIN`, `__OpenBSD__`
y `__wasi__` — plataformas donde ya se había encontrado el mismo problema
antes.

**Resuelto en la guía:** Sección 6.8 (`js/src/vm/JSONPrinter.h` y `.cpp`)
— sumar `|| defined(__EMSCRIPTEN__)` a esa guarda ya existente.

---

### 9. `wasm-ld: error: undefined symbol: pthread_setname_np`

**Causa raíz:** `PosixThread.cpp` tiene una cadena de `#ifdef`s para
llamar a `pthread_setname_np` con la firma correcta según la plataforma.
Emscripten no define ninguna de las macros que esa cadena reconoce
(`__linux__`, `__DragonFly__`, etc.), así que cae en un `#else` que asume
Linux y referencia un símbolo inexistente en el link de Emscripten.

**Resuelto en la guía:** Sección 6.7 — un caso explícito `#ifdef
__EMSCRIPTEN__` con `rv = 0` (no-op), antepuesto a la cadena existente.

---

## Oleada 3 — El bloqueo grande: compila y linkea, pero `JS_NewContext()` devuelve `NULL`

Este fue el problema más largo de diagnosticar del spike completo (llegó a
quedar marcado como "pendiente" en una primera pasada de notas, resuelto
recién al día siguiente). No es un solo bug — es una cadena causal de
varios síntomas que solo tienen sentido juntos. Vale la pena leerla en
orden.

### Causa raíz común a todo lo que sigue

El configure de Mozilla detectó `pthread.h` en el sysroot de Emscripten
(existe de verdad, como parte de musl libc) y activó automáticamente
`MOZ_USE_PTHREADS=1`. Pero el binario se estaba enlazando **sin**
`-s USE_PTHREADS=1` de Emscripten — es decir, en modo single-threaded. En
ese modo, las funciones pthread de Emscripten son *stubs que compilan pero
no hacen nada funcional de verdad*: no hay thread-local storage real.
SpiderMonkey depende de TLS para `TlsContext`/`TlsGCContext`, así que todo
lo que sigue es esa dependencia rota manifestándose en distintos lugares.

**Resuelto en la guía, como prevención de raíz:** Sección 6.1
(`build/moz.configure/libraries.configure`) — saltar la detección de
`pthread_create`/`pthread.h` para el target Emscripten, de modo que
`MOZ_USE_PTHREADS=1` nunca se active en primer lugar y el resto del código
siga automáticamente las rutas "sin threads" que ya existían para WASI.

---

### 10. `JS_NewContext()` retorna `NULL` sistemáticamente

**Síntoma tal cual apareció:** probado con heaps de 512 KB, 1 MB, 2 MB y
32 MB — siempre `NULL`, sin distinción de tamaño. Esto fue lo que hizo
evidente que el problema no era de memoria disponible, sino de algo más
estructural en la inicialización.

**Resuelto en la guía:** Sección 6.1 a 6.6 en conjunto (no hay un solo
parche que lo arregle) — saltar detección de pthreads (6.1), seleccionar
los backends `threading/noop/` y `Mutex_noop`/`ConditionVariable_noop`
(6.2), habilitar esos backends también para Emscripten en
`MutexPlatformData_noop.h` (6.3), evitar que SpiderMonkey intente crear
helper threads (6.4), y las dos rutas de bajo nivel de los problemas 12 y
13 siguientes.

---

### 11. `#error This code is for WASI only.`

**Cuándo aparece:** al recompilar tras seleccionar el backend
`Mutex_noop` para Emscripten (problema 10) — el propio archivo
`MutexPlatformData_noop.h` tiene una guarda defensiva que rechaza
explícitamente cualquier plataforma que no sea WASI, incluso aunque el
`moz.build` ya lo esté seleccionando correctamente para Emscripten.

**Resuelto en la guía:** Sección 6.3 — ampliar esa guarda para permitir
también `__EMSCRIPTEN__`.

---

### 12. `MOZ_CRASH("pthread_attr_getstack failed")` durante `JSContext::init()`

**Causa raíz:** para detectar los límites del stack del thread actual (y
así poder prevenir overflow), la ruta por defecto de
`GetNativeStackBaseImpl()` usa `pthread_getattr_np()` +
`pthread_attr_getstack()` — funciones que en modo single-threaded de
Emscripten son stubs que fallan. Existía ya una ruta alternativa para WASI
que usa `__builtin_frame_address(0)`, un intrínseco del compilador que no
depende de pthreads en absoluto.

**Resuelto en la guía:** Sección 6.5 (`js/src/util/NativeStack.cpp`) —
extender la condición de la ruta WASI para que también cubra
`__EMSCRIPTEN__`.

---

### 13. `abort()` durante `GCRuntime::init()` → `Nursery::init()` → `MapAlignedPages()`

**Causa raíz:** el GC reserva chunks de memoria alineados usando
`mmap(MAP_PRIVATE | MAP_ANON)` por defecto. El `mmap` de Emscripten en modo
single-threaded existe como símbolo, pero no garantiza la alineación que
el GC necesita, disparando un `MOZ_RELEASE_ASSERT` o un puntero inválido.
Igual que en el problema anterior, ya existía una ruta alternativa para
WASI: `posix_memalign`/`free`, que sí funciona de forma predecible sobre
el heap normal de Emscripten.

**Resuelto en la guía:** Sección 6.6 (`js/src/gc/Memory.cpp`) — extender
esa ruta WASI a Emscripten en los tres sitios relevantes del archivo
(`MapInternal`, `UnmapInternal`, `MapAlignedPages`).

---

### 14. Loop infinito: "Redirecting call to abort() to mozalloc_abort"

**Cuándo aparece:** mientras diagnosticaban los problemas 12 y 13 — al
disparar cualquier `MOZ_CRASH`/`MOZ_RELEASE_ASSERT`, en vez de ver el
mensaje de error real, el programa entraba en un bucle hasta desbordar el
stack.

**Causa raíz:** Mozilla redefine `abort()` para que, antes de terminar,
imprima un diagnóstico vía `mozalloc_abort()` → que llama a
`MOZ_CRASH_UNSAFE()` → que internamente vuelve a llamar a `abort()`. En
plataformas nativas esto se corta porque `MOZ_CRASH_UNSAFE` dispara una
señal real del sistema operativo que termina el proceso antes de volver a
entrar en el ciclo. Emscripten no tiene ese mecanismo, así que el ciclo se
repite indefinidamente.

**Resuelto en la guía:** Sección 6.9 (`memory/mozalloc/mozalloc_abort.cpp`)
— dos cambios: la redefinición de `abort()` no se activa en Emscripten, y
dentro de `mozalloc_abort()` se usa `emscripten_force_exit()` en vez de
`MOZ_CRASH_UNSAFE()`, cortando la cadena de forma explícita.

---

### 15. Stack overflow durante la inicialización

**Causa raíz:** la cadena de llamadas de inicialización de SpiderMonkey
(`JS_NewContext` → `GCRuntime::init` → `Nursery::init` →
`InitSelfHostedCode` → `InitRealmStandardClasses`) tiene una profundidad de
stack que no cabe en el default de Emscripten (64 KB).

**Resuelto en la guía:** Sección 12, flag de link
`-s STACK_SIZE=8388608` (8 MB).

---

## Problemas de "higiene de build", no de código

Estos no requieren parchear nada — son errores de proceso que se repitieron
varias veces durante el spike hasta que se documentó la forma correcta de
evitarlos.

### 16. `sm_full.a` acumula símbolos viejos entre recompilaciones

**Síntoma:** después de aplicar un fix y recompilar, el binario final
seguía comportándose como si el fix no se hubiera aplicado (por ejemplo,
seguía teniendo el `abort()` recursivo del problema 14 pese a haberlo ya
corregido).

**Causa raíz:** `emar crs`/`llvm-ar crs` no elimina los objetos existentes
de un archive si no se borra primero — simplemente añade o reemplaza por
nombre, y los objetos de builds anteriores quedaban mezclados con los
nuevos.

**Resuelto en la guía:** Sección 9, primer comando del bloque
(`rm -f sm_full.a`) antes de reconstruir el archive desde cero en cada
ocasión.

---

### 17. Objetos "host" contaminando el archive combinado

**Síntoma:** warnings de `wasm-ld` del tipo
`archive member 'host_pathsub.o' is neither Wasm object file nor LLVM
bitcode`.

**Causa raíz:** al copiar indiscriminadamente todos los `.o` del árbol de
build para armar `sm_full.a`, se incluían también los objetos de las
herramientas auxiliares compiladas para el host (ver problema 3) — binarios
x86_64, no WASM.

**Resuelto en la guía:** Sección 9, el filtro `! -name 'host_*'` en el
`find` que copia los objetos sueltos. Nota: aunque no se filtraran, el
linker simplemente los descarta con un warning — no es un bloqueo real,
solo ruido evitable.

---

## Resumen visual: problema → sección de la guía

| # | Problema | Sección de `GUIA_SPIDERMONKEY_WASM.md` |
|---|---|---|
| 1 | OS "Emscripten" no reconocido | 5.1 + 5.2 |
| 2 | Configure encuentra `gcc` en vez de `emcc` | 5.3 + 3 |
| 3 | Compilador host usa `emcc` por error | 8 (`HOST_CC`/`HOST_CXX`) |
| 4 | `llvm-objdump` no encontrado | 8 (`PATH`) |
| 5 | `zlib.h` no encontrado (puerto no compilado) | 7 |
| 6 | Macros C99 rompen `std::isfinite` | 5.4 |
| 7 | Rust `panic="abort"` incompatible | 5.5 |
| 8 | Ambigüedad `size_t` en `JSONPrinter` | 6.8 |
| 9 | `pthread_setname_np` indefinido | 6.7 |
| 10 | `JS_NewContext()` retorna `NULL` | 6.1–6.6 (conjunto) |
| 11 | `#error This code is for WASI only` | 6.3 |
| 12 | Crash en `GetNativeStackBaseImpl` | 6.5 |
| 13 | Crash en `MapAlignedPages` (mmap) | 6.6 |
| 14 | Recursión infinita en `abort()` | 6.9 |
| 15 | Stack overflow al inicializar | 12 (`STACK_SIZE`) |
| 16 | `sm_full.a` con objetos stale | 9 (`rm -f` previo) |
| 17 | Objetos host en el archive | 9 (filtro `host_*`) |

---

## Índice alternativo: por paso de la guía

La tabla anterior va de problema → sección. Esta va al revés: sigue el
orden en que aparecen los pasos en `GUIA_SPIDERMONKEY_WASM.md`, y bajo cada
uno lista qué problema(s) resuelve. Útil si estás ejecutando la guía en
orden y quieres saber, en cada paso, "¿esto de qué me está salvando?".

### Sección 3 — Wrappers de toolchain

- **Problema 2** (parcial): sin los wrappers, aunque `toolchain.configure`
  (5.3) ya busque `clang`, no hay ningún binario con el nombre
  triple-prefijado que `mach` espera encontrar. Los dos cambios trabajan
  en pareja.

### Sección 5.1 — `build/moz.configure/init.configure`

- **Problema 1**: `ValueError: Unknown OS`. Reconoce el string
  `emscripten` como OS válido durante la detección del triple del target.

### Sección 5.2 — `python/mozbuild/mozbuild/configure/constants.py`

- **Problema 1** (continuación): sin este registro en los enums, el
  string `"Emscripten"` producido por 5.1 es rechazado en cualquier
  comparación posterior (`when=target_is_algo`) más adelante en el
  proceso de configure.

### Sección 5.3 — `build/moz.configure/toolchain.configure`

- **Problema 2**: el configure usa el `gcc` del sistema en vez de
  `emcc`. Fuerza que, para el kernel Emscripten, solo se busque `clang`
  (que, vía los wrappers de la Sección 3, en realidad es `emcc`).

### Sección 5.4 — `config/make-system-wrappers.py`

- **Problema 6**: macros C99 de `math.h` (musl) rompiendo
  `std::isfinite()` en C++. Undefine las macros conflictivas justo
  después de `#include_next <math.h>`.

### Sección 5.5 — `Cargo.toml`

- **Problema 7**: Rust exige `panic = "unwind"` pero el workspace fuerza
  `"abort"`. Cambia ambos perfiles (`dev`, `release`).

### Sección 6.1 — `build/moz.configure/libraries.configure`

- **Problema 10** (causa raíz): saltar la detección de `pthread_create`/
  `pthread.h` para Emscripten, evitando que `MOZ_USE_PTHREADS=1` se active
  en primer lugar. Es la prevención de raíz de la que dependen 6.2 a 6.6.

### Sección 6.2 — `js/src/moz.build` y `mozglue/misc/moz.build`

- **Problema 10** (continuación): selecciona los backends
  `threading/noop/` y `Mutex_noop`/`ConditionVariable_noop` para
  Emscripten, en vez de las implementaciones reales de pthreads.

### Sección 6.3 — `mozglue/misc/MutexPlatformData_noop.h`

- **Problema 11**: `#error This code is for WASI only.` — el archivo que
  6.2 ya selecciona tiene además una guarda propia que rechazaba
  Emscripten explícitamente.

### Sección 6.4 — `js/src/vm/Runtime.cpp`

- **Problema 10** (continuación): evita que SpiderMonkey intente crear
  helper threads (`gCanUseExtraThreads = false`) incluso con el backend
  noop ya seleccionado.

### Sección 6.5 — `js/src/util/NativeStack.cpp`

- **Problema 12**: `MOZ_CRASH("pthread_attr_getstack failed")`. Usa
  `__builtin_frame_address(0)` (ruta ya existente para WASI) en vez de
  `pthread_getattr_np()`.

### Sección 6.6 — `js/src/gc/Memory.cpp`

- **Problema 13**: `abort()` en `MapAlignedPages()` durante la
  inicialización del GC. Usa `posix_memalign`/`free` (ruta WASI) en vez de
  `mmap(MAP_ANON)`/`munmap()`, en los tres sitios del archivo.

### Sección 6.7 — `js/src/threading/posix/PosixThread.cpp`

- **Problema 9**: `undefined symbol: pthread_setname_np`. Añade un caso
  no-op explícito para Emscripten en la cadena de `#ifdef`s.

### Sección 6.8 — `js/src/vm/JSONPrinter.h` y `.cpp`

- **Problema 8**: ambigüedad de sobrecarga con `size_t` en `wasm32`.
  Suma `__EMSCRIPTEN__` a una guarda que ya cubría `XP_DARWIN`,
  `__OpenBSD__` y `__wasi__` por el mismo motivo.

### Sección 6.9 — `memory/mozalloc/mozalloc_abort.cpp`

- **Problema 14**: recursión infinita en el handler de `abort()`. Excluye
  a Emscripten de la redefinición de `abort()`, y usa
  `emscripten_force_exit()` como corte explícito de la cadena.

### Sección 7 — `embuilder build zlib`

- **Problema 5**: `fatal error: zlib.h`. Compila el puerto zlib de
  Emscripten, que no se construye automáticamente por defecto.

### Sección 8 — Invocación de `mach build`

- **Problema 3**: `HOST_CC=gcc HOST_CXX=g++` evita que las herramientas
  auxiliares del build (compiladas para el host) intenten usar `emcc`.
- **Problema 4**: incluir `$HOME/emsdk/upstream/bin` en el `PATH` resuelve
  `Cannot find llvm-objdump`.

### Sección 9 — Combinar objetos en `sm_full.a`

- **Problema 16**: `rm -f sm_full.a` antes de reconstruir evita que
  persistan símbolos de builds anteriores (`llvm-ar crs` no borra por sí
  solo).
- **Problema 17**: el filtro `! -name 'host_*'` evita que los objetos de
  herramientas nativas (ver Problema 3) contaminen el archive WASM.
- De forma implícita, este paso completo también es la prevención
  estructural de "símbolos indefinidos de `mfbt`/`mozglue`/`memory`" que
  aparecería si solo enlazaras `libjs_static.a` + `libjsrust.a` sin
  combinarlos.

### Sección 12 — Flags de link final

- **Problema 15**: stack overflow durante la inicialización. Resuelto con
  `-s STACK_SIZE=8388608` (8 MB), muy por encima del default de 64 KB.
