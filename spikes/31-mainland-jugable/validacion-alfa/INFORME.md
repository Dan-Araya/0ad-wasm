# Validación de alfa de 0 A.D. WASM

28 de noviembre de 2026 · Mainland Tiny (128), templado, semilla 42. Íberos humanos (`web_user`) contra galos (`Liscus`) con Petra normal y equilibrada. Victoria por conquista. La partida se abrió desde **Single-player → Matches** y la cabecera del replay confirma la configuración. Configuración

## Paquete y hardware

- Wrapper `61c8d360c27a9059429427209db6fbee47728e74`. Motor `ba9c0d3d0a7e83b2877497acc7a53323927f2186` de `wasm-port`. Se sirvió el paquete existente en localhost. Los SHA-256 del HTML, el índice, el JS y el WASM identifican los archivos exactos. Host y hashes
- Chrome gráfico **153.0.8010.36**, perfil limpio por pasada, lienzo **1024×768** y viewport **1366×649** a DPR 1. El juego confirmó `Module.wasmAssetStats.revision = 27db7235cc433b2348f45d6954c4c5840677ed9a1c63f5b179fc489fb1153a6e` y **WebGL 2**.
- GPU física **Intel UHD Graphics (CML GT2)**, PCI `8086:9b41`, driver `i915` y Mesa **25.0.7**, en un Core i5-10210U. El contexto del lienzo de la partida mide `ANGLE (Intel, Vulkan 1.4.305 (Intel(R) UHD Graphics (CML GT2) (0x00009B41)), Intel open-source Mesa driver)`. El navegador se lanzó en X11 para esa pasada. En la pasada predeterminada sobre Wayland, el lienzo confirmó la misma GPU con ANGLE/OpenGL ES 3.2. Registro Vulkan · Registro OpenGL

## Partida en ANGLE/Vulkan

- Recolección y entrega. Las trabajadoras 151 y 152 recibieron órdenes de recolectar bayas y madera, respectivamente. El replay registra los destinos 167 y 927. El inventario pasó de **300 a 330 de comida** y de **225 a 245 de madera** tras gastar 75 en la casa. Recursos iniciales · Recursos tras la entrega
- Construcción. El Ezpatari 155 recibió la orden `construct` de `structures/iber/house`. El cimiento seleccionado mostró 668/800. El siguiente clic sobre la casa terminada seleccionó la entidad 977 con **800/800**, y el límite subió de **20 a 25**. Cimiento · Casa terminada
- Combate. El Ezpatari 155 salió hacia el centro galo con una orden desde el minimapa en el turno de ejecución 399. Apareció el aviso de ataque de Liscus y la población íbera cayó de **9 a 8**. Ezpatari · Ataque · Baja
- Conquista. Petra atacó la base íbera y el juego mostró **DEFEATED!** a los **24:43** (turno 7.416 en el replay). El aviso atribuye la derrota a la pérdida de todas las unidades y estructuras críticas y declara a Liscus el último jugador en pie. Ataque a la base · Derrota · Replay completo
- Resumen. Mostró a `web_user` y `Liscus`, con sus emblemas de civilización, calavera de derrota y laureles de victoria. Las puntuaciones totales fueron **774** y **9.024**. **Units** respondió y mostró nueve unidades perdidas por cada bando. **Continue** devolvió la sesión al menú principal. Insignias · Estadísticas de unidades · Regreso al menú

## Tiempos

| Intervalo | ANGLE/Vulkan | Observación |
|---|---:|---|
| Navegación → menú utilizable | **74,87 s** | El primer frame llegó a los 74,60 s y se confirmó el cierre del splash a los 74,87 s. El clic en Matches abrió la configuración a los 76,87 s. La precarga fría informó 70,46 s y 4.794 archivos. |
| Start Game! → primera orden aceptada | **21,11 s** | El motor informó el comienzo de la sesión a los 16,72 s. El arnés seleccionó la trabajadora y envió la orden de bayas, aceptada en el turno 6. La cifra incluye esos gestos y el primer render de la sesión. |
| Quit and View Summary → resumen utilizable | **0,34 s** hasta Continue habilitado | La captura confirmó el resumen visible a los **0,57 s**. El clic posterior en Units cambió la tabla, con captura de confirmación a los **1,27 s** desde el clic de salida. |

