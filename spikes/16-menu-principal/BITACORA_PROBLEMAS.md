# Spike 16 — Bitácora de problemas

Problemas en orden de aparición, con síntoma, causa raíz, resolución y
lección. Tres de los siete son reincidencias de bitácoras anteriores, lo
que dice más del proceso que del código.

---

## 1. El pin de `Math.random` era inviable (decisión de diseño anulada)

**Síntoma.** No llegó a haberlo: el problema se detectó leyendo el motor
antes de escribir el arnés.

**Contexto.** `MainMenuPage.js:41` elige el bioma del fondo con
`pickRandom(Object.values(backgrounds))`. El plan aprobado era empaquetar
un solo bioma (4,4 MB en vez de 25,7) y fijar `Math.random` con un probe
JS one-shot, sin tocar ficheros del mod — la técnica del spike 13.

**Causa raíz.** El probe necesita el realm de la página, y ese realm no
existe hasta que la página se carga. Pero la carga es **síncrona de
principio a fin**: `SwitchPage` → `OpenChildPage` → `LoadPage`
(`GUIManager.cpp:163`) → `CallPageInit`. Cuando `SwitchPage` retorna,
`pickRandom` ya se ejecutó. No hay ventana donde instalar el probe.

**Resolución.** Empaquetar los cuatro fondos. Se informó del hallazgo y
del cambio de plan antes de gastar la descarga.

**Lección.** El comentario del spike 13 («init se difiere al primer
tick») describía un síntoma observado en el msgbox, no el contrato del
motor. Un comentario heredado no es una especificación: para decisiones
de diseño, leer la función.

---

## 2. Contexto GL ausente por flags de Chrome inventados

**Síntoma.** Primera corrida del driver CDP: `ERROR: SDL_GL_CreateContext
failed: 'Could not create EGL context (... EGL_BAD_MATCH)'`, seguido de
`SPIKE: GL::CDevice::Create failed` y el replay corriendo headless. El
GUI nunca se inicializa (el arnés solo lo abre si el renderer vive), así
que el driver expiró esperando `SPIKE: GUI page loaded`.

**Causa raíz.** Se lanzó Chrome con `--use-gl=swiftshader` y
`--disable-gpu-sandbox`, añadidos por costumbre. La receta que los spikes
07–15 dejaron documentada no lleva ninguno de los dos.

**Resolución.** Usar la receta de
`spikes/15-icu-data/GUIA_REPRODUCIBILIDAD.md` tal cual.

**Lección.** El arnés también es parte del experimento reproducible. Un
fallo del arnés se lee igual que un fallo del port, y cuesta el mismo
tiempo de corrida descartarlo.

---

## 3. `pkill -f` que se mata a sí mismo — dos veces

**Síntoma.** El comando termina con exit 144 y no lanza Chrome.

**Causa raíz.** Es el problema 5 de la bitácora del spike 14. La primera
vez, el patrón `remote-debugging-port=9333` coincidía con el propio
proceso `bash`. La segunda vez —ya con el truco de la clase de carácter,
`[r]emote-…`— el comando **seguía** autocoincidiendo, porque en la misma
línea venía el `google-chrome --remote-debugging-port=9333` que se iba a
lanzar después: la cadena literal estaba igualmente en la línea de
órdenes del shell.

**Resolución.** El `pkill` va en su propia llamada, nunca encadenado al
comando que contiene el patrón.

**Lección.** La clase de carácter protege del patrón, no de la línea. Con
`pkill -f`, lo que importa es la línea de órdenes completa del proceso
que ejecuta el `pkill`.

---

## 4. El directorio de trabajo persiste entre llamadas

**Síntoma.** `cat mod/gui/page_pregame.xml` → «No existe el fichero»,
justo después de que `ls` hubiera listado ese mismo fichero.

**Causa raíz.** Problema 3 de la bitácora del spike 06. El cwd persiste
entre llamadas al shell, y una llamada anterior lo había dejado en
`0ad/` en vez de `binaries/data/mods/`.

**Resolución.** Rutas absolutas, o variable de ruta al principio del
comando.

**Lección.** Ya estaba escrita en el spike 06; el coste de reincidir es
bajo pero constante.

---

## 5. El cierre estático de texturas no es el cierre real

**Síntoma.** Tras cachear las 11 texturas que el menú pidió en la primera
corrida, el item bajo el ratón seguía saliendo magenta.

**Causa raíz.** Dos cierres distintos y ninguno obvio:

- Los `sprites.xml` del árbol **declaran 83** texturas; el menú **dibuja
  28**. Cachear el cierre estático habría multiplicado por tres el
  trabajo y la descarga.
- El cierre dinámico depende del **estado**: los sprites de hover
  (`StoneButtonFancyOver` → `button_stone_selected*`) no se cargan hasta
  que el ratón pasa por encima. La primera corrida, sin hover, no los
  nombró.

**Resolución.** La lista sale de ejecutar y recoger los `ERROR:
CCacheLoader failed…`, con el driver CDP ejercitando hover y click; el
generador se cierra cuando una corrida completa no produce ninguno.

**Lección.** Para assets cargados perezosamente, el oráculo es el motor
en marcha, no el XML. Y el guion de prueba tiene que tocar cada estado
visual que se quiera dar por bueno.

---

## 6. Símbolos indefinidos que pasan a estar vivos

