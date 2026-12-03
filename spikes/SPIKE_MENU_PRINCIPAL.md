# Spike 16 — El menú principal del mod `public` en el navegador

**Fecha:** 2026-08-08
**Rama:** `wasm-port` (parches 0048–0052)
**Resultado:** **GO** — `page_pregame.xml` del mod `public` se dibuja con
arte real en WebGL2, responde al ratón y abre `page_credits.xml` como
página hija al hacer click en «Credits»

---

## 1. Punto de partida

Los spikes 12–15 dejaron el GUI funcionando sobre el **mod base** `mod`:
una `page_msgbox.xml` autocontenida, sin una sola llamada `Engine.*`, con
16 texturas de UI y traducción real por ICU. El spike 15 nombró su propio
límite: *pasar del arnés visual de terreno + msgbox al flujo normal del
GUI/mod `public`*.

Este spike cruza esa línea. El criterio de GO se fijó por adelantado:
**el menú principal dibuja y un botón abre una página hija**.

---

## 2. Reconocimiento (fase A)

Cuatro preguntas fijaron el diseño; tres se respondieron mejor de lo
esperado.

### 2.1 ¿Qué ficheros exige la página?

`page_pregame.xml` declara 10 includes: **3 del mod base**
(`common/modern/{setup,styles,sprites}.xml`) y **7 del public**. Con sus
sub-includes y scripts, el árbol es de **60 ficheros / 364 KB** de XML y
JS. Nada que optimizar.

Detalle que conviene conocer: el mod base tiene su propio
`page_pregame.xml` (mínimo, redirige a `page_modmod.xml`). El del public
gana por prioridad de montaje, así que un fallo de montaje se
manifestaría como «se abre el selector de mods», no como error.

### 2.2 ¿Está montado el mod public?

**Sí, desde siempre.** El replay declara `{"mod": "public"}` en sus
attribs y `Mod::EnableMods` inserta `"mod"` al principio si falta
(`Mod.cpp:174`), de modo que `MountMods` ya montaba ambos. Lo único que
faltaba eran los ficheros dentro del bundle.

### 2.3 ¿Qué superficie JSI hace falta?

El árbol usa **46 símbolos `Engine.*` distintos**. El entry point nunca
había llamado `GuiScriptingInit` porque el msgbox no necesitaba ninguno.

El riesgo estimado antes de medir era alto: esa función registra 22
módulos JSI, entre ellos `Lobby`, `ModIo`, `Network`, `SavedGame`,
`VisualReplay`, `Sound`, `Simulation` y `GameView`. Resultó bajo: **todos
tienen ya su objeto en `build-premake-wasm/visual`** (499 objetos), igual
que `ScriptFunctions.o`. El spike 08 los había arrastrado al build al
generar la lista real de fuentes.

### 2.4 ¿Funcionan los módulos ES?

`mainmenu.xml` usa `<script module="gui/pregame/mainmenu.js"/>` y ese
módulo importa otros cinco. El motor ya bombea la cola de trabajos:
`GUIManager.cpp:250-255` llama `scriptContext.RunJobs()` tras
`LoadedXmlFiles()` para resolver el módulo, y `ModuleLoader.cpp` (562
líneas) no usa hilos ni carga asíncrona. Sumado a que el parche 0012 dejó
la JobQueue compartida bombeada por `RunJobs`, el camino ya estaba
considerado. **Funcionó a la primera, sin un solo parche.**

---

## 3. Lo que sí hubo que cambiar

Tres parches, todos en el entry point del arnés:

| Parche | Qué hace |
|---|---|
| 0048 | Monta `config/` y llama `CONFIG_Init`: la configuración deja de construirse a mano en el arnés |
| 0049 | `GuiScriptingInit` + `-pregame` (abre `page_pregame.xml`), guard de los probes del msgbox y log de la profundidad de la pila |
| 0050 | Documenta la iteración en `BUILD_WASM.md` |
| 0051 | `QuitEngine`/`IsQuitRequested`/`RestartEngine` en el entry point: contrato de `main.cpp` que el visual sustituye (§7.1) |
| 0052 | Documenta el parche 0051 en `BUILD_WASM.md` |

### 3.1 Configuración real en vez de a mano

El arnés fijaba una decena de claves con `SetValueString`. El menú
consulta la base de datos desde JS (`Engine.ConfigDB_GetValue`: splash
screen, user report, hotkeys), así que ahora se monta `config/` y se
llama `CONFIG_Init`, exactamente como `InitVfs` + `Init` en
`GameSetup.cpp`. Los valores puestos a mano siguen ganando: usan
`CFG_SYSTEM` y `CFG_COMMAND`, que superan a `CFG_DEFAULT` en
`EConfigNamespace`.