El punto inicial de cada clic es la marca de liberación del botón enviada por CDP. El primer arranque predeterminado con el perfil en disco mostró el primer frame tras 52,50 s y el menú tras cerrar el splash a los 52,80 s. Después del clic efectivo en Start Game!, el motor anunció la sesión a los 16,64 s y alcanzó la aserción a los 21,56 s. Esa pasada quedó sin confirmación de órdenes.

## Intervalos entre frames a 1×

| Ventana | Tiempo de juego (turnos) | Intervalos | Mediana | p95 | p99 | Máximo |
|---|---|---:|---:|---:|---:|---:|
| Inicio, 30,03 s | 00:06–00:35,6 (30–178) | 1.109 | **16,7 ms** | **50,1 ms** | **99,9 ms** | **300,0 ms** |
| Avanzada, 30,03 s | 19:41,8–20:09,8 (5.909–6.049) | 1.248 | **16,7 ms** | **50,0 ms** | **133,4 ms** | **400,2 ms** |

- En la primera ventana la cámara quedó fija en la base, las dos trabajadoras estaban reuniendo recursos y el Ezpatari construía la Etxe. Hubo ocho intervalos de al menos 150 ms. El máximo, al primer segundo de la muestra, coincidió con avisos WebGL `INVALID_ENUM` de `texParameter`. Otros tirones de 150–283 ms ocurrieron sin avisos contemporáneos. [Intervalos de inicio](vulkan/frames-inicio.json)
- En la ventana avanzada se mantuvo la vista de la base y la recolección continuó. El inventario pasó de 980 a 1.000 de comida y de 805 a 825 de madera. Hubo doce intervalos de al menos 150 ms, incluido el máximo de 400,2 ms a los 20,91 s de la muestra. Los mayores intervalos ocurrieron con la cámara fija, sin clics ni combates a la vista y sin avisos WebGL contemporáneos. Vista al inicio · Vista al final · [Intervalos avanzados](vulkan/frames-avanzada.json)
- El juego pasó a **2×** alrededor del turno 519 (01:44) y volvió a **1×** alrededor del turno 5.896 (19:39). La velocidad se mantuvo a 1× desde entonces. Control a 2× · Control a 1×

## Errores y arte

- Antes de la partida se observó un fallo de caché con el perfil en `/tmp` al agotarse ese volumen. Chrome abortó al fallar 327 archivos de la precarga. Un segundo perfil nuevo en el disco del proyecto completó la carga. En Wayland, activar Vulkan para Chromium produjo un aviso de incompatibilidad de esa combinación. Abortado por caché · Aviso de Wayland
- Con el backend OpenGL predeterminado, la primera sesión se detuvo en `!m_InsideFramebufferPass`, en `DeviceCommandContext.cpp:488` dentro de `UploadBufferRegion`. El motor cayó en el prompt de depuración. La respuesta de continuación por CDP no devolvió el control al arnés antes de iniciar la pasada Vulkan. Consola OpenGL
- En Vulkan aparecieron avisos `INVALID_ENUM`, faltantes de mallas de arbustos, texturas de terreno y actores de edificios y unidades galos, entre ellos la granja, torres, mercado, teatro y comerciante celta. Las acciones de recolección, construcción, selección y combate solicitadas se completaron con los modelos implicados visibles. Hubo además un fallo al abrir Diplomacia por error de puntería en la barra superior. Faltaba `special/spy` y `deepfreeze` interrumpió la apertura de ese panel. Error de Diplomacia · Consola Vulkan
- Tras declararse la derrota apareció magenta en la esquina inferior derecha del minimapa de observador. La consola informó de la textura faltante `art/textures/ui/session/icons/minimap/wonder.png` en esa transición. El cuadro de derrota, el botón del resumen y el retorno al menú siguieron operativos. Magenta al cierre

[Pasos de reproducción](REPRODUCIR.md)

## Veredicto

**GO con reservas para una alfa interna limitada a Mainland Tiny en el entorno probado con ANGLE/Vulkan sobre X11. NO-GO con el backend predeterminado de este equipo.** El bloqueo principal es la aserción de subida de buffers en ANGLE/OpenGL, que detuvo la primera partida antes de aceptar órdenes. La pasada Vulkan completó el recorrido, con una carga fría de unos 75 s y tirones de hasta 400 ms en juego avanzado.
