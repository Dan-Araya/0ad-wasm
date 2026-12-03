# Spike 07 — Bitácora de problemas (renderer sobre WebGL2)

Problemas en orden de aparición durante el spike del renderer
(2026-07-12). Informe principal: `../SPIKE_RENDERER.md`. Guía del camino
feliz: `GUIA_REPRODUCIBILIDAD.md` (mismo directorio).

Contexto: partiendo del port headless verificado (fase 1 + migración a
`wasm-port`), el objetivo era que `renderer/backend/gl/` inicializara un
contexto WebGL2, compilara sus shaders y renderizara el terreno del replay
con una textura procedural. Sin CRenderer, sin arte, sin GUI.

---

## Problema 1 — El backend GL no compila con `CONFIG2_GLES=1`

**Síntoma:**

```
renderer/backend/gl/Device.cpp:923:74: error: use of undeclared identifier
'GLAD_GL_ARB_texture_float'
```

en la primera compilación del set visual (y una segunda ocurrencia idéntica
en `IsFramebufferFormatSupported`).

**Diagnóstico:** `GLAD_GL_ARB_texture_float` es un flag de extensión que
solo genera el loader glad de **escritorio** (`glad/gl.h`). Bajo
`CONFIG2_GLES` el header es `glad/gles2.h` (vía
`lib/external_libraries/opengles2_wrapper.h`) y ese identificador no
existe.

**Causa raíz:** bit-rot del camino GLES upstream. El soporte
`CONFIG2_GLES` es herencia de Android y nadie lo compila desde la
migración del motor a glad: los checks de formatos float
(`R16G16B16A16_SFLOAT` / `R32G32B32A32_SFLOAT`) se escribieron después,
solo contra el loader de escritorio.

**Fix:** guard `#if !CONFIG2_GLES` en ambos checks, reportando esos
formatos como no soportados bajo GLES (equivale al comportamiento
pre-glad). Commit `0014-Guard-GLAD_GL_ARB_texture_float-for-GLES-builds`
en `wasm-port`. Candidato genuino a PR upstream.

**Lección:** el camino `CONFIG2_GLES` NO se compila en CI upstream — hay
que esperar más bit-rot de este estilo al habilitar más archivos del
renderer. La buena noticia: fue el ÚNICO error de compilación de los 18
archivos del set visual; cada fix de esta clase es pequeño, guardable y
upstreameable.

---

## Problema 2 — Abort en runtime: `missing function: _Z8ogl_InitPFPvPKcE`

**Síntoma:** en el navegador, el juego arranca, genera el mapa, imprime
`Game started; terrain is available` y aborta:

```
Aborted(missing function: _Z8ogl_InitPFPvPKcE)
```

**Diagnóstico:** `c++filt` sobre el símbolo → `ogl_Init(void* (*)(char
const*))`, la variante de un argumento (la de `CONFIG2_GLES`). Es decir:
`lib/ogl.cpp` no estaba en el link.

**Causa raíz (doble ocultamiento):**
1. `lib/` se compila entero en el build headless, pero `lib/ogl.cpp`
   **fallaba en silencio** desde siempre (necesita
   `-I third_party/glad/include`, que el build headless no pasa). El
   `|| true` de la fase de compilación paralela lo toleraba y el archivo
   nunca llegó a `obj-full/`.
2. `-sERROR_ON_UNDEFINED_SYMBOLS=0` (necesario en el headless por los
   módulos GUI/audio excluidos) convirtió lo que debía ser un error de
   link en un stub JS que aborta en runtime, con el juego ya corriendo.

**Fix:** añadir `lib/ogl.cpp` a `VISUAL_SOURCES` en `build_visual.sh`
(compilado con `-DCONFIG2_GLES=1` usa `gladLoadGLES2` y la firma de un
argumento, exactamente la que llama `Device.cpp` en su rama `#else`).

**Lección:** con `ERROR_ON_UNDEFINED_SYMBOLS=0`, todo símbolo olvidado es
un abort críptico en runtime en vez de un error de link legible. Ante un
`missing function`, demanglear con `c++filt` identifica el archivo
faltante en segundos. Cuando el set de archivos del renderer se
estabilice, conviene reactivar el error de link (ver §8 del informe).

---

## Problema 3 — Abort en runtime: `missing function: _ZNK6CColoreqERKS_`

**Síntoma:** mismo patrón que el problema 2, un paso más adelante (tras
crear el device GL con éxito):

