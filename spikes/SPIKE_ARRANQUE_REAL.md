# Spike 17 — El motor arranca solo

**Fecha:** 2026-08-08
**Rama:** `wasm-port` (parches 0053–0056)
**Resultado:** **GO** — sin argumentos, el módulo llega al menú principal
por `InitVfs` → `Init` → `InitGraphics` → `InitPs`, el camino del motor.
El replay pasa a `-replay` y las dos puertas siguen verdes.

---

## 1. Punto de partida

Hasta el spike 16, `source/main_wasm_visual.cpp` eran **986 líneas que
hacían a mano lo que `GameSetup.cpp` hace de verdad**: montaba el VFS,
creaba la ventana SDL, el device GL y el swap chain, instanciaba
`CRenderer` y `CGUIManager`, y abría una página con `SwitchPage`.

El síntoma más claro de que eso era un arnés y no un arranque: **el menú
principal solo existía porque el replay arrancaba.** `InitGuiPage()` se
llamaba desde `ReplayStartGame()`, disparada al leer el token `start` de
`commands.txt`. Para ver un menú, el navegador necesitaba un replay.

El criterio de GO se fijó por adelantado:

1. Sin argumentos, el visual abre `page_pregame.xml` vía `InitVfs` +
   `Init(args, INIT_MODS)` + `InitGraphics(...)` **reales**, con menú
   dibujado, hover, click y apertura de página hija.
2. `-replay` conserva el terreno y `-norender` la puerta de determinismo.
3. Las dos puertas verdes (200/200 y 501/501).
4. El arnés queda medible y sustancialmente reducido.

---

## 2. Reconocimiento: el inventario

El primer paso fue cruzar bloque a bloque `Init()` (`GameSetup.cpp:539`)
e `InitGraphics()` (`:638`) contra lo que el arnés ya hacía.

**El hallazgo que cambió la evaluación del riesgo:** `GameSetup.o` ya
estaba enlazado, porque el arnés llamaba a `MountMods` y `EarlyInit`, que
viven ahí. Los 42 símbolos sin resolver documentados en el spike 16 ya
venían en buena parte de ese objeto. Llamar a `Init()` **no añadía
símbolos nuevos al enlace: solo los ejecutaba**.

El riesgo, por tanto, no era de enlace sino de ejecución, y se
concretaba en cinco puntos:

| Bloque | Símbolo que aborta |
|---|---|
| `CNetHost::Initialize()` | `enet_initialize` |
| `curl_global_init` + `g_UserReporter.Initialize()` | `curl_*` |
| `g_Profiler2.EnableHTTP()` | `httplib::*` |
| `RunHardwareDetection()` | ausente: `HWDetect.cpp` no se compila en wasm32 |
| `game_view_handler` | desreferencia `g_Game->GetView()` sin comprobarlo |

Ninguno es alcanzable ni tiene sentido en una pestaña: no hay sockets
UDP, ni telemetría, ni un puerto donde escuchar, ni SMBIOS, ni cámara sin
vista. Los cinco se guardaron con `OS_EMSCRIPTEN` (parche 0053).

Nota sobre el enlace: wasm-ld hace GC de lo inalcanzable, así que un
símbolo indefinido **desaparece del aviso** si la función que lo llama no
se alcanza desde `main`. Eso explica por qué los guards reducen la
cuenta, y por qué activar `Init()` la habría subido en 8 (los `httplib`)
de no haberse guardado también el HTTP del profiler.

---

## 3. Lo que se hizo

Un parche por responsabilidad, con las dos puertas de por medio:

- **0053** — los cinco guards en `GameSetup.cpp`, más `-locale=<code>`
  aplicado a la config antes de construir `L10n` (el flag es del arnés y
  las guías de los spikes 14–16 lo usan verbatim; `-conf=locale:<code>`,
  que es upstream, sigue funcionando).
- **0054** — el guard de `CGameView` en `Game.cpp`, explícito (ver §4).
- **0055** — el entry point: la secuencia real, el menú por defecto, el
  replay bajo `-replay` y el msgbox bajo `-msgbox`.
- **0056** — `BUILD_WASM.md`.

El orden final, que es el de `main.cpp`:

```
EarlyInit
InitVfs(args)              cache/, las dos capas de config/, screenshots/,
                           saves/ y l10n/
InitIcuData()              antes de Init, que construye L10n
Init(args, INIT_MODS)      config, profilers, ScriptContext, los mods de
                           mod.enabledmods con su MountMods, y L10n
ApplyBrowserConfig()       lo que CVideoMode y CFontManager leerán
InitGraphics(args, 0, ...) SDL, CVideoMode (ventana + device WebGL2 +
                           swap chain), CRenderer, InitInput, InitPs
```

Dos detalles que el motor resolvió mejor de lo previsto:

- **Los directorios de MEMFS no hay que crearlos.** Ningún mount de
  `InitVfs` pide `VFS_MOUNT_MUST_EXIST`, y `VFS::Mount` crea lo que falte
  (`lib/file/vfs/vfs.cpp:73`). Las llamadas `CreateDirectories` a mano
  desaparecieron.
- **`saves/` monta con `VFS_MOUNT_WATCH`**, y el backend no-op de
  `lib/sysdep/os/emscripten/edir_watch.cpp` ya lo satisfacía.

---

## 4. El problema que justifica el spike

`Game.cpp` tenía este guard, escrito cuando el port estrenó renderer:

