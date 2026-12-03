# Bitácora de problemas — Spike 25

Ocho problemas. Cinco eran de diseño del port (un guard que había dejado de
guardar, un bucle incompleto, un cierre de assets con un pie fuera), dos de
arnés propio y uno de arnés ajeno que resultó ser preexistente. La comprobación
posterior de construcción y bajas se recoge al final.

---

## P1 — El detector de assets ausentes no ve lo que nunca se sirvió

**Síntoma.** La fase A arrancó con `index-faltantes.html`, el detector del
spike 20 que envuelve `FS.stat/lstat/open/readdir` y anota todo ENOENT. Tras
navegar «Single-player» → «Matches», el contador de rutas ausentes seguía en
las mismas cuatro de la línea base del menú: **cero rutas nuevas**, pese a que
`page_gamesetup.xml` no existía en el árbol servido.

**Causa raíz.** El VFS de 0 A.D. construye su índice de directorios cuando
monta los mods. Una ruta que no está en ese índice se resuelve dentro del VFS,
que responde `ERR::VFS_FILE_NOT_FOUND` sin llegar nunca a `FS`: no hay ENOENT
que anotar. El manifiesto de la fase A del spike 20 medía *lecturas* de un
árbol que ya estaba servido; medir lo que falta de un árbol que no está es otro
problema.

**Resolución.** Dos herramientas en vez de una. El cierre se mide estáticamente
siguiendo las dependencias declaradas —`<include>` y `<script directory>`
recursivos, más los directorios que el JS lee por nombre— con
`mide_cierre_gamesetup.py`. El detector sigue valiendo para lo que sí sabe
hacer: confirmar que el gesto llega, cosa que hizo, dejando en el log el
`CCacheLoader failed to find archived or source file for: "gui/page_gamesetup.xml"`
que abrió el spike.

**Lección.** La señal de «este asset falta» en este motor es el log de
`CCacheLoader`, no el errno del sistema de ficheros. Un detector que envuelve
la capa equivocada devuelve un cero tranquilizador.

---

## P2 — El tipo de mapa por defecto es un catálogo de 66 MiB

**Síntoma.** Servido el cierre, `page_gamesetup.xml` abría, su `init()` corría
y moría en el acto:

```text
TypeError: values.Name is undefined
checkMapTypeChange@…/Dropdowns/MapFilter.js:38
…
init@gui/gamesetup/gamesetup.js:47
```

La pila de páginas caía a 0 y la pantalla quedaba en negro.

**Causa raíz.** `loadMapTypes()` (`gui/common/settings.js`) marca **skirmish**
como tipo por defecto, con `Path: "maps/skirmishes/"`. Ese catálogo son 77 XML
con el terreno y las entidades prehechas: 66 MiB que el cierre deja fuera a
propósito. Sin un solo mapa del tipo, `getAvailableMapFilters` devuelve un
array vacío, `prepareForDropdown([])` devuelve un objeto sin `Name`, y
`values.Name.length` lanza. Es un fallo de upstream ante un catálogo vacío, no
del port; upstream nunca tiene uno vacío.

**Resolución.** No pagar el catálogo ni tocar el mod: usar lo que el juego ya
hace. `persistmatchsettings = true` viene en `default.cfg`, así que gamesetup
restaura los ajustes de la última partida desde `config/matchsettings.json`.
Ese fichero se sirve en la capa de sólo lectura del VFS
(`paths.RData()/config/`, `GameSetup.cpp:224`), donde el juego nunca escribe: al
pulsar «Start Game!» guarda su copia en la capa de usuario, de mayor prioridad.
Con el tipo ya fijado a `random`, `MapType.onSettingsLoaded` no elige el suyo y
el filtro trabaja sobre los 85 metadatos del catálogo aleatorio.

Su contenido no se inventa: `gen_gamesetup_assets.sh` lo deriva de la cabecera
`start` del golden Mainland, de modo que la partida que arranca desde el menú
son exactamente los ajustes del oráculo —mismo mapa, misma semilla, mismas dos
civilizaciones— y por tanto el mismo cierre de simulación que el grupo `replay`
ya mide.

