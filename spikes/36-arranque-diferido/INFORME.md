# Arranque diferido de la alfa interna de Mainland Tiny

30 de noviembre de 2026. Wrapper `bdee7d7`, motor `bdb4ac1263`.
La entrada de la alfa fue `index.html?arg=-gamesetup&arg=-session-gui`.
El escenario conservó Mainland Tiny templado, semilla 42, con íberos
humanos y Petra gala. El ensayo deriva del paquete
`alpha-mainland-arte-v2`, revisión `6129c5db1aac1d37…`.

## Inventario por pantalla

| Uso | Archivos | Cuerpos decodificados | Dependencias |
|---|---:|---:|---|
| Inicio y menú | 238 | 44.689.975 B | Configuración base, ICU, fuentes, scripts, interfaz común, splash y fondos |
| Configuración e inicialización gráfica | 829 | 1.333.125 B | GUI de partida y navegador de mapas, catálogos, IA, civilizaciones y su plantilla base, vistas previas, shaders, registro y mapas de mezcla de terreno |
| Carga de partida, sesión y resumen | 5.895 | 419.499.339 B | UI de carga y consejos, simulación y mapa Mainland, Petra, actores, animaciones, mallas, texturas, sesión y resumen |
| Total | 6.962 | 465.522.439 B | Mismos cuerpos que la referencia |

El menú elige entre Carthage, Hellenes, Kush y Seleucid. Los XML
declaran 14 capas y se comprobaron sus 14 DDS en el arranque.
`tipfiles.json` declara 23 consejos de principiantes, 31 intermedios y
29 avanzados con peso positivo para una partida individual. Se
comprobaron el texto y todas las ilustraciones de cada entrada. Cinco
imágenes ausentes pertenecen al catálogo multijugador, de peso cero en
este flujo. El menú contiene además el acceso separado a Tips and
Tricks. La sonda de referencia ya registraba que su página
`gui/page_tips.xml` faltaba. [Inventario y sondeo cruzado](evidencia/inventario.json)

Los grupos de Spike 20 incluyen recursos observados en recorridos
distintos. Por ejemplo, la configuración lee plantillas de jugador
catalogadas bajo `replay` e incluye XML de `session-gui`. La sonda del
motor informa búsquedas sin resultado, incluidas variantes localizadas
y archivos fuente con un DDS de archivo disponible. Se cruzaron sus
faltantes de Spike 34 con la ruta lógica, la ruta física y la alternativa
DDS. El inventario por etapa conserva esa distinción. La prueba gráfica
corrigió tres asignaciones tempranas documentadas en la bitácora.

## Candidato

Una copia del índice deja 1.067 archivos en `preRun`. Al presentar el
primer frame comienza en segundo plano `Module.loadAssetGroup` para
`mainland-match`. El cargador escribe en MEMFS, vuelve a poblar los
directorios VFS y comprueba la visibilidad de cada ruta lógica. El
diálogo de **Start Game** espera ese resultado antes de enviar el
gesto al juego. El reintento vuelve a pedir los archivos pendientes.
El binario WASM y los bytes de arte corresponden a la referencia.

## Entorno

Las dos variantes usan Chrome 158.0.8127.88 gráfico con WebGL 2 e
Intel UHD física (CML GT2, ANGLE y Mesa 25.0.7), HTTP/1.1 en loopback,
100 Mbit/s de descarga, 20 Mbit/s de subida y 20 ms de latencia
emulados por CDP. Se añadió `-asset-probe` por igual para ambas.
El primer control en disco se agotó a los 420 s durante una ventana
de presión de E/S. La comparación usa los mismos paquetes y perfiles
de prueba en tmpfs para ambas variantes. Las cifras de Spike 35
corresponden a otra versión de Chrome y al almacenamiento en disco.

## Comparación cronometrada

La tabla usa la segunda referencia fría, la confirmación fría del
candidato y el segundo par con caché. El arnés pulsó **Start Game**
al abrirse la configuración para medir una entrada inmediata a
la partida. La confirmación y el segundo par con caché usaron
los mismos gestos y capturas para ambos paquetes. Los tiempos están
en segundos.

| Medida | Referencia fría | Candidato frío | Referencia con caché | Candidato con caché |
|---|---:|---:|---:|---:|
| Navegación → menú utilizable | 78,33 | 13,03 | 4,99 | 2,65 |
| Navegación → configuración habilitada | 79,29 | 14,00 | 5,94 | 3,57 |
| **Start Game** → sesión activa | 15,96 | 82,42 | 15,94 | 20,30 |
| **Start Game** → primera orden | 22,49 | 86,62 | 18,70 | 23,17 |
| Navegación → primera orden | 102,34 | 101,23 | 25,20 | 27,34 |
| Preparación de inicio | 75,87 | 10,50 | 3,13 | 0,53 |
| Preparación del grupo de partida | — | 67,64 | — | 5,64 |

