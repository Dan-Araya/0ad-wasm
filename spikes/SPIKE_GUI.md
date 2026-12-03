# Spike GUI — una página GUI real cargando y renderizando bajo WASM

**Estado:** Fase A (reconocimiento) completada el 2026-07-18. Fases B–D
**pendientes de aprobación** (hay un bloqueador humano: pull LFS selectivo,
ver §7). No se ha tocado ningún build todavía.

**Objetivo:** una página GUI real de 0 A.D. cargando (XML parseado, JS
ejecutado en SpiderMonkey) y renderizando en el navegador. GO = píxeles de
la página en pantalla. Sin input, sin clicks, sin HUD conectado a la
simulación (riesgos separados, spikes futuros).

**Bitácora de problemas:** `12-gui-real/BITACORA_PROBLEMAS.md`.

---

## Resumen ejecutivo de la Fase A

El hallazgo central invierte la premisa del spike: **el subsistema gui/ ya
no está "stubeado" en el build que vamos a usar.** Los stubs
(`PlatformStubs.cpp`: `g_GUI = nullptr`) pertenecen al build manual
(`build_engine.sh`). El build premake (spike 08) compila y linkea
`libgui.a` completo (los 45 `.cpp` de `gui/` + `i18n/L10n.cpp`, 22 MB)
desde el 2026-07-12, con el `g_GUI` real (inicializado a nullptr) definido
en `GUIManager.cpp`, y los **23 módulos `JSInterface_*`** que registra el
puente GUI↔JS ya compilados en sus respectivas librerías. Nada de esto se
ejecuta hoy porque el entry point visual nunca instancia `CGUIManager`.

Habilitar el GUI es por tanto **instanciación + assets**, no compilación:

1. Un único símbolo ausente identificado: `graphics/FontMetrics.cpp`
   (excluido de todos los modos emscripten; el layout de texto del GUI lo
   usa → re-incluirlo en modo visual, patrón TextRenderer del spike 11).
2. Un bug upstream real descubierto por inspección: el "guard" de
   `JSI_L10n::L10nGetter` se autodestruye por orden de evaluación
   (§5.2) — fix portable de una línea, candidato a upstream.
3. Página elegida: **`page_msgbox.xml` del mod base `mod`** (§4) — el GUI
   del mod base es autocontenido por diseño y ya está ÍNTEGRO en el bundle
   congelado (XML, JS, esquemas RelaxNG, shader canvas2d, punteros LFS de
   texturas). Solo faltan 16 `.cached.dds` en el overlay, generados desde
   16 PNG LFS que suman **848 KiB** (vs 127 MB del spike 10).

---

## 1. Arquitectura del subsistema

### CGUIManager (gui/GUIManager.cpp) — el gestor global

- `g_GUI` es un puntero global; el manager posee una **pila de páginas**
  (`m_PageStack` de `SGUIPage`). Native lo crea `InitGraphics`
  (`GameSetup.cpp:661`): `g_GUI = new CGUIManager{scriptContext,
  scriptInterface}` — recibe el ScriptContext compartido y un
  ScriptInterface propio ("gui") que el llamador posee.
- Su ctor registra dos validadores RelaxNG en Xeromyces:
  `gui_page` → `gui/gui_page.rng` y `gui` → `gui/gui.rng` (ambos del mod
  base, ya en el bundle), y llama `LoadGlobalScripts()` (globalscripts/ de
  todos los mods montados — los mismos que ya carga la simulación headless).
- `SwitchPage(nombre, srcScriptInterface, initData)` limpia la pila y abre
  la página; `initData` viaja por **structured clone** entre realms.
- `TickObjects()` por frame: GC incremental, tick de objetos JS, y el
  mecanismo de cierre por promesas (una página se cierra cuando su promesa
  de init resuelve — sin input jamás resuelve, la página queda abierta).
- `Draw(CCanvas2D&)` dibuja la pila en orden.

### Ciclo de vida de una página (SGUIPage::LoadPage)

1. `g_VideoMode.ResetCursor()` — **no-op sin CVideoMode** (m_Cursor null).
2. `new CGUI(scriptContext)` — **cada página crea su propio
   ScriptInterface** (`"Engine"/"GUIPage"`, realm propia dentro del
   JSContext único compartido — parche 257ad9ddcc ya verificado con las
   realms de replay+sim coexistiendo).