**Lección.** Cuando el mod exige un catálogo que no cabe, la salida no es
recortar el mod: es alimentar el mecanismo que el propio mod usa para llegar
configurado. Y atar esa configuración al golden convierte una decisión de
alcance en una propiedad verificable.

---

## P3 — Un guard de Emscripten que había dejado de guardar

**Síntoma.** Ninguno todavía: se detectó leyendo `ps/Game.cpp` antes de
escribir el arnés. Un `CGame` creado por `Engine.StartGame` —el camino del
mod— habría corrido sin `CGameView`, es decir, sin escena y sin cámara, con la
sesión dibujando su GUI sobre un fondo vacío.

**Causa raíz.** `GetDefaultGameViewDevice()` tenía

```cpp
#if OS_EMSCRIPTEN
    return nullptr;
#else
    return CRenderer::IsInitialised() ? g_VideoMode.GetBackendDevice() : nullptr;
#endif
```

El guard es correcto para el headless, que no enlaza ni `CRenderer` ni
`g_VideoMode`, y era suficiente mientras el único creador de partidas en el
visual era `ReplayStartGame`, que pasa el dispositivo explícitamente. En
cuanto el creador pasa a ser JS, el guard deja de proteger y empieza a mentir.

**Resolución.** Un puntero opt-in: `CGame::SetDefaultGameViewDevice`, que el
entry visual fija justo después de `InitGraphics`. El headless nunca lo llama y
su default sigue siendo `nullptr`, sin dependencias de enlace nuevas.

**Lección.** La misma del spike 17, otra vez: un guard `OS_EMSCRIPTEN` escrito
para un único llamante deja de guardar en silencio cuando aparece el segundo.
Merece una relectura cada vez que se abre un camino nuevo hacia el código que
protege.

---

## P4 — El bucle visual no cargaba ni actualizaba

**Síntoma.** Con el cierre servido y el dispositivo arreglado, la partida
seguía sin poder arrancar: `Engine.StartGame` encola el mapa en `PS::Loader` y
vuelve, y nadie drenaba la cola.

**Causa raíz.** `MainLoopIteration` había crecido alrededor de dos formas de
avanzar el mundo que no son la del juego: `StepReplay`, que consume un
`commands.txt`, y `AdvanceCommandProbe`, que avanza turnos a mano hasta una
barrera. El `Frame()` nativo tiene además `ProgressiveLoad()` y
`g_Game->Update(dt)`, y ninguno de los dos estaba.

**Resolución.** Los dos, guardados por el modo nuevo. `ProgressiveLoad()` sólo
corre con `-gamesetup` y mientras la partida no ha arrancado; su rama
`INFO::ALL_COMPLETE` llama a `ReallyStartGame()`, que es quien invoca el
`reallyStartGame` de `loading.js` y entrega la sesión. `g_Game->Update(dt)` se
guarda con `liveGameStarted`, porque dejarlo suelto haría que un replay
avanzara dos veces por turno y rompería los cuatro oráculos de golpe.

**Lección.** Un entry point que crece por spikes acaba teniendo un bucle
principal que es la unión de sus arneses y no el del juego. Al añadir un modo
nuevo conviene releer el `Frame()` nativo entero y decidir explícitamente qué
falta, en lugar de descubrirlo por síntomas.

---

## P5 — Una sonda que llenaba el log de errores

**Síntoma.** La sonda que localiza el botón «Start Game!» corre en cada frame
desde el menú. Con `Engine.GetGUIObjectByName` dentro de un `try`, el log traía
un `ERROR: Failed to get GUI object by name: object 'startGameButton' not
found` por frame, cientos antes de que la página existiera.

**Causa raíz.** El `try/catch` de JS atrapa la excepción, pero el error ya se
ha registrado en `CLogger` desde C++ antes de lanzarla. El propio mensaje dice
cuál es la variante correcta.

**Resolución.** `Engine.TryGetGUIObjectByName`, que devuelve `undefined` sin
registrar nada.

**Lección.** En este motor, atrapar una excepción de JS no deshace el efecto
secundario que la produjo. Con `CLogger` dibujando en pantalla, además, el
ruido es visible.

