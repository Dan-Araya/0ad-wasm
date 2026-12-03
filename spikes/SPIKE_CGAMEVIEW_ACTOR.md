# Spike 21 — `CGameView` y primer actor real en WebGL2

**Fecha:** 2026-08-19
**Resultado:** **GO** — el replay visual posee un `CGameView` real, su
`ObjectManager` carga un actor Gaia y el pasto 3D se dibuja sobre el terreno
por el pipeline de modelos del motor. El navegador termina 200/200 hashes;
visual Node y headless terminan 200/200 y 501/501.



## 1. Pregunta del spike

El visual todavía construía una `LiteScene` paralela que solo sometía patches
de terreno. `Game.cpp`, por su parte, anulaba `CGameView` para todo
Emscripten: era la defensa que el Spike 17 añadió cuando el arranque real hizo
válido el device de `CVideoMode` y empezó a cargar actores accidentalmente.

La pregunta era si se podía recuperar la escena real solo para el navegador,
sin alterar el camino headless ni el estado sincronizado, y cerrar el arte de
un actor con la arquitectura HTTP del Spike 20.

## 2. Decisión estructural

`OS_EMSCRIPTEN` no distingue intención: headless y visual comparten
plataforma. La separación queda ahora en el punto que sí conoce la intención:
el caller.

- El constructor existente de `CGame` conserva el comportamiento automático
  nativo y, bajo Emscripten, usa device nulo.
- Un overload acepta `Renderer::Backend::IDevice*` explícito.
- Solo `main_wasm_visual.cpp`, después de `InitGraphics`, entrega
  `g_VideoMode.GetBackendDevice()`.
- `main_wasm.cpp` y cualquier caller Emscripten que use el constructor normal
  siguen sin `CGameView`.

Así, `CGameView`/`ObjectManager` son una capacidad opt-in del target visual,
no un efecto lateral de un global inicializado.

## 3. Escena real

El entry point eliminó `LiteScene`, sus texturas auxiliares y la cámara
paralela. El frame de replay usa ahora:

1. `CGameView::BeginFrame()` para instalar view/cull camera;
2. `CSceneRenderer::SetSimulation()`;
3. `CGameView::Prepare()`;
4. `CGameView::Render()`.

La cámara modificada es la que posee el propio `CGameView`. Para una evidencia
repetible busca la primera entidad cuyo template es
`actor|props/flora/grass_soft_large.xml`, observa el replay como
`INVALID_PLAYER` y enfoca su posición. La corrida de cierre encontró:

```text
SPIKE: focusing grass actor entity 754 at 86.50 23.06 94.66
```

Después de `LookAt`/`SetPerspectiveProjection` se actualiza el frustum; sin
ese paso la escena real culla todo con los planos anteriores.

## 4. Cierre del actor

Se eligió `props/flora/grass_soft_large.xml` porque aparece en el replay
Mainland congelado y es estático: no tiene animación, skeleton ni props
recursivos. Sus cinco objetos Git LFS se descargaron por lista explícita:

| Tipo | Fuente |
|---|---|
| Mesh | `grass_la_tall_a.dae`, `grass_la_tall_b.dae` |
| Textura | `grass_field.dds`, `default_norm.png`, `null_black.dds` |

`wasm-libs/gen_actor_assets.sh` valida que no sean pointers, convierte los
DAE a PMD con el archive builder nativo y genera caches DDS con ImageMagick.
También instala actor/material y el programa GLSL transparente que no estaba
en el bundle histórico de terreno.

El grupo `replay-grass-actor` tiene **13 archivos y 0,04 MiB**:

- `actor.rng`, actor XML y material;
- 2 PMD y 3 DDS cacheados;
- `model_transparent.xml` y los cuatro `model_common.{xml,vs,fs,h}`.

El perfil replay los trae antes de `main()`. La regeneración produjo hashes
idénticos en dos pasadas, tanto para el overlay como para
`asset-index.json`.

## 5. Segundo golden visual

El manifiesto del Spike 20 fue medido con Mainland. Por eso el árbol HTTP
tenía `anatolian_plateau.js`, pero el perfil no lo materializaba en MEMFS y
el visual 501 fallaba antes de generar el mapa. El índice declara ahora como
soporte del replay los dos entry points de Anatolian Plateau (`.js` y
`.json`), unos 8 KiB. No fue necesario ampliar el perfil con todo el árbol.

## 6. Evidencia y regresión

| Puerta | Resultado |
|---|---|
| Build visual Premake | exit 0; solo los 42 undefined curl/enet/sodium conocidos |
| Build nativo gcc | exit 0; `Game.cpp` y enlace final verificados |
| Headless Mainland | `REGRESSION OK (200/200)` |
| Headless Anatolian | `REGRESSION OK (501/501)` |
| Visual Node Mainland | `Replay complete: 200 hashes ok, 0 mismatches` |
| Visual Node Anatolian | `Replay complete: 501 hashes ok, 0 mismatches` |
| Chrome WebGL2 | actor visible + `200 hashes ok, 0 mismatches` |
| Generador actor/índice, 2 pasadas | byte-idéntico |
| `bash -n`, `node --check`, `py_compile`, `diff --check` | exit 0 |

La evidencia estructurada es
[`spike21-evidence.json`](21-cgameview-actor/spike21-evidence.json). Registra
la revisión completa del índice, 2.795 archivos del perfil, cero fallos de
assets, el entity/posición enfocado y el cierre 200/200.

La misma escena intenta crear el resto de actores del replay: quedan **31
rutas ausentes conocidas**, fuera del cierre deliberadamente mínimo. Ninguna
pertenece al pasto, sus meshes, texturas o shaders. Es deuda de catálogo, no
un fallback oculto de la evidencia presentada.

## 7. Cambios y respaldo

| Lugar | Cambio |
|---|---|
| `0ad/source/ps/Game.{h,cpp}` | Constructor con device explícito y default Emscripten headless-safe |
| `0ad/source/main_wasm_visual.cpp` | `CGameView` real, scene/camera real y foco reproducible |
| `wasm-libs/gen_actor_assets.sh` | Cierre idempotente PMD/DDS/shader |
| `spikes/20-arquitectura-assets/gen_assets_http.py` | Grupo del actor y soporte del segundo golden |
| `spikes/21-cgameview-actor/cdp-spike21.mjs` | Puerta Chrome, captura y JSON |

Rama interna:

- `1d548dd6cb` — `Render replay actors through CGameView on WASM`;
- `72eef22e22` — documentación en `BUILD_WASM.md`.

Respaldados como parches 0061–0062 en `0ad-patches/`.

## 8. Veredicto y siguiente corte

Los criterios GO A y GO B del traspaso se cumplen. Además se tomó el bonus
principal: `LiteScene` desapareció y la escena ya es la de `CGameView`.

El siguiente spike debería sustituir más del bucle propio por
`Frame()`/`g_Renderer.RenderFrame(true)`, habilitar de forma segura
`game_view_handler` y demostrar cámara humana. Después de eso tiene sentido
conectar una orden humana al `TurnManager`; animación/skinning y catálogos de
actores completos pueden crecer como perfiles de escena, sin volver a un
bundle monolítico.
