# Repetir la alfa interna desde index.html

La prueba del 28 de noviembre de 2026 usó el wrapper `3932961ac02a5147ebced0cbf76c4e8558e6c6ab` y el motor `4a53ff2213a1200bd930f1cac98e21443327d5b3` de `wasm-port`. Hace falta Node.js 22, Python 3, Chrome gráfico en una sesión de escritorio y una GPU física para repetir las mediciones. Los comandos parten de la raíz del wrapper. Si faltan los artefactos de entrada, construir el binario corregido con la [guía del framebuffer](../framebuffer-pass/GUIA_REPRODUCIBILIDAD.md) y el árbol HTTP del escenario con la [guía de Mainland](../../GUIA_REPRODUCIBILIDAD.md).

## Preparar y servir el paquete

Verificar el paquete corregido de referencia y copiar a un directorio nuevo. La copia de los assets sigue los enlaces del workspace para que el árbol servido sea autocontenido. El HTML corregido conserva su contenido y se publica con el nombre `index.html`.

```sh
qa=spikes/31-mainland-jugable/validacion-alfa
bin=build-premake-wasm/visual/bin
paquete=build-premake-wasm/alpha-interna-repeticion
manifest="$PWD/$qa/chrome-predeterminado/paquete.sha256"

sha256sum -c "$qa/framebuffer-pass/paquete-corregido.sha256" &&
mkdir "$paquete" &&
cp -aL --reflink=auto "$bin/assets" "$paquete/" &&
cp "$bin/index-corregido.html" "$paquete/index.html" &&
cp "$bin/"{asset-index.json,pyrogenesis-corregido.js,pyrogenesis-corregido.wasm} "$paquete/"
(cd "$paquete" && sha256sum -c "$manifest")
sha256sum -c "$qa/framebuffer-pass/goldens.sha256"
python3 spikes/25-partida-single-player/serve_assets.py 18097 "$paquete"
```

En otra terminal, abrir Chrome con un perfil nuevo en el disco del proyecto. Conservar los flags de plataforma y ANGLE en sus valores predeterminados. La precarga necesita espacio libre para Cache Storage.

```sh
mkdir -p build-premake-wasm/alpha-perfiles
perfil=$(mktemp -d "$PWD/build-premake-wasm/alpha-perfiles/interna.XXXXXX")
google-chrome --remote-debugging-port=19397 --user-data-dir="$perfil" \
  --no-first-run --no-default-browser-check --window-size=1280,1100 about:blank
```

En una tercera terminal levantar el arnés. Mantener la pestaña visible y usar el lienzo de 1024×768. Pegar las acciones de los archivos indicados en la entrada estándar. Los clics usan coordenadas del lienzo y el arnés desplaza la página cuando hace falta.

```sh
qa=spikes/31-mainland-jugable/validacion-alfa
salida=$(mktemp -d "$PWD/build-premake-wasm/alfa-evidencia.XXXXXX")
cp "$qa/chrome-predeterminado/paquete.sha256" "$salida/"
WASM_HASH_RESPONSES=1 node "$qa/medir.mjs" 19397 \
  'http://127.0.0.1:18097/index.html?arg=-gamesetup&arg=-session-gui' "$salida"
```

## Ejecutar el recorrido

1. Ejecutar las primeras dos [acciones de inicio](../acciones-inicio.txt). Confirmar WebGL 2 sobre la GPU física en `WebGL del lienzo` y comparar las cuatro entradas `respuesta HTTP recibida` con [paquete.sha256](paquete.sha256). Cada respuesta debe tener estado 200 y coincidir por nombre y hash. El contexto debe informar la revisión completa del índice `27db7235cc433b2348f45d6954c4c5840677ed9a1c63f5b179fc489fb1153a6e`. Si solo hay renderizado por software, guardar el diagnóstico y dejar pendientes las cifras de rendimiento con hardware.
2. Ejecutar las demás acciones de inicio. Entrar por **Single-player → Matches**, comprobar Mainland Tiny y esperar a que las órdenes de bayas y madera se acepten. La cabecera del replay incluye la semilla, las civilizaciones, Petra y conquista. Guardar los recursos iniciales y la primera ventana de 30 s. Si fallan gestos tras **Start Game!**, consultar la última captura, revisar las selecciones del registro y confirmar las órdenes del replay.
3. Esperar el fin de la construcción a 1× y ejecutar las primeras cuatro [acciones de partida](../acciones-partida.txt), ajustando la posición del Ezpatari si el tiempo de las órdenes cambió. Confirmar el panel de la Etxe a 800/800 y la entrega de comida y madera en los contadores. Las siguientes tres acciones aceleran a 2× y muestran el camino hacia los galos. Cuando el juego muestre el aviso de ataque en pantalla, capturarlo y verificar la caída de población. El nombre de Petra se elige al iniciar la partida. Puede diferir de Divico y el aviso aparece en el lienzo. Usar la octava acción para centrar el último ataque y volver a la base con `await click(35,667,"left","volver a la base tras la baja")`.
4. Ejecutar las [acciones de ventana avanzada](../acciones-avanzada.txt). El arnés consulta el replay cada 25 s hasta rebasar el turno 5.700. Confirmar **Normal (1×)** en la captura de velocidad y dejar la cámara en la base durante la segunda muestra de 30 s. Registrar los turnos de entrada y salida de cada ventana y los cambios de velocidad.
5. Ejecutar las [acciones de cierre](../acciones-cierre.txt). Esperar el cuadro automático de victoria o derrota y conservar el replay. Pulsar **Quit and View Summary**, verificar ambos jugadores, sus emblemas y las insignias de resultado, probar la pestaña **Units** y volver al menú con **Continue**.

Los intervalos de las muestras son diferencias entre callbacks de `requestAnimationFrame`. Los percentiles usan rango más próximo. Las marcas de eventos son monotónicas y pertenecen al arnés. Las muestras tienen un reloj distinto, el relativo a la navegación en Chrome. Evitar capturas o clics durante las muestras. Usar las marcas de clic y los mensajes de aceptación del motor para los tiempos de interacción, y las capturas para confirmar el estado visible.

También se pueden pasar las [acciones del reintento](reintento/acciones.txt) al arnés por redirección de entrada estándar. Estas verifican los cuatro hashes, cierran la observación de red tras el arranque y guardan el replay cada 25 s durante la espera a 2×. Las coordenadas corresponden al viewport y escenario descritos arriba. Si un gesto no selecciona la entidad esperada, revisar la captura y usar el recorrido interactivo.

Si una corrida se detiene, preservar el último replay y el registro. Buscar `!m_InsideFramebufferPass` si la primera orden queda bloqueada. Si se llega al resumen mediante salida manual, registrar conquista como pendiente. Los cuatro replays de regresión del motor corregido están en el registro de referencia. La comprobación de arriba verifica los dos goldens congelados.
