# Bitácora de entrega HTTP

| Síntoma | Causa comprobada | Resolución y lección |
|---|---|---|
| La ejecución inicial carecía de acceso a sockets y a `/dev/dri`. | El entorno de ejecución restringido rechazó la creación del socket y ocultó los dispositivos de render. | La corrida autorizada usó loopback y Chrome gráfico en la sesión local. El WebGL del lienzo registró la Intel UHD física. |
| El primer intento se detuvo justo después de aceptar la recolección. | La línea de consola usa `"action":"gather"` y el replay usa `"type":"gather"`. El arnés comprobó la clave del replay en la consola. | Validar las dos señales con su propio formato. Repetir el par con un perfil nuevo para conservar la condición fría. |
| Una ejecución se detuvo en la segunda visita cuando cargaba la partida. | El proceso de pruebas alcanzó el límite de ejecución de cinco minutos. La primera visita había completado la exploración y la segunda ya había revalidado las cuatro entradas. | Separar las dos ejecuciones. Reiniciar el servidor en el mismo puerto con la misma copia y conservar el perfil de Chrome para la segunda visita. |
| El log HTTP frío tenía varias líneas con dos objetos JSON consecutivos. | Dos hilos escribieron el objeto y el salto de línea entrelazados. | Se recuperaron todos los objetos en orden con el decodificador JSON. Los 6.967 estados recuperados coincidieron con CDP. Un bloqueo por registro evita la intercalación en futuras corridas. |
| Chrome pidió `/favicon.ico` y recibió 404. | El paquete carece de favicon en la raíz. | Registrar la petición auxiliar y conservar el paquete intacto. Revisar los fallos del índice y del arte por separado. |
| Sigue pendiente localizar el magenta reportado sobre el terreno. | La comparación previa reprodujo magenta de interfaz y dejó sin identificar el encuadre, turno y zona de terreno del reporte. | Archivar las vistas comparables, los recuentos y la cobertura. [Comparación](evidencia/terreno/RESUMEN.md) |
