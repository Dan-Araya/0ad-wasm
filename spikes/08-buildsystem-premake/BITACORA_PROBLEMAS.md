# Spike 08 — Bitácora de problemas (target Emscripten en Premake)

Problemas en orden de aparición durante el spike del sistema de build
(2026-07-12). Informe principal: `../SPIKE_BUILDSYSTEM.md`. Camino feliz:
`GUIA_REPRODUCIBILIDAD.md` (mismo directorio).

Contexto: partiendo del port headless verificado y del spike 07 (renderer),
el objetivo era que Premake generara makefiles con la lista real de archivos
y dependencias por header para el target WASM, coexistiendo con los scripts
manuales, sin contaminar la generación nativa (regla sagrada) y clavando los
goldens congelados (200/200 y 501/501).

Los problemas 1–2 son de **generación** (Premake emite un makefile
incorrecto); los 3–6 son de **compilación** (el set completo de archivos
ejercita combinaciones de preprocesador que las listas curadas jamás
compilaron); el 7 es una falsa alarma de verificación.

---

## Problema 1 — `links {}` con ruta absoluta parte el `.a` en `-L dir -lnombre`

**Síntoma:** el `pyrogenesis.make` generado contenía:

```
LIBS += ... -lsm_full.a -llibxml2.a
ALL_LDFLAGS += ... -L../../spikes/02-sm-compilacion -L../../wasm-libs/install/lib
```

`-lsm_full.a` haría que wasm-ld buscara `libsm_full.a.a` — y `sm_full.a`
ni siquiera lleva prefijo `lib`. El link habría fallado con "unable to
find library" (detectado por inspección del makefile, antes de linkear).

**Diagnóstico:** el toolset gcc de Premake normaliza las entradas de
`links` a pares `-L`/`-l`; un archive con nombre no convencional no es
expresable por ese canal.

**Causa raíz:** `links` está pensado para bibliotecas con convención de
nombres (`libfoo.a` → `-lfoo`); los artefactos preconstruidos del port
(`sm_full.a`, `libxml2.a` con ruta fija) no la cumplen.

**Fix:** pasar los `.a` por `linkoptions { path.getabsolute(...) }`
(passthrough literal). Quedan en `ALL_LDFLAGS`, *antes* de `$(LIBS)` con
los archives de los proyectos que los referencian — válido porque wasm-ld
(lld) resuelve archives sin la sensibilidad al orden izquierda-derecha del
GNU ld clásico.

**Lección:** en Premake, para archives de nombre no convencional el canal
fiable es `linkoptions`. Y siempre inspeccionar el makefile generado
(grep de `LIBS`/`ALL_LDFLAGS`) antes del primer link: cuesta segundos y
ahorra un ciclo entero.

---

## Problema 2 — Un `-s` pelado en `ALL_LDFLAGS` (tres iteraciones para aislarlo)

**Síntoma:**

```
ALL_LDFLAGS += $(LDFLAGS) -L../../0ad/binaries/system -s ~/sm_full.a ...
```

Para emcc, `-s` seguido de un argumento es el inicio de un setting
(`-s CLAVE=VALOR`): habría abortado el link intentando parsear la ruta de
`sm_full.a` como nombre de setting.

**Diagnóstico (por bisección):** primera hipótesis: `--strip-binaries`
(pone `symbols "Off"`) → se quitó la opción y el `-s` siguió. Segunda:
`symbols "Default"` en el módulo → siguió. Aislamiento empírico con un
workspace mínimo de 6 líneas fuera de 0 A.D.:

| `symbols` | link flags emitidos |
|---|---|
| *(sin llamar)* | `-s` |
| `"Default"` | `-s` |
| `"On"` | *(nada — añade `-g` al compilar)* |

**Causa raíz:** el toolset gcc de Premake **5.0.0-beta7** emite `-s`
(strip) al link salvo que `symbols` sea exactamente `"On"`. El build
nativo nunca lo vio porque `project_set_build_flags()` pone `symbols "On"`
por defecto.

**Fix:** `symbols "On"` + `buildoptions { "-g0" }` en
`emscripten_set_build_flags()`: sin `-s` al link, y el `-g0` (posterior en
la línea de compilación) neutraliza el `-g` del toolset — en clang gana el
último `-g*`. Resultado: objetos sin debug info, como los builds manuales.

