# Spike 17 — Bitácora de problemas

Seis problemas. El primero es el que justifica por sí solo haber hecho
el spike; los demás fueron trámite, pero dos de ellos son trampas del
arnés de pruebas que ya estaban documentadas y volvieron a morder.

---

## 1. El guard de `CGameView` dejó de guardar en silencio

**Síntoma.** Al probar `-replay` con el arranque ya migrado, el log se
llenó de errores que nunca habían aparecido:

```
ERROR: CCacheLoader failed to find archived or source file for: "art/actors/flora/trees/oak_hungarian.xml"
ERROR: CObjectManager::FindActorDef(): Cannot find actor 'flora/trees/oak_hungarian.xml'
ERROR: CCacheLoader failed to find archived or source file for: "art/actors/structures/iberians/storehouse.xml"
...
```

Es decir: **la simulación había empezado a cargar arte de unidades**,
justo lo que el port evita para seguir siendo byte-idéntico a los
goldens.

**Causa raíz.** El guard de `ps/Game.cpp` decía:

```cpp
m_GameView(CRenderer::IsInitialised() && g_VideoMode.GetBackendDevice()
    ? new CGameView(g_VideoMode.GetBackendDevice(), this) : nullptr),
```

La intención era «en este target no hay `CGameView`», pero la prueba
elegida era `g_VideoMode.GetBackendDevice()`, que valía `nullptr`
**solo porque el entry point creaba el device por su cuenta, a espaldas
de `CVideoMode`**. En cuanto el arranque pasó por el `InitGraphics`
real, `CVideoMode` pasó a tener su device, la condición se volvió cierta
y el guard desapareció sin un solo aviso del compilador.

**Resolución.** Hacerlo explícito: `m_GameView(nullptr)` bajo
`OS_EMSCRIPTEN`, con el comentario que explica por qué la condición
anterior era engañosa (parche 0054). Tras el cambio, ni un solo
`FindActorDef` en el log.

**Lección.** Un guard que se apoya en un efecto colateral del arnés deja
de guardar el día que el arnés desaparece — y lo hace en silencio,
porque sigue compilando y sigue siendo una expresión válida. Los guards
deben declarar la intención, no inferirla de la fontanería. Quedan por
auditar con esta lente los demás guards de la serie.

---

## 2. El splash del arranque no estaba empaquetado

**Síntoma.** Con el arranque real, la pila de páginas subía a 2 sola y
el log decía:

```
ERROR: CCacheLoader failed to find archived or source file for: "gui/page_splashscreen.xml"
```

El driver, que esperaba abrir «Credits» sobre el menú, hacía timeout.

**Causa raíz.** No es un fallo: es el comportamiento nativo. `InitPs`
pasa `isStartup: true` en el `initData` de la página, y
`SplashscreenHandler.js:5` abre `page_splashscreen.xml` en el primer
tick del menú. El arnés omitía `isStartup` **a propósito** desde el
spike 12, precisamente para que la pila se quedara en 1.

**Resolución.** Empaquetar el splash, que es lo fiel al flujo real: son
3 ficheros (`page_splashscreen.xml` + `splashscreen/`) y su árbol de
includes no añade ninguna textura nueva. Se añadió a
`gen_pregame_assets.sh` y a su guardia de includes. El driver del spike
cierra el splash con su `btnOK` antes de seguir.

**Lección.** Al sustituir arnés por motor, los comportamientos que el
arnés suprimía «para simplificar» reaparecen. Cada uno hay que
atenderlo, no suprimirlo otra vez: el splash es la primera página hija
que el mod pide por su cuenta, y como tal es evidencia de que el
arranque es el bueno.

---

## 3. La ventana arrancaba a 1026x770

**Síntoma.** `InitGraphics() done (1026x770, ...)` en vez de 1024x768,
con todo el GUI desplazado un píxel.

