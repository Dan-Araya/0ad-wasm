# 0 A.D. → WebAssembly — Historial de ingeniería (problemas y soluciones)

Recorrido completo de los spikes, con los problemas encontrados y la solución a la
que se llegó en cada caso. Ordenado cronológicamente. Formato por problema:
**síntoma → causa raíz → solución → lección** (condensado).

La metodología transversal: **atacar el riesgo dominante primero** (no lo fácil),
**reconocimiento antes de construir**, **un cambio a la vez verificado contra un
oráculo byte-exacto**, y **el experimento más barato que reduce más incertidumbre**.

---

## Spike 01–02 — Viabilidad de SpiderMonkey sin JIT (rendimiento)

**Contexto:** el riesgo dominante. SpiderMonkey en WASM corre solo en modo intérprete
(el JIT genera código máquina nativo, imposible dentro de WASM). ¿Es jugable?

- **Decisión de método:** en vez de compilar SpiderMonkey a WASM (caro), medir un
  **proxy nativo** con el JIT desactivado — 2 líneas en `ScriptContext.cpp`
  (`JSJITCOMPILER_ION_ENABLE`/`BASELINE_ENABLE` a 0). Emula fielmente el intérprete
  puro sin compilar nada. El experimento barato que responde el go/no-go.
- **Resultado:** JIT-off ralentiza el JS ~4.3x, pero como el JS es solo ~1/3 del
  turno (el resto es C++: pathfinding, motion), el golpe global es ~2.18x. La
  simulación queda en ~12% del presupuesto de 200ms/turno. **GO.**
- **Trampa metodológica evitada:** medir el peor caso realista (late-game, varias
  IAs), no una partida trivial. Un replay corto habría dado un número engañosamente
  bueno.
- **Lección:** el determinismo por punto fijo de 0 A.D. (diseñado para multiplayer)
  es lo que hace viable el port — la lógica crítica es entera, bit-idéntica entre
  plataformas.

---

## Spike 02 — Compilar SpiderMonkey (MozJS 128.13.0 ESR) a WASM

**Contexto:** el segundo riesgo existencial. MozJS no soporta
`wasm32-unknown-emscripten` de fábrica (solo `wasm32-wasi`).

Problemas resueltos (≈16 parches al build system de Mozilla):
- **`mach`/moz.build no conoce Emscripten como OS/target.** → parches a
  `init.configure`, `constants.py`, `toolchain.configure` para registrar el OS
  "Emscripten", el CPU wasm32, y buscar `clang` (no `gcc`). Wrappers triple-prefijados
  (`wasm32-unknown-emscripten-clang` → `emcc`).
