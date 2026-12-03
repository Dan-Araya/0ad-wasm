# Tirones de la alfa interna de 0 A.D. WASM

**La causa principal identificada es el trabajo de la IA en el hilo principal.**
Las pausas avanzadas largas se concentran en `CAIWorker::GetCommands`, con
dos ramas visibles. El `onUpdate` compartido produjo varios de los picos
más grandes y `HandleMessage` de Petra explicó otra familia de picos.
La traza de Chrome confirma que los peores bloqueos observados consumen
CPU en el callback principal.

Se sirvió la alfa interna original desde `index.html`. El wrapper era
`9396165b9b5843a595ddce9b194e8a2e2e223500` y el motor
`4a53ff2213a1200bd930f1cac98e21443327d5b3` en `wasm-port`. Chrome gráfico
153.0.8010.36 se abrió con su configuración de plataforma y GPU
predeterminada en una sesión Wayland. El lienzo confirmó WebGL 2 sobre
`ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL ES 3.2)`.
La revisión efectiva del índice fue
`27db7235cc433b2348f45d6954c4c5840677ed9a1c63f5b179fc489fb1153a6e`.
Los cuatro hashes HTTP y los goldens congelados coincidieron con la
referencia. Entorno y hashes · [Paquete](evidencia/paquete.sha256)

## Cadencia a 1×

| Ventana de 30 s | Turnos | rAF p99 / máximo (ms) | rAF ≥150 ms | Callbacks p99 / máximo (ms) | Callbacks ≥150 ms |
|---|---:|---:|---:|---:|---:|
| [Temprana base](evidencia/temprana/inicio-base.json) | 132–243 | 349,6 / 2.097,9 | 11 | 349,1 / 2.122,7 | 13 |
| [Temprana con CPU](evidencia/perfil/inicio-cpu.json) | 137–272 | 333,0 / 399,6 | 13 | 331,9 / 405,5 | 14 |
| [Avanzada base](evidencia/corrida/avanzada-base.json) | 5.882–6.012 | 266,4 / 449,5 | 25 | 274,8 / 446,7 | 28 |
| [Avanzada con CPU, contigua](evidencia/corrida/avanzada-cpu.json) | 6.017–6.140 | 316,3 / 815,8 | 25 | 316,1 / 814,4 | 26 |
| [Avanzada con CPU, repetición](evidencia/perfil/avanzada-cpu.json) | 5.880–6.016 | 233,1 / 366,3 | 18 | 230,3 / 367,4 | 18 |
| [Avanzada con CPU y traza](evidencia/perfil/avanzada-cpu-traza.json) | 6.023–6.147 | 299,6 / 682,6 | 24 | 301,5 / 675,2 | 27 |

Las ventanas conservaron la cámara en la base íbera, con Mainland Tiny,
semilla 42, Petra gala y victoria por conquista configurada. En la primera
corrida se aceleró a 2× en el turno 564 y se volvió a **Normal (1×)** en el
turno 5.800. En la repetición con CPU esos cambios fueron en los turnos
696 y 5.813. Los replays registran los turnos de las órdenes.
Log de acciones
· Velocidad y cámara
· Replay

El p99 de 266,4 ms y 25 intervalos rAF de al menos 150 ms de la nueva
referencia avanzada reproducen la cola de la prueba histórica, con 283,0
ms y 24 intervalos. Al activar el perfil CDP en la ventana contigua,
el p99 entre callbacks pasó de 274,8 a 316,1 ms y la cadencia de 32,0
a 27,7 callbacks/s. En la repetición que solapa los mismos turnos de
la referencia, el p99 fue de 230,3 ms y la cadencia de 33,2 callbacks/s.
Ambas comparaciones miden el cambio observado y están influidas por
la evolución de la partida y los turnos de las órdenes.
[Referencia histórica](../31-mainland-jugable/validacion-alfa/chrome-predeterminado/INFORME.md)

En la pareja temprana posterior al reenlace, el p99 entre callbacks
pasó de 349,1 a 331,9 ms y la cadencia observada de 22,2 a 26,2
callbacks/s. La ventana de base perdió el foco brevemente, con el
documento siempre visible, y los turnos de las órdenes variaron.
La variabilidad entre las dos corridas impide estimar con esa pareja
el coste aislado del muestreador.

Para atribuir cada pausa se usó la diferencia entre horas reales de
entrada a los callbacks. El timestamp de rAF se conserva para comparar
con el registro anterior. Por ejemplo, la pausa de 814,4 ms del turno
6.065 pertenece a un par de callbacks cuyos timestamps rAF difieren
33,3 ms. El salto de rAF aparece en el par siguiente. El perfil y la
traza se anclaron a `NavigationStart`. En la primera traza sus marcas
difieren de las marcas de callback en 0,073 y 0,159 ms.
[Guía de alineación](GUIA_REPRODUCIBILIDAD.md)

## Atribución

| Pausa entre callbacks | Turno | Evidencia |
|---:|---:|---|
| 814,4 ms | 6.065 | 679 de 757 muestras en el `onUpdate` compartido de IA. |
| 602,1 ms | 6.067 | 254 muestras en el `onUpdate` compartido y 224 en `HandleMessage` de Petra. |
| 367,3 ms | 6.059 | 239 muestras en `CAIPlayer::Run`, que invoca `HandleMessage` de Petra. |
| 367,4 ms | 5.905 | En la repetición, 258 de 340 muestras en el `onUpdate` compartido y 44 en la rama de assets. Aquí volvió a aparecer el aviso de la caballería gala. |
| 293,2 ms | 6.101 | 241 muestras en el resto de simulación. La pila contiene `CCmpPathfinder::SendRequestedPaths` y `VertexPathfinder::ComputeShortPath`. |
| 763,0 y 750,5 ms | 6.177 y 6.195 | En la traza, `FireAnimationFrame` tomó 754,2 y 744,5 ms de CPU del hilo principal. El evento más largo del proceso GPU fue de 15,8 y 13,5 ms de pared y el del compositor de 1,4 y 3,2 ms. |

