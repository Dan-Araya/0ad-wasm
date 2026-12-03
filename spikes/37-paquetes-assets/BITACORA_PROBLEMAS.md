# Bitácora de Spike 37

## Acceso a Chrome gráfico y GPU

El shell aislado ocultaba `/dev/dri` y Chrome abortó al configurar el
socket de Crashpad. Se ejecutó el arnés local desde la sesión gráfica
con acceso al render node. Chrome y el lienzo identificaron la GPU física
Intel. Repetir esa comprobación al cambiar de entorno.

## Presión de E/S

El primer control desde el árbol original en disco tardó 73 s en
recibir el WASM y más de 86 s en recibir el índice. Los procesos
esperaban E/S del dispositivo y el control se detuvo durante la carga.
Se reutilizó la copia verificada en tmpfs de Spike 36, cotejando índice y
JavaScript con los SHA-256 esperados. Los perfiles, el candidato y las
trazas de la comparación también se pusieron en tmpfs. El control en
disco se excluyó de los pares.

## Tamaño de DDS

El límite inicial de 4 MiB rechazó varias DDS de terreno. El inventario
dio 5.592.560 bytes para los cuerpos individuales mayores. El límite
se ajustó a 6 MiB, que permite agrupar sin dividir una ruta entre dos
respuestas. La memoria de trabajo queda acotada por ese límite y por la
concurrencia.

## Bloqueo del controlador tras abrir la sesión

La segunda visita fría del candidato dejó el arnés Node en estado
`D` (`blk_mq_get_tag`) después de la marca de sesión activa. El
gesto de recolección se emitió más de cuatro minutos después. Se
guardaron la traza y los tiempos. Las visitas posteriores muestrean
`/proc` de forma asíncrona para que el lector de PSS pueda esperar
al kernel sin bloquear los clics ni la recepción de CDP. Se añadió
otro par en orden inverso para volver a medir el tiempo total.

## Animación del menú tras la conquista

En la primera partida el modo observador quedó accesible tras
**Stay**. Al abrir **Menu**, la primera posición informada de
**Summary** tenía `y=-1` durante la animación. El clic no llegó al
botón y el arnés agotó la espera. Las capturas de observador y el
replay quedaron guardados. El arnés actualizado espera
`x=941, y=146`, la posición que informó el propio motor al acabar
la animación, antes de pulsar.
