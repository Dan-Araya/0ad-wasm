# Bitácora de pantalla completa

## La franja reducía la altura del canvas

La cuadrícula de la página reservaba una fila para el control. Al
entrar en pantalla completa, el contenedor seguía incluyendo esa
fila y el botón. Con el canvas anclado a los cuatro bordes y el botón
posicionado encima, el tamaño del lienzo queda ligado al área visible.

## El estado de carga no identifica el menú

El mismo estado se usaba después de cargar el menú o la partida.
La entrada WASM visual ahora comunica si la página activa es
`page_pregame.xml` tras actualizar la GUI. El HTML combina esa señal
con el estado de carga y con los eventos de pantalla completa.

## F11 comparte una tecla con el perfilador

La configuración del juego asocia F11 a `profile.toggle`. Un listener
en fase de captura detiene la propagación a SDL y conserva la acción
predeterminada de Chrome. Esc sólo se intercepta cuando la página
tiene activo su propio modo de pantalla completa.

## SDL consumía Tab en el menú

En la primera pasada con Chrome, el juego registró `tab.next` y el botón
quedó sin foco. El listener en captura deja que Chrome procese Tab
mientras el botón está disponible. También entrega a Chrome la
activación del botón enfocado. Durante la partida, Tab vuelve a SDL.

## El escritorio XWayland no entregaba F11 sintético

En la sesión de escritorio del equipo, Chrome no reaccionó a F11
enviado por XTEST, incluso en una pestaña vacía. La misma comprobación
en un escritorio X11 aislado cambió la ventana de Chrome a pantalla
completa y de vuelta. Ese escritorio permite repetir la prueba de F11
en el nivel del navegador.
