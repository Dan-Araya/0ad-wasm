# Spike 24B — Selección de sesión

**Fecha:** 2026-09-05
**Resultado:** **GO** — `page_session.xml` del mod `public` se abre sobre la
sesión viva, un clic izquierdo real selecciona la entidad 151 por
`Engine.PickEntityAtPoint`/`g_Selection` y un clic derecho real publica la orden
por `unit_actions.js`. C++ deja de elegir la entidad ordenada: la reserva
declarada en el Spike 23 queda retirada. El replay resultante se reproduce
byte a byte en el binario nativo x86_64.

## 1. Pregunta del corte

El Spike 23 llevó un gesto humano hasta el `TurnManager` y el 24A le puso
cuerpo y animación, pero en ambos la entidad la escogía este arnés en C++. La
pregunta era una sola:

> ¿Puede la GUI de sesión real del mod decidir qué unidad se selecciona y qué
> orden se emite, sin que la simulación cambie por tenerla abierta?

No se tocó mapa, seed, IA, turno de captura ni oráculos existentes.

## 2. Lo que decide cada parte

| Decisión | Quién la toma | Evidencia |
|---|---|---|
| Dónde mira la cámara | este arnés (presentación) | `command probe selected player 1 entity 151` sigue siendo el encuadre |
| Qué entidad se selecciona | **el gesto** | `session selection is now [151]` tras un clic izquierdo; la entidad vuelve de `Engine.PickEntityAtPoint` dentro de `handleInputBeforeGui` |
| Qué acción se ejecuta | **el mod** | `determineAction` elige `move`; `g_UnitActions["move"].execute` la ejecuta |
| Qué comando se publica | **el mod** | `Engine.PostNetworkCommand` → `ICmpCommandQueue` → `CLocalTurnManager` |
| Cuándo avanza el turno | este arnés (barrera) | pausa con `CurrentTurn == 50`, igual que el Spike 23 |

Con `-session-gui` el handler nativo del Spike 23 **no se registra**: el clic
derecho no tiene otro camino que `handleInputBeforeGui`. Lo único que C++ hace
con la GUI es leerla, envolviendo la tabla `g_UnitActions` del propio mod —las
funciones `Engine.*` se registran `JSPROP_READONLY | JSPROP_PERMANENT` y no
admiten envoltorio— y delegando siempre en la función original.

## 3. La orden que salió del mod

```json
{"type":"walk","entities":[151],"x":54.670989990234375,"z":234.4898681640625,
 "queued":false,"pushFront":false,"formation":"special/formations/box"}
```

Dos detalles la delatan como producto del mod y no del arnés: el campo
`formation` trae el valor por defecto de `g_AutoFormation` (el payload que
construía a mano el Spike 23 llevaba `null`), y no existe el marcador
`"spike23":"human-command-v1"` que el arnés añadía. El destino tampoco está
cuantizado a 1/16: es el flotante que devuelve `Engine.GetTerrainAtScreenPoint`,
que es lo que hace el juego de verdad. La reproducibilidad no depende de esa
cuantización, porque el número viaja literal en el replay y la simulación lo
convierte a punto fijo al entrar.

## 4. La GUI de sesión es inerte para la simulación

El resultado más útil del corte no es la orden, sino lo que no cambió:

> Los **50 hashes anteriores a la orden son byte a byte los del oráculo del
> Spike 23**, con la página de sesión abierta, sus scripts corriendo cada tick
> y una unidad seleccionada. El primer hash que difiere es el del turno 51, el
> de ejecución del comando.

Es la comprobación empírica de la invariante en la que se apoya el multijugador
de 0 A.D.: `GuiInterface` solo serializa `timeNotifications`, y la selección, el
resaltado y los marcadores de destino son entidades locales o estado no
serializado.

## 5. Cierre de assets medido

`wasm-libs/gen_session_assets.sh` copia el cierre de texto y
`wasm-libs/gen_session_cache.sh` genera tres `.cached.dds`. El índice HTTP gana
el grupo `session-gui` con **198 archivos y 647.358 bytes**:

- `gui/page_session.xml` y los directorios completos `gui/session/`,
  `gui/maps/` y `gui/hotkeys/spec/` (los `<script directory="…">` cargan
  directorios enteros, así que el cierre se expresa por prefijos);
- los seis ficheros de shader del minimapa del mod base `mod`;
- `maps/random/mainland.json`, que lee `MapCache`;
- tres máscaras de ratón del minimapa como DDS, traídas por pull selectivo de
  Git LFS: no son decoración, `MouseEventMask.cpp` las descomprime en CPU para
  construir la forma clicable, y sin la primera el `init()` de la página lanza.

El grupo vive en su propio perfil `session`, que el cargador solo pide cuando
la línea de comandos trae `-session-gui`: las puertas 200/501 no lo descargan.

## 6. Puertas

| Puerta | Resultado |
|---|---|
| Chrome, `-command-probe -session-gui` | `SPIKE 24B BROWSER GATE OK`; selección por gesto de la entidad 151 en el píxel SDL (466, 354); un comando; movimiento de 1,657 unidades en el turno 52 |
| Replay nuevo, binario nativo x86_64 | 60 `hash ok`, 0 mismatches |
| Replay nuevo, WASM headless | `REGRESSION OK (60/60)` |
| Replay nuevo, WASM visual en Node | 60 hashes ok |
| Spike 23, headless y visual | 60/60 |
| Golden Mainland | `REGRESSION OK (200/200)` |
| Golden Anatolian | `REGRESSION OK (501/501)` |

El replay nuevo (`spikes/24b-seleccion-sesion/spike24b-commands.txt`,
sha256 `c18fa2e4…`) es un **cuarto oráculo aditivo**: los dos goldens congelados
y el replay del Spike 23 no se regeneran ni se sustituyen. Su encabezado
`start` solo difiere del Spike 23 en `timestamp`.

## 7. Parches

Tres commits nuevos en `wasm-port` (72–74):

1. **Fix portable, sin guard:** `%hs` → `%s` en `CLogger.cpp` y
   `ProfileViewer.cpp`. Con la sesión abierta, `CLogger` dibuja en pantalla cada
   error y musl rechazaba el formato decenas de veces por frame. Misma familia
   que el fix de `lib/debug.cpp` de julio; candidato a upstream.
2. **`-session-gui`** en el entry point visual y el perfil `session` en el
   cargador HTTP: abre la página real tras `ReallyStartGame`, instala los
   observadores sobre `g_UnitActions`, lee `g_Selection` cada frame y libera la
   barrera cuando el mod publica. Incluye un observador de gesto pasivo
   (`IN_PASS` siempre) que reporta el píxel que entregó SDL, el resultado del
   picker y la proyección de la entidad enmarcada.
3. **Documentación** de la serie en `BUILD_WASM.md`.

## 8. Reservas

- Los paneles de sesión se dibujan con la textura de reemplazo: el cierre solo
  incluye las tres máscaras del minimapa. Es el alcance declarado.
- Persisten las ausencias de actores del replay y la deuda de texturas animadas
  de agua y cielo, heredadas del 24A.
- La cámara la sigue enmarcando C++; lo que se retira es la preselección de la
  entidad ordenada.
- Todavía no hay partida iniciada desde «Single-player»: el corte parte de los
  atributos congelados de Mainland.

## 9. Documentos

- [`24b-seleccion-sesion/GUIA_REPRODUCIBILIDAD.md`](24b-seleccion-sesion/GUIA_REPRODUCIBILIDAD.md)
- [`24b-seleccion-sesion/BITACORA_PROBLEMAS.md`](24b-seleccion-sesion/BITACORA_PROBLEMAS.md)
- [`24b-seleccion-sesion/cdp-spike24b.mjs`](24b-seleccion-sesion/cdp-spike24b.mjs)
- [`24b-seleccion-sesion/spike24b-commands.txt`](24b-seleccion-sesion/spike24b-commands.txt)
- [`24b-seleccion-sesion/spike24b-evidence.json`](24b-seleccion-sesion/spike24b-evidence.json)
