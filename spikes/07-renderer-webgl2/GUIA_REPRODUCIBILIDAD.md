# Spike 07 — Guía de reproducibilidad (renderer sobre WebGL2)

Camino feliz para reproducir el spike de punta a punta, con el porqué de
cada decisión y referencia al problema que evita (P1–P5 =
`BITACORA_PROBLEMAS.md` de este directorio; §N = secciones de
`../SPIKE_RENDERER.md`).

Resultado esperado al final: terreno del replay mainland renderizado con
checkerboard procedural en un canvas WebGL2, y determinismo intacto
(200/200 hashes golden bajo el loop asíncrono).

---

## 0. Prerrequisitos

Los de la fase headless, ya construidos y verificados (ver
`../../0ad/BUILD_WASM.md` en la rama `wasm-port` y
`../06-migracion-wasm-port/GUIA_REPRODUCIBILIDAD.md`):

- emsdk 4.0.10 en `~/emsdk`; Node.js 22.
- `spikes/02-sm-compilacion/sm_full.a` y `wasm-libs/install/lib/libxml2.a`.
- **`wasm-libs/obj-full/` poblado por `build_engine.sh`** — el build visual
  reutiliza esos objetos tal cual; si no existen, correr primero
  `bash wasm-libs/build_engine.sh`.
- Un Chrome/Chromium del sistema (solo para la verificación headless con
  captura; para uso interactivo vale cualquier navegador con WebGL2).
- Nada nuevo que instalar: no hace falta emrun (basta
  `python3 -m http.server`).

## 1. Código: rama `wasm-port` con los commits 0014 y 0015

```sh
cd 0ad && git checkout wasm-port   # debe incluir:
# 0014 Guard GLAD_GL_ARB_texture_float for GLES builds
# 0015 Add the WebAssembly visual spike entry point (main_wasm_visual.cpp)
```

(O reconstruir la rama desde upstream con `git am ../0ad-patches/*.patch`,
serie de 15 — ver `../../0ad-patches/README.md`.)

**Por qué 0014:** sin ese guard, `backend/gl/Device.cpp` no compila con
`CONFIG2_GLES=1` — evita **P1** (bit-rot GLES upstream: el identificador
`GLAD_GL_ARB_texture_float` solo existe en el glad de escritorio).

**Por qué 0015 es un archivo nuevo y no una modificación de
`main_wasm.cpp`:** el entry point headless es la referencia congelada de
la fase 1 y lo compila `build_engine.sh` incondicionalmente; un entry
point separado que solo compila el build visual garantiza que el headless
no cambia ni un byte (la puerta `verify.sh` sigue siendo válida sin
recompilar nada — regla del proyecto: no romper el headless).

## 2. Build visual: script y objetos SEPARADOS del headless

```sh
bash wasm-libs/build_visual.sh
# → wasm-libs/build-visual/pyrogenesis.{js,wasm,data} + index.html
```

Decisiones de diseño del script, y qué evita cada una:

- **`obj-visual/` separado de `obj-full/`** (no un flag sobre el build
  headless). Evita dos cosas a la vez:
  1. La danza de `rm` del build incremental por existencia (Trap #7 del
     spike 05): cambiar flags globales exigiría wipe de `obj-full/`
     (~rebuild completo) en cada iteración.
  2. Mezcla ODR de objetos compilados con y sin `CONFIG2_GLES`: el define
     cambia headers (`lib/ogl.h`, backend GL). Es seguro compilarlo
     per-file **solo** porque ningún objeto del set headless incluye esos
     headers; mantener los sets en directorios distintos hace imposible
     contaminarlos por accidente.
- **`-DCONFIG2_GLES=1` en línea de comandos** (no editar `lib/config2.h`):
  `config2.h` tiene `#ifndef CONFIG2_GLES`, está pensado para esto, y no
  requiere parche en el árbol.
- **La lista `VISUAL_SOURCES` incluye `lib/ogl.cpp` y
  `graphics/Color.cpp`** explícitamente. No son opcionales: el headless
  nunca los compiló (`ogl.cpp` fallaba en silencio por el include de glad;
  `Color.cpp` no está en su lista) y su ausencia no falla en el link sino
  como abort críptico en runtime — evita **P2** y **P3**.
