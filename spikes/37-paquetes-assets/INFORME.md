# Entrega de assets en paquetes para Mainland Tiny

Wrapper de partida `85810c0`, motor `bdb4ac1263`. La referencia es
`alpha-mainland-arte-v2`, índice `6129c5db1aac1d37…`. La prueba usa
Mainland Tiny templado, semilla 42, con íberos humanos y Petra gala.
Ambas variantes usan el mismo WASM.

## Agrupación y compresión

Se tomaron 880 rutas con 65.568.025 bytes decodificados de los 6.962
archivos y 465.522.439 bytes de la referencia. La selección es
determinista por extensión y tamaño. Los porcentajes de la última
columna corresponden a gzip nivel 6 aplicado a cada archivo de la
muestra. Las texturas DDS representan el 83,74 % de los bytes del
paquete completo y el 81,06 % de esta muestra.

| Tipo | Población, B | Muestra, B | Gzip de la muestra, B | Ahorro |
|---|---:|---:|---:|---:|
| DDS | 389.844.384 | 53.149.320 | 22.101.212 | 58,4 % |
| PMD | 35.266.544 | 5.214.212 | 1.618.191 | 69,0 % |
| PSA | 30.673.608 | 3.966.312 | 2.897.746 | 26,9 % |
| JavaScript | 3.032.972 | 536.868 | 133.107 | 75,2 % |
| XML | 2.959.927 | 475.167 | 133.708 | 71,9 % |

[Inventario por extensión](evidencia/inventario.json) ·
Rutas de la muestra

| Muestra en Chrome | Peticiones de assets | Cuerpos HTTP, B | Tiempo de pared | Decodificación acumulada | Escritura en MEMFS acumulada |
|---|---:|---:|---:|---:|---:|
| Archivos sueltos | 880 | 65.568.025 | 9,756 s | 0 | 0,142 s |
| Paquetes crudos | 12 | 65.568.025 | 5,488 s | 0 | 0,069 s |
| Paquetes con gzip | 12 | 27.610.731 | 2,474 s | 0,755 s | 0,113 s |

Agrupar sin compresión redujo peticiones un **98,6 %** y tiempo un
**43,7 %**. Comprimir redujo otros **3,015 s** y el **57,9 %** del cuerpo
de la muestra cruda. El reloj empieza después de instanciar WASM y
crear los directorios. Los tiempos acumulados suman los intervalos de
12 trabajadores solapados. Los tres recorridos cotejaron por SHA-256
los 880 cuerpos leídos de MEMFS después de detener el reloj.
[Mediciones de la muestra](evidencia/muestras.json)

## Candidato

El empaquetador verificó el SHA-256 de los 6.962 originales. La
revisión `08eef749fa791750…` contiene 98 paquetes de hasta 6 MiB
decodificados y **192.785.979 bytes** de cuerpos HTTP, un **58,6 %
menos**. Todos alcanzaron el umbral de ahorro para gzip. El nuevo
cargador conserva las rutas y el montaje previo al menú. Hasta ocho
trabajadores descargan, comprueban, decodifican y montan paquetes. La
caché guarda el cuerpo codificado, que se comprueba y decodifica al
volver a visitar. [Manifiesto de paquetes](evidencia/paquetes.json)

## Peticiones, transferencia y preparación de la referencia

En frío la preparación ocupó **75,94–77,40 s**. Los 6.962 GET de
assets ocuparon una ventana de **74,74–77,28 s**. La unión de los
intervalos de petición a cabeceras fue **74,38–75,83 s**, y la unión
de cabeceras a fin de respuesta fue **73,86–74,91 s**. Se solaparon
**73,50–73,80 s**. Se usó el reloj monotónico de Chrome en los últimos pares. En el
primer par se usó la recepción CDP. La fase de cabeceras a fin
incluye pausas mientras
hay respuestas abiertas. No se suman los intervalos para estimar
el tiempo total.

Las escrituras síncronas de assets en `/data` e `/icu` ocuparon
**0,95–1,40 s** en frío y **0,67–0,83 s** con caché. En frío, la
suma de las esperas por `Cache.put` fue **314,69–326,20 s** entre
12 trabajadores e incluye el tiempo de recibir cuerpos clonados.
En caliente no hubo GET de assets y los **4,63–5,93 s** de
preparación midieron la ruta local de Cache Storage a MEMFS.

## Tres pares en Chrome gráfico

Se usó Chrome 158.0.8127.88, WebGL 2 sobre Intel UHD física (CML GT2),
ANGLE y Mesa 25.0.7, HTTP/1.1 en loopback y el perfil del Spike 36
de 100 Mbit/s de descarga, 20 Mbit/s de subida y 20 ms de latencia.
Paquetes, perfiles y trazas se alojaron en tmpfs. El orden fue
referencia primero en el par 1 y candidato primero en los pares 2 y 3.
El arnés pulsó Start Game entre 0,29 y 0,41 s después de habilitarse
en 11 visitas, y a los 3,12 s en la referencia caliente del par 3.

