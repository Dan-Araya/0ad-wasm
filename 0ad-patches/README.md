# Parches locales sobre `0ad/` — serie de la rama `wasm-port`

Respaldo de la rama `wasm-port` del repo interno `0ad/` (que NO se versiona en
este repo — es un clon de upstream). Con estos parches, `0ad/` es 100%
reconstruible: clon fresco de upstream en el commit indicado + `git am`.

**Estado de referencia:** commit upstream `62e116340e` ("Remove POSIX rename
wrapper"), rama `main` en ese commit y rama `wasm-port` = `main` + esta serie
de 99 commits (13 de la fase headless + 2 del spike visual 07 + 4 del spike
buildsystem 08 + 1 del spike nativo 09 + 7 del spike terreno real 10 + 5 del
spike texto real 11 + 6 del spike GUI 12 + 2 del spike input 13 + 4 del
spike ICU/L10n 14 + 3 del spike de datos ICU 15 + 5 del spike del menú
principal 16 + 4 del arranque real 17 + 2 de persistencia 18 + 2 de
arquitectura de assets 20 + 2 de CGameView/actor 21 + 1 de higiene
documental + 4 de cámara/frame 22 + 3 de comando humano 23 + 1 de unidad
animada 24A + 3 de selección de sesión 24B + 4 de partida desde el menú 25 +
2 del cierre de partida 26 + 5 del arte de escena 27 + 5 de la palanca del
frame 29 + 1 de la validación alfa del Spike 31 + 1 de mapas de IA del Spike 33 +
1 del arte de Mainland del Spike 34 + 1 del diagnóstico del Spike 39 +
1 de la vista adaptable del Spike 40 + 1 de la vista panorámica del Spike 41 +
1 del control de pantalla completa del Spike 42 + 2 del Spike 43).
El worktree está limpio:
todo cambio local vive commiteado en `wasm-port` (migración 2026-07-11;
antes eran 3 parches sueltos sin commitear más 2 copias sombra fuera del
árbol en `wasm-libs/patched/`, hoy vacío).

El último commit de referencia del motor en el historial de trabajo es `921f5f1986c7aef9bf694f51696c45e1ef58cf00`.
El [Spike 44](../spikes/README.md#spike-44--opciones-disponibles-en-la-alfa-mainland)
reutiliza ese motor y aplica un [parche al paquete visual](../spikes/44-opciones-alfa/interfaz.patch).
Consulta los [resultados](../spikes/44-opciones-alfa/evidencia/RESULTADO.md)
y los [avisos de procedencia](../AVISOS_TERCEROS.md).

## Aplicar

Desde la raíz del wrapper, si todavía no existe el clon del motor:

```sh
git clone https://gitea.wildfiregames.com/0ad/0ad.git 0ad
```

Sobre un clon limpio:

```sh
cd 0ad
git checkout -b wasm-port 62e116340e
git am ../0ad-patches/*.patch
```

La exportación pública conserva el nombre de autor y usa su dirección
`noreply` en las cabeceras. Al aplicar los 99 parches se reconstruye el
mismo árbol del motor. Los identificadores de los commits reconstruidos
pueden cambiar con los metadatos de autoría y de `git am`.

## Contenido de la serie

| # | Parche | Qué hace |
|---|---|---|
| 0001 | replay final-state hash | Comenta el hash final de `CReplayPlayer::Replay` — los replays truncados crashean en la serialización final (spike 01) |
| 0002 | jit-off | Desactiva Ion/Baseline/off-thread en `ScriptContext.cpp` — el binario nativo de referencia se compiló así (spike 01) |
| 0003 | XmppClient stub | Símbolos de XmppClient que el linker exige con `--without-lobby` (spike 01) |
| 0004 | detección de plataforma | `OS_EMSCRIPTEN` (os.h) + `ARCH_WASM32` (arch.h) — **la convención de guards de toda la rama** |
| 0005 | `%hs` → `%s` | `lib/debug.cpp`: `%s` estrecho es C99 en printf wide; musl rechaza `%hs` (sin guard, portable) |
| 0006 | psSetLogDir en -replay | Fix upstream genuino (sin guard): la ruta -replay no fijaba log dir → recursión infinita con -ooslog. Elimina la necesidad del shim LD_PRELOAD en binarios nuevos |
| 0007 | MUST_INIT_X11 | Excluye Emscripten (sin X11): fuera include de Xlib y llamada a XInitThreads |
| 0008 | lib/sysdep/os/emscripten/ | Directorio per-OS nuevo: `sys_ExecutablePathname` (/system/pyrogenesis), `edbg` (DumpStack vacío, SetThreadName no-op), `edir_watch` inerte |
| 0009 | AIO | `config2.h`: default 0 para Emscripten (patrón OpenBSD); `posix_aio.h`: tipos inline (patrón Android/OpenBSD). Fuera el shim aio.h |
| 0010 | main_wasm.cpp | Entry point headless WASM en el árbol (guard OS_EMSCRIPTEN), réplica de la ruta -replay de main.cpp |
| 0011 | TaskManager | 0 workers + PushTask inline bajo OS_EMSCRIPTEN; maquinaria de threads intacta para el resto |
| 0012 | ScriptContext | JSContext refcounteado compartido + JobQueue del creador bajo OS_EMSCRIPTEN (límite SM: 1 contexto vivo por thread) |
| 0013 | BUILD_WASM.md | Documentación del build headless WASM dentro del árbol |
| 0014 | GLAD_GL_ARB_texture_float | Guard `!CONFIG2_GLES` en los checks de formatos float de `backend/gl/Device.cpp` — el identificador solo existe en el glad de escritorio (spike 07) |
| 0015 | main_wasm_visual.cpp | Entry point del spike visual (guard OS_EMSCRIPTEN): replay 1 turno/frame con `emscripten_set_main_loop` + terreno por el backend GL sobre WebGL2. Solo lo compila `wasm-libs/build_visual.sh` (spike 07) |
| 0016 | signal.h en posix_aio | El `time.h` de musl solo forward-declara `struct sigevent` (miembro del stub de `aiocb`); include bajo `OS_EMSCRIPTEN` (spike 08) |
| 0017 | ogl_Init solo-loader | Bajo Emscripten no hay `SDL_VIDEO_DRIVER_X11/WAYLAND`: Device.cpp llama la variante de 1 argumento y `ogl.h`/`ogl.cpp` la seleccionan ahora con `OS_EMSCRIPTEN` (los contextos WebGL vienen del navegador, no de GLX/EGL) (spike 08) |
| 0018 | `<numbers>` en SoundGroup | `std::numbers::pi_v` se usa fuera del guard `CONFIG2_AUDIO` pero el include estaba dentro; libstdc++ lo tapaba transitivamente, libc++ no (sin guard, portable/upstreameable) (spike 08) |
| 0019 | premake `--emscripten` | Workspace gmake WASM32 con la lista real de archivos y dependencias por header, construible con `emmake`; módulo nuevo `build/premake/emscripten5.lua` (overrides de `extern_lib_defs` + flags verificados). Generación nativa byte-idéntica sin la opción; headless verificado 200/200 + 501/501 contra los goldens (spike 08, `spikes/SPIKE_BUILDSYSTEM.md`) |
| 0020 | BUILD_NATIVE.md | Documentación del entorno de build nativo reproducible (spike 09, `rebuild-native-env.sh` en el wrapper) |
| 0021 | stubs FreeType + premake visual | `efreetype.cpp` (FT_* no-op; solo `FT_Init_FreeType` se alcanza) y el modo visual re-incluye `Renderer.cpp`/`Font*.cpp`; headers vía `wasm-libs/ft-include` (shim ftconfig) + sysroot nativo; overlay opcional `wasm-libs/visual-assets` en el link visual (spike terreno real) |
| 0022 | CGameView requiere device | Bajo `OS_EMSCRIPTEN`, CGame solo crea CGameView si `g_VideoMode` tiene device — el spike crea el device a mano y la simulación queda idéntica al headless (UnitManager sin ObjectManager) |
| 0023 | hook gpuskinning null-check | Único hook de `ReadConfigAndSetupHooks` que derreferencia el device de CVideoMode; crasheaba al registrarse sin CVideoMode (spike terreno real) |
| 0024 | recursión LoadAlphaMap | Comparaba la ruta completa con "standard" (nunca iguales) → recursión infinita si el set standard falta/no decodifica; bug latente upstream, guardado con `OS_EMSCRIPTEN` |
| 0025 | buffers dinámicos sin glMapBuffer | WebGL no mapea buffers (GLAD → puntero nulo); staging en memoria + `glBufferSubData` manteniendo el orphaning (spike terreno real) |
| 0026 | main_wasm_visual + CRenderer | El entry point visual instancia CRenderer antes de CGame (entradas de terreno reales en los tiles), carga `art/terrains` eager y renderiza vía CSceneRenderer con una Scene mínima (solo patches; LOS/territorio/minimapa reales) |
| 0027 | BUILD_WASM.md | Documenta los parches del spike terreno real y el estado FreeType |
| 0028 | staging de arrays cliente en GL | WebGL2 no tiene arrays de vértices/índices en memoria de cliente (`GL_INVALID_OPERATION`); `SetVertexBufferData`/`SetIndexBufferData` hacen staging en buffers GL dinámicos por slot bajo `OS_EMSCRIPTEN` (espejo del anillo de subida del backend Vulkan); desbloquea texto y todo el camino 2D (consola, GUI, overlays) — spike texto real |
| 0029 | LoadFont sin icu | `CFontManager::LoadFont` no consulta `g_L10n`/icu bajo `OS_EMSCRIPTEN` (icu es header-only en el link WASM; alcanzarla aborta); solo el locale explícito — vacío cae a las claves globales `fonts.*` |
| 0030 | puerto oficial FreeType | `-sUSE_FREETYPE=1` (FreeType 2.13.3, misma familia 2.13 del oráculo nativo) aporta headers + biblioteca real en el link visual y reemplaza los stubs; `efreetype.cpp` queda solo en headless (sin consumidores); `TextRenderer.cpp` vuelve al proyecto graphics visual; el overlay de assets se emite ANTES del bundle base (los .ttf reales ganan la deduplicación por ruta de file_packager a los punteros Git-LFS) |
| 0031 | main_wasm_visual + texto | `fonts.default`/`fonts.sans.regular` programáticos (el bundle no trae default.cfg; solo display) y dibuja una cadena + contador turno/hashes por frame vía CCanvas2D + CTextRenderer dentro del pase al backbuffer, espejo de `CRenderer::RenderFrame2D` (spike texto real, `spikes/SPIKE_REAL_TEXT.md`) |
| 0032 | BUILD_WASM.md | Documenta los parches del spike texto real y el prerrequisito de fuentes del build visual |
| 0033 | guards L10n inoperantes | `g_L10n.IsInitialised()` expande a `L10n::GetSingleton().IsInitialised()` — la expresión-objeto de una llamada a miembro estático SE evalúa y el `ENSURE(ms_singleton)` aborta antes del guard; fix por el estático `L10n::IsInitialised()` (sin guard, portable/upstreameable; spike GUI) |
| 0034 | LocalizePath sin L10n | `GUIRenderer::UpdateDrawCallCache` localiza cada textura de sprite vía `g_L10n` en draw-time; con L10n ausente el primer sprite dibujado aborta; fallback a la ruta sin localizar vía `L10n::IsInitialised()` (sin guard, portable/upstreameable; spike GUI) |
| 0035 | Translate identidad + build info cruda | Sin icu wasm ningún miembro de L10n puede ser código vivo (wasm-ld: funciones indefinidas → stubs, DATOS indefinidos vivos —vtables icu— → error duro); bajo `OS_EMSCRIPTEN` JSI_L10n registra `Translate*` identidad (el API de locales queda sin registrar → TypeError JS capturable) y JSI_Debug devuelve `__DATE__`/`std::time` (spike GUI) |
| 0036 | FontMetrics en build visual | Excluido de todos los modos emscripten pero consumido por `CGUIText`/`CGUIString`/`CInput`: el primer layout de texto GUI llamaría stubs que abortan; solo el modo visual lo re-incluye; generación nativa y headless byte-idénticas (spike GUI) |
| 0037 | main_wasm_visual + página GUI | ScriptInterface "gui" propia + CGUIManager + `SwitchPage(page_msgbox.xml)` del mod base con initData por ParseJSON (con `buttonCaptions`: sin camino translate); `TickObjects()` y `Draw(canvas)` por frame; flags `-nogui`/`-noguidraw`; los `CTextRenderer` secuenciados (el ScopedLinearAllocator del frame de CRenderer es exclusivo, no reentrante) (spike GUI, `spikes/SPIKE_GUI.md`) |
| 0038 | BUILD_WASM.md | Documenta los parches del spike GUI |
| 0039 | input del navegador → GUI | El entry point visual bombea la cola SDL (port SDL2 de Emscripten) y despacha por la cadena nativa `in_dispatch_event` → `gui_handler` → `CGUIManager` → `CGUI`; solo `gui_handler` registrado; despacho guardado con `GetPageCount() != 0` (`CGUIManager::top()` aserta con la pila vacía, y el mouse-up del click que cierra la página la encontraría vacía — artefacto del spike, no bug upstream) + probes JS que envuelven `onPress` (spike input, `spikes/SPIKE_INPUT.md`) |
| 0040 | BUILD_WASM.md | Documenta el parche de input |
| 0041 | CONFIG2_ICU + port de icu | Feature flag `CONFIG2_ICU` (default 1 en `config2.h`, 0 en el target headless de premake): el eje deja de ser `OS_EMSCRIPTEN` porque visual y headless son ambos Emscripten y solo el visual tiene icu. El visual enlaza el port oficial (`-sUSE_ICU=1` → icu4c 68.2) con los headers en `wasm-libs/icu-include` como **-I** (el sysroot del spike 03 trae los de icu 74 y un compilador agota los `-I` antes que los `-isystem`: mezclarlos da `undefined symbol: vtable for icu_74::UnicodeString`) (spike ICU) |
| 0042 | guards → `!CONFIG2_ICU` | Los tres fallbacks sin icu (`JSInterface_L10n`, `JSInterface_Debug`, `FontManager`) pasan de `#if OS_EMSCRIPTEN` a `#if !CONFIG2_ICU`: el visual estrena la API real de L10n, el headless queda idéntico (spike ICU) |
| 0043 | L10n vivo + traducción real | `InitL10n()` en el entry point visual entre ConfigDB/MountMods y el renderer (`LoadFont` resuelve el locale por `g_L10n`), flag `-locale=`, probe opt-in `-l10n-probe` para las rutas que necesitan datos icu, y el `initData` del msgbox **sin** `buttonCaptions` para que `msgbox.js` tome su fallback `translate("OK")` — el caption del botón es el oráculo visible de la traducción (spike ICU, `spikes/SPIKE_ICU.md`) |
| 0044 | BUILD_WASM.md | Documenta los parches del spike ICU/L10n |
| 0045 | fallback de formato decimal | Comprueba `UErrorCode` y el puntero de `NumberFormat::createInstance`; si ICU no dispone de datos, registra el error y devuelve el decimal con locale clásica en vez de desreferenciar `nullptr` y matar el módulo. Fix portable, sin guard de plataforma (spike datos ICU) |
| 0046 | datos ICU filtrados en el visual | El entry point lee `/icu/icudt68l.dat` desde MEMFS, lo conserva en almacenamiento alineado propiedad de `VisualState` y llama `udata_setCommonData` antes de construir L10n; el probe cubre locales, nombres, patrón explícito, cuatro estilos de fecha/hora y decimal (spike datos ICU, `spikes/SPIKE_ICU_DATA.md`) |
| 0047 | BUILD_WASM.md | Documenta el generador, la integración y el cierre de las rutas de datos ICU |
| 0048 | configuración real en el visual | Monta `config/` (readonly de `RData()` + writable de `Config()`) y llama `CONFIG_Init` en vez de fijar a mano una decena de claves: el GUI del mod public consulta la base de datos desde JS. Los valores del arnés siguen ganando por `CFG_SYSTEM`/`CFG_COMMAND` sobre `CFG_DEFAULT` (spike menú principal) |
| 0049 | menú principal del mod public | `GuiScriptingInit` registra la superficie JSI del motor (46 funciones `Engine.*` distintas en el árbol de la página) y `-pregame` abre `page_pregame.xml`, con su módulo ES y los scripts de `gui/common/`. El msgbox sigue siendo el defecto para no invalidar las guías de los spikes 12–15; sus probes se saltan bajo `-pregame`. La profundidad de la pila se loguea al cambiar, que es como se ve una página hija abierta por `Engine.OpenChildPage` (spike menú principal, `spikes/SPIKE_MENU_PRINCIPAL.md`) |
| 0050 | BUILD_WASM.md | Documenta los parches del menú principal |
| 0051 | contrato de salida del motor | `QuitEngine`/`IsQuitRequested`/`RestartEngine` en el entry point visual: no eran bibliotecas ausentes sino el contrato de `main.cpp`, al que sustituye (`GuiScriptingInit` registra `QuitEngine` como `Engine.Exit` en el realm del GUI y `CCmpAIManager` en el de las IAs, así que el link dejaba stubs que abortan a la primera llamada). En una pestaña no hay proceso que terminar: para el bucle principal y deja el módulo vivo con el último frame (spike menú principal) |
| 0052 | BUILD_WASM.md | Documenta el contrato de salida |
| 0053 | guards del arranque no disponible en navegador | Cinco caminos de `Init`/`InitGraphics`/`InitInput` que abortarían al ejecutarse (no al enlazar: con `-sERROR_ON_UNDEFINED_SYMBOLS=0` cada símbolo ausente sobrevive como stub que aborta al llamarse): `CNetHost::Initialize`/`Deinitialize` (enet), `curl_global_*` + `UserReport`, el HTTP del profiler (cpp-httplib; alcanzable por `profiler2.autoenable`, así que era trampa, no código muerto), `RunHardwareDetection` (`HWDetect.cpp` no se compila en wasm32) y `game_view_handler` (desreferencia `g_Game->GetView()` sin comprobarlo). Además aplica `-locale=<code>` a la config antes de construir L10n (spike arranque real) |
| 0054 | `CGameView` ausente, explícito | El guard dependía de que `g_VideoMode.GetBackendDevice()` fuera nulo, cosa cierta solo mientras el entry point creaba el device a espaldas de `CVideoMode`; con `InitGraphics` real el puntero es válido y la condición dejó de guardar en silencio: se construía `CGameView`, el `UnitManager` recibía `ObjectManager` y la simulación cargaba actores (oleada de `CObjectManager::FindActorDef()`). Se declara la intención en vez de inferirla del renderer (spike arranque real) |
| 0055 | arranque real del target visual | El entry point deja de reimplementar `GameSetup.cpp`: `InitVfs` → `InitIcuData` → `Init(args, INIT_MODS)` → `InitGraphics`, en el orden de `main.cpp`. **Sin argumentos llega al menú principal por el camino del motor, sin simulación**; como `InitPs` pasa `isStartup`, el mod abre `page_splashscreen.xml` en el primer tick. El replay pasa a `-replay` (`-norender` lo implica); el msgbox de los spikes 12–15, a `-msgbox`. `RenderFrame` dibuja el GUI sobre un backbuffer limpio cuando no hay escena y toma el swap chain de `CVideoMode` en vez de poseer uno (spike arranque real, `spikes/SPIKE_ARRANQUE_REAL.md`) |
| 0056 | BUILD_WASM.md | Documenta los parches del arranque real |
| 0057 | persistencia IDBFS del usuario | Solo el link visual añade `-lidbfs.js` e inyecta `lib/sysdep/os/emscripten/persistent_storage.js` como `--pre-js`. Antes de `main()`, una run dependency espera `FS.syncfs(true)` sobre las dos raíces XDG no regenerables (`.config/0ad` y `.local/share/0ad`); ambas montan IDBFS con `autoPersist`, mientras cache/logs siguen en MEMFS. Si IndexedDB no existe o falla el setup, libera la dependencia y arranca efímero. Chrome verificó `ConfigDB_SaveChanges`, un probe en `saves/`, reload y fail-open; generación nativa byte-idéntica (spike persistencia, `spikes/SPIKE_PERSISTENCIA.md`) |
| 0058 | BUILD_WASM.md | Documenta el backend persistente, el orden previo a `main()` y las regresiones del Spike 18 |
| 0059 | assets visuales por HTTP | El visual sustituye ambos `--preload-file` por `http_asset_loader.js`: perfiles del índice entran a MEMFS antes de `main()` y `Module.loadAssetGroup()` incorpora grupos posteriores mediante dos bridges del entry point que repueblan y sondean el VFS. Cache Storage se invalida por revisión SHA-256; Node lee el mismo árbol local. Premake es la fuente del link, sin edición del makefile generado; generación nativa byte-idéntica (Spike 20) |
| 0060 | BUILD_WASM.md | Documenta el índice por escenas, la carga tardía, la caché, el camino local de Node y las regresiones del Spike 20 |
| 0061 | `CGameView` + actor en el visual | `CGame` recibe opcionalmente un device explícito: el default Emscripten sigue sin vista y solo el entry visual crea `CGameView`/`ObjectManager`. `main_wasm_visual.cpp` elimina `LiteScene`, usa la escena/cámara real y enfoca el primer `grass_soft_large` del replay (Spike 21) |
| 0062 | BUILD_WASM.md | Documenta la separación visual/headless, el grupo mínimo del actor, la evidencia WebGL2 y las cuatro puertas 200/501 del Spike 21 |
| 0063 | BUILD_WASM.md | Aclara que el script manual es canónico para headless y Premake para el visual; elimina la afirmación obsoleta de que no existía un target Emscripten |
| 0064 | handler de vista seguro | `game_view_handler` se registra también en Emscripten y pasa el evento si no existen `g_Game`, partida iniciada, `CGameView` o si corre cinema; el headless conserva su vista nula sin desreferencias y el visual recupera el handler nativo de cámara (Spike 22) |
| 0065 | GUI segura sin páginas | `gui_handler` devuelve `IN_PASS` si no existe el manager o su pila está vacía. El entry visual puede despachar toda la cola SDL incluso después de cerrar la página raíz; los siguientes handlers conservan el evento (Spike 22) |
| 0066 | cámara humana y frame nativo | El visual elimina su composición manual de swap chain/escena/canvas/present y llama `g_Renderer.RenderFrame(true)`; actualiza `CGameView` con tiempo real acotado, configura la cámara por su controller y despacha DOM→SDL2→hotkeys→`game_view_handler`. `-camera-probe` observa input y estado sin mover la cámara. Chrome comprobó wheel/zoom, drag central/pan y replay 200/200 (Spike 22, `spikes/SPIKE_CAMARA_FRAME.md`) |
| 0067 | BUILD_WASM.md | Documenta la convergencia del frame, la seguridad por capacidades, la evidencia de cámara y las regresiones del Spike 22 |
| 0068 | comando humano reproducible | El modo opt-in `-command-probe` convierte Mainland en una sesión local grabada, pausa exactamente con `CurrentTurn == 50` y acepta un mouse-up derecho por un handler nativo. Cuantiza el punto de terreno a 1/16, construye un `walk` y lo envía por `ICmpCommandQueue` → `CLocalTurnManager`; graba exactamente un comando y 60 hashes full, con salida estable en MEMFS para el gate CDP (Spike 23) |
| 0069 | BUILD_WASM.md | Documenta el contrato de turno, la reproducción nativo↔WASM `60/60`, las regresiones 200/501 y la reserva de selección GUI del Spike 23 |
| 0070 | movimiento desde la barrera | Toma la posición sincronizada de la entidad al publicar en el turno 50 y mide solo el desplazamiento posterior; evita atribuir al gesto movimiento previo de Petra y endurece el observable funcional del Spike 23 |
| 0071 | observar la unidad animada | El command probe inspecciona el `ICmpVisual` real de la entidad 151, registra phenotype/modelo/huesos/selecciones y observa cada cambio de animación mediante `CUnit`/`CModel`/`CSkeletonAnim`; permite que el gate 24A exija skinning y clips reales sin tocar el camino sincronizado (Spike 24A) |
| 0072 | `%hs` en el texto dibujado | `CLogger::Render` y `ProfileViewer` formateaban cadenas estrechas con `%hs` dentro de `vswprintf`; musl lo rechaza y, con la página de sesión abierta —que dibuja el log en pantalla—, cada error de textura ausente producía decenas de `vswprintf failed` por frame. C99 define `%s` como cadena estrecha en las funciones wide: fix portable, sin guard, misma familia que 0006 (Spike 24B) |
| 0073 | selección y orden desde la GUI de sesión | El flag opt-in `-session-gui` (exige `-command-probe`) abre `page_session.xml` del mod `public` tras `ReallyStartGame` con el `initData` mínimo de una partida local, y deja de interceptar el gesto: la entidad ordenada sale de `Engine.PickEntityAtPoint`/`g_Selection` y la orden de `unit_actions.js` → `Engine.PostNetworkCommand`. Como las funciones `Engine.*` son `JSPROP_READONLY | JSPROP_PERMANENT`, el entry point envuelve la tabla `g_UnitActions` del mod y delega en la original; relee `g_Selection` cada frame y libera la barrera del turno 50 cuando el mod publica. Un diagnóstico pasivo dentro del mismo handler —la pila de `in_add_handler` tiene diez huecos ya llenos— reporta el píxel entregado por SDL, el resultado del picker y la proyección de la entidad enmarcada. El cargador HTTP gana el perfil `session` (Spike 24B, `spikes/SPIKE_SELECCION_SESION.md`) |
| 0074 | BUILD_WASM.md | Documenta la GUI de sesión, la inercia de la simulación con la página abierta y el cuarto oráculo del Spike 24B |
| 0075 | dispositivo de vista por defecto opt-in | Bajo `OS_EMSCRIPTEN`, `GetDefaultGameViewDevice()` devolvía `nullptr` incondicional porque el headless no enlaza `CRenderer` ni `g_VideoMode`. Correcto mientras el único creador de partidas del visual pasaba su dispositivo a mano; en cuanto el creador pasa a ser `Engine.StartGame` desde la GUI, el guard deja de proteger y la partida correría sin `CGameView`. Pasa a ser un puntero opt-in que el entry visual fija tras `InitGraphics`; el headless nunca lo llama y conserva `nullptr`, sin enlazar nada nuevo (Spike 25) |
| 0076 | partida desde la página de gamesetup del mod | El flag opt-in `-gamesetup` no abre ningún replay: el motor arranca en el menú real y la partida nace en `page_gamesetup.xml` → `Engine.StartGame` → `page_loading.xml` → `page_session.xml`. Añade al bucle las dos mitades del `Frame()` nativo que faltaban: `ProgressiveLoad()`, sin la cual la cola que llena `Engine.StartGame` no se drena y la pantalla de carga espera para siempre (su rama `INFO::ALL_COMPLETE` llama a `ReallyStartGame()`, que llama al `reallyStartGame` de `loading.js`), y `g_Game->Update(dt)`, guardado con `liveGameStarted` porque suelto doblaría el paso de todo replay. Dos sondas publican dónde dibujó el mod lo que el arnés debe pulsar; la de la unidad se republica cada 30 frames porque la partida corre en tiempo real y la unidad camina. `-gamesetup` se rechaza junto a `-replay` y `-norender` (Spike 25, `spikes/SPIKE_PARTIDA_SINGLE_PLAYER.md`) |
| 0077 | perfil `gamesetup` en el cargador HTTP | Una partida iniciada en el menú abre las páginas de configuración y carga y acaba en la de sesión, y genera el mapa ella misma: su perfil arrastra además el cierre de simulación que el grupo `replay` ya mide (Spike 25) |
| 0078 | BUILD_WASM.md | Documenta el modo `-gamesetup`, las dos mitades del `Frame()` que faltaban y el guard de dispositivo que había dejado de guardar |
| 0079 | sonda del camino de salida y observador del fin de partida | El camino de vuelta es entero del mod; lo que faltaba era mirarlo. `PollExitPath` publica dónde dibujó el mod los botones de salida y `ObserveMatchLifetime` se entera de que `Engine.EndGame` destruyó `g_Game` y limpia el estado de partida viva, incluido el flag de los observadores de sesión: sin eso la segunda partida corre sin nadie que la mire (Spike 26) |
| 0080 | BUILD_WASM.md | Documenta la sonda, el observador y por qué publica cada 5 frames y no cada 30 |
| 0081 | registro de rutas que el VFS no encontró | Todo subconjunto de assets servido hasta aquí se calculaba recorriendo declaraciones, y un cierre declarado sólo ve lo que se declara. El VFS sí sabe qué no encontró: `LoadFile`, `GetFileInfo` y `GetDirectoryEntries` apuntan cada fallo una vez, con la escena que había en pantalla y un tipo que los distingue —un `LoadFile` fallido es siempre un agujero real; un `GetFileInfo` fallido casi nunca es nada, porque toda textura pregunta si tiene caché suelta—. Se registra, no se imprime: el navegador espeja cada línea del log a la consola y publicar cientos de rutas en el momento del fallo cuesta más que los fallos. Apagado por defecto (Spike 27) |
| 0082 | los dos finales de `CCacheLoader` | `TextureManager` y `Xeromyces` ya registraban el error; apuntarlo además en el inventario convierte «una línea de error entre cientos» en una entrada contable. Es el punto exacto en el que la textura de reemplazo sustituye a la real (Spike 27) |
| 0083 | la GUI nombra la escena | Un inventario sólo sirve agrupado por escena, y una escena es la página que el mod tiene abierta. Por partida doble: `LoadPage` la fija antes de cargar nada —una página pide su XML, sus scripts y sus sprites dentro de esa llamada, así que un sondeo por frame archivaría el panel de sesión entero bajo la página anterior— y `GetActivePageName` cubre la dirección contraria, una página hija que se cierra sin cargar nada (Spike 27) |
| 0084 | `-asset-probe` y el volcado del cierre observado | Enciende el registro antes de `InitVfs`, mantiene la escena al día y expone `WasmDumpMissingAssets`, que devuelve en JSON las rutas que **siguen** ausentes: los grupos llegan por HTTP con el juego ya corriendo, y un primer intento fallido dice «todavía no» tan a menudo como «no servido». Se devuelve en vez de publicarse por el log, y el registro se apaga mientras se recorre, porque la comprobación pasa por los mismos lookups que la sonda vigila (Spike 27) |
| 0085 | BUILD_WASM.md | Documenta el cierre observado, los cuatro tipos de fallo y por qué la escena la nombra la GUI |
| 0086 | nunca `glGetError` bajo Emscripten | `ogl_WarnIfError()` emite un `glGetError` tras casi cada operación GL, y sólo desaparece bajo `NDEBUG`. En WebGL esa llamada sincroniza con el proceso GPU: 70-85 µs cada una, el 45 % de las llamadas GL del frame y el 46 % de su CPU. Se vacía también bajo `OS_EMSCRIPTEN`, que no toca ningún `assert()` ni `ENSURE()` y por tanto no puede mover un hash — por eso va antes que la cuestión de `NDEBUG`. Menú de 14,2 a 59,9 fps, configuración de 5,3 a 59,5 (Spike 29) |
| 0087 | `NDEBUG` también en el build WASM | `premake5.lua` excluía al target Emscripten de `NDEBUG`/`CONFIG_FINAL` porque los goldens salieron de `build_engine.sh`, que nunca los pasó. La premisa no se sostiene: los goldens los produjo el binario **nativo**, y el nativo de release siempre los ha definido, así que el WASM sin ellos ya venía reproduciéndolos byte a byte. Se quita la excepción en vez de añadir una segunda. Compra el chequeo posterior a `SwapBuffers` (`gl/SwapChain.cpp`) y las etiquetas de depuración de `gl/Device.cpp`: menú de 11,3 a 9,1 ms (Spike 29) |
| 0088 | los objetos Emscripten a `-O3` | `--minimal-flags` existe para recortar avisos y endurecimiento del build *nix, y de paso se llevaba `optimize "Speed"`: todo el motor se compilaba sin `-O` ninguno. El build Emscripten vuelve a optar por él, que da `-O3` — lo mismo que usa el nativo de referencia, de modo que los goldens juzgan los dos lados al mismo nivel de optimización. Es el cambio grande y no estaba en el perfil: la sesión pasa de 198,3 a 6,0 ms por frame (4,4 → 55,8 fps) y el replay determinista de 47,8 a 34,3 ms por turno (Spike 29) |
| 0089 | buffer de staging reutilizado | La ruta Emscripten de `UploadDynamicBufferRegionImpl` pedía un `std::vector<u8>` en cada subida, y hay varias por modelo y frame. Se conserva entre llamadas —un contexto, un hilo— y **no se limpia**: `uploadFunction` puede escribir sólo parte de la región (`CVertexBuffer` copia los chunks que necesita) y dejar el resto indefinido es lo que hace la ruta de puntero mapeado en el resto de plataformas. La sesión pasa de 6,0 a 5,7 ms, dentro de la dispersión entre corridas: se conserva por quitar una petición de memoria del camino caliente, no como mejora medida (Spike 29) |
| 0090 | BUILD_WASM.md | Documenta las tres excepciones retiradas y por qué ninguna movió un hash |
| 0091 | uniformes WebGL sin ubicación | Excluye del catálogo de bindings de Emscripten las ubicaciones `-1`. En ANGLE/OpenGL, `cameraPos` del modelo oclusor de siluetas entraba por error en la ruta de subida de un buffer de uniformes dentro del pase de framebuffer. [Diagnóstico y pruebas](../spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/BITACORA_PROBLEMAS.md) |
| 0092 | influencia aditiva de mapas de IA | Integra el bucle de influencia para conservar el orden de escrituras, aportes y saturación con menos llamadas JS por celda. El Spike 33 verificó cuatro replays con el módulo efectivo y repitió la mejora en Chrome físico. [Informe](../spikes/33-coste-ia-compartida/INFORME.md) |
| 0093 | shader de agua en GLES | Usa una constante compatible con GLSL ES 1.00 para el exponente especular bajo `GL_ES`. [Bitácora del Spike 34](../spikes/34-arte-mainland/BITACORA_PROBLEMAS.md) |
| 0094 | diagnóstico en la consola del navegador | Omite los errores y avisos de la cola visual de `CLogger` en WASM y conserva su salida de diagnóstico. [Guía del Spike 39](../spikes/39-diagnostico-consola/GUIA_REPRODUCIBILIDAD.md) |
| 0095 | framebuffer fijo en el navegador | Omite `SDL_WINDOW_RESIZABLE` en Emscripten para que CSS escale el lienzo y SDL conserve las dimensiones configuradas. [Guía del Spike 40](../spikes/40-vista-adaptable/GUIA_REPRODUCIBILIDAD.md) |
| 0096 | framebuffer adaptable en el navegador | Usa las dimensiones CSS del canvas para redimensionar SDL, el renderer, la cámara y la GUI por la ruta de `CVideoMode::ResizeWindow`. Limita la escala de la GUI en áreas pequeñas. [Guía del Spike 41](../spikes/41-vista-panoramica/GUIA_REPRODUCIBILIDAD.md) |
| 0097 | visibilidad del menú principal en el navegador | Notifica al HTML cuando `page_pregame.xml` pasa a ser la página activa o deja de serlo. La señal pertenece a la entrada visual de Emscripten. [Guía del Spike 42](../spikes/42-pantalla-completa/GUIA_REPRODUCIBILIDAD.md) |
| 0098 | recuperación de las páginas de civilización | El cargador WASM devuelve el foco al padre si no puede leer la página. `CivIcon` reanuda la partida al terminar la apertura, incluido el caso de error. [Bitácora del Spike 43](../spikes/43-defectos-alfa/BITACORA_PROBLEMAS.md) |
| 0099 | borde de los decals de terreno en WebGL | Usa el modo de borde que admite WebGL y da alfa cero a los fragmentos exteriores de la huella. [Bitácora del Spike 43](../spikes/43-defectos-alfa/BITACORA_PROBLEMAS.md) |

Cada parche se migró de a uno con la puerta de regresión
`wasm-libs/verify.sh` (hashes de estado full idénticos al golden nativo
congelado): 200/200 en el replay mainland tras cada parche, y 501/501 en un
segundo replay independiente (anatolian_plateau, seed 9001, 3× petra) como
validación final — `wasm-libs/hash-comparison/GOLDEN*_native.txt`. El Spike 23
añade un tercer replay independiente de 60 turnos con una orden humana y el
Spike 24B un cuarto con la orden nacida en la GUI de sesión; ninguno reemplaza
ni regenera esos dos goldens. Los Spikes 25 y 26 no
añaden oráculo: sus partidas nacen en el menú y se verifican por sus propias
puertas de navegador, mientras los cuatro replays siguen 200/501/60/60. El
Spike 29 tampoco añade oráculo, y lo interesante es lo que **no** pasó: ni
`NDEBUG` —que apaga `assert()`— ni `-O3` —que reescribe el código generado de
todo el motor— movieron un solo hash. Si `-O3` hubiera movido un golden,
habría significado comportamiento indefinido en el camino determinista.

## Cuatro regresiones

Ejecuta desde la raíz del wrapper y verifica `REGRESSION OK` en las cuatro.

```sh
bash wasm-libs/verify.sh                          # 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501  # 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60   # 60/60
bash wasm-libs/verify.sh spike24b_commands.txt 60  # 60/60
```

## Regenerar tras nuevos commits en wasm-port

```sh
export_dir=$(mktemp -d)
git -C 0ad format-patch --no-signature -o "$export_dir" 62e116340e..wasm-port
```

Ojo con `git -C 0ad format-patch -o 0ad-patches`: `-C` cambia también el
directorio al que se resuelve `-o`, así que los parches acabarían en
`0ad/0ad-patches/` sin que nada avise.

Revisa las cabeceras `From:` en el directorio temporal antes de incorporar
la serie al wrapper público. Usa el correo `noreply` para las cabeceras
del mantenedor y conserva los avisos de terceros.
