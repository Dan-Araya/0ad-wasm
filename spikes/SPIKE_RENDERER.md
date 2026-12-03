# Spike 07 — ¿El backend OpenGL de 0 A.D. renderiza sobre WebGL2?

**Fecha:** 2026-07-12
**Pregunta:** ¿puede el backend OpenGL del motor (`renderer/backend/gl/`)
inicializar un contexto WebGL2 vía Emscripten, compilar sus shaders y
renderizar algo (terreno con textura procedural, sin arte real)?

## Veredicto: GO

El terreno del mapa random generado por la simulación (mainland, el mismo
replay determinista de la fase headless) se renderiza en un canvas WebGL2,
con relieve visible y textura checkerboard procedural, usando **el backend GL
real del motor sin modificaciones funcionales**: `CDevice`, `CSwapChain`,
`CShaderProgram` (pipeline XML completo con preprocesador y validación
RelaxNG), `CDeviceCommandContext`, buffers y texturas. La simulación avanza
turnos en paralelo bajo `emscripten_set_main_loop` y sigue siendo
bit-exacta (200/200 hashes golden en Node).


Log del navegador (Chrome headless, SwiftShader):

```
SPIKE: GL device created: WebKit WebKit WebGL | OpenGL ES 3.0 (WebGL 2.0 (OpenGL ES 3.0 Chromium))
SPIKE: shader compiled and linked OK
SPIKE: terrain 129x129 vertices, mesh grid 129x129 (step 1)
SPIKE: renderer initialized (98304 indices)
SPIKE: first frame presented
Turn 50 done (hashes ok so far: 0)        ← commands.txt no lleva líneas hash; ver §4
```

Total de fricción real: **1 error de compilación** (bit-rot del camino GLES
upstream) y **2 símbolos ausentes del link** (archivos que el build headless
nunca compiló). Nada conceptual: la arquitectura del backend mapea
directamente a WebGL2.

---

## 1. Estado inicial (reconocimiento)

Qué estaba compilado/excluido antes del spike:

- **Compilado headless** (`build_engine.sh`): `maths lib ps simulation2
  scriptinterface network i18n tinygettext` completos + ~40 archivos sueltos
  de `graphics/` (Terrain, MapGenerator, managers que exigen los componentes
  registrados) + `renderer/TerrainOverlay.cpp` y
  `renderer/RenderingOptions.cpp` (solo porque CCmpPathfinder/CCmpUnitRenderer
  los referencian). `lib/ogl.cpp` estaba en la lista pero **fallaba en
  silencio** (falta `-I third_party/glad/include`), y no se linkeaba.
- **Excluido**: todo `renderer/` restante, `renderer/backend/*` completo,
  `gui/`, audio, lobby, atlas. `wasm-libs/stubs/PlatformStubs.cpp` aporta
  solo `g_GUI = nullptr`, `g_AtlasGameLoop`, `g_SoundManager`.
- **CRenderer** (renderer/Renderer.cpp): no compilado. Contiene
  `CFontManager fontManager` **por valor** (Renderer.cpp:356) →
  instanciar CRenderer arrastra FreeType. Ver §6 (riesgo FreeType).

## 2. Cómo se obtiene el contexto (y cómo mapea a WebGL2)

Ruta nativa del motor: `SDL_CreateWindow(SDL_WINDOW_OPENGL)` →
`SDL_GL_CreateContext` → `ogl_Init(SDL_GL_GetProcAddress)` que carga
punteros con **glad**. El backend ya tiene un camino `CONFIG2_GLES`
(heredado de Android, algo oxidado) que:

- usa `gladLoadGLES2()` en vez de `gladLoadGL()`/GLX/EGL (lib/ogl.cpp:426);
- evita por completo el bloque X11/Wayland/`SDL_syswm` de Device.cpp;
- reescribe los shaders de escritorio a GLSL ES (ver §3).

Eso mapea 1:1 a Emscripten **sin tocar el motor**: el SDL2 del port crea el
contexto WebGL sobre el canvas, y con atributos
`SDL_GL_CONTEXT_PROFILE_ES` + versión 3.0 (+ link con
`-sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2`) el contexto es **WebGL2 =
GLES 3.0**. `SDL_GL_GetProcAddress` resuelve los punteros para glad.

