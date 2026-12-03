# Spike — Terreno con texturas REALES vía CRenderer (FreeType stubeado)

**Fecha:** 2026-07-17
**Rama de trabajo:** `wasm-port` (repo interno `0ad/`)
**Build:** Premake `--emscripten=visual` (spike 08) → `build-premake-wasm/visual/`
**Criterio mínimo de éxito (GO):** una textura real de terreno renderizada sobre la malla del terreno vía CRenderer.
**Documentos hermanos:** `10-terreno-real-crenderer/BITACORA_PROBLEMAS.md`
(8 problemas con causa raíz, fix y lección) y
`10-terreno-real-crenderer/GUIA_REPRODUCIBILIDAD.md` (camino feliz paso a
paso con el porqué de cada paso).

---

## Fase A — Reconocimiento (completado)

### A1. FreeType / CFontManager

**Cómo instancia CRenderer a CFontManager:** por **valor**, dentro de
`CRenderer::Internals` (`renderer/Renderer.cpp:356`). No hay indirección:
construir CRenderer construye CFontManager sí o sí.

**Llamadas FreeType durante construcción:** exactamente **una** —
`FT_Init_FreeType(&lib)` en el constructor (`graphics/FontManager.cpp:112`).
Si devuelve error, el constructor **lanza** (`std::runtime_error`) y CRenderer
nunca llega a existir. En la destrucción se llama `FT_Done_FreeType` (deleter
del `unique_ptr`, definido *inline en el header*, o sea referenciado por
cualquier TU que incluya `FontManager.h`, incluido `Renderer.cpp`).

El resto de la API (caras, glifos, stroker) solo se alcanza vía
`CFontManager::LoadFont` → `CFont`, que **nadie llama** en nuestro flujo
(sin GUI, sin consola, sin logger en pantalla). Superficie total de símbolos
referenciados por `Font.cpp` + `FontManager.cpp`:

```
FT_Init_FreeType  FT_Done_FreeType  FT_Library_Version (HWDetect, sigue excluido)
FT_New_Memory_Face  FT_Done_Face  FT_Set_Char_Size  FT_Get_Char_Index
FT_Load_Glyph  FT_Get_Glyph  FT_Done_Glyph  FT_Glyph_Copy  FT_Glyph_To_Bitmap
FT_Glyph_StrokeBorder  FT_Get_Kerning  FT_Stroker_New  FT_Stroker_Done  FT_Stroker_Set
```

**Estado actual del build:** `premake5.lua` bajo `--emscripten` excluye
`Font.cpp`, `FontManager.cpp`, `FontMetrics.cpp`, `TextRenderer.cpp`,
`Renderer.cpp` (proyecto graphics) y `HWDetect.cpp` (engine), y
`extern_lib_defs.freetype = {}` está vacío ("strategy pending", spike 07 §6).

**Decisión — stub de la API FT_* (no de CFontManager):**

- Es el mínimo cambio de código: se recompilan los fuentes REALES
  (`Renderer.cpp`, `FontManager.cpp`, `Font.cpp`) sin tocarlos; solo se añade
  un TU nuevo con ~17 funciones `FT_*` no-op (en
  `lib/sysdep/os/emscripten/`, se compila solo para Emscripten).
- `FT_Init_FreeType` devuelve éxito con un handle dummy (los campos de
  `FT_LibraryRec_` nunca se inspeccionan); todo lo demás devuelve
  `FT_Err_Unknown_File_Format` / no-op → si algún día algo llama a
  `LoadFont`, falla LOGERROR-y-continúa en `AddFontFromPath`, sin abortar.
- Stubear la clase CFontManager exigiría replicar su layout exacto (miembro
  por valor en Internals) y seguiría necesitando los headers de FreeType
  para compilar `Renderer.cpp` → no ahorra nada.
- **Headers:** `ft2build.h` + `freetype/` ya están en
  `native-sysroot/usr/include/freetype2` (extraídos por el spike 09). Son
  headers portables (sin partes por-arquitectura relevantes); solo se usan
  para compilar, la librería la reemplazan los stubs.
- ICU: `FontManager.cpp` incluye `<unicode/locid.h>`; los headers ya están en
  el sysroot del spike 03 (`extern_lib_defs.icu` ya los apunta). El símbolo
  `icu::Locale::getUS()` queda indefinido (política existente
  `-sERROR_ON_UNDEFINED_SYMBOLS=0`) y solo se alcanzaría vía `LoadFont`.
