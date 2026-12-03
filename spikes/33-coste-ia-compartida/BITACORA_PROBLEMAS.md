# Bitácora del desglose de IA compartida

## Estados intermedios observables en las colecciones

Agrupar las reevaluaciones después de aplicar todos los deltas alteró
la pertenencia de dos colecciones construidas con filtros reales. Una
colección congelada recuerda una baja intermedia y algunos filtros
leen propiedades que no disparan una reevaluación por sí solas. La prueba
de pertenencia detecta las diferencias que no aparecieron en los
replays cortos. Se descartó el agrupamiento. [Prueba reproducible](estados-intermedios.mjs)

## Acceso al escritorio y foco de Chrome

El entorno aislado no exponía `/dev/dri`. La ejecución local autorizada
dio acceso a `renderD128` y el lienzo confirmó el renderer físico.
La referencia se detuvo a 2× al quedar detrás de la instancia de
diagnóstico por `pauseonfocusloss`. Se devolvió el foco tras cerrar el
diagnóstico, antes de la ventana avanzada. Las dos partidas se miden en
primer plano y las ventanas quedan separadas. La pausa intermedia se
tuvo en cuenta al reproducir la corrida y auditar su visibilidad.

## Prueba de procedencia del JS

La primera acción de verificación expandió accidentalmente una plantilla
JavaScript al generar la entrada del arnés desde Bash. Se cerró esa
instancia antes de medir. La repetición de diagnóstico confirmó el
marcador de ejecución, el contenido de Cache Storage y el archivo
montado. El arnés de comparación registra la lectura del módulo por el
VFS durante el arranque y quita el observador antes de muestrear.

## Atributo de los archivos de audio del preload

Dos filas del inventario Emscripten llevan el atributo `audio:1`.
El primer parser se saltó esas filas y las regresiones iniciales aun
así pasaron. Se amplió el parser para copiar todos los atributos,
comprobar la cobertura completa del preload y rechazar huecos. Se
repitieron las cuatro verificaciones de ambas variantes con ese
reempaquetado y se archivaron sus nuevos logs.

## Gesto inicial en la partida candidata

Durante el primer arranque de la variante de mapas, el clic inicial
careció de confirmación de selección y el gesto de bayas expiró. Se
reutilizó el punto original y se añadió una espera de confirmación con
un reintento en el centro proyectado de la misma trabajadora. El
destino y el tipo de orden se conservan.

## Serialización del replay largo

Se intentó añadir hashes completos al replay histórico de más de
6.000 turnos. Tanto la base como la variante alcanzaron el turno 5.880
y fallaron al serializar `AttackPlan.targetPos` sin valor. El
lanzamiento `clone(this.targetPos)` llega a `deepcopy`, que rechaza
`undefined`. El fallo es común al replay tardío y las cuatro
regresiones completas siguen pasando. Se ensayó el digest rápido
como comprobación adicional de posiciones, RNG e ID siguiente.
[Logs de ambos intentos](evidencia/contraste-tardio/)