Detalle importante: el check fatal de capacidades de `CDevice::Create`
(exige GL 2.0 + `GL_ARB_vertex_buffer_object` + framebuffer objects, que no
existen como extensiones en WebGL) **pasa** porque `ogl_HaveExtension`
tiene una tabla "implemented in core" — con un contexto ES 3.0
(`ogl_HaveVersion(3,0)` = true) los ARB/EXT requeridos se dan por core.
Con un contexto ES 2.0 (WebGL1) `GL_EXT_framebuffer_object` NO se
consideraría core y el device abortaría: **WebGL2 no es opcional, es el
mínimo**.

## 3. Compatibilidad de shaders

- Los shaders GLSL del repo declaran `#version 110`/`120` (escritorio).
- Bajo `CONFIG2_GLES`, `backend/gl/ShaderProgram.cpp:340` los reescribe a
  `#version 100` + `precision highp float;` — GLSL ES 1.00, que **WebGL2
  acepta** (un contexto WebGL2 admite ES 1.00 y ES 3.00).
- El pipeline completo funcionó tal cual en el primer intento: XML de
  programa (`shaders/glsl/debug_overlay.xml`) → validación RelaxNG
  (`program.rng`, registrada a mano porque no usamos ShaderManager) →
  preprocesador ogre3d (`STAGE_VERTEX`/`STAGE_FRAGMENT`, `DEBUG_TEXTURED`)
  → compile + link GLSL ES → bindings de atributos/uniforms.
- Reserva: esto valida el **nivel GLES2** de los shaders (`solid`,
  `debug_overlay`, `terrain_*` básicos…). Los efectos que exijan
  características ES 3.00 reales (MRT, texture arrays, instancing con VAO…)
  necesitarán o el rewrite `#version 300 es` o quedarse en el subconjunto
  1.00. No se probó en este spike.

## 4. Qué se construyó

Todo el código de motor vive commiteado en `wasm-port` (guards permanentes,
serie regenerada en `0ad-patches/`, ahora 15 parches):

- **`source/main_wasm_visual.cpp`** (commit 0015, guard `OS_EMSCRIPTEN`):
  entry point del spike. Replica la ruta replay de `main_wasm.cpp` pero
  parsea `commands.txt` **un turno por frame** dentro de
  `emscripten_set_main_loop` (el estado vive en heap; `main()` retorna y el
  runtime sigue vivo). Tras el `start`, levanta SDL + `GL::CDevice` +
  swapchain + shader `debug_overlay` (con `DEBUG_TEXTURED`) y dibuja la
  malla del `CTerrain` generado (posiciones como stream `pos` y también
  como `uv0`: el shader samplea con `a_uv0.xz`, o sea XZ del mundo) con un
  checkerboard 8×8 `REPEAT` subido por `UploadTexture`. Índices u16 (el
  backend dibuja con `GL_UNSIGNED_SHORT`); la malla se decima si el mapa
  supera 65535 vértices. Flag `-norender` para correrlo en Node.
  **No usa CRenderer** (ver §6).
- **Commit 0014**: fix de compilación GLES en `backend/gl/Device.cpp`
  (`GLAD_GL_ARB_texture_float` solo existe en el glad de escritorio).
- **`wasm-libs/build_visual.sh`** (repo wrapper): compila 18 archivos con
  `-DCONFIG2_GLES=1` (los 9 de `backend/gl/` + backend común + `lib/ogl.cpp`
  + glad gles2 + preprocesador + `graphics/Color.cpp` + el entry point) en
  `obj-visual/`, y linkea con `obj-full/` intacto (menos `main_wasm.o`).
  Salida: `wasm-libs/build-visual/pyrogenesis.{js,wasm,data}` + index.html.
  **No toca nada del build headless.**
- **`wasm-libs/visual/index.html`**: página mínima con `<canvas id="canvas">`
  y consola de log en el DOM.

Lanzamiento:

```sh
bash wasm-libs/build_visual.sh
cd wasm-libs/build-visual && python3 -m http.server 8080
# abrir http://localhost:8080/  (file:// no sirve: fetch de .wasm/.data)
```

Réplica sin navegador (headless, con captura), útil en CI:

