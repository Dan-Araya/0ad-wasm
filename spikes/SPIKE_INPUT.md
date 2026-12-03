# Spike 13 — Input: el botón OK responde al click

**Estado: GO — hover y click funcionando en el navegador (2026-07-21).
Evidencia en §7; regresión en §8.**

Objetivo: que el botón OK del msgbox (Spike 12) responda a clicks del
navegador: hover visual, click y ejecución del callback JS. Fuera de
alcance: comandos de simulación, cámara, hotkeys reales, IME, cursores.

---

## 1. El pipeline nativo de input (traza completa)

Un click en el binario nativo recorre esta cadena:

### 1.1 Bombeo de eventos SDL

- `main.cpp:445` — cada frame, `Frame()` llama a `PumpEvents()`.
- `main.cpp:278-299` — `PumpEvents()`: bucle `while (in_poll_event(ev))`
  → `in_dispatch_event(ev)` (`main.cpp:285,295`). Al final,
  `g_TouchInput.Frame()` (`main.cpp:298`, irrelevante aquí).
- `lib/input.cpp:94-97` — `in_poll_event`: primero la cola de eventos
  prioritarios propia (`in_poll_priority_event`, usada por los hotkeys
  sintéticos), luego `SDL_PollEvent`.

Nota: `PumpEvents` abre un `ScriptRequest rq(g_GUI->GetScriptInterface())`
en `main.cpp:280` solo para serializar el evento como atributo de
profiling (`PROFILE2_ATTR`) — no es funcionalmente necesario.

### 1.2 Despacho a handlers registrados

- `lib/input.cpp:45-53` — `in_add_handler` apila hasta 10 handlers.
- `lib/input.cpp:61-77` — `in_dispatch_event` los recorre **en orden
  inverso al registro** (el último registrado ve el evento primero);
  un `IN_HANDLED` corta la cadena, `IN_PASS` continúa.
- `ps/GameSetup/GameSetup.cpp:257-295` — `InitInput()` registra la pila
  nativa completa: `game_view_handler`, `CProfileViewer::InputThunk`,
  `HotkeyInputActualHandler`, **`gui_handler`** (`:277`),
  `conInputHandler`, `touch_input_handler`, `HotkeyInputPrepHandler`,
  `GlobalsInputHandler`, `HotkeyStateChange`.
- `main.cpp:532` — el controlador añade `MainInputHandler` al final
  (se ejecuta el primero: hotkeys globales de salida, screenshot…).

**Para este spike solo `gui_handler` es necesario.** Todo lo demás sirve
a subsistemas fuera de alcance (cámara, consola, hotkeys, touch).

### 1.3 gui_handler → CGUIManager

- `gui/GUIManager.cpp:85-92` — `gui_handler`: si `g_GUI` existe,
  `return g_GUI->HandleEvent(ev)`.
- `gui/GUIManager.cpp:374-414` — `CGUIManager::HandleEvent`:
  1. Llama al global JS `handleInputBeforeGui` de la página superior
     (`:390`) con el evento y `top()->FindObjectUnderMouse()`.
  2. `top()->HandleEvent(ev)` — el GUI nativo (`:397`).
  3. Llama al global JS `handleInputAfterGui` (`:408`).

  Los globales `handleInputBeforeGui/AfterGui` **solo existen en el mod
  public** (`gui/session/input.js:535`); las páginas del mod base
  (msgbox) no los definen. Es inocuo: `ScriptFunction::Call_` hace
  `JS_GetProperty` y devuelve `false` en silencio si la propiedad es
  `undefined` (`scriptinterface/FunctionWrapper.h:247-250`) — sin
  error, sin log.

  **⚠ `top()` tiene `ENSURE(m_PageStack.size())`**
  (`gui/GUIManager.cpp:530`). Ver §5 (riesgo principal).

### 1.4 CGUI::HandleEvent — estado del ratón y hit-testing

`gui/CGUI.cpp:114-291`:

- `SDL_MOUSEMOTION` (`:150-159`): actualiza
  `m_MousePos = (ev.motion.x / g_VideoMode.GetScale(), …)` (`:155`) y
  recorre el árbol con `GUIM_MOUSE_MOTION`.
- `SDL_MOUSEBUTTONDOWN` (`:162-174`): registra el botón en
  `m_MouseButtons`.
- `:178-181`: para eventos de botón, `m_MousePos` se actualiza desde
  `ev.button.x/y` (también dividido por `GetScale()`).
