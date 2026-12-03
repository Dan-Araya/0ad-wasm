# Spike 11 — Guía de reproducibilidad (texto real vía FreeType)

Camino feliz para reproducir el spike de punta a punta, con el porqué de
cada paso y referencia al problema que evita (P1–P7 =
`BITACORA_PROBLEMAS.md` de este directorio; el informe principal con el
reconocimiento completo es `../SPIKE_REAL_TEXT.md`, con captura
`../SPIKE_REAL_TEXT.png`).

Resultado esperado al final: texto legible con la fuente real de 0 A.D.
(LinBiolinum) dibujado sobre el terreno del replay en el navegador, vía el
pipeline real (FreeType 2.13.3 del puerto oficial de Emscripten → atlas en
runtime → canvas2d → WebGL2), con la simulación byte-idéntica a los goldens
(200/200 + 501/501 headless).

---

## 0. Prerrequisitos y estado de partida

Punto de partida: el repo tal como quedó tras el spike 10 — `wasm-port` en
el commit 0027, goldens en verde, terreno renderizando.

- emsdk 4.0.10 en `~/emsdk`; Node.js 22; Chrome/Chromium del sistema.
- `spikes/02-sm-compilacion/sm_full.a` y `wasm-libs/install/lib/libxml2.a`.
- Assets del spike 03 en su sitio (`spikes/03-integracion/assets/`) y el
  overlay visual del spike 10 (`wasm-libs/visual-assets/`).
- `git lfs` (3.7.1; ya usado para las alphamaps del spike 10).
- Nada que instalar con sudo. Las dos descargas del spike — puerto oficial
  FreeType (~2.5 MB, una vez, al cache de emsdk) y fuentes LFS (~5.6 MB) —
  ya fueron **aprobadas por Dan** (regla del proyecto: avisar antes).

**Antes de tocar nada, atestar los verdes** (Fase 0 de los spikes 06/08/10):

```sh
bash wasm-libs/verify.sh                          # → REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501 # → REGRESSION OK (501/501)
```

**Por qué:** sin baseline, un rojo posterior no distingue "lo rompí yo" de
"ya estaba roto".

## 1. Código: rama `wasm-port` con los commits 0028–0032

```sh
cd 0ad && git log --oneline main..wasm-port | head -5
# 0032 Document the real-text patches in BUILD_WASM.md
# 0031 Render text through the real font pipeline in the visual entry point
# 0030 Link the real Emscripten FreeType port in the visual WASM build
# 0029 Skip the icu locale lookup in CFontManager::LoadFont under Emscripten
# 0028 Stage client-side vertex and index data in GL buffers under Emscripten
```

Qué evita cada uno:

| Commit | Contenido | Problema que evita |
|---|---|---|
| 0028 | staging de los `*BufferData` en buffers GL dinámicos (`renderer/backend/gl/DeviceCommandContext.{cpp,h}`) | P6 (`GL_INVALID_OPERATION` por arrays de cliente) |
| 0029 | `LoadFont` sin `g_L10n`/icu bajo `OS_EMSCRIPTEN` | P1 (abort por símbolo header-only) |
| 0030 | puerto `-sUSE_FREETYPE=1` en visual, stub fuera del link visual, `TextRenderer.cpp` de vuelta, overlay ANTES del bundle base | P3 (dedup de file_packager) y P5 (stub inmortal) |
| 0031 | `main_wasm_visual.cpp`: claves `fonts.*` programáticas + dibujo de la cadena por `CCanvas2D`/`CTextRenderer` | P2 (sin `default.cfg` en el bundle) |
| 0032 | documentación (`BUILD_WASM.md`) | — |

Desde un clon fresco de upstream: `git am ../0ad-patches/*.patch` (la serie
completa de 32 está en `0ad-patches/`; ver su `README.md`).

## 2. Fuentes reales: pull LFS selectivo + overlay

