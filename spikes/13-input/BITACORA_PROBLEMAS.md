# Spike 13 — Input: bitácora de problemas

Convención de los spikes anteriores: cada entrada con síntoma, causa raíz,
fix y lección. Se registran también los riesgos anticipados en Fase A que
NO se materializaron, con su análisis.

---

## A-1. ENSURE en `CGUIManager::top()` con la pila vacía — anticipado en Fase A, ¿bug upstream o artefacto del spike?

**Síntoma previsto (no llegó a ocurrir):** tras el click en OK, la página
se cierra en `TickObjects`; el `SDL_MOUSEBUTTONUP` del mismo click llega
en un frame posterior → `gui_handler` → `CGUIManager::HandleEvent` →
`top()` → `ENSURE(m_PageStack.size())` (`gui/GUIManager.cpp:530`) →
`debug_OnAssertionFailure` → `prompt()` modal que mata CDP y se disfraza
de cuelgue (patrón del Spike 12, problema 3).

**Análisis bug vs artefacto:** es **artefacto del spike, no bug de
0 A.D.** En el flujo nativo el estado "pila vacía + bombeo de eventos"
es inalcanzable: la pila solo se vacía dentro de `TickObjects`
(`MaybeClose` + `pop_back`, `GUIManager.cpp:452-467`), y en ese mismo
instante `TickObjects` devuelve un valor que `main.cpp:468-470` traduce
en `g_Shutdown = Quit/RestartAsAtlas`; el bucle principal sale antes del
siguiente `PumpEvents`. Dentro de un mismo frame tampoco hay ventana: el
bombeo (`main.cpp:445`) ocurre *antes* de `TickObjects` (`main.cpp:468`),
y resolver la promesa en el mouse-down no saca la página de la pila hasta
el `RunJobs` de `TickObjects`. Es decir: el contrato nativo es "cuando la
pila raíz se cierra, el motor se apaga", y este spike lo rompe adrede
(sigue corriendo el replay y renderizando). Por tanto **no es candidato
upstream** (a diferencia de los fixes de L10n del Spike 12); el guard
`GetPageCount() != 0` en el entry point del spike es el fix correcto y
completo. Los eventos tardíos se drenan y descartan para no acumular la
cola SDL.

**Lección:** cuando un entry point parcial ignora el valor de retorno de
un subsistema (aquí `TickObjects`), está ignorando parte de su contrato;
los ENSURE que protegen ese contrato aparecerán en el spike aunque jamás
se disparen en nativo.

## A-2. Riesgos de Fase A que no se materializaron (verificación)

- `g_VideoMode` sin `InitSDL()`: `GetScale()` devuelve el default 1.0f
  (`ps/VideoMode.h:155`) — correcto para el canvas 1:1; el cursor es
  no-op con `m_Cursor == nullptr` (`ps/VideoMode.cpp:990-998`).
- `g_SoundManager == nullptr` en enter/leave/press:
  `IGUIObject::PlaySound` guardado (`IGUIObject.cpp:499-503`).
- `handleInputBeforeGui/AfterGui` inexistentes en el mod base:
  `ScriptFunction::Call_` devuelve `false` en silencio
  (`FunctionWrapper.h:247-250`).
- Hover por primera vez: `ModernButtonRedOver` reusa las texturas ya
  empaquetadas + `add_color` (uniform del shader canvas2d ya en uso,
  `GUIRenderer.cpp:224-243`, `Canvas2D.cpp:60-83`). Sin texturas nuevas,
  sin riesgo LFS, sin técnica nueva.
- Vivacidad wasm-ld: sin cambios de listas premake ni subsistemas nuevos
  en el link (`lib/input.cpp` ya estaba compilado); no aparecieron
  vtables ICU.

## 1. Error de compilación: `CGUI` incompleto en el entry point

**Síntoma:** `member access into incomplete type 'CGUI'` al compilar
`main_wasm_visual.cpp` (en `GetActiveGUI()->GetScriptInterface()`).

**Causa raíz:** `gui/GUIManager.h` solo forward-declara `CGUI`
(`GUIManager.h:40`); hasta este spike el entry point no desreferenciaba
el `shared_ptr<CGUI>`.

**Fix:** `#include "gui/CGUI.h"`.

**Lección:** trivial, pero registrado por completitud: fue el único
problema real de las fases B-D. Hover y click funcionaron al primer
run del arnés CDP.
