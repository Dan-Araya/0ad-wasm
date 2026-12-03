# Bitácora de arte de Mainland Tiny

## Modelos, acantilados y retratos ausentes

La alfa arranca en Chrome gráfico con Intel UHD. Al cargar la
partida registra errores en mallas de minas y arbustos. Al mover
la cámara hacia el centro solicita las normales y el especular
de dos acantilados. `temperate_cliff_02.xml` referencia sus mapas
auxiliares bajo `alpine_arctic`. Los nombres de bioma por sí solos
no bastan para armar el paquete. El generador recorre los XML de
terreno y sus materiales antes de crear el índice HTTP.

La validación de Spike 33 identificó el retrato del ciervo y
registró la ausencia de `art/textures/ui/session/minimap-idle-disabled.png`
al finalizar por conquista. Ese sprite desactivado abarca el
cuadrante inferior derecho del minimapa. La revisión de ambos
casos usa las capturas de una sesión de diagnóstico y las rutas
del índice.

## Reproducción visual de comandos grabados

La copia de reproducción montó el replay y registró 25 entradas
de terreno. No llegó a emitir `CGameView scene and ObjectManager active`
antes de agotar el tiempo del arnés. El último mensaje fue
`SPIKE: 25 terrain texture entries loaded`. Se conservó ese log.
La reproducción interactiva desde el menú sí llegó al mapa.
Para la comparación de cámaras se usa una sesión iniciada desde
el menú y se consultan los turnos y capturas del replay histórico.
Un reintento con foco emulado llegó a restaurar los montajes y
no presentó la escena dentro de 180 s.

## Git LFS

El checkout tenía punteros para 1.373 objetos del cierre preliminar.
El usuario autorizó una descarga selectiva. Se descargaron en
lotes de hasta 150 rutas y el generador valida los OID antes de
convertir los assets.

## Arranque de copias de diagnóstico

Un intento de Chrome entró mientras aún se copiaba el paquete y
recibió HTTP 404. Se relanza después de completar la copia. En
otro intento el arnés no obtuvo el cuerpo de la primera respuesta
de DevTools para el índice. El arnés actualizado verifica
por SHA-256 una respuesta HTTP del índice después de que el
motor inicia.

## Entrada de menú bajo carga

El primer arranque del candidato mostró el menú, pero el arnés
envió el clic de Single-player antes de que la bienvenida saliera
de la pila de páginas. La captura del menú mostró el submenú
cerrado y la espera de Matches agotó su plazo. El arnés espera a
que la pila quede en una página antes de continuar.

## Fondos, aros de selección y consejos de carga

La inspección con SwiftShader mostró magenta en la franja de
nombre del propietario al seleccionar el centro cívico galo.
La consola señaló `art/textures/ui/session/panel_phase_emblems_hidden.png`.
También registró `128x256/ellipse{,_mask}.png` al seleccionar
el ciervo y `256x256/star{,_mask}.png` al seleccionar el centro.
El cierre sigue ahora las texturas de selección, auras y líneas
de reunión declaradas por las plantillas. Incluye el fondo oculto
y las imágenes de consejos que la pantalla puede sortear al
cargar una partida local. El primer consejo con error durante
esta inspección fue `art/textures/ui/tips/town_bell.png`.

## Chrome sin ventana

El primer intento sin ventana con ANGLE predeterminado falló en
`SDL_GL_CreateContext` con `EGL_BAD_MATCH`. El motor pasó al
backend Dummy, que no permitía inspeccionar el arte. El reintento
usó WebGL 2 con SwiftShader. El arranque en frío en gráfico se
midió por separado con la Intel UHD física.

## Material de agua y marcador de molino

La galería registró un error real de compilación en
`shaders/glsl/model_water.fs` al mostrar el grupo de edificios
galos del turno 161. GLSL ES en este backend rechaza el sufijo
`f` de `150.0f`. El shader conserva el exponente 150 y usa
`150.0` en la rama GLES. La rama de escritorio conserva el
literal original. El paquete actualiza el shader ya indexado.

El molino rotatorio galo mostró ausente
`art/textures/ui/session/icons/minimap/other.png`. El inventario
sigue ahora `Minimap/Icon` en las plantillas. Se retiró del
arnés el cimiento artificial del molino. La composición del
molino con `foundation` falla la validación de `Health/Max`.
El molino acabado se instanció en la galería.

El reintento de las dos vistas en SwiftShader cargó los seis
edificios sin los errores registrados. Su consola y sus capturas
están en `evidencia/foco/`.

## Cámara y foco durante la partida

Una corrida en Intel hizo la Etxe y envió al Ezpatari hacia los
galos. Después de capturar el combate en el turno 406, el replay
quedó en 437 mientras `document.hasFocus()` devolvía falso. Se
añadieron la emulación de foco y los parámetros de Chrome contra
la suspensión en segundo plano. En otro intento, el puntero
quedó junto al borde al pulsar Start y la cámara siguió
desplazándose después de cargar el mapa. El arnés mueve el
puntero al interior del lienzo antes de que se active la sesión
y toma del motor la proyección de la primera unidad.