**Causa raíz.** El port SDL2 de Emscripten resuelve `SDL_GetWindowSize`
con `offsetWidth`/`offsetHeight` del canvas, que **incluyen el borde
CSS**. La plantilla del arnés tenía `border: 1px solid #444`, así que
1024+2 y 768+2. Antes no se notaba porque el entry point fijaba
`g_xres`/`g_yres` a mano; ahora los fija `CVideoMode` desde el tamaño
real (`VideoMode.cpp:522`).

**Resolución.** `outline: 1px` en vez de `border: 1px` en
`wasm-libs/visual/index.html`: mismo marco visual, sin afectar al
tamaño de caja.

**Lección.** Al pasar a `CVideoMode`, el tamaño de la ventana lo decide
el DOM. Cualquier CSS que altere el modelo de caja del canvas es
configuración del motor.

---

## 4. El cursor no decodificaba

**Síntoma.** `ERROR: Can't decode image for cursor` en cada cambio de
cursor.

**Causa raíz.** `config/default.cfg` pide `cursorbackend = "sdl"`, que
sube el arte de cursor del mod con `SDL_CreateColorCursor`. Esos `.png`
son punteros de Git LFS en el checkout, así que `Tex::decode` falla
(`VideoMode.cpp:224`). Antes no se veía porque el arnés nunca creaba
`CVideoMode`, y con él el `CCursor`.

**Resolución.** Fijar `cursorbackend = "system"` en `ApplyBrowserConfig`.
En una pestaña el cursor correcto es el del navegador de todos modos.

---

## 5. `pkill` en la misma línea que `google-chrome`

**Síntoma.** Chrome moría nada más lanzarse (exit 144) y el driver no
encontraba ningún target.

**Causa raíz.** El `pkill -f "[r]emote-debugging-port=9333"` se puso en
la misma línea que el `google-chrome ... --remote-debugging-port=9333`
que venía después: la cadena del patrón aparece en la línea de órdenes
del propio shell, así que se mata a sí mismo.

**Resolución.** `pkill` en su propia llamada, siempre.

**Lección.** Estaba documentado en `PROXIMO_SPIKE.md §4.5` desde el
spike 16 y aun así volvió a pasar. Queda en la guía de este spike
también.

---

## 6. El cwd persiste entre llamadas al shell

**Síntoma.**
`Error: Cannot find module '.../visual/bin/spikes/17-arranque-real/cdp-replay.mjs'`

**Causa raíz.** Una llamada anterior había dejado el shell en `bin/`, y
la ruta del driver era relativa.

**Resolución.** Rutas absolutas para todo. También documentado desde el
spike 16.

---

## Lo que no dio problemas

- **`InitVfs` sobre MEMFS.** Se temía tener que crear a mano los
  directorios de `screenshots/`, `saves/` y `l10n/`: ningún mount pide
  `VFS_MOUNT_MUST_EXIST` y `VFS::Mount` los crea
  (`lib/file/vfs/vfs.cpp:73`).
- **`VFS_MOUNT_WATCH` en `saves/`.** El backend no-op de
  `lib/sysdep/os/emscripten/edir_watch.cpp` ya lo cubría.
- **`psDisplayError` tocando `g_VideoMode` sin inicializar.** El propio
  upstream lo contempla y falla en silencio
  (`VideoMode.cpp:778-781`).
- **`CJoystick::Initialise`.** Sale de inmediato: `joystick.enable` es
  `false` por defecto.
- **`CConsole::Init` pidiendo la fuente `mono-10`.** `LoadFont` cae al
  `fonts.default` si no hay `fonts.mono.regular`; aun así se apuntó
  `DejaVuSansMono.ttf`, que está en el overlay.
- **`SetWindowIcon`.** Falla con un `LOGWARNING` y sigue.
- **El validador RelaxNG de shaders.** El arnés lo registraba a mano
  «porque el device compila sus probes antes que `CShaderManager`»; en
  el flujo nativo ocurre exactamente lo mismo y funciona, así que se
  retiró sin consecuencias.
