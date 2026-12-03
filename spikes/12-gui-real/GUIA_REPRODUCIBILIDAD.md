# Guía de reproducibilidad — Spike GUI (12-gui-real)

**Cobertura actual: Fase A (reconocimiento, 2026-07-18).** Este documento
recorre el camino feliz del reconocimiento: cada paso con su porqué y el
problema que evita o descubre (referencias a la bitácora donde aplica).
El camino feliz de las fases B–D (parches, build, captura, regresión) se
añadirá al ejecutarlas — no está escrito por adelantado a propósito: una
guía de pasos no ejecutados no es reproducible.

Informe principal: `../SPIKE_GUI.md`. Bitácora: `BITACORA_PROBLEMAS.md`.

---

## 0. Punto de partida

Rama `wasm-port` del árbol interno `0ad/` con la serie de parches hasta el
spike 11 (texto real por FreeType). Workspaces premake ya generados en
`build-premake-wasm/{headless,visual}` (spike 08). No se toca ningún build
en toda la fase.

---

## 1. Verificar el estado REAL del subsistema antes de planificar

**Qué:** no aceptar la premisa "gui/ está stubeado" sin distinguir por
build. Son dos mundos:

```sh
# Build manual: el stub existe y gui/ no se compila
cat wasm-libs/stubs/PlatformStubs.cpp          # g_GUI = nullptr

# Build premake: ¿existe el proyecto gui? ¿compiló? ¿se linkea?
ls build-premake-wasm/visual/                  # gui.make presente
grep -o "source/[a-zA-Z0-9_/]*\.cpp" build-premake-wasm/visual/gui.make | sort -u
ls -lh build-premake-wasm/visual/bin/          # libgui.a 22 MB, jul 12
grep -n "LIBS +=" build-premake-wasm/visual/pyrogenesis.make   # bin/libgui.a en el link
```

**Por qué / qué evita:** el hallazgo central del spike sale de aquí: el
premake compila y linkea `libgui.a` completo (45 cpp + `i18n/L10n.cpp`)
desde el spike 08, con el `g_GUI` real de `GUIManager.cpp` y sin
`PlatformStubs.cpp` (no hay conflicto de símbolos duplicados). Sin esta
verificación, la Fase B se habría planificado como una campaña de
compilación de un subsistema entero — trabajo ya pagado. Regla general del
proyecto: el estado se verifica en los artefactos (makefiles, `.a`,
línea de link), no en la documentación de fases anteriores.

---

## 2. Cerrar el fan-in de símbolos del puente JS antes de tocar nada

**Qué:** leer `gui/Scripting/ScriptFunctions.cpp` (los 21 registros de
`GuiScriptingInit`) y verificar que cada `JSInterface_*.cpp` compila en
algún makefile del workspace:

```sh
cd build-premake-wasm/visual
grep -ho "source/[a-zA-Z0-9_/]*JSInterface_[A-Za-z0-9]*\.cpp" *.make | sort -u
grep -ho "source/soundmanager[a-zA-Z0-9_/]*\.cpp\|source/lobby[a-zA-Z0-9_/]*\.cpp" *.make | sort -u
```

**Por qué / qué evita:** con `-sERROR_ON_UNDEFINED_SYMBOLS=0`, un registro
ausente NO falla al link: aborta en runtime al crear la primera página —
un fallo de Fase C caro de diagnosticar se convierte en un check de
Fase A. Resultado: los 23 archivos están (lobby vía el stub XmppClient del
spike 01; soundmanager completo como no-op con CONFIG2_AUDIO=0). Nada que
añadir.

---

## 3. Expandir las macros de los guards de singletons (no confiar en cómo se leen)

**Qué:** para cada global que un módulo JSI toca (L10n es el crítico:
icu no linkeada), leer el guard Y las macros que usa:

```sh
sed -n '50,66p' 0ad/source/ps/Singleton.h            # GetSingleton: ENSURE(ms_singleton)
grep -n "define g_L10n" 0ad/source/i18n/L10n.h       # g_L10n = L10n::GetSingleton()
sed -n '33,42p' 0ad/source/i18n/scripting/JSInterface_L10n.cpp
```

**Por qué / qué descubre:** aquí aparece el **Problema 0 de la bitácora**:
`if (!g_L10n.IsInitialised())` expande a
`L10n::GetSingleton().IsInitialised()`, y la expresión-objeto de una
llamada a miembro estático SE EVALÚA — el `ENSURE` aborta antes de
consultar el guard. Leído sin expandir, el código parece una red de
seguridad; expandido, es un abort garantizado. Sin este paso, cualquier
`translate()` extraviado en Fase C habría sido un abort de wasm atribuido
erróneamente a ICU.

