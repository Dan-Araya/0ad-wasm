# Repetir las ventanas de tirones de la alfa interna

La prueba usa el paquete `build-premake-wasm/alpha-interna` del wrapper
`9396165b9b5843a595ddce9b194e8a2e2e223500` y del motor
`4a53ff2213a1200bd930f1cac98e21443327d5b3` en `wasm-port`.
Hace falta una sesión de escritorio y Chrome gráfico con GPU física, Node
22 y Python 3. Para regenerar el paquete seguir la
[guía de la alfa](../31-mainland-jugable/validacion-alfa/chrome-predeterminado/GUIA_REPRODUCIBILIDAD.md).
Ejecutar los comandos desde la raíz del wrapper.

## Identidad y símbolos

Completar el enlace antes de abrir las ventanas de medida. El objetivo
de enlace vive en un directorio separado. El WASM servido es siempre el
de `alpha-interna`.

```bash
qa=spikes/31-mainland-jugable/validacion-alfa
experimento="$PWD/build-premake-wasm/tirones-alfa"
paquete="$PWD/build-premake-wasm/alpha-interna"
manifest="$PWD/$qa/chrome-predeterminado/paquete.sha256"
mkdir -p "$experimento/simbolos"
(cd "$paquete" && sha256sum -c "$manifest")
sha256sum -c "$qa/framebuffer-pass/goldens.sha256"
git rev-parse HEAD
git -C 0ad rev-parse HEAD

source ~/emsdk/emsdk_env.sh
export EM_CACHE="$PWD/build-premake-wasm/emscripten-cache"
make -C build-premake-wasm/visual -f pyrogenesis.make config=release \
  CC=emcc CXX=em++ AR=emar LDFLAGS=--emit-symbol-map \
  TARGET="$experimento/simbolos/pyrogenesis-corregido.js"
cmp "$paquete/pyrogenesis-corregido.wasm" "$experimento/simbolos/pyrogenesis-corregido.wasm"
cmp "$paquete/pyrogenesis-corregido.js" "$experimento/simbolos/pyrogenesis-corregido.js"
```

El workspace de enlace debe conservar los objetos que produjeron el
paquete. Si `cmp` falla, comprobar la rama, las bibliotecas, los flags
y el SDK antes de simbolizar. El mapa comprimido de la corrida permite
analizar los archivos guardados sin reenlazar.

## Captura en Chrome

Servir el paquete en una terminal.

```bash
python3 spikes/25-partida-single-player/serve_assets.py 18097 build-premake-wasm/alpha-interna
```

Para cada modo iniciar una instancia gráfica con perfil nuevo en el disco
del proyecto. Cerrar esa instancia al finalizar la corrida. Mantener la
pestaña visible y enfocada, el lienzo de 1024×768 y la cámara en la base
durante la medición. Evitar compilar o ejecutar otra partida a la vez.

```bash
mkdir -p build-premake-wasm/alpha-perfiles
perfil=$(mktemp -d "$PWD/build-premake-wasm/alpha-perfiles/tirones.XXXXXX")
google-chrome --remote-debugging-port=19397 --user-data-dir="$perfil" \
  --no-first-run --no-default-browser-check --window-size=1280,1100 about:blank
```

En otra terminal, ejecutar el modo elegido. `control` toma las ventanas
base. `perfil` toma ventanas de CPU, una traza temprana separada y
una traza avanzada con CPU. `temprana` toma solo la base temprana. Cada
vez se entra por Single-player → Matches, con Mainland Tiny, semilla 42,
íberos contra galos con Petra y conquista. El recorrido reutiliza las
órdenes de recolección, construcción y desplazamiento del reintento.
Los turnos de ejecución de las órdenes se guardan en el replay.

```bash
qa=spikes/31-mainland-jugable/validacion-alfa
spike=spikes/32-tirones-alfa
modo=control
salida=$(mktemp -d "$PWD/build-premake-wasm/tirones-alfa/${modo}.XXXXXX")
cp "$qa/chrome-predeterminado/paquete.sha256" "$salida/"
bash "$spike/acciones.sh" "$modo" > "$salida/acciones.txt"
WASM_FAIL_FAST=1 WASM_HASH_RESPONSES=1 node "$qa/medir.mjs" 19397 \
  'http://127.0.0.1:18097/index.html?arg=-gamesetup&arg=-session-gui' "$salida" \
  < "$salida/acciones.txt" 2>&1 | tee "$salida/acciones.log"
```

