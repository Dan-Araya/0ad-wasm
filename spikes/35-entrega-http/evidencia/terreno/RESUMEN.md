# Comparación previa del terreno de Mainland Tiny

La inspección local del 29 de noviembre de 2026
(`build-premake-wasm/qa-terreno.ia65Hm/resultados/INFORME.md`) comparó
`alpha-interna-spike33` (`fdf7d2011114b6a4`, 4.794 entradas) con
`alpha-mainland-arte-v2` (`6129c5db1aac1d37`, 6.962 entradas).
La comparación usó el mismo WASM, Chrome gráfico 153 con Intel UHD
física y copias de diagnóstico con el mapa revelado para medir y
emparejar la cámara. La partida desde el menú usó Mainland Tiny
templado de 128 tiles, semilla 42, íberos humanos y Petra gala.

- **Magenta sobre el terreno 3D sin reproducir.** Se emparejaron 14 vistas
  de menú en los turnos 35 y 687. Incluyen ambas bases, centro,
  cuadrantes, bordes, zona del ciervo y zona del enfrentamiento histórico.
  La inclinación era 35°, el giro 0°, el zoom 120 y la mayor diferencia
  de pivote entre pares fue 0,204 unidades. Siguen sin identificarse la
  zona, el turno y el encuadre del parche descrito.
  Bases, centro y cuadrantes ·
  Bordes y combate
- La alfa anterior mostró magenta en el icono **Ocupar torreta** en
  cuatro vistas (2.594 píxeles en total). La actual incluye su DDS y
  dio cero píxeles con el umbral en las 14 vistas. Los otros casos
  históricos medidos estaban en el retrato del ciervo y el minimapa.
  El criterio aplicado a las capturas fue R ≥ 160, G ≤ 70, B ≥ 150 y
  |R − B| < 100. [Recuento por vista](pixeles.json) · Cámaras y contraste con índices
- El índice actual añadió las normales y especulares DDS de
  `temperate/cliff_01` y `alpine_arctic/cliff_02`. La consola de la
  referencia había señalado las cuatro texturas y la de la alfa actual
  dejó de reportarlas durante el recorrido. Ambas emitieron 60 avisos
  WebGL `INVALID_ENUM`, principalmente de `texParameter`.
- El replay histórico llegó a `Replay complete` y al turno 6.918 en
  ambas copias. Se compararon los turnos 50, 200, 500, 700, 2.700, 6.000
  y 6.900 y la vista final, con un pivote fijo en el suroeste
  (86,499; 94,658) y zoom 60. Las tomas emparejadas dieron cero píxeles
  con el umbral. El replay carece de hashes de simulación.
  Lámina del replay

[Verificación de los originales y goldens](integridad-originales.txt) ·
[Validación previa de arte y conquista](../../../34-arte-mainland/INFORME.md)
