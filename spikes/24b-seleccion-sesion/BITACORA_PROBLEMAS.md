# Bitácora de problemas — Spike 24B

Ocho problemas con síntoma, causa raíz, resolución y lección. Los tres
primeros son los que realmente definieron el alcance del spike.

---

## P1 · `Engine.PostNetworkCommand` no se puede envolver

**Síntoma.** El primer observador instalado sobre la página de sesión moría en
el acto:

```text
ERROR: JavaScript error: (eval) line 1
"PostNetworkCommand" is read-only
```

**Causa raíz.** `FunctionWrapper.h` registra *todas* las funciones `Engine.*`
con `JSPROP_ENUMERATE | JSPROP_READONLY | JSPROP_PERMANENT`. No solo no son
asignables: tampoco son reconfigurables, así que `Object.defineProperty`
tampoco sirve. La técnica del Spike 13 (envolver `onPress` del botón del
msgbox) funcionaba porque aquello era una propiedad JS corriente.

**Resolución.** Subir un nivel: envolver `g_UnitActions[name].execute`, que es
la tabla de despacho del propio mod —un objeto JS normal— y es quien llama a la
binding. El envoltorio registra `{action, position, selection, queued,
pushFront}` y delega en la función original con `apply`, de modo que la orden
sigue viajando por el camino real.

**Lección.** La superficie `Engine` es inmutable por diseño; cualquier
observación desde C++ de una decisión tomada en el realm de la página tiene que
engancharse en código del mod, no en el motor.

---

## P2 · El `init()` de la página de sesión moría por una textura ausente

**Síntoma.**

```text
WARNING: Mouse event mask texture not found ('texture:session/minimap-diplomacy-on.png')
ERROR: Could not create shape for: texture:session/minimap-diplomacy-on.png
ERROR: An unhandled promise got rejected: Error: JS_ReportError was called
MiniMapDiplomacyColorsButton@gui/session/minimap/MiniMapDiplomacyColorsButton.js:11:3
MiniMapPanel@gui/session/minimap/MiniMapPanel.js:8:32
init@gui/session/session.js:299:19
```

y a continuación `SPIKE: GUI page closed`: la página se cerraba sola.

**Causa raíz.** `MouseEventMask.cpp` no usa esas texturas para dibujar: las
carga por `CCacheLoader`, las descomprime en CPU y convierte su canal alfa en
la forma clicable. Cuando el fichero falta, `DoFromString` devuelve `false`. Y
ahí aparece una asimetría de upstream: por XML eso solo registra un ERROR, pero
el *setter* de JS lo convierte en excepción. Como `session.js` construye
`MiniMapPanel` sin protección, la promesa de `init` se rechaza y `CGUIManager`
descarta la página entera.

**Resolución.** Traer por pull selectivo de Git LFS las tres máscaras que la
página declara (una desde JS, dos desde `MiniMap.xml`) y generar su
`.cached.dds` DXT5 sin mipmaps con ImageMagick, igual que el spike 12 hizo con
el tema moderno: `wasm-libs/gen_session_cache.sh`. Son 77 KB de PNG.

**Lección.** «Sin exigir todos los paneles» no significa «sin ninguna textura»:
hay arte que no es decoración sino dato de entrada del motor. La frontera útil
no es dibujar/no dibujar, sino *qué lee el motor por CPU*.

---

## P3 · El minimapa asertaba dentro de `ShaderTechnique`

**Síntoma.** Tras superar P2, el motor dejaba de responder con el prompt de
aserción del arnés:

```text
ERROR: CCacheLoader failed to find archived or source file for: "shaders/effects/minimap_los.xml"
ERROR: Failed to load effect 'minimap_los'
Assertion failed: "0 <= pass && pass < static_cast<int>(m_Passes.size())"
Location: ShaderTechnique.cpp:81 (GetGraphicsPipelineState)
```