- `FontMetrics.cpp` y `TextRenderer.cpp` **siguen excluidos** (solo los usa
  el camino de texto/GUI; nada del camino ejecutado los referencia).
- `HWDetect.cpp` sigue excluido (igual que el build headless verificado).

### A2. Pipeline de carga de texturas de terreno

**Cadena:** tile → `CTerrainTextureEntry` (XML en `art/terrains/**`) →
sampler `baseTex` = `art/textures/terrain/types/...png` → `CTextureManager`.

`CTextureManager` NO carga la fuente directamente. `CTexture::TryLoad` →
`TryLoadingCached` (`CCacheLoader`, extensión `.dds`) prueba en orden:

1. **Archive cache:** `<fuente>.cached.dds` junto a la fuente en el VFS
   (p. ej. `art/.../grass_02.png.cached.dds`). Si existe **y no hay fuente
   más nueva**, se usa. Si la fuente NI SIQUIERA existe, se usa
   incondicionalmente (`CanUseArchiveCache`, `ps/CacheLoader.cpp:92`).
2. **Loose cache:** `cache/<mod>/<ruta>.<hash>.dds` — el hash incluye
   **mtime y tamaño de la fuente** → inservible para paquetes MEMFS
   (los mtimes cambian en cada `--preload-file`).
3. Si solo hay fuente → `INFO::SKIPPED` → conversión con **NVTT**.

**En WASM `CONFIG2_NVTT=0`** (build con `--without-nvtt`):
`CTextureConverter::ConvertTexture` → `LOGERROR("NVTT not available")` →
textura de error (magenta). O sea: **una PNG suelta sin cache = magenta**;
el formato del arte fuente (PNG 4K de hasta 10 MB) nunca se sube a la GPU
tal cual.

**Formato real en runtime: DDS (DXT/S3TC) generado por NVTT.** Dos caminos
viables en WebGL2, ambos ya presentes en el motor:

- Si el device expone S3TC (`WEBGL_compressed_texture_s3tc`, ubicuo en
  escritorio): sube BC1/BC2/BC3 comprimido tal cual.
- Si no: `Tex::transform_to(~TEX_DXT)` **descomprime por software**
  (`s3tc_decompress`, `lib/tex/tex_dds.cpp:288`) y sube RGBA8. Camino que ya
  existía para el port GLES/Android.

**Conclusión A2 (el desconocido crítico, resuelto):** no hay bloqueo de
formato. La estrategia es **pre-generar los `.cached.dds` con el binario
NATIVO** (oráculo del spike 09, con NVTT) y precargar en el WASM **solo los
`.cached.dds`, sin las PNG fuente** → camino 1 del CCacheLoader, cero
conversión en runtime, cero cambios de motor. El generador estándar es el
modo `-archivebuild` de pyrogenesis (usa el backend **Dummy**, sin GL/X11:
`ps/ArchiveBuilder.cpp:85`) aplicado a un mini-mod que contenga solo las
texturas de mainland + su cadena de `textures.xml`.

**Alphamaps (transiciones):** aparte de lo anterior. Los 14 PNG de
`art/textures/terrain/alphamaps/standard/` se decodifican **directo**
(sin cache/NVTT, `TerrainTextureManager.cpp:LoadAlphaMap`) y se empaquetan
en una textura compuesta A8. Son grises de 8 bits, 33 KB en total. Si
faltan: LOGERROR + fallback a sí mismos → iterador `end()` acechando en
`CPatchRData` → **hay que empaquetarlos** (reales, no pointers).

**Materiales:** los terrain XML de temperate usan `terrain_norm_spec.xml` /
`terrain_normstrong_spec.xml` (baseTex + normTex + specTex). Con
`materialmgr.quality` < 4 (default 5.0), `CMaterialManager` redirige a la
alternativa **`terrain_base.xml` (solo baseTex)**, que vive en el mod base
`mods/mod`. → Fijando `materialmgr.quality=3` por config **evitamos
descargar/convertir los mapas normal/spec** (habrían triplicado el pull LFS
a ~390 MB). Los shaders/efectos `terrain_base` son texto y ya existen en el
árbol (`mods/mod/shaders/{effects,glsl}/terrain_base.xml`).

