# Coste de la IA compartida en la alfa interna de 0 A.D. WASM

La captura de diagnóstico en Chrome 153, Wayland y WebGL 2 sobre
ANGLE/OpenGL con Intel UHD física cubrió los turnos 5.880–6.005 a 1×.
Se usó Mainland Tiny con semilla 42, íberos humanos contra Petra gala y
conquista. Chrome ejecutó el módulo de diagnóstico, con el mismo
binario visual de la alfa. La ventana permaneció visible y enfocada
y no tuvo descargas de recursos. [Muestra, manifiesto y replay](evidencia/diag2/)

## Desglose de la actualización compartida

| Tramo | Total en 125 actualizaciones (ms) | Máximo (ms) |
|---|---:|---:|
| `ApplyEntitiesDelta` | 1.681 | 564 |
| `ApplyTemplatesDelta` | 770 | 21 |
| `updateResourceMaps` | 1.486 | 264 |
| ↳ `createResourceMaps` | 1.481 | 264 |
| Actualización de `GameState` por jugador | 2 | 1 |
| `SharedScript.onUpdate` completo | 3.952 | 570 |

Los deltas de entidades y las reconstrucciones de mapas sumaron el
80,1 % del tiempo medido. La reconstrucción explicó 1.481 de los
1.486 ms de `updateResourceMaps` en seis actualizaciones con
destrucciones. El máximo de ese tramo fue de 264 ms en el turno 5.934
del replay. Cada reconstrucción recorre el conjunto vigente de entidades
y vuelve a escribir el mapa de densidad y el de emplazamiento de centros
cívicos. Este alcance se conserva en la variante. [Muestra de diagnóstico](evidencia/diag2/avanzada-base.json)

Hubo 31.192 llamadas a `EntityCollection.updateEnt` durante el delta de
entidades. 18.205 (58,4 %) reevaluaron un par de entidad y colección
visitado antes en la misma actualización. De 947 llamadas que
cambiaron la pertenencia, 878 eran repeticiones. En los turnos 5.889 y
5.945, con cuatro altas cada uno, el delta tomó 512 y 564 ms con 4.944
y 5.000 reevaluaciones repetidas. El contador incluye las evaluaciones
de altas, metadatos y propiedades, e incurre en coste de seguimiento
dentro de `ApplyEntitiesDelta`. Estas cifras cuantifican su frecuencia,
sus mutaciones y la concentración de ambos fenómenos en los picos.
La duración individual de las reevaluaciones repetidas queda sin medir.
El reloj de SpiderMonkey tiene resolución de milisegundos y
`simMs / 200 - 1` coincide con el turno escrito en el replay.
[Instrumentación agregada](diagnostico.js) · Replay auxiliar en Node

En los huecos medidos de 610,9 y 690,2 ms, los deltas consumieron 512
y 564 ms. En el hueco de 362,8 ms del turno 5.934, la reconstrucción
consumió 264 ms. Los máximos muestran dos mecanismos dentro de la misma
rama compartida. [Callbacks y filas de diagnóstico](evidencia/diag2/avanzada-base.json)

## Agrupamiento descartado

Se separó el origen de las llamadas en el replay headless del Spike 32.
En 431 turnos hubo 38.748 repeticiones totales y solo nueve procedieron
de evaluar el mismo par a causa de dos propiedades del delta. En el
rango 5.880–6.015 fueron cuatro de 13.332. Los dos picos de altas y
metadatos más grandes del replay registraron cero repeticiones entre
propiedades. El agrupamiento propuesto actúa solo sobre esas nueve
llamadas, pues el resto cruza las evaluaciones de creación,
metadatos o propiedades. Este control adicional separa el mecanismo
de la mera frecuencia de repetición. Despachos por turno

Se probó en `shared.js` aplicar las propiedades del delta y después
actualizar cada colección una vez por entidad en orden de primer
encuentro. `EntityCollection.updateEnt` evalúa los filtros en secuencia
y decide altas y bajas. `addEnt` ordena por ID al añadir y
`removeEnt` elimina la entrada del `Map`. La pertenencia al final del
delta depende de las transiciones y de qué propiedad dispara la última
evaluación.

- Con `or(byOwner(1), isIdle())` y una colección congelada, pasar de
  propietario 1 a 2 elimina la entidad mientras todavía está ocupada.
  El cambio a inactiva la hace elegible y la colección congelada
  impide incorporarla otra vez. El agrupamiento conserva la entidad y
  cambia la lista iterada.
- Con `and(or(byOwner(1), isIdle()), isGarrisoned())` en una colección
  activa, el original vuelve a añadir la entidad al pasar a inactiva.
  `isGarrisoned` lee `position` y declara cero propiedades
  dinámicas. Si `position` llega después, el original conserva la
  entidad y el agrupamiento la excluye.

Ambos contraejemplos usan las implementaciones reales de `SharedScript`,
`EntityCollection` y los filtros de la API. Las cuatro regresiones
congeladas también se ejecutaron con el agrupamiento y pasaron. El caso
dirigido sigue siendo una incompatibilidad observable.
Resultados de pertenencia ·
[Parche experimental](agrupamiento-descartado.patch) ·
[Regresiones agrupadas](evidencia/regresiones-agrupado/)

## Variante de mapas

Se probó integrar el bucle de adición de influencia en
`InfoMap.addInfluence` para evitar las llamadas al cálculo de aporte y
a `set` por celda durante la reconstrucción. Conserva recorrido, radio,
caídas, fórmula de saturación y escritura al tipo de mapa en cada
adición. La prueba dirigida comparó todas las celdas tras cada una de
3.072 adiciones, con las caídas lineal y cuadrática, el aporte constante,
el recorte en bordes y los aportes negativos y fraccionarios.
[Parche experimental](mapas.patch) · [Equivalencia local](evidencia/mapas-equivalencia.json)