3. El ctor de CGUI llama **`GuiScriptingInit`** (ver abajo) y
   `LoadGlobalScripts()`.
4. `AddObjectTypes()` registra las factorías de tipos (button, text,
   image, minimap… — registrar ≠ instanciar; solo se instancian los tipos
   que la página usa).
5. Parsea `gui/<page>.xml` (validador `gui_page`): raíz `<page>` con solo
   `<include>`s.
6. Cada include → `CGUI::LoadXmlFile` (validador `gui`): ramas `<objects>`
   (árbol de IGUIObject + `<script file=|directory=>` → 
   `LoadGlobalScriptFile` en la realm de la página, o módulos ES con
   `module=` — msgbox no usa módulos), `<styles>`, `<sprites>`, `<setup>`.
7. `CallPageInit`: busca `init` global (o en el namespace del módulo) y lo
   llama con `initData` deserializado. Si devuelve promesa, es la promesa
   de cierre de la página.

### El puente JS↔C++ del GUI

Distinto del de simulation2 (que ya funciona bajo WASM) pero sobre la
misma maquinaria (`FunctionWrapper.h`, `ScriptInterface`):

- **`GuiScriptingInit`** (`gui/Scripting/ScriptFunctions.cpp`) registra 21
  módulos JSI en la realm de cada página: GUIManager, GUISize/CGUISize,
  ConfigDB, Console, Debug, Game, GameView, Hotkey, **L10n**, Lobby, Main,
  Mod, ModIo, Network, Renderer, SavedGame, Simulation, **Sound**,
  UserReport, VFS, VisualReplay. Verificado archivo por archivo en los
  makefiles del workspace visual: **los 23 `JSInterface_*.cpp` involucrados
  ya compilan** (lobby vía el stub XmppClient del spike 01; soundmanager
  completo con CONFIG2_AUDIO=0). El registro en sí solo crea funciones JS —
  ninguno toca globals no inicializados al registrarse (verificado en
  L10n/Sound/Lobby; el resto sigue la convención Register-only).
- Los objetos GUI se exponen a JS como **proxies**
  (`JSInterface_GUIProxy`): `Engine.GetGUIObjectByName("mbText").caption =
  …` — setters que disparan relayout/redraw.

### Render

`CGUIManager::Draw(canvas)` → por objeto `IGUIObject::Draw` →
`CGUI::DrawSprite` → **GUIRenderer** (cache de draw calls por sprite;
texturas vía `CTextureManager::CreateTexture` del CRenderer vivo del spike
10) → **CCanvas2D** (shader `canvas2d`, el mismo camino que el texto del
spike 11, que ya pasa por el staging de buffers dinámicos) + clipping con
`CCanvas2D::ScopedScissor` → `SetScissors` del backend GL. El texto GUI
(`CGUIText`) usa CFontManager/CFont/CTextRenderer — pipeline FreeType real
del spike 11.

---

## 2. Qué está "stubeado" hoy — estado real por build

| Build | Estado del GUI |
|---|---|
| Manual headless (`build_engine.sh`) | `gui/` no se compila; `wasm-libs/stubs/PlatformStubs.cpp` aporta `g_GUI = nullptr` (+ `g_AtlasGameLoop`, `g_SoundManager`). **Este spike no lo toca.** |
| Premake headless | `libgui.a` completo compila y linkea (proyecto `gui` de premake5.lua, incondicional, incluye `i18n/L10n.cpp`); `g_GUI` real nullptr; nada lo instancia. PlatformStubs NO participa (sin conflicto de símbolos duplicados). |
| Premake visual (**el de este spike**) | Ídem + CRenderer/FreeType reales. `CRenderer::RenderFrame2D` (con `g_GUI->Draw`) existe pero el entry point spike no lo llama. |