```cpp
m_GameView(CRenderer::IsInitialised() && g_VideoMode.GetBackendDevice()
    ? new CGameView(g_VideoMode.GetBackendDevice(), this) : nullptr),
```

Mantenía `m_GameView` a nulo por la razón correcta, pero **mediante la
prueba equivocada**: ese puntero era nulo únicamente porque el entry
point creaba su device a espaldas de `CVideoMode`. En cuanto el arranque
pasó por el `InitGraphics` real, `CVideoMode` pasó a tener un device
válido y la condición **dejó de guardar en silencio**: se construyó
`CGameView`, el `UnitManager` recibió su `ObjectManager` y la simulación
empezó a cargar actores y modelos — visible como una oleada de
`CObjectManager::FindActorDef()` durante el replay.

Cargar arte dentro de la simulación es exactamente lo que este objetivo
evita para seguir siendo byte-idéntico a los goldens. El guard pasa a
declarar la intención (`m_GameView(nullptr)`) en vez de inferirla de la
fontanería del renderer.

**La lección generaliza:** un guard que depende de un efecto colateral
del arnés deja de guardar el día que el arnés desaparece. Quedan por
revisar con esta lente los demás guards de la serie.

---

## 5. Evidencia

Con `spikes/17-arranque-real/cdp-arranque.mjs` sobre Chrome headless:

| Captura | Qué prueba |
|---|---|
| `spike17-splash.png` | El splash que **el mod** abre en el primer tick |
| `spike17-menu.png` | El menú tras cerrar el splash |
| `spike17-hover.png` | El item bajo el ratón reacciona |
| `spike17-child.png` | `page_credits.xml` abierta con un click |
| `spike17-closed.png` | Pila de vuelta a 1, menú operativo |

Traza del arranque:

```
SPIKE: ICU common data initialized (1338016 bytes)
SPIKE: Init() done (locale 'es_419', 1 dictionary loaded)
SPIKE: InitGraphics() done (1024x768, 1 page(s) on the stack)
SPIKE: GUI page stack depth is now 2      <- el splash, pedido por el mod
SPIKE: first CRenderer frame presented
SPIKE: GUI page stack depth is now 1      <- cerrado con su btnOK
SPIKE: GUI page stack depth is now 2      <- click en «Credits»
SPIKE: GUI page stack depth is now 1      <- cerrado con «Close»
```

Los otros dos modos:

- `-replay` reproduce `commands.txt` con su terreno y la simulación
  avanzando; con `-noguidraw` se ve el terreno limpio
  (`spike17-terreno.png`).
- `-norender` completa el replay en Node y sale 0.

Y las dos puertas, con los cambios dentro:

```
bash wasm-libs/verify.sh                            -> REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501   -> REGRESSION OK (501/501)
```

---

## 6. Resultado frente al criterio

| Criterio | Estado |
|---|---|
| Menú por el camino real, hover, click, página hija | **Cumplido** |
| `-replay` conserva terreno; `-norender` la puerta | **Cumplido** |
| Dos puertas verdes | **Cumplido** |
| Arnés reducido | **Cumplido con matiz** (ver abajo) |

El arnés pasa de **986 a 909 líneas**: menos de lo que sugiere el diff
(142 inserciones frente a 219 borrados), porque buena parte de lo
añadido son comentarios que explican el orden y el porqué de cada paso.

El número bruto es el dato menos interesante. Lo que desapareció es
**todo el arranque duplicado**: `InitBackendDevice` (52 líneas de SDL,
device y swap chain a mano), `InitGuiPage`, `InitL10n` y el montaje VFS
manual. Lo que queda escrito a mano es lo que el motor no puede hacer sin
`CGameView`: recorrer `commands.txt`, `LiteScene` y un `RenderFrame` que
imita a `CRenderer::RenderFrameImpl`. Ese es, con nombre y apellidos, el
siguiente trozo de arnés a retirar, y depende del spike de actores.

---

## 7. Reservas

1. **42 → 50 símbolos sin resolver.** El neto real es +8 (`httplib`), y
   se guardaron: la cuenta vuelve a 42 en el binario final. Sigue
   pendiente la decisión de fondo de enlazar curl/enet/sodium o
   excluirlos con un `CONFIG2_*`.
2. **`gui/credits/texts/translators.json` no existe** en el checkout (se
   genera desde Transifex). La página de créditos se abre y se cierra,
   pero registra un `ERROR` al leerlo. Preexistente al spike.
3. **El splash reaparece en cada recarga.** `SplashscreenHandler.js`
   consulta `gui.splashscreen.version` en la config de usuario, que no
   persiste sin IDBFS. Es el mismo hueco que dejó el spike 14 con
   `SaveLocale`.
4. **La ventana la dimensiona el CSS.** El port SDL resuelve
   `SDL_GetWindowSize` por `offsetWidth`/`offsetHeight`, que incluyen el
   borde: con `border: 1px` el motor arrancaba a 1026x770. La plantilla
   `wasm-libs/visual/index.html` usa ahora `outline`.
5. **Los guards del tipo «0054» no están auditados.** Ver §4.

---

## 8. Documentos

| Documento | Contenido |
|---|---|
| `17-arranque-real/GUIA_REPRODUCIBILIDAD.md` | Camino feliz completo |
| `17-arranque-real/BITACORA_PROBLEMAS.md` | Los 6 problemas, con causa raíz |
| `17-arranque-real/cdp-arranque.mjs` | Driver CDP del menú |
| `17-arranque-real/cdp-replay.mjs` | Driver CDP del modo replay |
| `0ad-patches/0053`–`0056` | Los parches |