- `:184-185`: el objeto con foco puede interceptar (`PreemptEvent`,
  por defecto `IN_PASS` — `ObjectBases/IGUIObject.h:295`).
- **Hit-testing** (`:189`): `FindObjectUnderMouse()`
  (`gui/CGUI.cpp:449-454`) recorre el árbol saltando
  ocultos/ghost/fuera de límites y elige con
  `IGUIObject::ChooseMouseOverAndClosest`
  (`ObjectBases/IGUIObject.cpp:208-226`): `IsMouseOver()` =
  `PointInside(m_MousePos)` sobre el área real del objeto
  (`IGUIObject.cpp:179-185`), desempate por Z bufferizada.
- **Hover** (`:196`): `UpdateMouseOver` sobre todo el árbol
  (`IGUIObject.cpp:187-206`): dispara `GUIM_MOUSE_ENTER` /
  `GUIM_MOUSE_OVER` ("MouseMove") / `GUIM_MOUSE_LEAVE` y mantiene
  `m_MouseHovering`.
- **Click** (`:198-218`): en `SDL_MOUSEBUTTONDOWN` izquierdo:
  `SetFocusedObject(pNearest)` y
  `pNearest->SendMouseEvent(GUIM_MOUSE_PRESS_LEFT, "MouseLeftPress")`.
- **Release** (`:231-264`): `GUIM_MOUSE_RELEASE_LEFT` (o doble click
  por tiempo, `timer_Time()`), luego `ResetStates` + recálculo del
  hover en todo el árbol.

### 1.5 IGUIObject → comportamiento de botón → callback JS

- `ObjectBases/IGUIObject.cpp:405-451` — `SendMouseEvent`: llama a
  `HandleMessage(msg)` (cadena C++) y, si hay handler JS registrado
  para ese evento, construye el objeto `mouse` (`x`, `y`, `buttons`) y
  llama a `ScriptEvent`.
- `ObjectBases/IGUIButtonBehavior.cpp:91-101` — con
  `GUIM_MOUSE_PRESS_LEFT`: `PlaySound(m_SoundPressed)` +
  `SendEvent(GUIM_PRESSED, "Press")` + `m_Pressed = true`.
  **El evento JS `press` se dispara en el mouse-down, no en el
  release.** El release solo hace `ResetStates` (`:131-134`).
- `ObjectBases/IGUIObject.cpp:453-472` — `ScriptEvent`: busca el
  handler en `m_ScriptHandlers` y lo invoca con
  `JS_CallFunctionValue` (`:465`) en el realm de la página.

### 1.6 El callback del msgbox y el cierre de página

- `mods/mod/gui/msgbox/msgbox.js:27-30` — `init()` devuelve la promesa
  de `setButtonCaptionsAndVisibility`.
- `mods/mod/gui/common/utilities.js:24-38` —
  `buttons[i].onPress = resolve.bind(null, i)`: **el click resuelve la
  promesa de cierre de la página con el índice del botón**.
- `gui/GUIManager.cpp:431-474` — `CGUIManager::TickObjects`:
  `RunJobs()` (`:450`) ejecuta las continuaciones de la promesa;
  `MaybeClose` (`:285-329`) ve la promesa resuelta y devuelve
  `Close{arg=0}`; la página se saca de la pila (`:460`). Con la pila
  vacía, `TickObjects` devuelve un valor (`:466`) que en `main.cpp:468`
  significa "salir" — el spike lo ignora, así que el efecto observable
  es **el msgbox desaparece de pantalla** (además del log).

## 2. Qué hace hoy el entry point del spike y qué falta

`main_wasm_visual.cpp` (rama `wasm-port`):

- `main()` (`:662-715`) inicializa VFS/script/perfilado y arranca
  `emscripten_set_main_loop(MainLoopIteration, 0, 0)` (`:713`).
- `MainLoopIteration` (`:628-658`): paso de replay → `g_GUI->TickObjects()`
  → `RenderFrame()`. **Nunca llama a `SDL_PollEvent` ni a
  `in_dispatch_event`; no hay ningún `in_add_handler`.** Los eventos que
  el port SDL de Emscripten encola desde el navegador se acumulan sin
  consumirse.
- SDL sí está inicializado en modo visual: `SDL_Init(SDL_INIT_VIDEO)`
  (`:295`) y `SDL_CreateWindow(1024,768)` (`:308`) en
  `InitBackendDevice`.
