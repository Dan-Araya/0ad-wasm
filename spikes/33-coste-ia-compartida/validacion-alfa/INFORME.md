# Revisión de la alfa interna con los mapas del Spike 33

29 de noviembre de 2026. **GO con reservas para la alfa interna de
Mainland Tiny.** El reintento completó la partida desde la entrada
normal y reprodujo la mejora de p99. Quedan como reservas la
interrupción de la primera corrida, los tirones y el arte ausente.

## Entrega

Paquete local `$WRAPPER/build-premake-wasm/alpha-interna-spike33`.
Entrada probada `index.html?arg=-gamesetup&arg=-session-gui`.
Wrapper de partida `0a02a18e40d1de7150062034ce459bd6e58aff7d`.
Módulo del motor `ea2e55f63e74ed92b6e3ea0029a0e9ba7cf593ed`
en la rama `wasm-port`, sobre la base visual `4a53ff2213a1200bd930f1cac98e21443327d5b3`.
Revisión del índice `fdf7d2011114b6a40405f4dff4287f4fe6cdfc2ac5e50d4816cfaa90d1f7da66`.

Se copió la alfa anterior a un directorio nuevo y se reemplazó
`map-module.js` por el objeto Git del commit del motor. El módulo
y su índice son los dos archivos que difieren de la alfa anterior.
La comparación completa con `spike33/candidato-mapas` dio igualdad.
También se verificaron el tamaño y el SHA-256 de los 4.794 assets
indexados de cada alfa. La anterior sigue disponible en
`build-premake-wasm/alpha-interna` para comparación.
[Manifiesto del paquete](paquete.sha256) · [Integridad](evidencia/integridad.txt)

Chrome recibió los cuatro archivos de arranque con HTTP 200 y los
SHA-256 del manifiesto, sin respuesta de caché de disco ni service
worker. Cuando arrancó la partida, Cache Storage y la lectura real
del VFS dieron el mismo SHA-256 para el módulo optimizado
`ca57ba18015622ddd348a27f423a5f473b37bd118cee56ff348d25e885f42785`.
El arnés restauró `FS.read` en la comprobación, antes de las muestras.
Eventos de Chrome y lectura VFS · [Acciones ejecutadas](evidencia/acciones.txt)

## Entorno y recorrido

Chrome 153.0.8010.36 gráfico, Wayland, perfil nuevo en el disco del
proyecto y valores predeterminados para plataforma y ANGLE. El
lienzo de 1024×768 confirmó WebGL 2 en
`ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL ES 3.2)`.
El dispositivo físico fue Intel `8086:9b41`, Mesa 25.0.7. El viewport
fue 1366×649 con DPR 1.
Registro de GPU

- **Single-player → Matches** abrió la configuración. El replay
  confirmó Mainland Tiny (128), semilla 42, semilla de IA 0, íberos
  humanos (`web_user`) contra galos con Petra (`Liscus`),
  dificultad normal, comportamiento equilibrado y conquista.
  Configuración · Replay
- Las órdenes de bayas y madera fueron aceptadas para las trabajadoras
  151 y 152. Entre la obra y la Etxe seleccionada en el turno 528 la
  comida pasó de 300 a 350 y la madera de 225 a 255, después de
  descontar 75 de la construcción. El panel mostró **Etxe, 800/800**
  y el límite de población subió de 20 a 25.
  Obra y contadores iniciales · Etxe terminada
- La orden de marcha del Ezpatari 155 hacia la base gala se ejecutó
  en el turno 535. En el turno 687 se veía el aviso de ataque de
  Liscus y el Ezpatari tenía 71/100. En el turno 732 había
  desaparecido su panel y la población íbera había bajado de 9 a 8.
  Después se centró la cámara en la base íbera.
  Ataque · Baja · Regreso a la base
- La partida terminó por conquista con **DEFEATED!** en el turno
  **6.918**, a los **23:03** de juego. El aviso declaró a Liscus
  ganador por ser el último jugador en pie y atribuyó la derrota
  íbera a la pérdida de todas sus unidades y estructuras críticas.
  Resultado · Replay completo
