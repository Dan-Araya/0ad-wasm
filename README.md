# 0ad-wasm — Port de 0 A.D. a WebAssembly

Port del motor de [0 A.D.](https://play0ad.com/) (RTS, C++ + SpiderMonkey) a WebAssembly vía Emscripten.

## Estado al cierre del Spike 44

- **Juego local.** Chrome con WebGL 2 abrió Mainland Tiny con íberos humanos contra Petra gala. La configuración fija se mantuvo ante intentos de cambiarla. Los controles de funciones aplazadas quedaron deshabilitados. El resumen y el árbol de civilizaciones abrieron correctamente y una orden de movimiento llegó al replay al ejecutarse el turno.
- **Entrega HTTPS.** Se comprobaron la revisión activa, los recursos versionados y la continuidad de una descarga del Spike 43 durante el cambio de versión.
- **Validación externa en curso.** Queda documentar una partida completa desde otro equipo y otra red y el tiempo desde la navegación inicial hasta la primera orden aceptada en dos corridas, una con caché fría y otra con caché caliente.

Consulta el [índice de spikes](spikes/README.md#spike-44--opciones-disponibles-en-la-alfa-mainland) y los [resultados y capturas del Spike 44](spikes/44-opciones-alfa/evidencia/RESULTADO.md).

## Documentación

| Documento | Contenido |
|---|---|
| [Estado y camino](ESTADO_Y_CAMINO.md) | Alcance de la alfa, evidencia y validación pendiente |
| [Traspaso para la prueba externa](spikes/PROXIMO_SPIKE.md) | Protocolo para completar la partida y medir el arranque |
| [Serie de parches](0ad-patches/README.md) | 99 commits para reconstruir el motor `wasm-port` |
| [Historial de ingeniería](HISTORIAL_INGENIERIA.md) | Problemas, causas y soluciones del port |
| [Dependencias WASM](WASM_LIBS.md) | libxml2, arranque y metodología de comparación de hashes |
| [Licencia del port](LICENCIA.md) | Términos de las contribuciones propias y atribución de las capturas |
| [Avisos de terceros](AVISOS_TERCEROS.md) | Avisos de 0 A.D., SpiderMonkey, libxml2 y otros materiales |

## Construir y verificar

El motor vive en un repositorio Git independiente en `0ad/`. Aplica la
[serie de 99 parches](0ad-patches/README.md#aplicar) sobre la base upstream.
Para el build headless, prepara Emscripten 4.0.10, Node.js 22, SpiderMonkey
para WASM y libxml2 según la [guía de reproducibilidad](spikes/05-replay-determinismo/GUIA_REPRODUCIBILIDAD.md).

```sh
bash wasm-libs/build_engine.sh
(cd wasm-libs/build && node pyrogenesis.js)
```

Tras un cambio de motor o build, ejecuta las cuatro regresiones desde la raíz.
Todas deben imprimir `REGRESSION OK`.

```sh
bash wasm-libs/verify.sh                          # Mainland, 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501  # Anatolian Plateau, 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60   # Orden humana, 60/60
bash wasm-libs/verify.sh spike24b_commands.txt 60  # Orden de la GUI, 60/60
```

Los dos primeros replays usan goldens nativos congelados. Los dos replays de
órdenes son controles adicionales cotejados con el motor nativo.

El build visual usa Premake con `--emscripten=visual` y un árbol de activos
con `asset-index.json`. La [guía del Spike 43](spikes/43-defectos-alfa/GUIA_REPRODUCIBILIDAD.md)
reconstruye el paquete base y la [sección de prueba local del Spike 44](spikes/44-opciones-alfa/GUIA_REPRODUCIBILIDAD.md#construir-y-probar-localmente)
aplica el ajuste de interfaz y comprueba la alfa en Chrome.

## Alcance de esta instantánea

La instantánea reúne el código del wrapper, los parches del motor, las
recetas de construcción y evidencia seleccionada de los Spikes 43 y 44.
Los documentos históricos conservan resultados y procedimientos. Los
diagnósticos crudos de máquinas de prueba y las capturas históricas sin
revisión para exportación se conservan en el archivo privado del proyecto.
El árbol `0ad/` se obtiene por separado y los paquetes ejecutables se
generan localmente. En las recetas históricas, `$WRAPPER` representa la
ruta absoluta de este checkout.