El menú se adelantó **65,30 s en frío** y **2,35 s con caché**.
El grupo quedó disponible en VFS **66,37 s después de Start Game**
en frío y **4,43 s después** con caché. La primera orden en frío
llegó en 101,23 s, dentro del rango de las dos referencias frías
(99,05–102,34 s). Con caché llegó **2,14 s más tarde** en el
segundo par.

Las dos primeras visitas frías del candidato dieron 154,04 y
122,04 s hasta la orden. Ambas tuvieron una demora adicional del
arnés entre sesión activa y orden. Se reservó la captura del
diálogo de progreso para el ensayo de fallo y se confirmó en frío
con un perfil nuevo. El tiempo de inicio del motor una vez
liberado el botón fue 16,05 s en la confirmación fría, frente a
15,96 s entre el clic y la sesión de la segunda referencia.
[Primera tanda](evidencia/primer-par.json) ·
[Segunda tanda](evidencia/repeticion.json) ·
[Confirmación fría](evidencia/confirmacion-fria.json)

| HTTP en las visitas de la tabla | Referencia fría | Candidato frío | Referencia con caché | Candidato con caché |
|---|---:|---:|---:|---:|
| Peticiones hasta menú | 6.967 | 1.088 | 5 | 6 |
| Bytes recibidos hasta menú | 472.067.410 | 51.244.116 | 4.403.150 | 4.403.279 |
| Peticiones de **Start Game** a orden | 0 | 5.787 | 0 | 0 |
| Bytes de **Start Game** a orden | 0 | 420.583.585 | 0 | 0 |
| Peticiones hasta orden | 6.967 | 6.968 | 5 | 6 |
| Bytes recibidos hasta orden | 472.067.410 | 472.088.455 | 4.403.150 | 4.403.279 |

Los bytes CDP incluyen las cabeceras que contabiliza Chrome. En
frío, el cargador leyó 46.023.100 B de cuerpos en el arranque
del candidato y 419.499.339 B en la preparación de la partida.
Con caché leyó esos mismos cuerpos de Cache Storage. Ambas visitas
calientes de la segunda tanda emitieron cero peticiones HTTP de
assets. El WASM se transfirió con HTTP 200 en ese par caliente.
Al menú del candidato ya se habían completado peticiones en segundo
plano, por lo que la ventana HTTP hasta menú abarca también el
principio de la etapa de partida. Los tiempos de preparación incluyen
lectura y escritura en MEMFS. La marca `partida_preparada` incluye
la comprobación del VFS.
[Recuentos del par repetido](evidencia/repeticion.json) ·
[Recuentos de la confirmación fría](evidencia/confirmacion-fria.json)

## Recuperación de descarga

En una visita separada al candidato se simuló un 503 al solicitar el
DDS de un consejo. El primer intento escribió 5.894 archivos y el
diálogo mantuvo la configuración abierta. Tras **Reintentar**, el
cargador leyó únicamente el DDS pendiente (262.272 B), comprobó
5.895 rutas VFS y liberó el inicio. El replay confirmó `gather` de la
trabajadora 151 al objetivo 167. La captura posterior mostró 400 de
alimento y a la trabajadora junto a las bayas. El recorrido de
exploración de esa visita de diagnóstico quedó fuera del ensayo
de recuperación.
Progreso ·
Error ·
Base íbera ·
[Muestra del reintento](evidencia/fallo/resumen.json)

## Recolección y arte

En las visitas cronometradas, la referencia y el candidato confirmaron
la orden `gather` de la entidad 151 al objetivo 167 en el replay del
escenario. En las capturas de la primera tanda, el alimento pasó de
300 a 310 en frío en ambos paquetes. Con caché, el candidato mostró
320 al visitar la base gala.
[Bases íbera y gala de la referencia](evidencia/referencia-fria/) ·
[Bases íbera y gala del candidato](evidencia/candidato-frio/) ·
[Candidato con caché](evidencia/candidato-cache/)

Las dos cámaras muestran el centro cívico, unidades, rocas,
vegetación, terreno y pavimento. La inspección visual de esas vistas
no reprodujo magenta en el terreno 3D. Antes de abrir el mapa, el
candidato comprobó 5.895 rutas del grupo diferido en VFS con cero
faltantes. Los SHA-256 de las 6.962 entradas y del WASM coinciden
entre índices. [Integridad del paquete y goldens](evidencia/integridad.txt)

## Veredicto

**NO-GO para sustituir la alfa interna.** El menú aparece antes, pero
una entrada inmediata desplaza la mayor parte de la espera al botón
**Start Game**. Se transfieren prácticamente los mismos bytes
hasta la primera orden y el tiempo total en frío queda en el
rango de la referencia. La rama de motor, el build canónico, el
paquete de referencia y los goldens se conservan. La prueba del
candidato terminó tras la orden y la inspección de ambas bases.
La partida por conquista, el observador y el resumen de referencia
siguen documentados en Spike 34.
[Guía para repetir el experimento](GUIA_REPRODUCIBILIDAD.md) ·
[Conquista de referencia](../34-arte-mainland/evidencia/conquista/)
