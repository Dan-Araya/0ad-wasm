# Guía: SpiderMonkey 128 → WASM vía Emscripten (proyecto agnóstico, sin parches de 0 A.D.)

Esta guía reproduce, paso a paso y con la razón de cada decisión, el resultado
validado en el spike de referencia: MozJS 128.13.0 ESR compilado a
`wasm32-unknown-emscripten`, single-threaded, sin JIT, capaz de evaluar JS
(`40 + 2 = 42`).

No usa ninguno de los 9 parches propios de Wildfire Games / 0 A.D. Todos los
cambios aquí son sobre el árbol **vanilla** de Mozilla, y solo resuelven la
fricción de compilar SpiderMonkey a WASM en sí — nada específico de ningún
motor de juego.

---

## 0. Panorama antes de empezar

Vas a tocar dos cosas distintas, y conviene tenerlas separadas en la cabeza:

1. **El build system de Mozilla (`mach`/`moz.build`)** no sabe que
   `wasm32-unknown-emscripten` existe como plataforma. Section 1-3 de esta
   guía resuelven eso: es "papeleo de configuración", no C++ real.
2. **El código C++/Rust de SpiderMonkey** asume, en varios puntos, que hay
   threads reales disponibles (para GC, TLS, etc.). Emscripten en modo
   single-threaded *tiene* los símbolos de pthreads, pero son stubs que
   compilan y luego fallan en tiempo de ejecución. La sección 4 en adelante
   resuelve eso.

La heurística que vas a usar una y otra vez: **donde el código ya tiene una
ruta alternativa para WASI (`__wasi__`), esa misma ruta casi siempre sirve
para Emscripten single-threaded.** WASI ya resolvió "SpiderMonkey sin threads
reales" antes de que tú lo necesites; tu trabajo es extender esos mismos
guards para que también cubran `__EMSCRIPTEN__`.

---

## 1. Prerrequisitos de entorno

| Herramienta | Versión usada en la referencia | Por qué la necesitas |
|---|---|---|
| Emscripten (emsdk) | 4.0.10 (clang 21.0.0) | Es el compilador/toolchain que traduce C++ a WASM (`emcc`/`em++`), y trae su propio libc (musl) y linker (`wasm-ld`). |
| Rust + rustup | 1.92.0 | SpiderMonkey 128 incluye componentes en Rust (parte del parser/regex engine). Necesitas compilar Rust a WASM también. |
| Target `wasm32-unknown-emscripten` de Rust | vía `rustup target add wasm32-unknown-emscripten` | Sin esto, `cargo`/`rustc` no saben generar código para ese target específico. |
| Node.js | v22.14.0 | Para ejecutar el binario WASM final y correr la prueba de vida. |
| Python 3 | 3.13.9 | El propio `mach`/`moz.build` de Mozilla está escrito en Python. |
| `llvm-objdump` | LLVM 21, viene con emsdk (`emsdk/upstream/bin/`) | El build de SpiderMonkey lo usa como parte de su proceso de configuración/verificación. |
| Tarball fuente de MozJS 128.13.0 ESR | — | Descárgalo de `archive.mozilla.org/pub/firefox/releases/128.13.0esr/source/`. Necesitas el árbol **completo** de Firefox ESR, no solo `js/src/`: el build system (`build/`, `python/mozbuild/`, `mozglue/`, `memory/`) vive fuera de `js/src/` y lo vas a parchear. |

**Por qué el árbol completo y no solo `js/src/` (standalone):** 0 A.D. usa la
variante "standalone" porque solo le interesa la librería JS. Pero varios de
los parches que necesitas tocar (`build/moz.configure/`,
`python/mozbuild/mozbuild/configure/constants.py`, `mozglue/`, `memory/`)
están fuera de `js/src/` — si extraes solo el subárbol, no vas a tener esos
archivos para parchear.

---

## 2. Extraer el código fuente

```sh
tar xf mozjs-128.13.0.tar.xz
```

Verifica que el directorio resultante tenga, entre otros: `js/src/`,
`build/moz.configure/`, `python/mozbuild/`, `mozglue/`, `memory/mozalloc/`,
`Cargo.toml` en la raíz. Si falta alguno, probablemente descargaste el
tarball "standalone" en vez del árbol completo.

---