- **El link añade `-sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2`** al set
  de flags headless. WebGL2 no es preferencia sino mínimo: con un contexto
  ES 2.0/WebGL1 el check fatal de `CDevice::Create` aborta, porque
  `ogl_HaveExtension` solo da los FBO por "core" desde ES 3.0
  (`isImplementedInCore`, `lib/ogl.cpp`) — ver §2 del informe.
- Se mantiene `-sERROR_ON_UNDEFINED_SYMBOLS=0` (obligatorio mientras
  GUI/audio sigan fuera del link). Consecuencia asumida: los símbolos
  olvidados aparecen como `Aborted(missing function: ...)` en runtime;
  ante uno, `c++filt <símbolo>` identifica el archivo faltante (lección de
  P2/P3).

Tiempos de referencia: ~40 s de compilación en frío (18 archivos, x8) +
~50 s de link. Iteración típica tras tocar el entry point: ~1,5 min.

## 3. Primero la puerta de determinismo (Node, sin GL)

Antes de mirar píxeles, verificar que el loop asíncrono no tocó la
simulación:

```sh
cd wasm-libs/build-visual
node pyrogenesis.js -replay=verify_commands.txt -norender
# → Replay complete: 200 hashes ok, 0 mismatches   (exit 0)
```

**Por qué `-norender`:** el camino SDL/GL de Emscripten es de navegador
(`SDL_CreateWindow` consulta el global `screen`); en Node crashea — evita
**P4**. Además aísla el riesgo "main loop asíncrono" (Paso 3 del
enunciado) del riesgo "renderer" (Paso 4): si esto falla, el problema es
del loop, no de GL.

**Por qué `verify_commands.txt` y no `commands.txt`:** el replay original
no lleva líneas `hash`; el oráculo (hashes golden del binario nativo) vive
incrustado en `verify_commands.txt`. Con `commands.txt` el contador marca
0 siempre y no dice nada — evita la falsa alarma **P5**.

## 4. Servir por HTTP y abrir en navegador

```sh
cd wasm-libs/build-visual && python3 -m http.server 8080
# abrir http://localhost:8080/
```

**Por qué HTTP y no `file://`:** el runtime de Emscripten hace fetch de
`pyrogenesis.wasm` y `pyrogenesis.data`; `file://` los bloquea.

Secuencia esperada en la página (log en el DOM, bajo el canvas):

```
Total map generation time: ...          ← ~7 s congelado dentro de un frame (§5: aceptado en el spike;
GAME STARTED, ALL INIT COMPLETE            la fase visible real deberá trocear el start con PS::Loader)
Game started; terrain is available
SPIKE: GL device created: ... OpenGL ES 3.0 (WebGL 2.0 ...)
SPIKE: shader compiled and linked OK
SPIKE: terrain 129x129 vertices, mesh grid 129x129 (step 1)
SPIKE: renderer initialized (98304 indices)
SPIKE: first frame presented
Turn 0 done (hashes ok so far: 0)       ← 0 es normal aquí (P5)
Turn 50 done ...
```

Y en el canvas: el terreno con checkerboard verde y relieve, cámara fija
desde el suroeste.

## 5. Verificación headless con captura (opcional, útil para CI)

```sh
google-chrome --headless=new --disable-gpu --enable-unsafe-swiftshader \
  --window-size=1060,1200 --virtual-time-budget=90000 \
  --screenshot=shot.png http://localhost:8080/
```

**Por qué esos flags:** `--enable-unsafe-swiftshader` habilita WebGL2 por
software en el modo headless (sin GPU); `--virtual-time-budget` deja
correr timers/rAF antes de capturar (90 s virtuales ≈ arranque + decenas
de turnos). La captura incluye el log del DOM, así que sirve como
verificación de texto además de visual.

## 6. Decisiones del camino de render (por qué es así el entry point)

Todas en `source/main_wasm_visual.cpp`; referencias §N al informe:

- **Sin CRenderer** (§6): `CRenderer` posee `CFontManager` por valor →
  FreeType al link. Hablar directo con `IDevice`/`IDeviceCommandContext`
  valida exactamente la capa en cuestión sin cross-compilar freetype.
  (Decisión pendiente para la fase siguiente: freetype-wasm32 vs stub.)
- **Shader `glsl/debug_overlay` con `DEBUG_TEXTURED=1`** (§3, §4): es un
  shader stock del mod `mod`, ya presente en el `.data` preloadeado → cero
  assets nuevos, y ejercita el pipeline XML real (preprocesador ogre3d +
  RelaxNG + rewrite GLSL 110→ES 100 del backend). Cumple la regla del
  spike de "shader mínimo" sin inventar un camino paralelo de shaders.
- **`g_Xeromyces.AddValidator(g_VFS, "shader", "shaders/program.rng")`
  manual antes de crear el shader**: normalmente lo registra
  ShaderManager (no compilado aquí); sin él, la validación
  `USE_SHADER_XML_VALIDATION` falla la carga de cualquier programa.
- **`CConfigDB::Initialise()` antes de `GL::CDevice::Create`**: el device
  consulta `g_ConfigDB` (macro que deref el singleton) para la opción de
  framebuffer invalidation; sin init es un null-deref.
- **Índices u16 + decimación de la malla**: el backend dibuja con
  `GL_UNSIGNED_SHORT` fijo (`DeviceCommandContext.cpp`), así que la malla
  se decima (`step`) hasta caber en 65535 vértices. En mainland (129×129)
  no decima nada.
- **El stream `uv0` alias del buffer de posiciones**: `debug_overlay.vs`
  samplea con `a_uv0.xz` — pasarle la posición hace que la textura tile
  por coordenadas de mundo, sin generar un segundo buffer.
- **Buffers NO dynamic (usage 0)**: la ruta no-DYNAMIC del backend sube
  con `glBufferSubData` (existe en WebGL2); la DYNAMIC usa
  `glMapBufferARB`, que NO existe en WebGL2 y exigiría `-sFULL_ES3=1`
  (emulación). Para geometría estática de un frame, evitarlo es gratis
  (§7).
- **Estado en heap + `emscripten_set_main_loop(fn, 0, 0)` + return de
  `main`**: con `simulate_infinite_loop=0`, `main()` retorna; si los
  singletons del motor vivieran en el stack de `main` se destruirían con
  el loop aún corriendo. Todo vive en `VisualState*` (heap) y el runtime
  queda vivo (`EXIT_RUNTIME=0`, default). El `fps=0` usa
  `requestAnimationFrame`.
- **Atributos SDL antes de crear la ventana**: `SDL_GL_CONTEXT_PROFILE_ES`
  + versión 3.0 → Emscripten crea WebGL2 (junto con los flags de link del
  §2). El device entra por la rama `#else` de `Device.cpp` (sin
  X11/Wayland/syswm), que es exactamente el camino `CONFIG2_GLES`.

## 7. Cierre: puertas de regresión

Tras CUALQUIER commit en `wasm-port` (regla del proyecto), con el build
headless intacto:

```sh
bash wasm-libs/verify.sh                          # → REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501 # → REGRESSION OK (501/501)
```

Y respaldar la serie:

```sh
rm 0ad-patches/*.patch
git -C 0ad format-patch --no-signature -o ../0ad-patches main..wasm-port
```

## Resultados esperados (tabla de cierre)

| Verificación | Resultado |
|---|---|
| `build_visual.sh` | 18 objetos + link sin errores (solo el `#warning` GLES de Device.cpp) |
| Node `-replay=verify_commands.txt -norender` | `Replay complete: 200 hashes ok, 0 mismatches`, exit 0 |
| Navegador | Terreno checkerboard visible; log `SPIKE: first frame presented`; turnos avanzando |
| `verify.sh` (headless) | `REGRESSION OK (200/200)` |
| `verify.sh verify2_commands.txt 501` | `REGRESSION OK (501/501)` |