```sh
google-chrome --headless=new --disable-gpu --enable-unsafe-swiftshader \
  --window-size=1060,1200 --virtual-time-budget=90000 \
  --screenshot=shot.png http://localhost:8080/
```

## 5. Main loop asíncrono y determinismo (riesgo independiente, Paso 3)

Verificado por separado del renderer, en Node con `-norender`:

```sh
cd wasm-libs/build-visual
node pyrogenesis.js -replay=verify_commands.txt -norender
# → Replay complete: 200 hashes ok, 0 mismatches   (goldens nativos congelados)
```

**La conversión a `emscripten_set_main_loop` no altera la simulación:
200/200 hashes full idénticos al golden nativo.** En el navegador el
contador de hashes marca 0 simplemente porque `commands.txt` (el replay
original) no lleva líneas `hash`; `verify_commands.txt` (goldens
incrustados) es el que las lleva y es el que se usó para la verificación.

Nota: el `start` (generación del mapa random + init de 2 IAs petra, ~7 s de
CPU) ocurre dentro de un único frame y congela la pestaña ese tiempo. Para
la fase visible real hará falta trocearlo (el motor ya tiene
`PS::Loader` progresivo pensado para esto).

## 6. Riesgo FreeType / GUI / texto — confirmado, y evitado

Confirmado en el reconocimiento: `CRenderer` posee un `CFontManager` por
valor, y `graphics/FontManager.cpp` + `graphics/Font.cpp` usan FreeType
directamente. **Habilitar CRenderer arrastra FreeType al link** (habría que
cross-compilar freetype2 para wasm32 o stubear CFontManager). GUI no entra
por el renderer (g_GUI sigue stubeado a null), pero texto sí.

Decisión del spike: no instanciar CRenderer; hablar directo con el backend
(`IDevice`/`IDeviceCommandContext`), que es exactamente la capa que la
pregunta de feasibility necesitaba validar. Para la fase "terreno real"
(TerrainRenderer/PatchRData con texturas de verdad) habrá que decidir:
compilar freetype-wasm32 (mecánico, ~1 lib más como libxml2) o stubear
CFontManager tras un guard.

## 7. Problemas encontrados (bitácora corta)

| # | Síntoma | Causa raíz | Fix |
|---|---|---|---|
| 1 | `Device.cpp:923: use of undeclared identifier 'GLAD_GL_ARB_texture_float'` con `CONFIG2_GLES=1` | Bit-rot del camino GLES upstream: ese identificador solo lo genera el glad de escritorio (`glad/gl.h`), no `glad/gles2.h`. Upstream no compila GLES desde la migración a glad | Guard `#if !CONFIG2_GLES` en los 2 checks de formatos float (commit 0014, candidato a upstream) |
| 2 | Navegador: `Aborted(missing function: _Z8ogl_InitPFPvPKcE)` tras crear la ventana | `lib/ogl.cpp` nunca se compiló en el build headless (fallaba en silencio por el include de glad; `-sERROR_ON_UNDEFINED_SYMBOLS=0` pospuso el error al runtime) | Añadirlo al set visual con `-DCONFIG2_GLES=1` |
| 3 | `Aborted(missing function: _ZNK6CColoreqERKS_)` (`CColor::operator==`) | `graphics/Color.cpp` no está en el set headless; lo usa el pipeline state del backend | Añadirlo al set visual |
| 4 | En Node, `ReferenceError: screen is not defined` al iniciar el renderer | `SDL_CreateWindow` de Emscripten consulta `screen` (solo existe en navegador) | Flag `-norender` (además valida el Paso 3 aislado del Paso 4) |

Detalles que evitaron problemas (para la fase siguiente):