## 3. Crear los wrappers de toolchain

**Por qué son necesarios:** `mach` busca el compilador por convención de
nombre "triple-prefijado" — para el target `wasm32-unknown-emscripten`
va a buscar binarios literalmente llamados `wasm32-unknown-emscripten-clang`,
`wasm32-unknown-emscripten-clang++`, etc. Esos binarios no existen; lo que
existe es `emcc`/`em++`/`emar`/`emranlib`. La solución más simple es crear
scripts con esos nombres exactos que simplemente redirigen a las
herramientas reales de Emscripten.

Crea un directorio, por ejemplo `wasm-tools/`, y dentro 8 archivos
ejecutables (`chmod +x`) con este contenido (cambiando solo la herramienta
de destino):

```bash
#!/bin/bash
source ~/emsdk/emsdk_env.sh --quiet 2>/dev/null
exec emcc "$@"
```

Los 8 nombres que necesitas crear, y a qué redirige cada uno:

| Nombre del wrapper | Redirige a |
|---|---|
| `wasm32-unknown-emscripten-clang` | `emcc` |
| `wasm32-unknown-emscripten-clang++` | `em++` |
| `wasm32-unknown-emscripten-ar` | `emar` |
| `wasm32-unknown-emscripten-ranlib` | `emranlib` |
| `wasm32-unknown-emscripten-c++` | `em++` |
| `wasm32-unknown-emscripten-cc` | `emcc` |
| `wasm32-emscripten-clang` | `emcc` |
| `wasm32-emscripten-clang++` | `em++` |

(Hay dos variantes del triple, `wasm32-unknown-emscripten-*` y
`wasm32-emscripten-*`, porque distintas partes del build system de Mozilla
construyen el nombre de forma ligeramente distinta. Crear ambas evita
sorpresas.)

Más adelante, cuando invoques `mach`, vas a anteponer este directorio al
`PATH`, para que estos wrappers se encuentren *antes* que cualquier `gcc`
del sistema.

---

## 4. Crear `mozconfig.wasm`

**Por qué:** `mach` no toma flags por línea de comandos para todo; usa un
archivo de configuración (`mozconfig`) que se referencia con la variable de
entorno `MOZCONFIG`. Crea este archivo en la raíz del árbol fuente:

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

mk_add_options MOZ_OBJDIR=@TOPSRCDIR@/build-wasm
```

**Por qué cada flag:**
- `--enable-project=js`: compila solo el motor JS, no todo Firefox.
- `--target=wasm32-unknown-emscripten`: el target que vas a "enseñarle" a
  `mach` a reconocer en el paso 5.
- `--disable-shared-js`: para un embedding vía Emscripten quieres una
  librería estática (`.a`) que enlazas tú mismo, no una `.so`/`.dll` — WASM
  no tiene un equivalente directo de librería dinámica del sistema.
- `--disable-jemalloc`: jemalloc es el allocator custom de Mozilla, pensado
  para x86/ARM nativos. No tiene sentido (ni soporte) en WASM; usarás el
  allocator de Emscripten (basado en dlmalloc/emmalloc).
- `--without-intl-api`: evita la dependencia de ICU (internacionalización).
  Si más adelante necesitas `Intl.*` en tu JS, esta es la decisión a
  revisar — pero añade una dependencia de compilación considerable.
- `--disable-js-shell` / `--disable-tests`: no necesitas el REPL standalone
  ni la suite de tests para un embedding; cada símbolo extra pesa en WASM.
- `--disable-jit`: no es opcional — WASM no soporta generar y ejecutar
  código máquina nativo desde dentro de WASM (no hay una forma estándar de
  hacer JIT-de-JIT). SpiderMonkey corre en modo intérprete puro.

---

## 5. Parchear el build system de Mozilla (5 cambios)

Este grupo de parches resuelve el problema "`mach` no sabe qué es
Emscripten". Sin ellos, el configure aborta antes de compilar una sola
línea de C++.

### 5.1 — `build/moz.configure/init.configure`

**Por qué:** Este archivo detecta el sistema operativo y CPU a partir del
string de target (`wasm32-unknown-emscripten`). Reconoce `wasm32` como CPU
solo cuando está activo el flag interno `allow_wasi` (pensado para el target
WASI), y no tiene ninguna noción de un OS llamado "Emscripten".

Busca la función `split_triplet` (o la lógica de detección de OS) y añade
un caso para reconocer el string `emscripten` como OS:

```python
elif os.startswith("emscripten"):
    canonical_os = canonical_kernel = "Emscripten"
