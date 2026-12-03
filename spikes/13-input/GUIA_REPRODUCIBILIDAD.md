# Spike 13 — Input: guía de reproducibilidad (camino feliz)

Cómo reproducir el resultado del spike: el botón OK del msgbox
respondiendo a hover y click en el navegador, con evidencia capturada y
goldens intactos. Cada paso anota la decisión que evitó un problema.

Prerrequisitos: estado final del Spike 12 (rama `wasm-port` con los
parches 0001-0038, workspace premake visual en
`build-premake-wasm/visual/` ya generado, `visual-assets/` poblado,
emsdk 4.0.10, Chrome, Node ≥ 22 — trae `WebSocket` global, sin npm).

---

## A. Reconocimiento ANTES de compilar (Fase A)

No es opcional: aquí se decidió todo lo que hizo que las fases B-D
salieran al primer intento.

1. Trazar la cadena nativa completa con file:line
   (`SPIKE_INPUT.md §1`): `PumpEvents` (`main.cpp:278`) →
   `in_dispatch_event` (`lib/input.cpp:61`) → `gui_handler`
   (`GUIManager.cpp:85`) → `CGUIManager::HandleEvent` (`:374`) →
   `CGUI::HandleEvent` (`CGUI.cpp:114`) → hit-test
   (`IGUIObject.cpp:179,208`) → `IGUIButtonBehavior` → callback JS.

2. Tres hallazgos de la traza que fijaron el diseño:
   - **El evento JS `press` se dispara en el mouse-DOWN**
     (`IGUIButtonBehavior.cpp:99`), no en el release. El release del
     mismo click llega después… con la página ya cerrada.
   - **`CGUIManager::top()` aserta con la pila vacía**
     (`GUIManager.cpp:530`). En nativo es inalcanzable (main.cpp apaga
     el motor cuando `TickObjects` devuelve valor); el spike sigue
     corriendo → **guard `GetPageCount() != 0` antes de despachar,
     drenar y descartar el resto**. Sin este guard, el primer click
     exitoso habría producido un `prompt()` modal disfrazado de cuelgue
     (patrón Spike 12, problema 3).
   - **`init()` de la página corre diferido** (primer `TickObjects`,
     `GUIManager.cpp:444`): no hay `onPress` que instrumentar en
     `InitGuiPage` — el probe debe instalarse después, one-shot.

3. Verificar los sospechosos habituales ANTES de tocar código (todos
   inocuos, con la prueba en `SPIKE_INPUT.md §4`): `g_VideoMode` sin
   init (scale default 1.0, cursor null-guarded), `g_SoundManager`
   null (PlaySound guardado), `handleInputBeforeGui/AfterGui`
   inexistentes (retorno `false` silencioso), hover del botón (mismas
   texturas + `add_color` = uniform del shader ya en uso — sin LFS,
   sin técnica nueva).

## B. El parche (Fase B)

Todo en `main_wasm_visual.cpp` (commit `9f85785e98` = `0ad-patches/0039`):

- `#include "gui/CGUI.h"` — **GUIManager.h solo forward-declara CGUI**;
  sin esto, error de tipo incompleto al desreferenciar `GetActiveGUI()`
  (bitácora, problema 1). También `#include "lib/input.h"`.
- En `InitGuiPage()`: `in_add_handler(gui_handler);` — único handler de
  la pila nativa (cámara/hotkeys/consola/touch fuera de alcance).
- En `MainLoopIteration()`, antes de `TickObjects`:

  ```cpp
  if (g_State->rendererReady && g_GUI)
  {
      SDL_Event ev{};
      while (in_poll_event(ev))
          if (g_GUI->GetPageCount() != 0)
              in_dispatch_event(ev);
  }
  ```

- Cierre observable: `if (g_GUI && g_GUI->TickObjects().has_value())
  debug_printf("SPIKE: GUI page closed …")` — el valor de retorno ES el
  contrato "página raíz cerrada".
- `InstallInputProbes()` one-shot tras el tick (flag en `VisualState`):
  `Eval` en el realm de la página que **envuelve** `onPress` (el proxy
  GUI permite leer handlers, `JSInterface_GUIProxy_impl.h:223`) y añade
  `onMouseEnter/onMouseLeave`, todo logueando con el global `print`
  (→ `debug_printf` → stdout → console-mirror: el único canal que
  sobrevive a un prompt de aserción). Decisión clave: **no tocar ningún
  fichero del mod** — ni shadow en `visual-assets` ni edits en
  `binaries/data`.