En el perfil avanzado de los turnos 6.017–6.140, los 26 huecos reales de
al menos 150 ms contienen un turno cada uno. Las pilas más frecuentes
dentro de cada hueco fueron `HandleMessage` en 15, `onUpdate` compartido
en 10 y resto de simulación en uno. En la repetición temprana con
CPU, `onUpdate` tuvo la mayoría de muestras en 10 de 14 huecos
largos y Petra en uno. El turno 243 llegó a 405,5 ms con 275 muestras
en `onUpdate`. `CCmpAIManager::StartComputation` y
las ramas de copia de estado y mapas entraron en el perfil como
preparación de IA, con hasta seis muestras en un pico de esa ventana.
El renderer concentró cerca del 36 % de las muestras de la ventana
completa y quedó por detrás de simulación e IA en los intervalos largos
de esa captura. La traza confirma trabajo prolongado del hilo principal
en los 25 huecos largos de su propia ventana. El tiempo de las tareas
del proceso GPU es tiempo del proceso medido por Chrome.
Perfil avanzado
· Traza avanzada
· Perfil temprano

En la repetición avanzada, `onUpdate` y `HandleMessage` fueron las ramas
más muestreadas en nueve huecos largos cada una. Chrome registró cero
recursos HTTP y cero grupos tardíos del cargador en esa ventana.
Perfil avanzado de la repetición

La captura simultánea muestra ambos tipos de bloqueo en el mismo reloj.
En el turno 6.067, el hueco de 675,2 ms tuvo 544 muestras de Petra
y 663,9 ms de CPU en `FireAnimationFrame`. En el turno 6.081,
el hueco de 647,7 ms tuvo 522 muestras del `onUpdate` compartido
y 640,9 ms de CPU en ese callback. En esos dos huecos, cada tarea
observada de GPU duró menos de 20 ms y cada tarea de compositor
menos de 2 ms. Traza simultánea
· Análisis por intervalo

## Avisos y picos pendientes

El XML de la caballería gala existe en el motor y falta en el árbol
servido y en el índice. El motor busca el actor vía VFS y carga un
placeholder al fallar. En el turno 5.905, 42 de las 44 muestras de
assets estaban en `CLogger::WriteError` y la escritura de los avisos.
Las muestras de esa rama aparecen entre ~7 y ~56 ms desde el inicio
del hueco. El tramo muestreado de `onUpdate` va de ~79 a ~354 ms.
El aviso contribuyó al tirón reproducido y el componente compartido
de IA aportó la parte mayor. El máximo histórico de 549,5 ms queda
sin desglose individual: su log usa el reloj de recepción del arnés
y esa ventana carece de pilas y tiempos de entrada a callbacks.

En la nueva referencia avanzada, los avisos de fortaleza, cabra y
teatro quedaron dentro de huecos de 99,5, 112,2 y 104,2 ms. El mayor
hueco real de esa ventana, 446,7 ms en el turno 5.971, careció de aviso.
En la traza, el aviso de la oveja cayó en un hueco de 239,0 ms del turno
6.243, con ambos mensajes separados por 24,7 ms. Esa traza ve la tarea
del hilo principal y carece de pilas del motor para desglosarla.
[Muestras y eventos](evidencia/corrida/)

Quedan sin atribuir los tres intervalos de 361,0, 218,4 y 173,6 ms de
la repetición temprana con CPU, concentrados alrededor de los turnos
253–254. La mayoría de las muestras de V8 fueron `(idle)`. En la traza
temprana separada, los cuatro huecos de al menos 150 ms tuvieron una
tarea principal de animación con 193–327 ms de CPU. Para los tres
huecos del perfil haría falta una traza simultánea que conserve las
marcas de presentación y planificación. El hueco exploratorio de
4.859 ms, con el aviso de la granja y huecos de muestreo de hasta
1.883 ms, requiere una reproducción sin carga externa y una traza
del mismo intervalo. Traza temprana

En el control temprano quedaron también sin desglose dos huecos de
2.122,7 y 1.797,1 ms con turno marcado. Hubo otro de 1.501,0 ms sin
turno y con pérdida temporal de foco. Para estos tres faltan pilas y
una traza de la misma ventana.

## Primer cambio a probar

Probar reducir actualizaciones repetidas de colecciones en
`SharedScript.onUpdate`, conservando la pertenencia y el orden de
iteración. Primero mediría `ApplyEntitiesDelta`, `ApplyTemplatesDelta`
y `updateResourceMaps` en una variante de diagnóstico. Si el coste
se concentra en los deltas de entidades, probaría agrupar por entidad
y colección las actualizaciones provocadas por varios cambios de
propiedad en el mismo turno. El perfil actual ubica el intérprete de
SpiderMonkey bajo `onUpdate` y deja pendiente el desglose de esas
funciones JavaScript.

Para decidir si mejora, comparar el **p99 entre entradas a callbacks**
en ventanas avanzadas a 1× sin CPU profiler, con la misma base, el
mismo rango de turnos y órdenes equiparables. Mirar también el número
y exceso total de pausas de al menos 150 ms por 30 s y los turnos
avanzados en esa ventana. Repetir ambas condiciones y verificar los
cuatro replays de regresión antes de conservar el cambio.
[Comandos y artefactos](GUIA_REPRODUCIBILIDAD.md)