- `InitGuiPage` (`:396-413`) crea `g_GUI` y abre `page_msgbox.xml`.

**Qué falta exactamente (mínimo suficiente):**

1. Registrar `gui_handler` con `in_add_handler` tras crear `g_GUI`
   (fiel a la ruta nativa y gratis), o llamar `g_GUI->HandleEvent(ev)`
   directo — equivalente cuando el único handler es el GUI.
2. Bombear en `MainLoopIteration`, antes de `TickObjects`:
   `SDL_Event ev; while (in_poll_event(ev)) in_dispatch_event(ev);`
   condicionado a `rendererReady` (en `-norender` SDL nunca se
   inicializa) **y a `g_GUI->GetPageCount() != 0`** (ver §5.1).

No hace falta nada más de la pila nativa: ni hotkeys, ni consola, ni
touch, ni `GlobalsInputHandler` (sus globals `g_mouse_x/y` no los lee
la ruta CGUI, que usa su propio `m_MousePos`).

## 3. SDL bajo Emscripten

- El build visual usa el **port SDL2 oficial de Emscripten**
  (`-sUSE_SDL=2`, `build/premake/emscripten5.lua:65,130`): SDL2 real
  compilado a wasm con backend de vídeo/eventos "emscripten".
- Al hacer `SDL_Init(SDL_INIT_VIDEO)` + `SDL_CreateWindow`, ese backend
  registra callbacks DOM (`mousedown`, `mouseup`, `mousemove`, rueda…)
  sobre `Module.canvas` y los traduce a `SDL_MOUSEMOTION` /
  `SDL_MOUSEBUTTONDOWN/UP` en la cola normal de SDL. **No hay que tocar
  nada en el lado HTML/JS para el ratón**: `SDL_PollEvent` los devuelve.
- **Foco:** los eventos de ratón no requieren foco del canvas (llegan
  por posición). Solo el teclado exigiría foco/tabindex — fuera de
  alcance.
- **Escalado de coordenadas:** dos capas a vigilar:
  1. *Navegador:* SDL convierte coordenadas de cliente a coordenadas de
     canvas usando el bounding rect. En nuestro arnés
     (`wasm-libs/build-visual/index.html:14-15,23`) el tamaño CSS
     (1024×768) y el atributo del canvas (1024×768) **coinciden**, y no
     se pide `SDL_WINDOW_ALLOW_HIGHDPI`, así que la relación es 1:1.
     Verificación empírica barata en Fase C: loguear `ev.button.x/y` en
     el primer click y compararlo con la posición conocida del botón.
  2. *Motor:* `CGUI` divide por `g_VideoMode.GetScale()`
     (`CGUI.cpp:155,180`). Ver §4: vale 1.0 en este build.

## 4. Globals que toca la ruta y su estado en el spike

| Global | Uso en la ruta | Estado en el spike | Riesgo |
|---|---|---|---|
| `g_GUI` | gui_handler, TickObjects | inicializado (`InitGuiPage`) | — |
| `g_VideoMode` | `GetScale()` en `CGUI.cpp:155,180,458` | objeto global plano, **nunca `InitSDL()`**; `m_Scale = 1.0f` por defecto (`ps/VideoMode.h:155`, `ps/VideoMode.cpp:771-773`) | ninguno: 1.0 es el valor correcto para canvas 1:1 |
| `g_VideoMode` (cursor) | `ResetCursor()` en `SGUIPage::LoadPage` (`GUIManager.cpp:185`) y `SetCursor` vía JS | `m_Cursor == nullptr` → ambos son no-op guardado (`VideoMode.cpp:990-998`) | ninguno (ya se ejercitó en Spike 12 al cargar la página) |
| `g_SoundManager` | `PlaySound` en enter/leave/press (`IGUIButtonBehavior.cpp:74,79,98`) | `nullptr` (CONFIG2_AUDIO=0) | ninguno: `IGUIObject::PlaySound` está guardado (`IGUIObject.cpp:499-503`) |
| Hotkeys (`LoadHotkeys`, `HotkeyInputPrepHandler`…) | solo si se despachan eventos sintéticos `SDL_HOTKEY*` (`ps/Hotkey.h:50`, tipos `SDL_USEREVENT_`+n) | no registrados; nadie genera esos eventos | ninguno: la rama `SDL_HOTKEY*` de `CGUI::HandleEvent` (`:118`) nunca se toma. El `mbCancelHotkey` del msgbox queda inerte (documentar como fuera de alcance) |
| `g_ConfigDB` | ya inicializado por el spike (`InitBackendDevice`) | ok | — |
| `handleInputBeforeGui/AfterGui` (JS) | `CGUIManager::HandleEvent` | no definidos en el mod base | ninguno: retorno `false` silencioso (`FunctionWrapper.h:249`) |
| `timer_Time` (doble click) | `CGUI.cpp:238` | inicializado por `EarlyInit` | — |
| `g_TouchInput` | solo en el `PumpEvents` nativo | no lo llamaremos | — |

