# Bitácora de problemas — Spike 26

## P1 — El desfase de 7 px no era el que decía el diagnóstico heredado

**Síntoma.** La puerta visual del spike 24B fallaba desde antes del spike 25:

```text
FAIL: the order click landed on SDL pixel 710,445 instead of the frozen 717,445
```

La calibración convergía —los clics izquierdos entregaban exactamente el píxel
pedido— y el clic derecho siguiente caía 7 píxeles a la izquierda.

**Diagnóstico heredado.** El traspaso al spike 26 llegaba con una hipótesis ya
escrita: el canvas se movía *entre la calibración y el clic de la orden*, y el
port SDL2 usaba una posición cacheada. El propio documento marcaba ese último
paso como inferencia, no medición, y ordenaba medir antes de escribir nada.

**Medición.** Se instrumentó `aim()` en `cdp-spike24b.mjs` para registrar, en
cada clic, el rectángulo del canvas antes y después del gesto, junto con el
tamaño de la caja, el del backing store y el del viewport. Una sola corrida:

| clic | `rect.x` antes → después | pedido | offset | punto CDP | entregado |
|---|---|---|---|---|---|
| selección | **128 → 120,5** | 466 | +8 | 602 | 482 |
| calibración | **128 → 120,5** | 482 | −8 | 602 | 482 |
| orden | 120,5 → 120,5 | 717 | −8 | 830 | **710** |

**Causa raíz.** Tres hechos, los tres medidos:

1. **No hay caché ni escala.** En los tres clics se cumple exactamente
   `entregado = punto_CDP − ⌊rect.x_después⌋` (602−120=482; 830−120=710). El
   port relee `getBoundingClientRect()` en cada evento
   (`libhtml5.js:468`, `targetX = e.clientX - (rect.left | 0)`) y no escala,
   porque `SDL_emscriptenevents.c:625` calcula `window->w / client_w` = 1024/1024.
   La «posición cacheada» de la hipótesis heredada no existe.
2. **El canvas se movía 7,5 px, y eran media barra de desplazamiento:**
   1280 − (1024 + 2·120,5) = 15 px de barra.
3. **Se movía en el clic contrario al que decía la hipótesis.** No entre la
   calibración y la orden, sino *durante* la selección y la calibración, y ya
   no durante la orden. La correlación con las capturas es exacta: los dos
   clics precedidos de un `Page.captureScreenshot` con `captureBeyondViewport`
   ven moverse el rect; el que no lo está, no. Chrome suprime la barra de
   desplazamiento mientras captura y la restaura de forma asíncrona, así que el
   driver leía el rect sin barra y el evento se entregaba con ella.

Es decir: la calibración no medía el desfase página→SDL, medía **el movimiento
del canvas**, y luego aplicaba ese sesgo a un clic donde el movimiento ya no
ocurría. De ahí 717 − 7 = 710.

Esto explica además por qué no bastaba el `document.documentElement.style
.overflowY = "scroll"` que el driver ya hacía desde el spike 24B: la captura lo
neutraliza igual.

**Resolución.** Romper el otro eslabón, el que sí es determinista: que el origen
del canvas deje de depender del ancho del viewport. En `wasm-libs/visual/index
.html`, `#canvas { margin: 8px auto }` pasa a `margin: 8px`, más `html {
overflow-y: scroll }` para que la barra esté reservada desde el primer frame.
Un canvas anclado tiene `rect.x = 8` pase lo que pase con la barra.

Con eso, la misma corrida da `rect.x 8->8` en los tres clics, el offset medido
se queda en 0 y la orden entrega exactamente el píxel congelado 717,445. El
replay resultante es idéntico al oráculo `spike24b-commands.txt` salvo el
`timestamp` de la cabecera `start`: los 60 hashes, los 60 turnos y el único
comando coinciden byte a byte.

Como efecto secundario quedó al descubierto que `CDP_TO_SDL_X = 8` era un
residuo: con el canvas anclado la conversión es la identidad. Se puso a 0, y así
el primer clic pide 466 y entrega 466 en vez de depender del vecindario de
`tryPixel` para acertar.

**Lección.** Un arnés que *mide* su propia corrección puede tapar la causa raíz
en vez de compensarla: aquí la medida absorbía un movimiento de maquetación y lo
reexportaba como desfase constante, que es justo lo que no era. Cuando una
corrección medida funciona para un punto y falla para otro, el sospechoso no es
el valor de la corrección sino que la magnitud medida no sea la que se cree. Y
la mejor manera de saberlo es registrar la geometría cruda de cada gesto —diez
minutos de instrumentación— antes de escribir el arreglo.