---

## 4. Buscar los huecos de símbolos alcanzables desde el subsistema nuevo

**Qué:** cruzar los `removefiles` emscripten de premake con los
consumidores dentro de gui/:

```sh
grep -n "removefiles" 0ad/build/premake/premake5.lua   # FontMetrics.cpp: TODOS los modos
grep -rln "FontMetrics" 0ad/source/gui/ 0ad/source/graphics/ 0ad/source/ps/
```

**Por qué / qué evita:** `graphics/FontMetrics.cpp` está excluido de todos
los modos emscripten y lo consumen `CGUIText`/`CGUIString`/`CInput` — el
primer layout de texto GUI llamaría imports indefinidos → abort silencioso
hasta runtime (mismo mecanismo del paso 2). Es el ÚNICO hueco encontrado;
el fix (re-incluir en modo visual, patrón TextRenderer del spike 11) queda
planificado para Fase B con su regla de trampa (`ar rcs`, ver bitácora).

---

## 5. Mapear el ciclo de vida de una página antes de elegir página

**Qué:** leer `gui/GUIManager.cpp` completo (SwitchPage → OpenChildPage →
SGUIPage::LoadPage → CallPageInit; TickObjects con cierre por promesas;
Draw), el ctor de `CGUI` (CGUI.cpp:92 — ScriptInterface propia
"Engine"/"GUIPage" por página + GuiScriptingInit + LoadGlobalScripts) y
`Xeromyces_ReadScript` (file/directory/module).

**Por qué / qué evita:** de aquí salen los requisitos y no-riesgos que
condicionan todo lo demás: los validadores `gui/gui_page.rng` y
`gui/gui.rng` deben estar en el VFS (asset, no código);
`g_VideoMode.ResetCursor()` es no-op sin CVideoMode (no arrastra el
subsistema de video); las páginas viven en realms del JSContext único
compartido (parche 257ad9ddcc ya verificado — sin trabajo nuevo); el
`initData` viaja por structured clone (el entry point puede construirlo);
sin input las promesas de cierre no resuelven (la página queda abierta,
que es lo que el spike quiere). Elegir página sin este mapa es elegir a
ciegas qué maquinaria se activa.

---

## 6. Elegir la página desde el bundle, no desde el árbol de fuentes

**Qué:** inventariar QUÉ hay realmente en el bundle congelado por mod:

```sh
A=spikes/03-integracion/assets
find $A/data/mods/mod -maxdepth 2 | sort      # mod/gui completo, rng, shaders, fonts
find $A/data/mods/public -maxdepth 2 | sort   # public SIN gui/
```

**Por qué / qué evita:** dos trampas a la vez. (a) El mod base `mod` trae
su GUI completo EN EL BUNDLE (diseñado para funcionar sin public: es la UI
del selector de mods) — `page_msgbox.xml` incluido; el delta de assets se
desploma. (b) El public del bundle no tiene `gui/`, así que no hay
overrides VFS que puedan interferir. Elegir mirando
`binaries/data/mods/public/gui/` (el árbol) habría llevado al pregame y a
la trampa del "medio menú principal" que el enunciado prohíbe.

---

## 7. Trazar el cierre exacto de assets de la página elegida

**Qué:** seguir la cadena página → includes → estilos usados → sprites de
esos estilos → texturas, y la cadena JS:

- `page_msgbox.xml` → `common/modern/{setup,styles,sprites}.xml` +
  `msgbox/msgbox.xml`.
- De `msgbox.xml`: estilos ModernFade (backcolor, sin textura),
  ModernDialog (7 texturas), ModernLabelText (fuente), ModernButtonRed
  (9 texturas — Over/Disabled reutilizan los mismos PNG).
- JS: `msgbox.js` (init) + `common/utilities.js`
  (setButtonCaptionsAndVisibility/distributeButtonsHorizontally: solo
  GetGUIObjectByName + setters + Promise) + scan del top-level de los 7
  JS de `common/`:

```sh
grep -rho 'texture="[^"]*"' 0ad/binaries/data/mods/mod/gui | sort -u
grep -n "^[^ \t/}*]" mod/gui/common/*.js   # top-level: solo "var x = {}"
```