```sh
cd 0ad
git lfs pull --include="binaries/data/mods/mod/fonts/*.ttf"
mkdir -p ../wasm-libs/visual-assets/data/mods/mod/fonts
cp binaries/data/mods/mod/fonts/*.ttf ../wasm-libs/visual-assets/data/mods/mod/fonts/
file binaries/data/mods/mod/fonts/FreeSans.ttf
# → "TrueType Font data" — si dice "ASCII text", sigue siendo un puntero LFS
```

**Por qué:** sin los archivos reales, la VFS solo puede servir punteros de
131 bytes y FreeType los rechaza con `Unknown_File_Format` (P3). El pull es
**selectivo** (8 `.ttf` latinos, ~5.6 MB): los `.otf` CJK (100+ MB) quedan
como punteros sin daño — fuera de alcance. **Por qué el overlay y no el
bundle base:** el bundle de spike 03 es el oráculo congelado de
determinismo; el overlay entra solo en el build visual.

## 3. Regenerar los workspaces premake

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
# y el headless (oráculo):
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/headless --emscripten=headless \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
```

**Verificación rápida de la generación** (30 segundos que ahorran horas):

```sh
grep -c USE_FREETYPE ../../../build-premake-wasm/visual/graphics.make    # ≥1
grep -c TextRenderer ../../../build-premake-wasm/visual/graphics.make    # ≥1
grep -c efreetype ../../../build-premake-wasm/visual/lowlevel.make       # 0
grep -o "preload-file [^ ]*" ../../../build-premake-wasm/visual/pyrogenesis.make
# 1ª línea = visual-assets (overlay), 2ª = spikes/03 (base) — orden P3
grep -c USE_FREETYPE ../../../build-premake-wasm/headless/graphics.make  # 0
```

**Por qué:** los makefiles deben reflejar el commit 0030: FreeType real
solo en visual, `TextRenderer.cpp` solo en visual, stub fuera del link
visual, y el overlay primero. Headless queda byte-idéntico (sin
`USE_FREETYPE`, con stub pero sin consumidores) — es lo que mantiene la
regresión intacta por construcción.

## 4. Build visual (con la higiene de archivos que make no hace)

```sh
cd build-premake-wasm/visual
# SOLO si el workspace viene de un build anterior (spike 10, con stub):
rm -f bin/liblowlevel.a bin/pyrogenesis.js bin/pyrogenesis.wasm bin/pyrogenesis.data
source ~/emsdk/emsdk_env.sh
emmake make -j"$(nproc)" config=release pyrogenesis
```

**Por qué el `rm`:** premake archiva con `ar rcs`, que AÑADE/REEMPLAZA pero
**nunca elimina** miembros que `removefiles` quitó — el `efreetype.o` del
spike 10 sobrevive dentro de `liblowlevel.a` y sombrea al puerto con el
mismo síntoma que una fuente rota (P5). Y `make` no relinkea por cambio de
`linkoptions` (P5, segunda mitad). Los `.d` sí rastrean headers: los
cambios de `.h` sí recompilan solos.

**Primera vez:** el build descarga y compila el puerto FreeType 2.13.3
(`ports:INFO: retrieving port: freetype...`) — queda cacheado en emsdk para
siempre (aprobado por Dan).

**Verificación del empaquetado antes de abrir el navegador** (P3):

```sh
ls -la bin/pyrogenesis.data    # ≈ 52.3 MB (46.5 + 5.6 de fuentes)
grep -o '{filename:"/data/mods/mod/fonts/LinBiolinum_Rah.ttf"[^}]*}' bin/pyrogenesis.js
# → start:5240342,end:5898086 (657.744 bytes reales, no 131)
```

Si el `.data` no creció, el overlay no está ganando la dedup — revisar el
orden de los `--preload-file` (paso 3).

## 5. Corrida en el navegador + captura

```sh
cd build-premake-wasm/visual/bin && python3 -m http.server 8765 &
# abrir http://localhost:8765/ en Chrome
```

Para verificación headless con captura (lo usado por el spike):

```sh
mkdir -p /tmp/pwtest && cd /tmp/pwtest && npm init -y && npm i playwright-core
# script: lanzar /usr/bin/google-chrome headless, abrir la página, esperar
# "Game started" en #log (hasta ~2-3 min bajo SwiftShader), +10 s de
# frames, screenshot a PNG, volcar el log.
```

**Qué se espera ver:** dos líneas de texto arriba a la izquierda
(`0 A.D. WASM - real text via FreeType` y `turn N - hashes ok N`) en
LinBiolinum antialiaseada sobre el terreno. En el log: **ningún**
`Font file format is not supported` (P3/P5) y **ningún**
`GL_INVALID_OPERATION` (P6). `REPLAY COMPLETE`/`hash MISMATCH`: ausentes
los segundos.

**Ruido esperado y benigno** (preexistente del spike 10): `ERROR:
CCacheLoader ... *_spec.png`/`*_norm.png` (mapas no empaquetados, calidad
de materiales 3 a propósito), warnings `ReadPixels`/SwiftShader, y un
`WebGL: INVALID_ENUM: enable` único al inicio.

**Nota de paciencia:** Chrome headless (SwiftShader) es LENTO con el replay
completo. No hace falta esperarlo: el texto se dibuja desde el primer frame
tras `Game started`.

## 6. Puerta de regresión (headless intacto por construcción)

```sh
bash wasm-libs/verify.sh                          # → REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501 # → REGRESSION OK (501/501)
cd build-premake-wasm/headless && emmake make -j"$(nproc)" config=release
cd bin && node pyrogenesis.js -replay=verify_commands.txt   # → 200× hash ok
```

**Por qué es seguro por diseño:** el build headless manual
(`build_engine.sh`, el que usa `verify.sh`) no compila `Font*.cpp`,
`TextRenderer.cpp` ni el backend GL; el premake headless queda
byte-idéntico (paso 3); y cada cambio de motor es visual-only u
`OS_EMSCRIPTEN` en caminos de render que la simulación jamás alcanza.

## 7. Checklist final

- [ ] Verdes atestados antes (200/200 + 501/501) y después (idénticos).
- [ ] `file` confirma `.ttf` reales en árbol y overlay (no "ASCII text").
- [ ] `.data` ≈ 52.3 MB; metadata del `.js` con tamaños reales de fuente.
- [ ] Texto legible en el navegador + captura guardada.
- [ ] Log sin errores de fuente ni `GL_INVALID_OPERATION`.
- [ ] Commits 0028–0032 en `wasm-port`; `0ad-patches/` regenerado (32).

## Troubleshooting (síntoma → causa → fix)

| Síntoma | Causa probable | Fix |
|---|---|---|
| `Font file format is not supported` con `.data` sin crecer | Overlay detrás del base en el link (P3) | Regenerar workspace (paso 3); el overlay va primero |
| El mismo error con `.data` correcto y fuentes reales | `efreetype.o` stale en `liblowlevel.a` (P5) | `rm bin/liblowlevel.a bin/pyrogenesis.*` + rebuild |
| `GL_INVALID_OPERATION` por frame al dibujar texto | Arrays de cliente prohibidos en WebGL2 (P6) | Commit 0028 presente; recompilar el backend GL |
| Abort/crash al primer `LoadFont`, sin error de fuente | icu alcanzada (P1) o `fonts.*` sin escribir (P2) | Commits 0029/0031 presentes |
| `Default font not set in config` en el log | `fonts.default` no escrito (P2) | Commit 0031; claves programáticas en `InitEngineRenderer` |
| Nada cambia tras editar premake y `make` | `make` no rastrea flags ni encoge archives (P5) | Borrar artefactos de salida y relinkear |
| El navegador muestra el build viejo | Servidor en otro directorio o caché | Verificar cwd del servidor; perfil fresco de Chrome |