**Síntoma.** Tras añadir `GuiScriptingInit`, el link avisa de **45**
símbolos sin resolver: `curl_*`, `enet_*`, `sodium_*`/`crypto_*` y tres
mangled de C++.

**Causa raíz.** Dos causas distintas bajo el mismo síntoma, y solo se vio
al desmanglar los tres últimos con `c++filt`:

- Registrar la superficie JSI hace código vivo a
  `JSInterface_UserReport`, `JSInterface_ModIo` y `JSInterface_Network`,
  que llaman a esas bibliotecas. A diferencia de `Sound` y `Lobby` —con
  stubs upstream bajo `CONFIG2_AUDIO` y `CONFIG2_LOBBY`—, esos tres no
  tienen guard. Son **42** símbolos.
- `QuitEngine(int)`, `IsQuitRequested()` y `RestartEngine()` no son
  bibliotecas ausentes: los define `main.cpp`, al que este entry point
  **sustituye**. Eran un contrato del port sin cumplir.

**Resolución.** Los tres del contrato, implementados (parche 0051) con la
semántica del navegador: `QuitEngine` para el bucle principal y deja el
módulo vivo con el último frame, porque no hay proceso que terminar. Los
42 de bibliotecas quedan como reserva documentada (§7.2 del informe): el
aviso de link y el abort nombran el símbolo, y son deuda que se paga
cuando entren lobby, gamesetup multijugador o mod.io.

**Nota de la medición.** Se comprobó antes de tocar nada qué pasa al
pulsar «Exit»: no aborta. El item abre un diálogo de confirmación y
resuelve con `closePageCallback`, no con `Engine.Exit`
(`MainMenuItems.js:386-398`). La ruta peligrosa existía, pero no era la
que parecía.

**Lección.** «45 símbolos indefinidos» no es un diagnóstico. Desmanglar la
lista los separó en dos problemas con soluciones distintas, y uno de ellos
no era una carencia del entorno sino un contrato propio sin escribir.

---

## 7. `Terms_and_Conditions.txt` ausente — resuelto

**Síntoma.** `ERROR: CVFSFile: file gui/userreport/Terms_and_Conditions.txt
couldn't be opened (vfs_load: -110100)` al arrancar el menú.

**Causa raíz.** `initUserReport()` lo lee, y el overlay solo empaquetaba
`gui/common/` y `gui/pregame/`.

**Resolución.** `gui/userreport/` entero al overlay (12 KB), en
`gen_pregame_assets.sh`. El arranque queda sin un solo `ERROR` de
`CVFSFile`.

**Lección.** Un error benigno documentado sigue siendo ruido que hay que
volver a descartar en cada corrida. Cuando cuesta 12 KB, sale más barato
arreglarlo que explicarlo.

---

## 8. Tooltip congelado tras cerrar la página hija — artefacto, no bug del port

**Síntoma.** En la captura posterior al «Close» de `page_credits.xml`, el
tooltip del item «Credits» («Show the 0 A.D. credits.») sigue dibujado
sobre el menú, aunque el ratón está en la esquina opuesta.

**Causa raíz.** Dos comportamientos del `CGUIManager` que solo se
contradicen si el ratón deja de moverse:

- `TickObjects` (`GUIManager.cpp:441`) tickea **todas** las páginas de la
  pila, no solo la de arriba. La del menú sigue llamando
  `m_Tooltip.Update(FindObjectUnderMouse(), m_MousePos, *this)`
  (`CGUI.cpp:353`) mientras la hija está abierta.
- `HandleEvent` (`GUIManager.cpp:374`) entrega los eventos **solo a
  `top()`**. La página de abajo no recibe ni un `mouseMoved`, así que su
  `m_MousePos` queda congelado sobre «Credits» y su `GUITooltip` se queda
  en `ST_SHOWING`.

Al desapilar, el menú vuelve a estar arriba con ese estado intacto. El
tooltip se oculta en cuanto `m_MousePos` cambia, que es lo que ocurre
siempre con una persona delante.

**Bug o artefacto.** Artefacto del arnés. El código implicado no tiene ni
un guard de plataforma: en nativo pasa exactamente lo mismo si se cierra
un diálogo sin mover el ratón (con Esc, por ejemplo). No es del port, y
arreglarlo sería un cambio upstream fuera del alcance del spike.

**Resolución.** Ninguna en el motor. El driver hace un movimiento de
ratón final y captura `spike16-tooltip-resuelto.png`, que es la prueba
del diagnóstico: mismo binario, mismo frame siguiente, tooltip ausente.

**Lección.** Un arnés que no mueve el ratón no reproduce las condiciones
de uso. Antes de anotar un síntoma visual como reserva, conviene
preguntarse qué hace un humano que el guion no hace — aquí, una
predicción comprobable de un solo evento la resolvió.

---

## Lo que no dio problemas (y se esperaba que diera)

- **Módulos ES.** `mainmenu.js` y sus cinco imports cargaron a la
  primera. El motor ya llama `RunJobs()` tras `LoadedXmlFiles()`
  (`GUIManager.cpp:250`) y el `ModuleLoader` no usa hilos.
- **El fan-in JSI.** Los 22 módulos que registra `GuiScriptingInit` ya
  tenían objeto en el workspace visual desde el spike 08.
- **El montaje del mod public.** Ya estaba montado: el replay lo declara
  y `Mod::EnableMods` añade el mod base.
- **No hubo regresión del msgbox** pese a registrar la superficie JSI
  para ambas páginas.
