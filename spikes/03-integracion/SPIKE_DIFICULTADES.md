# SPIKE_DIFICULTADES.md — Dificultades del spike de integración y cómo se resolvieron

**Fecha:** 2026-06-24
**Contexto:** Mini-spike de integración headless — compilar el motor de 0 A.D. a WASM con SpiderMonkey de la Etapa C.

---

## 1. Arquitectura no detectada (`arch.h`)

**Error:**
```
"architecture not correctly detected (either none or multiple ARCH_* defined)"
```

**Causa:** Emscripten define `__EMSCRIPTEN__` y `__wasm32__`, pero `lib/sysdep/arch.h` solo reconoce IA32, AMD64, ARM, AArch64, MIPS, E2K, PPC64, LoongArch64 y RISC-V. No existe `ARCH_WASM32`.

**Solución:** Patch a `arch.h` (copia local en `spike-integracion/build/include/lib/sysdep/arch.h`):
```c
#if defined(__EMSCRIPTEN__) || defined(__wasm32__)
# define ARCH_WASM32 1
#else
# define ARCH_WASM32 0
#endif
```
Y sumar `ARCH_WASM32` al check de "exactamente una arquitectura":
```c
#if (ARCH_IA32+...+ARCH_RISCV64+ARCH_WASM32) != 1
# error "architecture not correctly detected..."
#endif
```
La copia parcheada se antepone en el orden de `-I` para que sombree al original de `0ad/source/`.

---

## 2. Shadowing de `time.h` del sistema por `enet/time.h`

**Error:**
```
use of undeclared identifier 'nanosleep'
member access into incomplete type 'tm'
```

**Causa:** Al añadir `-I.../sysroot/usr/include/enet` como path de include, el compilador encontraba `enet/time.h` (header interno de ENet para timestamps de red) antes que el `<time.h>` real del sysroot de Emscripten. Esto rompía la libc++ entera (`<atomic>`, `<thread>`, `<locale>`).

**Solución:** **NO** añadir subdirectorios de librerías como `-I` individuales. Usar solo `-I.../sysroot/usr/include` (directorio raíz) y dejar que los `#include <enet/enet.h>` resuelvan por la subruta correcta. El `enet/time.h` es interno y nunca se incluye como `<time.h>` desde el engine.

**Lección:** Cada `-I` extra es un riesgo de shadowing. Revisar siempre qué archivos contiene cada directorio añadido.

---

## 3. Headers de dependencias ausentes (sin `sudo`)

**Error:**
```
fatal error: 'fmt/printf.h' file not found
fatal error: 'libxml/parser.h' file not found
fatal error: 'boost/algorithm/string/split.hpp' file not found
fatal error: 'enet/enet.h' file not found
fatal error: 'sodium.h' file not found
```

**Causa:** Fedora instala los paquetes runtime (`.so`) pero no los headers (`-devel`). Sin `sudo dnf install`, no hay headers de fmt, libxml2, boost, enet, ni libsodium en `/usr/include/`.

**Solución:** Misma técnica documentada en `BUILD_LESSONS.md`:
```sh
dnf download --destdir=/tmp/wasm-headers \
  fmt-devel libxml2-devel enet-devel libsodium-devel boost-devel zlib-ng-compat-devel

mkdir -p spike-integracion/sysroot
cd spike-integracion/sysroot
for rpm in /tmp/wasm-headers/*x86_64.rpm; do
  rpm2cpio "$rpm" | cpio -idm
done
```
Los headers quedan en `spike-integracion/sysroot/usr/include/{fmt,libxml2,boost,enet,sodium}/`. Solo se usan para compilación (son headers C++ genéricos, no dependen de arquitectura).

**Nota:** Los `.so` del sistema (x86_64) NO se usan. Para linkear se necesitan versiones WASM (puertos Emscripten o compilación from-source).

---

## 4. Premake no apto para cross-compilación a WASM

**Problema:** El build system de 0 A.D. (`build/premake/premake5.lua`) genera Makefiles para GCC nativo. Emite flags específicos de plataforma (`-march`, `-mtune`, etc.) que no aplican a WASM. Adaptarlo requeriría modificar ~1200 líneas de lógica de Premake.

