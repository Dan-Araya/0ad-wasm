# Spike 10 — Bitácora de problemas (terreno real vía CRenderer)

Problemas en orden de aparición durante el spike del terreno con texturas
reales (2026-07-17). Informe principal: `../SPIKE_TERRENO_REAL.md`. Guía del
camino feliz: `GUIA_REPRODUCIBILIDAD.md` (mismo directorio).

Contexto: partiendo del port headless verificado + el renderer probado a
mano sobre WebGL2 (spike 07) + el build premake (spike 08), el objetivo era
subir dos niveles: instanciar el **CRenderer real** (que arrastra
CFontManager/FreeType) y renderizar el terreno del replay con sus texturas
de arte reales. FreeType por decisión previa: stub, no port.

---

## Problema 1 — "Build OK" que no fue (exit de la cadena + artefactos stale)

**Síntoma:** la primera compilación del set con CRenderer aparece como
completada (exit 0 de la tarea) y `bin/pyrogenesis.{js,wasm,data}` existen
con tamaños plausibles. En realidad el proyecto `graphics` había fallado
(`make: *** [Makefile:102: graphics] Error 2`).

**Diagnóstico:** el código de salida que reporta el harness de tareas es el
del ÚLTIMO comando de la cadena (`... ; echo EXIT=$?; tail log` → exit de
`tail` = 0). Y los artefactos listados eran los del spike 08 (link previo,
mtime viejo), no productos de este build.

**Causa raíz:** dos inferencias inválidas juntas: éxito por exit code de
una cadena compuesta, y éxito por existencia de artefactos en un directorio
de build reutilizado.

**Fix:** de proceso — imprimir `BUILD_EXIT=$?` inmediatamente tras el
`make`, contar `grep -c "error"` sobre el log, y comprobar frescura
(tamaño/mtime) antes de creer en un artefacto.

**Lección:** es el espejo del "exit 1 por `grep -c` en cero" del spike 08:
el exit code hay que capturarlo en el punto exacto, y un `.wasm` presente
no dice quién lo produjo. En builds incrementales sobre directorios vivos,
la existencia no es evidencia.

---

## Problema 2 — El `ftconfig.h` de Fedora es un wrapper biarch

**Síntoma:** primer intento real de compilar el set de fuentes con
FreeType (`Font.cpp`, `FontManager.cpp`, `Renderer.cpp`, `efreetype.cpp`):

```
../../native-sysroot/usr/include/freetype2/freetype/config/ftconfig.h:4:10:
fatal error: 'bits/wordsize.h' file not found
```

**Diagnóstico:** el `ftconfig.h` del RPM `freetype-devel` de Fedora no es
el de upstream: es un wrapper multilib que hace
`#include <bits/wordsize.h>` (header exclusivo de glibc) y despacha según
`__WORDSIZE` a `ftconfig-32.h` o `ftconfig-64.h`. Bajo musl/Emscripten no
existe `bits/wordsize.h`; y además el RPM x86_64 **ni siquiera trae**
`ftconfig-32.h`, así que un shim de `__WORDSIZE 32` tampoco habría bastado.

**Causa raíz:** headers "de sistema" con parches de distro no portables.
El `ftconfig-64.h` real resulta ser el ftconfig UNIX genérico de upstream
(deduce todos los tamaños vía `limits.h` / `integer-types.h`), correcto
también para wasm32 — el sufijo "-64" es solo empaquetado.

**Fix:** shim de UN archivo:
`wasm-libs/ft-include/freetype/config/ftconfig.h` hace
`#include <freetype/config/ftconfig-64.h>` directamente. En
`emscripten5.lua`, `extern_lib_defs.freetype` pone `ft-include` ANTES del
`freetype2` del sysroot en `externalincludedirs`, de modo que el shim gana
la búsqueda de `<freetype/config/ftconfig.h>` y todo lo demás cae al
sysroot.

