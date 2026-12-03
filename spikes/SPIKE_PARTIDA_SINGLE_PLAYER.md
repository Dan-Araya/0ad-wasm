# Spike 25 — Partida desde «Single-player»

**Fecha:** 2026-09-05
**Veredicto:** **GO**
**Rama del motor:** `wasm-port`, parches 0075–0078 (78 commits en total)

## 1. Qué se pedía

El traspaso del spike 24B dejaba el port con una sesión jugable —selección y
órdenes por el camino real del mod— que nacía de los atributos congelados de un
replay. El punto 1 del criterio de «mínimo jugable» seguía abierto: **iniciar
una partida single-player desde el menú**.

El riesgo declarado no era el gesto ni el determinismo, sino el **ancho del
cierre de gamesetup**: `page_gamesetup.xml` arrastra el catálogo de mapas,
civilizaciones, retratos y previsualizaciones, exactamente el tipo de descarga
implícita que el proyecto evita desde el spike 20. La fase A debía medirlo y,
si no cabía, decir NO-GO al alcance grande.

## 2. Qué se midió (fase A)

El cierre cabe, y con holgura.

| Grupo | Total | A servir | Bytes |
|---|---:|---:|---:|
| XML de página (`<include>` recursivos) | 51 | 38 | 30.593 |
| Scripts de `<script directory>` | 234 | 188 | 255.510 |
| `gui/reference/tips` (pantalla de carga) | 98 | 98 | 50.618 |
| `maps/random/*.json` (catálogo) | 107 | 85 | 50.756 |
| `simulation/data/{settings,civs}`, `simulation/ai` | 73 | **0** | 0 |
| **Cierre a servir** | | **409** | **387.477** |

378 KiB: **0,6× en bytes** el grupo `session-gui` del spike 24B (647 KiB), aunque
1,6× en número de ficheros. Nada de esto es binario y ninguno viene de Git LFS.

Fuera del cierre a propósito: `maps/skirmishes/*.xml` (66 MiB) y
`maps/scenarios/*.xml` (26 MiB), que sólo se leen si se cambia el tipo de mapa;
los 149 generadores `maps/random/*.js` (1,0 MiB), de los que sólo hace falta el
del mapa que se juegue —`mainland.js` ya viajaba en el grupo `replay`—; y las
246 previsualizaciones y 24 emblemas, que siguen en LFS y se dibujan con la
textura de reemplazo, la misma reserva declarada del spike 24B.

La medición está en `mide_cierre_gamesetup.py` y es reproducible: sigue los
`<include>` y `<script directory>` recursivos y los compara contra
`asset-index.json`. **El detector de assets ausentes del spike 20 no sirve para
esto** y descubrirlo fue el primer resultado del spike (bitácora P1): el VFS
conoce su índice de directorios y no llega a producir un ENOENT que `FS` pueda
anotar. La señal correcta es el log de `CCacheLoader`.

## 3. Qué se construyó (fase B)

El riesgo se desplazó de los assets al bucle principal, y ahí estuvo el trabajo.

### 3.1 El cierre servido

`wasm-libs/gen_gamesetup_assets.sh` copia al overlay los directorios completos
que `<script directory>` exige —`gui/gamesetup/`, `gamesettings/`,
`gui/loading/`, `gui/reference/tips/`— más las dos páginas, `quotes.txt` y los
metadatos del catálogo aleatorio. `gen_assets_http.py` los publica como grupo
`gamesetup` (395 ficheros, 0,42 MiB) bajo un perfil homónimo que además
arrastra `replay`, `replay-grass-actor`, `replay-unit-151` y `session-gui`,
porque una partida iniciada en el menú acaba en la misma simulación y en la
misma página de sesión.