Confirmar que los cuatro recursos HTTP dieron estado 200 y el hash
esperado, y que el lienzo informa WebGL 2, ANGLE/OpenGL sobre Mesa Intel
UHD y revisión `27db7235cc433b2348f45d6954c4c5840677ed9a1c63f5b179fc489fb1153a6e`.
Si Chrome no tiene acceso al dispositivo físico, guardar el evento de
GPU y el resultado del lienzo para documentar el impedimento.

El tramo intermedio va a 2×. `eventos.jsonl` registra el turno de cambio
y el regreso a 1×. La captura `17-velocidad-1x.webp` muestra la selección
Normal (1×). Las ventanas avanzadas de referencia arrancan al alcanzar
el turno 5.880. Revisar `acciones.log` y la cámara si falla un gesto.
Los tiempos de las órdenes humanas pueden variar con la latencia de los
gestos. Verificar los turnos reales de cada muestra antes de comparar.

## Alinear y auditar los picos

```bash
spike=spikes/32-tirones-alfa
simbolos="$spike/evidencia/pyrogenesis-corregido.js.symbols.gz"
python3 "$spike/analizar.py" "$salida" --symbols "$simbolos" \
  --output "$salida/picos.json"
```

Para verificar las muestras recogidas, usar como `salida` cualquiera de
`evidencia/corrida`, `evidencia/temprana` o `evidencia/perfil` bajo
este directorio. Las trazas versionadas mantienen las marcas, la
identidad de los hilos y los eventos completos de al menos 1 ms que
solapan la ventana en el hilo principal, GPU, compositor o navegador.
Usar `--extract-traces DIRECTORIO` para generar el mismo recorte de una
traza completa. Los archivos originales quedan bajo
`build-premake-wasm/tirones-alfa` y sus sumas están en los manifiestos de
las corridas.

Cada archivo de muestra conserva los pares `[timestamp rAF, entrada al
callback]`, las escrituras `turn N 200` y los avisos del motor en el
mismo reloj relativo a la navegación. La escritura del replay precede
a `CSimulation2::Update`. Una pausa entre callbacks puede desplazarse
al intervalo de rAF siguiente cuando Chrome entrega un timestamp
anterior a la ejecución real del callback. Se conservan ambos intervalos.
El cruce con stacks, turnos y avisos se hace entre entradas reales a los
callbacks.

El perfil de CPU contiene `startTime` y `timeDeltas` en microsegundos.
Restar el `NavigationStart` monotónico de CDP y comprobarlo contra las
cotas de calibración que rodean la muestra. En una traza usar también
las marcas `-inicio` y `-fin` de User Timing para validar la alineación.
El analizador verifica la continuidad de turnos, la cobertura temporal
del perfil y que Chrome no haya señalado pérdida de eventos de traza.
Detalla todos los intervalos de al menos 150 ms de cualquiera de las
dos series. Las pilas son muestras, con los huecos del muestreador
reportados aparte. Para cada evento de traza muestra el solape temporal
con el pico y, si Chrome lo registró, el tiempo de CPU de hilo del
evento completo.

Para inspeccionar Chrome, abrir el `.cpuprofile` descomprimido o
importar `.trace.json.gz` en Performance. El informe JSON de análisis
mapea los índices WASM del perfil al nombre nativo. En la traza, seguir
los procesos y los hilos desde las marcas del arnés. Una llamada de
WebGL indica trabajo enviado por el hilo principal. La ejecución en
GPU, la espera dentro de Chrome y la falta de tiempo de CPU son
observaciones distintas. Si un pico queda sin pila representativa,
buscar la tarea coincidente en el hilo principal, Viz, compositor y
GPU y comprobar si la traza ofrece tiempo de hilo además de tiempo
de pared.

Para comprobar el aviso histórico, verificar que el XML exista en el
motor y que ambas búsquedas del final tengan salida vacía.

```bash
actor=art/actors/units/gauls/cavalry_swordsman_b_m.xml
test -f "0ad/binaries/data/mods/public/$actor"
! rg -F "$actor" build-premake-wasm/alpha-interna/asset-index.json
find build-premake-wasm/alpha-interna/assets -path "*/$actor"
```

La comprobación de hashes de los goldens se puede repetir después de la
captura. Este diagnóstico no requiere recompilar ni modificar el motor.
