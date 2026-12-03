# Entrega HTTP de la alfa interna de Mainland Tiny

29 de noviembre de 2026. Wrapper `fd1d530`, motor `wasm-port`
en `bdb4ac1263`. Se sirvió una copia de `alpha-mainland-arte-v2`
con las 6.962 entradas de la revisión
`6129c5db1aac1d37c97e10bffed6869674bb3a1567b2a48e7653972a6808318b`.
La entrada fue `index.html?arg=-gamesetup&arg=-session-gui`.

## Entorno

Se usó HTTP/1.1 en loopback al no encontrarse un servidor de pruebas
autorizado. Chrome 153.0.8010.36 gráfico y WebGL 2 registraron
ANGLE sobre la Intel UHD física (Mesa, CML GT2). En ambas visitas,
DevTools configuró 100 Mbit/s de descarga, 20 Mbit/s de subida y
20 ms de latencia. Hubo una visita por condición, con un perfil nuevo
para la primera y reinicio de Chrome con el mismo perfil y origen
para la segunda. Se reinició el servidor en el mismo puerto
con la misma copia y los mismos ETag. El resultado caracteriza esta máquina y este perfil
emulado. La referencia histórica de 70,1 s hasta el primer frame
corresponde al arranque local de Spike 34. [Corrida histórica](../34-arte-mainland/INFORME.md)

## Entrega y cabeceras

| Archivo | Tipo recibido por Chrome | Cuerpo gzip en frío | Cuerpo decodificado |
|---|---|---:|---:|
| `index.html` | `text/html` | 1.666 B | 3.012 B |
| `pyrogenesis-corregido.js` | `text/javascript` | 56.105 B | 271.520 B |
| `pyrogenesis-corregido.wasm` | `application/wasm` | 4.401.630 B | 13.541.943 B |
| `asset-index.json` | `application/json` | 378.966 B | 1.325.025 B |

Las cuatro entradas se sirven con `Content-Encoding: gzip`,
`Vary: Accept-Encoding`, `ETag` de la variante y
`Cache-Control: no-cache` para revalidación. El servidor entrega los
activos en su codificación original y les da
`Cache-Control: public, max-age=31536000, immutable` cuando la URL
incluye la revisión completa. Chrome además conserva los activos en
`0ad-assets-6129c5db1aac1d37` de Cache Storage y el cargador busca
allí antes de hacer HTTP.

El SHA-256 de cada cuerpo decodificado visto por Chrome coincide con el
manifiesto en ambas visitas. Las cuatro entradas devolvieron 200 en frío
y 304 al revalidar. Chrome presentó al cargador un 200 efectivo con el
cuerpo de caché tras cada 304. El único 404 fue `/favicon.ico` en ambas
visitas. CDP no registró `loadingFailed` y el cargador reportó cero
fallos de assets. Los códigos del servidor coincidieron con los
registrados por CDP.
[Cabeceras y SHA-256 de Chrome](evidencia/resumen.json) ·
[Muestra de cabeceras de un DDS](evidencia/muestra-cabeceras.txt) ·
HTTP frío del servidor ·
HTTP caliente del servidor

## Tiempos y transferencia

| Medida | Frío | Mismo perfil con caché |
|---|---:|---:|
| Navegación → primer frame | 102,769 s | 29,776 s |
| Navegación → menú principal utilizable | 102,963 s | 29,969 s |
| Navegación → configuración con **Start Game** habilitado | 103,966 s | 30,833 s |
| Navegación → primera orden aceptada | 124,027 s | 49,952 s |
| **Start Game** → sesión activa | 16,318 s | 15,943 s |
| **Start Game** → primera orden aceptada | 19,458 s | 18,579 s |
| Peticiones al origen hasta menú y hasta orden | 6.967 en ambos hitos | 5 en ambos hitos |
| Bytes recibidos hasta menú y hasta orden, según CDP | 472.067.410 B en ambos hitos | 1.449 B en ambos hitos |
| Peticiones y bytes entre **Start Game** y la orden | 0 · 0 B | 0 · 0 B |
| Respuestas HTTP totales | 6.966 × 200, 1 × 404 | 4 × 304, 1 × 404 |

