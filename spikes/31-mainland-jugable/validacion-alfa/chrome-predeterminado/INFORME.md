# Alfa interna de 0 A.D. single-player en Chrome

28 de noviembre de 2026. Mainland Tiny (128), bioma templado, semilla 42. `web_user` con íberos contra Divico con galos, Petra normal y equilibrada. Condición de victoria por conquista. Configuración · Replay del reintento

**GO con reservas** para la alfa interna de este escenario desde `index.html` en el entorno probado. El reintento con Chrome predeterminado llegó a derrota por conquista, abrió el resumen y volvió al menú. Las reservas son el cierre inexplicado de la primera sesión de Chrome, los tirones a 1× y los recursos visuales ausentes.

## Paquete y equipo

- Wrapper `3932961ac02a5147ebced0cbf76c4e8558e6c6ab` en `main` y motor `4a53ff2213a1200bd930f1cac98e21443327d5b3` en `wasm-port`. El paquete autocontenido quedó en `build-premake-wasm/alpha-interna`. Se copió el HTML corregido a `index.html` y se conservaron los nombres del JS y WASM corregidos.
- Chrome recibió del servidor local los cuatro archivos con HTTP 200, sin caché de disco ni service worker. Los SHA-256 de sus cuerpos, leídos por DevTools, coincidieron con los del paquete. El índice en ejecución fue `27db7235cc433b2348f45d6954c4c5840677ed9a1c63f5b179fc489fb1153a6e`. Coincidieron también el tamaño y el SHA-256 de sus 4.794 archivos únicos. [SHA-256 del paquete](paquete.sha256) · Respuestas de Chrome · [Integridad de los assets](integridad-assets.txt)
- Chrome gráfico **153.0.8010.36**, Fedora 41 x86_64, sesión Wayland, perfil limpio en el disco del proyecto. El lienzo fue de 1024×768, con viewport de 1366×649 y DPR 1. Se usaron los valores predeterminados de Chrome para plataforma de ventanas y ANGLE. Host
- El lienzo confirmó **WebGL 2** y `ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL ES 3.2)`. Chrome informó el dispositivo físico Intel `8086:9b41`, Mesa **25.0.7** y compositing acelerado. El driver del host fue `i915`. Esta comprobación precedió ambas muestras. GPU y WebGL del lienzo

## Recorrido

- El menú abrió **Single-player → Matches**. La pantalla de configuración mostró Mainland, Tiny y conquista. La cabecera del replay confirmó semilla 42, tamaño 128 y civilizaciones. Menú · Configuración
- Dos trabajadoras, entidades 151 y 152, recibieron las órdenes de bayas y madera. Al seleccionar la Etxe, la comida había subido de **300 a 320** y la madera de **225 a 235** tras pagar los 75 de la construcción. El Ezpatari 155 construyó la Etxe, seleccionada a **800/800** en el turno 277. El límite de población pasó de **20 a 25**. Inventario inicial · Obra · Etxe terminada
- El Ezpatari recibió una orden de movimiento hacia la base gala con ejecución en el turno 286. En el turno 440 el aviso **You have been attacked by Divico!** aparece con el Ezpatari seleccionado a 82/100. En el turno 489 desaparece su panel y la población íbera baja de **9 a 8**. Ataque · Baja
- Petra tomó la base. El juego mostró **DEFEATED!** a los **24:27**, con el replay en el turno **7.336**. El aviso atribuye la derrota a la pérdida de todas las unidades y estructuras críticas y declara a Divico ganador por ser el último jugador en pie. Resultado de conquista · Replay
- **Quit and View Summary** abrió la tabla con `web_user` y `Divico`, sus emblemas de civilización, calavera de derrota y laureles de victoria. Las puntuaciones fueron **718** y **9.161**. **Units** cambió la tabla y mostró nueve unidades perdidas por los íberos y siete por los galos. **Continue** volvió al menú principal. Insignias · Units · Menú

## Tiempos de interacción

| Intervalo | Tiempo | Evidencia |
|---|---:|---|
| Navegación → menú utilizable | **50,59 s** | El clic de Single-player abrió el submenú. Primer frame a 47,87 s y página del splash retirada a 50,07 s. Matches abrió la configuración a los 52,09 s. |
| Start Game! → primera orden aceptada | **28,91 s** | El motor anunció la sesión a los 18,51 s. El intervalo medido incluye los gestos del arnés hasta la aceptación de la orden de bayas, con turno de ejecución 25. |
| Quit and View Summary → resumen visible y utilizable | **0,60 s** | Continue estaba habilitado a los 0,37 s. La captura a los 0,60 s acredita el resumen visible y la siguiente captura confirma el cambio a Units a los 1,37 s del clic de salida. |

