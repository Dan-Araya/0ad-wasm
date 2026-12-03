# Bitácora de problemas — Spike GUI (12-gui-real)

Problemas en orden de aparición, con síntoma, causa raíz, fix y lección.
Informe principal: `../SPIKE_GUI.md`.

---

## Fase A (reconocimiento, 2026-07-18)

### Problema 0 — El guard de `JSI_L10n::L10nGetter` es inoperante (bug upstream, descubierto por inspección, aún no disparado)

- **Síntoma (previsto):** cualquier `Engine.Translate(...)` desde JS de GUI
  sin L10n inicializada abortaría el wasm con un fallo de `ENSURE`, a pesar
  de que el código aparenta manejar ese caso con un `LOGERROR` + nullptr.
- **Causa raíz:** `i18n/scripting/JSInterface_L10n.cpp` escribe
  `if (!g_L10n.IsInitialised())`, pero `g_L10n` es la macro
  `L10n::GetSingleton()` (`i18n/L10n.h:42`). En C++ la expresión-objeto de
  una llamada a miembro estático se evalúa: `GetSingleton()` ejecuta
  `ENSURE(ms_singleton)` (`ps/Singleton.h:52`) y aborta antes de llegar a
  `IsInitialised()`. Mismo patrón en `TranslateArray`. El guard nunca pudo
  funcionar en ninguna plataforma; upstream no lo nota porque el juego
  siempre crea L10n en Init.
- **Fix (planificado para Fase B):** llamar al estático por su clase,
  `L10n::IsInitialised()`, en `L10nGetter` y `TranslateArray`. Portable,
  sin guard OS_EMSCRIPTEN, candidato a upstream.
- **Lección:** un guard que se lee correcto puede ser letra muerta por
  semántica de evaluación; verificar los guards de singletons EXPANDIENDO
  las macros antes de confiar en ellos como red de seguridad.

---

## Fase B (2026-07-19/20)

### Problema 1 — Al instanciar el GUI, el link muere con `undefined symbol: vtable for icu_74::*` (4 símbolos de DATOS)

- **Síntoma:** con los tres parches aplicados (FontMetrics, fix L10n,
  entry point con `InitGuiPage`), `emmake make pyrogenesis` falla:
  `wasm-ld: error: bin/libengine.a(L10n.o): undefined symbol: vtable for
  icu_74::{UnicodeString,Replaceable,UObject,ByteSink}`. El mismo
  workspace linkeaba perfecto el 18-jul.
- **Investigación (el porqué importa más que el fix):** la primera
  hipótesis — "instanciar el GUI extrae por primera vez la cadena
  `GUIManager.o → ScriptFunctions.o → JSInterface_L10n.o → L10n.o`" — es
  FALSA, y se demostró con `wasm-ld --why-extract` sobre los dos links
  (con el entry point viejo vía `git stash`, y con el nuevo):
  **ambos** links extraen `GameSetup.o` (por `g_ScriptContext`, definido
  ahí), `L10n.o` (por `L10n::L10n()` desde GameSetup.o) y los 43 miembros
  de `libgui.a` (lld extrae por referencia, sin importar el orden de
  archives ni `--start-group`). La diferencia real es la **vivacidad**:
  con `-sERROR_ON_UNDEFINED_SYMBOLS=0`, wasm-ld solo convierte en error
  duro los símbolos de DATOS indefinidos referenciados desde secciones
  **vivas** (post-GC); las funciones indefinidas se importan como stubs
  que abortan al llamarse. En el build viejo todo el GUI extraído era
  código muerto → las relocaciones a vtables icu (en los ctors inline
  débiles `icu::UnicodeString()`/`Replaceable()`/`UObject()`/`ByteSink()`
  emitidos dentro de `L10n.o`) quedaban en secciones GC'd → toleradas.
  `InitGuiPage` hace vivo `GuiScriptingInit`, que hace vivos los registros
  JSI; dos caminos marcaban vivo código icu de `L10n.o`:
  1. `JSI_L10n::RegisterScriptFunctions` registra punteros a miembro de
     `L10n` (`GetSupportedLocaleDisplayNames`, `FormatDecimalNumberIntoString`,
     `FormatMillisecondsIntoDateString` — todos construyen
     `icu::UnicodeString`).
  2. `JSI_Debug::GetBuildDate/GetBuildTimestamp` (registrados por el mismo
     GuiScriptingInit) llaman `g_L10n.ParseDateTime`/`LocalizeDateTime`.
  El mapeo relocación→función se hizo con `llvm-objdump -r` +
  `llvm-nm --print-size` (los offsets de las relocs a vtable caen dentro
  de los ctors inline; un grafo de llamadas ascendente desde ahí da los 4
  miembros de L10n culpables, y un grep da el único llamador externo
  vivo: JSInterface_Debug.cpp:71).