**Lección:** antes de asumir que "headers = portables", mirar qué incluyen:
un RPM puede haberlos reescrito. Un shim que gana el orden de búsqueda de
includes es menos invasivo que copiar/parchear el árbol de headers (el
sysroot lo regenera `rebuild-native-env.sh` y no debe modificarse).

---

## Problema 3 — `FT_EXPORT_DEF` no existe para código de usuario

**Síntoma:** con los headers ya resueltos, `efreetype.cpp` no compila:

```
error: unknown type name 'FT_EXPORT_DEF'
```

**Diagnóstico:** `FT_EXPORT_DEF` es una macro **interna del build de
FreeType** (visibilidad al compilar la librería); los headers públicos solo
definen `FT_EXPORT` para las declaraciones.

**Fix:** firmas planas (`FT_Error FT_Init_FreeType(FT_Library*)`, etc.)
dentro de `extern "C"`. Los headers reales ya fijan linkage y tipos; el
compilador valida las firmas contra las declaraciones igualmente.

**Lección:** para stubear una C-API, basta reproducir las firmas públicas —
no imitar la maquinaria de macros con la que la librería se compila a sí
misma.

---

## Problema 4 — `UNUSED(param)` no expande en el entry point (menor)

**Síntoma:** `main_wasm_visual.cpp`: `error: unknown type name 'frustum'`
en `EnumerateObjects(const CFrustum& UNUSED(frustum), ...)`, y en cascada
`LiteScene` queda abstracta.

**Diagnóstico:** la macro de parámetro no usado del árbol no estaba
activa/visible en ese TU (el ejecutable principal compila sin PCH,
`no_pch=1`). No se investigó más: el sidestep estándar es más barato que la
arqueología.

**Fix:** parámetro sin nombre (`const CFrustum&`), C++ estándar.

**Lección:** en TUs fuera del set con PCH, preferir el lenguaje a las
macros de conveniencia del árbol.

---

## Problema 5 — Crash al registrar hooks de config: el hook `gpuskinning`

**Síntoma:** en Chrome, tras `SPIKE: GL device created` y
`WARNING: Unknown render path`, el arranque muere:

```
Uncaught RuntimeError: memory access out of bounds
```

sin más contexto (la captura `CONSOLE` de Chrome headless trunca los
stacks).

**Diagnóstico (método, reutilizable):**
1. Relink con `--profiling-funcs` — es flag **solo de link** (los nombres
   salen de las symtabs de los objetos), así que no recompila nada y el
   stack wasm pasa de índices numéricos a nombres demangleados.
2. Hook en el harness `index.html`: `window.addEventListener('error', ...)`
   (+ `unhandledrejection`) volcando `e.error.stack` al `<div id=log>`, y
   captura con `--dump-dom` en vez de fiarse de la consola.

Stack resultante: `CRenderingOptions::ReadConfigAndSetupHooks()::$_17` ←
`CConfigDB::RegisterHookAndCall` ← `ReplayStartGame`.

**Causa raíz:** el hook `"gpuskinning"` es el ÚNICO de
`ReadConfigAndSetupHooks` que derreferencia
`g_VideoMode.GetBackendDevice()` **sin null-check** (los demás están
guardados con `CRenderer::IsInitialised()`). `RegisterHookAndCall` ejecuta
el hook EN EL REGISTRO. En el arranque stock, CVideoMode ya posee el device
en ese punto; el spike crea el device a mano (patrón del spike 07) y
CVideoMode no sabe de él → deref de null.

**Fix:** parche `0023` — bajo `OS_EMSCRIPTEN`, si no hay device en
CVideoMode: `m_GPUSkinning = false` y return.

**Lección:** todo hook que se ejecuta al registrarse hereda las
precondiciones del orden de arranque stock. Y el combo
`--profiling-funcs` + hook de errores en el DOM + `--dump-dom` convierte
"out of bounds" anónimos en un nombre de función en un ciclo de link.