```

Luego, en la detección de CPU, busca la línea que acepta `wasm32` solo bajo
`allow_wasi`, y amplíala para que también lo acepte cuando el kernel ya se
detectó como Emscripten:

```python
# antes:
elif cpu == "wasm32" and allow_wasi:
# después:
elif cpu == "wasm32" and (allow_wasi or canonical_kernel == "Emscripten"):
```

### 5.2 — `python/mozbuild/mozbuild/configure/constants.py`

**Por qué:** El paso anterior produce el string `"Emscripten"`, pero el
sistema de configuración valida los valores de OS/Kernel contra listas
cerradas (enums). Si `"Emscripten"` no está en esas listas, cualquier
comparación posterior (`when=target_is_something`) lo rechaza silenciosamente
o falla.

Añade `"Emscripten"` a la clase `OS` y a la clase `Kernel`, y registra su
macro de preprocesador correspondiente en `kernel_preprocessor_checks`:

```python
class OS(EnumString):
    ...
    "Emscripten",

class Kernel(EnumString):
    ...
    "Emscripten",

kernel_preprocessor_checks = {
    ...
    "Emscripten": "__EMSCRIPTEN__",
}
```

Ese último mapeo es importante: le dice al build system que cuando el
kernel detectado sea "Emscripten", el código C/C++ compilado va a tener
definida la macro `__EMSCRIPTEN__` — la misma que usa Emscripten de forma
nativa. Es el pegamento entre "lo que mach cree que está compilando" y "lo
que el preprocesador de C++ realmente ve".

### 5.3 — `build/moz.configure/toolchain.configure`

**Por qué:** Aunque ya reconoces el target, `mach` todavía necesita saber
*qué compilador* buscar. Por defecto, para kernels no reconocidos como
casos especiales (Windows, macOS, WASI), busca tanto `gcc` como `clang`, y
en un sistema Linux normal va a encontrar el `gcc` del sistema primero —
que no genera WASM.

Añade un caso explícito para el kernel Emscripten que fuerce la búsqueda a
solo `clang`:

```python
elif host_or_target.kernel == "Emscripten":
    supported = types = ("clang",)
```

Y como tus wrappers se llaman `wasm32-unknown-emscripten-clang` (con
prefijo del triple), asegúrate de que la lógica de búsqueda de `clang`
también aplique el prefijo de toolchain (por defecto, esa lógica de prefijo
solo se aplicaba a la búsqueda de `gcc`):

```python
clang = ("clang",)
if toolchain_prefix and host_or_target is target:
    clang = tuple("%sclang" % p for p in toolchain_prefix) + clang
```

### 5.4 — `config/make-system-wrappers.py`

**Por qué:** Mozilla genera, para cada header del sistema, un "wrapper"
propio (`system_wrappers/math.h`, etc.) que hace `#include_next <math.h>` —
una técnica estándar en C para interceptar un header sin reemplazarlo del
todo. El problema: el `math.h` de Emscripten (basado en musl libc) define
`isfinite`, `isnan`, `isinf`, `isnormal` como **macros de preprocesador**
(estilo C99). El código de Mozilla, en cambio, usa las versiones con
namespace de C++ (`std::isfinite`). Cuando el preprocesador expande la
macro antes de que el compilador vea `std::isfinite`, el resultado es
sintaxis inválida (`std.(__builtin_isfinite(x))` en vez de una llamada de
función con namespace).

Modifica el generador de wrappers para que, específicamente en el wrapper
de `math.h`, después del `#include_next <math.h>` añada:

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

Esto no rompe nada: las funciones `std::isfinite` etc. de la librería
estándar de C++ siguen funcionando igual; solo se eliminan las macros C que
colisionan con ellas.

### 5.5 — `Cargo.toml` (raíz del repo)