```
SPIKE: GL device created: WebKit WebKit WebGL | OpenGL ES 3.0 (WebGL 2.0 ...)
Aborted(missing function: _ZNK6CColoreqERKS_)
```

**Diagnóstico:** `c++filt` → `CColor::operator==(CColor const&) const`.
Lo usa el pipeline state del backend (comparación de blend color).
`graphics/Color.cpp` no está en el set headless (la lista de singles de
`graphics/` se armó para la simulación, no para render).

**Causa raíz:** la misma estructural del problema 2 — la lista manual de
archivos del build no conoce dependencias reales; cada símbolo nuevo del
renderer que caiga fuera de la lista repite este ciclo.

**Fix:** añadir `graphics/Color.cpp` a `VISUAL_SOURCES`.

**Lección:** dos incidencias del mismo mecanismo en un spike de 2 archivos
de fricción. La fase "terreno real" (renderer/ casi completo, decenas de
archivos) hará de esto el bloqueador si no se migra antes a un build con
dependencias reales (premake+emscripten). Registrado como recomendación
en el informe (§8) y como Human Blocker #1.

---

## Problema 4 — En Node: `ReferenceError: screen is not defined`

**Síntoma:** al probar el build visual en Node (para validar el loop
asíncrono sin navegador), crash al iniciar el renderer:

```
ReferenceError: screen is not defined
    at _emscripten_get_screen_size (...)
```

**Diagnóstico:** `SDL_CreateWindow` del port SDL2 de Emscripten consulta
el global `screen` del navegador. En Node no existe y no hay canvas — el
camino SDL/GL es intrínsecamente de navegador.

**Causa raíz:** intentar ejercitar los dos riesgos del spike (loop
asíncrono y renderer) en un entorno que solo puede expresar uno.

**Fix:** flag `-norender` en `main_wasm_visual.cpp`: replay bajo
`emscripten_set_main_loop` sin tocar SDL/GL, con salida limpia
(`emscripten_force_exit`, exit code 0/1 según mismatches) al agotar el
stream. Esto además separó limpiamente el Paso 3 del enunciado (loop
asíncrono como riesgo independiente) del Paso 4 (render).

**Lección:** cada riesgo en el entorno que puede expresarlo: Node valida
determinismo (comparable, scriptable, exit code), el navegador valida GL.
El flag quedó como herramienta permanente de regresión del loop visual.

---

## Problema 5 — "hashes ok so far: 0" en el navegador (falsa alarma)

**Síntoma:** el replay avanza turnos en el navegador pero el contador de
hashes verificados queda en 0. ¿Se rompió la verificación?

**Diagnóstico:** no. `assets/commands.txt` (el replay original del spike
03) **no lleva líneas `hash`** — los goldens nativos viven incrustados en
`verify_commands.txt` / `verify2_commands.txt`, generados por la
infraestructura de verify del spike 06.

**Causa raíz:** ausencia de check ≠ check en verde. El replay por defecto
no transporta el oráculo.

**Fix (de verificación, no de código):** correr la validación de
determinismo contra el replay con goldens:

```sh
node pyrogenesis.js -replay=verify_commands.txt -norender
# → Replay complete: 200 hashes ok, 0 mismatches
```

**Lección:** saber qué archivo transporta el oráculo antes de leer el
contador. En el navegador, `commands.txt` marcará siempre 0; el número
significativo sale de `verify_commands.txt` en Node (o de cargar ese
replay en el navegador).

---

## Resumen

| # | Problema | Clase | Coste aprox. |
|---|---|---|---|
| 1 | `GLAD_GL_ARB_texture_float` indefinido bajo GLES | Bit-rot upstream (compilación) | 1 ciclo de build |
| 2 | `ogl_Init` ausente del link → abort runtime | Lista manual + símbolos silenciados | 1 ciclo build+navegador |
| 3 | `CColor::operator==` ausente → abort runtime | Ídem | 1 ciclo build+navegador |
| 4 | `screen is not defined` en Node | Entorno equivocado para el riesgo | menor (flag `-norender`) |
| 5 | Contador de hashes en 0 | Falsa alarma: el replay no lleva oráculo | menor |

Ningún problema fue conceptual (contexto, shaders, geometría y texturas
funcionaron al primer intento una vez linkeado todo): la fricción completa
del spike fue logística de build más una falsa alarma de verificación.
