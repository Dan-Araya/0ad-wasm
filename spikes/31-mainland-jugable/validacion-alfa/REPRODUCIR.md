# Repetir la validación en Chrome gráfico

Paquete ya generado del Spike 31, wrapper `61c8d360c27a9059429427209db6fbee47728e74` y motor `ba9c0d3d0a7e83b2877497acc7a53323927f2186`. Los SHA-256 de los archivos servidos y la identificación del host están en host.txt. Usar Node.js 22 y abrir los comandos desde la raíz del wrapper. El disco donde se crea el perfil necesita espacio para la caché fría.

```sh
python3 spikes/25-partida-single-player/serve_assets.py 18095 build-premake-wasm/visual/bin
```

En otra terminal, abrir Chrome en la sesión gráfica. Los flags de X11 y Vulkan corresponden a la segunda pasada en la Intel UHD. Para intentar la ruta predeterminada, omitir esos tres flags y usar un perfil limpio distinto.

```sh
mkdir -p build-premake-wasm/alpha-perfiles
perfil=$(mktemp -d "$PWD/build-premake-wasm/alpha-perfiles/alfa.XXXXXX")
google-chrome --remote-debugging-port=19334 --user-data-dir="$perfil" \
  --no-first-run --no-default-browser-check --window-size=1280,1100 \
  --ozone-platform=x11 --use-angle=vulkan --enable-features=Vulkan about:blank
```

En una tercera terminal, ejecutar el arnés. Escribe los eventos y capturas a un directorio nuevo.

```sh
node spikes/31-mainland-jugable/validacion-alfa/medir.mjs 19334 \
  'http://127.0.0.1:18095/index.html?arg=-gamesetup&arg=-session-gui' \
  /ruta/con/espacio/evidencia-alfa
```

El arnés recibe una acción JavaScript por línea en su entrada estándar. Los controles se accionan mediante clics de Chrome con coordenadas del lienzo de 1024×768. El arnés desplaza la página cuando un control queda fuera del área visible. La simulación y la configuración de la partida pasan por la interfaz habitual. El código de página leído por CDP se usa para identificar el contexto WebGL, muestrear `requestAnimationFrame` y copiar el replay desde MEMFS.

Las marcas de `eventos.jsonl` son milisegundos monotónicos del arnés. Las dos muestras conservan los intervalos crudos y usan percentiles por rango más próximo. Su reloj es el del navegador desde la navegación, distinto del origen de las marcas del arnés. Cada muestra tiene dos marcas de turno en el registro. El bucle visual de este binario se programa con `emscripten_set_main_loop(..., 0, ...)`. Los intervalos describen la cadencia de callbacks del navegador bajo carga del juego. Las capturas se hacen fuera de las ventanas de muestreo.

1. Ejecutar [las acciones de arranque](acciones-inicio.txt) para entrar por el menú, confirmar el renderer, enviar las órdenes de recolección, construir la casa y muestrear 30 segundos a 1×.
2. En [las acciones de partida](acciones-partida.txt), esperar hasta que la casa esté terminada y comprobar el panel de selección. Usar la posición en terreno del constructor cuando haya cambiado. Tras enviarlo hacia los galos, esperar al aviso **You have been attacked by Liscus!** antes de centrar la cámara con la tecla de último ataque. Comprobar si la población disminuye. Las coordenadas de la cámara y las unidades dependen de cuándo se da cada orden.
3. Ejecutar [las acciones de la ventana avanzada](acciones-avanzada.txt) y comprobar en la captura de velocidad que la interfaz vuelve a **Normal (1×)**. El arnés lee el último turno del archivo de replay cada 25 segundos hasta rebasar el umbral de 5.700.
4. Ejecutar [las acciones de cierre](acciones-cierre.txt) con la partida activa. El arnés espera al aviso automático, conserva la captura y el replay, abre el resumen, pulsa **Units** para probar que responde y vuelve al menú con **Continue**.