### A3. Git LFS

- `.gitattributes` del repo interno: **`*.png` es LFS** (también dds, dae,
  pmd, psa, ogg…). Confirmado en disco: los PNG de terreno son pointers de
  129 bytes (mismo patrón que los `.pmp` de BUILD_LESSONS).
- **`git-lfs` NO está instalado** en la máquina (`command -v git-lfs` vacío).
- Remote: `https://gitea.wildfiregames.com/0ad/0ad.git`.
- Tamaños exactos (leídos de los propios pointers, `size <bytes>`):
  - **16 PNG difusas** usadas por mainland/temperate (unión
    `defaultbiome.json` ∪ `generic/temperate.json`, todas bajo
    `types/temperate/`): **127 MB**.
  - **14 alphamaps** `standard`: **33 KB**.
  - (Los norm/spec NO se necesitan con quality<4; habrían sido ~150 MB más.)

→ **Bloqueador humano:** instalar git-lfs y hacer un pull selectivo de
~127 MB. Detallado al final. La descarga es solo en el host; al navegador
solo van los `.cached.dds` convertidos (DXT1, ~2-8 MB c/u).

### A4. Assets exactos a empaquetar (overlay adicional de --preload-file)

La réplica usa `Biome: "generic/temperate"`, mapa `random/mainland`,
Size 128, Seed 42 (línea `start` de `commands.txt`). Terrenos = unión de
`defaultbiome.json` + `generic/temperate.json` = 16 entradas, todas
`biome-temperate-europe/…`:

```
temperate_grass_01..04, temperate_grass_dirt_01..03, temperate_grass_mud_01,
temperate_mud_01, temperate_forestfloor_01/02, temperate_cliff_01/02,
temperate_rocks_dirt_01, temperate_paving_01/03
```

Overlay (solo lo nuevo; el `.data` headless/spike03 no se toca):

| Qué | Ruta VFS | Fuente | Tamaño aprox |
|---|---|---|---|
| 16 terrain XML + `terrains.xml` del dir | `art/terrains/biome-temperate-europe/` | git (texto) | KB |
| Esquemas RelaxNG | `art/terrains/terrain.rng`, `terrain_texture.rng` | git (texto) | KB |
| Materiales | `art/materials/*.xml` (public) — `mods/mod` ya está completo en assets | git (texto) | KB |
| 14 alphamaps reales | `art/textures/terrain/alphamaps/standard/*.png` | **LFS pull** | 33 KB |
| 16 `.cached.dds` | `art/textures/terrain/types/temperate/*.png.cached.dds` | **generados nativo** | ~40-90 MB |
| `textures.xml` de la cadena | `art/textures/textures.xml`, `art/textures/terrain/textures.xml` (si existen) | git (texto) | KB |

**No** se empaquetan: PNG fuente de terreno (evita el camino de conversión),
arte de unidades/actores, cielos, agua. Cualquier textura que falte degrada
a LOGERROR + textura de error, no a crash (verificado en el código de
`CTextureManager::LoadTexture` y `CCacheLoader`).

---

## Diseño de las fases B/C (derivado del reconocimiento)

### Fase B — CRenderer enlaza y arranca

1. **Commit wasm-port (premake):** en modo `--emscripten=visual` dejar de
   excluir `Renderer.cpp`, `FontManager.cpp`, `Font.cpp`;
   `extern_lib_defs.freetype` pasa a apuntar los includes a
   `native-sysroot/usr/include/freetype2`; el proyecto `lowlevel` gana
   `freetype` en sus extern_libs bajo Emscripten (para compilar el stub).
   El modo headless queda **byte-idéntico** (regla del spike 08).
2. **Commit wasm-port (stub):** `lib/sysdep/os/emscripten/efreetype.cpp`
   con las ~17 funciones FT_* (éxito solo en Init/Done/Version; el resto
   error benigno). Se compila solo en el dir sysdep de Emscripten.
3. **Commit wasm-port (guard):** `ps/Game.cpp` — bajo `OS_EMSCRIPTEN`, CGame
   solo crea CGameView si `g_VideoMode.GetBackendDevice() != nullptr`.
   Motivo: el spike crea el device a mano (como spike 07), no vía
   CVideoMode; sin el guard, `CRenderer::IsInitialised()` haría que CGame
   construyera CGameView con device nulo. Además así la simulación queda
   **idéntica al headless** (UnitManager sin ObjectManager → los
   CCmpVisualActor no crean modelos, exactamente como en el golden).
