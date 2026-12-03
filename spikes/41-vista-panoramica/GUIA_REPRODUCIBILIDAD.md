# Vista panorámica de 0 A.D. WASM

El canvas ocupa el área que queda debajo del botón de pantalla completa.
El motor usa un píxel de framebuffer por píxel CSS, con redondeo al
entero más cercano. La escala efectiva de la GUI es el menor valor
entre `gui.scale`, el ancho dividido por 1024 y el alto dividido por
768. La cámara, el fondo y las posiciones relativas de la GUI reciben
la resolución nueva mediante `CVideoMode::ResizeWindow`.

## Generar el paquete

Ejecutar desde la raíz del wrapper. Se necesita la alfa del Spike 40,
el workspace Premake visual, Emscripten 4.0.10 con su caché de ports,
Node.js 22 y Python 3. Aplicar la serie de `0ad-patches/` en la rama
`wasm-port`, incluido el parche 0096. El directorio de destino tiene
que estar libre.

```bash
reference=build-premake-wasm/alpha-mainland-vista
package=build-premake-wasm/alpha-mainland-panoramica
visual=build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
export EM_CACHE="$PWD/build-premake-wasm/emscripten-cache"
make -C "$visual" -f engine.make -j2 config=release CC=emcc CXX=em++ AR=emar
mkdir -p "$visual/bin/panoramica"
make -C "$visual" -f pyrogenesis.make -j2 config=release CC=emcc CXX=em++ AR=emar \
  TARGET=bin/panoramica/pyrogenesis-corregido.js
python3 spikes/39-diagnostico-consola/paquete.py "$reference" "$visual/bin/panoramica" "$package"
cmp "$reference/asset-index.json" "$package/asset-index.json"
diff -qr "$reference/assets" "$package/assets"
```

Si falta la caché del workspace, copiar `~/emsdk/upstream/emscripten/cache`
a la ruta de `EM_CACHE`. El empaquetador valida el cargador HTTP antes de
copiar el índice y los assets de la referencia.

## Abrir el juego

```bash
python3 spikes/35-entrega-http/servidor.py 18242 build-premake-wasm/alpha-mainland-panoramica
```

Abrir [Mainland en Chrome](http://127.0.0.1:18242/index.html?arg=-gamesetup&arg=-session-gui).
Cerrar el aviso inicial y elegir **Single-player**, **Matches** y
**Start Game!**. El escenario de prueba es Mainland Tiny templado,
semilla 42, con íberos humanos contra Petra gala.

## Repetir la prueba gráfica y la recuperación

Detener el servidor manual si sigue usando el puerto. Se necesita
Chrome gráfico con WebGL 2 y un escritorio que permita una ventana
panorámica de unos 1440 píxeles. El arnés usa Chrome sobre X11 y un
perfil propio. En la segunda visita intercepta una petición de ICU
con HTTP 503 y pulsa **Reintentar**.

```bash
spike=spikes/41-vista-panoramica
package=build-premake-wasm/alpha-mainland-panoramica
work=$(mktemp -d "$PWD/build-premake-wasm/validacion-panoramica.XXXXXX")
chrome=$(command -v google-chrome)
mkdir "$work/browser-bin"
printf '#!/usr/bin/env bash\nexec %q --ozone-platform=x11 "$@"\n' "$chrome" \
  > "$work/browser-bin/google-chrome"
chmod +x "$work/browser-bin/google-chrome"
export PATH="$work/browser-bin:$PATH"
export WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-camera-probe'
export WASM_ROUTE="$spike/recorrido.mjs"
export WASM_ACTIONS=spikes/40-vista-adaptable/medir.txt
export WASM_FAST_DIAGNOSTIC=1
export WASM_PROFILE="$work/chrome"
bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18242 19442 fria
WASM_FAIL_ASSET=/icu/icudt68l.dat \
  bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18242 19442 fallo
```

Las capturas y los registros aparecen en `$work/fria` y `$work/fallo`.
El recorrido verifica que las cajas CSS del canvas y del área de juego
coincidan, que WebGL use sus dimensiones y que las posiciones del menú,
los recursos y el minimapa quepan en la vista. Durante la partida,
compara el píxel recibido por SDL y el destino de la orden de movimiento
del replay. También mide el cambio de cámara tras pulsar el minimapa y
el de zoom tras girar la rueda. Tras Esc, pulsa una unidad sin enviar un
movimiento del puntero previo al clic.

## Repetir las regresiones deterministas

```bash
rm -f wasm-libs/obj-full/ps_VideoMode.o
export WASM_QA_CACHE="$PWD/build-premake-wasm/emscripten-cache"
bash -c 'source() { builtin source "$@"; export EM_CACHE="$WASM_QA_CACHE"; }; builtin source wasm-libs/build_engine.sh'
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

Los cuatro replays deben devolver `REGRESSION OK`, con 200, 501,
60 y 60 hashes coincidentes. Los SHA-256 de los dos goldens deben
devolver `OK`.

## Medidas en Chrome gráfico

Chrome 158.0.8127.88 sobre X11, con WebGL 2 en ANGLE e Intel UHD.
La captura de pantalla completa mide 1367 × 768 píxeles físicos.
La barra superior del botón ocupa 36,29 píxeles CSS.

| Modo | Área de contenido CSS | Canvas CSS | Framebuffer WebGL | Escala de GUI |
|---|---:|---:|---:|---:|
| Ventana pequeña | 716 × 530 | 716,25 × 493,71 | 716 × 494 | 64,3 % |
| Ventana panorámica | 1396 × 630 | 1396,25 × 593,71 | 1396 × 594 | 77,3 % |
| Pantalla completa | 1708 × 960 | 1708,75 × 923,71 | 1709 × 924 | 100 % |

Las medidas de contenido proceden de `innerWidth` y `innerHeight`.
Las del canvas proceden de su caja CSS. Chrome informa las primeras
como enteros y conserva los subpíxeles en la segunda. Las dimensiones
internas coinciden entre el atributo del canvas y el framebuffer WebGL.

El botón y Esc restauraron el modo panorámico de 1396,25 × 593,71 CSS
y 1396 × 594 internos. Las cinco selecciones coincidieron con el
selector de entidades del motor. Los cinco destinos de movimiento
coincidieron con los del replay. El minimapa desplazó la cámara y
la rueda cambió el zoom de 120 a 88 en los cinco casos.

| Modo | Menú | Partida |
|---|---|---|
| Ventana pequeña | Menú | Partida |
| Ventana panorámica | Menú | Partida |
| Pantalla completa | Menú | Partida |
| Salida por botón | | Partida |
| Salida por Esc | | Partida |

Los contadores y el botón del menú del HUD quedaron a los extremos
superiores. El minimapa y los controles de unidades conservaron la
disposición del panel inferior del juego.

- Registro de Chrome, dimensiones y controles
- [Órdenes y píxeles de SDL](evidencia/ordenes.json) y replay
- Descarga fría y carga de partida
- [Comprobación del índice y de los 7.673 assets](evidencia/integridad.txt)
- [Cuatro regresiones y sumas de los goldens](evidencia/regresiones.txt)
- Pantalla con HTTP 503 y Reintentar y menú recuperado

## Resultado de carga y reintento

La visita fría descargó los 6.962 archivos de arranque. El recorrido
completo en la visita con caché leyó esos archivos de Cache Storage.
La prueba de fallo mostró el 503 de ICU en DevTools y ofreció
**Reintentar**. Al pulsarlo, Chrome volvió al menú, cargó Mainland
y confirmó en el replay la orden de recolección de la trabajadora 151.

Replay de la visita recuperada
