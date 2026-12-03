# Diagnóstico en la consola del navegador

Ejecutar desde la raíz del wrapper. Se necesita la alfa
`build-premake-wasm/alpha-mainland-carga` del Spike 38, el workspace
Premake visual en `build-premake-wasm/visual`, Emscripten 4.0.10, Python 3,
Node.js 22 y Chrome gráfico con WebGL 2.

El motor del Spike 39 es `29123760d2` de `wasm-port`. En WASM,
`CLogger` reserva la cola visual para mensajes informativos. Los avisos y
errores siguen saliendo por el logger del motor y Emscripten los entrega
a la consola de Chrome. El renderer sigue dibujando la GUI de sesión,
que presenta los avisos del juego y el resultado de la partida. La
página muestra sus propias etapas de carga y deja el registro técnico
en DevTools.

## Generar una copia de prueba

```bash
spike=spikes/39-diagnostico-consola
ref=build-premake-wasm/alpha-mainland-carga
package=build-premake-wasm/alpha-mainland-consola
visual=build-premake-wasm/visual

source ~/emsdk/emsdk_env.sh
export EM_CACHE="$PWD/build-premake-wasm/emscripten-cache"
make -C "$visual" -f engine.make -j2 config=release CC=emcc CXX=em++ AR=emar
mkdir -p "$visual/bin/diagnostico"
make -C "$visual" -f pyrogenesis.make config=release CC=emcc CXX=em++ AR=emar \
  TARGET=bin/diagnostico/pyrogenesis-corregido.js

python3 "$spike/paquete.py" "$ref" "$visual/bin/diagnostico" "$package"
cmp "$ref/asset-index.json" "$package/asset-index.json"
diff -qr "$ref/assets" "$package/assets"
```

El destino debe ser nuevo. La copia incorpora el WASM y el JS de su
reenlace, el cargador del Spike 38 y el HTML versionado. Si Emscripten
necesita escribir su caché, copiar antes
`~/emsdk/upstream/emscripten/cache` a la ruta indicada por `EM_CACHE`.

## Abrir la partida

```bash
python3 spikes/35-entrega-http/servidor.py 18190 "$package"
```

Abrir [Mainland en Chrome](http://127.0.0.1:18190/index.html?arg=-gamesetup&arg=-session-gui).
Cerrar el cuadro inicial y elegir **Single-player → Matches → Start Game!**.
La partida predeterminada es Mainland Tiny templado, semilla 42, íberos
contra Petra gala. Tras la pantalla **Cargando partida**, el lienzo admite
entrada y mantiene sus 1024 × 768 píxeles.

Abrir DevTools en una ventana separada. Dentro del juego, pulsar **F9**,
ejecutar `warn("QA39 aviso controlado"); error("QA39 error controlado")`
y cerrar la consola interna con **F9**. Buscar `QA39` en la consola de
Chrome. Los dos mensajes deben quedar registrados mientras la partida
se ve sin la superposición técnica.

## Repetir la prueba gráfica y de recuperación

Detener el servidor manual antes de ejecutar el arnés en el mismo puerto.

```bash
work=$(mktemp -d "$PWD/build-premake-wasm/validacion-consola.XXXXXX")
export WASM_ROUTE="$spike/recorrido.mjs"
export WASM_ACTIONS="$spike/medir.txt"
WASM_FAST_DIAGNOSTIC=1 bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18190 19390 fria
WASM_PROFILE="$work/chrome-fallo" WASM_FAST_DIAGNOSTIC=1 WASM_FAIL_ASSET=/icu/icudt68l.dat \
  bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18190 19390 fallo
```

El modo de diagnóstico usa la conexión local sin limitación artificial.
La visita fría verifica la barra de descarga y el progreso de los 6.962
archivos. La segunda visita usa un perfil propio y simula un HTTP 503
para ICU. El arnés captura el mensaje y pulsa **Reintentar**. En ambas
visitas debe llegar a la partida y registrar una orden de recolección
de la trabajadora 151 sobre las bayas 167. La prueba envía dos mensajes
al logger real y captura el juego dentro del intervalo en el que antes
se dibujaban. También inyecta un aviso de ataque en el controlador de
notificaciones de la sesión y comprueba que aparece en el chat del HUD.
Las capturas, el replay y los eventos de DevTools quedan en
`$work/fria` y `$work/fallo`.

Si la preparación local tarda por la actividad del disco, apuntar
`WASM_PROFILE` a un directorio temporal en memoria, por ejemplo uno
creado con `mktemp -d /dev/shm/0ad-qa39.XXXXXX` en Linux.

## Regresiones headless

```bash
rm -f wasm-libs/obj-full/ps_CLogger.o
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

Cada replay debe imprimir `REGRESSION OK` con 200, 501, 60 y 60 hashes,
respectivamente.

Si el SDK está montado en solo lectura, ejecutar el build headless con
la caché del workspace. Este comando restablece `EM_CACHE` tras
inicializar el SDK.

```bash
export WASM_QA_CACHE="$PWD/build-premake-wasm/emscripten-cache"
bash -c 'source() { builtin source "$@"; export EM_CACHE="$WASM_QA_CACHE"; }; builtin source wasm-libs/build_engine.sh'
```

## Evidencia del 1 de diciembre de 2026

Chrome gráfico 158.0.8127.88 usó WebGL 2 sobre ANGLE e Intel UHD. El 503
de ICU quedó en la consola de Chrome. Al pulsar **Reintentar**, el arnés
recuperó el menú, vio **Cargando partida** y registró una orden
`gather` de la trabajadora 151 sobre las bayas 167 en Mainland Tiny.
Durante esa misma partida, Chrome registró el aviso y el error
controlados. La captura de la vista se guardó 1,74 s después del aviso.
El ataque simulado apareció en el chat del HUD.
Los cuatro replays headless pasaron y los SHA-256 de los dos goldens
congelados coincidieron. El índice de la alfa de referencia permitió
verificar el SHA-256 de los 6.962 assets de la copia.

- Descarga fría
- Error de descarga con Reintentar
- Menú recuperado
- Carga de la partida
- Partida sin diagnósticos superpuestos
- Aviso de ataque en el HUD
- Aviso y error registrados por DevTools
- Eventos del 503 y la recuperación
- [Regresiones y goldens](evidencia/regresiones.txt)
- [Integridad de la referencia y los assets](evidencia/integridad.txt)
