# Bitácora de problemas — Spike 21

## P1. La plataforma no expresa qué caller quiere una vista

**Síntoma:** `Game.cpp` anulaba `CGameView` para todo `OS_EMSCRIPTEN`, aunque
solo el headless necesita esa garantía.

**Causa raíz:** el guard del Spike 17 corrigió un acoplamiento accidental con
`g_VideoMode.GetBackendDevice()`, pero plataforma y capacidad quedaron
confundidas.

**Solución:** constructor con device explícito. El constructor normal devuelve
device nulo en Emscripten; el entry visual opta por la vista después de
`InitGraphics`.

**Lección:** cuando dos targets comparten plataforma, la intención debe entrar
por API/configuración, no inferirse desde singletons globales.

## P2. La escena real quedaba negra al mover la cámara

**Síntoma:** después de reemplazar `LiteScene`, el frame era negro aunque el
terreno había cargado y el replay seguía avanzando.

**Causa raíz:** se modificó `CCamera` manualmente después de que el frustum
había sido calculado. `CGameView::EnumerateObjects` sí culla —a diferencia de
`LiteScene`, que sometía los 64 patches sin mirar el frustum— y descartaba la
escena con los planos viejos.

**Solución:** llamar `camera->UpdateFrustum()` tras `LookAt` y la proyección.

**Lección:** al pasar de un arnés permisivo al componente real reaparecen sus
invariantes; una imagen negra no implica necesariamente fallo de shader.

## P3. Actor, PMD y textura sin errores, pero ningún modelo visible

**Síntoma:** la cámara enfocaba la entidad correcta, el terreno se veía y el
driver no encontraba errores que mencionaran el pasto, pero la captura solo
mostraba suelo.

**Causa raíz:** el bundle previo contenía el cierre de shaders de terreno y
GUI, no `model_transparent`/`model_common`. El actor XML y sus recursos se
resolvían; el fallo ocurría después, con nombres genéricos de shader, por lo
que un filtro limitado a rutas del actor no lo detectaba.

**Solución:** añadir al grupo el effect XML y los cuatro archivos del programa
GLSL. El driver también considera esos nombres parte de la frontera fatal.

**Lección:** el cierre de un asset renderizable incluye el pipeline que lo
consume. «No falta el archivo del actor» no equivale a «el actor puede emitir
píxeles».

## P4. La primera captura ocurría antes de estabilizar la carga

**Síntoma:** la evidencia se tomaba 1,2 segundos después del primer frame,
cuando el loader todavía procesaba modelos/texturas.

**Causa raíz:** «primer frame presentado» solo prueba swap chain y terreno; no
es una barrera de recursos del `ObjectManager`.

**Solución:** capturar después del hito determinista `Turn 50 done`, más una
espera corta, y guardar el log exacto de foco en el JSON.

**Lección:** una prueba visual asíncrona necesita una barrera observable y
repetible, no un timeout contado desde el evento equivocado.

## P5. Gaia podía quedar fuera del LOS del jugador observado

**Síntoma potencial:** `CCmpUnitRenderer` filtra unidades ocultas para el
`GetViewedPlayerID()` actual; el primer pasto no tiene por qué caer dentro del
LOS inicial del jugador 1.

**Solución:** usar `INVALID_PLAYER` (observador) en el replay visual. Es estado
de presentación y revela el mapa sin tocar la simulación sincronizada.

**Lección:** para un oráculo visual de una entidad Gaia hay que controlar LOS,
además de posición y cámara.

## P6. El visual 501 lanzaba un entero crudo justo después de abrir el replay

**Síntoma:** Node imprimía el JS glue y un puntero de excepción numérico tras
`Loading replay: verify2_commands.txt`; no llegaba a generar el mapa.

**Causa raíz:** el manifiesto HTTP del Spike 20 fue medido con Mainland. El
árbol servible sí contenía `anatolian_plateau.js`, pero el perfil replay no lo
copiaba a MEMFS.

**Solución:** declarar explícitamente `anatolian_plateau.{js,json}` como
soporte de los replays congelados. El delta pasó de 2.557 a 2.559 archivos y
el visual terminó 501/501.

**Lección:** una traza dinámica es evidencia de una escena, no cobertura de
todos los oráculos. Los entry points de pruebas independientes deben figurar
como raíces explícitas.

## P7. Ejecutar las dos puertas visuales a la vez dio un falso rojo

**Síntoma:** la corrida visual 501 abortó mientras 200, headless 200 y
headless 501 corrían en paralelo.

**Causa raíz:** cada módulo reserva cientos de MiB y la ejecución conjunta
agotó recursos del host. No hubo mismatch ni turno divergente.

**Solución:** ejecutar los dos visuales en serie; después de cerrar el entry
point ausente, 501/501 terminó normalmente.

**Lección:** paralelizar tests pesados no reduce tiempo si compiten por el
recurso que están dimensionando. Separar fallo de infraestructura de fallo del
oráculo.

## P8. El build headless habría reutilizado `Game.o` antiguo

**Síntoma:** `build_engine.sh` indicaba build incremental, pero decide solo por
existencia de `.o` y no por dependencias/timestamps.

**Solución:** mover `wasm-libs/obj-full/ps_Game.o` a `/tmp` antes del build. El
script recompiló `Game.cpp`, enlazó y ambas puertas quedaron verdes.

**Lección:** en este build manual, verificar código nuevo exige invalidar de
forma exacta los objetos afectados; un verde con objeto stale no es evidencia.

## P9. El link nativo encontró objetos WASM dentro del workspace gcc

**Síntoma:** primero `liblobby.a: file format not recognized`; después,
undefined de `NetServer`/`NetFileTransfer` al enlazar el binario nativo.

**Causa raíz:** cinco objetos históricos de `obj/lobby_Release` y
`obj/network_Release` eran WebAssembly dentro del workspace nativo. Make no
detecta un cambio de toolchain por sí solo y los archives quedaron mixtos.

**Solución:** identificar con `file`, respaldar solo esos cinco `.o` y los dos
archives en `/tmp`, y reconstruirlos con gcc. `Game.cpp` compiló y el enlace
nativo terminó exit 0.

**Lección:** ante `file format not recognized` en un archive, inspeccionar sus
miembros antes de atribuirlo al cambio fuente o regenerar todo el entorno.

## Reservas conocidas, no fallos del GO

- La escena registra 31 actores ausentes del resto del replay. El cierre del
  pasto tiene cero errores; ampliar el catálogo queda para perfiles futuros.
- El actor elegido es estático: este spike no demuestra animación, skeleton o
  skinning.
- El frame aún lo coordina `main_wasm_visual.cpp`; `game_view_handler` y los
  comandos humanos siguen fuera de alcance.
