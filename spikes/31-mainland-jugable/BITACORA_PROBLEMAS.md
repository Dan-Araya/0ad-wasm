# Bitácora — Mainland Tiny desde la interfaz

## La simulación arrancaba con entidades invisibles

En `9034207` la sesión abrió desde el menú y permitió seleccionar a la
trabajadora del Spike 25. El navegador registró `Cannot find actor` para
`structures/iberians/civic_center.xml` y
`units/iberians/infantry_swordsman_b.xml`. Para recursos como las gallinas,
las bayas y los robles, el XML ya estaba presente. Fallaban mallas como
`skeletal/chicken.dae`, `gaia/oak_tree_a.dae` y
`gaia/oak_tree_a_small.dae`. El árbol de HTTP tenía que incluir los PMD de
las mallas y los PSA de las animaciones. Copiar un DAE a la precarga no
genera su caché en este build.

El generador sigue desde los actores del escenario los props, variantes,
mallas, animaciones, materiales y texturas. Incluye las variantes de Etxe y
su `FoundationActor` para que el mismo flujo sirva el preview, los
cimientos y la casa acabada aunque cambie la semilla del actor.

## Los modelos destaparon faltantes del panel y de la escena

Con los modelos ya visibles, el clic en las bayas y el roble mostraba un
retrato magenta. Al seleccionar al espadachín, el panel de formaciones
intentaba traducir un nombre inexistente tras fallar la carga de
`special/formations/null.xml`. Las marcas de las construcciones también
abrían `shaders/effects/terrain_decal.xml`, ausente en la primera corrida.
La revisión final incluye los retratos observados, los XML e iconos de las
formaciones de las unidades iniciales y los programas GLSL que pide el
decal. Su error de renderer llegaba a repetirse en cada fotograma.

## Git LFS

Algunos DAE y texturas seguían siendo punteros. Se recuperaron los objetos
disponibles de un segundo checkout con el mismo SHA-256. Para los restantes
se hizo un fetch selectivo por ruta al upstream. Los objetos se convirtieron
con el empaquetador nativo del repo y se regeneró el índice HTTP.

## Regresiones headless

La primera tanda secuencial quedó detenida al iniciar el tercer replay,
después de generar el mapa. Los dos primeros ya habían dado 200/200 y
501/501. Los dos replays cortos se volvieron a ejecutar en procesos nuevos
y dieron 60/60 cada uno. Las cuatro pruebas usaron el binario headless
existente y los goldens congelados.

## Señales al enviar refuerzos

Faltaban `special/target_marker.xml` y `special/rallypoints/iber.xml` al
dar órdenes y fijar un punto de reunión. Se añadieron las plantillas,
los actores de los dos marcadores y los iconos de costes que abrió el
panel de entrenamiento. Las órdenes ya llegaban a la simulación en la
corrida anterior, pero faltaban las señales visuales de destino.

Se siguieron observando errores de arte fuera de los objetivos medidos,
por ejemplo mallas de algunos minerales y arbustos decorativos, y el
actor de la torre de madera gala. El cierre prioriza las entidades y los
controles utilizados en las pruebas. Quedan diferencias visuales en las
superficies de algunos decals del terreno.

## Preparar el arte del cierre por conquista

En el asalto final, el navegador pidió `decay|rubble/rubble_stone_2x2`
al destruir la Etxe. El template ausente hizo que
`Health.CreateDeathSpawnedEntity` obtuviera `cmpSpawnedPosition is null`.
El aviso automático de derrota y el resumen llegaron a abrirse. En el
paso a observador faltaron la señal del minimapa y el fondo del icono de
Gaia. En las filas del resumen quedaron en magenta `defeat.png` y
`victory.png`. [Log de la corrida](cierre-navegador.txt)

El índice `27db7235cc433b23` incluye las plantillas de escombros de la
Etxe y los dos centros cívicos, el filtro `decay`, sus actores y sus
cachés. También incluye las texturas del resultado y del modo observador.
