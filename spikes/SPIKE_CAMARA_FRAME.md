# Spike 22 — Cámara humana y frame nativo

**Fecha:** 2026-08-19
**Resultado:** **GO** — rueda y drag central recorren la cadena real
DOM/CDP → SDL2 → dispatcher → hotkeys → `game_view_handler` y modifican la
cámara de `CGameView`. El visual ya presenta cada frame mediante
`g_Renderer.RenderFrame(true)`. Chrome termina 200/200 y las cuatro puertas
Node permanecen verdes.



## 1. Pregunta del spike

El Spike 21 recuperó `CGameView`, `ObjectManager` y el primer actor, pero dos
piezas seguían siendo de demostración:

- `game_view_handler` no se registraba en Emscripten porque históricamente la
  vista era nula;
- `main_wasm_visual.cpp` reproducía a mano adquisición del backbuffer,
  preparación de escena, GUI, flush y presentación, y no llamaba
  `CGameView::Update`.

La pregunta era si el target visual podía usar la cámara y el frame del motor
sin perder la seguridad del headless ni contaminar el estado sincronizado.

## 2. Seguridad por capacidad

La plataforma no decide si hay vista: headless y visual son Emscripten. El
handler se registra en ambos y degrada a `IN_PASS` si falta cualquiera de sus
precondiciones:

1. foco de aplicación;
2. `g_Game`;
3. partida iniciada;
4. `g_Game->GetView()`;
5. cinema inactivo.

El GUI recibió el mismo tratamiento de borde: `gui_handler` pasa el evento si
no existe `g_GUI` o si su pila está vacía. Por eso el entry point puede drenar
y despachar siempre la cola SDL; ya no decide qué subsistema está preparado.

Son dos cambios pequeños y portables: no añaden una rama WebAssembly al
comportamiento del handler, sino que vuelven explícito su contrato.

## 3. Convergencia del frame

Se retiró la composición paralela del visual: swap chain, backbuffer,
viewport, `BeginFrame`/`Prepare`/`Render`, canvas 2D, GUI, upload, flush y
`Present`. El frame termina ahora en la llamada pública sin extensiones:

```cpp
g_Renderer.RenderFrame(true);
```

Esto recupera el orden nativo de escena, GUI, consola y logger. Antes de
renderizar se mantiene `TextureManager::MakeProgress`, necesario para que el
entry asíncrono avance cargas, y se actualiza la vista con un delta de tiempo
real acotado entre 1/240 s y 0,1 s:

```cpp
g_Game->GetView()->Update(deltaRealTime);
```

La cámara inicial también deja de modificar `CCamera` directamente. Se
instala con `CGameView::SetCamera`, de modo que posición, rotaciones, zoom y
suavizadores pertenecen al `CCameraController` que luego procesa el input.

Los replays arrancan `InitGraphics` con `INIT_NO_GUI`: el motor conserva su
página Atlas mínima, pero no superpone el pregame sobre la escena. Sin
argumentos continúa abriendo el menú normal.

## 4. Prueba de input real

El driver CDP no llama `SetCamera`, `MoveCameraTarget` ni funciones JS del
motor. Solo emite eventos de ratón sobre el canvas:

- `mouseWheel`, traducido por SDL2 a `SDL_MOUSEWHEEL` y después a
  `camera.zoom.wheel.out`;
- `mousePressed/mouseMoved/mouseReleased` con botón central, traducidos a
  `camera.pan` y movimiento global del ratón.

El probe C++ opt-in `-camera-probe` es observacional: registra eventos,
hotkeys, posición, pivote y zoom; nunca mueve la cámara. La evidencia final
midió:

| Estado | Zoom | Pivote X/Y/Z |
|---|---:|---|
| Inicial | 60 | 86,499 / 23,222 / 94,658 |
| Tras rueda | 92 | 87,611 / 22,058 / 95,770 |
| Tras drag central | 92 | 94,167 / 23,741 / 69,399 |

Resultado: **zoom +32** y distancia horizontal de paneo del pivote
**27,174 unidades**.

| Antes | Después de rueda | Después de paneo |
|---|---|---|
|  |  |  |

El JSON conserva además las líneas exactas de `SDL_MOUSEWHEEL`,
`camera.zoom.wheel.out`, movimiento con botón central y `camera.pan`:
[`spike22-evidence.json`](22-camera-frame/spike22-evidence.json).

## 5. Evidencia y regresión

| Puerta | Resultado |
|---|---|
| Build visual Premake | exit 0; solo los 42 undefined curl/enet/sodium conocidos |
| Chrome WebGL2 | frame `CRenderer`, rueda, pan y `200 hashes ok, 0 mismatches` |
| Headless Mainland | `REGRESSION OK (200/200)` |
| Headless Anatolian | `REGRESSION OK (501/501)` |
| Visual Node Mainland | `Replay complete: 200 hashes ok, 0 mismatches` |
| Visual Node Anatolian | `Replay complete: 501 hashes ok, 0 mismatches` |
| Build nativo gcc | enlace final exit 0 |
| `node --check` y `git diff --check` | exit 0 |

El perfil sigue materializando 2.795 archivos y cerró el actor probado sin
errores. Permanecen las 31 rutas de otros actores ya conocidas.

Usar el renderer completo expuso además 120 texturas de agua no incluidas en
el perfil (60 diffuse y 60 normal maps). Sus fuentes locales son punteros Git
LFS y ampliar assets estaba fuera de este corte. No afectan los hashes ni la
prueba de cámara, pero explican el agua simplificada de las capturas y quedan
como deuda explícita de catálogo.

## 6. Cambios y respaldo

Rama interna `0ad/wasm-port`:

- `e08685a9d1` — handler de vista seguro y registrado;
- `15fe707d43` — GUI segura con pila vacía;
- `9a4dc2d1ec` — cámara actualizada, input nativo y `CRenderer::RenderFrame`;
- `3d552b1973` — documentación interna.

Respaldados como parches 0064–0067 en `0ad-patches/`.

## 7. Veredicto y siguiente corte

Los criterios GO A y GO B se cumplen. La escena ya se recorre con cámara
humana y frame nativo, y los modos sin vista siguen seguros.

Esto todavía no es una versión mínima jugable: el usuario no inicia una
partida desde «Single-player», no tiene `page_session.xml`, selección ni
órdenes, y el catálogo visual solo cierra un actor estático. El siguiente
corte correcto es el Spike 23: una orden humana entra al `TurnManager` en un
turno definido, se graba y se reproduce con determinismo.
