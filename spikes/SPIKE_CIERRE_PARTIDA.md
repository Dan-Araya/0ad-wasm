# Spike 26 — Puertas fiables y cierre de partida

**Fecha:** 2026-09-05
**Veredicto: GO.** Una partida se inicia desde el menú, se juega, se cierra por
el menú del mod, muestra su resumen, vuelve al menú principal y otra partida
arranca detrás y es jugable. Punto 4 del «mínimo jugable» cerrado salvo
guardar/cargar, fuera del alcance a propósito.

Dos tramos independientes. El primero devuelve la confianza a las tres puertas
visuales, que se usan para validar todo lo demás. El segundo cierra el punto 4
del «mínimo jugable»: una partida que se puede terminar.

---

## Fase 0 — Las puertas visuales, verdes por construcción

### Lo que había

La puerta del spike 24B fallaba desde antes del spike 25 —su clic derecho caía
en el píxel SDL 710 en vez del congelado 717— y las otras dos pasaban, según el
traspaso, «por suerte». El diagnóstico heredado decía que el canvas se movía
*entre la calibración y el clic de la orden* y que el port SDL2 usaba una
posición cacheada. El propio traspaso marcaba ese último paso como inferencia y
ordenaba medirlo antes de escribir nada.

### Lo que se midió

Se instrumentó `aim()` en `cdp-spike24b.mjs` para registrar la geometría del
canvas antes y después de cada gesto. Una corrida bastó:

| clic | `rect.x` antes → después | pedido | offset | punto CDP | entregado |
|---|---|---|---|---|---|
| selección | **128 → 120,5** | 466 | +8 | 602 | 482 |
| calibración | **128 → 120,5** | 482 | −8 | 602 | 482 |
| orden | 120,5 → 120,5 | 717 | −8 | 830 | **710** |

Tres conclusiones, las tres medidas y ninguna inferida:

1. **No hay caché ni escala.** En los tres clics se cumple exactamente
   `entregado = punto_CDP − ⌊rect.x_después⌋`. El port relee
   `getBoundingClientRect()` en cada evento (`libhtml5.js:468`) y no escala
   (`SDL_emscriptenevents.c:625` calcula `window->w / client_w` = 1024/1024).
2. **El canvas se movía 7,5 px**, que son media barra de desplazamiento:
   1280 − (1024 + 2·120,5) = 15.
3. **Se movía en el clic contrario al que decía la hipótesis**: durante la
   selección y la calibración, y ya no durante la orden. La correlación con las
   capturas es exacta —los clics precedidos de `Page.captureScreenshot` con
   `captureBeyondViewport` ven moverse el rect; el que no lo está, no—, porque
   Chrome suprime la barra mientras captura y la restaura de forma asíncrona.

Es decir: la calibración no medía el desfase página→SDL, medía el movimiento del
canvas, y aplicaba ese sesgo a un clic donde ya no ocurría. 717 − 7 = 710.

### El arreglo

Una regla de CSS en `wasm-libs/visual/index.html`: el canvas deja de estar
centrado (`margin: 8px auto` → `margin: 8px`) y la barra de desplazamiento
queda reservada (`html { overflow-y: scroll }`). Un canvas anclado tiene
`rect.x = 8` pase lo que pase con la maquetación.

No toca el motor, no toca ningún oráculo y no mueve `ORDER_PIXEL`, que era la
línea roja: ese píxel define el destino del `walk` grabado y con él los 60
hashes que cruzaron al binario nativo x86_64.

La misma corrida instrumentada, después: `rect.x 8 → 8` en los tres clics, el
offset medido se queda en 0 y la orden entrega **exactamente 717,445**. El
replay resultante es idéntico al oráculo `spike24b-commands.txt` salvo el
`timestamp` de la cabecera `start` —los 60 hashes, los 60 turnos y el único
comando coinciden byte a byte—.

Como efecto secundario quedó al descubierto que `CDP_TO_SDL_X = 8` era un
residuo histórico: con el canvas anclado la conversión es la identidad. Se puso
a 0, y el primer clic pide ahora el píxel congelado en vez de acertarlo por el
vecindario de `tryPixel`.

### Resultado de la fase

Las tres puertas visuales, cada una con perfil de Chrome limpio, en serie y sin
reintentos, contra `serve_assets.py`:

```text
PUERTA 24b: exit 0    SPIKE 24B BROWSER GATE OK
PUERTA 24a: exit 0    SPIKE 24A BROWSER GATE OK
PUERTA 22:  exit 0    SPIKE 22  BROWSER GATE OK
```

Y las cuatro headless antes de tocar nada: 200/200, 501/501, 60/60, 60/60.

**GO de la fase 0.**

---

## Fase A — Reconocimiento del cierre

### Cierre de assets de `page_summary.xml`

Medido con el medidor del spike 25, generalizado con `--paginas` (su
comportamiento por defecto no cambia: el gamesetup sigue dando 0 faltantes):

| grupo | total | faltan | bytes |
|---|---|---|---|
| XML de página (includes) | 8 | 2 | 7.225 |
| scripts de `<script directory>` | 44 | 4 | 52.125 |
| **cierre a servir** | | **6** | **59.350** |

Seis ficheros, y ninguno binario: `page_summary.xml`, `summary/summary.xml`,
`counters.js`, `layout.js` y `summary.js`. Todo lo demás del camino de salida
—`MenuButtons.js`, `QuitConfirmation.js`, `QuitConfirmationMenu.js`,
`session.js`— ya viajaba en el grupo `session-gui`, y `page_pregame.xml` en el
manifiesto de arranque.