**Solución:** Build manual con script (`spike-integracion/build.sh`):
- Itera sobre los directorios de código fuente (`maths/`, `lib/`, `ps/`, `simulation2/`, `scriptinterface/`, `network/`, `i18n/`, `third_party/tinygettext/`)
- Compila cada `.cpp` con `emcc -std=c++20` + flags comunes
- Excluye archivos de otras arquitecturas/OS (filtro post-compilación)
- Genera lista de objetos para el linker

**Ventaja del enfoque manual:** Control total sobre qué archivos se compilan y con qué flags. Para producción se podría generar un CMakeLists.txt o adaptar Premake.

---

## 5. Símbolos duplicados de plataforma

**Error al linkear:**
```
wasm-ld: error: duplicate symbol: cpu_IdentifierString()
wasm-ld: error: duplicate symbol: sys_ExecutablePathname()
```

**Causa:** El `find` del script compila TODOS los archivos bajo `lib/sysdep/`, incluyendo implementaciones para múltiples arquitecturas y sistemas operativos:
- `lib/sysdep/arch/aarch64.cpp` → define `cpu_IdentifierString()`
- `lib/sysdep/arch/amd64.cpp` → define `cpu_IdentifierString()`
- `lib/sysdep/os/linux.cpp` → define `sys_ExecutablePathname()`
- `lib/sysdep/os/bsd.cpp` → define `sys_ExecutablePathname()`
- `lib/sysdep/os/unix.cpp` → define `sys_ExecutablePathname()`

Todas las implementaciones compilan (no hay guards de preprocesador a nivel archivo) y el linker encuentra el mismo símbolo en múltiples objetos.

**Solución:** Filtrar objetos del link para conservar solo la plataforma correcta (Emscripten ≈ Unix-like):
```bash
# Excluir archivos de otras arquitecturas y OS
grep -v -E '/lib_(aarch64|amd64|arm|e2k|loong64|ppc64|riscv64|linux|bsd|win|osx)\.o$' \
  objects.txt > objects_filtered.txt
```
Conservando solo `lib/sysdep/os/unix/*.o` (Emscripten define `unix` y `__unix__`).

---

## 6. Compilación secuencial muy lenta (timeouts)

**Problema:** `emcc` tarda 1-3 segundos por archivo C++. Con ~277 archivos, la compilación secuencial toma ~8-10 minutos. La primera compilación que usa `-sUSE_ICU=1` añade ~58s más. Con timeouts de 10-15 minutos, el script nunca terminaba.

**Solución:** Trabajo en fases:
1. Primera pasada: compilar archivos representativos de cada módulo para identificar errores comunes
2. Segunda pasada: compilar todo con timeout alto (15 min) y verificar progreso parcial
3. Si el timeout corta la ejecución, los `.o` ya generados son válidos
4. Usar `find .../obj/*.o` para reconstruir la lista de objetos sin necesidad de recompilar

Para producción: usar compilación paralela con `xargs -P $(nproc)` o GNU parallel.

---

## 7. ICU port roto en Emscripten 4.0.10

**Error durante el link con `-sUSE_ICU=1`:**
```
TypeError: expected str, bytes or os.PathLike object, not NoneType
  File ".../tools/ports/icu.py", line 72, in create_libicu_stubdata
    lib_src = os.path.join(icu_source_path, 'stubdata')
```

**Causa:** El puerto ICU de Emscripten 4.0.10 tiene un bug donde `icu_source_path` no se inicializa correctamente (es `None`) en ciertas condiciones de caché.

**Solución temporal:** No usar ICU para el spike. Las funciones L10n se compilan (los headers están en el sysroot extraído) pero no se enlazan contra la librería ICU. `-sERROR_ON_UNDEFINED_SYMBOLS=0` permite que los símbolos ICU queden sin resolver.

**Soluciones para producción:**
- Actualizar Emscripten a una versión con el bug corregido
- Limpiar caché: `rm -rf ~/emsdk/upstream/emscripten/cache/sysroot/lib/wasm32-emscripten/libicu*`
- Compilar ICU desde fuente manualmente con emcc
- O usar `--without-intl-api` en SpiderMonkey y deshabilitar L10n en 0 A.D.

---

## 8. Dependencias compiladas (`.so`) inservibles para WASM

**Problema:** Los RPM `-devel` extraídos proporcionan headers x86_64 utilizables para compilar, pero las librerías compiladas del sistema (`.so` en `/usr/lib64/`) son binarios x86_64 y no se pueden enlazar en un módulo WASM.