**Único hueco de símbolos identificado:** `graphics/FontMetrics.cpp`,
excluido en TODOS los modos emscripten (premake5.lua:966, comentario "es
solo layout de GUI"). Consumidores: `CGUIText.cpp`, `CGUIString.cpp`,
`CInput.cpp` (+ CConsole/CLogger/ProfileViewer/JSInterface_Main, hoy no
alcanzados). Con el GUI activo, el primer layout de texto llamaría
símbolos indefinidos → abort. Fix: re-incluirlo en modo visual (mismo
patrón que `TextRenderer.cpp` en el spike 11). Es un wrapper fino sobre
CFontManager → FreeType real: sin riesgo nuevo.

Estimación del set de dependencias: **0 archivos nuevos por compilar**
fuera de FontMetrics.cpp; el resto del trabajo es asset + wiring del entry
point. (Contraste con la premisa del enunciado: la migración spike 08 ya
pagó el coste de compilación del subsistema entero.)

---

## 3. Assets requeridos

### Ya en el bundle congelado (`spikes/03-integracion/assets`) — nada que añadir

- `mod/gui/**` completo: `page_msgbox.xml`, `msgbox/{msgbox.xml,msgbox.js}`,
  `common/` (7 JS + `modern/{setup,styles,sprites}.xml`), y los esquemas
  `gui.rng` + `gui_page.rng`.
- `mod/globalscripts/{l10n,sprintf}.js` (ya cargados por la sim headless).
- `mod/shaders/glsl/canvas2d.*` (ya usado por el texto del spike 11).
- `mod/art/textures/ui/**`: los 38 PNG como **punteros LFS de 129 B** —
  suficiente: el lookup de textura encuentra el `.png` en el VFS y el
  archive-cache (`<file>.png.cached.dds` co-localizado) gana antes de
  decodificar nada, mecanismo probado en el spike 10 con los terrenos.
- Fuentes: overlay del spike 11 ya aporta los `.ttf` reales de `mod/fonts`
  (los `sans-*` necesarios incluidos; los CJK `.otf` no hacen falta).

### Falta añadir al overlay (`wasm-libs/visual-assets/`)

**16 `.cached.dds`** bajo
`data/mods/mod/art/textures/ui/global/modern/`, generados con ImageMagick
(oráculo sin NVTT, como spike 10) desde los PNG reales:

- Sprite `ModernDialog` (7): `background.png` (622 KiB), `shadow-low.png`
  (123 KiB), `border.png` (64 KiB), `dialog-deco-top.png`,
  `dialog-deco-bottom.png`, `titlebar-middle.png`, `titlebar-left.png`.
- Sprite `ModernButtonRed` (9): `button/red-unselected-{left,center,right}-{top,center,bottom}.png`
  (los sprites Over/Disabled reutilizan los mismos 9 archivos).
- `ModernFade` y los bordes/fondos de scrollbar del estilo default son
  `backcolor` puro — sin textura.

Formato de conversión según `mod/art/textures/ui/textures.xml`
(`mipmap="false" alpha="transparency"`) + default raíz (`format="dxt5"`):
**DXT5 sin mipmaps** (`magick <src> -define dds:compression=dxt5 -define
dds:mipmaps=0 <dst>.cached.dds`). WebGL2 los decodifica por la misma
extensión S3TC (`WEBGL_compressed_texture_s3tc`) ya probada con DXT1.

**Insumo bloqueado por Git LFS:** los 16 PNG fuente suman **848 KiB**
(medido desde los punteros). Pull selectivo pendiente de aprobación (§7).

### Configuración de fuentes (entry point, sin asset nuevo)

La página usa `sans-14` (estilo default) y `sans-bold-stroke-14`
(ModernLabelText/ModernButtonRed). `CFontManager::LoadFont` (con el skip
de icu del spike 11) resuelve por claves de config: ya existen
`fonts.default` y `fonts.sans.regular`; hay que añadir **`fonts.sans.bold`
→ `FreeSansBold.ttf`** (el stroke no requiere archivo extra: es un
parámetro de rasterizado).

---

## 4. Página elegida: `page_msgbox.xml` del mod base `mod`

Un diálogo modal real del juego: fade translúcido a pantalla completa,
caja de diálogo con fondo/bordes/decoraciones/titlebar texturizados,
título, texto del mensaje y botón "OK" con 9-slicing — usado por el juego
para todos sus message boxes.

**Por qué esta y no otra:**

- **Autocontenida por diseño.** El GUI del mod base existe para funcionar
  SIN el mod public (es la UI del selector de mods). Cero dependencias
  hacia `public/gui`, que además no está en el bundle — no hay overrides
  VFS que puedan interferir.
- **Ya está entera en el bundle congelado** (verificado archivo por
  archivo). El delta de assets es el mínimo posible: 16 texturas, 848 KiB.
- **Ejercita el pipeline completo de verdad:** XML → validación RelaxNG →
  setup/styles/sprites → objetos (image, text, button) → JS `init()` real
  con `initData` por structured clone → proxies (`caption`, `size`,
  `hidden`, `onPress`) → layout de texto (FontMetrics + FreeType) →
  sprites texturizados y de color sólido → canvas2d → WebGL2. Nada
  sintético.
- **Happy path sin `translate()`:** `msgbox.js` solo llama `translate("OK")`
  si NO recibe `buttonCaptions`; el entry point las pasa
  (`["OK"]`) y no se toca ICU. Verificado también que
  `setButtonCaptionsAndVisibility`/`distributeButtonsHorizontally`
  (`common/utilities.js`) solo usan `GetGUIObjectByName` + setters +
  `Promise`, y que el top-level de los 7 JS de `common/` es inerte
  (solo `var x = {}`).

**Descartadas:**

- `page_pregame.xml` (public): decenas de includes, cientos de texturas,
  JS que llama translate/ConfigDB/Mod por todas partes — exactamente el
  "medio menú principal" que el enunciado excluye.
- Página sintética: aislaría menos (no probaría estilos/sprites/9-slicing
  reales) y no ahorra nada — el msgbox del mod base ya es casi mínimo.
- `page_loading.xml` (mod): similar en coste al msgbox pero su init espera
  datos de progreso de carga; menos representativo (sin botones).

---

## 5. Riesgos anticipados

### 5.1 Caminos GL nuevos (patrón spike 10 → glMapBuffer, spike 11 → client-side arrays)

| Camino nuevo | Riesgo | Mitigación |
|---|---|---|
| `SetScissors` (clipping de texto/sprites vía ScopedScissor) | Bajo: glScissor es WebGL2 nativo | Primera vez que se ejecuta — vigilar en Fase C |
| DXT5/BC3 sin mipmaps (texturas UI) | Bajo: misma extensión S3TC que DXT1 (spike 10); mipmap=false elimina el riesgo de cadenas incompletas | Formato dictado por textures.xml |
| Draw calls de GUIRenderer (batches pequeños, muchos draws por frame) | Bajo: mismo camino CCanvas2D/staging del spike 11 | — |
| `grayscale`/`add_color` de sprites (efectos de shader canvas2d) | Bajo: solo variantes de material del mismo shader | Solo si la página los usa (Disabled/Over no se dibujan sin input) |

### 5.2 ICU / L10n — incluye un bug upstream descubierto

- `i18n/L10n.cpp` compila (icu header-only) pero **cualquier llamada real a
  icu es un import indefinido → abort**. La estrategia es no instanciar
  L10n jamás (nadie la crea en el entry point spike; es un
  `Singleton` explícito, sin static-init peligroso).
- **Bug upstream (hallazgo de la Fase A):** `JSI_L10n::L10nGetter` intenta
  guardarse con `if (!g_L10n.IsInitialised())` — pero `g_L10n` es la macro
  `L10n::GetSingleton()`, y en C++ la expresión-objeto de una llamada a
  miembro estático SE EVALÚA: `GetSingleton()` ejecuta `ENSURE(ms_singleton)`
  y aborta ANTES de consultar `IsInitialised()`. El guard es inoperante en
  cualquier plataforma. Mismo patrón en `TranslateArray`. Fix portable sin
  guard (candidato a upstream): llamar al estático `L10n::IsInitialised()`.
  No es requisito del happy path (msgbox no traduce) pero se parchea como
  red de seguridad: sin él, cualquier `translate()` extraviado = abort del
  wasm en vez de un error JS logueable.

### 5.3 Audio

No se toca: atributos `sound_*` de estilos se parsean como strings; la
reproducción solo ocurre en eventos de input (fuera de alcance).
CONFIG2_AUDIO=0; `JSI_Sound` registrado y no-op; `ISoundManager` nunca
inicializado.

### 5.4 Otros

- **Hotkeys:** `<object hotkey="cancel">` registra el objeto en el mapa de
  hotkeys; sin `SDL_HOTKEY*` events nunca dispara. `LoadHotkeys` no se
  llama (InitPs no se usa); registrar con el mapa de configs vacío es
  inofensivo.
- **Cursor/VideoMode:** `ResetCursor()` es no-op sin CVideoMode
  (verificado). NO usamos `CRenderer::RenderFrame2D` (leería
  `g_VideoMode.GetScale()` y dibujaría consola/logger): el entry point
  spike construye su propio `CCanvas2D` (como ya hace para el texto) y
  llama `g_GUI->Draw(canvas)` dentro del mismo pass.
- **Promesas/módulos ES:** msgbox usa scripts clásicos; el camino de
  módulos (`m_LoadModuleResult`) queda sin ejercitar (documentado en §8).
- **`CGUI::~CGUI` toca `g_NetClient`** — global real de libnetwork.a,
  linkeada; nullptr; solo en destrucción (el spike no destruye páginas).

---

## 6. Plan de las fases B–D (pendiente de aprobación)

Parches en `wasm-port` (guards `OS_EMSCRIPTEN` donde aplique, verify.sh
antes de cada commit, format-patch a `0ad-patches/`):

1. **premake:** re-incluir `graphics/FontMetrics.cpp` cuando
   `--emscripten=visual` (patrón exacto de TextRenderer.cpp del spike 11).
   Tras regenerar el workspace: **borrar `libgraphics.a`** y
   `bin/pyrogenesis.js` (regla de la trampa de `ar rcs` del spike 11 —
   aunque aquí se AÑADE un miembro, la regla se aplica sistemáticamente).
2. **`i18n/scripting/JSInterface_L10n.cpp`:** fix portable del guard
   (estático `L10n::IsInitialised()` en `L10nGetter` y `TranslateArray`).
   Sin efecto headless (objeto no linkeado en el build manual; no alcanzado
   en el premake headless).
3. **`main_wasm_visual.cpp`:** añadir `fonts.sans.bold`; tras
   `InitEngineRenderer` (VFS montado, CRenderer vivo): crear el
   ScriptInterface "gui" + `g_GUI = new CGUIManager{…}`;
   `SwitchPage(L"page_msgbox.xml", &si, initData)` con
   `{title:"0 A.D. WASM", message:…, width:400, height:200,
   buttonCaptions:["OK"]}`; por frame `g_GUI->TickObjects()` y, dentro del
   pass del backbuffer (tras el texto del spike 11), `g_GUI->Draw(canvas)`.
4. **Wrapper (sin parche de motor):** `gen_ui_cache.sh` (o extensión del
   gen_terrain_cache.sh) → 16 `.cached.dds` DXT5 sin mipmaps al overlay
   `visual-assets/data/mods/mod/art/textures/ui/global/modern/`; relink
   (`rm bin/pyrogenesis.js && emmake make …`) para reempaquetar el `.data`.

**Fase C:** servir el build, capturar screenshot de la página, registrar
el ruido de log esperado.

**Fase D:** `bash wasm-libs/verify.sh` (200/200) y
`bash wasm-libs/verify.sh verify2_commands.txt 501` (501/501). Los parches
1–3 no tocan el link headless (FontMetrics sigue excluido headless; el
entry point visual no participa; el fix L10n es inalcanzable headless),
pero la puerta se corre igual — es la regla.

---

## 7. Bloqueadores para el humano

1. **Aprobar el pull selectivo de Git LFS** (16 PNG, 848 KiB, en el árbol
   `0ad/` con el git-lfs standalone ya usado en spikes 10/11):

   ```sh
   cd 0ad && git lfs pull \
     --include="binaries/data/mods/mod/art/textures/ui/global/modern/background.png,binaries/data/mods/mod/art/textures/ui/global/modern/shadow-low.png,binaries/data/mods/mod/art/textures/ui/global/modern/border.png,binaries/data/mods/mod/art/textures/ui/global/modern/dialog-deco-top.png,binaries/data/mods/mod/art/textures/ui/global/modern/dialog-deco-bottom.png,binaries/data/mods/mod/art/textures/ui/global/modern/titlebar-middle.png,binaries/data/mods/mod/art/textures/ui/global/modern/titlebar-left.png,binaries/data/mods/mod/art/textures/ui/global/modern/button/*"
   ```

   (lista explícita, no glob global — regla del spike 10; `button/*` son
   exactamente los 9 del ModernButtonRed)

2. Nada que instalar: ImageMagick ya está (spike 10); no hay descargas
   nuevas; no se toca el bundle congelado ni los goldens.

---

## 8. Mapa de lo que este spike NO cubre (port GUI completo)

- **Input:** SDL events → `gui_handler` → `HandleEvent` →
  `handleInputBeforeGui/AfterGui`; hotkeys reales (`LoadHotkeys` + eventos
  `SDL_HOTKEY*`); foco; IME/edición de `CInput`; cursores de ratón
  (CVideoMode + art/textures/cursors).
- **Traducción real:** ICU wasm (emsdk > 2026-05-28) o fallback identidad
  completo; sin ella el GUI del mod public es intransitable (translate()
  por todas partes).
- **GUI del mod public:** pregame/session/loading — cientos de assets
  (¿LFS masivo o pipeline de conversión propia?), módulos ES, ConfigDB
  persistente, `mod.json`/Engine.GetEngineInfo y demás superficies JSI hoy
  no ejercitadas (Network/Lobby/SavedGame/VisualReplay/ModIo…).
- **HUD conectado a la simulación:** `page_session.xml` + GuiInterface +
  `DisplayLoadProgress` durante la carga real.
- **Sonido UI**, tooltips con delay (usan timers reales), `CChart`,
  `CMiniMap` (requiere CGameView/minimapa del render 3D), dropdowns y
  scrollbars con interacción.
- **Flujo InitPs/InitGraphics completo** (el spike instancia a mano en el
  entry point; promover el flujo real de GameSetup es trabajo del port
  visual definitivo).
- **Cierre de páginas / pila multipágina** (promesas resolviéndose,
  `OpenChildPage` desde JS, `MaybeClose`) — solo se abre una página.

---

## 9. Resultado de las fases B–D (2026-07-19 → 2026-07-21)

| Ítem | Estado |
|---|---|
| Página renderizada (screenshot) | ✅ `12-gui-real/captura-msgbox.png` (+ zoom del diálogo) |
| verify.sh 200/200 | ✅ REGRESSION OK |
| verify.sh verify2 501/501 | ✅ REGRESSION OK |
| Veredicto | **GO** |

**GO sin reservas visuales.** `page_msgbox.xml` del mod base renderiza
completo y correcto sobre el terreno real: titlebar con sprite rojo +
esquinas decorativas (`dialog-deco`), fondo texturizado (`background` +
`border`), mensaje con layout/wrapping centrado en `sans-bold-13` con
stroke, y botón `ModernButtonRed` con caption "OK". El pipeline entero
quedó demostrado: XML + RelaxNG → estilos/sprites → `init()` de
`msgbox.js` en SpiderMonkey (initData clonado entre realms, promesa de
página creada) → `TickObjects` (RunJobs) → `GUIRenderer`/`CCanvas2D` →
WebGL2, con las 16 texturas UI como `.cached.dds` DXT5 sin mipmaps
(oráculo ImageMagick) y `SetScissors` ejerciéndose por primera vez en el
port — ambos sin incidencias (los dos "sospechosos GL" del plan
resultaron inocentes; el cuelgue real era una aserción de singleton con
prompt interactivo, bitácora problemas 2–4).

El replay sigue corriendo con la página en pantalla: 199 turnos hasta
`Replay complete` con el GUI dibujándose cada frame. Ruido de log
esperado y conocido (idéntico al spike 10): sky cubemap `cumulus`
ausente y `norm/spec` de texturas de terreno no incluidas en el overlay.

Parches resultantes en `wasm-port` (todos verificados con las dos
puertas): fix portable del guard L10n (JSI_L10n, problema 0) + fix
portable `LocalizePath` (GUIRenderer, problema 3) — ambos candidatos a
upstream —, registro identidad `Translate*` + `JSI_Debug` bajo
`OS_EMSCRIPTEN` (problema 1), FontMetrics en el build visual (premake),
y el entry point GUI (`InitGuiPage`, flags `-nogui`/`-noguidraw`,
reordenación del RenderFrame por el alocador de frame — problema 4).
En el wrapper: `gen_ui_cache.sh` y el mirror de consola del arnés
(`visual/index.html`, problema 2).

El mapa de §8 (input, traducción real, mod public, HUD…) queda como
trabajo del port GUI completo; este spike responde la incógnita de
viabilidad.