**ENSURE previsto más probable:** no en un singleton sin inicializar,
sino en `CGUIManager::top()` — ver §5.1. Es el análogo de esta iteración
al hook de gpuskinning (Spike 10) y a `g_L10n` (Spike 12).

## 5. Riesgos identificados

### 5.1 ENSURE en `top()` tras cerrar la página (riesgo principal)

Secuencia real del click: `MOUSEBUTTONDOWN` dispara `press` → la
promesa se resuelve → **en el mismo frame**, `TickObjects` saca la
página de la pila → la pila queda vacía. El `MOUSEBUTTONUP` del mismo
click llega en un frame posterior → `gui_handler` → `HandleEvent` →
`top()` → `ENSURE(m_PageStack.size())` (`GUIManager.cpp:530`) →
`debug_OnAssertionFailure` → `prompt()` modal que mata la conexión CDP
y parece un cuelgue (patrón Spike 12, problema 3).

Mitigación: condicionar el bombeo/despacho a
`g_GUI->GetPageCount() != 0`. En nativo no ocurre porque `main.cpp`
apaga el motor cuando `TickObjects` devuelve valor.

### 5.2 El hover se renderiza por primera vez — riesgo bajo

`CButton::Draw` elige sprite con `GetButtonSprite`
(`IGUIButtonBehavior.cpp:141-153`; `CButton.cpp:40-41,93`). Para el
estilo `ModernButtonRed` del msgbox
(`mods/mod/gui/common/modern/styles.xml:162-166`):

- `sprite_over` = `ModernButtonRedOver`
  (`modern/sprites.xml:384-430`): **las mismas texturas PNG** que el
  sprite normal (ya empaquetadas y renderizadas en Spike 12) más
  `<effect add_color="60 42 42 0">`.
- `sprite_pressed` = `ModernButtonRed` (idéntico al normal).

`add_color`/`grayscale` no son shaders nuevos: son uniforms del mismo
shader canvas2d ya en uso (`GUIRenderer.cpp:224-243`,
`Canvas2D.cpp:60-83`). No hay texturas nuevas, no hay técnicas nuevas,
no hay riesgo de punteros LFS. Riesgo residual: ninguno identificado
más allá de "primera vez que se pinta esa rama".

### 5.3 Tooltips en el mouse-motion — inerte

`CGUI::TickObjects` ya llama `m_Tooltip.Update(FindObjectUnderMouse(),…)`
(`CGUI.cpp:353`) cada frame desde Spike 12 (con el ratón en (0,0)). Los
botones del msgbox no definen tooltip, así que el hover real no activa
esa ruta. Sin acción.

### 5.4 Vivacidad wasm-ld

No se añade ningún subsistema nuevo al link (input.cpp ya está
compilado — `in_reset_handlers` etc. los usa el arranque común; el
cambio es solo en `main_wasm_visual.cpp`). Riesgo de "undefined symbol:
vtable" ~nulo, pero si aparece, aplicar el método del Spike 12
(problema 1).

## 6. Fase B — lo que se conectó

Un único parche atómico en `wasm-port`
(**commit `9f85785e98`, respaldado como `0ad-patches/0039`**), todo
dentro de `main_wasm_visual.cpp` (ya guardado por `OS_EMSCRIPTEN`).
Lo implementado coincide con el plan de Fase A:

1. `#include "lib/input.h"` + `#include "gui/GUIManager.h"` (ya está).
2. En `InitGuiPage()`: `in_add_handler(gui_handler);`.
3. En `MainLoopIteration()`, antes de `TickObjects`:

   ```cpp
   if (g_State->rendererReady && g_GUI && g_GUI->GetPageCount() != 0)
   {
       SDL_Event ev{};
       while (in_poll_event(ev))
           in_dispatch_event(ev);
   }
   ```

