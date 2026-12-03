# Bitácora de arranque diferido

## Chrome dentro del sandbox

El intento inicial de copiar el paquete y lanzar Chrome terminó con
`Trace/breakpoint trap`. El sandbox tampoco exponía `/dev/dri`.
La ejecución local con acceso al escritorio confirmó Intel UHD física
(CML GT2, Mesa 25.0.7) en Chrome 158.0.8127.88. Spike 35 había usado
Chrome 153. La comparación vigente debe usar la misma versión de
Chrome en los dos paquetes.

## Primera referencia fría fuera del umbral del arnés

La primera visita al paquete de referencia en Chrome 158 alcanzó el
umbral de 420 s del arnés de Spike 35 sin presentar un frame. El servidor
había contestado 5.034 peticiones de assets. Se extendió el umbral a
900 s y se mantuvo el mismo perfil de red. La corrida parcial queda
fuera de la comparación.

## Dependencias anteriores a Start Game

La primera configuración del candidato llegó al menú, pero la
configuración quedó sin habilitar Start Game. Faltaron
`simulation/templates/template_player.xml` (herencia de las plantillas
de civilización) y `gui/maps/mapbrowser/MapBrowser.xml` (incluido por
la configuración). El gestor de terreno ya había intentado cargar
el mapa de mezcla `standard` durante la inicialización gráfica.
El preparador asigna esas dependencias al arranque. El grupo
`gamesetup` se complementa con archivos que el índice original
etiqueta como `replay` y `session-gui`.

## Variantes fuera de su grupo nominal

El grupo `pregame-backgrounds` solo contenía las cuatro capas de Kush.
Las de los otros tres fondos de la alfa estaban en `replay` y
`scene-art`. El preparador recorre los XML del menú, comprueba las
14 capas DDS y las asigna al arranque. `tipfiles.json` declara cinco
imágenes ausentes en la categoría multijugador, con peso cero para
la partida individual. El catálogo individual completo queda
disponible para la pantalla de carga.

## Promesa del reintento

El cargador incluido en el paquete se libera de la promesa pendiente
con `.finally()`. La promesa derivada repropaga el rechazo y puede
quedar sin consumidor aunque la interfaz capture el error de descarga.
El experimento libera la promesa con dos manejadores y presenta
**Reintentar**. Conserva las descargas que ya escribió a MEMFS.

## Variación después de la apertura de sesión

En la primera medición fría del candidato hubo una pausa de 44 s entre
la marca de sesión y una ráfaga de eventos DevTools. El recorrido
aceptó y grabó la orden prevista, pero ese intervalo aumentó la
medida total. Se repitió el par con perfiles nuevos y orden de
ejecución inverso. El observador añadió la marca de tiempo de Chrome
para los hitos principales. La captura adicional del diálogo de
progreso quedó reservada al ensayo de fallo.
