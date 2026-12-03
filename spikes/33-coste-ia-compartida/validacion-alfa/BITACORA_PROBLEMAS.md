# Bitácora de validación

## Primera corrida interrumpida

Antes de la ventana avanzada, Chrome seguía visible pero el
documento había perdido el foco y el replay se quedó en el turno
2.689. Se devolvió la pestaña al primer plano con `Page.bringToFront`.
La interfaz seguía dibujando y aceptó un clic para centrar la base,
pero el replay siguió en 2.689. Luego se perdió la conexión de DevTools
y el proceso de ejecución terminó con estado 143. El registro de
Chrome deja la causa del cierre indeterminada. Se guardaron un
replay parcial y la captura del último estado. El reintento arrancó
desde el mismo paquete con un perfil nuevo y un servicio de usuario
temporal que conserva el proceso hasta que termina el arnés.
[Logs, captura y replay parcial](evidencia/intento-interrumpido/)

## Órdenes manuales adicionales

Después de la baja de la primera corrida, el usuario dio órdenes
adicionales desde la GUI. Quedaron en el replay parcial. Al
seleccionar un ciervo apareció un retrato magenta y la consola
identificó el recurso ausente `fauna_deer.png`. El panel mostró
el nombre del ciervo y su reserva de alimento.
Replay parcial · Captura

## Arte ausente y advertencias gráficas

El reintento registró mallas de minas y arbustos, texturas de
acantilados y actores de edificios y unidades galas ausentes, junto
con advertencias `INVALID_ENUM` de WebGL. En el estado de observador,
el minimapa mostró magenta en la esquina inferior derecha. La
recolección de bayas y madera, la selección de la Etxe, el combate y
las acciones del resumen funcionaron. El recorrido no probó la
recolección en las minas afectadas.
Consola · Resultado y minimapa

## Serialización completa en turnos avanzados

Sigue pendiente la excepción conocida de Petra al serializar
`AttackPlan` en el turno 5.880. El Spike 33 la reprodujo tanto
con la alfa anterior como con el módulo optimizado. Esta
validación usa la partida gráfica y las pruebas de equivalencia
ya registradas para el mismo paquete.
[Contraste tardío](../evidencia/contraste-tardio/)