Añadido no evidente: **`config/matchsettings.json`**. El tipo de mapa por
defecto del mod es «skirmish», cuyo catálogo está fuera del cierre, y con un
catálogo vacío `init()` lanza y la página muere (bitácora P2). En vez de pagar
66 MiB o tocar el mod, se alimenta el mecanismo que el propio juego usa:
`persistmatchsettings = true` viene en `default.cfg`, así que gamesetup
restaura los ajustes de la última partida. El fichero se sirve en la capa de
sólo lectura del VFS, donde el juego nunca escribe, y **su contenido se deriva
de la cabecera `start` del golden Mainland**: la partida que arranca desde el
menú son exactamente los ajustes del oráculo congelado.

### 3.2 Los cuatro parches del motor

| Parche | Qué |
|---|---|
| 0075 | `CGame::SetDefaultGameViewDevice`: el dispositivo de vista por defecto en Emscripten deja de ser `nullptr` incondicional y pasa a ser opt-in, fijado por el entry visual tras `InitGraphics`. Sin esto, un `CGame` creado por `Engine.StartGame` correría sin `CGameView` (bitácora P3). |
| 0076 | Modo `-gamesetup` en `main_wasm_visual.cpp`: `ProgressiveLoad()` y `g_Game->Update(dt)` guardados, las dos sondas que publican dónde dibujó el mod sus objetos, y el rechazo explícito de mezclarlo con `-replay` o `-norender`. |
| 0077 | Perfil `gamesetup` en `http_asset_loader.js`. |
| 0078 | La entrada del spike en `BUILD_WASM.md`. |

El parche 0076 es el que importa. `MainLoopIteration` había crecido alrededor
de dos formas de avanzar el mundo que no son la del juego —`StepReplay`, que
consume un `commands.txt`, y `AdvanceCommandProbe`, que avanza hasta una
barrera—, y le faltaban las dos del `Frame()` nativo. `ProgressiveLoad()` drena
la cola que encoló `Engine.StartGame` y, al completarla, llama a
`ReallyStartGame()`, que es quien invoca el `reallyStartGame` de `loading.js` y
entrega la sesión. `g_Game->Update(dt)` hace correr la partida en tiempo real,
y va guardado con `liveGameStarted` porque dejarlo suelto haría que un replay
avanzara dos veces por turno.

### 3.3 El arnés

`cdp-spike25.mjs` hace seis gestos y ninguno sobre un píxel inventado: el botón
de arranque lo sitúa la propia página (`getComputedSize()`) y la unidad la
sitúa el motor (`CCamera::GetScreenCoordinates`). La novedad respecto al 24B es
que **la medida caduca**: la partida corre en tiempo real y la ciudadana camina
en cuanto la IA la manda a recolectar, así que el motor republica su proyección
cada 30 frames y el arnés pulsa siempre la última (bitácora P6).

## 4. Resultado

```text
SPIKE: gamesetup page ready; startGameButton {"left":860,"top":714,"right":1000,
  "bottom":746,"map":"maps/random/mainland","mapType":"random","players":2,"civs":"iber,gaul"}
SPIKE: live match started from the mod's gamesetup page
SPIKE: live match unit 151 of player 1 template units/iber/support_civilian projects to 303 424
SPIKE: session selection is now [151]
SPIKE: session action from the mod: {"action":"move","position":{...},"selection":[151],...}
SPIKE: session command accepted current turn 16 execution turn 17 entity 151
SPIKE 25 BROWSER GATE OK
```

| Afirmación | Evidencia |
|---|---|
| La partida nace en el menú | sin `-replay` no hay `ReplayStartGame`; la partida sale de `PS::Loader` completando la cola de `Engine.StartGame` |
| Es la configuración del oráculo | Mainland, dos jugadores, iber y gaul |
| Corre en tiempo real | la orden se acepta en el turno 16, no en una barrera fijada por C++ |
| El gesto elige | `session selection is now [151]` |
| La orden nace en el mod | `session action from the mod: {"action":"move"…}` |
| La sesión es la real | el panel identifica «Iltirse (Iberian Townsperson) — web_user» |

