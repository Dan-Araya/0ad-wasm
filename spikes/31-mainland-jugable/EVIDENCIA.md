# Evidencia de la partida

Wrapper `9034207` como base, motor `ba9c0d3d0a`, Chrome 153.0.8010.36
headless con SwiftShader, lienzo 1024×768. La cabecera `start` del replay
registra el tamaño 128, la semilla 42, el jugador íbero humano, Petra gala
y `VictoryConditions: ["conquest"]`.

Las capturas de la tabla se hicieron con el índice `2b65799d7d97e3c9`.
La revisión de la corrida de conquista `819f08a10f06ca18` añade iconos de la sesión,
los marcadores de órdenes y las dependencias de la casa, el almacén y
el establo galos. Contiene 843 archivos (74,58 MiB), verificados con
SHA-256, y se probó en un perfil limpio de Chrome con ANGLE/Vulkan.

El 28 de noviembre se repitieron los clics con esa revisión.
La comida subió de 300 a 330, la madera de 225 a 245 después del gasto
de la Etxe, y la casa seleccionada mostraba 800/800 y un límite de 25.
La población pasó de 9 a 8 al caer Ezpatari frente al centro rival.
Casa y entregas · Baja en combate

| Comprobación | Resultado observado |
|---|---|
| Selección de comida | Clic en el modelo, selección `[167]` y panel Berries con 200/200 de alimento. Captura |
| Selección de madera | Clic en el modelo, selección `[927]` y panel Oak con 200/200 de madera. Captura |
| Centro cívico | Clic en el modelo, selección `[150]` y panel Iltun. Captura |
| Órdenes y entrega | El replay contiene `gather` de 151 a las bayas y de 152 al roble. En la captura de la casa acabada, la comida pasó de 300 a 380 y la madera de 225 a 285 tras descontar los 75 del coste de la casa. |
| Etxe | Clic en el botón de construcción y en suelo libre. Se seleccionó el cimiento 968. Tras la orden de reparación de 156, un clic sobre la Etxe terminada seleccionó la entidad 1006 con 800/800. El límite subió de 20 a 25. Cimientos · Casa acabada |
| Espadachín y baja | Clic sobre Ezpatari 155, visible y con 100/100 de salud. Marchó hacia el centro galo por orden de minimapa, cayó allí y la población bajó de 9 a 8. La pestaña Units de las estadísticas de la partida registró 1 unidad de infantería perdida. Selección · Combate · Contador |

El [log de clics y selecciones](clics-navegador.txt) conserva las entidades
que eligió la interfaz. El registro de órdenes se extrajo del
MEMFS de Chrome durante la sesión. Incluye los turnos y los comandos
`gather`, `construct`, `walk` y `repair` emitidos desde la interfaz.
El [extracto base](errores-9034207.txt) conserva los errores de actor y
malla antes del cambio.

Las cuatro regresiones headless dieron `REGRESSION OK` con 200/200,
501/501, 60/60 y 60/60 hashes tras regenerar el índice de entrega.
[Resultados](regresiones.txt)

## Resultado de conquista

La primera corrida, con la revisión `affb2fbf6271a5f4`, llegó al aviso
automático **DEFEATED!** tras 22 minutos de tiempo de partida. Petra ganó
mientras la partida seguía activa. El perfil se cerró después de capturar
el aviso y antes de confirmar el resumen en esa corrida.
Derrota · Replay

La corrida iniciada el 28 de noviembre desde **Single-player → Matches**
volvió a llegar a **DEFEATED!** sin abandonar la partida ni desmantelar
la base. Petra ganó en el turno 7182, a los 23:56 de tiempo de juego.
El clic en **Quit and View Summary** abrió el resumen. Mostró los dos
jugadores, las pestañas de estadísticas y las puntuaciones 654 y 8058.
Derrota por conquista ·
Resumen abierto · Replay ·
[Log de cierre](cierre-navegador.txt)

La revisión de entrega `27db7235cc433b23` contiene 889 archivos (81,35 MiB)
en el grupo `mainland-art`. Una prueba corta en el navegador comprobó las
nuevas rutas en el VFS y demolió la Etxe y el centro íbero con los
controles de la sesión. Aparecieron los escombros y el límite de población
bajó de 25 a 20 y luego a 0. Al resignar en esa prueba auxiliar, el
resumen abrió con ambas insignias visibles. El log de esa prueba quedó
sin el error de escombros ni los errores de las texturas añadidas.
[VFS](vfs-cierre.json) · Escombros de la Etxe ·
Escombros del centro · Insignias