**Por qué:** El workspace de Rust de Mozilla fuerza `panic = "abort"` en
los perfiles `dev` y `release` — es la estrategia habitual en Firefox
nativo (un panic de Rust simplemente aborta el proceso). Pero la librería
estándar de Rust precompilada para el target `wasm32-unknown-emscripten` se
compiló con `panic = "unwind"` (WASM sí soporta un modelo de excepciones
que permite "desenrollar" el stack). Cargo exige que **todos** los crates
de un mismo binario compartan la misma estrategia de panic; si no
coinciden, el build falla en el paso de linkeo de Rust.

Cambia, en ambos perfiles:

```toml
[profile.dev]
panic = "unwind"   # antes: "abort"

[profile.release]
panic = "unwind"   # antes: "abort"
```

---

## 6. Parchear el código C++/Rust: threading y memoria (el bloque más delicado)

Esta es la familia de parches que resuelve `JS_NewContext()` devolviendo
`NULL`. Vale la pena entender la causa raíz completa antes de tocar nada,
porque los 8 cambios de esta sección son, en realidad, **una sola historia**:

> El configure de Mozilla detecta `pthread.h` en el sysroot de Emscripten
> (porque *existe*, como parte de la libc musl) y activa
> `MOZ_USE_PTHREADS=1`. Pero tú vas a compilar en modo single-threaded (sin
> `-s USE_PTHREADS=1` en el link final). En ese modo, las funciones pthread
> de Emscripten son *stubs que compilan pero no funcionan de verdad* — no
> hay Thread-Local Storage real, no hay `mmap` anónimo funcional, etc.
> SpiderMonkey, creyendo que tiene threads reales, falla en cadena.

La solución no es "arreglar" el soporte de pthreads — es decirle a
SpiderMonkey, explícitamente, que en Emscripten tome la misma ruta que ya
existe para WASI (que nunca tuvo threads reales para empezar).

### 6.1 — `build/moz.configure/libraries.configure`: saltar la detección de pthread

**Por qué:** Si evitas que el configure detecte `pthread.h` como
disponible, nunca se activa `MOZ_USE_PTHREADS=1` en primer lugar, y todo el
resto del código sigue automáticamente las rutas "sin threads" que ya
existen.

Añade una variable derivada del target:

```python
@depends(target)
def target_is_emscripten(target):
    return target.kernel == "Emscripten"
```

Y úsala para excluir Emscripten de la condición que activa la detección de
`pthread_create`/`pthread.h` (busca el `@checking("for pthread_create", ...)`
correspondiente):

```python
# antes:
@checking("for pthread_create", when=target_is_posix | target_is_wasi, ...)
# después:
@checking("for pthread_create", when=(target_is_posix | target_is_wasi) & ~target_is_emscripten, ...)
```

### 6.2 — `js/src/moz.build` y `mozglue/misc/moz.build`: seleccionar backend "noop"

**Por qué:** SpiderMonkey ya tiene, para WASI, una implementación de
threading que no hace nada real (`threading/noop/NoopThread.cpp`,
`threading/noop/CpuCount.cpp`) y equivalentes para mutex/condition variable
(`Mutex_noop.cpp`, `ConditionVariable_noop.cpp`). El `moz.build` decide cuál
implementación compilar según el `OS_ARCH` detectado. Solo necesitas añadir
`"Emscripten"` a la lista de OS que ya seleccionan la ruta noop:

```python
# en js/src/moz.build, y de forma análoga en mozglue/misc/moz.build:
if CONFIG["OS_ARCH"] in ("WASI", "Emscripten", ...):
    # usa threading/noop/ en vez de threading/posix/
```

### 6.3 — `mozglue/misc/MutexPlatformData_noop.h`: quitar el `#error` "WASI only"

**Por qué:** Aunque el paso anterior ya selecciona este archivo para
Emscripten, el propio archivo tiene una guarda defensiva que solo permitía
WASI y aborta la compilación con un `#error` explícito en cualquier otro
caso — un candado que hay que abrir a mano:

```c
// antes:
#if !defined(__wasi__)
#error This code is for WASI only.
// después:
#if !defined(__wasi__) && !defined(__EMSCRIPTEN__)
#error This code is for WASI and Emscripten only.
```

### 6.4 — `js/src/vm/Runtime.cpp`: no intentar crear helper threads

**Por qué:** Incluso con el backend de threading en modo noop, hay un flag
en tiempo de ejecución (`gCanUseExtraThreads`) que le dice a SpiderMonkey si
puede intentar paralelizar trabajo (GC concurrente, compilación
off-thread). Hay que apagarlo explícitamente para Emscripten, igual que ya
está apagado para WASI:

```cpp
// antes:
#if !defined(__wasi__)
  gCanUseExtraThreads = false;
// después:
#if !defined(__wasi__) && !defined(__EMSCRIPTEN__)
  gCanUseExtraThreads = false;
```

(Nota el orden: la asignación va dentro del `#if`, cubriendo ambos casos.)

### 6.5 — `js/src/util/NativeStack.cpp`: obtener el límite del stack sin pthreads

**Por qué:** Para detectar overflow de stack, SpiderMonkey necesita saber
dónde empieza y termina el stack del hilo actual. La ruta por defecto usa
`pthread_getattr_np()` + `pthread_attr_getstack()` — funciones que, en modo
single-threaded de Emscripten, son stubs que fallan y disparan un
`MOZ_CRASH`. La ruta de WASI usa en cambio `__builtin_frame_address(0)`, un
intrínseco del compilador que no depende de pthreads en absoluto. Extiende
esa misma ruta a Emscripten:

```cpp
// antes:
#elif defined(__wasi__)
// después:
#elif defined(__wasi__) || defined(__EMSCRIPTEN__)
```

(Aplica este cambio tanto en los `#include` condicionales como en la
implementación de `GetNativeStackBaseImpl()`.)

### 6.6 — `js/src/gc/Memory.cpp`: usar `posix_memalign` en vez de `mmap`

**Por qué:** El GC de SpiderMonkey reserva memoria en chunks alineados
usando `mmap(MAP_PRIVATE | MAP_ANON)` por defecto. El `mmap` de Emscripten
en modo single-threaded existe como símbolo, pero no garantiza la
alineación que el GC necesita — el resultado es un fallo silencioso o un
`MOZ_RELEASE_ASSERT`. La ruta de WASI usa `posix_memalign`/`free`, que sí
funciona de forma predecible sobre el heap normal de Emscripten. Aplica
`|| defined(__EMSCRIPTEN__)` en los tres sitios de este archivo:

- `MapInternal()` → usar `posix_memalign` en vez de
  `MozTaggedAnonymousMmap`.
- `UnmapInternal()` → usar `free()` en vez de `munmap()`.
- `MapAlignedPages()` → usar `posix_memalign` en vez de
  `MapMemory()`/`MapAlignedPagesRandom()`.

### 6.7 — `js/src/threading/posix/PosixThread.cpp`: stub de `pthread_setname_np`

**Por qué:** Este archivo tiene una cadena de `#ifdef`s para llamar a
`pthread_setname_np` con la firma correcta según la plataforma (varía entre
Linux, macOS, BSD). Emscripten no define ninguna de las macros de esa
cadena (`__linux__`, `__DragonFly__`, etc.), así que cae en un `#else` que
asume Linux y referencia un símbolo que no existe en el link de Emscripten
(`undefined symbol: pthread_setname_np`). Añade un caso explícito, no-op:

```cpp
#ifdef __EMSCRIPTEN__
  rv = 0;
#elif defined(__DragonFly__) || defined(__FreeBSD__) || defined(__OpenBSD__)
  pthread_setname_np(pthread_self(), name);
// ... resto de la cadena sin cambios
```

### 6.8 — `js/src/vm/JSONPrinter.h` y `.cpp`: ambigüedad de `size_t`

**Por qué:** En `wasm32`, `size_t` es `unsigned long`, mientras que
`uint32_t` es `unsigned int` — ambos de 32 bits, pero **tipos distintos**
para efectos de resolución de sobrecarga en C++. El código llama a
`json.property("id", offset)` donde `offset` es `size_t`; existen
sobrecargas para `int32_t`/`uint32_t`/`int64_t`/`uint64_t`, pero ninguna
coincide exactamente con `size_t` en esta plataforma, y el compilador no
sabe a cuál convertir → error de ambigüedad. La sobrecarga
`property(const char*, size_t)` **ya existe** en el código, pero está
condicionada a plataformas donde ya se sabía que esto pasa (`XP_DARWIN`,
`__OpenBSD__`, `__wasi__` — mismas razones: en esas plataformas `size_t`
tampoco coincide con `uint32_t`). Solo falta añadir Emscripten a esa lista,
en ambos archivos:

```cpp
// antes:
#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__)
// después:
#if defined(XP_DARWIN) || defined(__OpenBSD__) || defined(__wasi__) || defined(__EMSCRIPTEN__)
```

### 6.9 — `memory/mozalloc/mozalloc_abort.cpp`: romper la recursión infinita en `abort()`

**Por qué:** Mozilla redefine la función `abort()` del sistema para que,
antes de terminar el proceso, imprima un mensaje de diagnóstico y llame a
`mozalloc_abort()` → que a su vez llama a `MOZ_CRASH_UNSAFE()` → que
internamente vuelve a llamar a `abort()`. En plataformas nativas esto se
corta porque `MOZ_CRASH_UNSAFE` genera una señal real (SIGABRT/breakpoint)
que termina el proceso antes de volver a entrar en el ciclo. En Emscripten,
sin ese mecanismo nativo, el ciclo se repite indefinidamente hasta
desbordar el stack. Dos cambios:

```cpp
// 1. La redefinición de abort() no debe activarse en Emscripten:
#if defined(XP_WIN) || defined(MOZ_WIDGET_ANDROID) || defined(__EMSCRIPTEN__)

// 2. Dentro de mozalloc_abort(), cortar la cadena explícitamente:
#ifdef __EMSCRIPTEN__
  emscripten_force_exit(1);
#else
  MOZ_CRASH_UNSAFE(msg);
#endif
```

`emscripten_force_exit()` termina el proceso de forma inmediata, sin pasar
otra vez por `abort()`.

---

## 7. Compilar el puerto zlib de Emscripten

**Por qué:** SpiderMonkey usa zlib (para compresión de bytecode cacheado,
entre otras cosas). El `system_wrappers/zlib.h` de Mozilla asume que
`zlib.h` está disponible en el sysroot — lo está, como header — pero la
*librería compilada* del puerto zlib de Emscripten no se construye por
defecto la primera vez que la necesitas.

```sh
embuilder build zlib
```

Esto compila el puerto y lo deja cacheado en el sysroot de tu instalación
de emsdk, listo para que el linker lo encuentre.

---

## 8. Ejecutar `mach build`

Con todos los parches aplicados, invoca el build desde la raíz del árbol
fuente:

```sh
MOZCONFIG=mozconfig.wasm \
BUILD_DIR=build-wasm \
CC=wasm32-unknown-emscripten-clang \
CXX=wasm32-unknown-emscripten-clang++ \
HOST_CC=gcc \
HOST_CXX=g++ \
PATH="/ruta/a/wasm-tools:$HOME/emsdk/upstream/bin:$PATH" \
./mach build
```

**Por qué cada variable:**

- `MOZCONFIG=mozconfig.wasm`: usa la configuración del paso 4 en vez de la
  config nativa por defecto.
- `CC`/`CXX`: apuntan a tus wrappers, para que el compilador *target* sea
  Emscripten.
- `HOST_CC=gcc` / `HOST_CXX=g++`: **crítico**. Parte del build de Mozilla
  compila pequeñas herramientas que corren *durante* el propio build (en tu
  máquina host, no en WASM). Si no fijas esto, `mach` reutiliza el mismo
  compilador que configuraste para el target (`emcc`), y `emcc` se niega a
  compilar código nativo x86_64 (solo sabe generar WASM) — el build falla
  con `unsupported target: x86_64-linux-gnu`.
- `PATH`: antepone primero tus wrappers (para que se encuentren antes que
  cualquier `gcc`/`clang` del sistema) y luego el directorio de
  `llvm-objdump` de emsdk (que el build necesita y no está en el `PATH`
  por defecto).

Artefactos que deberías obtener al terminar:

| Archivo | Contenido |
|---|---|
| `build-wasm/js/src/build/libjs_static.a` | El C++ de SpiderMonkey compilado a WASM. |
| `build-wasm/wasm32-unknown-emscripten/release/libjsrust.a` | El Rust de SpiderMonkey (parser, etc.) compilado a WASM. |

---

## 9. Combinar todos los objetos en un solo archive