---

## Problema 6 — Recursión infinita en `LoadAlphaMap` (bug latente upstream)

**Síntoma:** miles de líneas `ERROR: Failed to load alphamap: standard` y
después:

```
RuntimeError: memory access out of bounds
  at ...basic_ostream...sentry... ← CLogger::WriteError
  ← CTerrainTextureManager::LoadAlphaMap ← CTerrainTextureManager::LoadAlphaMap ← ...
```

(stack overflow: la propia escritura del error revienta la pila).

**Diagnóstico:** el frame repetido de `LoadAlphaMap` en el stack lo dice
todo. En el camino de fallo:

```cpp
const VfsPath standard("standard");
if (path != standard)          // path = "art/textures/terrain/alphamaps/standard"
    return LoadAlphaMap(standard);
```

`path` es la ruta COMPLETA — nunca es igual a `"standard"` — así que cuando
el que falla es el propio set standard, se llama a sí misma para siempre.

**Causa raíz:** bug latente upstream: la comparación debía ser contra
`alphaMapType`. Nunca se dispara en una instalación normal porque los
alphamaps siempre existen; aquí fallaban porque eran **pointers Git LFS de
129 bytes** — el archivo existe y se carga, pero el decode PNG falla. Un
modo de fallo que upstream jamás ejercita.

**Fix (doble):**
1. Parche `0024`: comparar `alphaMapType != standard` (guardado con
   `OS_EMSCRIPTEN` para mantener `main` byte-idéntico; candidato genuino a
   reporte upstream).
2. Defensa en el entry point: sonda `AlphamapsUsable()` (carga y DECODIFICA
   `blendcircle.png`); sin ella no se someten patches, porque una entrada
   cuyo alphamap falló guarda un iterador `end()` que el blend pass
   derreferenciaría.

**Lección:** los pointers LFS crean una clase nueva de fallo — "existe,
carga, no decodifica" — que recorre ramas de error nunca probadas. Y toda
sonda de disponibilidad debe probar el decode, no solo la existencia.

---

## Problema 7 — `null function` en el primer frame: WebGL no mapea buffers

**Síntoma:** con CRenderer vivo y el juego arrancado, el primer frame
muere:

```
RuntimeError: null function
  at UploadDynamicBufferRegionImpl ← CDeviceCommandContext::UploadBuffer
  ← VertexArray::UploadIfNeeded ← OverlayRenderer::Upload ← CSceneRenderer::PrepareSubmissions
```

**Primer intento (fallido) y por qué:** `-sFULL_ES3=1` — la "reserva
FULL_ES3" que dejó anotada el spike 07. NO arregla nada: FULL_ES3 emula
`glMapBufferRange` (la API GLES3), pero este camino usa el
`glMapBufferARB(GL_WRITE_ONLY)` clásico de escritorio, que no es ni GLES3.
GLAD lo resuelve a puntero nulo (WebGL no tiene mapeo de buffers de ningún
tipo) y la llamada por puntero nulo es el trap.

**Causa raíz:** el camino de buffers DINÁMICOS del backend GL
(`UploadDynamicBufferRegionImpl`) mapea; el spike 07 lo esquivó a propósito
usando buffers no-DYNAMIC en su render manual, así que esta es la primera
vez que el camino se ejecuta bajo WASM. CRenderer lo usa para overlays,
y lo usaría para modelos.

**Fix:** parche `0025` — bajo `OS_EMSCRIPTEN`, staging en memoria +
`glBufferSubData`, conservando el `glBufferData(nullptr)` que huerfaniza el
VBO. Cubre cualquier buffer dinámico futuro. `FULL_ES3` revertido
(innecesario: sin mapeo no hay nada que emular).

**Lección:** ante un `null function` en GL+wasm, identificar QUÉ función
llama el código fuente (no adivinar por el nombre del setting de
Emscripten): el fix correcto era de 8 líneas en el backend, no un flag de
emulación que además no aplicaba.

