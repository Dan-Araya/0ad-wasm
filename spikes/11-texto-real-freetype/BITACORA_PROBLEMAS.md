# Spike 11 — Bitácora de problemas (texto real vía FreeType)

Problemas en orden de aparición durante el spike del texto real en el
navegador (2026-07-17 → 2026-07-18). Informe principal (con la Fase A de
reconocimiento completa): `../SPIKE_REAL_TEXT.md`. Guía del camino feliz:
`GUIA_REPRODUCIBILIDAD.md` (mismo directorio).

Contexto: partiendo del terreno real renderizando vía CRenderer (spike 10),
el objetivo era reemplazar el stub no-op de FreeType por rasterización real
y dibujar una cadena legible con una fuente real de 0 A.D. sobre el terreno.
La Fase A respondió primero la pregunta decisiva (FreeType se usa **en
runtime**, no offline: `FT_New_Memory_Face`/`FT_Load_Glyph`/`FT_Glyph_To_Bitmap`
bajo demanda hacia un atlas de 1024×1024) y eligió el puerto oficial de
Emscripten (`-sUSE_FREETYPE=1`, FreeType 2.13.3) en vez de compilar desde
fuente. Los dos primeros problemas se encontraron en esa Fase A — antes de
ejecutar nada — que es exactamente para lo que existe.

---

## Problema 1 — `CFontManager::LoadFont` consulta icu (hallazgo de Fase A)

**Síntoma (potencial):** con FreeType real enlazado y la fuente servida, la
primera llamada a `LoadFont` habría abortado el runtime WASM.

**Diagnóstico:** `LoadFont` construye el `localeToUse` consultando
`g_L10n.GetCurrentLocale()` y `icu::Locale::getUS()`
(`graphics/FontManager.cpp:134-138`) siempre que el locale explícito viene
vacío. icu es **header-only por diseño** en el link WASM
(`-sERROR_ON_UNDEFINED_SYMBOLS=0`: los símbolos indefinidos se importan y
**abortan al ser alcanzados**, no al enlazar). Es el único punto de contacto
con icu de todo el camino de texto (`TextRenderer.cpp`, `Font.cpp`,
`FontMetrics.cpp`: ninguno).

**Causa raíz:** asumir que "la fuente carga" era el único requisito: el
pipeline de fuentes arranca en config+locale antes de tocar FreeType.

**Fix:** guard `OS_EMSCRIPTEN` en `LoadFont` (commit 0029): bajo Emscripten
solo se honra el locale explícito; vacío cae a las claves globales
`fonts.*` de config. Las fuentes por locale son preocupación de la fase GUI.

**Lección:** en este build, "header-only" no significa "gratis": significa
"aborta si lo llamas". Todo camino nuevo hay que auditarlo de punta a punta
buscando símbolos header-only ANTES de la primera corrida — y por eso la
fase de reconocimiento va primero.

---

## Problema 2 — El bundle WASM no tiene `default.cfg` (hallazgo de Fase A)

**Síntoma (potencial):** aun con icu esquivado, `LoadFont` devolvía
`nullptr` y no se dibujaba nada — sin error de FreeType.

**Diagnóstico:** `LoadFont` hace dos lecturas de config obligatorias
(`graphics/FontManager.cpp:156-162`): `fonts.default` (early-bail con
`LOGERROR("Default font not set in config")` si está vacío) y
`fonts.<alias>.regular|bold|italic` (en namespace `CFG_COMMAND`) para
resolver alias tipo `"sans-24"` → archivo `.ttf`. Esas claves viven en
`binaries/data/config/default.cfg` (`[fonts]` y `[fonts.sans]`, líneas
671-705), pero **el bundle WASM no incluye `data/config/`** y
`main_wasm_visual.cpp` nunca carga archivos de config — la ConfigDB solo
lleva lo que el spike escribe a mano.

**Causa raíz:** el bundle headless congelado se armó para simulación, no
para render; nadie había necesitado config de fuentes hasta este spike.

**Fix:** escribir las dos claves programáticamente en `InitEngineRenderer`
(commit 0031), `CFG_COMMAND` + valor simple (`"LinBiolinum_Rah.ttf"`).
Display-only: cero impacto en simulación.

**Lección:** "el asset existe" no basta: la cadena asset → config → código
tiene que estar completa. En los spikes visuales, toda config que el juego
normalmente lee de `default.cfg` hay que decidirla explícitamente.

---

## Problema 3 — La deduplicación de `file_packager` premia al puntero LFS

**Síntoma:** primer build con todo en su sitio → por cada frame:

```
ERROR: Font file format is not supported: fonts/LinBiolinum_Rah.ttf
ERROR: Failed to load font fonts/LinBiolinum_Rah.ttf
```