La precarga declaró **43,73 s** para los 4.794 archivos. Los tiempos incluyen la instrumentación CDP y los gestos del arnés. Eventos y marcas de clic

## Cadencia a 1×

| Ventana | Turnos | Duración | Intervalos | Mediana | p95 | p99 | Máximo |
|---|---:|---:|---:|---:|---:|---:|---:|
| Inicio | 71–222 | 30,00 s | 844 | 16,7 ms | 99,9 ms | 166,4 ms | 366,3 ms |
| Avanzada | 5.880–6.011 | 30,05 s | 915 | 16,7 ms | 83,3 ms | 283,0 ms | 549,5 ms |

Con la cámara en la base, las trabajadoras recogían recursos y el Ezpatari construía. Hubo **nueve intervalos de al menos 150 ms**. El mayor terminó a los 18,55 s de la muestra. Los intervalos provienen de `requestAnimationFrame` con la pestaña visible. [Muestra temprana](reintento/frames-inicio.json)

En la ventana avanzada la cámara siguió fija sobre la base, con recolección activa y el contador de población en ocho. Se registraron **24 intervalos de al menos 150 ms**. El máximo terminó a los 26,42 s de la muestra, cerca de los avisos del actor ausente del espadachín de caballería galo. El registro permite situar los dos eventos en la ventana, con la causa del tirón pendiente de un perfil. Inicio de ventana · Fin de ventana · [Muestra avanzada](reintento/frames-avanzada.json)

El control se ajustó a **2×** alrededor del turno 307 (01:01 de simulación) y volvió a **1×** alrededor del turno 5.872 (19:34). Velocidad intermedia · Vuelta a velocidad normal

## Primera corrida interrumpida

La primera corrida verificó los cuatro hashes, la Etxe terminada, la entrega de recursos y la baja. Su último frame comprobado fue del turno 740. Chrome cerró la sesión antes de la ventana avanzada. El perfil registró `SessionEnded` y la causa quedó indeterminada. En esa corrida el menú se pudo usar en **56,00 s**, la primera orden se aceptó **34,71 s** después de **Start Game!** y la primera muestra llegó a **383,0 ms** de máximo. El reintento partió de otro perfil limpio. Última captura · [Diagnóstico del cierre](cierre-chrome.txt) · [Muestra temprana de la primera corrida](frames-inicio.json)

## Consola y arte

En la configuración se superpusieron avisos de páginas de ayuda y atajos ausentes. En partida se registraron `INVALID_ENUM` de WebGL, mallas ausentes de minas y arbustos, texturas de acantilados y el actor de una granja gala. La comida, la madera, la Etxe y el Ezpatari se pudieron identificar en el recorrido. Consola · [Bitácora](BITACORA_PROBLEMAS.md)

Al declarar la derrota, apareció magenta en la esquina inferior derecha del minimapa del observador. La consola informó de la textura ausente `art/textures/ui/session/icons/minimap/wonder.png`. El cuadro de derrota y los controles del resumen siguieron operativos. Ninguna de las corridas registró la aserción `!m_InsideFramebufferPass`. Minimapa al cierre · Consola

## Prioridad de la siguiente iteración

Perfilar los tirones a 1×, en especial en la segunda mitad de la partida. Entre ventanas el p99 pasó de 166,4 a 283,0 ms, y los intervalos de al menos 150 ms pasaron de 9 a 24 en 30 s. El peor intervalo avanzado duró 549,5 ms con la cámara fija. La carga fría también pesó, con 50,59 s hasta la interacción en el menú y 43,73 s de precarga informada. [Muestra temprana](reintento/frames-inicio.json) · [Muestra avanzada](reintento/frames-avanzada.json) · Medición de carga

Los dos goldens congelados coincidieron por SHA-256. El paquete reutiliza el binario corregido y los resultados de las cuatro regresiones de ese motor. Goldens · Regresiones del motor corregido · [Pasos de reproducción](GUIA_REPRODUCIBILIDAD.md)