---

## P6 — Un píxel medido una sola vez caduca

**Síntoma.** El motor reportaba `live match unit 151 … projects to 303 424` y
el clic del arnés no seleccionaba nada, sin error ninguno.

**Causa raíz.** El spike 23 y el 24B miden un píxel una vez porque su sesión
está congelada en una barrera de turno. Ésta no: corre en tiempo real desde
`ReallyStartGame`, y la IA manda a la ciudadana a recolectar en los primeros
segundos. Entre el reporte y el clic —ocho segundos de espera y una captura de
pantalla— la unidad ya no estaba donde se la había medido.

**Resolución.** El motor republica la proyección cada 30 frames mientras nadie
haya seleccionado nada, y el arnés pulsa siempre el último reporte, con hasta
ocho reintentos. La primera vez ya acierta, pero el margen es el que hace la
puerta reproducible.

**Lección.** La lección del 24B —medir en vez de congelar— tiene una segunda
mitad cuando el mundo avanza solo: **medir tarde**. Una medida correcta puede
caducar entre que se toma y que se usa.

---

## P7 — El servidor de pruebas se queda corto

**Síntoma.**

```text
Aborted(WASM asset startup failed: startup: 1 asset(s) failed:
 /data/mods/public/simulation/templates/units/mace/infantry_archer_a.xml: Failed to fetch)
```

**Causa raíz.** El perfil `gamesetup` arrastra 3.416 ficheros y
`python3 -m http.server` no aguanta la ráfaga. Es el mismo síntoma que ya
documentó el spike 24B con 3.000.

**Resolución.** Reintentar sin borrar el perfil de Chrome: la Cache Storage
conserva lo ya bajado y la segunda corrida pide muchos menos. A la segunda
arrancó.

**Lección.** Ninguna nueva, pero el umbral ha subido con el perfil: conviene
contar con un reintento como parte del procedimiento, no como incidencia.

---

## P8 — La puerta visual del spike 24B ya no pasa, y no es por este spike

**Síntoma.** Al correr las regresiones visuales:

```text
FAIL: the order click landed on SDL pixel 710,445 instead of the frozen 717,445
```

La calibración converge —los clics izquierdos entregan exactamente el píxel
pedido y la unidad 151 queda seleccionada— y el clic derecho siguiente cae 7
píxeles a la izquierda de la constante congelada. `24A`, `22` y la puerta nueva
del 25 pasan; las cuatro puertas headless, incluida la del oráculo
`spike24b_commands.txt`, pasan 200/501/60/60.

**Descarte de regresión.** Se guardaron los cuatro ficheros del spike con
`git stash`, se recompiló el visual desde `HEAD` de `wasm-port` y se corrió la
misma puerta con el binario **anterior** al spike 25: falla igual, `710,445`.
El fallo es preexistente y ambiental, no de este trabajo.

**Causa raíz probable.** La documentada en el propio spike 24B (su P6): el
desfase página→SDL es el `rect.left` del canvas centrado, que se mueve media
barra de desplazamiento cuando la maquetación cambia, y el port SDL2 usa una
posición cacheada. El driver mide y compensa ese desfase **contra el píxel de
la unidad**, y luego aplica el offset resultante al píxel de la orden; si la
maquetación se mueve entre ambos —hay una `Page.captureScreenshot` con
`captureBeyondViewport` justo antes—, el segundo clic hereda un offset
caducado. El propio troubleshooting del 24B nombra este síntoma y esta causa.

**Resolución.** Ninguna en este spike: el arnés del 24B no es su alcance y
arreglarlo bien exige decidir entre dos caminos que no son equivalentes
—calibrar también el píxel de la orden sin disparar un comando irreversible, o
dejar de congelar `ORDER_PIXEL`, lo que cambiaría el replay grabado y con él el
cuarto oráculo—. Queda anotado como deuda con su diagnóstico hecho y la prueba
de que es anterior a este spike.

Lo que sí sale de aquí es `serve_assets.py`: el mismo
`SimpleHTTPRequestHandler` con `request_queue_size = 256`, que elimina los
«Failed to fetch» del P7 y permite correr las puertas con el perfil de Chrome
limpio que sus guías exigen.