La marca de menú principal es el cierre del aviso inicial. La de
configuración se toma cuando el motor reporta que **Start Game**
está habilitado. El tramo desde **Start Game** hasta la orden incluye
la carga de la partida y los clics para seleccionar y recolectar.
Los bytes de CDP son de respuestas HTTP, con las cabeceras que Chrome
contabiliza. Los bytes de JS son cuerpos decodificados.
Trazas CDP fría ·
Caliente

- **Frío.** La primera petición de un asset salió a los 8,874 s y la
  última terminó a los 101,598 s. Los 92,724 s entre ambas marcas
  incluyen la transferencia y trabajo solapado del navegador. El
  cargador tardó 93,604 s en preparar 6.962 activos y leyó
  465.522.439 B de cuerpos por red. CDP contabilizó 467.227.324 B
  recibidos para los assets, el 99 % de la transferencia de la visita.
- **Con caché.** El cargador preparó los mismos 6.962 activos en
  27,607 s usando los 465.522.439 B de Cache Storage, con cero
  peticiones HTTP de assets. Esa medida aísla la ruta local de
  lectura, materialización en memoria y escritura a MEMFS como
  conjunto. El arranque al menú bajó 73,0 s. La diferencia entre
  visitas incluye el coste frío de poblar la caché y la variación
  de inicialización. La traza mide el tramo HTTP frío y el tramo
  local caliente, con solapamiento entre red y preparación en frío.
  Eventos en frío ·
  Eventos con caché

## Partida y arte

Ambas visitas entraron por **Single-player → Matches → Start Game**.
Los replays confirmaron Mainland Tiny templado (128), semilla 42,
semilla de IA 0, íberos humanos contra Petra gala equilibrada en
dificultad normal y conquista como condición de victoria. En ambas,
la trabajadora 151 recibió la orden de recoger bayas del objetivo 167,
registrada como `gather` en el bloque 5 del replay. El motor marcó
su ejecución en el turno 6. En las capturas de la visita fría el alimento
pasó de 300 a 310. Un Ezpatari exploró la posición gala y la
cámara mostró las dos bases con sus centros cívicos, unidades, vegetación,
rocas y texturas de terreno. Chrome emitió avisos WebGL
`INVALID_ENUM` durante el recorrido, principalmente de parámetros de
textura.
Base íbera en frío ·
Base gala en frío ·
Base íbera con caché ·
Base gala con caché ·
Replay frío ·
Replay caliente

La comparación previa de las dos alfas dejó el magenta del terreno 3D
sin reproducir en las vistas inspeccionadas. El magenta medido quedó
localizado en elementos de interfaz. El archivo adjunta las vistas
emparejadas del recorrido y del replay, el recuento y las cámaras.
[Comparación de terreno](evidencia/terreno/RESUMEN.md)

## Veredicto

**GO con reservas para compartir con un grupo interno acotado.** El
paquete se entrega íntegro y el flujo de menú, partida y primera orden
funcionó en frío y con caché. La primera visita tardó 103,0 s en abrir
el menú con el perfil de red probado. Las cifras corresponden a un par
de visitas en loopback con red emulada. El comportamiento del servidor
de destino y de otras máquinas queda por medir.

La primera mejora es reducir cuánto arte se descarga y se reconstruye
antes del menú. El grupo `mainland-art` aporta por sí solo 3.057 entradas
y 351,3 MB al conjunto inicial. Los DDS suman 389,8 MB de los 465,5 MB
indexados. Conviene separar los recursos del menú y los necesarios
para el primer estado jugable de variantes y arte de fases posteriores.
Así se puede reducir tanto la transferencia fría como la preparación
local de 27,6 s que persiste con caché. La métrica para ese cambio es
navegación → primera orden, junto con ambos hitos intermedios, para
detectar esperas desplazadas al botón **Start Game**.

La copia y el original se compararon archivo por archivo. Se verificaron
los manifiestos e índices de los dos paquetes originales, el commit del
motor y los SHA-256 de los goldens.
[Integridad](evidencia/integridad.txt) ·
[Guía de reproducibilidad](GUIA_REPRODUCIBILIDAD.md) ·
[Bitácora](BITACORA_PROBLEMAS.md)