4. **Commit wasm-port (main visual):** `main_wasm_visual.cpp` — tras
   `MountMods` y antes de `new CGame`: SDL + `GL::CDevice` (igual que spike
   07) → config overrides por código (`materialmgr.quality=3`,
   `shadows=false`, `postproc=false`, `watereffects=false`) →
   `new CRenderer(device)` (registra los validadores de terrain y crea
   `CTerrainTextureManager`) → poblar las entradas de terreno (equivalente
   de `LoadTerrainTextures` pero eager, con la API pública
   `CTerrainProperties::FromXML` + `g_TexMan.AddTexture`, porque el task del
   Loader solo lo registra CGameView).
   Verificación B: el binario arranca, genera el mapa, y las 200 hashes del
   modo `-norender` siguen OK.

### Fase C — textura real

5. Pull LFS selectivo (bloqueador humano) + mini-mod nativo +
   `pyrogenesis -archivebuild` → extraer `.cached.dds` → overlay de assets →
   segundo `--preload-file` solo en el link visual.
6. Escena mínima (`LiteScene` en `main_wasm_visual.cpp`, ~80 líneas):
   implementa `Scene` con `CLOSTexture(sim)`, `CTerritoryTexture(sim)`,
   `CMiniMapTexture(device, sim)`; `EnumerateObjects` somete los 64 patches
   del CTerrain. Frame: `SetSceneCamera` → `BeginFrame` →
   `PrepareScene(dcc, scene)` → pass de backbuffer → `RenderScene(dcc)` →
   `EndFrame` → present. (Protocolo público de `CSceneRenderer`, el mismo
   que usa `CGameView::{Prepare,Render}`.)

### Riesgos abiertos (se resuelven mirando, no especulando)

- **Shaders `terrain_base` bajo GLES/WebGL2:** spike 07 solo probó
  `debug_overlay`. El efecto terrain usa más uniforms/varyings y defines
  (LOS, fog). Si no compila, es hallazgo de bitácora (el preprocesado
  CONFIG2_GLES del backend decide).
- **LOS/FoW:** el LOS del jugador observado puede oscurecer el terreno no
  explorado. Mitigación: cámara sobre la base inicial (siempre explorada).
  Nada de tocar `SetLosRevealAll` (se serializa → cambiaría hashes).
- **Detección S3TC en Emscripten:** si el string de extensión no coincide,
  cae al descompresor software (más RAM, mismo resultado visual).

---

## Bitácora de las fases B/C

### Fase B — CRenderer vivo en WebGL2 (completada)

Estado final: `SPIKE: CRenderer initialized (FreeType stubbed)` → 25 entradas
de terreno cargadas → mapa mainland generado → `SPIKE: first CRenderer frame
presented` → la réplica avanza 1 turno/frame renderizando. Determinismo del
binario visual en Node (`-norender`): **200/200 hashes, exit 0**.

Problemas encontrados (en orden):

**B1 — `ftconfig.h` de Fedora es un wrapper biarch.** El header del RPM
despacha con `<bits/wordsize.h>` (solo glibc) a `ftconfig-32.h` (que el RPM
x86_64 ni siquiera trae). Bajo musl/Emscripten: `fatal error: bits/wordsize.h`.
*Fix:* shim de un solo archivo `wasm-libs/ft-include/freetype/config/ftconfig.h`
que incluye directamente `ftconfig-64.h` — que es el ftconfig UNIX genérico
(deduce tamaños vía `limits.h`), correcto también para wasm32. `ft-include`
va ANTES del sysroot en el include path.

**B2 — `FT_EXPORT_DEF` no existe para código de usuario.** Es macro interna
del build de FreeType. *Fix:* firmas planas en `efreetype.cpp` (el
`extern "C"` y los headers reales ya garantizan linkage y tipos).

