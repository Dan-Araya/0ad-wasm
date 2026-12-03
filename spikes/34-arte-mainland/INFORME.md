# Arte de Mainland Tiny

29 de noviembre de 2026. Candidato para Mainland Tiny templado,
semilla 42, íberos humanos contra Petra gala. La referencia es
`build-premake-wasm/alpha-interna-spike33`, revisión
`fdf7d2011114b6a40405f4dff4287f4fe6cdfc2ac5e50d4816cfaa90d1f7da66`.

## Paquete e inventario

El paquete `build-premake-wasm/alpha-mainland-arte-v2` tiene revisión
`6129c5db1aac1d37c97e10bffed6869674bb3a1567b2a48e7653972a6808318b`.
Añade 2.168 archivos indexados y 266.008.320 bytes de activos sobre
la alfa. El índice crece 385.763 bytes y el shader de agua
añade 121 bytes a una entrada existente. El empaquetado comprueba
tamaño y SHA-256 de las 6.962 entradas.

El inventario parte de las plantillas terrestres de las dos
civilizaciones, sus rangos y cimientos, las plantillas de escombros
y el bioma templado. Recorre actores, variantes, props, mallas,
animaciones, materiales, shaders y retratos, con las rutas que
observó la sonda del Spike 27 durante la partida de referencia.
La conversión usa PMD y PSA del empaquetador nativo y texturas DDS.
La lista Git LFS fija las rutas solicitadas.
El inventario enlaza las 147 plantillas con
sus recursos directos y registra las 3.603 rutas del cierre.

## Referencia

| Caso | Zona y turno | Ruta o evidencia |
|---|---|---|
| Retrato del ciervo | Base íbera, turno 2.689 del intento histórico | `art/textures/ui/session/portraits/gaia/fauna_deer.png` |
| Minimapa de observador | Cuadrante inferior derecho, turno 6.918 del replay histórico y turno 97 de la sesión de diagnóstico | `art/textures/ui/session/minimap-idle-disabled.png` |
| Acantilados | Consultas al mover la cámara hacia el centro y suroeste, turno 67 de inspección | Normales y especular `cliff_01` en `types/temperate` y `cliff_02` en `types/alpine_arctic` |
| Entidades | Minas y arbustos al cargar el mapa, modelos galos en el transcurso de la partida histórica | Consola de los dos paquetes y cierre por plantilla en el inventario |
| Magenta descrito sobre el terreno 3D | Pendiente de localizar | El centro y los cuatro cuadrantes inspeccionados en la referencia no mostraron un parche de color magenta comparable a los fallos de la interfaz |

La [validación de Spike 33](../33-coste-ia-compartida/validacion-alfa/INFORME.md)
contiene el replay completo y las capturas históricas. La
[guía](GUIA_REPRODUCIBILIDAD.md) incluye las tres formas de recorrer
el escenario. La [bitácora](BITACORA_PROBLEMAS.md) recoge el
bloqueo de la entrada de replay visual y los intentos de diagnóstico.

## Arranque en frío

| Corrida | Carga de assets | Navegación al primer fotograma |
|---|---:|---:|
| Alfa de referencia | 63,809 s | 65,297 s |
| Primer candidato | 108,471 s | 116,859 s |
| Paquete final, viewport al 80 % | 59,859 s | 68,037 s |
| Corrida de conquista, viewport al 80 % | 61,919 s | 70,104 s |

Cada medida corresponde a un perfil nuevo de Chrome 153 en Intel
UHD física, WebGL 2 y el perfil HTTP de partida. Los tiempos
de esta tabla corresponden a perfiles y corridas separados. El arranque
del primer candidato sirvió las 6.846 entradas y el índice verificado
tenía la revisión del manifiesto.

## Inspección dirigida

La cámara recorrió las bases íbera y gala en `(76, 256)` y
`(436, 256)`, el centro, los cuatro cuadrantes y el ciervo
884 en `(152, 446)`, turno 46. El retrato cargó y el minimapa
de observador quedó limpio en el recorrido de diagnóstico. En
la captura del minimapa, el recuento con umbrales de RGB pasó
de 2.672 píxeles magenta en la alfa a cero. El recuento se limita
a las imágenes guardadas y usa `R ≥ 160`, `G ≤ 70`, `B ≥ 150`
y `|R−B| < 100`.
[Recuento](evidencia/pixeles-magenta.json)

La galería tomó 40 capturas con 195 instancias, de las cuales
194 tenían componente visual. La que falló fue el cimiento
sintético del molino rotatorio galo. El molino acabado sí cargó.
Los dos iconos de minimapa y el icono de torreta que señaló la
galería entraron en la revisión final. La [bitácora](BITACORA_PROBLEMAS.md)
incluye el fallo del shader de agua hallado durante el recorrido.

El shader de agua vive en `bdb4ac1263` de `wasm-port` y el
parche 0093. Las cuatro puertas headless dieron 200/200, 501/501,
60/60 y 60/60. Coincidieron los dos SHA-256 de los goldens,
el manifiesto de la alfa y el del candidato.
[Regresiones](evidencia/regresiones.txt) · [Integridad](evidencia/integridad.txt)

La revisión final repitió las vistas de forja, fortaleza, casa y
mercado galos, además del molino y la maravilla. Los seis modelos
se crearon y aparecieron en la escena. La consola de esa prueba
no volvió a emitir el error de GLSL ni errores de carga de los
iconos.


## Partida continua por conquista

La revisión final arrancó desde `index.html?arg=-gamesetup&arg=-session-gui`
con la sonda de assets y la sonda de cámara. Chrome gráfico usó
la Intel UHD física, el viewport al 80 % y foco emulado. El replay
confirma Mainland Tiny (128), bioma templado, semilla 42, semilla de
IA 0, íberos humanos contra Petra gala equilibrada en dificultad
normal y victoria por conquista.

- La orden a la trabajadora 151 se registró en el turno 14 y la
  orden de marcha del Ezpatari 155 en el 22 del replay. El arnés
  verificó 2× y visitó la base gala en el turno 197, con el
  Ezpatari ya enfrentado al enemigo. La cámara volvió luego a
  la base íbera. Base gala
  · Base íbera
- **Liscus ganó por conquista en el turno 7.131**, a los **23:46**
  de juego. El aviso registró la pérdida de las unidades y
  estructuras críticas del jugador humano. El minimapa quedó
  visible y sin el cuadrante magenta. El resumen mostró
  las insignias y las estadísticas de ambos bandos. **Units**
  actualizó la tabla y **Continue** volvió al menú. Resultado
  · Resumen
  · Replay
- La consola del motor de esta corrida no registró errores de
  carga de arte. DevTools registró 88 advertencias WebGL
  `INVALID_ENUM`, principalmente en `texParameter`. La sonda conserva las
  búsquedas tentativas del VFS y su interpretación requiere
  contrastarlas con el índice y los errores de carga. [Consola y sonda](evidencia/conquista/)

## Pendiente

El magenta descrito sobre el terreno 3D al mirar el replay histórico
sigue sin turno, zona o asset identificados. El intento de replay
directo llegó a cargar las 25 definiciones de terreno. En el reintento
con foco emulado, el navegador recibió el índice y se quedó después
de restaurar los montajes, antes de presentar la escena. El centro y
los cuatro cuadrantes del recorrido interactivo tampoco reprodujeron
ese parche. Primer intento
· Reintento