| Par y variante | Caché | Hasta menú, s | Start Game → orden, s | Hasta orden, s | Preparación, s | HTTP hasta orden | Bytes CDP hasta orden | Pico Chrome PSS, MiB |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 1 · Ref. | Fría | 79,88 | 42,78 | 124,00 | 75,94 | 6.967 | 472.067.410 | 900 |
| 1 · Paquetes | Fría | 31,07 | 39,43 | 71,75 | 16,24 | 103 | 197.700.890 | 961 |
| 1 · Ref. | Caliente | 33,28 | 42,99 | 77,42 | 5,05 | 5 | 1.449 | 1003 |
| 1 · Paquetes | Caliente | 5,10 | 20,79 | 27,08 | 3,71 | 5 | 1.449 | 1367 |
| 2 · Ref. | Fría | 91,78 | 53,77 | 146,95 | 77,40 | 6.967 | 472.067.410 | 837 |
| 2 · Paquetes † | Fría | 18,86 | 262,05 | 282,30 | 16,12 | 103 | 197.700.890 | 1060 |
| 2 · Ref. | Caliente | 29,27 | 48,83 | 79,25 | 4,63 | 5 | 1.449 | 1069 |
| 2 · Paquetes | Caliente | 23,39 | 78,24 | 102,81 | 3,47 | 5 | 1.449 | 1155 |
| 3 · Ref. | Fría | 79,55 | 31,10 | 111,99 | 76,46 | 6.967 | 472.067.410 | 1042 |
| 3 · Paquetes | Fría | 36,68 | 57,28 | 95,23 | 16,20 | 103 | 197.700.890 | 985 |
| 3 · Ref. | Caliente | 9,64 | 29,73 | 43,63 | 5,92 | 5 | 4.403.150 | 1084 |
| 3 · Paquetes | Caliente | 12,76 | 71,25 | 85,15 | 5,75 | 5 | 1.449 | 1160 |

† El arnés quedó bloqueado en E/S tras habilitarse la sesión. Pasaron
**244,53 s** de sesión activa a orden. Se conserva la fila y se añadió
el par 3 en orden inverso con muestreo PSS asíncrono.

Los paquetes redujeron la preparación fría a **16,12–16,24 s** y el
tráfico HTTP hasta la orden en **274.366.520 bytes**. La primera orden
se adelantó **52,25 s** en el par 1 y **16,76 s** en el par 3. Los
tiempos después de Start Game variaron por la fase de generación del
mapa, el arranque del motor y la espera del controlador para emitir
la orden. En caliente, la preparación del candidato tomó
**3,47–5,76 s** y el tiempo total ganó en un par y perdió en dos.

El pico de PSS se mide cada 250 ms desde la navegación hasta la primera
orden y suma el proceso de Chrome y sus descendientes. En frío, la
diferencia entre los dos pares con el recorrido completo sin bloqueo
prolongado fue **+61 MiB** y **−57 MiB**. En caliente, el candidato
subió **+364, +86 y +76 MiB**. PSS no contabiliza toda la memoria
gráfica. Los resultados incluyen el coste de mantener y decodificar
varios paquetes a la vez en visitas con caché.

[Comparación, reloj de red y pico del renderer](evidencia/comparacion.json) ·
[Trazas, replays y muestras PSS](evidencia/)

## Recolección y arte de las bases

El recorrido inició Mainland Tiny desde el menú y verificó en el
replay la orden `gather` de la entidad 151 sobre el arbusto 167. En
las capturas frías de las dos variantes la trabajadora ya llevaba
**4/10** de alimento. El Ezpatari 155 exploró el centro galo. Las
capturas muestran los edificios, unidades, vegetación y pavimento
de ambas bases. Se observaron estados distintos de la niebla de
guerra al tomar la vista gala (turnos 1.494 y 693), con las mismas
rutas de arte. Se contaron cero píxeles con el umbral de magenta del
Spike 35 en las cuatro vistas de 819 × 614 píxeles.

Base íbera de referencia ·
Base íbera empaquetada ·
Base gala de referencia ·
Base gala empaquetada

## Recuperación e integridad

Un 503 de DevTools impidió arrancar el motor y abrió **Reintentar**.
Tras pulsarlo, el cargador terminó con 99 intentos para 98 paquetes,
un reintento y 6.962 archivos montados. El replay confirmó la orden de
recolección y el auditor leyó la totalidad de los cuerpos desde MEMFS,
con **6.962 SHA-256 coincidentes**. El WASM servido y los goldens
conservaron sus sumas. Los cuatro replays de control del binario
headless dieron `REGRESSION OK` (200, 501, 60 y 60 hashes).

[Ensayo de recuperación](evidencia/recuperacion.json) ·
Diálogo de reintento ·
[Sumas de integridad](evidencia/integridad.txt) ·
[Replays de regresión](evidencia/regresiones.txt)

## Conquista y modo observador

Viridovix, Petra gala, ganó al quedar como último jugador activo.
La primera partida llegó al turno 7.032 en el replay al aparecer
el diálogo de resultado. Los íberos recolectaron 780 de alimento.
Petra reunió 21.438 de alimento, 40.350 de madera, 4.232 de piedra
y 4.585 de metal. En el turno 7.091 las capturas del modo observador
muestran ambas bases, con terreno, pavimento, cultivos y minimapa
visibles. El recuento por el umbral del Spike 35 fue cero en ambas
vistas del observador.

Resultado por conquista ·
Vista gala ·
Vista íbera ·
[Estadísticas y replay](evidencia/conquista/)

La repetición del 1 de diciembre de 2026 terminó por conquista a favor de
Orgetorix, Petra gala. El replay registró el turno 7.131 en el diálogo.
Tras pasar por el observador en el turno 7.185, se abrió **Menu → Summary**.
La pantalla mostró Mainland Tiny, 24:00 de tiempo de juego, las dos
insignias y las puntuaciones finales de 571 y 8.458.

Resumen de la partida ·
[Traza y replay de la repetición](evidencia/cierre/)

## Veredicto de sustitución

**NO-GO para sustituir la alfa interna.** El empaquetado mejora de
forma repetible el arranque frío. Con caché, el tiempo total es
variable y los tres pares muestran un pico de PSS mayor para Chrome.
El candidato local queda disponible en
`build-premake-wasm/alpha-mainland-paquetes`. La decisión toma en
cuenta tanto el tiempo hasta la orden como el coste de memoria de
las visitas repetidas.