Las cuatro regresiones con mapas dieron 200/200, 501/501, 60/60 y
60/60. La lectura VFS de cada replay confirma el SHA-256
`ca57ba18015622ddd348a27f423a5f473b37bd118cee56ff348d25e885f42785`.
Los SHA-256 de los dos goldens coincidieron con el manifiesto original
antes y después de ambas series de pruebas.
[Regresiones de mapas](evidencia/regresiones-mapas/)

Con las órdenes exactas del replay histórico, el hash completo tardío
tropezó en ambos builds con la misma excepción de serialización de
Petra en el turno 5.880. Los 287 digests rápidos coincidieron turno
por turno entre base y variante desde 5.880 hasta 6.165, y en el
6.461. Estos digests incluyen posiciones, estado RNG e ID de la
próxima entidad. Las cuatro puertas canónicas comparan el estado
completo en sus propios replays.
[Comparación tardía y logs de serialización](evidencia/contraste-tardio/)

## Comparación gráfica a 1×

Se hicieron dos partidas independientes por condición. El arnés se
ejecutó en modo base, con muestreo de CPU y traza inactivos. Cada
ventana mantuvo Chrome visible y enfocado, el lienzo de 1024×768 y
la cámara en la base íbera. Todas usaron WebGL 2 sobre ANGLE/OpenGL
con Intel UHD física. No hubo descargas HTTP durante las ventanas.
El candidato usó la revisión `fdf7d2011114b6a4…` y Chrome verificó el
SHA-256 del JS servido y leído por el VFS en ambas partidas antes de quitar
el observador de procedencia. [Resumen de muestras](evidencia/resumen.json)

| Corrida | Turnos | Duración (s) | p99 (ms) | Pausas ≥150 ms | Exceso (ms) | Tiempo en pausas (ms) | Turnos avanzados |
|---|---:|---:|---:|---:|---:|---:|---:|
| [Base 1](evidencia/base1/avanzada-base.json) | 5.880–6.016 | 29,970 | 224,0 | 17 | 1.652,1 | 4.202,1 | 136 |
| [Base 2](evidencia/base2/avanzada-base.json) | 5.880–6.016 | 29,990 | 223,3 | 19 | 1.655,8 | 4.505,8 | 136 |
| [Mapas 1](evidencia/mapas2/avanzada-base.json) | 5.880–6.018 | 29,954 | 149,8 | 11 | 1.127,8 | 2.777,8 | 138 |
| [Mapas 2](evidencia/mapas3/avanzada-base.json) | 5.880–6.019 | 29,936 | 163,1 | 17 | 1.000,1 | 3.550,1 | 139 |
| [Base 2](evidencia/base2/avanzada-repeticion-base.json) | 6.035–6.163 | 30,020 | 257,9 | 26 | 3.244,6 | 7.144,6 | 128 |
| [Mapas 1](evidencia/mapas2/avanzada-repeticion-base.json) | 6.035–6.175 | 29,883 | 136,7 | 8 | 864,0 | 2.064,0 | 140 |
| [Mapas 2](evidencia/mapas3/avanzada-repeticion-base.json) | 6.035–6.175 | 29,775 | 138,5 | 7 | 550,3 | 1.600,3 | 140 |

El p99 se calcula entre las entradas reales a callbacks. El exceso
suma `duración - 150 ms` para cada pausa que alcanza el umbral. El
tiempo en pausas suma esas duraciones completas. En el primer rango,
la variación de p99 entre sesiones fue de 0,7 ms para la base y
13,3 ms para la variante. El p99 candidato bajó entre un 27 % y un
33 % respecto de las referencias nuevas. Desde el turno 6.035, bajó
un 46–47 % respecto de la única ventana base en ese rango. El
exceso acumulado bajó en ambos rangos y las ventanas candidatas
avanzaron más turnos. En el primer rango, la segunda candidata
igualó las 17 pausas de la primera base.

Las cuatro órdenes fueron las mismas en objetivo, entidad y posición.
En las nuevas partidas, las dos recolecciones se registraron en los
turnos 6–8 y 10–13, la casa en 17–19 y la marcha en 532–534. La
semilla del actor de la casa y los turnos precisos variaron. La
referencia del Spike 32 dio 274,8 ms de p99 con órdenes iniciales más
tardías y queda como comparación histórica. El contraste headless
de digests utilizó una sola secuencia de órdenes congelada.
[Órdenes y métricas](evidencia/resumen.json) ·
[Cámaras y velocidades](evidencia/)

## Veredicto

**GO para la optimización de mapas.** La reducción de p99 y del exceso
se repitió en dos partidas candidatas, con las cuatro regresiones de
estado completo y los 287 digests rápidos avanzados conformes. El
cambio validado es el commit `ea2e55f63e` en `wasm-port`. El
agrupamiento de colecciones queda descartado por sus diferencias de
pertenencia y por el bajo número de repeticiones entre propiedades.

La alfa original conserva su revisión `27db7235cc433b23…`. La
verificación final cubrió el HTML, el cargador, el binario, el índice,
los 4.794 assets indexados y los dos goldens congelados. El paquete
candidato está en `build-premake-wasm/spike33/candidato-mapas`.
[Integridad final](evidencia/integridad-final.txt) ·
[Parche respaldado](../../0ad-patches/0092-Inline-additive-influence-updates-for-AI-maps.patch)