**Lección:** no fiarse de la semántica de un campo de Premake entre
versiones: bisecar con un workspace mínimo aísla en un minuto lo que
adivinando costó dos regeneraciones. El par `-g … -g0` es un neutralizador
limpio cuando no se puede suprimir el flag de origen.

---

## Problema 3 — `struct sigevent` incompleto en `posix_aio.h` (4 objetos de lib/file)

**Síntoma:**

```
lib/posix/posix_aio.h:59:18: error: field has incomplete type 'struct sigevent'
note: ~/emscripten/cache/sysroot/include/time.h:109:8:
      forward declaration of 'sigevent'
```

en `archive_zip.o`, `io.o`, `real_directory.o`, `write_buffer.o`.

**Diagnóstico:** el `time.h` de musl solo *forward-declara*
`struct sigevent`; la definición completa vive en `signal.h`. El stub de
`aiocb` del parche 0009 (patrón Android/OpenBSD) lo usa como miembro por
valor.

**Causa raíz (por qué el build manual nunca lo vio):** los scripts pasan
`-I pch/engine` (y todos los demás dirs de pch) a **todos** los archivos:
cada TU resolvía `precompiled.h` al del proyecto engine, que arrastra
`signal.h` transitivamente antes de `posix_aio.h`. El workspace premake da
a `lowlevel` su **propio** include de pch (estructura nativa) y el
enmascaramiento desapareció.

**Fix:** `#include <signal.h>` bajo `OS_EMSCRIPTEN` en la rama del stub
(commit `0016`).

**Lección:** el "un solo set de includes para todo" del build manual
tapaba bugs de portabilidad latentes; los include-sets por proyecto los
sacan a la luz. Y un error en un *header* tumba N dependientes de golpe:
leer siempre el PRIMER error, no los 4 síntomas.

---

## Problema 4 — `ogl_Init`: no matching function en `backend/gl/Device.cpp`

**Síntoma:**

```
renderer/backend/gl/Device.cpp:280:3: error: no matching function for call to 'ogl_Init'
```

(headless, es decir `CONFIG2_GLES=0`, glad de escritorio).

**Diagnóstico:** bajo Emscripten los headers del port SDL2 no definen ni
`SDL_VIDEO_DRIVER_X11` ni `SDL_VIDEO_DRIVER_WAYLAND`, así que el
preprocesado de `Device.cpp` cae al `#else` que llama la variante de **1
argumento** — pero `ogl.h` declaraba la de **3** (`load, display,
subsystem`) por la condición `!OS_MACOSX && !CONFIG2_GLES`.

**Causa raíz:** nadie había compilado jamás `backend/gl` bajo Emscripten
con GL de escritorio: el build manual headless no lo compila, y el visual
lo compila con `CONFIG2_GLES=1` (donde la selección ya es de 1 argumento).
El set completo de premake ejercitó la combinación nueva.

**Fix:** Emscripten selecciona la variante solo-loader, como macOS y GLES:
`!OS_EMSCRIPTEN` en la condición del prototipo (`ogl.h`) y de la
definición (`ogl.cpp`) — commit `0017`. Los contextos WebGL vienen del
navegador, no de GLX/EGL: no existe display/subsystem que pasar.

**Lección:** compilar la lista *completa* explora combinaciones de
preprocesador inéditas; cada una es un fix chico, guardable y
potencialmente upstreameable — el mismo patrón que el P1 del spike 07.

---

## Problema 5 — `subsystem` sin declarar en el cuerpo de `ogl_Init` (segunda vuelta del P4)

**Síntoma:** con el fix del P4 aplicado, el rebuild incremental:

```
lib/ogl.cpp:399:63: error: use of undeclared identifier 'subsystem'
```

**Diagnóstico:** la línea
`const SDL_SYSWM_TYPE sysWMType = static_cast<SDL_SYSWM_TYPE>(subsystem);`
está bajo `# elif !OS_MACOSX` (dentro de `#if !CONFIG2_GLES`), **fuera**
de los guards `SDL_VIDEO_DRIVER_*` que yo asumí que cubrían todos los usos
del parámetro.

**Causa raíz:** cambié la firma condicional sin auditar el cuerpo completo
contra cada uso del parámetro eliminado.

**Fix:** `&& !OS_EMSCRIPTEN` también en ese `#elif` del cuerpo; bajo
Emscripten `ogl_Init` queda reducido a `gladLoadGL(loadFunc)`. Mismo
commit `0017`.