Build (sin cambios de listas premake → la regla del `.a` NO aplica;
la trampa del relink sí):

```sh
cd build-premake-wasm/visual
rm -f bin/pyrogenesis.js bin/pyrogenesis.wasm
source ~/emsdk/emsdk_env.sh
emmake make -j$(nproc) config=release pyrogenesis
# warnings esperados: sodium/icu undefined (por diseño, headers-only)
```

## C. Verificación en el navegador (Fase C)

Arnés del Spike 12, sin cambios: el `index.html` de
`build-premake-wasm/visual/bin/` ya espeja el log a `console.log`.

```sh
# Server — verificar con curl, NUNCA con pgrep (se empareja a sí mismo)
cd build-premake-wasm/visual/bin && python3 -m http.server 8095 &
curl -sI http://localhost:8095/index.html | head -1     # HTTP 200

# Chrome headless. --window-size mayor que el canvas: la ventana default
# 800×600 dejaría el botón (y=~486 en viewport) demasiado justo y el
# screenshot cortado (falsa "GO con reservas" del Spike 12).
google-chrome --headless=new --user-data-dir=/tmp/spike13-profile \
  --window-size=1280,980 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  "http://localhost:8095/index.html" > /tmp/spike13-run.log 2>&1 &

curl -s localhost:9333/json   # → targetId de la página
node /tmp/cdp-input.mjs <targetId>
```

El driver (`/tmp/cdp-input.mjs`, reproducido íntegro más abajo) hace, en
orden, esperando cada log del motor antes de seguir:

1. Espera `SPIKE: input probes installed on mbButton1` (los probes solo
   existen tras el primer tick de la página).
2. Mide el canvas con `getBoundingClientRect` — **nunca asumir el
   offset**: con `--window-size=1280,980` el canvas cae en x≈119, y≈34.
3. Geometría del botón derivada de los XML (no adivinada):
   `mbMain` = 420×200 centrado → (302,284)-(722,484);
   `mbButton1` = `18 100%-46 100%-18 100%-18` → (320,438)-(704,466);
   centro canvas **(512,452)**. Punto neutro (512,350), sobre `mbText`.
4. `Input.dispatchMouseEvent mouseMoved` neutro → botón; espera
   `SPIKE: mouse ENTER mbButton1` → screenshot hover.
5. `mousePressed` (el press dispara el callback: espera
   `SPIKE: onPress mbButton1`) → `mouseReleased` → espera
   `SPIKE: GUI page closed` → screenshot final.
6. Screenshots con `Page.captureScreenshot` +
   `captureBeyondViewport:true` + clip al rect del canvas.

Evidencia del hover (sutil a escala 1:1 — ampliar y medir, no fiarse
del ojo):

```sh
magick spike13-before.png -crop 420x50+300+425 +repage spike13-before-btn.png
magick spike13-hover.png  -crop 420x50+300+425 +repage spike13-hover-btn.png
magick compare -metric RMSE spike13-before-btn.png spike13-hover-btn.png null:
# → 0.123 (12.3%): el add_color 60 42 42 del sprite Over
```

Limpieza con patrones anclados (pkill -f se empareja con su propia
shell si el patrón es laxo):

```sh
pkill -f "^/opt/google/chrome/chrome.*spike13-profile"
pkill -f "^python3 -m http.server 8095"
curl -sI --max-time 2 http://localhost:8095/ || echo "server parado"
```

Secuencia de logs esperada (orden real del run que dio GO):

```
SPIKE: GUI page loaded (1 page(s) on the stack)
SPIKE: input probes installed on mbButton1
SPIKE: first CRenderer frame presented
SPIKE: mouse ENTER mbButton1 (hover on)
SPIKE: onPress mbButton1 -> running mod callback
SPIKE: GUI page closed (msgbox promise resolved)
```

Y el replay sigue avanzando turnos durante y después de la interacción
(el input no toca la simulación — eso es la Fase D).

## D. Regresión (Fase D)