Es el primer trozo del flujo real de arranque que sustituye a código del
arnés, en vez de añadirse a él.

### 3.2 El msgbox sigue siendo el defecto

`-pregame` es opcional. Sin él, el binario abre el msgbox del mod base
igual que antes, de modo que las guías de reproducibilidad de los spikes
12, 13, 14 y 15 siguen valiendo palabra por palabra. Se verificó
explícitamente: con `index-es.html`, el mismo binario sigue dando
`mbButton1 caption = 'Aceptar'` y los probes de input se instalan.

---

## 4. Assets

### 4.1 El cierre estático no es el cierre real

Los sprites del árbol declaran **83 texturas**. El menú dibuja **28**. La
lista buena no sale de leer los XML sino de ejecutar y recoger los
`ERROR: CCacheLoader failed to find archived or source file` — y hay que
**ejercitar los estados**: las tres texturas del hover
(`button_stone_selected*`) no aparecen hasta que el ratón pasa por encima
de un item.

Pull selectivo aprobado: 11 texturas de UI (441 KB) + 3 de hover (20 KB)
+ los 14 fondos (25,7 MB), con lista explícita. Conversión con el mismo
oráculo de los spikes 10 y 12 (`wasm-libs/gen_pregame_cache.sh`,
ImageMagick), esta vez **con mipmaps**: `public/art/textures/textures.xml`
dice `mipmap="true"` y en WebGL2 una textura sin la cadena completa
quedaría incompleta bajo un sampler que la espera.

Resultado: 28 `.cached.dds`, 39 MB; el bundle pasa de 53 a 91 MB.

### 4.2 Los cuatro fondos, y por qué

`MainMenuPage.js:41` elige el bioma con
`pickRandom(Object.values(backgrounds))`. El plan inicial era empaquetar
uno solo y fijar `Math.random` con un probe, al estilo del spike 13.
**No es viable:** `SwitchPage` → `OpenChildPage` → `LoadPage` →
`CallPageInit` es síncrono (`GUIManager.cpp:163`), así que `pickRandom`
corre dentro de `SwitchPage`, en un realm que todavía no existe cuando el
arnés podría instalar el probe. Sin tocar ficheros del mod no hay
ventana.

Van los cuatro. Las corridas de evidencia confirman que hacía falta: una
salió con seleucid y otra con kush.

### 4.3 Degradación medida

Con las texturas ausentes el motor **no aborta**: registra el error de
`CCacheLoader` y dibuja el placeholder magenta. La primera captura del
spike (`16-menu-principal/spike16-sin-texturas.png`) documenta el menú
completo y correctamente maquetado en magenta — evidencia útil de que el
layout, el texto y el JS eran correctos antes de traer un solo byte de
arte.

---

## 5. Evidencia

Corrida final en Chrome headless, sin una sola textura faltante:

```
SPIKE: GL device created: WebKit WebKit WebGL | OpenGL ES 3.0 (WebGL 2.0 ...)
SPIKE: ICU common data initialized (1338016 bytes)
SPIKE: L10n initialized (locale 'es', 1 dictionary loaded)
SPIKE: CRenderer initialized (real FreeType)
SPIKE: GUI page loaded (1 page(s) on the stack)
SPIKE: first CRenderer frame presented
SPIKE: GUI page stack depth is now 2
SPIKE: GUI page stack depth is now 1
```

Las dos últimas líneas son el ciclo completo de la pila: «Credits» abre la
página hija, su botón «Close» resuelve la promesa y el `CGUIManager`
desapila dejando el menú operativo.

| Captura | Contenido |
|---|---|
| `spike16-menu.png` | El menú principal con arte real: logo, 8 items, panel de versión, botones de comunidad, diálogo de UserReport |
| `spike16-hover.png` | Hover sobre «Credits» — y el tooltip del motor, «Show the 0 A.D. credits.» |
| `spike16-hover-item.png` | Recorte del item: el sprite dorado con ornamentos |
| `spike16-credits.png` | `page_credits.xml` abierta encima: 9 pestañas, texto de créditos, botón Close |
| `spike16-cerrada.png` | Tras pulsar «Close»: el menú intacto, con otro bioma de fondo — y el tooltip congelado del problema 8 |
| `spike16-tooltip-resuelto.png` | Un movimiento de ratón después: el tooltip desaparece (y un cuarto bioma) |
| `spike16-sin-texturas.png` | La misma página antes del pull LFS (todo magenta) |

Nota lateral con valor de prueba: las cuatro corridas de evidencia
salieron con **los cuatro biomas distintos** (seleucid, kush, carthage,
hellenes). El `pickRandom` es real y empaquetar los cuatro fondos era
necesario.