**B3 — Hook `gpuskinning` deref del device de CVideoMode.** 
`CRenderingOptions::ReadConfigAndSetupHooks` registra un hook que llama a
`g_VideoMode.GetBackendDevice()->GetCapabilities()` **sin null-check** (es el
único hook que toca el device). En el arranque stock CVideoMode siempre lo
tiene; el spike crea el device a mano → null → `memory access out of bounds`
dentro de `RegisterHookAndCall` (el hook se ejecuta al registrarse). 
*Fix:* guard `OS_EMSCRIPTEN` en el hook (`RenderingOptions.cpp`): sin device,
`m_GPUSkinning=false` y return.

**B4 — Recursión infinita en `LoadAlphaMap` (bug latente upstream).** Ante
fallo de carga compara `path` (la ruta completa
`art/textures/terrain/alphamaps/standard`) con `"standard"` — nunca iguales —
y se llama a sí misma con "standard" otra vez → recursión infinita → stack
overflow. Solo alcanzable si el set standard falta/no decodifica (pointers
LFS de 129 B), por eso upstream nunca lo ve. *Fix:* comparar `alphaMapType`
(guardado con `OS_EMSCRIPTEN` para mantener `main` byte-idéntico; candidato
a reporte upstream). Defensa adicional en el entry point: sonda
`AlphamapsUsable()` (carga+decodifica `blendcircle.png`) y sin ella no se
someten patches (una entrada con alphamap fallido guarda un iterador
`end()` que el blend pass derreferenciaría).

**B5 — `glMapBuffer` no existe en WebGL → puntero nulo de GLAD.** Primer
frame: `PrepareSubmissions → OverlayRenderer::Upload → VertexArray →
UploadDynamicBufferRegionImpl → glMapBufferARB` → `RuntimeError: null
function`. Es el camino de buffers DINÁMICOS (spike 07 lo esquivó usando
buffers no dinámicos a propósito — su reserva "FULL_ES3" era esto). 
`-sFULL_ES3=1` NO lo arregla: emula `glMapBufferRange` (GLES3) pero el
backend usa el `glMapBuffer(GL_WRITE_ONLY)` clásico, que no es ni GLES3.
*Fix:* en `UploadDynamicBufferRegionImpl` bajo `OS_EMSCRIPTEN`, staging en
memoria + `glBufferSubData` (manteniendo el `glBufferData(nullptr)` que
huerfaniza el VBO). Cubre overlays, modelos y cualquier buffer dinámico
futuro; FULL_ES3 queda innecesario y NO se añade.

Notas de la corrida B (esperadas, no bloqueantes): `WARNING: Unknown render
path` (config vacía → DEFAULT), `Failed to load alphamap` ×25 (pointers LFS,
se resuelve en fase C), skybox `cumulus` a textura de error (el cielo pide
`front.dds.cached.dds` — misma convención de cache que usaremos), contador
de hashes en 0 en el navegador (falsa alarma conocida, bitácora spike 07;
el gate real es `-norender` en Node).

### Fase C — texturas reales (completada)



Con la aprobación de Dan: `git-lfs` 3.7.1 standalone en `~/.local/bin` (sin
sudo; config solo local al repo con `git lfs install --local --skip-smudge`)
y pull selectivo de los 16 PNG difusos + 14 alphamaps (127 MB) desde
gitea.wildfiregames.com. Luego `wasm-libs/gen_terrain_cache.sh` genera los
`.cached.dds` y puebla el overlay (39 MB → `pyrogenesis.data` pasa de 6.0 a
46.6 MB), y un relink del target visual los empaqueta.

**C1 — El binario nativo NO puede generar el cache (sin NVTT).** El plan A
era `pyrogenesis -archivebuild` sobre un mini-mod (ArchiveBuilder usa el
backend Dummy, sin GL). Pero el oráculo del spike 09 está construido
`--without-nvtt` (verificado: contiene el string "NVTT not available" y su
corrida de archivebuild asserta sin producir DDS). Rebuildear el oráculo con
NVTT queda fuera de alcance (tocaría el binario de referencia). *Fix:*
codificar los DXT1 con **ImageMagick** (stock en Fedora, delegate DDS `rw+`):
`magick in.png -define dds:compression=dxt1 -define dds:mipmaps=12
out.png.cached.dds` — DDS estándar (fourcc DXT1, cadena mip completa 2048→1,
2.8 MB c/u) que el motor decodifica por el MISMO camino de runtime
(archive-cache hit del CCacheLoader → `tex_dds` → subida BC1 o descompresión
S3TC software). Solo difiere el encoder respecto a producción (reserva).