```sh
cd 0ad-wasm
bash wasm-libs/verify.sh                            # REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501   # REGRESSION OK (501/501)
```

Debe salir limpio por construcción (el headless no compila
`main_wasm_visual.cpp`), pero se corre igual: si un golden se moviera,
significaría que el input se filtró al camino determinista — parar de
inmediato.

## E. Cierre

```sh
cd 0ad && git add source/main_wasm_visual.cpp && git commit   # parche 0039
# BUILD_WASM.md → commit de documentación (0040)
git format-patch main..wasm-port -o ../0ad-patches/
# (renumera TODA la serie: los 38 previos cambian solo el "[PATCH X/40]")
```

En el wrapper: `SPIKE_INPUT.md` actualizado con §6-§9, capturas y
bitácora en `13-input/`, entrada en `spikes/README.md`, commit.

---

## Apéndice — driver CDP completo (`cdp-input.mjs`)

```js
// node cdp-input.mjs <targetId>   (Node ≥ 22: WebSocket global)
import fs from "node:fs";

const targetId = process.argv[2];
const ws = new WebSocket(`ws://localhost:9333/devtools/page/${targetId}`);
let nextId = 1;
const pending = new Map();
const logs = [];
let logWaiters = [];

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

function waitForLog(substr, timeoutMs) {
  const hit = logs.find(l => l.includes(substr));
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`TIMEOUT esperando log: ${substr}`)), timeoutMs);
    logWaiters.push({ substr, resolve: v => { clearTimeout(t); resolve(v); } });
  });
}

ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  } else if (m.method === "Runtime.consoleAPICalled") {
    const text = (m.params.args || []).map(a => a.value).join(" ");
    logs.push(text);
    logWaiters = logWaiters.filter(w => {
      if (text.includes(w.substr)) { w.resolve(text); return false; }
      return true;
    });
  }
};

async function shot(name, clip) {
  const r = await send("Page.captureScreenshot",
    { clip: { ...clip, scale: 1 }, captureBeyondViewport: true });
  fs.writeFileSync(name, Buffer.from(r.data, "base64"));
  console.log(`captura: ${name}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

ws.onopen = async () => {
  try {
    await send("Runtime.enable");
    await send("Page.enable");

    console.log("esperando probes de input…");
    await waitForLog("SPIKE: input probes installed", 120000);
    await waitForLog("SPIKE: first CRenderer frame presented", 60000).catch(() => {});
    await sleep(1500);

    const rect = JSON.parse((await send("Runtime.evaluate", {
      expression: "JSON.stringify(document.getElementById('canvas').getBoundingClientRect())",
      returnByValue: true })).result.value);
    console.log("canvas rect:", rect);
    const clip = { x: rect.x, y: rect.y, width: 1024, height: 768 };

    // mbMain (302,284)-(722,484); mbButton1 (320,438)-(704,466).
    const btn = { x: rect.x + 512, y: rect.y + 452 };
    const neutral = { x: rect.x + 512, y: rect.y + 350 };

    await shot("/tmp/spike13-before.png", clip);

    await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...neutral, buttons: 0 });
    await sleep(300);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...btn, buttons: 0 });
    await waitForLog("mouse ENTER mbButton1", 10000);
    console.log("hover confirmado por el motor");
    await sleep(700);
    await shot("/tmp/spike13-hover.png", clip);

    await send("Input.dispatchMouseEvent",
      { type: "mousePressed", ...btn, button: "left", buttons: 1, clickCount: 1 });
    await waitForLog("onPress mbButton1", 10000);
    console.log("onPress confirmado");
    await send("Input.dispatchMouseEvent",
      { type: "mouseReleased", ...btn, button: "left", buttons: 0, clickCount: 1 });
    await waitForLog("GUI page closed", 10000);
    console.log("cierre de página confirmado");
    await sleep(700);
    await shot("/tmp/spike13-after.png", clip);

    console.log("\n--- logs SPIKE capturados ---");
    logs.filter(l => l.includes("SPIKE:")).forEach(l => console.log(l));
    process.exit(0);
  } catch (err) {
    console.error("FALLO:", err.message);
    logs.slice(-25).forEach(l => console.error(l));
    process.exit(1);
  }
};
ws.onerror = () => { console.error("WS error"); process.exit(2); };
```