**Diagnóstico:** el `.data` medía **exactamente** lo mismo que antes de
añadir las fuentes (46,556,760 B) — los 5.6 MB de `.ttf` reales no estaban
entrando. La causa NO era FreeType: la VFS servía el puntero Git-LFS de
131 bytes (ASCII) en vez del `.ttf` real, y `FT_New_Memory_Face` lo
rechazaba con `FT_Err_Unknown_File_Format` — correctamente.

**Causa raíz:** `tools/file_packager.py` ordena los archivos por ruta
destino (sort estable) y se queda con la **primera** ocurrencia de cada
destino duplicado. El link pasaba primero el bundle base congelado (que
contiene los punteros LFS, copiados del árbol antes de `git lfs pull`) y
después el overlay visual (con los `.ttf` reales): a igual `dstpath`, gana
el primero → el puntero. El overlay era "overlay" solo de nombre.

**Fix:** emitir el overlay **antes** que el bundle base en el link visual
(`emscripten5.lua`, commit 0030). Mismo mecanismo, sentido correcto: ahora
el overlay gana toda colisión de ruta. El bundle base no se toca (oráculo
de determinismo intacto). Evidencia: `.data` 46.5 → 52.3 MB (+5.6 MB, el
tamaño exacto de las fuentes); metadata del `.js` con los tamaños reales;
`dd` sobre el `.data` muestra el magic TTF `00 01 00 00` en los offsets de
la metadata.

**Lección:** un overlay solo es overlay si va **primero**; la dedup es por
ruta destino, no por contenido ni por fecha. Y la verificación barata del
empaquetado es: tamaño del `.data` + magic bytes en disco, antes de mirar
nada en el navegador.

---

## Problema 4 — Falsa pista: "el servidor sirve otro `.data`"

**Síntoma:** durante el diagnóstico de P3, una lectura por rango del
`.data` vía HTTP (`curl -r 5240342-5240360`) devolvió texto del replay
(`start {"settings":...`) en el offset donde debía estar la fuente —
sugiriendo que el servidor servía un archivo distinto al de disco.

**Diagnóstico:** falso. `dd` sobre el `.data` en disco mostró el magic TTF
`00 01 00 00 00 12 ... 46 46 54 4d ("FFTM")` exactamente en el offset
5,240,342 de la metadata. El archivo servido era el correcto.

**Causa raíz:** `SimpleHTTPRequestHandler` de Python **ignora el header
`Range`** y devuelve el archivo COMPLETO (200, no 206). El volcado de 52 MB
quedó truncado por la herramienta y leí su **cola** (el replay
`commands.txt`, que vive al final del paquete) como si fueran los bytes del
offset pedido.

**Fix:** ninguno de código — corrección de método: `dd` en disco como
fuente de verdad; y si hace falta HTTP, un servidor con Range real.

**Lección:** no diagnosticar empaquetados con `curl -r` contra
`python3 -m http.server`; y desconfiar SIEMPRE de una salida truncada: hay
que saber si se está leyendo la cabeza o la cola. Media hora quemada por
una lectura mal hecha, no por un bug.

---

## Problema 5 — `efreetype.o` es inmortal dentro de `liblowlevel.a`

**Síntoma:** con P3 resuelto (`.data` verificado con fuentes reales) y el
puerto verificado por separado (mini-test `emcc -sUSE_FREETYPE=1` con la
misma `LinBiolinum_Rah.ttf`: `FT_New_Memory_Face error=0`, glyph load y
`FT_Glyph_To_Bitmap` OK, versión 2.13.3), el navegador seguía mostrando
**exactamente el mismo error** de formato de fuente.

**Diagnóstico:** `ar t bin/liblowlevel.a | grep freetype` → `efreetype.o`
SEGUÍA dentro, pese a que el `lowlevel.make` regenerado ya no lo compilaba.
El stub `FT_New_Memory_Face` devuelve `FT_Err_Unknown_File_Format` **por
diseño** ("fail cleanly"), así que su síntoma es idéntico al de una fuente
rota: P3 y P5 eran indistinguibles por síntoma.

**Causa raíz:** la regla de static-lib de premake (`ar rcs lib.a $(OBJECTS)`)
**añade/reemplaza** objetos pero **nunca elimina** miembros que
`removefiles` quitó del proyecto. El `efreetype.o` compilado en el spike 10
sobrevivió en el archivo y, al aparecer `liblowlevel.a` antes que el
archivo del puerto en la línea de link, resolvía los símbolos `FT_*` — el
puerto real jamás se enlazaba. Bonus: `make` tampoco relinkea por cambio de
flags (premake no rastrea `linkoptions` como dependencia), así que el
primer intento ni siquiera regeneró los artefactos.

**Fix:** `rm bin/liblowlevel.a bin/pyrogenesis.{js,wasm,data}` + rebuild;
`ar t` confirma 0 miembros freetype y el link tira del puerto. El commit
0030 quita el stub del proyecto lowlevel visual (sigue en headless, donde
no tiene consumidores).