---

## Problema 8 — El oráculo nativo no puede generar el cache de texturas

**Síntoma:** el plan A de la fase C era generar los `.cached.dds` con el
binario nativo en modo archive-builder (`pyrogenesis -archivebuild` sobre
un mini-mod; usa el backend Dummy, sin GL). La corrida asserta:

```
ArchiveBuilder.cpp(114): Assertion failed: "ret == INFO::OK"
GetFileInfo: failed to get file info for ''
```

(con gdb auto-adjuntado por el manejador de errores de 0 A.D.), y el zip
resultante no contiene ningún `.cached.dds`.

**Diagnóstico:** `strings` sobre el binario contiene
`Failed to convert texture "%s" (NVTT not available)` — ese string solo se
compila en la rama `#else // CONFIG2_NVTT`. Confirmación:
`rebuild-native-env.sh` construye el entorno nativo con `--without-nvtt`
(flag calibrado del spike 09). El oráculo NO PUEDE convertir texturas:
`ConvertTexture` devuelve false, nunca se escribe el cache, y el
ArchiveBuilder asserta al buscar el resultado.

**Causa raíz:** planificar sobre "el camino stock" sin verificar que el
binario disponible tenga la capacidad compilada. Rebuildear el oráculo con
NVTT quedó descartado: es el binario de referencia de los goldens y no se
toca.

**Fix:** encoder alternativo — **ImageMagick** (stock en Fedora, delegate
DDS `rw+`):

```sh
magick in.png -define dds:compression=dxt1 -define dds:mipmaps=12 out.png.cached.dds
```

produce un DDS estándar (verificado por header: fourcc `DXT1`, 2048×2048,
mipmapcount 12, 2.8 MB), que el motor decodifica por el MISMO camino de
runtime que un cache de NVTT: hit de archive-cache en `CCacheLoader` →
`tex_dds` → subida BC1 (o descompresión S3TC software si faltara la
extensión). `gen_terrain_cache.sh` quedó reescrito sobre esto.

**Lección:** el `CCacheLoader` solo exige un DDS válido en la ruta
`<fuente>.cached.dds` — no le importa quién lo codificó. Y antes de apoyar
un plan en un binario, verificar sus capacidades (`strings` es suficiente
para flags de features).

---

## Resumen

| # | Problema | Clase | Coste aprox. |
|---|---|---|---|
| 1 | "Build OK" con exit de `tail` y artefactos stale | Proceso/verificación | menor |
| 2 | `ftconfig.h` biarch de Fedora (bits/wordsize.h) | Header de distro no portable | 1 ciclo de build |
| 3 | `FT_EXPORT_DEF` inexistente para usuarios | Macro interna de FreeType | 1 ciclo de build |
| 4 | `UNUSED()` no expande sin PCH | Macro de conveniencia | menor |
| 5 | Hook `gpuskinning` deref device nulo | Precondición de arranque stock | 2 ciclos (diagnóstico de stack) |
| 6 | Recursión infinita `LoadAlphaMap` | Bug latente upstream + pointers LFS | 1 ciclo |
| 7 | `glMapBuffer` → puntero nulo de GLAD | WebGL sin mapeo; falso fix FULL_ES3 | 2 ciclos (uno por FULL_ES3) |
| 8 | Oráculo nativo sin NVTT | Capacidad no verificada del binario | 1 corrida + rediseño del script |

Los shaders del terreno (`terrain_base` + blend, efecto XML completo +
GLSL preprocesado por el camino `CONFIG2_GLES`), el composite de alphamaps
y la decodificación/subida de los DDS funcionaron **al primer intento** una
vez resueltos los 8 puntos: la fricción del spike fue de bordes (headers de
distro, precondiciones de arranque, capacidades de binarios), no del
pipeline de render en sí.