### Qué destruye `Engine.EndGame`

Menos de lo que el traspaso temía:

- `EndGame()` (`GameSetup.cpp:355`) borra `g_NetClient`, `g_NetServer` y
  `g_Game`; con renderer llama a `ISoundManager::CloseGame()` —cuerpo vacío sin
  `CONFIG2_AUDIO`— y a `CSceneRenderer::ResetState()`, que sólo limpia emisores
  de partículas.
- `~CGame` borra turn manager, `CGameView`, `CSimulation2`, `CWorld` y el
  replay logger.
- `~CGameView` sólo llama a `UnloadResources()`: texturas de terreno y de agua.

Y el dato que cambia el riesgo del corte: **el entry point visual ya destruía
`g_Game`**. `FinishCommandProbe()` hace `delete g_Game` con el renderer y el
`CGameView` vivos, y el log que las puertas 23, 24A y 24B esperan
—`SPIKE: command replay ready at`— se imprime después de ese `delete`. El
destructor lleva tres regresiones ejercitándose en el navegador. La advertencia
del traspaso («este entry point no ha destruido ninguna partida más que al salir
del proceso») estaba desactualizada.

### Decisión de alcance

Guardar/cargar queda fuera del corte: añade serialización a disco y persistencia
IDBFS, que es otra superficie y haría el diagnóstico ambiguo si algo fallase.

---

## Fase B — El camino de vuelta

### Lo que se añadió

**Assets.** El grupo `summary`, dentro del perfil `gamesetup` porque una partida
que se puede iniciar es una partida que se puede cerrar. Ocho ficheros, 0,05
MiB. Seis los dio el cierre declarado; los otros dos —`page_msgbox.xml` del mod
base y su directorio— no los da ningún cierre declarado, y ese es el hallazgo
que más va a durar: `SessionMessageBox` abre el diálogo con
`Engine.OpenChildPage`, una cadena en JS que ningún recorrido de `<include>`
puede ver. Sin él, «Exit» funcionaba, el mod pedía la confirmación y la única
traza era una línea de `CCacheLoader` perdida entre las texturas de agua
ausentes.

**Motor** (`source/main_wasm_visual.cpp`, un commit):

- `PollExitPath()` publica, cuando cambia, la caja y el rótulo de los botones
  del camino de salida que la página activa tiene puestos. No pulsa nada: el
  arnés decide, como desde el spike 24B.
- `ObserveMatchLifetime()` se entera de que `Engine.EndGame` destruyó `CGame` y
  limpia los flags de partida viva. Eso es lo que permite que arranque una
  segunda.

### El camino, botón a botón

Todo lo pulsa el arnés sobre objetos que la página sitúa; ni un píxel congelado:

```text
pulsando «Menu» (botón de menú de la sesión) en el píxel SDL 941,18
pulsando «Exit» (entrada del menú de sesión) en el píxel SDL 942,338
pulsando «Quit and View Summary» (confirmación de salida) en el píxel SDL 509,452
SPIKE: match closed; g_Game destroyed (1 closed so far)
pulsando «Continue» (vuelta al menú principal desde el resumen) en 914,734
```

La pantalla de resumen dibuja su título, sus pestañas, «Game time elapsed» y sus
dos botones. El arte —emblemas de civilización y retratos— sigue siendo la
textura de reemplazo: la reserva declarada desde el spike 24B.

### El puntero colgante, y era real

La segunda partida arrancaba, se dibujaba y no respondía a ningún clic. El log
del motor lo resolvió contando: dos `live match started`, un `match closed`, y
**una sola** instalación de observadores de sesión. El gesto funcionaba —lo hace
el mod— pero el observador del port vivía en el ámbito global de la primera
página de sesión, y `sessionProbesInstalled` se ponía a `true` una vez y no
volvía atrás. La segunda sesión corría sin nadie que la mirase.

Esa es exactamente la clase de fallo que la fase B.3 existía para encontrar, y
no habría aparecido sin arrancar la segunda partida.

### Evidencia

```text
selection-primera   entidad 151
menu-button         menuButton «Menu»              941,18
exit-menu           «Exit»                         942,338
quit-confirmation   mbButton2 «Quit and View Summary»  509,452
endgame             SPIKE: match closed; g_Game destroyed (1 closed so far)
summary             continueButton «Continue»      914,734
selection-segunda   entidad 151
SPIKE 26 BROWSER GATE OK
```

Cinco capturas acompañan al `spike26-evidence.json`: la primera partida, el
menú de sesión, el resumen, el menú principal reconstruido —con «Configuración»,
«Scenario Editor», «Credits», «Exit» y su panel de novedades— y la segunda
partida.

---

## Lo que queda

- **Guardar y cargar**, la otra mitad del punto 4, fuera del alcance por
  decisión explícita.
- **Arte de la sesión**, el punto 5 y lo único entero que falta del «mínimo
  jugable». Las capturas de este spike lo enseñan sin piedad: la partida
  funciona y se ve magenta.
- **Victoria y derrota**: hoy al resumen se llega por «Exit», no por ganar.

## Regresiones

Cuatro puertas headless y cuatro visuales, antes y después:

```text
verify.sh                          200/200
verify.sh verify2_commands.txt     501/501
verify.sh spike23_commands.txt      60/60
verify.sh spike24b_commands.txt     60/60
```
