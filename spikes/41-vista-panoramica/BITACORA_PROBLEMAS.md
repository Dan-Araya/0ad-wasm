# Bitácora de la vista panorámica

## El fondo dejaba franjas laterales

La prueba del Spike 40 conservaba un framebuffer de 1024 × 768 y
encajaba un rectángulo CSS de 4:3 en el área disponible. Una pantalla
más ancha añadía espacio a ambos lados del rectángulo. El navegador
ahora mide la caja del canvas al iniciar el motor y la vuelve a medir
en su bucle visual. `CVideoMode::ResizeWindow` aplica el cambio a SDL
y actualiza swap chain, renderer, GUI, consola y proyección de la
cámara. La bandera SDL de redimensionado automático sigue desactivada
en Emscripten para que el framebuffer y el motor cambien juntos.

## Una ventana pequeña necesita reducir la GUI

Los paneles de selección y el minimapa del mod público usan un ancho
lógico mínimo de 1024 píxeles. El motor limita su escala efectiva
según los 1024 × 768 de referencia. Aplica el mismo factor horizontal
y vertical, y recupera la escala configurada cuando cabe. El recurso
visual y el punto de interacción pasan por ese mismo factor en la
GUI. La cámara y la selección de entidades usan el píxel de SDL.

## El puntero puede quedarse quieto mientras cambia el lienzo

El Spike 40 ya enviaba un movimiento a SDL antes de cada botón y de
la rueda para actualizar su posición. El bucle aplica la nueva
resolución tras despachar los eventos encolados con el tamaño
anterior, antes de dibujar el siguiente frame. El recorrido comprueba
un clic sin movimiento previo tras salir con Esc.

## Chrome necesita acceso al escritorio gráfico

El primer arranque desde el sandbox de comandos se detuvo en
Crashpad con `setsockopt: Operation not permitted`. El arnés se
ejecutó con acceso al escritorio, un perfil temporal y DevTools en
localhost. La emulación de foco se desactiva antes de la prueba de
pantalla completa para que Chrome amplíe la ventana real.

## Chrome informa medidas CSS fraccionarias

Con el factor de dispositivo del arnés, Chrome informó 1708,75 píxeles
CSS de ancho para el canvas y enteros distintos para la ventana y la
pantalla. La prueba verifica la caja completa con un margen de un
píxel en esas medidas y exige que el framebuffer y WebGL coincidan
exactamente con la caja CSS redondeada.

Al apuntar, el arnés observa el píxel de SDL. El primer punto detectado
en las bayas estaba en el borde de su silueta y el redondeo del puntero
lo desplazó al terreno. El arnés busca ahora un punto interior para
la recolección y comprueba el tipo de orden en el replay.

El contenedor de recursos del HUD empieza
tres píxeles lógicos fuera del canvas por diseño del mod. La prueba
mide los contadores visibles de recursos y población.
