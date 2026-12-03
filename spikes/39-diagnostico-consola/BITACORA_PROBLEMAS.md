# Bitácora del diagnóstico en Chrome

## El arnés leía el panel eliminado

El arnés gráfico extraía la ruta de `commands.txt` del panel HTML.
Ahora toma el mismo mensaje `FILES| Replay written to …` de los eventos
de consola de Chrome y conserva la lectura del replay desde MEMFS.

## El SDK necesita una caché escribible

En el entorno aislado, el primer enlace headless falló al crear un
archivo de bloqueo en la caché del SDK. `emsdk_env.sh` había retirado el
valor de `EM_CACHE` heredado. Se volvió a ejecutar el build con
`EM_CACHE` apuntando a la caché del workspace después de cargar
`emsdk_env.sh`. Si la caché del SDK es de solo lectura, hay que
restablecer la ruta después de que el SDK se inicialice.

## El servidor abrió una copia en construcción

El primer intento de Chrome abrió el HTML heredado mientras aún se
copiaban los assets. La traza registró HTTP 404 y el SHA-256 del WASM de
referencia. Se interrumpió ese intento y se comparó el WASM de la copia
terminada con el reenlace antes de volver a abrir Chrome. El empaquetador
arma el árbol en un directorio temporal y publica el destino al final.

## El escenario frío agotó el tiempo de espera

La corrida con el perfil de red limitado mostró el contador de descarga
y agotó el tiempo de espera del arnés antes del primer cuadro. El
intento de reutilizar ese perfil quedó esperando la preparación local.
La prueba del 503 se reinició con un perfil limpio y sin limitación
artificial de red. El arnés registró el 503 de ICU, capturó el botón
**Reintentar** y pulsó el botón en Chrome.

## SDL redondeó el tamaño interno del lienzo en Chrome

Con el factor de escala de pantalla del arnés, SDL informó un búfer de
1023 × 767 y la prueba se detuvo después de verificar la primera orden
tras el reintento. Chrome también devolvió un tamaño CSS fraccionario
de 1023,98 × 767,988. El arnés verifica el tamaño CSS redondeado al
píxel, que coincide con los 1024 × 768 fijados por el HTML.