**Por qué es necesario este paso:** el build de Mozilla organiza los
objetos compilados en varios directorios distintos según a qué componente
pertenecen — `js/src/build/` (empaquetado en `libjs_static.a`), pero
también `mfbt/`, `mozglue/`, `memory/`, que **no** se empaquetan
automáticamente en ningún `.a`. Si solo enlazas `libjs_static.a` +
`libjsrust.a`, el linker de WASM va a reportar cientos de símbolos
indefinidos (funciones de utilidades básicas que viven en esos otros
directorios).

La solución es extraer todos los objetos de los archives existentes y
recombinarlos, junto con los `.o` sueltos del árbol de build, en un único
archive:

```sh
rm -f sm_full.a          # importante: emar/llvm-ar no elimina objetos viejos
                          # de un archive existente; si no borras primero,
                          # acumulas basura de builds anteriores.

emar x build-wasm/js/src/build/libjs_static.a
emar x build-wasm/wasm32-unknown-emscripten/release/libjsrust.a
find build-wasm -name '*.o' ! -name 'host_*' -exec cp {} . \;
```

**El filtro `! -name 'host_*'`** excluye los objetos de herramientas
*nativas* que el build de Mozilla compiló para sí mismo durante el proceso
(recuerda `HOST_CC=gcc` del paso anterior) — esos son binarios x86_64, no
WASM, y el linker los rechazaría igualmente si los incluyeras (verás un
warning inofensivo de `wasm-ld` si alguno se cuela).

```sh
emar crs sm_full.a *.o
rm -f *.o
```

---

## 10. Crear el stub de `madvise`

**Por qué:** el GC de SpiderMonkey llama a `madvise()` como hint de
"puedes reclamar estas páginas si necesitas memoria" — una optimización,
no un requisito funcional. Emscripten no lo implementa; sin un stub verás
un warning de syscall no soportado en cada llamada (no es fatal, pero es
ruido, y más limpio resolverlo):

```c
#include <sys/mman.h>

int madvise(void* addr, size_t length, int advice) {
    (void)addr; (void)length; (void)advice;
    return 0;
}
```

```sh
emcc -c stubs.c -o stubs.o
```

---

## 11. Escribir el programa de prueba de vida

El objetivo de este programa no es solo "correr algo" — es ejercitar,
en orden, cada etapa de inicialización que podría fallar por separado, para
que si algo rompe sepas exactamente en qué paso: `JS_Init` → `JS_NewContext`
(probando varios tamaños de heap, por si el más grande falla) →
configuración del GC → `InitSelfHostedCode` (carga el código JS interno
que SpiderMonkey necesita para sus propias primitivas) → creación del
global → `InitRealmStandardClasses` (instala `Object`, `Array`, etc.) →
evaluación de una expresión simple.

El contenido exacto está documentado en el spike original y no requiere
cambios; los `#include` que necesitas son los headers públicos de
SpiderMonkey (`js/Initialization.h`, `jsapi.h`, etc.), disponibles en
`build-wasm/dist/include` tras el paso 8.

---

## 12. Enlazar el binario final

```sh
emcc -O2 \
  -I build-wasm/dist/include \
  -s WASM=1 \
  -s STACK_SIZE=8388608 \
  -s INITIAL_MEMORY=64MB \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s NO_EXIT_RUNTIME=0 \
  -s NO_FILESYSTEM=1 \
  -o test_sm.js \
  test_sm.cpp stubs.o sm_full.a
```

**Por qué cada flag:**

- `-s STACK_SIZE=8388608` (8 MB): el default de Emscripten es 64 KB. La
  cadena de inicialización de SpiderMonkey (`JS_NewContext` →
  `GCRuntime::init` → `Nursery::init` → `InitSelfHostedCode` →
  `InitRealmStandardClasses`) tiene un stack de llamadas profundo que no
  cabe en el default — verás un stack overflow silencioso o un crash poco
  informativo si lo omites.
- `-s INITIAL_MEMORY=64MB`: memoria lineal de partida, suficiente para el
  heap JS del test + el runtime de SpiderMonkey.
- `-s ALLOW_MEMORY_GROWTH=1`: permite que la memoria lineal crezca más
  allá del valor inicial si el heap JS lo necesita (importante si más
  adelante corres algo más pesado que `40+2`).
- `-s NO_FILESYSTEM=1`: no necesitas el sistema de archivos virtual de
  Emscripten para esta prueba (no cargas assets ni scripts externos);
  omitirlo reduce tamaño del binario.
