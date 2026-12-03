# 0 A.D. → WebAssembly — Estado del proyecto y camino por delante

Cierre del Spike 44, 2 de diciembre de 2026. El port ejecuta una alfa de
Mainland Tiny para un jugador en Chrome con WebGL 2. El motor de referencia
es `0ad/wasm-port` en `921f5f1986c7aef9bf694f51696c45e1ef58cf00`, con
[99 parches](0ad-patches/README.md) sobre `62e116340e`.

## Qué se verificó

| Entorno | Evidencia |
|---|---|
| Juego local por HTTP | Chrome abrió Mainland Tiny templado con semilla 42, íberos humanos contra Petra gala y conquista. Se comprobó que el preset resiste preferencias previas, que las funciones aplazadas quedan deshabilitadas y que el resumen y el árbol de íberos y galos abren. Tras cerrar el árbol se ejecutó una orden de movimiento que quedó en el replay. |
| Entrega HTTPS | Se comprobó la revisión activa y el acceso a recursos por versión. La descarga iniciada con la referencia del Spike 43 terminó y sus bytes coincidieron después de activar el Spike 44. |
| Otro equipo y otra red | Queda por completar una partida hasta su desenlace y medir las corridas fría y caliente hasta la primera orden aceptada. |

El [índice de spikes](spikes/README.md#spike-44--opciones-disponibles-en-la-alfa-mainland)
enlaza los [resultados y capturas del Spike 44](spikes/44-opciones-alfa/evidencia/RESULTADO.md).
El índice del paquete final tiene revisión
`6d44853a789f4e751922e1cdb2437362349837258aacd35a1521dabcf89f1194`.
El [Spike 43](spikes/43-defectos-alfa/evidencia/RESULTADO.md) es la referencia
para las correcciones de páginas de civilización, decals y HUD.

## Siguiente paso

Ejecutar el [protocolo de prueba externa](spikes/PROXIMO_SPIKE.md) con el
paquete final. Registrar revisión, navegador, equipo, red, condición de
caché y tiempo hasta la primera orden aceptada. Documentar el desenlace
y el resumen de una partida completa en ese mismo entorno.

## Regresiones del motor y build

```sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
```

El [registro de regresiones del Spike 44](spikes/44-opciones-alfa/evidencia/regresiones.txt)
documenta `REGRESSION OK` en 200/200, 501/501, 60/60 y 60/60.
Mainland y Anatolian Plateau se comparan con sus goldens nativos congelados.
Los dos replays de órdenes también se verifican con el motor nativo.

## Hitos técnicos hasta el Spike 29

### Fase de viabilidad (¿es siquiera posible?) — CERRADA
Las tres preguntas que podían matar el proyecto, respondidas con sí y con evidencia
ejecutable:

1. **Rendimiento sin JIT.** SpiderMonkey compilado a WASM corre solo en modo
   intérprete (sin JIT). Se midió con un proxy nativo (JIT desactivado, 2 líneas en
   `ScriptContext.cpp`): la simulación consume ~12% del presupuesto de turno de 200ms
   en el peor caso medido. El JS es solo ~1/3 del turno; el trabajo pesado
   (pathfinding, motion) es C++. **Viable con holgura.**

2. **SpiderMonkey (MozJS 128.13.0 ESR) cross-compila a `wasm32-unknown-emscripten`.**
   Requirió ~16 parches al build system de Mozilla (`mach`/moz.build no soporta el
   target Emscripten de fábrica, solo WASI). El componente Rust cross-compila con
   `panic="unwind"`. Single-threaded (sin `-sUSE_PTHREADS`, sin SharedArrayBuffer).
   Prueba de vida: evalúa `40+2=42` en WASM.

3. **El motor integrado corre simulación determinista en WASM.** El motor headless
   enlaza contra el SpiderMonkey-WASM y produce hashes de estado byte-idénticos al
   binario nativo, turno a turno.

### Hitos del motor visual
4. **Terreno real** renderizando en WebGL2 vía el `CRenderer` real, con texturas de
   arte reales (bioma templado, blends de alphamap). El backend GL de 0 A.D. mapea a
   WebGL2 vía el camino `CONFIG2_GLES` (herencia Android latente en el código).

5. **Texto real** con FreeType corriendo en runtime bajo WASM (puerto oficial de
   Emscripten `-sUSE_FREETYPE=1`), rasterizando glifos de las fuentes reales de 0 A.D.

6. **GUI real** dibujándose: `page_msgbox.xml` del mod base — titlebar, sprites
   9-slice, botón, texto bold+stroke — sobre el terreno. Pipeline completo:
   XML → validación RelaxNG → JS `init()` en SpiderMonkey → proxies GUI → layout de
   texto → sprites → canvas2d → WebGL2.

7. **Input funcionando:** hover y clic sobre la GUI, wheel/zoom + drag/pan sobre
   la cámara y un clic derecho de prueba que alcanza la simulación. La cadena DOM →
   SDL2 → dispatcher → handlers se ejecuta en el navegador.

8. **Arranque y menú reales:** sin argumentos, el visual recorre `InitVfs` →
   `InitIcuData` → `Init` → `InitGraphics` y abre el menú del mod `public`. ICU y
   sus datos filtrados habilitan traducciones, locales, fechas y números. Idioma,
   opciones y partidas guardadas persisten mediante IDBFS antes de `main()`.

9. **Assets servidos por HTTP:** el visual ya no depende de un `.data` monolítico.
   Un índice reproducible agrupa assets por escenas, Cache Storage evita repetir
   descargas y los grupos tardíos se incorporan a MEMFS/VFS después de `main()`.
   El perfil de replay termina 200/200 en Chrome y 200/200 + 501/501 en Node.

10. **Escena y primer actor reales:** `CGameView`/`ObjectManager` sustituyen a
    `LiteScene` en el replay visual. El pipeline de modelos carga y dibuja un actor
    Gaia (`grass_soft_large`) con PMD, DDS, material y shader reales. La escena
    conserva 200/200 en Chrome y los cuatro oráculos Node siguen verdes.

11. **Cámara y frame nativos:** `game_view_handler` está registrado de forma segura
    por capacidad, `CGameView::Update` corre cada frame y el visual ya no compone
    swap chain/escena/GUI/presentación a mano: llama `g_Renderer.RenderFrame(true)`.
    Chrome midió zoom +32 y paneo del pivote 27,174 unidades por eventos reales,
    además de cerrar 200/200.

12. **Primer comando humano reproducible:** una barrera detiene la sesión con
    `CurrentTurn == 50`; un clic derecho real elige un destino cuantizado y publica
    un `walk` por `ICmpCommandQueue`/`CLocalTurnManager`. La entidad se mueve en la
    ejecución 51 y el replay conserva exactamente un comando más 60 hashes full.
    Nativo, headless WASM y visual WASM reproducen 60/60. La preselección C++
    sigue siendo reserva; la ausencia del actor se cierra en el hito siguiente.

13. **Primera unidad skinned y animada:** el actor real de la entidad 151
    (`units/iber/support_civilian`) carga vestido, cabeza/casco, texturas,
    materiales, modelo de 46 huesos y nueve clips PSA observados. El grupo HTTP
    medido tiene 61 archivos / 1.168.081 bytes. Chrome demuestra idle/walk
    esqueléticos y movimiento visible conservando exactamente el comando y los
    60 hashes del Spike 23; visual/headless siguen 60/200/501 y la cámara 200/200.
    La reserva que queda es selección mediante GUI de sesión, no animación.

14. **Selección y orden desde la GUI de sesión real:** `page_session.xml` del mod
    `public` se abre sobre la sesión viva y el gesto pasa a mandar. Un clic
    izquierdo selecciona la entidad 151 por `Engine.PickEntityAtPoint`/`g_Selection`
    y un clic derecho publica la orden por `unit_actions.js` →
    `Engine.PostNetworkCommand`; con `-session-gui` el handler nativo del Spike 23
    solo observa. El comando grabado trae la formación por defecto del mod, no el
    payload que construía el arnés. Los 50 hashes anteriores a la orden son byte a
    byte los del Spike 23: la GUI de sesión abierta no perturba la simulación. El
    replay nuevo se reproduce 60/60 en nativo, headless y visual. Reserva: los
    paneles se dibujan con la textura de reemplazo salvo tres máscaras del
    minimapa.

15. **Partida iniciada desde el menú:** «Single-player» → «Matches» abre
    `page_gamesetup.xml` del mod, «Start Game!» llama a `Engine.StartGame`, el
    bucle drena `PS::Loader` y `loading.js` entrega `page_session.xml`. La
    partida corre en **tiempo real** —`g_Game->Update` guardado, para no doblar
    el paso de ningún replay— y en ella la unidad 151 se selecciona con un clic
    y se ordena por `unit_actions.js`. El cierre, medido antes de escribir
    código, son 409 ficheros / 387.477 bytes sin un objeto LFS nuevo;
    escaramuzas (66 MiB) y escenarios (26 MiB) quedan fuera. Como el tipo de
    mapa por defecto del mod es «skirmish» y su catálogo no entra, la partida
    arranca configurada por `config/matchsettings.json`, derivado de la
    cabecera `start` del golden Mainland: la partida del menú son los ajustes
    del oráculo. Los cuatro replays siguen 200/501/60/60.

16. **Puertas visuales fiables por construcción:** las tres puertas de navegador
    pasaban por suerte y una de ellas ya no pasaba. Instrumentar el arnés y medir
    —antes de escribir el arreglo— desmintió el diagnóstico heredado: el port
    SDL2 no cachea nada (relee `getBoundingClientRect` en cada evento) ni
    escala; lo que se movía era el canvas, 7,5 px, media barra de
    desplazamiento, y se movía **durante** los clics de calibración, no después,
    porque `Page.captureScreenshot` con `captureBeyondViewport` retira la barra
    y la restaura de forma asíncrona. La calibración medía ese movimiento y lo
    aplicaba a un clic donde ya no ocurría. El arreglo es una regla de CSS que
    ancla el canvas —sin tocar el motor ni `ORDER_PIXEL`, que define el destino
    del `walk` grabado— y deja las tres puertas verdes con Chrome limpio y sin
    reintentos.

17. **Partida cerrada, y otra detrás:** el camino de vuelta es entero del mod
    —«Exit» del menú de sesión → `QuitConfirmation` → `Engine.EndGame` →
    `page_summary.xml` → menú principal— y lo único que le faltaba a este entry
    point era mirar. Dos añadidos: una sonda que publica la caja y el rótulo de
    los botones del camino de salida, y un observador que se entera de que
    `EndGame` destruyó `g_Game` y limpia el estado de partida viva. El grupo de
    assets son ocho ficheros / 0,05 MiB, de los que dos —`page_msgbox.xml` del
    mod base y su directorio— no los da ningún cierre declarado: el diálogo se
    abre con `Engine.OpenChildPage`, una cadena en JS que ningún recorrido de
    `<include>` puede ver. La segunda partida en la misma sesión del navegador
    destapó el puntero colgante que este tipo de corte existe para encontrar:
    `sessionProbesInstalled` no volvía a `false`, así que la sesión nueva corría
    sin observadores —sus gestos funcionaban y nada lo decía—. Punto 4 del
    «mínimo jugable» cerrado salvo guardar/cargar, que quedó fuera del alcance a
    propósito.

18. **El juego se ve como el juego:** las cuatro escenas que el port recorre
    —menú principal, configuración, sesión y resumen— cierran con **cero
    assets ausentes**, medido por el motor y no por el ojo. La pieza que queda
    para siempre es la sonda del **cierre observado**: hasta aquí los
    subconjuntos servidos se calculaban recorriendo declaraciones, y un cierre
    declarado no ve ni un directorio leído por nombre ni una página abierta con
    una cadena. El VFS sí sabe qué no encontró, y ahora lo dice agrupado por
    escena y clasificado por tipo —distinguir un `LoadFile` fallido de un
    `GetFileInfo` fallido es lo que resolvió el caso del cielo, que no pasa por
    `CCacheLoader`—. El primer inventario fueron 255 rutas, de las que 249 eran
    las líneas `CCacheLoader failed` del log: el inventario y el criterio del GO
    eran el mismo conjunto medido dos veces. Sirviéndolo hicieron falta **tres
    rondas** (255 → 54 → 14 → 4), porque un asset ausente detiene la carga y
    cada ronda llega un nivel más lejos; las familias que el motor sortea —los
    fondos del menú, los fotogramas del agua— sólo cierran por directorio. El
    grupo `scene-art` son 655 ficheros y 59,4 MiB. Reserva declarada: la
    pantalla de carga conserva 4 rutas de familias sorteadas, y cerrarlas
    costaría 713 peticiones que cruzarían el umbral.

### Infraestructura de soporte — CONSTRUIDA
- **Build system Premake con target Emscripten** (`--emscripten=headless|visual`),
  con dependencias reales calculadas (mató los aborts crípticos por símbolos
  ausentes del build manual). Coexiste con los scripts manuales.
- **Oráculo nativo reproducible:** `rebuild-native-env.sh` reconstruye desde cero el
  entorno de build nativo (sysroot persistente sin sudo) que produce los goldens.
  Taggeado `native-oracle-reproducible`.
- **libxml2** cross-compilado a wasm32 (`.a` estático). **ICU 68.2** enlazado con el
  port oficial de Emscripten y un paquete de datos reproducible/filtrado de 1,3 MiB.
- **Herramientas de diagnóstico permanentes:** `-norender`, `-camera-probe` y probes
  específicos de ICU/input; el "console-mirror" del arnés (espeja el log del motor a `console.log`
  → stderr del navegador, único canal que sobrevive a un cuelgue del renderer).
- **Rama `wasm-port`:** 99 parches, serie `format-patch` en `0ad-patches/`. Varios
  son fixes portables candidatos a upstream (no específicos de WASM).

---

## Notas de arquitectura vigentes (no re-litigar)
- **Single-threaded.** Sin pthreads, sin SharedArrayBuffer, sin COOP/COEP.
- **Guards:** `OS_EMSCRIPTEN` (en `lib/sysdep/os.h`) + `ARCH_WASM32`, al estilo de la
  casa. NO `#ifdef __EMSCRIPTEN__` disperso.
- **Fixes portables (bugs upstream reales) van SIN guard**, commit propio, anotados
  como candidatos a upstream.
- **Los assets sincronizados y goldens headless no se tocan.** El nuevo replay de
  control se empaqueta como archivo independiente. El visual genera un árbol HTTP por
  perfiles; Cache Storage + MEMFS/VFS lo consumen sin alterar los dos oráculos base.
- **Los dos goldens nunca se regeneran.** Son el test, no el output.
- **Build de Premake** para lo visual (deps reales); los scripts manuales coexisten.