**Por qué / qué evita:** (a) 16 texturas exactas, no "las 33 del dir por
si acaso" — la lista explícita es lo que se aprueba en el pull LFS (regla
del spike 10: lista, no glob). (b) El camino feliz sin `translate()`:
`msgbox.js` solo traduce si NO recibe `buttonCaptions` — pasándolas desde
el entry point, ICU no se toca (y el Problema 0 queda como red de
seguridad, no como prerequisito). (c) Confirmar que cargar los 7 JS de
`common/` no ejecuta nada al load (código top-level inerte).

---

## 8. Medir los assets LFS desde los punteros, sin descargar

**Qué:** los punteros Git LFS contienen el tamaño real:

```sh
head -c 40 <file>.png | grep git-lfs         # ¿es puntero?
grep -oP '(?<=^size )\d+' <file>.png          # bytes del objeto real
```

Suma de los 16: **848 KiB**.

**Por qué / qué evita:** respeta la regla del proyecto (preguntar antes de
descargar) sin pedir aprobación a ciegas: el bloqueador humano se presenta
con lista exacta y coste medido (848 KiB vs los 127 MB del spike 10 —
cambia la conversación). Además confirma que el bundle ya trae esos mismos
PNG como punteros de 129 B, lo que habilita el paso 9.

---

## 9. Confirmar que el oráculo de `.cached.dds` del spike 10 transfiere

**Qué:** releer `wasm-libs/gen_terrain_cache.sh` (mecanismo archive-cache:
`<file>.png.cached.dds` co-localizado gana antes de decodificar el
puntero) y derivar el formato de conversión de las settings reales:

```sh
cat mod/art/textures/ui/textures.xml   # mipmap="false" alpha="transparency"
cat mod/art/textures/textures.xml      # default raíz: format="dxt5"
```

→ ImageMagick DXT5 sin mipmaps al overlay
`visual-assets/data/mods/mod/art/textures/ui/global/modern/`.

**Por qué / qué evita:** no re-derivar el problema NVTT (el oráculo nativo
no convierte; resuelto en spike 10) y no equivocar el formato: DXT1
destruiría el canal alfa que toda la UI necesita (`alpha="transparency"`).
WebGL2 lo decodifica por la misma extensión S3TC ya probada con DXT1.

---

## 10. Derivar las claves de fuentes de lo que los estilos piden

**Qué:** los estilos del msgbox nombran `sans-14` y `sans-bold-stroke-14`;
leer `CFontManager::LoadFont` (FontManager.cpp:127, ya con el skip de icu
del spike 11) para el esquema de resolución: bold → `fonts.sans.bold`,
fallback `fonts.sans.regular`, obligatoria `fonts.default`; el stroke es
parámetro de rasterizado, no archivo.

**Por qué / qué evita:** el entry point ya fija `fonts.default` y
`fonts.sans.regular` (spike 11); sin `fonts.sans.bold` el primer label
devolvería font null con LOGERROR — un "texto invisible" difícil de
atribuir en Fase C. `FreeSansBold.ttf` ya está en el overlay: es una línea
de config, no un asset.

---

## 11. Pasada de riesgos GL contra el patrón histórico

**Qué:** grep de las llamadas de backend en el camino de dibujo GUI:

```sh
grep -n -i "scissor" 0ad/source/graphics/Canvas2D.cpp 0ad/source/gui/GUIRenderer.cpp 0ad/source/gui/CGUIText.cpp
grep -n "CreateTexture\|Canvas" 0ad/source/gui/GUIRenderer.cpp
```

**Por qué / qué evita:** el patrón del proyecto es que cada spike visual
destapa un supuesto de desktop-GL que WebGL2 no cumple (spike 10:
`glMapBuffer`; spike 11: client-side arrays). La pasada delimita QUÉ es
nuevo esta vez — solo `SetScissors` (clipping) y DXT5 sin mipmaps; todo lo
demás (draws, staging de vértices, shader canvas2d, atlas de glifos) es el
camino del spike 11 ya corregido. Quedan pre-registrados en la bitácora
como puntos de vigilancia de Fase C, no como incógnitas.

---

## Resultado de la fase

Con los 11 pasos, la Fase B queda reducida a 4 cambios conocidos (3
parches wasm-port + overlay de 16 `.cached.dds`) y 1 bloqueador humano
(pull LFS de 848 KiB). Detalle y plan completo: `../SPIKE_GUI.md` §6–§7.

## Fases B–D (2026-07-19 → 2026-07-21): camino feliz real

### B.1 Pull LFS selectivo (bloqueador humano aprobado)

El comando exacto es el del §7 del informe (`../SPIKE_GUI.md`): lista
explícita de los 16 PNG (848 KiB), con el git-lfs standalone de spikes
10/11 — no repetirlo aquí para que exista una sola fuente de la lista.
Después, verificar que los 16 dejaron de ser punteros antes de convertir
nada:

```sh
cd 0ad/binaries/data/mods/mod/art/textures/ui/global/modern
for f in *.png button/*.png; do
  head -c 40 "$f" | grep -q git-lfs && echo "PUNTERO AÚN: $f"
done   # sin salida = los 16 son reales
```

### B.2 Cache UI: `wasm-libs/gen_ui_cache.sh`

```sh
bash wasm-libs/gen_ui_cache.sh   # 16 .cached.dds, 1.3 MB, al overlay
```

Espejo de `gen_terrain_cache.sh`: para cada PNG,
`magick <src> -define dds:compression=dxt5 -define dds:mipmaps=0` →
`visual-assets/data/mods/mod/art/textures/ui/global/modern/<f>.cached.dds`.
El script aborta si algún fuente sigue siendo puntero LFS. El overlay es
del wrapper (gitignoreado como regenerable): el bundle congelado no se
toca. **Validación offline que luego ahorró una hipótesis entera:**

```sh
cd wasm-libs/visual-assets/data/mods/mod/art/textures/ui/global/modern
for f in $(find . -name '*.cached.dds'); do identify -format "%f %wx%h %[compression]\n" "$f"; done
# esperar: todas DXT5 y AMBAS dimensiones múltiplo de 4 (bloques S3TC).
# Esto descartó de antemano "ImageMagick emite DXT5 desalineado" cuando
# el primer draw pareció colgarse (problema 3).
```

### B.3 Parches de motor (rama `wasm-port`)

En orden de aparición, cada uno con su porqué en la bitácora:

1. `JSInterface_L10n.cpp` — fix portable `L10n::IsInitialised()`
   (problema 0) **y** bloque `OS_EMSCRIPTEN` con `Translate*` identidad
   (problema 1, camino 1).
2. `JSInterface_Debug.cpp` — `OS_EMSCRIPTEN`: `__DATE__` crudo y
   `std::time` (problema 1, camino 2).
3. `premake5.lua` — `FontMetrics.cpp` compila en modo visual (sale del
   removefiles solo cuando `--emscripten=visual`). **Protocolo sagrado
   del spike 08 §9 ampliado:** byte-diff de la generación nativa Y de la
   headless emscripten, pristine-vs-modificado vía `git stash` — ambos
   VACÍO. Tras regenerar el workspace: `rm libgraphics.a
   bin/pyrogenesis.js` (trampa `ar rcs`, aunque el cambio AÑADA un
   miembro).
4. `main_wasm_visual.cpp` — `fonts.sans.bold` en ConfigDB;
   `InitGuiPage()` (ScriptInterface "gui" propia + `CGUIManager` +
   `SwitchPage(L"page_msgbox.xml", …, initData)` con initData por
   `Script::ParseJSON`); `TickObjects()` por iteración;
   `g_GUI->Draw(canvas)` dentro del pass del backbuffer; flags de
   bisección `-nogui` y `-noguidraw`.
5. `GUIRenderer.cpp` — fix portable `LocalizePath` (problema 3,
   encontrado en Fase C).

La fuente de las claves de fuente: `default.cfg` nativo →
`fonts.sans.bold = "LinBiolinum_RBah.ttf"` (ya presente en el overlay
del spike 11 — no FreeSansBold, que fue una suposición de Fase A).

### B.4 Relink

```sh
source ~/emsdk/emsdk_env.sh
cd build-premake-wasm/visual
rm -f bin/pyrogenesis.js          # fuerza reempaquetado del .data
emmake make pyrogenesis config=release -j$(nproc)
# warnings esperados: curl/enet/sodium (funciones → stubs que abortan)
# comprobar: los 16 .cached.dds en el manifest del .data nuevo
```

El primer intento de link muere con los 4 vtables icu → problema 1 de la
bitácora (la investigación de vivacidad con `--why-extract` +
experimento de control es la mitad del valor del spike).

### C. Captura headless con canal de observación robusto

Arnés primero (problema 2): `visual/index.html` espeja el log del motor
a `console.log`, y el resto se apoya en eso:

```sh
# Server (verificar con curl, NUNCA con pgrep: un `pgrep -f <patrón>`
# se empareja con su propia shell → falso "server vivo" que costó un
# run entero de 4 minutos observando una pestaña con error de conexión)
cd build-premake-wasm/visual/bin && python3 -m http.server 8094 &
curl -sI http://localhost:8094/index.html | head -1   # esperar HTTP 200

# Variantes de bisección (sed sobre arguments: [] de index.html)
sed 's/arguments: \[\]/arguments: ["-nogui"]/'     index.html > index-nogui.html
sed 's/arguments: \[\]/arguments: ["-noguidraw"]/' index.html > index-noguidraw.html

# Chrome headless: el log del motor viaja por console.log → stderr del
# PROCESO NAVEGADOR, que sobrevive aunque el renderer se bloquee.
# El puerto CDP va SIEMPRE abierto: es la sonda del paso 4.
google-chrome --headless=new --user-data-dir=/tmp/gui-profile \
  --remote-debugging-port=9333 --enable-logging=stderr --no-first-run \
  "http://localhost:8094/index.html" > /tmp/gui-run.log 2>&1 &

# Leer el motor en vivo (nunca el DOM):
tail -f /tmp/gui-run.log | grep --line-buffered -E "SPIKE:|Assertion|Turn"
```

Para limpiar sin matarse a uno mismo: patrones anclados al binario
(`pkill -f "^/opt/google/chrome/chrome.*gui-profile"`), no al argumento.

Secuencia real de diagnóstico (bitácora problemas 2–4):

1. Run con GUI: llega a `SPIKE: GUI page loaded`, nunca presenta frame.
2. `-nogui`: entorno sano (frame presentado, turnos avanzando).
3. `-noguidraw`: frame presentado → el problema está solo en el Draw.
4. `Debugger.pause` con timeout sobre la pestaña colgada: sin respuesta
   → el bloqueo es nativo, no wasm. La sonda (Node ≥ 22 trae WebSocket
   global; el target id sale de `curl -s localhost:9333/json`):

   ```js
   // /tmp/cdp-pause.mjs — node /tmp/cdp-pause.mjs <targetId>
   const ws = new WebSocket(`ws://localhost:9333/devtools/page/${process.argv[2]}`);
   setTimeout(() => { console.log("SIN RESPUESTA: bloqueo NATIVO (no wasm)"); process.exit(3); }, 20000);
   ws.onopen = () => { ws.send(JSON.stringify({id:1, method:"Debugger.enable"}));
                       ws.send(JSON.stringify({id:2, method:"Debugger.pause"})); };
   ws.onmessage = e => { const m = JSON.parse(e.data);
     if (m.method === "Debugger.paused") {  // bucle wasm: aquí está el stack
       m.params.callFrames.forEach(f => console.log(f.functionName, f.url));
       process.exit(0); } };
   ```
5. Relink sin las DDS en el bundle: el mirror muestra la aserción
   `ms_singleton` + prompt interactivo — el "cuelgue GL" nunca existió.
6. Fix `LocalizePath` → siguiente aserción (`ScopedLinearAllocator`) →
   reordenar RenderFrame (GUI antes del overlay, cada `CTextRenderer`
   en su scope) → **página renderizada, replay completo con el GUI en
   pantalla**.

Captura: CDP `Page.captureScreenshot` con `captureBeyondViewport:true` y
clip al bounding rect del canvas (la ventana headless 800×600 es menor
que el canvas 1024×768: sin esto el diálogo sale cortado por el
viewport y parece un bug de render — falsa "GO con reservas").

```js
// /tmp/cdp-shot.mjs — node /tmp/cdp-shot.mjs <targetId> <salida.png>
import fs from "node:fs";
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${process.argv[2]}`);
let id = 0; const pend = new Map();
const send = (method, params={}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({id:i, method, params})); });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
ws.onopen = async () => {
  const {result:{result:{value:box}}} = await send("Runtime.evaluate", {expression:
    "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())", returnByValue:true});
  const r = JSON.parse(box);
  const m = await send("Page.captureScreenshot", {format:"png", captureBeyondViewport:true,
    clip:{x:r.x, y:r.y, width:r.width, height:r.height, scale:1}});
  fs.writeFileSync(process.argv[3], Buffer.from(m.result.data, "base64"));
  process.exit(0);
};
```

Resultado: `captura-msgbox.png` / `captura-msgbox-zoom.png`.

### D. Puertas de regresión

```sh
bash wasm-libs/verify.sh                            # REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501   # REGRESSION OK (501/501)
```

Corridas dos veces: tras los parches de Fase B (con rebuild manual
headless borrando los `.o` de los dos archivos tocados) y tras los fixes
de Fase C (GUIRenderer/main_wasm_visual no participan del build manual
headless — cero objetos `gui_` en `obj-full/` — pero la puerta se corre
igual: es la regla).