- **Rust con `panic="abort"`.** El target `wasm32-unknown-emscripten` requiere
  `panic="unwind"`. → parche a `Cargo.toml`. El componente Rust cross-compiló sin
  más drama (era el sospechoso #1 y resultó de los más fáciles).
- **`JS_NewContext()` devolvía NULL** (bloqueo que costó una sesión aislar). → el
  configure detectó `pthread.h` del sysroot Emscripten y activó `MOZ_USE_PTHREADS=1`,
  pero el binario se linkó single-threaded → TLS incoherente. Solución: falsear la
  detección de pthreads para Emscripten (backends `noop` de threading/mutex),
  `gCanUseExtraThreads=false`, y cadena de fixes menores (`madvise`→`posix_memalign`,
  self-hosted code, guards `__EMSCRIPTEN__` donde había `__wasi__`).
- **Prueba de vida:** `40+2=42` evaluado en WASM. **GO.**
- **Lección:** el peligro no fue el Rust (lo temido) sino la ausencia de soporte
  Emscripten en el build de Mozilla. Y el fallo de `JS_NewContext` era configuración
  (pthreads/TLS), no arquitectura — al tirar del hilo se deshizo sin revelar otro nudo.

---

## Spike 03 — Integración: motor headless + SpiderMonkey en WASM

**Contexto:** ¿el motor entero enlaza contra el SpiderMonkey-WASM y corre simulación
determinista? Problemas (todos de plomería, ninguno conceptual):
- **`arch.h` no reconoce wasm32.** → añadir `ARCH_WASM32`.
- **`enet/time.h` sombreaba `<time.h>`** al añadir subdirs como `-I`. → usar solo el
  include raíz del sysroot; dejar que `<enet/enet.h>` resuelva por subruta.
- **Sin sudo, sin headers -devel.** → extraer RPMs con `rpm2cpio | cpio` a un sysroot
  manual (esto se volvería deuda: el `/tmp/sysroot` efímero).
- **Premake no cross-compila.** → build manual con script (`build_engine.sh`) que
  itera dirs. (Andamiaje que se saldaría en el spike 08.)
- **Símbolos duplicados multi-plataforma** (`cpu_IdentifierString` de aarch64+amd64…).
  → filtrar objetos, conservar solo `os/unix`.
- **`--without-lobby` deja símbolos sin definir** (código sin guards `#if`). → stubs.
- **El acoplamiento gráfico:** el motor headless referencia `CLightEnv`, `CGameView`,
  `g_Renderer`, `g_GUI` desde constructores estáticos aunque no los use. Este es el
  hallazgo estructural: 0 A.D. no separa limpiamente sim de gráficos. → stubs de esos
  símbolos (patrón que se reusaría todo el proyecto).
- **`CReplayPlayer::Replay()` arrastra el arranque completo** (GameSetup → ICU →
  libxml2 → mods) → bloqueó por ICU/libxml2 sin compilar. Se decidió la **Ruta A**
  (compilar las deps de verdad) sobre esquivarlas, para construir cimiento.
- **Prueba de oro:** hashes byte-idénticos nativo vs WASM (`cmp` del estado
  serializado completo), 200/200 y luego 501/501. **GO.** El determinismo se preservó
  end-to-end, incluida la IA petra tomando las mismas decisiones en WASM que en nativo.

---

## Spike ~04 — Cross-compilar libxml2 (Ruta A)

- libxml2 es autotools estándar → `emconfigure ./configure --host=wasm32
  --disable-shared`, desactivando lo que 0 A.D. no usa (python, http, ftp). `.a`
  estático. Camino amable, sin gran drama.
- **ICU se evaluó y se esquivó:** headless no la necesita; se stubeó el lookup de
  L10n. Decisión: no compilar ICU hasta que un subsistema la exija de verdad.

---

## Spike 05–06 — Migración de parches sombra a la rama `wasm-port`

**Contexto:** los parches vivían como copias-sombra fuera de `0ad/`. Migrarlos a
commits reales con guards, usando el replay como test de regresión byte-exacto.

- **El estado de partida no coincidía con la doc** (#1): `git status` reveló 3 parches
  sin commitear con los que se compiló el binario de referencia. → commitearlos
  primero; auditar mtimes de objetos vs fuentes. "El árbol está limpio se verifica, no
  se hereda."
- **Verificación inviable (~5h en replays)** (#2): `-ooslog` cuesta 25-30min + 1GB por
  corrida. → se descubrió que `CReplayPlayer::TestHash` recomputa el mismo hash con una
  línea `hash <hex>` en el replay. Se sintetizó `verify_commands.txt` (commands + 200
  hashes golden incrustados) → `verify.sh` en ~7min. **Validado contra el
  build conocido-bueno antes de confiar en él.**
- **Fallo fantasma** (#4): una cadena con `cd` persistente + `| grep` que se tragó el
  error → build que nunca ocurrió, malinterpretado como regresión. → rutas absolutas
  siempre; ante fallo "imposible", mirar mtimes (si el `.o` no es más nuevo que el
  `.cpp`, no se testeó nada).
- **`git add` de ruta ya borrada anula todo el add** (#5) → tras `git rm X`, no
  re-nombrar X; verificar con `git show --stat`.
- **`.err` con warnings ≠ error** (#6) → criterio de fallo: `.err` no vacío Y sin `.o`.
- **Build incremental por EXISTENCIA de objeto** (#7): tocar un archivo y no borrar su
  `.o` deja el cambio sin compilar. → protocolo de `rm` de objetos; regla en CLAUDE.md.
- **Resultado:** 8 parches migrados, 200/200 tras cada uno, 501/501 en un segundo
  replay independiente. Convención de guard fijada: `OS_EMSCRIPTEN`.

---

## Spike 08 — Target Emscripten en Premake (saldar la deuda del build manual)

**Contexto:** el build manual falla por lista de archivos sin dependencias → símbolos
ausentes = aborts crípticos en runtime. Se quiso que Premake calcule el árbol real.
Decisión: **pragmática** (config Emscripten dentro del Premake existente + `emmake`),
no un toolset global; **coexistencia**, no reemplazo.

- **`links{}` parte `sm_full.a` en `-L/-l`** (#1): nombre no convencional. → pasar los
  `.a` por `linkoptions` (passthrough literal).
- **Un `-s` pelado en LDFLAGS** (#2): el toolset gcc de Premake beta7 emite `-s`
  (strip) salvo `symbols "On"`; emcc lo malparsea. → `symbols "On"` + `-g0`. Aislado
  con un workspace mínimo de 6 líneas.
- **`sigevent` incompleto** (#3): el include-set por proyecto destapó que musl
  forward-declara `sigevent`; el build manual lo tapaba con un include-set único. →
  `#include <signal.h>` bajo guard.
- **`ogl_Init` de 3 args** (#4/5): compilar la lista completa ejercitó una combinación
  de preprocesador inédita. → guards, con la lección de auditar el cuerpo entero al
  cambiar una firma condicionada.
- **`<numbers>` dentro del guard de audio** (#6): libc++ de Emscripten es más estricto
  que libstdc++. → mover el include fuera del guard (fix portable, candidato upstream).
- **Hallazgo central:** la lista de Premake tenía **172 archivos que el build manual
  nunca conoció** — incluidos los culpables de aborts crípticos. Y `HWDetect.cpp`
  llevaba fallando en silencio "desde siempre" (el golden nunca lo contuvo). El `.data`
  de Premake resultó byte-idéntico al manual; goldens en verde. La generación nativa
  se probó intacta con `diff -r` byte a byte tras cada cambio.

---

## Spike 09 — Reconstruir el oráculo nativo reproducible

**Contexto:** el binario nativo de referencia se compiló contra `/tmp/sysroot`, que ya
no existía → oráculo irreproducible (deuda del spike 03).

- **Procedencia primero** (Fase 0): el binario se compiló el 18-jun desde `main`; los
  19 commits de `wasm-port` que tocan código nativo NO alteran los hashes — **verificado
  empíricamente** (efecto secundario: validó que la serie de parches es fiel al
  comportamiento de junio).
- **`usr/usr/` anidado** (#1): `cpio` extrae relativo al CWD; los RPMs ya traen `usr/`.
  → extraer en `$SYSROOT`, no en `$SYSROOT/usr`.
- **`.pc` de Fedora 41 hardcodean `exec_prefix`/`libdir`/`includedir`** (#2): cambiar
  solo `prefix=` no propaga. → fixup comprehensivo de todas las variables + literales.
- **`lowlevel` sondea `openal` sin guard `--without-audio`** (#3) → `.pc` stub de
  openal.
- **Atlas requiere wxWidgets** (#4) → `--without-atlas` (Atlas es el editor, no toca
  sim).
- **Includes no propagados a static libs** (#5) → `CXXFLAGS`/`LDFLAGS` con el sysroot
  como red de seguridad.
- **`.pc` de ICU con espacios alrededor del `=`** (#6) → patrones `sed` con `\s*`.
- **Resultado:** `rebuild-native-env.sh` idempotente; sysroot persistente (no `/tmp`);
  binario reproduce los goldens 200/200 y 501/501; tag `native-oracle-reproducible`.
  **Deuda saldada.** (Reserva anotada: el sysroot depende de versiones de RPMs de
  Fedora 41 — reproducible mientras Fedora las sirva, no hermético.)

---

## Spike 10 — Terreno real vía CRenderer

**Contexto:** subir dos atajos del render manual: usar `CRenderer` real (arrastra
`CFontManager`→FreeType) y texturas de arte reales. FreeType: stub, no port.

- **`ftconfig.h` biarch de Fedora** (#2): wrapper multilib que incluye
  `bits/wordsize.h` (glibc-only). → shim de 1 archivo que incluye `ftconfig-64.h`
  directo (que es el UNIX genérico correcto para wasm32).
- **`FT_EXPORT_DEF` no existe para código de usuario** (#3): macro interna del build de
  FreeType. → firmas planas en `extern "C"`.
- **Hook `gpuskinning` deref device nulo** (#5): el único hook de
  `ReadConfigAndSetupHooks` sin null-check; `RegisterHookAndCall` lo ejecuta al
  registrar, y el spike crea el device a mano (CVideoMode no lo conoce). → guard
  `OS_EMSCRIPTEN`: sin device, `m_GPUSkinning=false`. **Diagnóstico con
  `--profiling-funcs` (flag solo-link) + hook de errores al DOM + `--dump-dom`.**
- **Recursión infinita en `LoadAlphaMap`** (#6): compara la ruta completa contra
  `"standard"` en vez de `alphaMapType` → se llama a sí misma para siempre cuando el
  set standard falla. Falla porque los alphamaps eran **punteros Git-LFS de 129 bytes**
  (existe, carga, no decodifica). → fix de la comparación (candidato upstream) + sonda
  `AlphamapsUsable()` que prueba el DECODE, no solo la existencia.
- **`glMapBuffer` → puntero nulo** (#7): el camino de buffers dinámicos del backend GL
  mapea memoria; WebGL no tiene mapeo de ningún tipo. `-sFULL_ES3=1` NO lo arregla
  (emula `glMapBufferRange`, pero esto usa `glMapBufferARB` de escritorio). → staging
  en memoria + `glBufferSubData`.
- **El oráculo nativo no puede generar el cache de texturas** (#8): se construyó con
  `--without-nvtt` (decisión del spike 09) → no convierte texturas. → encoder
  alternativo con **ImageMagick** (delegate DDS): produce DXT1 estándar que el
  `CCacheLoader` decodifica por el mismo camino que un cache de NVTT.
- **Hallazgo de arquitectura de assets:** el motor busca `<file>.png.cached.dds`
  ANTES del PNG fuente → **pre-generar DDS offline y servir eso** es un camino de
  cero cambios al motor. Es la semilla del "servidor de assets".
- **Resultado:** terreno templado real (pasto, tierra, bosque, roca) con blends de
  alphamap, en el navegador. Goldens intactos. **GO.**

---

## Spike 11 — Texto real (FreeType runtime)

**Contexto:** reconocimiento determinó que 0 A.D. usa FreeType en **runtime** (rasteriza
glifos por códigos de carácter a un atlas 1024×1024), no offline. El puerto oficial
`-sUSE_FREETYPE=1` (2.13.3) basta — no hace falta compilar desde fuente.

- **Dedup de `file_packager.py`** (#1): el bundle congelado (listado primero) ganaba
  sobre el overlay con las fuentes reales (los `.ttf` del bundle eran punteros LFS de
  131 bytes). → invertir el orden de emisión; **verificar el override** (magic TTF
  `00 01 00 00`, y el `.data` creció 46.5→52.3 MB).
- **Stub fantasma en `liblowlevel.a`** (#2): aunque premake dejó de compilar
  `efreetype.cpp`, el `.o` viejo seguía DENTRO del `.a` (`ar rcs` nunca elimina
  miembros) y ganaba sobre el puerto real. → **tras un `removefiles`, borrar el `.a`
  afectado.** (Regla que se aplicaría en todos los spikes siguientes.)
- **`GL_INVALID_OPERATION` cada frame** (#3): `SetVertexBufferData`/`SetIndexBufferData`
  pasaban punteros client-side a `glVertexAttribPointer`/`glDrawElements`; WebGL2 no
  tiene client-side arrays. → staging en buffers GL dinámicos por slot (patrón del
  backend Vulkan). **Este fix desbloqueó el camino 2D entero** (consola, GUI, overlays)
  para las fases siguientes.
- `git lfs pull` acotado a las 8 fuentes Latin (~10 MB). ICU esquivada de nuevo (un
  lookup incidental en `LoadFont` → guard `OS_EMSCRIPTEN`).
- **Resultado:** texto real (LinBiolinum) sobre el terreno. Goldens intactos. **GO.**
- **Patrón acumulado:** spike 10 → `glMapBuffer`; spike 11 → client-side arrays. El
  backend GL asume capacidades de OpenGL de escritorio que WebGL2 no tiene. Esperar
  más de la misma familia al encender subsistemas visuales.

---

## Spike 12 — GUI real dibujándose

**Contexto:** el reconocimiento invirtió la premisa: **`libgui.a` ya compilaba desde el
spike 08** (Premake lo arrastró). Encender la GUI era instanciación + assets, no
compilación. Página elegida: `page_msgbox.xml` del mod base (autocontenido, ya en el
bundle, no traduce si se le pasan `buttonCaptions`). Solo faltaba `FontMetrics.cpp`.

- **Guard de `JSI_L10n::L10nGetter` inoperante** (#0, por inspección): `if
  (!g_L10n.IsInitialised())` — pero `g_L10n` = `L10n::GetSingleton()`, cuya expresión-
  objeto se evalúa y aborta en `ENSURE` antes de consultar `IsInitialised()`. Nunca
  funcionó en ninguna plataforma. → llamar al estático `L10n::IsInitialised()` (fix
  portable, candidato upstream).
- **Link muere con `undefined symbol: vtable for icu_74::*`** (#1, el hallazgo técnico
  más fino): el mismo workspace linkeaba el día antes. La causa NO era qué se extrae
  (probado falso con `--why-extract` + experimento de control con el entry point viejo)
  sino **vivacidad**: `-sERROR_ON_UNDEFINED_SYMBOLS=0` perdona funciones indefinidas
  (stub que aborta) pero NO datos indefinidos (vtables) referenciados desde secciones
  vivas post-GC. Encender `GuiScriptingInit` hizo vivas relocaciones a vtables icu que
  llevaban meses barridas. → registrar `Translate*` como identidad bajo Emscripten +
  `GetBuildDate/Timestamp` sin tocar L10n. Mapeo reloc→función con `llvm-objdump -r` +
  `llvm-nm`.
- **La captura headless muere con el motor** (#2): el renderer bloqueado en código
  nativo (un `prompt()` modal) mata DOM, CDP, screenshot — V8 no interrumpe un hilo que
  no ejecuta JS/wasm. → **console-mirror:** espejar el log del motor a `console.log` →
  stderr del navegador (`--enable-logging=stderr`), único canal que sobrevive. Un
  `Debugger.pause` que no responde es en sí un dato: el bloqueo no está en wasm.
- **"Cuelgue" en el primer draw** (#3): NO era GL (los dos sospechosos, DXT5 y
  `SetScissors`, inocentes). Era `ENSURE(ms_singleton)` de L10n vía
  `GUIRenderer::LocalizePath` en draw-time → prompt modal eterno (mismo patrón que #0).
  → `L10n::IsInitialised() ? LocalizePath : name` (portable, candidato upstream).
- **`ScopedLinearAllocator` no admite anidamiento** (#4): dos `CTextRenderer` vivos
  (el overlay del spike + el del GUI) sobre el alocador de frame único. → reordenar el
  RenderFrame (GUI primero, overlay en su scope).
- **Resultado:** msgbox completo y correcto sobre el terreno. Goldens intactos. **GO.**
- **Lección clave:** una aserción con reporte interactivo es indistinguible desde fuera
  de un cuelgue de driver GL. El canal de observación debe sobrevivir al fallo.

---

## Spike 13 — Input sobre la GUI (hover + clic)

**Contexto:** conectar el input a la GUI SIN tocar la simulación. Reconocimiento trazó
la cadena completa y anticipó el `ENSURE` de esta iteración por inspección.

- **El `ENSURE` anticipado:** el evento `press` se dispara en mouse-DOWN; el `onPress`
  del msgbox resuelve la promesa de cierre → `TickObjects` vacía la pila → el mouse-UP
  del mismo clic llega a `CGUIManager::top()` con pila vacía → `ENSURE` → prompt modal.
  → guard `GetPageCount() != 0` en el despacho.
- **Análisis bug-vs-artefacto:** se determinó que es **artefacto del spike**, no bug
  upstream. En nativo "pila vacía + bombeo" es inalcanzable (el bucle muere vía
  `g_Shutdown` antes del siguiente `PumpEvents`); el spike rompe ese contrato adrede al
  seguir corriendo tras cerrar la página raíz. → guard en el entry point es correcto,
  NO candidato upstream. (Distinguir bug real de artefacto evita ensuciar la serie.)
- **Falta solo:** `in_add_handler(gui_handler)` + bombeo `in_poll_event`/
  `in_dispatch_event` cada iteración. Un `#include "gui/CGUI.h"` faltaba
  (forward-declare). SDL de Emscripten registra los listeners DOM solo; canvas CSS y
  framebuffer coinciden 1:1; `GetScale()` = 1.0 sin `g_VideoMode`.
- **Observable:** hover aclara el botón (`add_color`, RMSE 12.3% en la zona), clic
  dispara `onPress` (log vía `Eval` one-shot en el realm, sin tocar el mod), página se
  cierra.
- **Resultado:** hover y clic funcionando en el navegador al primer intento. Goldens
  intactos. **GO.** El cruce de "demo que se mira" a "cosa con la que se interactúa".

---

## Spike 14 — ICU en WASM y traducción real

**Contexto:** el GUI del mod `public` necesita localización real; los stubs de los
spikes anteriores ya no alcanzaban.

- **El port oficial de ICU quedaba a medio construir:** una descarga/caché parcial de
  emsdk 4.0.10 hacía que compilaciones posteriores reutilizaran un estado inválido. →
  se corrigió el flujo del port (fix enviado upstream como PR #27019) y se validó
  reproduciendo primero el fallo.
- **Headers ICU 74 del host contra librerías ICU 68 de Emscripten:** los namespaces
  versionados hacían visible la mezcla. → separar correctamente includes del target y
  activar la capacidad mediante `CONFIG2_ICU`, no mediante `OS_EMSCRIPTEN` (headless y
  visual comparten plataforma, pero no dependencias).
- **El control A/B parecía traducir igual:** el locale heredado contaminaba el
  supuesto control. → fijar `es` y `en_US` explícitamente en el mismo binario.
- **Resultado:** `translate("OK")` produjo «Aceptar» por el pipeline real. El port aún
  traía `stubdata`; locales, fechas y números quedaron como reserva medida. Goldens
  200/200 y 501/501. **GO.**

---

## Spike 15 — Datos ICU reales y filtrados

**Contexto:** cerrar la reserva de `stubdata` sin añadir los 28,6 MiB del dataset ICU
completo al arranque.

- **`FormatDecimalNumberIntoString` abortaba:** ICU podía devolver un formateador nulo
  y `L10n.cpp` lo desreferenciaba sin mirar el status. → validación portable y fallback
  antes de usarlo.
- **Una allowlist ingenua no bastaba:** recursos de locales arrastraban dependencias de
  moneda, zona horaria y datos raíz. → construir `icupkg` nativo desde la misma fuente
  68.2, trazar dependencias y fijar una lista reproducible de 31 recursos.
- **`udata_setCommonData` exige vida útil y alineación:** un buffer temporal podía
  invalidar todo el paquete. → almacenamiento persistente/alineado registrado antes de
  crear `L10n`.
- **Resultado:** paquete de 1.338.016 bytes; 783 locales, nombres, fechas y decimal
  español verificados en Chrome. Goldens intactos. **GO.**

---

## Spike 16 — Menú principal real del mod `public`

**Contexto:** salir del msgbox autocontenido y ejecutar `page_pregame.xml`, módulos ES,
JSI y navegación real del mod.

- **El cierre estático de sprites sobredimensionaba y aun así omitía rutas:** los XML
  declaran más arte del que una corrida usa y los estados hover cambian el conjunto. →
  obtener la lista desde el motor en ejecución y ejercitar interacción; 28 caches DDS
  cubren la escena medida.
- **45 símbolos indefinidos parecían una sola dependencia faltante:** tres eran el
  contrato de `main.cpp` sustituido por el entry point y 42 eran la deuda ya conocida
  de curl/enet/sodium. → implementar `QuitEngine`/`IsQuitRequested`/`RestartEngine` en
  el entry visual y mantener una frontera explícita para los otros 42.
- **La configuración manual duplicaba al motor:** → montar `config/` y usar
  `CONFIG_Init`, reemplazando parte del arnés.
- **Resultado:** menú con arte real, hover, clic y página de créditos hija. 200/200 y
  501/501. **GO.**

---

## Spike 17 — Arranque real del motor

**Contexto:** el menú dependía artificialmente de arrancar un replay. Se buscó que, sin
argumentos, el motor recorriera su propio `InitVfs` → `Init` → `InitGraphics` →
`InitPs`.

- **Cinco ramas de inicialización alcanzaban subsistemas no disponibles:** red/enet,
  curl/UserReport, HTTP del profiler, hardware detection y `game_view_handler`. →
  guards Emscripten acotados, incluido el caso no obvio de
  `profiler2.autoenable`; el enlace conserva exactamente los 42 undefined conocidos.
- **El guard histórico de `CGameView` dejó de guardar:** al usar `InitGraphics`,
  `g_VideoMode` pasó a poseer un device válido y `CGame` empezó a crear la vista/cargar
  actores accidentalmente. → mantener `m_GameView` nulo bajo Emscripten hasta que el
  visual pueda optar explícitamente por esa capacidad (deuda saldada en Spike 21).
- **El primer tick abrió un splash no empaquetado:** no era un error del arnés sino el
  comportamiento real del mod. → cerrar sus XML/iconos como assets del arranque.
- **Resultado:** el menú ya no necesita replay; el arnés elimina su inicialización
  duplicada y deja solo replay/escena/frame todavía manuales. **GO.**

---

## Spike 18 — Persistencia con IDBFS

**Contexto:** `user.cfg` y `saves/` debían existir antes del primer acceso de `Init()` y
sobrevivir a una recarga.

- **IDBFS no entraba solo por usar `FS.mount`:** el linker no veía la biblioteca como
  dependencia. → enlazar IDBFS explícitamente.
- **Sincronizar después de `main()` era demasiado tarde:** ConfigDB ya habría leído un
  MEMFS vacío. → hook `preRun`, dos mounts XDG y una run dependency que bloquea `main`
  hasta terminar `FS.syncfs(true)`.
- **Privacidad/IndexedDB ausente podía matar el arranque:** → fail-open a MEMFS, con
  aviso y sin convertir persistencia en requisito de ejecución.
- **Resultado:** configuración y saves sobreviven; caché/logs permanecen efímeros. El
  ciclo guardar→IndexedDB→reload y el fallback se verificaron en Chrome. **GO.**

---

## Spike 19 — Idioma y opciones persistentes

**Contexto:** prueba end-to-end de capacidades ya construidas: menú/input, ICU/L10n,
ConfigDB e IDBFS.

- **Assets aparentemente presentes eran punteros Git LFS:** → pull explícito de solo
  dos imágenes y caches DDS para dropdown/separador.
- **El origen de `colormixer` no era el mod `public`:** el include cruzaba al mod base.
  → el generador copia/valida el cierre real de páginas e includes.
- **Probar con `-locale` no demostraba restauración:** el argumento podía ocultar un
  fallo de persistencia. → segunda navegación sin override, comprobar el log de
  `Init()` y reabrir Opciones.
- **Resultado:** `locale = "es"` y el nombre del jugador pasan por GUI → `user.cfg` →
  IndexedDB → siguiente arranque, sin parche nuevo al motor. **GO.**

---

## Spike 20 — Assets por HTTP, caché y carga tardía

**Contexto:** el `.data` visual monolítico no escala a cientos de MiB. Antes de elegir
arquitectura se midió el acceso real.

- **El bundle de 91,15 MiB ocultaba el working set:** el menú leía 16,35 MiB, con
  9.058 consultas de metadata frente a 330 lecturas completas. → separar manifiesto de
  presencia y payload, y diseñar perfiles por escena a partir de trazas.
- **El VFS espera archivos sincrónicos, pero la red es asíncrona:** → prefetch antes de
  `main()` para el perfil inicial, poblar MEMFS y luego dejar que el VFS opere sin
  cambios semánticos.
- **La carga posterior no era visible para directorios ya cacheados:** → exponer
  `RepopulateDirectory` y repoblar el VFS después de materializar un grupo tardío.
- **Contenido e índice podían desalinearse:** → revisión SHA-256 del índice, hashes de
  archivos y Cache Storage versionado.
- **Resultado:** sin `.data` visual; menú de 223 archivos/5,28 MiB, segunda visita sin
  red de assets, grupos tardíos operativos y replay 200/200 en Chrome/Node. Headless
  congelado y ambos goldens verdes. **GO.**

---

## Spike 21 — `CGameView` y primer actor real

**Contexto:** eliminar `LiteScene`, recuperar la escena real solo para el target
visual y probar el cierre HTTP mínimo de un actor 3D.

- **Plataforma no expresaba intención:** `OS_EMSCRIPTEN` anulaba `CGameView` tanto en
  headless como en visual. → overload de `CGame` con device explícito; el constructor
  normal sigue headless-safe y solo el entry visual opta por la vista.
- **La escena quedó negra al mover la cámara:** el frustum conservaba los planos
  anteriores y `CGameView` cullaba todo. → `UpdateFrustum()` después de `LookAt` y la
  proyección.
- **Actor/PMD/texturas cargaban pero no había píxeles:** faltaba el cierre de
  `model_transparent`/`model_common`. → incluir effect y cuatro archivos GLSL, y hacer
  que la puerta los trate como frontera fatal.
- **La captura se adelantaba al loader:** primer swap solo demostraba terreno. → usar
  `Turn 50` como barrera observable, añadir una espera corta y registrar entity/foco
  en el JSON.
- **Gaia podía desaparecer por LOS:** → observar como `INVALID_PLAYER`, un cambio de
  presentación que no toca simulación sincronizada.
- **El visual 501 fallaba al abrir Anatolian Plateau:** el perfil medido con Mainland
  omitía sus entry points aunque estaban en el árbol HTTP. → declarar
  `anatolian_plateau.{js,json}` como raíces explícitas.
- **Dos visuales paralelos produjeron un falso rojo:** competían por cientos de MiB. →
  ejecutar 200 y 501 en serie.
- **Builds incrementales podían mentir:** el headless reutilizaba `Game.o` por mera
  existencia y el workspace gcc contenía cinco objetos WASM históricos. → invalidar
  el objeto exacto; inspeccionar miembros con `file`, respaldar y recompilar solo los
  contaminados.
- **Resultado:** `CGameView::BeginFrame/Prepare/Render`, `ObjectManager` y un
  `grass_soft_large` visible. Cierre de 13 archivos/0,04 MiB, Chrome 200/200, visual y
  headless 200/200 + 501/501, build nativo y generadores deterministas. **GO.** Quedan
  31 rutas de otros actores, animación/skinning y el frame/input de cámara.

La bitácora exhaustiva de este spike está en
`spikes/21-cgameview-actor/BITACORA_PROBLEMAS.md`.

---

## Spike 22 — Cámara humana y frame nativo

**Contexto:** `CGameView` ya dibujaba la escena, pero la cámara seguía fija,
el handler estaba excluido en Emscripten y el visual copiaba manualmente la
mitad de `CRenderer::RenderFrame`.

- **La plataforma volvió a ocultar la capacidad:** headless y visual son
  Emscripten, pero solo uno posee vista. → registrar `game_view_handler` en
  ambos y comprobar `g_Game`/partida/`GetView()`/cinema dentro del handler.
- **El guard GUI bloqueaba handlers posteriores:** el entry descartaba toda la
  cola cuando la pila de páginas quedaba vacía. → `gui_handler` pasa el evento
  sin manager/páginas y el caller despacha siempre.
- **Una copia realista no era el frame real:** casi cien líneas duplicaban
  swap chain, escena, canvas y presentación. → eliminar la copia y llamar la
  API pública exacta `g_Renderer.RenderFrame(true)`; añadir
  `CGameView::Update` con delta acotado.
- **La cámara visible no era la cámara controlada:** `LookAt` modificaba
  `CCamera` a espaldas del controller. → inicializar mediante
  `CGameView::SetCamera`.
- **La rueda “desaparecía”:** CDP apuntaba a coordenadas absolutas y Chrome
  conservó scroll entre navegaciones; el punto cayó fuera del canvas. →
  resetear scroll, calcular el rect y exigir trazas DOM/SDL/hotkey antes del
  delta numérico.
- **El frame completo abrió deuda de assets:** `WaterManager` pidió 120
  texturas cuyos sources son LFS pointers. → registrar la frontera sin
  reintroducir un renderer parcial ni ampliar el spike.
- **Resultado:** wheel produjo `camera.zoom.wheel.out` y zoom 60→92; drag
  central produjo `camera.pan` y movió el pivote 27,174 unidades. Chrome
  200/200, visual/headless 200/200 + 501/501 y build nativo. **GO.** Parches
  0064–0067.

La bitácora exhaustiva está en
`spikes/22-camera-frame/BITACORA_PROBLEMAS.md`.

---

## Spike 23 — Comando humano reproducible

**Contexto:** cámara/input ya eran nativos, pero ningún gesto cruzaba la
frontera sincronizada ni existía un replay humano verificable entre
arquitecturas.

- **El frame no puede elegir el turno:** aceptar el clic mientras la simulación
  corre lo asignaría a un turno dependiente de cuándo CDP/rAF entregaron el
  evento. → detener la sesión con `CurrentTurn == 50`, mantener input/render
  vivos y aceptar el gesto solo dentro de esa barrera.
- **Las coordenadas de cámara son presentación:** el raycast produce floats y
  no debe filtrar ruido al payload. → cuantizar X/Z a 1/16 antes de construir
  el comando sincronizado.
- **Una llamada directa desde CDP no prueba integración:** → CDP solo emite
  mouse derecho; el C++ recibe SDL y usa `ICmpCommandQueue`, que delega al
  `CLocalTurnManager` normal.
- **Un replay con hashes no se valida a sí mismo:** variantes con una IA y sin
  IAs pasaron WASM↔WASM, pero nativo divergió antes del gesto (turnos 29 y 9).
  → conservar los atributos Mainland originales, ya cubiertos por el oráculo,
  y exigir siempre reproducción cruzada.
- **Los números de turno tenían dos convenciones:** `CurrentTurn=50`, ejecución
  51, bloque `turn 50`. → registrar y exigir los tres en el gate.
- **Los runtimes reciben el replay por canales distintos:** índice HTTP para el
  visual y `.data` para headless. → una fuente versionada, dos integraciones
  explícitas, sin tocar los goldens.
- **Resultado:** entidad 151, destino 54,6875/234,5000, movimiento +1,656 desde
  la publicación hasta el turno 52; un solo `cmd`, 60 hashes, WASM y nativo 60/60. Goldens 200/501,
  visual Node 200/501 y cámara Chrome verdes. **GO con reserva:** preselección
  C++ y actor de la unidad fuera del perfil. Parches 0068–0070.

La bitácora exhaustiva está en
`spikes/23-human-command/BITACORA_PROBLEMAS.md`.

---

## Spike 24A — Entidad 151 visible y animada

- **El actor presente seguía siendo inválido:** → la cadena de includes de
  variantes terminaba en `base_death_infantry.xml`, omitido por el primer
  cierre. Un XML no seleccionado puede ser obligatorio para parsear el actor.
- **La selección declarada no agotaba el cache de variaciones:** → además de
  `head_female_d`, ObjectManager materializó `dudette_head_a` al cambiar la
  variación principal. Se cerraron solo ambos PMD observados.
- **El nombre lógico `walk` no identifica el PSA:** al turno 50 la IA había
  activado `female_carry_meat`; el walk real era `carry_meat_f`, con idle de
  transporte. → medir la variación activa y añadir también slaughter/gather
  ejercitados durante los 60 turnos.
- **Acercar la cámara alteró el comando:** el mismo píxel se proyectó a otro
  destino sincronizado. → conservar zoom 60 y exigir el payload del Spike 23.
- **DOM/CDP y SDL diferían ocho píxeles:** el 70% llegaba como 709/445 y el
  oráculo era 717/445. → congelar el observable SDL y comparar comando/hashes,
  no confiar en el porcentaje como oráculo.
- **Un filtro por basename acusó otra civilización:**
  `celts/citizen_female.xml` disparó el patrón genérico. → anclar rutas al
  namespace ibérico y a los payloads concretos del grupo.
- **Resultado:** actor femenino real, `f_dress` con 46 huesos, cuatro PMD,
  nueve PSA y grupo HTTP explícito de 61 archivos / 1.168.081 bytes. Chrome
  observa idle/walk esqueléticos y movimiento; comando y 60 hashes coinciden
  con Spike 23; visual/headless 60/200/501 y cámara Chrome verdes. **GO 24A**;
  otras entidades/props y `page_session.xml` quedan fuera. Parche 0071.

La bitácora exhaustiva está en
`spikes/24-unidad-animada/BITACORA_PROBLEMAS.md`.

---

## Spike 24B — Selección y orden desde la GUI de sesión

- **`Engine.PostNetworkCommand` es de solo lectura:** el primer observador
  moría con `"PostNetworkCommand" is read-only`. `FunctionWrapper` registra
  toda la superficie `Engine.*` con `JSPROP_READONLY | JSPROP_PERMANENT`: ni
  asignable ni reconfigurable. → observar desde código del mod
  (`g_UnitActions`), delegando siempre en la función original.
- **Una textura ausente mataba el `init()` de la página:** `mouse_event_mask`
  registra un ERROR cuando se declara por XML pero **lanza** cuando se asigna
  desde JS, y `session.js` construye `MiniMapPanel` sin protección. →
  `MouseEventMask.cpp` no dibuja con esa textura: la descomprime en CPU para
  la forma clicable. Hay arte que es dato de entrada, no decoración.
- **El minimapa asertaba en `ShaderTechnique`:** faltaban `minimap`/
  `minimap_los`, que viven en el mod base `mod`. Un «cuelgue» del navegador
  volvió a ser el prompt de aserción.
- **`%hs` reapareció al encender un subsistema:** `CLogger::Render` dibuja el
  log en pantalla solo cuando hay partida; con la sesión abierta cada textura
  ausente producía decenas de `vswprintf failed` por frame. Fix portable, sin
  guard (misma familia que el de julio en `lib/debug.cpp`).
- **El clic no seleccionaba nada porque el pivote no cae en el centro:** la
  entidad proyectaba en (473, 362), no en (512, 384). → un observador pasivo
  que reporta píxel entregado, resultado del picker y proyección separa las
  tres causas posibles en una sola línea de log.
- **El port SDL2 usa la última posición de `mousemove`, no la del evento de
  botón:** cinco clics en páginas 836…840 sin `mouseMoved` entregaron todos el
  mismo píxel; con `mouseMoved` entregaron 716…720. Y el desfase página→SDL es
  `rect.left` del canvas, que se mueve con la maquetación (barra de scroll,
  `captureBeyondViewport`). Esto había roto la puerta congelada del 24A sin que
  nadie tocara el 24A. → congelar píxeles SDL y **medir** la conversión antes
  de cualquier acción irreversible.
- **Resultado:** `page_session.xml` real abre sobre la sesión viva; el gesto
  elige la entidad por `Engine.PickEntityAtPoint`/`g_Selection` y la orden nace
  en `unit_actions.js`. Los **50 hashes previos a la orden son byte a byte los
  del Spike 23**: la GUI de sesión es inerte para la simulación. Cuarto oráculo
  60/60 en nativo, headless y visual; goldens 200/501 intactos; grupo HTTP
  `session-gui` de 198 archivos / 647.358 bytes. **GO**; los paneles siguen con
  la textura de reemplazo. Parches 0072–0074.

La bitácora exhaustiva está en
`spikes/24b-seleccion-sesion/BITACORA_PROBLEMAS.md`.

---

## Spike 25 — Partida desde «Single-player»

- **El detector de assets ausentes devolvió un cero tranquilizador:**
  `index-faltantes.html` envuelve `FS.stat/open/readdir` y anota los ENOENT,
  pero el VFS construye su índice de directorios al montar y resuelve las
  rutas ausentes sin llegar a `FS`. Cero rutas nuevas tras pedir una página que
  no existía. → la señal de «este asset falta» es el log de `CCacheLoader`; el
  cierre se mide siguiendo las dependencias declaradas del XML.
- **El tipo de mapa por defecto del mod es un catálogo de 66 MiB:**
  `loadMapTypes()` marca «skirmish» como default y, con el catálogo vacío,
  `prepareForDropdown([])` devuelve un objeto sin `Name`: `init()` lanza y la
  página muere. → alimentar el mecanismo que el propio mod usa
  (`persistmatchsettings`, `config/matchsettings.json` en la capa de sólo
  lectura del VFS) y derivar su contenido de la cabecera del golden, de modo
  que la partida del menú sean los ajustes del oráculo.
- **Otro guard `OS_EMSCRIPTEN` que había dejado de guardar:**
  `GetDefaultGameViewDevice()` devolvía `nullptr` incondicional porque el
  headless no enlaza `CRenderer` ni `g_VideoMode`. Correcto mientras el único
  creador de partidas del visual pasaba el dispositivo a mano; en cuanto el
  creador pasó a ser `Engine.StartGame`, el guard mentía. → puntero opt-in que
  el entry visual fija tras `InitGraphics`.
- **El bucle principal era la unión de sus arneses, no el del juego:**
  `MainLoopIteration` tenía `StepReplay` y `AdvanceCommandProbe` pero le
  faltaban las dos formas de avanzar del `Frame()` nativo, `ProgressiveLoad()`
  y `g_Game->Update(dt)`. Sin la primera la pantalla de carga nunca habría
  terminado; la segunda va guardada porque suelta doblaría el paso de todo
  replay.
- **Un píxel medido una sola vez caduca:** la partida corre en tiempo real
  desde `ReallyStartGame` y la IA manda a recolectar a la ciudadana, así que la
  proyección medida ocho segundos antes ya no era su sitio. → republicar la
  proyección cada 30 frames y pulsar siempre la última. Es la segunda mitad de
  la lección del 24B: no basta con medir, hay que **medir tarde**.
- **Resultado:** «Single-player» → «Matches» → «Start Game!» arranca una
  partida real en Mainland con dos jugadores (iber y gaul), y en ella la unidad
  151 —la misma del 24A, porque el mapa y la semilla son los del golden— se
  selecciona y se ordena por el camino del mod. Cierre medido de 409 ficheros /
  387.477 bytes, sin LFS nuevo. Los cuatro oráculos siguen 200/501/60/60.
  **GO**; sin fin de partida y con el arte de sesión aún en reemplazo. Parches
  0075–0078.

La bitácora exhaustiva está en
`spikes/25-partida-single-player/BITACORA_PROBLEMAS.md`.

---

## Metalecciones transversales (aplicables a lo que viene)

1. **El riesgo dominante va primero, no lo fácil.** SpiderMonkey antes que el build
   system. Cada spike ataca la incógnita que puede matar el proyecto.
2. **Reconocimiento antes de construir.** La Fase A (leer el código, trazar cadenas,
   anticipar `ENSURE`s) ha convertido cada ejecución posterior en casi trivial.
3. **Un oráculo byte-exacto lo cambia todo.** Los goldens permiten migrar, refactorizar
   y encender subsistemas sabiendo al instante si algo se rompió. Un cambio a la vez.
4. **Encender un subsistema ejercita ramas de error que el original nunca toca.** De
   ahí los bugs upstream cazados (`LoadAlphaMap`, guards de L10n, `<numbers>`). El port
   es, de facto, un fuzzer de portabilidad para 0 A.D.
5. **El backend GL asume capacidades de escritorio.** `glMapBuffer`, client-side
   arrays. Al encender algo visual nuevo, sospechar de esta familia primero.
6. **El canal de observación debe sobrevivir al fallo.** Aserciones bajo Emscripten =
   prompt modal = falso "cuelgue GL". Console-mirror desde el primer run.
7. **Verificar, no heredar.** "El árbol está limpio", "el override funcionó", "el build
   ocurrió" — todo se comprueba (git status, magic bytes, mtimes), no se asume.
8. **Distinguir bug real de artefacto del arranque a mano.** El entry point del spike
   salta `InitPs`/`InitGraphics`; muchos `ENSURE` son artefactos de eso, no bugs. El
   análisis honesto mantiene limpia la serie de parches upstream.
9. **Plataforma y capacidad no son sinónimos.** Headless y visual pueden compartir
   `OS_EMSCRIPTEN` y necesitar dispositivos, ICU o vistas distintas; la intención debe
   expresarse por API/configuración en el caller que la conoce.
10. **Un asset termina en el shader que emite sus píxeles.** XML, mesh y textura no
    constituyen por sí solos un cierre renderizable; material, effect, programa y
    barrera asíncrona también forman parte del oráculo visual.
11. **La geometría del navegador es estado de la prueba.** Coordenadas de canvas,
    viewport y scroll no son intercambiables; un gate de input debe medir el rect y
    observar cada traducción antes de juzgar el comportamiento del motor.
12. **Un replay nuevo necesita un oráculo externo.** Que WASM reproduzca sus
    propios hashes solo prueba repetibilidad local; la igualdad cross-arch debe
    comprobarse antes de congelar el archivo como test.
13. **El timing asíncrono se domestica con una barrera de dominio.** Pausar en
    un `CurrentTurn` exacto permite seguir bombeando eventos y frames sin dejar
    que su cadencia decida el turno sincronizado.
14. **El nombre de una animación no es su asset.** La variación activa puede
    resolver `walk` a un PSA distinto; el cierre debe observar el modelo y sus
    errores de carga en el estado real del turno.
15. **Los includes de actor forman parte del contrato aunque la rama no se
    dibuje.** Primero hay que cerrar la gramática parseable y después medir el
    payload materializado.
16. **Un clic sintético no es un clic.** El port SDL2 entrega la última posición
    de `mousemove`, no la que trae el evento de botón, y el desfase página→SDL
    se mueve con la maquetación. Todo gesto lleva su movimiento previo y toda
    conversión se **mide** contra lo que reporta el motor antes de ejecutar algo
    irreversible; una constante congelada caduca sin avisar y rompe puertas
    ajenas.
17. **La inercia de la GUI sobre la simulación es comprobable, y hay que
    comprobarla.** Abrir la interfaz de sesión completa dejó los 50 hashes
    previos a la orden byte a byte iguales. Esa medición es el permiso para
    construir encima; sin ella, cada panel nuevo sería sospechoso de
    desincronizar.
18. **Una medida correcta caduca si el mundo avanza solo.** Con la simulación
    en tiempo real, el píxel donde proyectaba una unidad deja de valer en
    segundos. Medir no basta: hay que medir tarde, republicar la medida y
    actuar sobre la última.
19. **Un guard escrito para un único llamante deja de guardar cuando aparece el
    segundo.** Ha pasado dos veces (`CGameView` en el 17, el dispositivo por
    defecto en el 25) y las dos en silencio. Abrir un camino nuevo hacia código
    guardado obliga a releer sus guards, no solo a compilarlos.
20. **Cuando el mod exige un catálogo que no cabe, no se recorta el mod: se
    alimenta el mecanismo que el mod ya usa para llegar configurado.** Y atar
    esa configuración al golden convierte una decisión de alcance en una
    propiedad verificable.
21. **Un cierre declarado sólo ve lo que se declara; el motor sí sabe qué le
    faltó.** Dos spikes seguidos tuvieron como único síntoma una línea de
    `CCacheLoader` perdida entre cientos. Preguntárselo al VFS —qué ruta no
    encontraste, en qué escena, haciendo qué— convierte ese punto ciego en un
    inventario contable, y el tipo del fallo es parte del dato: distinguir un
    `LoadFile` de un `GetFileInfo` es lo que explicó por qué un fichero servido
    seguía faltando.
22. **Un inventario observado tampoco es completo, y falla de tres maneras.**
    Un asset ausente detiene la carga, así que el motor nunca pide lo que hay
    detrás (cascada: hicieron falta tres rondas); y lo que el motor elige al
    azar o por el paso del tiempo —el fondo del menú, el fotograma del agua— no
    se cierra por fichero sino por directorio. Medir dice qué pasó, no qué
    puede pasar.
23. **Medir un proceso entero y dividir por sus unidades mezcla el arranque con
    el trabajo.** El port parecía consumir el 88 % del presupuesto de turno; con
    dos longitudes del mismo replay, despejando `t = arranque + n·coste`,
    resultó ser el 24 %. La diferencia era un arranque de 25,6 s repartido entre
    200 turnos. Dos puntos cuestan el doble de tiempo y evitan una conclusión
    invertida.
24. **Comparar contra un runtime con JIT en corridas cortas favorece al que no
    lo tiene.** El nativo interpreta los primeros ~200 turnos a 35 ms y luego
    compila y baja a 6 ms. Medir sólo ese tramo daba 3,2× de diferencia; el
    régimen estacionario es 8×.

25. **Una excepción que un port se pone a sí mismo sobrevive a su motivo.** El
    build WASM llevaba tres frente a cualquier otro build de release —no vaciar
    `ogl_WarnIfError`, no definir `NDEBUG`, no optimizar—, cada una con su
    comentario explicando por qué. Los comentarios documentaban la **cautela**,
    no un hallazgo: las tres se retiraron con el mismo argumento, que el binario
    nativo que produce los goldens nunca las tuvo, y ninguna movió un hash. Una
    excepción sin fecha de caducidad hay que ir a comprobarla; el comentario que
    la justifica no la comprueba.
26. **Un perfil es la foto de un binario, no de un programa.** El sumidero que
    el corte anterior puso en el 64,4 % de la sesión bajó al 1,5 % con sólo
    recompilar: aquel perfil se tomó a `-O0` y todo lo que medía eran
    `std::vector` que a `-O3` no existen. Heredar una lista de sospechosos sin
    volver a medir es heredar también las condiciones en que se tomó.
27. **El cambio que más rinde puede no aparecer en ningún perfil.** El
    perfilador señaló `glGetError` y acertó; lo que valía más era compilar con
    optimización, y ninguna entrada del perfil dice «este binario se construyó
    sin `-O`». Un perfil reparte el tiempo **dentro** del binario que le den:
    antes de leerlo hay que preguntarse si ése era el binario que había que
    construir.