**Resultado C:** terreno de mainland con las texturas reales del bioma
temperate — pasto base (`grass_02`), parches de dirt/grass, suelos de bosque
bajo las arboledas, roca de cliff — **con transiciones reales** (el composite
A8 de los 14 alphamaps funcionando en el blend pass). Los shaders
`terrain_base` (efecto XML completo + GLSL preprocesado por el camino
CONFIG2_GLES) compilaron en WebGL2 sin cambios. La réplica completa (199
turnos, 2 IAs petra) corre renderizando 1 turno/frame hasta "Replay
complete".

Ruido esperado en el log (no bloqueante): `CCacheLoader failed ... _norm/_spec`
— los XML de terreno declaran los samplers norm/spec y la entrada los añade
al material aunque `terrain_base` (quality<4) no los muestree; quedan en
textura de error sin efecto visual. Ídem el skybox `cumulus` (no empaquetado,
fuera de alcance).

### Fase D — regresión

| Puerta | Resultado |
|---|---|
| `verify.sh` (mainland, 200 turnos) tras TODOS los parches | **REGRESSION OK (200/200)** |
| `verify.sh verify2_commands.txt 501` (anatolian, 3 IAs) | **REGRESSION OK (501/501)** |
| Binario visual `-norender` en Node (verify_commands) | **200/200 hashes, exit 0** |

El build headless canónico (`build_engine.sh`) recompiló los 3 archivos
parcheados que también compila (`Game.cpp`, `TerrainTextureManager.cpp`,
`RenderingOptions.cpp`; objetos borrados a mano por la trampa del build
incremental) y clava los goldens. `efreetype.cpp` queda excluido del build
headless (objeto set golden intacto). La generación premake NATIVA quedó
byte-idéntica (protocolo del spike 08 ejecutado tras cada edición de los
.lua).

---

## Veredicto: **GO**

El criterio mínimo (una textura real sobre la malla) se superó: terreno
completo multi-textura con blending real, vía CRenderer/CSceneRenderer/
TerrainRenderer/CTextureManager/CTerrainTextureManager, con FreeType
stubeado y la simulación intacta (200/200 + 501/501 + 200/200 visual).

Reservas (ninguna bloquea el GO):

1. **Encoder de los DDS:** ImageMagick DXT1 en lugar del NVTT de producción
   (el oráculo nativo no trae NVTT). El camino de DECODIFICACIÓN del motor
   es el mismo; para producción, generar el cache con un build nativo con
   NVTT (`-archivebuild`) o adoptar Basis/KTX2.
2. **Calidad de material fijada a 3** (terrain_base, solo baseTex). Para
   norm/spec reales: pull LFS de ~150 MB más + defines `USE_NORMAL_MAP`/
   `USE_SPECULAR_MAP` en WebGL2 (sin probar).
3. **LOS/FoW:** el terreno se renderiza con el LOS del jugador 1 (display
   only, `SetViewedPlayerID`); no se tocó nada serializado.
4. Cielo sin texturas (cubemap de error, invisible con la cámara del spike).

## Bloqueadores para el humano

Ninguno pendiente. Los de la fase A quedaron resueltos en sesión con
aprobación explícita: git-lfs standalone en `~/.local/bin` (sin sudo, config
local al repo) y pull LFS selectivo de 127 MB. Decisiones que siguen siendo
de Dan (no urgentes): retirar o no los scripts manuales (spike 08), reportar
upstream el bug de recursión de `LoadAlphaMap` (parche 0024) y el null-deref
del hook `gpuskinning` (0023).

---

## Bloqueadores para el humano

1. **Instalar `git-lfs`** (no está en el sistema). En Fedora:
   `sudo dnf install git-lfs` (~2 MB).
2. **Pull LFS selectivo (~127.1 MB)** desde
   `gitea.wildfiregames.com/0ad/0ad.git`, dentro de `0ad/`:

   ```sh
   git lfs install --skip-smudge   # no re-smudgear todo el checkout
   git lfs pull --include="binaries/data/mods/public/art/textures/terrain/types/temperate/*.png,binaries/data/mods/public/art/textures/terrain/alphamaps/standard/*.png"
   ```

   (16 difusas de `types/temperate/` = 127 MB + 14 alphamaps = 33 KB.)

*(Veredicto al final del spike.)*