- **Fix (dos parches OS_EMSCRIPTEN):**
  1. `JSInterface_L10n.cpp`: bajo `OS_EMSCRIPTEN`, registrar la familia
     `Translate*` como **funciones identidad** (sin nombrar ningún miembro
     de `L10n`); el API de gestión de locales queda sin registrar (llamarlo
     desde JS = TypeError capturable, no abort del wasm). Los usos vivos
     restantes de L10n (`CGUI.cpp` `translate=`, `COList`, `LocalizePath`)
     van a `L10n::Translate*`/tinygettext puro, sin tocar icu — pueden
     seguir resolviendo contra `L10n.o` porque sus secciones no tienen
     relocaciones icu.
  2. `JSInterface_Debug.cpp`: bajo `OS_EMSCRIPTEN`, `GetBuildDate` devuelve
     `__DATE__` crudo y `GetBuildTimestamp` `std::time(nullptr)`.
- **Lección:** en wasm-ld el peligro no es "qué se extrae" sino "qué está
  VIVO": `-sERROR_ON_UNDEFINED_SYMBOLS=0` perdona funciones indefinidas
  (stub que aborta al llamar) pero NO datos indefinidos vivos (vtables) —
  y encender un subsistema puede convertir en vivas relocaciones que
  llevaban meses extraídas y muertas. `--why-extract` responde "por qué
  está aquí"; para "por qué está vivo" hay que mapear relocaciones a
  funciones. El experimento de control (relinkear el entry point viejo con
  el resto de cambios intactos) fue lo que descartó la hipótesis falsa.

---

## Fase C (2026-07-20/21)

### Problema 2 — Toda la maquinaria de captura headless muere cuando el motor se cuelga: el DOM no se puede leer y el CDP no responde

- **Síntoma:** con la página GUI cargando, la receta de captura del spike 10
  (`--virtual-time-budget` + `--dump-dom`) se queda colgada indefinidamente
  (su propio `--timeout` nunca dispara, DOM de 0 bytes tras 25 min). Un
  segundo intento por CDP (`Runtime.evaluate`, y luego incluso
  `Debugger.enable`/`Debugger.pause`) tampoco responde nunca.
- **Causa raíz:** el hilo principal del renderer estaba bloqueado en código
  **nativo** del navegador (ver problema 3: un `prompt()` modal de
  Emscripten). V8 no puede interrumpir un hilo que no está ejecutando
  JS/wasm: `Debugger.pause` solo pausa en el siguiente check de interrupción,
  que nunca llega. Todo canal que dependa del main thread del renderer
  (DOM, evaluate, pause, screenshot) muere con él.
- **Fix (arnés, no motor):** `wasm-libs/visual/index.html` ahora **espeja
  cada línea del log del motor a `console.log`**. Chrome con
  `--enable-logging=stderr` escribe las líneas de consola en su stderr
  desde el proceso del navegador, que sigue vivo aunque el renderer se
  bloquee. El log en vivo del motor queda en un archivo consultable con
  `tail`/`grep` sin tocar la pestaña. Además el Chrome de diagnóstico se
  lanza siempre con `--remote-debugging-port`, y el veredicto
  "¿wasm colgado o nativo bloqueado?" se obtiene con un `Debugger.pause`
  con timeout: si pausa, hay stack wasm; si no, el bloqueo es nativo.
- **Lección:** el canal de observación debe sobrevivir al fallo que se
  quiere observar. Para un motor wasm en navegador, el único canal robusto
  es el stderr del proceso navegador (console mirror), no el DOM ni el CDP
  del renderer. Y un `Debugger.pause` que no responde es en sí mismo un
  dato: el bloqueo no está en wasm.

### Problema 3 — "Cuelgue" en el primer draw del GUI: `ENSURE(ms_singleton)` de L10n vía `GUIRenderer::UpdateDrawCallCache` + prompt interactivo de aserción

- **Síntoma:** el run con GUI llega a `SPIKE: GUI page loaded` y nunca
  presenta frame. Sin log de error visible al principio (el mirror de
  consola del problema 2 es lo que después lo hizo visible): parecía el
  perfil exacto de un bloqueo GL nativo, y los dos sospechosos designados
  eran la subida DXT5 sin mipmaps y `SetScissors`.
