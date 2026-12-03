# Bitácora de problemas — Spike 22

## P1. Registrar el handler por plataforma seguía siendo el eje equivocado

**Síntoma:** `InitInput` excluía `game_view_handler` en todo Emscripten.

**Causa raíz:** el guard era correcto cuando ningún target WASM tenía vista,
pero el Spike 21 hizo que el visual optara por `CGameView`; headless y visual
seguían compartiendo `OS_EMSCRIPTEN`.

**Solución:** registrar siempre y comprobar capacidad dentro del handler:
`g_Game`, partida iniciada, vista y cinema.

**Lección:** un callback global debe tolerar la ausencia del objeto al que
sirve; la plataforma no es una prueba de capacidad.

## P2. La seguridad del GUI estaba en el caller equivocado

**Síntoma:** el entry visual solo despachaba eventos si la pila GUI no estaba
vacía, para evitar el `ENSURE` de `top()` después de cerrar el msgbox.

**Causa raíz:** la defensa vivía en un bucle particular. Al registrar más
handlers, filtrar toda la cola también impedía que cámara y hotkeys recibieran
eventos válidos.

**Solución:** `gui_handler` devuelve `IN_PASS` sin manager o páginas; el entry
despacha todos los eventos.

**Lección:** la capa que conoce la precondición debe degradar de forma segura;
los callers no deberían reconstruirla.

## P3. El frame “real” todavía era una copia manual

**Síntoma:** el visual invocaba componentes reales, pero repetía casi cien
líneas de `CRenderer::RenderFrameImpl` y omitía logger/consola.

**Causa raíz:** la copia había crecido por capas desde el primer terreno,
cuando todavía faltaban singletons para llamar la API pública.

**Solución:** después del arranque real esos singletons existen. Se eliminó la
copia y se llamó `g_Renderer.RenderFrame(true)` sin ampliar la API de
`CRenderer`.

**Lección:** revisar periódicamente el arnés: una limitación válida tres
spikes atrás puede haberse convertido en duplicación.

## P4. Mover `CCamera` directamente dejó al controller desincronizado

**Síntoma potencial:** la imagen inicial era correcta, pero wheel/pan actuaban
sobre los suavizadores y valores internos del `CCameraController`, no sobre la
matriz impuesta con `LookAt`.

**Causa raíz:** el Spike 21 solo necesitaba una cámara fija; modificó el objeto
renderizable a espaldas del controlador.

**Solución:** calcular la posición inicial y usar `CGameView::SetCamera`.

**Lección:** para probar interacción, el estado inicial debe entrar por el
mismo dueño que procesará la interacción.

## P5. La rueda parecía no llegar a SDL

**Síntoma:** el replay y el renderer terminaban 200/200, pero el driver agotaba
el timeout sin cambio de zoom.

**Causa raíz:** CDP usa coordenadas de viewport. Chrome conservó el scroll
vertical entre navegaciones; el canvas quedó con `top = -326` y el punto fijo
`(700, 500)` cayó fuera. La rueda desplazaba la página en vez del canvas.

**Diagnóstico:** probe en ambos lados: listener DOM y log C++ de eventos SDL.
Al ejecutar `scrollTo(0, 0)` y usar el rect real aparecieron, en orden,
`wheel`, `SDL_MOUSEWHEEL`, `camera.zoom.wheel.out` y zoom 60→92.

**Solución:** el driver reinicia el scroll y deriva todas las coordenadas de
`getBoundingClientRect()`.

**Lección:** una coordenada estable del framebuffer no es una coordenada
estable del viewport; la geometría también forma parte del oráculo E2E.

## P6. El renderer nativo amplió la frontera de assets de agua

**Síntoma:** aparecieron errores para 60 `diffuseNN.dds` y 60
`ocean/normalNNNN.png`; el río se ve como una línea azul simple.

**Causa raíz:** `WaterManager::LoadWaterTextures` prefetch-ea las dos series
al entrar el frame nativo, incluso con efectos fancy desactivados. El perfil
HTTP no las incluye y sus fuentes del checkout son punteros Git LFS.

**Decisión:** no descargar ni empaquetar 120 assets dentro de un spike de
frame/input. Se documentan como deuda de catálogo; no pertenecen al cierre
fatal del actor ni afectan la simulación.

**Lección:** converger con una capa superior puede revelar dependencias que la
copia parcial nunca ejercitó. Eso es información de alcance, no razón para
ocultarlas con otra bifurcación del renderer.

## P7. Restaurar contenido no restaura la incrementalidad por mtime

**Síntoma:** una variante transitoria de `Renderer.h` se revirtió byte por
byte, pero su fecha nueva obligó al workspace nativo a recompilar muchos
consumidores; el host no tenía `boost-devel` y una corrida parcial dejó el
índice de `libgraphics.a` inválido para `ld`.

**Solución:** comprobar que `git diff` de `Renderer.{h,cpp}` era vacío,
restaurar sus mtimes al commit, dejar que make reutilizara objetos compatibles
y regenerar el índice del archive con `ranlib`. El enlace final terminó exit
0.

**Lección:** contenido, formato de objeto, mtime e índice del archive son
dimensiones distintas de un build incremental. Un fallo de entorno no debe
atribuirse al cambio fuente sin medirlas.

## Reservas conocidas, no fallos del GO

- 31 actores del resto del replay siguen ausentes; el pasto probado conserva
  cero errores.
- Las 120 texturas de agua no están en el perfil HTTP.
- El replay aún lo recorre el entry point; `Frame()` completo incluye red,
  audio, profiler y actualización de juego que siguen deliberadamente fuera.
- No hay comandos de simulación, selección, `page_session.xml`, animación ni
  partida nueva desde el menú.
