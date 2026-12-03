# Vista adaptable y pantalla completa

La alfa ajusta el lienzo al mayor rectángulo 4:3 que cabe debajo del botón
**Pantalla completa**. El framebuffer conserva 1024 × 768 píxeles.
El botón cambia a **Salir de pantalla completa** al entrar. El botón de
salida y Esc devuelven la vista a la ventana.

## Generar la copia de prueba

Ejecutar desde la raíz del wrapper. Se necesita la alfa del Spike 39,
el workspace Premake visual existente, Emscripten 4.0.10, Python 3,
Node.js 22 y Chrome gráfico con WebGL 2. Aplicar la serie de
`0ad-patches/` a la rama `wasm-port`, incluido el parche 0095.

```bash
reference=build-premake-wasm/alpha-mainland-consola
package=build-premake-wasm/alpha-mainland-vista
visual=build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
export EM_CACHE="$PWD/build-premake-wasm/emscripten-cache"
make -C "$visual" -f engine.make -j2 config=release CC=emcc CXX=em++ AR=emar
mkdir -p "$visual/bin/vista"
make -C "$visual" -f pyrogenesis.make config=release CC=emcc CXX=em++ AR=emar \
  TARGET=bin/vista/pyrogenesis-corregido.js
python3 spikes/39-diagnostico-consola/paquete.py "$reference" "$visual/bin/vista" "$package"
cmp "$reference/asset-index.json" "$package/asset-index.json"
diff -qr "$reference/assets" "$package/assets"
```

El destino debe ser nuevo. El empaquetador copia los assets y el cargador
de la referencia, y coloca el HTML y el motor de esta revisión.
Si la caché de Emscripten no admite escritura, se puede copiar
`~/emsdk/upstream/emscripten/cache` a la ruta indicada por `EM_CACHE`.

## Abrir y probar

```bash
python3 spikes/35-entrega-http/servidor.py 18240 build-premake-wasm/alpha-mainland-vista
```

Abrir [Mainland en Chrome](http://127.0.0.1:18240/index.html?arg=-gamesetup&arg=-session-gui).
Cerrar el cuadro inicial y elegir **Single-player**, **Matches** y
**Start Game!**. Mantener Mainland Tiny templado, semilla 42, íberos
humanos contra Petra gala. Cambiar el tamaño de Chrome durante la
partida. En ventana y en pantalla completa, seleccionar una unidad
propia, ordenar que se mueva con el clic derecho, pulsar el minimapa y
girar la rueda sobre el terreno.

## Repetir las pruebas gráficas

Detener el servidor manual si ocupa el puerto de la prueba. El escritorio
debe permitir una ventana de 1440 píxeles de ancho. El arnés abre Chrome
con un perfil propio y cambia las dimensiones de su ventana durante la
partida. También usa la consola de la sesión para consultar la cámara
y el terreno.

```bash
spike=spikes/40-vista-adaptable
package=build-premake-wasm/alpha-mainland-vista
work=$(mktemp -d "$PWD/build-premake-wasm/validacion-vista.XXXXXX")
chrome=$(command -v google-chrome)
mkdir "$work/browser-bin"
printf '#!/usr/bin/env bash\nexec %q --ozone-platform=x11 "$@"\n' "$chrome" \
  > "$work/browser-bin/google-chrome"
chmod +x "$work/browser-bin/google-chrome"
export PATH="$work/browser-bin:$PATH"
export WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-camera-probe'
export WASM_ROUTE="$spike/recorrido.mjs"
export WASM_ACTIONS="$spike/medir.txt"
export WASM_FAST_DIAGNOSTIC=1
WASM_PROFILE="$work/chrome-fria" \
  bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18241 19441 fria
WASM_PROFILE="$work/chrome-fria" WASM_FAIL_ASSET=/icu/icudt68l.dat \
  bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18241 19441 fallo
```

La primera visita comprueba las etapas de carga y los controles en
ventana pequeña, panorámica, pantalla completa y tras las salidas por
botón y por Esc. El registro de cada clic contiene la posición en Chrome
y la posición recibida por SDL. `ordenes.json` cruza la selección, el
destino consultado en el motor y la orden `walk` del replay. Las órdenes
las generan los clics en la GUI de la partida.
La segunda visita reutiliza la caché de la primera, simula HTTP 503
en ICU y repite el recorrido después de pulsar **Reintentar**.
La primera orden de la partida recuperada debe ser de recolección.
Las capturas y registros quedan en `$work/fria` y `$work/fallo`.

## Regresiones headless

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

Se esperan 200, 501, 60 y 60 hashes coincidentes y los dos SHA-256
congelados válidos.

## Resultados del 1 de diciembre de 2026

Chrome 158.0.8127.88 gráfico sobre X11, con WebGL 2 sobre ANGLE e Intel
UHD. El área de contenido y el lienzo se midieron en píxeles CSS. El
framebuffer conservó 1024 × 768 durante todo el recorrido.

| Modo | Área de contenido | Lienzo CSS aprox. | Unidad seleccionada | Píxel SDL de la orden |
|---|---:|---:|---:|---:|
| Ventana pequeña | 716 × 530 | 658 × 494 | 159 | 717, 448 |
| Ventana panorámica | 1396 × 630 | 792 × 594 | 158 | 736, 468 |
| Pantalla completa | 1708 × 960 | 1232 × 924 | 157 | 692, 495 |
| Salida por botón | 1396 × 630 | 792 × 594 | 155 | 736, 510 |
| Salida por Esc | 1396 × 630 | 792 × 594 | 153 | 680, 460 |

Los cinco destinos calculados desde el píxel SDL coincidieron con las
coordenadas de las órdenes `walk` del replay. En los cinco modos el
minimapa movió la cámara y la rueda cambió el zoom de 120 a 88.
Tras Esc, la selección se hizo con un clic que llegó sin un movimiento
previo del puntero. El 503 quedó en DevTools y **Reintentar** recuperó
la partida. El replay también registra la recolección de la trabajadora
151 sobre las bayas 167. Pasaron los cuatro replays de regresión y la
copia coincide con el índice y los 6.962 assets de la referencia.

- [Órdenes con destino y píxel SDL](evidencia/ordenes.json)
- Replay de la partida
- Registro de Chrome, controles y recuperación
- Captura del minimapa y el zoom en pantalla completa
- Descarga fría, error y Reintentar, menú recuperado y carga de la partida
- [Regresiones y goldens](evidencia/regresiones.txt) e [integridad de los paquetes](evidencia/integridad.txt)