**Lección:** al cambiar una firma condicionada por preprocesador hay que
verificar el triple declaración/definición/cuerpo: grep del nombre de cada
parámetro suprimido ANTES de rebuildear. Costó un ciclo de build entero
por no hacerlo.

---

## Problema 6 — `no member named 'numbers' in namespace 'std'` en SoundGroup.cpp

**Síntoma:**

```
soundmanager/scripting/SoundGroup.cpp:127:78: error: no member named 'numbers' in namespace 'std'
```

**Diagnóstico:** el archivo SÍ incluye `<numbers>`… dentro del bloque
`#if CONFIG2_AUDIO`. Pero `std::numbers::pi_v<float>` se usa en el
constructor, que existe con audio deshabilitado (línea 127, fuera del
guard).

**Causa raíz:** con gcc/libstdc++ otro header arrastra `<numbers>`
transitivamente, así que el build nativo `--without-audio` nunca lo notó.
El libc++ de Emscripten no lo arrastra — es un verificador de higiene de
includes más estricto.

**Fix:** mover `#include <numbers>` fuera del guard (fix portable SIN
guard, candidato genuino a upstream — misma clase que el `%hs` del 0005).
Commit `0018`.

**Lección:** "compila en nativo" ≠ "los includes están bien". Cada
libc/stdlib nueva que ve el código encuentra bugs de include reales.

---

## Problema 7 — El build visual "falló" con exit 1 (falsa alarma del harness de monitoreo)

**Síntoma:** el job en background del build visual terminó reportado como
`failed (exit code 1)`… con **cero** errores de compilación en el log y
los artefactos `bin/pyrogenesis.{js,wasm,data}` presentes.

**Diagnóstico:** la cadena de monitoreo era
`emmake make … ; echo "exit=$?" ; grep -c "error:" log`. El build salió 0
(quedó registrado en el propio output: `visual make exit=0`), pero
`grep -c` **sale con código 1 cuando la cuenta es 0** — y el harness
reporta el exit del último comando.

**Causa raíz:** usar un contador-de-errores felizmente vacío como último
comando de la cadena. Ausencia de matches ≠ fallo — la inversa exacta de
la falsa alarma P5 del spike 07 ("ausencia de check ≠ check en verde").

**Fix (de método, no de código):** el predicado de éxito debe ser
explícito (el `exit=` del make + existencia de artefactos), y todo grep
contador que pueda dar 0 legítimamente lleva `|| true` o no va al final.

**Lección:** en cadenas de verificación scripteadas, decidir SIEMPRE qué
comando define el veredicto. Un exit code heredado por accidente fabrica
tanto falsos rojos (aquí) como falsos verdes (spike 06, pipes que tragan
errores).

---

## Resumen

| # | Problema | Clase | Coste aprox. |
|---|---|---|---|
| 1 | `links` parte `sm_full.a` en `-L`/`-l` | Generación (canal equivocado de Premake) | inspección, ~0 |
| 2 | `-s` pelado del toolset gcc beta7 | Generación (semántica de `symbols`) | 2 regeneraciones + test mínimo |
| 3 | `sigevent` incompleto (musl `time.h`) | Compilación (include-set por proyecto destapó bug latente) | 1 ciclo de build |
| 4 | Prototipo de `ogl_Init` de 3 args | Compilación (combinación de preprocesador inédita) | 1 ciclo de build |
| 5 | `subsystem` huérfano en el cuerpo | Secuela del 4 (auditoría incompleta) | 1 ciclo de build |
| 6 | `<numbers>` dentro del guard de audio | Compilación (libc++ estricto; fix upstreameable) | mismo ciclo que 3–4 |
| 7 | Exit 1 con build verde | Falsa alarma (harness de conteo) | menor |

De ~700 archivos compilados por primera vez bajo este esquema, solo hubo
**tres clases reales de error de código** (3–4/5–6), todas chicas,
guardadas y verificadas contra los goldens (200/200 y 501/501 tras los
fixes). Ningún problema fue conceptual: el diseño (opción `--emscripten` +
overrides de `extern_lib_defs` + `emmake`) funcionó a la primera; la
fricción fue semántica fina de Premake beta7 y bugs de include latentes
que el build manual tenía tapados.
