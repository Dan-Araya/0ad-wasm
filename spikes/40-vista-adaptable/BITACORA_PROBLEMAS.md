# Bitácora de la vista adaptable

## SDL2 vinculaba las dimensiones CSS al framebuffer

SDL 2.32.0 para Emscripten detecta si CSS controla las dimensiones del
lienzo. Con `SDL_WINDOW_RESIZABLE`, usa esas dimensiones al crear la
ventana y vuelve a aplicarlas al framebuffer después de un evento
`resize`. La corrección en `CVideoMode` omite esa bandera bajo
`OS_EMSCRIPTEN`. El tamaño de la ventana SDL queda a cargo de la
configuración visual del motor, que ya fija 1024 × 768.

## La escala requiere usar la caja real del canvas

En Emscripten, `fillMouseEventData` convierte la posición del puntero
a coordenadas relativas al lienzo a partir de
`getBoundingClientRect()` del evento. El backend Emscripten de SDL2
mide la caja del lienzo y multiplica por `window->w / client_w` y
`window->h / client_h`. Guarda ese resultado como posición del ratón.
Los botones reutilizan la última posición que SDL recibió por
movimiento o entrada al lienzo.
Al cambiar la geometría bajo un puntero inmóvil, esa posición puede
pertenecer a la caja anterior. En la fase de captura, la página envía
a SDL las coordenadas del botón o de la rueda como movimiento
antes de que SDL procese el evento.

El Spike 26 reprodujo un desplazamiento al aparecer y desaparecer la
barra de desplazamiento. Aquí la vista está contenida en una cuadrícula
fija y el canvas se centra dentro de su área disponible. Leer su caja
justo antes del gesto permite comprobar la conversión sin compensaciones
fijas. El redondeo de la posición DOM puede representar hasta un par de
píxeles internos en una vista reducida. La validación conserva esa
tolerancia al apuntar y compara el destino exacto calculado a partir
del píxel que recibió SDL.

## Pantalla completa y carga

El botón pide pantalla completa para el contenedor del juego, que
incluye el botón de salida y la pantalla de carga. La interfaz lee
`document.fullscreenElement` en `fullscreenchange`. Esc también puede
llegar como evento de teclado al documento. Ese caso se gestiona antes
de que SDL procese el atajo del juego.

## El arnés avanzaba antes que el submenú

En la primera visita a Chrome, SDL recibió los píxeles esperados,
pero el arnés pulsó **Matches** mientras el submenú todavía se abría.
Se dejó un intervalo entre movimiento, pulsación y liberación, y
se dio tiempo al submenú antes de elegir **Matches**.

El primer ensayo de zoom envió la rueda al terreno mientras la última
posición que conocía SDL seguía en el minimapa. El arnés reproduce
ahora el movimiento hasta el terreno antes de girar la rueda y mide
el cambio de zoom por separado del desplazamiento del minimapa.

La emulación de foco de DevTools que activa el arnés compartido hizo
que Chrome pusiera el elemento en pantalla completa dentro de la
pestaña y conservara las dimensiones de la ventana. Se reprodujo con
un HTML mínimo que llamaba a `requestFullscreen()`. Al desactivar
`Emulation.setFocusEmulationEnabled`, Chrome amplió la ventana.
El recorrido exige tanto el cambio de estado como el tamaño de
pantalla completa en la ventana real.