Lo que la captura del menú demuestra de golpe: módulos ES resueltos,
`gui/common/` cargado, `ProjectInformation` leyendo la versión del motor,
`Engine.GetGUIObjectByName` funcionando, `initUserReport` corriendo,
tooltips, hover, y el pipeline de sprites/DDS del public.

---

## 6. Regresión

| Puerta | Resultado |
|---|---|
| `bash wasm-libs/verify.sh` | **REGRESSION OK (200/200)** |
| `bash wasm-libs/verify.sh verify2_commands.txt 501` | **REGRESSION OK (501/501)** |
| msgbox del spike 14 (`index-es.html`) | `mbButton1 caption = 'Aceptar'`, probes instalados |

Los cambios viven en `main_wasm_visual.cpp`, que el build headless no
compila, así que las dos puertas son insensibles a ellos por
construcción; se ejecutaron igualmente, antes y después. No se tocó
premake, de modo que la generación nativa no cambia.

---

## 7. Símbolos sin resolver: los dos casos

El link avisaba de **45 símbolos indefinidos** tras el parche 0049. Con
`ERROR_ON_UNDEFINED_SYMBOLS=0` cada uno es un stub que aborta al llamarse
(`Aborted(missing function: <símbolo>)`, spike 07 problema 2). No son una
sola categoría.

### 7.1 Los tres del entry point — resueltos (parche 0051)

`QuitEngine(int)`, `IsQuitRequested()` y `RestartEngine()` los define
`main.cpp`, y este entry point *sustituye* a `main.cpp`: no eran
bibliotecas ausentes sino un contrato sin cumplir. `GuiScriptingInit` los
registra como `Engine.Exit` en el realm del GUI
(`JSInterface_Main.cpp:139`) y `CCmpAIManager.cpp:300` hace lo propio en
el de las IAs.

Se implementan con la semántica que tienen en un navegador: `QuitEngine`
detiene el bucle principal y deja el módulo vivo con el último frame en
pantalla (no hay proceso que terminar), `IsQuitRequested` devuelve ese
flag y `RestartEngine` registra que no aplica. Upstream stubea los mismos
tres en `ps/tests/stub_impl_hack.h` para el test runner; aquí tienen
comportamiento real en vez de no-op.

Medición previa: pulsar «Exit» en el menú **no** aborta hoy, porque el
item abre un diálogo de confirmación y resuelve con `closePageCallback`,
no con `Engine.Exit` (`MainMenuItems.js:386-398`). La ruta existía, pero
no era la que parecía.

### 7.2 Los 42 de bibliotecas ausentes — reserva viva

`curl_*` (16), `enet_*` (16), `sodium_*` y `crypto_*` (10) vienen de
`UserReport`, `ModIo` y `network/`, que `GuiScriptingInit` volvió código
vivo. No se stubean: el aviso de link nombra el símbolo, el abort en
runtime también, y son bibliotecas que el port tendrá que resolver de
verdad (o excluir con un `CONFIG2_*`) cuando entren el lobby, el gamesetup
multijugador o mod.io. El menú principal no ejerce ninguna
(`IsUserReportEnabled` y `GetUserReportStatus` no tocan la red).

## 8. Otras reservas

- **Sin catálogos de traducción del public.** Los textos salen en inglés
  aunque el locale sea `es`: el overlay solo lleva `es.mod.po` del mod
  base. Los `.po` del public no están en el árbol —ni uno en todo el
  repo, solo `messages.json` y `.tx/config`—; vienen del pipeline de
  Transifex, que el spike 14 dejó fuera de alcance.
- **El bundle pesa 91 MB.** `--preload-file` no escala; sigue siendo el
  techo estructural.

El tooltip que quedaba dibujado tras cerrar la página hija **no es una
reserva**: está diagnosticado y no es del port (bitácora, problema 8).

---

## 9. Mapa de lo que este spike NO cubre

- **Navegación completa del menú:** los submenús despliegan, pero solo se
  ejercitó la ruta «Credits». `page_options.xml`, `page_locale.xml`
  (selector de idioma, que con los datos ICU del spike 15 ya tendría
  nombres nativos), `page_manual.xml`, `page_hotkeys.xml` y el resto no se
  han abierto.
- **Splashscreen:** desactivado a propósito (el arnés omite `isStartup`).
- **Hotkeys reales**, `SetGlobalHotkey`, foco de teclado, IME y cursores.
- **Persistencia:** sin IDBFS, `ConfigDB_CreateAndSaveValue` no sobrevive
  a un recargar de página.
- **Lo que necesita red o simulación:** lobby, gamesetup, partida real.
- **El flujo real `InitPs`/`InitGraphics`:** el arnés sigue instanciando a
  mano, aunque la configuración ya sea la de verdad.