- **Bisección (dos palancas):**
  1. Flag nuevo `-noguidraw` (carga y tickea la página, salta solo
     `g_GUI->Draw()`): el frame se presenta → `TickObjects`/JS absueltos;
     el problema está dentro del Draw.
  2. Relink sin los 16 `.cached.dds` en el bundle: en vez de colgarse
     "distinto", el mirror de consola mostró la verdad en ambas variantes:
     `Assertion failed: "ms_singleton" — Singleton.h:52 (GetSingleton)`
     seguido de `(C)ontinue, (S)uppress, (B)reak, ...` — **el "cuelgue" era
     el prompt interactivo de `debug_OnAssertionFailure` esperando stdin
     para siempre** (bajo Emscripten es un `prompt()` modal nativo, lo que
     explica el CDP muerto del problema 2). DXT5 y SetScissors inocentes:
     con el fix, ambos caminos funcionaron a la primera.
- **Causa raíz:** `gui/GUIRenderer.cpp` (UpdateDrawCallCache) llama
  `g_L10n.LocalizePath(...)` al resolver el nombre de textura de cada
  sprite en draw-time. `g_L10n` es la macro `L10n::GetSingleton()` y este
  host nunca construye L10n (no puede: su constructor arrastra icu, que no
  existe en wasm — problema 1). Primer draw de un sprite con textura →
  `ENSURE(ms_singleton)` → prompt eterno.
- **Fix (portable, sin guard, mismo patrón que el problema 0):**
  `L10n::IsInitialised() ? g_L10n.LocalizePath(name) : name`. Cualquier
  host que dibuje GUI sin L10n (tests incluidos) se beneficia; candidato a
  upstream junto con el fix del problema 0.
- **Lección:** un síntoma de "bloqueo GL" puede ser una aserción cuyo
  reporte es interactivo: bajo Emscripten `debug_OnAssertionFailure`
  bloquea el hilo en nativo y es indistinguible desde fuera de un cuelgue
  de driver. Antes de cazar el camino GL exótico, asegurarse de que las
  aserciones sean visibles (console mirror) — las dos "primeras
  ejecuciones GL" señaladas resultaron inocentes, pero solo se pudo saber
  con el canal de observación correcto.

### Problema 4 — Segunda aserción en el primer draw: `ScopedLinearAllocator` no admite anidamiento (dos `CTextRenderer` vivos)

- **Síntoma:** con el fix del problema 3, nueva aserción:
  `LinearAllocator.h:125 (ScopedLinearAllocator)`,
  `m_Allocator.GetSize() == 0`.
- **Causa raíz:** cada `CTextRenderer` abre un `ScopedLinearAllocator`
  sobre el alocador de frame único de `CRenderer`
  (`GetLinearAllocator()`), y su constructor exige el alocador **vacío**
  (el TODO en `ps/memory/LinearAllocator.h` documenta que la estructura en
  árbol no está implementada: solo puede vivir uno a la vez). El
  RenderFrame del spike mantenía vivo el `CTextRenderer` del overlay de
  texto mientras `CGUI::Draw` creaba el suyo para las captions.
- **Fix (entry point, no motor):** reordenar RenderFrame: primero
  `g_GUI->Draw(canvas)`, después el overlay del spike dentro de su propio
  bloque `{}` (que además es el orden nativo: debug text encima del GUI).
- **Lección:** el alocador de frame de CRenderer es un recurso exclusivo
  no reentrante; cualquier host que dibuje texto propio + GUI debe
  secuenciar los `CTextRenderer`, nunca solaparlos. La aserción existe
  exactamente para esto — esta vez sí fue visible a la primera gracias al
  arnés del problema 2.

---

## Trampas conocidas a vigilar en las fases B–C (pre-registradas)

- **`ar rcs` no borra miembros obsoletos** (spike 11, problema 2): tras
  cualquier cambio de lista de archivos en premake, borrar el `.a`
  afectado (`libgraphics.a` por FontMetrics.cpp) y `bin/pyrogenesis.js`
  antes de rehacer. Aplicar SIEMPRE aunque el cambio solo añada miembros.
- **Incrementalidad por existencia de objeto:** el relink no reempaqueta
  `pyrogenesis.data` si no se fuerza (`rm bin/pyrogenesis.js`) — los
  `.cached.dds` nuevos del overlay no entrarían.
- **Nuevos caminos GL a observar en Fase C:** primera ejecución real de
  `SetScissors` (clipping de CGUIText/DrawSprite) y primera carga DXT5
  sin mipmaps por S3TC. Patrón histórico: spike 10 → `glMapBuffer`,
  spike 11 → client-side arrays.
- **`translate()` extraviado:** el happy path del msgbox no traduce, pero
  si aparece un abort en `init()`, sospechar primero de una llamada L10n
  no prevista (el fix del problema 0 lo convierte en error JS logueable).
