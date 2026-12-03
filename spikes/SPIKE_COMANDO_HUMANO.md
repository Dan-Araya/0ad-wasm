# Spike 23 — Comando humano reproducible

**Fecha:** 2026-08-25
**Resultado:** **GO con reserva de GUI/assets** — un clic derecho real se
convierte en un `walk`, entra a `ICmpCommandQueue`/`CLocalTurnManager` en un
turno fijado, mueve una entidad y queda grabado en un replay que reproduce
60/60 hashes tanto en WASM como en nativo. La selección todavía es una
preselección determinista del probe, no `page_session.xml`.

## 1. Pregunta del spike

El Spike 22 cerró navegación humana sobre la escena, pero rueda y drag eran
estado de presentación. Faltaba cruzar la frontera sincronizada:

> ¿Puede un evento asíncrono del navegador producir exactamente un comando de
> simulación, asignarlo a un turno reproducible, grabarlo y volverlo a ejecutar
> byte-idéntico en wasm32 y x86_64?

La prueba no podía llamar una función de simulación desde CDP ni usar el tiempo
de `requestAnimationFrame` como parte del payload.

## 2. Contrato reconocido

El camino normal de una orden de sesión es:

```text
GUI de sesión
  → Engine.PostNetworkCommand
  → JSI_Simulation::PostNetworkCommand
  → ICmpCommandQueue::PostNetworkCommand
  → CLocalTurnManager::PostCommand
  → AddCommand(CurrentTurn + COMMAND_DELAY_SP)
  → CReplayLogger::Turn
  → CSimulation2::Update / ProcessCommand
```

En single-player `COMMAND_DELAY_SP == 1`. El `TurnManager`, no el frame del
navegador, es quien asigna la orden al siguiente turno. `CReplayLogger` escribe
el bloque con índice cero-based: una orden publicada con `CurrentTurn == 50`
se ejecuta al avanzar el manager a 51 y aparece bajo `turn 50` en
`commands.txt`.

## 3. Corte implementado

El flag opt-in `-command-probe` usa los atributos congelados de Mainland y sus
dos Petra, pero crea `CGame` con replay logger real y fija el jugador local en
1. El probe:

1. elige la primera entidad de jugador 1 que tiene `UnitMotion`, ownership y
   posición en mundo;
2. avanza una sesión local un turno completo por frame;
3. se detiene de forma estable con `CurrentTurn == 50`;
4. acepta únicamente un `SDL_MOUSEBUTTONUP` derecho mientras está detenido;
5. proyecta el píxel a terreno y cuantiza X/Z a pasos de 1/16;
6. construye el mismo payload `walk` que consume `Commands.js`;
7. lo envía por `ICmpCommandQueue`, que delega al `TurnManager`;
8. añade un hash full después de cada turno y cierra en el turno 60;
9. destruye `CGame` para cerrar el logger y copia el replay a
   `/spike23-command-replay.txt` en MEMFS.

El handler se registra el último y solo con el flag. Pasa todos los eventos
que no sean el clic exacto de la barrera; menú, cámara y los demás modos no lo
ven.

## 4. Gesto y comando observados

El driver CDP solo emite `mousePressed`/`mouseReleased` sobre el canvas. La
corrida final registró:

| Dato | Valor |
|---|---:|
| Entidad | 151 |
| Template | `units/iber/support_civilian` |
| Posición inicial X/Z | 50,544 / 247,515 |
| Posición al publicar X/Z | 50,544 / 251,207 |
| Clic SDL X/Y | 717 / 445 |
| Destino cuantizado X/Z | 54,6875 / 234,5000 |
| Turno actual al publicar | 50 |
| Turno de ejecución del manager | 51 |
| Bloque del replay | 50 |
| Movimiento desde la publicación | 1,656 unidades al turno 52 |

Payload grabado, exactamente una vez:

```json
{"type":"walk","entities":[151],"x":54.6875,"z":234.5000,"queued":false,"pushFront":false,"formation":null,"spike23":"human-command-v1"}
```

El campo `spike23` es una marca constante e ignorada por `ProcessCommand`; el
gate la usa para demostrar que no hubo duplicados.

## 5. Nuevo replay independiente

[`23-human-command/spike23-commands.txt`](23-human-command/spike23-commands.txt)
contiene:

- 60 bloques `turn`;
- 60 hashes full producidos después de cada update;
- exactamente una línea `cmd`, bajo `turn 50`;
- los mismos atributos Mainland de los goldens existentes.

SHA-256 del artefacto de cierre:

```text
e76a7742f5e3fe40409f596b1d9f7579d80ca7173133214e0f0bfbfe381278b0
```

El timestamp del header lo añade el logger real y cambia al volver a capturar;
no entra a la simulación. Los hashes y el payload son el oráculo.

## 6. Evidencia y regresión

| Puerta | Resultado |
|---|---|
| Chrome, gesto real | `SPIKE 23 BROWSER GATE OK` |
| Movimiento | entidad 151, +1,656 unidades desde publicación al turno 52 |
| Replay grabado | 60 turnos, 60 hashes, 1 comando |
| Headless WASM | `REGRESSION OK (60/60)` |
| Visual WASM Node | `Replay complete: 60 hashes ok, 0 mismatches` |
| Nativo x86_64 | 60 `hash ok`, 0 mismatch |
| Golden Mainland | `REGRESSION OK (200/200)` |
| Golden Anatolian | `REGRESSION OK (501/501)` |
| Visual Node Mainland | 200/200, 0 mismatch |
| Visual Node Anatolian | 501/501, 0 mismatch |
| Regresión cámara Chrome | zoom +32; pan 26,866; 200/200 |

La evidencia estructurada está en
[`23-human-command/spike23-evidence.json`](23-human-command/spike23-evidence.json).

## 7. Reserva explícita

El spike prueba el puente sincronizado, no la sesión completa:

- la entidad se preselecciona por ownership + `UnitMotion` en C++;
- el gesto selecciona el destino, pero no nace en `page_session.xml`;
- el actor de `units/iber/support_civilian` no está en el perfil HTTP, por lo
  que el movimiento se observa en estado/hash/log, no como unidad visible;
- las 31 rutas de actores y 120 texturas de agua ausentes siguen siendo deuda
  conocida del catálogo.

Esta reserva sigue el alcance recomendado: no mezclar el riesgo de turnos con
el cierre completo de GUI y assets.

## 8. Cambios y respaldo

Rama interna `0ad/wasm-port`:

- `e60c0704bf` — sesión grabada, barrera de turno, handler y comando;
- `63d456bab6` — documentación interna.
- `f3dfa8fead` — movimiento medido desde la posición exacta de publicación.

Respaldados como parches 0068–0070 en `0ad-patches/`. El wrapper añade el
driver, replay, evidencia, soporte de empaquetado y documentación del spike.

## 9. Veredicto y siguiente corte

GO: se cumplieron gesto → comando → turno → replay → igualdad WASM/nativo, sin
duplicados y sin depender del ritmo de frames. Los dos goldens permanecen
intactos.

El siguiente corte correcto es sustituir la preselección por una unidad
visible y seleccionable desde `page_session.xml`, empezando por el cierre
medido de una unidad animada mínima. Después debe conectarse el flujo
«Single-player» del menú a esa sesión.