- `-sERROR_ON_UNDEFINED_SYMBOLS=0` convierte errores de link en aborts de
  runtime con síntoma críptico (#2, #3). Cuando el set de archivos se
  estabilice conviene quitarlo.
- El validador RelaxNG de shaders (`USE_SHADER_XML_VALIDATION`) lo registra
  normalmente ShaderManager; al puentearlo hay que llamar
  `g_Xeromyces.AddValidator(g_VFS, "shader", "shaders/program.rng")` a mano.
- Los buffers no-DYNAMIC suben con `glBufferSubData` (bien en WebGL); los
  DYNAMIC usan `glMapBufferARB`, que **no existe en WebGL2** — cuando entre
  `CVertexBuffer`/rutas dinámicas hará falta `-sFULL_ES3=1` (emulación) o
  un camino `glBufferSubData` guardado.
- Los shaders `mod` (solid, debug_overlay, terrain_*) ya están en el
  `.data` preloadeado — no hizo falta añadir ni un asset.

## 8. Estado del build manual

**Manejable en este spike, pero cerca del umbral.** Datos:

- El set visual son 18 compilaciones (~40 s en frío, x8) + link ~50 s.
  Iteración típica tras tocar el entry point: **~1,5 min**. Bien.
- El aislamiento `obj-visual/` (GLES) vs `obj-full/` (headless, intacto)
  evitó por completo la danza de `rm` y el riesgo de ODR entre objetos
  compilados con y sin `CONFIG2_GLES`. Cero incidentes de objetos stale.
- PERO: los problemas #2 y #3 son exactamente la clase de fallo que produce
  un build de lista-de-archivos-a-mano, y cada uno costó un ciclo
  compilar+linkear+navegador (~4 min). Con 2 archivos fue barato; la fase
  "terreno real" necesita `renderer/` casi completo (VertexBuffer,
  ShaderManager, TextureManager, PatchRData, TimeManager, PostprocManager…),
  decenas de archivos con dependencias en cascada, más FreeType. Ahí la
  lista manual + símbolos silenciados se convierte en el bloqueador.

**Recomendación:** antes de la fase "terreno con arte real", invertir en el
target `emscripten` de premake (`build/premake/premake5.lua` +
`sysdep_dirs`, ya listado como pendiente en BUILD_WASM.md), o al menos en
generar la lista de objetos desde dependencias reales y reactivar
`ERROR_ON_UNDEFINED_SYMBOLS`. Este spike no lo necesitó; el siguiente sí.

## 9. Regresión

Sin cambios en la simulación. Tras los 2 commits nuevos en `wasm-port`:

```
bash wasm-libs/verify.sh                          → REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501 → REGRESSION OK (501/501)
```

(El build headless ni se recompiló: `backend/gl` no entra en su link y
`main_wasm_visual.cpp` solo lo compila `build_visual.sh`.)

## 10. Veredicto detallado

**GO.** El pipeline OpenGL→WebGL2 funciona de punta a punta con el código
real del motor: contexto WebGL2 vía SDL2/Emscripten, loader glad GLES2,
checks de capacidades, compilación y link de shaders por el pipeline XML
completo, subida de buffers/texturas, draw con depth test y present. La
fricción encontrada fue de logística de build, no de compatibilidad.

Reservas (ninguna invalida el GO; son el trabajo de la fase siguiente):

1. Shaders validados a nivel GLSL ES 1.00; los efectos ES 3.00 quedan por
   probar (§3).
2. FreeType entra en cuanto se instancie CRenderer (§6): compilar
   freetype-wasm32 o stub.
3. Rutas de buffers DYNAMIC requieren `-sFULL_ES3=1` o guard (§7).
4. El build manual llegará a su límite con `renderer/` completo (§8):
   presupuestar el target premake+emscripten.
5. Carga bloqueante del `start` dentro de un frame (§5): usar el loader
   progresivo.

## Human Blockers

Decisiones/acciones que me corresponden a mí (Dan), no al código:

1. **Aprobar la inversión en build**: target `emscripten` en premake antes
   de la fase "terreno real" (estimo que es la próxima tarea grande; sin
   ella el ciclo de prueba/error del renderer completo será el cuello).
2. **Decidir la estrategia FreeType**: cross-compilar freetype2 a wasm32
   (una lib más estilo libxml2, la opción "de verdad") vs. stubear
   CFontManager bajo guard (más rápido, deuda técnica).
3. **Upstream**: el commit 0014 (guard `GLAD_GL_ARB_texture_float`) es un
   fix de compilación GLES genuino, candidato a PR upstream junto con los
   `%hs`/`psSetLogDir` ya anotados en BUILD_WASM.md.
4. Nada que instalar: no hizo falta emrun (basta `python3 -m http.server`)
   ni navegadores nuevos (Chrome del sistema, con
   `--enable-unsafe-swiftshader` solo para el modo headless de CI).
