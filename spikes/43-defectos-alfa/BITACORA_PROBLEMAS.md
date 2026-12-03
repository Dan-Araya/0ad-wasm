# Bitácora de la alfa de Mainland Tiny

## Apertura de las páginas de civilización

El clic sobre **Iberians** pausó la simulación. La consola de referencia
registró que `gui/page_structree.xml` faltaba en el VFS. El cargador
colocaba la página hija en la pila antes de leer el XML y regresaba de
forma temprana si la lectura fallaba. Esa página quedaba encima de la
sesión sin una promesa de cierre y la continuación de `CivIcon` tampoco
podía reanudar el juego.

Se incluyen `page_structree.xml`, `page_civinfo.xml`,
`page_viewer.xml` y las dependencias de GUI, plantillas y retratos de
íberos y galos. En WASM, un XML de página que falla al cargar queda
asociado a una promesa rechazada. La pila elimina la página y restituye
el foco. Las páginas de referencia también propagan los errores de
inicialización mediante su promesa. `CivIcon` reanuda en `finally` y
mantiene la selección del último diálogo cuyo cierre devolvió sus datos.

## Sangre y huellas de terreno

El cadáver de gallina referencia `props/units/blood_01.xml`, que elige
entre 11 DDS en `art/textures/skins/props/`. El centro cívico usa
`props/structures/decals/dirt_8x8.xml`. El actor `plot_field_temp.xml`
incluye las variantes templadas de `field_temperate*5x5.xml`. El cimiento
usa `plot_field_found.xml` y su difuso `structural/plot_field_found.dds`.
Los DDS de la alfa
conservan texeles transparentes y opacos. El efecto `terrain_decal`
aplica `src_alpha` y `one_minus_src_alpha` y sus archivos coinciden con
los del motor de partida.

La malla del decal cubre baldosas de terreno enteras, incluso donde sus
UV quedan fuera de la huella. El sampler del difuso pide
`GL_CLAMP_TO_BORDER` con un borde transparente. El nativo admite el
parámetro. En WebGL Chrome registró `INVALID_ENUM` al aplicarlo y quedó
el modo de repetición, que vuelve a mostrar la textura en partes de las
baldosas exteriores.

WASM usa `CLAMP_TO_EDGE` y el fragment shader da alfa cero a los UV
exteriores. Conserva el alfa de la textura dentro del rectángulo del
decal y los archivos de sangre, cultivo y pavimento. La ruta nativa
sigue usando su sampler de borde transparente.

## Magenta de la interfaz

La textura `art/textures/ui/session/icons/production.png` se pide al
activarse una cola. `art/textures/ui/session/portraits/emblems/states/hover.png`
se pide cuando el puntero entra en el icono de civilización. La sonda
registró ambos fallos de caché y `CCacheLoader` registró la ruta de cada
textura. Los dos DDS se generan desde los objetos LFS upstream.

La cantera 166 y la mina 165 ya tenían retratos y contadores en el
paquete. Se comparan con el cursor fuera del emblema para comprobar
por separado el estado de sus paneles. La selección múltiple de
constructoras descubrió también la ausencia de `session/icons/groups.png`.
Se incluyó su DDS para el indicador de grupos del panel de selección.

## Entorno de prueba

El enlace headless requería una caché de Emscripten escribible. Se usó
la caché del SDK para el enlace. Una recompilación también produjo el
stub BSD `lib_dir_watch.o`, que duplicaba dos símbolos de `edir_watch.cpp`.
El filtro de enlace conserva la implementación de Emscripten. Se
volvieron a ejecutar las puertas sobre el binario enlazado con ese filtro.

La primera corrida nativa quedó en la pantalla de carga al 100 % después
de que el motor registrara el inicio de partida. La copia de diagnóstico
abrió la sesión directamente y ocultó el fondo de carga. Así se comparó
el renderizador OpenGL con los mismos DDS de archivo y el mismo mapa.