- **Quit and View Summary** abrió el resumen con `web_user` y
  `Liscus`. Se vieron los emblemas, la calavera y los laureles,
  con puntuaciones de 711 y 7.543. **Units** cambió la tabla y
  **Continue** volvió al menú principal. El reintento terminó
  con estado 0 del arnés.
  Resumen · Units · Menú final

La primera corrida llegó al turno 2.689 después de las órdenes
adicionales del usuario. El avance quedó detenido y después se
perdió la conexión de DevTools. La causa del cierre quedó
indeterminada. El recorrido documentado arriba corresponde al
reintento con un perfil limpio.
[Bitácora](BITACORA_PROBLEMAS.md) · [Evidencia de la primera corrida](evidencia/intento-interrumpido/)

En el reintento se registraron mallas y actores ausentes, además
de advertencias `INVALID_ENUM` de WebGL. El minimapa del observador
mostró un área magenta al final. No se observó un bloqueo de las
acciones probadas ni un fallo al abrir y usar el resumen.
Eventos · Minimapa al cierre

## Cadencia avanzada a 1×

El reintento pasó a 2× en el turno 546 y volvió a **Normal (1×)**
en el 5.811. La ventana en modo `base` mantuvo inactivos el
muestreo de CPU y la traza. De los turnos 5.880 a 6.021 se
registraron 1.233 intervalos entre entradas a callbacks de
`requestAnimationFrame`. La pestaña siguió visible y enfocada,
con la cámara en la base íbera y cero recursos HTTP en la ventana.
2× · Regreso a 1× · Fin de ventana

| Ventana desde 5.880 | Duración (s) | p99 (ms) | Pausas ≥150 ms | Exceso (ms) | Turnos avanzados |
|---|---:|---:|---:|---:|---:|
| Alfa revisada | 29,983 | **146,0** | **11** | **854,6** | **141** |
| Spike 33, base 1 | 29,970 | 224,0 | 17 | 1.652,1 | 136 |
| Spike 33, base 2 | 29,990 | 223,3 | 19 | 1.655,8 | 136 |
| Spike 33, mapas 1 | 29,954 | 149,8 | 11 | 1.127,8 | 138 |
| Spike 33, mapas 2 | 29,936 | 163,1 | 17 | 1.000,1 | 139 |

El máximo del reintento fue 432,7 ms. Los once intervalos de al
menos 150 ms sumaron 2.504,6 ms. El exceso acumulado descuenta
150 ms por intervalo. El p99 quedó cerca del rango del candidato y
un 35 % por debajo de las dos referencias base.
[Muestra cruda](evidencia/avanzada-base.json) · [Comparación procesada](evidencia/comparacion-ventanas.json)

Las condiciones de medición fueron comparables con el Spike 33.
Coincidieron el arnés en modo `base`, el navegador y GPU, el
lienzo y la cámara, el escenario, la velocidad y el turno de
inicio. En el replay del reintento, las cuatro órdenes en 6, 11,
18 y 534 coinciden en objetivos, entidades y posiciones con las
referencias. Varían los turnos exactos entre corridas y la semilla
visual de la casa.
[Referencias y método del Spike 33](../INFORME.md#comparación-gráfica-a-1)

## Regresiones y pendiente

Por identidad de binario y de módulo se aplican las cuatro regresiones
del Spike 33 al paquete entregado. Dieron **200/200, 501/501, 60/60 y
60/60** y registraron la lectura VFS del mismo SHA-256 optimizado.
El contraste histórico de 287 digests rápidos también coincide
entre base y candidato.
Los dos goldens congelados coincidieron con su manifiesto antes y
después de la prueba.
[Regresiones](../evidencia/regresiones-mapas/) · [Digests rápidos](../evidencia/contraste-tardio/) · [Integridad](evidencia/integridad.txt)

El hash completo tardío sigue pendiente. Ambas variantes se
detuvieron en el turno 5.880 porque `AttackPlan.prototype.Serialize`
en `simulation/ai/petra/attackPlan.js:2287` produjo
`deepcopy requires one argument.`
[Excepción en la base](../evidencia/contraste-tardio/full-control.txt) · [Excepción con mapas](../evidencia/contraste-tardio/full-mapas.txt)
