# Bitácora de problemas — Spike 23

## P1. El logger era un tipo incompleto en el entry point

**Síntoma:** la primera compilación falló al usar `GetDirectory()` y `Hash()`
sobre `IReplayLogger`.

**Causa raíz:** `Game.h` solo hace forward declaration del logger; hasta este
spike `main_wasm_visual.cpp` nunca llamaba sus métodos.

**Solución:** incluir `ps/Replay.h` explícitamente.

**Lección:** una referencia devuelta por API no vuelve completa la definición
del tipo; el consumidor de métodos debe incluir su contrato.

## P2. El sandbox impedía el lock de la caché de Emscripten

**Síntoma:** el objeto C++ compilaba, pero el enlace fallaba con `EROFS` al
crear `cache/symbol_lists/*.json.lock` bajo el emsdk.

**Causa raíz:** el workspace es escribible, la instalación compartida del
emsdk no lo es dentro del sandbox. `em++` escribe su caché incluso cuando el
contenido ya existe.

**Solución:** ejecutar el enlace con autorización para la caché externa; no
cambiar `EM_CACHE` ni duplicar artefactos a ciegas.

**Lección:** separar fallo fuente de fallo de entorno: la compilación había
terminado y el traceback señalaba exclusivamente el lock del linker.

## P3. Cambiar la composición de IAs creó falsos oráculos

**Síntoma:** una primera variante dejó al jugador 1 humano y a Petra en el 2.
WASM se reproducía 120/120 contra sí mismo, pero nativo divergía desde el
turno 29. Una segunda variante sin IAs divergía desde el turno 9.

**Causa operativa:** los goldens prueban los atributos Mainland concretos, no
todo posible subconjunto de jugadores/IA. Cambiar `PlayerData[].AI` cambió las
ramas sincronizadas y abrió un problema de determinismo distinto, anterior al
gesto. La causa interna exacta de esas variantes no se investigó porque no era
necesaria para probar el puente humano y ampliaba el alcance.

**Solución:** conservar byte por byte la configuración sincronizada Mainland
con sus dos Petra y añadir solo el comando humano. Ese escenario reproduce
60/60 en nativo y WASM.

**Lección:** un replay nuevo no es un oráculo por contener hashes. Primero debe
cruzar arquitecturas; cuando diverge antes de la feature, hay que revisar el
escenario antes de culpar al cambio bajo prueba.

## P4. `commands.txt` y el turno del manager usan etiquetas distintas

**Síntoma potencial:** el log dice publicación con turno actual 50 y ejecución
51, mientras el comando aparece bajo `turn 50` en el replay.

**Causa raíz:** `CTurnManager` incrementa `m_CurrentTurn` y llama
`Replay.Turn(m_CurrentTurn - 1, ...)`. El archivo etiqueta updates desde cero;
el estado del manager cuenta turnos ya ejecutados.

**Solución:** preservar ambos datos en la evidencia y exigir explícitamente
`CurrentTurn=50`, ejecución 51 y bloque replay 50.

**Lección:** “turno” no es una unidad suficiente sin nombrar su convención.

## P5. El perfil nativo terminaba en assertion pese a hashes válidos

**Síntoma:** el replay avanzaba, pero `Profiler2::SaveToFile` intentaba escribir
en una ruta de estado no permitida y asertaba al final.

**Causa raíz:** se pasaron `XDG_DATA_HOME`, cache y config, pero no
`XDG_STATE_HOME`; Profile2 usa esta cuarta raíz.

**Solución:** crear `/tmp/spike23-native-state/0ad/log` y pasar también
`XDG_STATE_HOME`.

**Lección:** un arnés aislado debe enumerar todas las raíces XDG que el motor
usa, no solo las de datos visibles.

## P6. Los dos targets WASM reciben assets por mecanismos distintos

**Síntoma:** el visual encontraba el replay tras regenerar el índice, pero el
headless canónico no podía abrirlo.

**Causa raíz:** el visual usa índice HTTP/árbol local; el headless conserva un
bundle `.data` generado por `build_engine.sh`.

**Solución:** añadir el replay como fuente externa versionada del índice y
como `--preload-file` explícito del build headless. No se alteraron ni
regeneraron los goldens.

**Lección:** un artefacto de prueba nuevo debe llegar a cada runtime por su
canal canónico; que ambos usen MEMFS no significa que compartan empaquetado.

## P7. El comando funciona aunque la unidad no sea visible

**Síntoma:** las capturas muestran terreno y el overlay de ausencias, pero no
el `support_civilian` seleccionado.

**Causa raíz:** el perfil del Spike 21 cierra solo `grass_soft_large`; el actor
de la unidad ibera forma parte de las 31 rutas aún ausentes.

**Decisión:** no ampliar catálogo/animación dentro del spike de turnos. El
movimiento se prueba por `ICmpPosition`, por el cambio de hash y por replay
cross-arch; la falta visual queda como reserva explícita.

**Lección:** separar capacidad sincronizada de cobertura visual permite que
cada gate responda una pregunta, siempre que la reserva sea visible y no se
presente como mínimo jugable.

## P8. El primer observable mezclaba movimiento anterior de Petra

**Síntoma:** con los dos Petra originales, el gate reportó 3,471 unidades
desde la posición inicial del mapa al primer turno posterior al comando. Ese
delta incluía órdenes de IA anteriores a la barrera.

**Causa raíz:** el probe conservaba la posición del turno 0 como origen del
observable, no la posición sincronizada al publicar en el turno 50.

**Solución:** leer `ICmpPosition` dentro del handler, justo antes de
`PostNetworkCommand`, y medir solo desde ese punto. La evidencia final registra
posición 50,544/251,207 al publicar y 1,656 unidades posteriores al turno 52,
en dirección al destino humano 54,6875/234,5000.

**Lección:** que un evento anteceda a un observable no demuestra causalidad si
el baseline incluye historia previa. El punto cero debe pertenecer a la misma
barrera de dominio que asigna el comando.