**Causa raíz.** El objeto `<object type="minimap">` de `MiniMap.xml` crea un
`CMiniMapTexture`, que pide los efectos `minimap` y `minimap_los`. Viven en el
mod base `mod`, no en `public`, y el índice HTTP solo sirve lo medido: ninguno
de los perfiles anteriores había abierto un minimapa, así que no estaban.

**Resolución.** Añadir al grupo `session-gui` los seis ficheros de shader del
mod base (`effects/minimap{,_los}.xml`, `glsl/minimap.{xml,vs,fs,h}`). Son
texto, sin LFS.

**Lección.** Repetición del patrón del spike 12: en el navegador una aserción
del motor se manifiesta como un cuelgue, porque el prompt bloquea el hilo. Ante
un «cuelgue», leer siempre el espejo de consola antes de sospechar de WebGL.

---

## P4 · Inundación de `vswprintf failed (errno 28)`

**Síntoma.** Con la página de sesión arriba, decenas de líneas por frame:

```text
CTextRenderer::Printf vswprintf failed (buffer size exceeded?) - return value -1, errno 28
```

**Causa raíz.** El mismo `%hs` que ya se corrigió en `lib/debug.cpp` el
2026-07-11, ahora en `CLogger.cpp:216` (`PrintfAdvance(L"[%8.3f] %hs: ", ...)`)
y `ProfileViewer.cpp:204`. `%hs` es extensión de glibc/MSVC; la `vswprintf` de
musl la rechaza. Antes no se veía porque nada dibujaba el log en pantalla: la
sesión sí lo hace, y cada textura ausente de los paneles genera una línea.

**Resolución.** Sustituir por `%s`, que C99 define como cadena estrecha en las
funciones wide. Fix portable, sin guard, en su propio commit; candidato a
upstream junto con los anteriores.

**Lección.** Los `%hs` restantes del árbol no son deuda teórica: reaparecen en
cuanto un subsistema nuevo entra en escena. Quedan los de
`ps/Pyrogenesis.cpp`.

---

## P5 · El clic no seleccionaba nada

**Síntoma.** Cuarenta píxeles probados alrededor del centro del canvas y
siempre `g_Selection` vacío.

**Causa raíz.** La suposición de que el pivote de la cámara cae en el centro de
la pantalla. El observador pasivo que se añadió para diagnosticarlo lo
desmintió en una línea: la entidad 151 proyecta en el píxel SDL (473, 362), no
en (512, 384). El arnés enmarca con `focus.Y += 2` y `CGameView::Update` corre
después con sus propias restricciones.

**Resolución.** Que el motor informe —no que decida—: `CommandProbeGestureObserver`
registra, en cada mouse-up, el píxel entregado, el resultado de
`PickEntityAtPoint` y la proyección de la entidad enmarcada, y siempre devuelve
`IN_PASS`. El driver congela el píxel medido y conserva la proyección como
respaldo si la cámara cambia.

**Lección.** Cuando un gesto no produce nada hay tres candidatos —el píxel, la
cadena de input y el picker— y adivinar cuesta más que un diagnóstico pasivo
que los separe.

---

## P6 · El desplazamiento CDP→SDL no es constante (regresión del Spike 24A)

**Síntoma.** Con el arnés nuevo funcionando, la puerta congelada del Spike 24A
empezó a fallar:

```text
FAIL: the recorded command differs from the Spike 23 oracle
EXPECTED: ..."x":54.6875,"z":234.5...
ACTUAL:   ..."x":55,"z":234.125...
POSTED: ... click 725 445 ...
```

**Causa raíz.** Dos, y hubo que medirlas con un script de calibración
dedicado porque la extrapolación no convergía.

1. **El port SDL2 no usa las coordenadas del evento de botón, sino la última
   posición conocida del ratón.** El driver del 24A enviaba `mousePressed` y
   `mouseReleased` sin ningún `mouseMoved`, así que el clic aterrizaba donde
   estuviera el cursor, no donde decía el evento. El experimento es
   inequívoco: sin `mouseMoved`, cinco clics en páginas 836…840 entregaron
   todos el mismo píxel SDL 716; con `mouseMoved` delante, entregaron
   716, 717, 718, 719 y 720.