**Lección:** tras cualquier `removefiles` en premake, borrar el `.a`
afectado — el makefile nunca la encoge; igual que tras cambiar flags,
borrar los artefactos de salida. Y ojo con los stubs que "fallan limpio":
su síntoma es indistinguible del fallo real que enmascaran.

---

## Problema 6 — WebGL2 no tiene arrays de cliente (`GL_INVALID_OPERATION`)

**Síntoma:** con la fuente ya cargando, pares de errores por frame:

```
DeviceCommandContext.cpp:578: OpenGL error(s) occurred: GL_INVALID_OPERATION (0502)
DeviceCommandContext.cpp:1181: OpenGL error(s) occurred: GL_INVALID_OPERATION (0502)
```

**Diagnóstico:** los avisos salen en `glBindBufferARB` (578) y
`glDrawElements` (1181), pero los errores GL son pegajosos: el culpable es
la llamada ANTERIOR sin chequear. El camino de texto
(`CTextRenderer::Render`) usa `SetVertexBufferData`/`SetIndexBufferData`,
que en el backend GL pasan **punteros de memoria de CPU** a
`glVertexAttribPointer` (`ShaderProgram.cpp:877`) y `glDrawElements`
(`DeviceCommandContext.cpp:1180`) sin buffer enlazado.

**Causa raíz:** WebGL2 **no tiene arrays de vértices/índices en memoria de
cliente**: todo dato de vértice/índice debe vivir en un buffer GL; con
`ARRAY_BUFFER`/`ELEMENT_ARRAY_BUFFER` a 0 y puntero no nulo →
`GL_INVALID_OPERATION` en cada draw. Desktop GL (compat) lo permite y GLES3
también, así que upstream nunca lo nota; y es un camino que el terreno
nunca ejercitó (VBOs estáticos; overlays/debug nunca se dibujaron). Misma
familia de problema que el `glMapBuffer` del spike 10: una API de desktop
que en WebGL simplemente no existe.

**Fix:** bajo `OS_EMSCRIPTEN`, staging de los datos en buffers GL dinámicos
(uno por slot de vértices + uno de índices, crecidos a demanda, huérfano +
`glBufferSubData` por la ruta ya segura del spike 10), y offsets en vez de
punteros — espejo del anillo de subida del backend Vulkan, que tampoco
tiene arrays de cliente (commit 0028, central en
`renderer/backend/gl/DeviceCommandContext.{cpp,h}`). Nativo intacto.

**Lección:** en WebGL, "funciona en desktop" no es evidencia de nada: cada
API que acepta memoria de cliente es una bomba en un camino no probado. El
fix central desbloquea de regalo TODO el 2D (consola, GUI, overlays de
debug, minimapa) — era deuda, no un problema de texto.

---

## Problema 7 — `Module.FS` no está exportado (introspección del harness)

**Síntoma:** intento de verificar desde la página qué contenía MEMFS
(`page.evaluate` + `Module.FS.readFile('/data/mods/mod/fonts/...')`) →
`{"error":"Module.FS not exposed"}`.

**Causa raíz:** el link premake no lista `FS` en
`EXPORTED_RUNTIME_METHODS`, así que el objeto `FS` no cuelga de `Module` en
el navegador.

**Fix:** ninguno necesario — la evidencia se obtuvo del artefacto en disco
(metadata del `.js` + `dd`, ver P3). Alternativa documentada por si hace
falta: `-sEXPORTED_RUNTIME_METHODS=FS` o `-sFORCE_FILESYSTEM`.

**Lección:** antes de añadir superficie de debug al build, mirar si la
pregunta ("¿qué bytes hay empaquetados?") se puede responder sobre el
artefacto en disco. Casi siempre se puede, y es más rápido y reproducible.

---

## Resumen

| # | Problema | Capa | Resolución |
|---|---|---|---|
| 1 | icu en `LoadFont` (abort en runtime) | motor | guard `OS_EMSCRIPTEN` (commit 0029) |
| 2 | `default.cfg` ausente del bundle | assets/config | claves `fonts.*` programáticas (commit 0031) |
| 3 | dedup de `file_packager` premia al puntero LFS | empaquetado | overlay antes que el base (commit 0030) |
| 4 | falsa pista por `curl -r` + Python sin Range | proceso | `dd` en disco como fuente de verdad |
| 5 | `efreetype.o` inmortal en `liblowlevel.a` | build | `rm` del `.a`; stub fuera del link visual (commit 0030) |
| 6 | WebGL2 sin arrays de cliente | backend GL | staging en buffers dinámicos (commit 0028) |
| 7 | `Module.FS` no exportado | harness | evidencia desde disco (sin fix necesario) |

Veredicto final: **GO** — texto legible con fuente real sobre el terreno
(`../SPIKE_REAL_TEXT.png`), regresión 200/200 + 501/501 intacta.
