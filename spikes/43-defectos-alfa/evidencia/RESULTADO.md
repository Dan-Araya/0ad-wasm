# Resultado de la prueba en Mainland Tiny

Chrome gráfico 158 con WebGL 2 sobre ANGLE e Intel UHD. Mainland Tiny,
semilla 42, íberos humanos y Petra gala. La cantera es la entidad 166,
la mina 165 y la gallina 172. El cultivo ocupa `(96, 232)`.

## Botón de civilización y tecnologías

**GO.** El clic inicial abre el árbol. El atajo **Alt+Shift+H** abre
el resumen. Las dos páginas se probaron con ambas civilizaciones.
Una apertura provocada con un XML ausente devolvió el foco a la sesión.
La trabajadora 151 recibió una orden de recolección con el botón
derecho después de cerrar los diálogos. El replay pasó del turno 205
al 227 y registró la orden en el 221.

| Caso | Captura |
|---|---|
| Clic en la alfa de referencia | [Apertura fallida](antes/civ-apertura-fallida.webp) |
| Árbol de estructuras | [Íberos](despues/civ-arbol-iber.webp), [galos](despues/civ-arbol-gaul.webp) |
| Resumen de civilización | [Íberos](despues/civ-resumen-iber.webp), [galos](despues/civ-resumen-gaul.webp) |
| Vuelta tras un error de apertura | [Sesión recuperada](despues/civ-sesion-recuperada.webp), [trabajadora seleccionada](despues/trabajadora-tras-dialogo.webp) |

## Sangre, centro cívico y construcciones

**GO.** El contorno de la sangre se conserva, sin repetición de la mancha
en baldosas vecinas. El pavimento recupera su forma y el cultivo conserva
su huella en las tres fases. El binario nativo 0.29.0 con OpenGL mostró
los mismos contornos usando las texturas de referencia. Las posiciones
del centro cívico y del campo coinciden entre los recorridos. La gallina
se desplazó antes de la captura en cada partida.

| Caso | Alfa de referencia | Candidato | OpenGL nativo |
|---|---|---|---|
| Centro cívico inicial | [Antes](antes/centro-civico.webp) | [Después](despues/centro-civico.webp) | [Nativo](nativo/centro-civico.webp) |
| Cultivo en vista previa | [Antes](antes/campo-previa.webp) | [Después](despues/campo-previa.webp) | [Nativo](nativo/campo-previa.webp) |
| Cimiento del cultivo | [Antes](antes/campo-cimiento.webp) | [Después](despues/campo-cimiento.webp) | [Nativo](nativo/campo-cimiento.webp) |
| Cultivo terminado | [Antes](antes/campo-terminado.webp) | [Después](despues/campo-terminado.webp) | [Nativo](nativo/campo-terminado.webp) |
| Sangre de gallina | [Antes](antes/gallina-sangre.webp), [detalle](antes/gallina-detalle.webp) | [Después](despues/gallina-sangre.webp), [detalle](despues/gallina-detalle.webp) | [Nativo](nativo/gallina-sangre.webp) |

## Magenta del HUD

**GO.** La cola mostró la cuenta regresiva con el icono de producción.
El emblema conservó su efecto de puntero y las fichas de piedra y metal
mostraron el retrato, la barra y el número de recolectores. El indicador
de grupo se incluyó tras detectar su ausencia durante la selección
de varias constructoras.

| Caso | Alfa de referencia | Candidato |
|---|---|---|
| Cola con temporizador | [Antes](antes/hud-cola.webp) | [Después](despues/hud-cola.webp) |
| Cursor sobre el emblema | [Antes](antes/hud-emblema.webp) | [Después](despues/hud-emblema.webp) |
| Piedra | [Antes](antes/hud-stone.webp) | [Después](despues/hud-stone.webp) |
| Metal | [Antes](antes/hud-metal.webp) | [Después](despues/hud-metal.webp) |

## Barra, reintento y vista panorámica

**GO.** Se inyectó un único HTTP 503 a la descarga de ICU. **Reintentar**
restauró el progreso y permitió llegar a la partida. Durante la sesión,
el framebuffer acompañó al viewport de 1236 × 835 a 1186 × 550.
[Botón Reintentar](despues/carga-error-reintento.webp),
[barra](despues/carga-progreso.webp) y [vista panorámica](despues/vista-panoramica.webp).

## Consola y regresiones

Alfa de referencia, candidato,
OpenGL nativo, [integridad del paquete](integridad.txt)
y [regresiones de replay](regresiones.txt).