2. **El desplazamiento página→SDL se mueve con la maquetación.** Es
   `rect.left` del canvas, y el canvas está centrado: que aparezca la barra de
   desplazamiento vertical lo corre media barra. Cuando se grabó la puerta del
   24A valía 128,5 y hoy vale 120,5, ocho píxeles de diferencia — exactamente
   la corrección `+8` que el driver llevaba congelada y que hoy sobra.
3. **`Page.captureScreenshot` con `captureBeyondViewport` redimensiona el
   viewport**, así que la captura que el 24A hacía *entre* la calibración y el
   clic decisivo invalidaba la medida: el clic calibrado a 717 aterrizó en 709.
   La captura pasa a hacerse antes de calibrar.

**Resolución.** Enviar siempre un `mouseMoved` antes de cada clic, y dejar de
congelar la constante: **medirla**. Ambos drivers disparan clics izquierdos
inofensivos (sobre terreno vacío en el 24A, sobre la propia unidad ya
seleccionada en el 24B) y comparan el píxel pedido con el que el observador del
motor reporta, hasta que coinciden. Solo entonces se lanza el clic derecho, que
es irreversible porque publica el comando. Los píxeles congelados pasan a
expresarse en el espacio SDL, que es el que el oráculo describe.

**Lección.** Un arnés de navegador no debe congelar coordenadas del transporte
(CDP), sino las del sistema que el oráculo describe (SDL), y debe verificar la
conversión antes de cualquier acción no reversible. Y todo clic sintético
necesita su movimiento previo: sin él se está haciendo clic a ciegas.

---

## P7 · Fallos transitorios de descarga con ~3.000 peticiones

**Síntoma.** `Aborted(WASM asset startup failed: startup: 4 asset(s) failed:
... Failed to fetch)`.

**Causa raíz.** El grupo de sesión sube el arranque a casi 3.000 ficheros
servidos por `python3 -m http.server`, que es un servidor de pruebas.

**Resolución.** Reintentar: la Cache Storage conserva lo ya descargado y el
segundo intento arranca. No se interpretó como medida de rendimiento, igual que
en el Spike 20.

**Lección.** Con miles de ficheros sueltos, el servidor de pruebas es parte del
entorno, no del sistema bajo prueba.

---

## P8 · `pkill -f` matando la propia shell

**Síntoma.** Cerrar Chrome entre corridas devolvía código 144 y abortaba el
resto del comando.

**Causa raíz.** El patrón (`spike24b-profile`) aparecía también en la línea de
comandos del propio shell que ejecutaba `pkill`, que se mataba a sí mismo.

**Resolución.** Cerrar por nombre de proceso:
`ps -eo pid,comm | awk '$2=="chrome"{print $1}' | xargs -r kill`.

**Lección.** Anecdótico, pero costó dos ciclos: en scripts de arnés, matar por
`comm` y no por línea de comandos.

---

## Reservas declaradas al cierre

- Los paneles de sesión se dibujan con la textura de reemplazo de
  `CTextureManager`: solo entran en el cierre las tres máscaras del minimapa.
  Es deliberado y coherente con «sin exigir todavía todos los paneles ni el
  minimapa completo».
- Siguen las ausencias conocidas de actores del replay y la deuda de las
  texturas animadas de agua y del cielo, heredadas del Spike 24A.
- La cámara la sigue enmarcando C++ (decisión de presentación, como en todos
  los spikes visuales). Lo que el spike retira es la preselección de la
  *entidad ordenada*, que ahora nace del gesto.
- El replay nuevo es un cuarto oráculo aditivo. Los dos goldens congelados y el
  replay del Spike 23 no se tocan.