## P2 — La sonda publicaba demasiado despacio para la maquetación que describía

**Síntoma.** La puerta pulsaba la entrada «Exit» del menú de sesión en el píxel
SDL `942,-18`: fuera del lienzo, por encima del borde superior. El clic no hacía
nada y el diálogo de confirmación nunca abría.

**Causa raíz.** El panel de entradas nace plegado por encima del canvas y baja
con una animación. `PollExitPath` publicaba cada 15 frames, y bajo SwiftShader
con una partida corriendo eso son varios segundos. El arnés esperaba dos
segundos, leía el último reporte —todavía el del panel plegado— y, como no había
llegado ninguno nuevo, lo daba por «quieto». Estaba midiendo la latencia de la
sonda, no la posición del botón.

**Resolución.** La sonda publica cada 5 frames, y el arnés exige que el botón
esté **dentro del lienzo** antes de pulsarlo.

**Lo que no funcionó, y por qué.** El primer intento fue más estricto: exigir
que el reporte se hubiese publicado *después* del gesto. Falló, y la lista de
botones del mensaje de error mostraba el menú perfectamente desplegado,
`Exit@942,338`. El reporte del despliegue llega mientras el propio `click`
todavía duerme entre `mousePressed` y `mouseReleased`, así que el corte por
índice descartaba la única lectura buena y esperaba en vano hasta el timeout.
El criterio útil ya estaba puesto: un botón plegado tiene `y` negativa, y con
eso basta.

**Lección.** Una sonda periódica tiene dos tiempos —cada cuánto mira y cada
cuánto publica— y un arnés que confunda «el log no se mueve» con «la maquetación
no se mueve» está midiendo el primero. El criterio robusto no es temporal sino
semántico: preguntarle al dato si puede ser verdad. Un botón fuera de la
pantalla no es pulsable, y eso no depende de ninguna latencia.

## P3 — El cierre declarado no ve `Engine.OpenChildPage`

**Síntoma.** Con la maquetación ya correcta, la puerta pulsaba «Exit» en su
píxel bueno y el diálogo de confirmación seguía sin aparecer: `mbButton1..3`
nunca se publicaban. Ni excepción de JS, ni error en pantalla. La única traza
estaba en el log del motor, entre cientos de líneas de texturas de agua
ausentes:

```text
ERROR: CCacheLoader failed to find archived or source file for: "gui/page_msgbox.xml"
```

**Causa raíz.** `SessionMessageBox.display()` abre el diálogo con
`Engine.OpenChildPage("page_msgbox.xml", …)`, en tiempo de ejecución. El medidor
de cierres sigue `<include>` y `<script directory>`, que es lo que se puede
recorrer estáticamente; una página que se nombra en una cadena de JS no aparece
en ningún cierre declarado, por bien que se mida. El grupo `summary` se había
construido con las seis rutas que el medidor sí veía.

**Resolución.** `page_msgbox.xml` y `gui/msgbox/` del mod **base** entran en el
grupo `summary`. No hubo que copiar nada al overlay: los ficheros ya estaban en
el bundle base del spike 03, y lo que faltaba era seleccionarlos. El grupo pasa
de 5 a 8 ficheros, sin cambio apreciable de tamaño.

**Lección.** El punto ciego que el spike 25 documentó para los directorios de
datos tiene un hermano peor: las páginas hijas. Un cierre declarado mide lo
declarado, y `Engine.OpenChildPage` no declara nada. Cuando un gesto por el
camino del mod no produce nada visible, el primer sitio donde mirar es el log
del motor filtrado por `CCacheLoader`, no el JS.

## P4 — La segunda partida corría sin observadores, y parecía que no respondía

**Síntoma.** La partida se cerraba bien, el menú principal volvía, la segunda
partida arrancaba y se dibujaba —terreno, unidades, minimapa, panel superior—,
pero ningún clic sobre la ciudadana la seleccionaba. Ocho intentos sobre la
proyección que el propio motor publicaba, y ninguna selección.

**Causa raíz.** El motor lo dijo contando:

```text
live match started: 2
match closed: 1
session gesture observers installed: 1   ← una, para dos partidas
session selection is now: 2              ← [151] y [], ambas de la primera
```

`InstallSessionProbes` envuelve `g_UnitActions[*].execute` y deja un
`globalThis.spike24b` en el ámbito de la página de sesión; `sessionProbesInstalled`
evita reinstalarlos en cada frame. Ese flag se ponía a `true` una vez y no
volvía atrás nunca. La segunda partida abre un `page_session.xml` **nuevo**, con
su propio ámbito global, donde ese objeto no existe: la consulta que lee la
selección fallaba en silencio.