4. Evidencia propia para hover y click, sin tocar los ficheros del mod:
   `InstallInputProbes()`, un `Eval` one-shot en el realm de la página
   (tras el primer `TickObjects`, porque `init()` corre diferido y antes
   no existe `onPress`). El proxy JS de los objetos GUI permite *leer*
   los handlers (`JSInterface_GUIProxy_impl.h:223-232`), así que
   `onPress` se **envuelve** (log + callback original del mod, que sigue
   cerrando la página) y se añaden `onMouseEnter`/`onMouseLeave`. Los
   probes usan el global `print` (→ `debug_printf` → stdout →
   console-mirror; `ScriptInterface.cpp:146-160`), el único canal que
   sobrevive a un prompt de aserción. El cierre de página se loguea
   desde el valor de retorno de `TickObjects` (el contrato que en nativo
   significa "apagar el motor", §5.1).

Build: `emmake make config=release pyrogenesis` en
`build-premake-wasm/visual/` (borrando antes `bin/pyrogenesis.js` —
trampa del relink). Sin cambios de listas premake → la regla del `.a` no
aplica. Un solo error de compilación (faltaba `#include "gui/CGUI.h"`:
`GUIManager.h` solo forward-declara `CGUI`).

## 7. Fase C — hover y click verificados en el navegador

Arnés del Spike 12: server HTTP verificado con `curl`, Chrome headless
con CDP (`--enable-logging=stderr`), driver Node con `WebSocket` global
(`Input.dispatchMouseEvent` + `Page.captureScreenshot` con
`captureBeyondViewport` y clip al bounding rect del canvas). Secuencia:
mover a un punto neutro (sobre `mbText`) → mover al centro del botón
(canvas `(512,452)`; geometría §6 del driver) → captura hover → mouse
down → mouse up.

Log del motor capturado (orden real, primer intento):

```
SPIKE: GUI page loaded (1 page(s) on the stack)
SPIKE: input probes installed on mbButton1
SPIKE: first CRenderer frame presented
SPIKE: mouse ENTER mbButton1 (hover on)
SPIKE: onPress mbButton1 -> running mod callback
SPIKE: GUI page closed (msgbox promise resolved)
```

- **Hover**: `13-input/spike13-before.png` vs `spike13-hover.png`;
  recortes del botón en `spike13-{before,hover}-btn.png` — el sprite
  `Over` (`add_color 60 42 42`) aclara visiblemente el botón
  (RMSE del recorte: 12.3%). Es la primera vez que ese estado se
  renderiza en el port.
- **Click**: el wrapper de `onPress` logueó y ejecutó el callback real
  del mod (el `resolve` de la promesa de cierre); la página se sacó de
  la pila y el msgbox desapareció (`spike13-after.png`, con el replay
  siguiendo en turno 19 — el guard de §5.1 descartó el mouse-up
  tardío: ninguna aserción, ningún cuelgue).
- El replay continuó con `hashes ok` avanzando durante toda la
  interacción (el input no toca la simulación).

## 8. Fase D — regresión

Cambios solo en `main_wasm_visual.cpp`, que el build headless no
compila; los goldens no deben moverse.

- `verify.sh` (mainland, 200 turnos): **REGRESSION OK — 200/200**.
- `verify.sh verify2_commands.txt 501` (3-AI): **REGRESSION OK —
  501/501**.

## 9. Veredicto

**GO.** El click del navegador llega al objeto GUI correcto por la
cadena nativa completa (SDL port Emscripten → `in_dispatch_event` →
`gui_handler` → `CGUIManager` → hit-test de `CGUI` → `IGUIObject` →
`IGUIButtonBehavior` → callback JS del mod), con hover renderizado y
regresión limpia. Un parche (0039), cero cambios en el build headless,
cero cambios en ficheros del mod.

## 10. Fuera de alcance (mapa para el siguiente spike)

- **Comandos de simulación**: exigirían `game_view_handler`, selección,
  y sobre todo `CGame`+`TurnManager` aceptando comandos locales — es el
  canal que graba el replay determinista. Ni un evento debe llegar ahí
  en este spike (la ruta conectada termina en `CGUIManager`).
- **Cámara** (`game_view_handler`), **hotkeys reales** (`LoadHotkeys` +
  los 4 handlers de hotkey), **IME/edición de texto**
  (`SDL_StartTextInput`, foco de teclado del canvas), **cursores**
  (`g_VideoMode.InitSDL` + `CCursor`): no conectados.