**Lección.** Una puerta que congela una constante medida en un entorno concreto
caduca con el entorno, no con el código. Antes de tratar su fallo como
regresión hay que reproducirlo con el binario anterior; y antes de arreglarlo,
comprobar si el arreglo mueve el oráculo que esa puerta protege.
## Seguimiento del 27 de noviembre de 2026

### P9 — La Etxe no genera cimientos

**Síntoma.** Con el índice anterior, seleccionar una trabajadora, elegir
**Etxe** y pulsar el terreno produce `cmpOwnership is null`. La simulación
sigue y la casa queda sin colocar.

**Causa.** `GuiInterface.SetBuildingPlacementPreview` solicita
`preview|structures/iber/house`. El cargador compone el filtro desde
`simulation/templates/special/filter/preview.xml`, que el perfil de replay
medido dejó fuera. El `preview.xml` en la raíz que muestra el error es la
última ruta del cargador tras buscar también en `mixins/`. Los filtros de
cimientos y obra, `foundation.xml` y `construction.xml`, ya llegaban por el
grupo `replay`.

**Resolución.** El generador declara los tres filtros de construcción en el
grupo `gamesetup`, a partir del mismo árbol de datos que el resto de la
simulación. El cargador HTTP los precarga antes de montar el VFS.

### P10 — El espadachín con 0 HP sigue atacando

**Síntoma.** Con el índice anterior, enviar el espadachín inicial hacia la
base gala provoca una excepción `cmpPositionCorpse is null` al recibir daño
letal. La entidad 155 permanece seleccionable y en
`INDIVIDUAL.COMBAT.ATTACKING` con 0 HP en dos muestras separadas por 6,8 s
de simulación.

**Causa.** `Health.CreateCorpse` solicita
`corpse|units/iber/infantry_swordsman_b` y el filtro `corpse.xml` falta del
perfil. La excepción interrumpe `HandleDeath` antes de destruir la unidad
y evita que `TakeDamage` llegue al registro estadístico.

**Resolución.** `corpse.xml` se precarga con los filtros de construcción en
`gamesetup`. La comparación del índice confirmó dos archivos únicos
adicionales, con `foundation.xml` y `construction.xml` deduplicados por el
cargador HTTP.

**Lección.** El conjunto observado en un replay cubre las acciones que
ejecutó ese replay. Las plantillas compuestas por acciones del jugador
necesitan una declaración explícita en el perfil de partida.

### Resultado de la repetición

Chrome 153.0.8010.36 headless con WebGL2 y SwiftShader. Mainland Tiny,
semilla 42, iberos contra galos con Petra. Se repitió la línea base con el
índice anterior porque la carpeta temporal del diagnóstico ya no estaba
disponible. En el menú, `WasmVfsFileExists` pasó de devolver 0 para
`preview.xml` y `corpse.xml` a devolver 1 para ambos.

- La orden de interfaz creó el cimiento 961, que progresó de 1 a 561 HP y
  se convirtió en la Etxe 977 con 800/800 HP. El límite de población pasó de
  20 a 25, y el contador de edificios construidos llegó a 1.
- Tras el combate, `GetEntityState(155)` devolvió `null` en consultas
  sucesivas y el grupo 1 quedó sin selección. El contador `unitsLost.Unit`
  de los iberos y `enemyUnitsKilled.Unit` de Petra registraron 1. El log
  de la corrida corregida no contiene ninguna de las dos excepciones.
- El actor `art/actors/structures/iberians/house.xml` falta y deja
  invisible la casa, por lo que el modelo terminado quedó sin verificar.
  El actor del espadachín falla al cargar
  `art/variants/biped/carry_meat.xml`, lo que impide identificarlo por su
  modelo. Se seleccionó mediante `/` y se envió desde el minimapa. La
  animación `art/animation/biped/citizen/build.dae` tampoco se cargó.

Las cuatro regresiones headless pasaron con 200, 501, 60 y 60 hashes. La
[evidencia antes y después](spike25-construccion-bajas.json) incluye los
estados consultados, la configuración registrada y los extractos de consola.