La unidad ordenada es la **151**, la misma del spike 24A: mismo mapa y misma
semilla dan la misma ciudadana íbera, ahora alcanzada por el camino del jugador
en vez de por los atributos congelados de un replay. Es la comprobación más
barata de que el camino nuevo desemboca en el mundo de siempre.

## 5. Regresión

Los cuatro oráculos, con el headless reconstruido entero porque `ps/Game.h` es
compartido:

| Puerta | Resultado |
|---|---|
| `verify.sh` (Mainland) | REGRESSION OK (200/200) |
| `verify.sh verify2_commands.txt 501` | REGRESSION OK (501/501) |
| `verify.sh spike23_commands.txt 60` | REGRESSION OK (60/60) |
| `verify.sh spike24b_commands.txt 60` | REGRESSION OK (60/60) |

De las tres puertas visuales anteriores, **24A y 22 pasan** y la del 24B falla
por su píxel congelado del clic derecho (710 en vez de 717). Se comprobó que es
preexistente: guardando los cuatro ficheros del spike con `git stash` y
recompilando el visual desde `HEAD`, la misma puerta falla igual con el binario
anterior. Diagnóstico completo en P8 de la bitácora; el determinismo que esa
puerta protege lo cubre `verify.sh spike24b_commands.txt 60`, que sí pasa.

Las tres se lanzan con sus propios argumentos: `-gamesetup` es exclusivo con
`-replay` y con `-norender`, y el motor lo rechaza en `main()`.

## 6. Reservas

1. **Arte.** Los paneles, el minimapa, los retratos y las previsualizaciones
   siguen dibujándose con la textura de reemplazo: 246 previsualizaciones y 24
   emblemas están en Git LFS y no se han traído. Es la reserva del spike 24B,
   sin cambios.
2. **Un solo mapa.** El cierre cubre Mainland con dos jugadores, iber y gaul.
   Cambiar el mapa desde el desplegable listará el catálogo aleatorio, pero
   jugar cualquier otro mapa pediría su generador y su cierre de actores.
   Escaramuzas y escenarios están fuera.
3. **El replay de la partida nueva no cruza nativo.** La partida graba su
   `commands.txt`, pero este spike no lo convierte en un quinto oráculo: haría
   falta el hash por turno que `-command-probe` añade y una decisión sobre la
   longitud de turno en tiempo real. Los cuatro oráculos actuales siguen siendo
   los que mandan.
4. **Sin fin de partida.** No hay condiciones de victoria ni derrota
   verificadas, ni cierre de sesión, ni guardar/cargar.

## 7. Qué queda del «mínimo jugable»

1. iniciar una partida single-player desde el menú; ✅ **este spike**
2. ver, seleccionar y ordenar una unidad; ✅ spikes 24A, 24B y este
3. mantener cámara, GUI y simulación operativas; ✅
4. cerrar una sesión o guardar/cargar; ← lo que falta
5. disponer de assets suficientes para una escena coherente. ← reserva 1

Los dos que quedan son de naturaleza distinta: el 4 es flujo de partida (el
camino de vuelta al menú, `Engine.EndGame`, el resumen y los guardados) y el 5
es arte, con el peaje de LFS y la conversión a DDS que el proyecto lleva
pagando spike a spike.

## 8. Documentos

| Documento | Para qué |
|---|---|
| `25-partida-single-player/GUIA_REPRODUCIBILIDAD.md` | Camino feliz completo, con las puertas y el troubleshooting |
| `25-partida-single-player/BITACORA_PROBLEMAS.md` | Los siete problemas, con causa raíz y lección |
| `25-partida-single-player/mide_cierre_gamesetup.py` | La medición de la fase A, reproducible |
| `25-partida-single-player/cdp-fase-a.mjs` | El reconocimiento que confirmó que el gesto llega |
| `25-partida-single-player/cdp-spike25.mjs` | La puerta de navegador |
| `0ad-patches/README.md` | Los parches 0075–0078 con su porqué |