Lo importante es qué **no** estaba roto: el gesto. Seleccionar es cosa del mod
—`handleInputBeforeGui` → `Engine.PickEntityAtPoint` → `g_Selection`— y
funcionaba perfectamente. Lo que faltaba era quien lo mirase. Un observador
caducado se parece mucho a un producto roto.

**Resolución.** `ObserveMatchLifetime` limpia también `sessionProbesInstalled`
y `sessionPostedCommand` al destruirse `CGame`, de modo que la sesión siguiente
recibe sus observadores sobre su propia página.

**Lección.** El estado que hay que reiniciar al cerrar una partida no es sólo el
del juego: es también el del andamiaje que lo observa, y ese es más fácil de
olvidar porque no aparece en ningún destructor. La regla práctica: todo flag de
«ya lo hice una vez» cuyo efecto viva en un objeto que la partida destruye tiene
que morir con él. Y el modo de encontrarlos es contar eventos del log, no leer
código: dos partidas y una sola instalación de observadores es una asimetría que
salta a la vista y no admite interpretación.

## P5 — «Failed to fetch» al encadenar puertas, y no era el servidor

**Síntoma.** Corriendo las cuatro puertas visuales seguidas, la 24B y la 22
murieron antes de empezar, con el arranque de assets abortado:

```text
Aborted(WASM asset startup failed: startup: 6 asset(s) failed:
  .../gui/session/PauseControl.js: Failed to fetch; …)
Aborted(WASM asset startup failed: startup: 3 asset(s) failed:
  .../templates/units/kush/support_healer_a.xml: Failed to fetch; …)
```

Unos pocos ficheros de miles, distintos cada vez, y en puertas alternas: 26 OK,
24B falla, 24A OK, 22 falla.

**Lo que no era.** La sospecha inmediata —el servidor de pruebas se queda
corto, que es el P7 del spike 25— no se sostiene: `serve_assets.py` ya usa
`ThreadingHTTPServer` con la cola en 256, su log no registró un solo error, y
al inspeccionarlo tenía cuatro descriptores abiertos y un límite de un millón.
Tampoco es volumen: la puerta 26 descarga **más** ficheros que las otras dos y
pasó dos veces seguidas con perfil limpio.

**Causa raíz probable.** El lado del navegador, no el del servidor: cada puerta
mata el Chrome anterior con un `kill` al proceso padre y arranca el siguiente
dos segundos después, mientras los procesos hijos —renderer, GPU— todavía están
cerrando sus sockets. Corriendo cada puerta sola, esperando a que no quede
ningún proceso `chrome` y con tres segundos de margen, las dos pasan.

**Resolución.** El lanzador espera a que no quede ningún proceso de Chrome antes
de arrancar el suyo, en vez de esperar sólo a que el puerto 9333 quede libre.

**Lección.** «Falla al descargar» apunta al servidor y esta vez no era el
servidor. Antes de arreglar el componente que el mensaje señala conviene
comprobar que ese componente está estresado: cuatro descriptores abiertos y un
log vacío descartaron la hipótesis en dos comandos, y la asimetría —la puerta
que más descarga es la que nunca falla— señalaba a otra parte.

## P6 — Dos Chrome sobre el mismo puerto, y el driver hablando con el viejo

**Síntoma.** Al encadenar las tres puertas visuales en un script, la primera
corría contra el perfil de la corrida anterior en vez del recién creado.

**Causa raíz.** El Chrome anterior seguía vivo y con el socket IPv4 del puerto
9333 tomado. El nuevo arrancaba igualmente —`bind() failed: address already in
use`, y a continuación `DevTools listening on ws://[::1]:9333`, es decir IPv6—,
de modo que `curl http://127.0.0.1:9333/json/list` devolvía el target del
**viejo**. Ninguno de los dos procesos fallaba: la puerta corría, sólo que sobre
un perfil sucio, que es exactamente lo que la fase 0 prohíbe.

**Resolución.** El lanzador mata cualquier Chrome previo y espera a que
`/json/version` deje de responder antes de arrancar el suyo.

**Lección.** «Perfil de Chrome limpio» no se garantiza con `--user-data-dir`
nuevo: hay que garantizar además que el DevTools con el que se habla es el del
proceso que se acaba de lanzar. Un `bind()` fallido en Chrome no es fatal, y el
fallback a IPv6 convierte el error en un falso verde silencioso.