- `-s NO_EXIT_RUNTIME=0`: permite que el runtime de Emscripten se cierre
  limpiamente cuando `main()` retorna (en vez de quedar residente,
  pensado para apps interactivas de larga vida).

---

## 13. Ejecutar la prueba

```sh
node test_sm.js
```

Salida esperada:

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

Si llegas hasta aquí, tienes SpiderMonkey 128 corriendo en WASM,
single-threaded, sin JIT, sin ninguna dependencia de código específico de
0 A.D.

---

## 14. Tabla de referencia rápida — síntoma → causa → dónde mirar

Guárdala para cuando algo falle a mitad de camino; te ahorra releer toda la
guía para ubicar el problema:

| Síntoma | Causa | Sección de esta guía |
|---|---|---|
| `ValueError: Unknown OS` | Falta reconocer "Emscripten" como OS | 5.1 + 5.2 |
| Configure usa `gcc` del sistema en vez de `emcc` | `toolchain.configure` no busca `clang` para Emscripten | 5.3 |
| `emcc: unsupported target x86_64-linux-gnu` | Falta `HOST_CC=gcc`/`HOST_CXX=g++` | 8 |
| `Cannot find llvm-objdump` | No está en el `PATH` | 8 |
| `fatal error: zlib.h` | Puerto zlib no compilado | 7 |
| `expected unqualified-id` en `FloatingPoint.h` | Macros C99 de `math.h` chocan con `std::isfinite` | 5.4 |
| `requires panic strategy unwind` | `Cargo.toml` fuerza `panic=abort` | 5.5 |
| `call to member function 'property' is ambiguous` | `size_t` sin guard en `JSONPrinter` | 6.8 |
| `undefined symbol: pthread_setname_np` | Falta stub para Emscripten | 6.7 |
| `JS_NewContext()` devuelve `NULL` | Pthreads detectados pero no funcionales (TLS roto) | 6.1–6.6 |
| `#error This code is for WASI only` | Falta permitir Emscripten en `MutexPlatformData_noop.h` | 6.3 |
| `MOZ_CRASH("pthread_attr_getstack failed")` | Ruta de stack usa pthreads reales | 6.5 |
| `abort()` durante init del GC | `mmap(MAP_ANON)` no asigna correctamente en single-threaded | 6.6 |
| Loop infinito "Redirecting call to abort()" | Recursión en `mozalloc_abort` | 6.9 |
| Símbolos indefinidos al enlazar solo `libjs_static.a` | Faltan objetos de `mfbt/`/`mozglue/`/`memory/` | 9 |
| Símbolos viejos persisten tras recompilar | `sm_full.a` no se borró antes de reconstruir | 9 |
| Stack overflow al inicializar | Stack de Emscripten (64 KB) insuficiente | 12 |

---

## 15. Qué queda fuera del alcance de esta guía

Deliberadamente no cubierto (y que tendrías que abordar aparte si lo
necesitas):

- **JIT**: deshabilitado por completo (`--disable-jit`). WASM no soporta
  generar y ejecutar código máquina nativo desde dentro del propio módulo
  WASM.
- **Multithreading real**: este build es single-threaded por diseño. Usar
  threads reales en WASM requiere `SharedArrayBuffer` + cabeceras
  COOP/COEP del lado del navegador, y volver a habilitar
  `-s USE_PTHREADS=1` — lo que a su vez revierte varios de los parches de
  la sección 6 (tendrías que usar la ruta pthreads real de Emscripten en
  vez de la ruta "noop").
- **Intl API**: deshabilitada (`--without-intl-api`). Habilitarla añade
  una dependencia de compilación de ICU no trivial.
- **Múltiples realms/compartments concurrentes**: no ejercitado por la
  prueba de vida; si tu caso de uso los necesita, valdría la pena un test
  adicional específico antes de darlo por sentado.
- **Rendimiento bajo carga real**: esta guía valida *que funciona*, no
  *qué tan rápido*. Si te interesa esa pregunta, el patrón de benchmark
  útil no es un microbenchmark de bucles JS puros, sino uno que ejercite
  muchas llamadas C++↔JS cortas (vía `JS_CallFunctionValue`/
  `JS_GetProperty`), que es donde el modo intérprete sin JIT paga el costo
  más alto de "boundary crossing".