Librerías que necesitan código compilado:
| Librería | ¿Header-only? | ¿Puerto Emscripten? | Resolución |
|---|---|---|---|
| fmt | Mayormente (template) | No | Header-only alcanza (solo se usa `fmt::printf`) |
| boost | Mayormente (template) | No (headers port) | Solo se usa `boost::algorithm` (header-only) |
| libxml2 | No (C library) | No | Headers para compilar, símbolos sin definir por ahora |
| enet | No (C library) | No | Headers para compilar, símbolos sin definir por ahora |
| libsodium | No (C library) | No | Headers para compilar, símbolos sin definir por ahora |
| SDL2 | No (C library) | **Sí** (`-sUSE_SDL=2`) | Puerto nativo |
| libpng | No (C library) | **Sí** (`-sUSE_LIBPNG`) | Puerto nativo |
| zlib | No (C library) | **Sí** (`-sUSE_ZLIB=1`) | Puerto nativo |
| SpiderMonkey | No (C++/Rust) | N/A | Pre-compilado en `spike-etapa-c/sm_full.a` (369 MB) |
| cpp-httplib | Sí (single-header) | N/A | Vendored en `libraries/source/cpp-httplib/include/httplib.h` |

**Estrategia para el spike:**
- Usar puertos Emscripten donde existen (SDL2, libpng, zlib)
- Usar header-only donde alcanza (fmt, boost, cpp-httplib)
- Aceptar símbolos sin definir con `-sERROR_ON_UNDEFINED_SYMBOLS=0` para el resto

**Para producción:** Cross-compilar libxml2, enet y libsodium desde fuente con emcc.

---

## 9. El motor no arranca sin stubs de módulos gráficos

**Error en runtime (Node.js):**
```
RuntimeError: Aborted(missing function: _ZN9CLightEnvC1Ev)
```

**Causa:** Aunque compilamos solo los módulos headless (`ps/`, `simulation2/`, `scriptinterface/`, etc.), el código de esos módulos referencia símbolos de `graphics/`, `renderer/` y `gui/`:

1. `MapReader.cpp` → incluye `graphics/LightEnv.h` → necesita `CLightEnv::CLightEnv()`  
2. `Game.cpp` → incluye `graphics/GameView.h` → necesita `CGameView::CGameView()`  
3. `Renderer.h` → `#define g_Renderer CRenderer::GetSingleton()` → necesita el singleton
4. `GUIManager.h` → `extern CGUIManager* g_GUI` → necesita la variable global

Estos símbolos se referencian en constructores de objetos globales (inicialización estática) y el runtime de WASM aborta al no encontrarlos.

**Solución parcial (verificada):**
- `graphics/LightEnv.cpp` **compila** con los flags actuales → se puede añadir al link
- `graphics/GameView.cpp` **compila** con los flags actuales → se puede añadir al link

**Trabajo restante (~1-2h):**
- Añadir `LightEnv.o` y `GameView.o` al link
- Crear stub para `CRenderer` (el renderer completo requiere OpenGL/freetype → inviable)
- Crear stub para `g_GUI` (o inicializarlo a nullptr como hace el modo `-replay`)

---

## Resumen de bloqueos

| # | Bloqueo | Tipo | Tiempo | Resuelto |
|---|---|---|---|---|
| 1 | `arch.h` sin WASM32 | Header faltante | 15 min | Sí (patch local) |
| 2 | `enet/time.h` sombrea `<time.h>` | Include path | 30 min | Sí (no usar -I de subdirectorios) |
| 3 | Sin headers -devel | Sistema (no sudo) | 15 min | Sí (RPMs extraídos) |
| 4 | Premake no genera build WASM | Build system | N/A | Sí (build manual) |
| 5 | Símbolos duplicados multi-plataforma | Linker | 10 min | Sí (filtro de objetos) |
| 6 | Timeouts de compilación | Rendimiento | 30 min | Sí (trabajo en fases) |
| 7 | ICU port roto en Emscripten 4.0.10 | Bug de toolchain | 20 min | Workaround (deshabilitar) |
| 8 | `.so` del sistema inservibles | Cross-compilación | 20 min | Parcial (puertos + header-only) |
| 9 | Símbolos gráficos en runtime | Acoplamiento | 45 min | Parcial (camino trazado) |

**Tiempo total invertido en resolver bloqueos:** ~3 horas.
**Trabajo restante estimado para GO DEFINITIVO:** ~3 horas.
