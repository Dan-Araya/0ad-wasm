# Pantalla completa desde el menú principal

El canvas cubre el área de contenido de Chrome desde la coordenada
`(0, 0)`. El botón HTML **Pantalla completa** flota en la esquina superior
derecha y aparece al quedar activo `page_pregame.xml` en modo ventana.
El botón usa foco y activación nativos de HTML. El atributo `hidden`
lo retira del diseño, del orden de tabulación y de la recepción de clics.

## Generar la copia de prueba

Ejecutar desde la raíz del wrapper. Se necesita el paquete del
[Spike 41](../41-vista-panoramica/GUIA_REPRODUCIBILIDAD.md), Emscripten 4.0.10
con la caché del workspace Premake visual, Python 3 y Node.js 22. La rama
`wasm-port` parte de `d4a5abe8c1` e incorpora el parche 0097 (`4fc795ac6c`). Usar un directorio
de destino nuevo.

```bash
reference=build-premake-wasm/alpha-mainland-panoramica
package=build-premake-wasm/alpha-mainland-pantalla-completa
visual=build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
export EM_CACHE="$PWD/build-premake-wasm/emscripten-cache"
make -C "$visual" -f engine.make -j2 config=release CC=emcc CXX=em++ AR=emar
mkdir -p "$visual/bin/menu-pantalla-completa"
make -C "$visual" -f pyrogenesis.make -j2 config=release CC=emcc CXX=em++ AR=emar \
  TARGET=bin/menu-pantalla-completa/pyrogenesis-corregido.js
python3 spikes/39-diagnostico-consola/paquete.py \
  "$reference" "$visual/bin/menu-pantalla-completa" "$package"
cmp "$reference/asset-index.json" "$package/asset-index.json"
diff -qr "$reference/assets" "$package/assets"
```

El empaquetador copia el índice y el árbol de assets de la referencia,
conserva el cargador HTTP y usa el HTML actualizado y el binario visual
recompilado.

## Prueba manual en Chrome gráfico

```bash
python3 spikes/35-entrega-http/servidor.py 18243 build-premake-wasm/alpha-mainland-pantalla-completa
```

1. Abrir [Mainland](http://127.0.0.1:18243/index.html?arg=-gamesetup&arg=-session-gui).
   Ver la barra de progreso y cerrar el aviso inicial. El arte del menú
   llega a los cuatro bordes del área de contenido.
2. Pulsar **Tab** hasta enfocar **Pantalla completa** y pulsar **Enter**.
   El botón desaparece. Pulsar **Esc** para regresar a la ventana.
3. Pulsar **F11** dos veces. Chrome entra y sale de su modo de pantalla
   completa y el juego mantiene cerrado el perfilador.
4. Pulsar el botón flotante y entrar a **Single-player → Matches → Start
   Game!**. Durante la carga y en la partida el botón está oculto.
   Seleccionar una unidad, pulsar **Esc** para volver a ventana y
   seleccionar otra unidad. Pulsar **F11** para repetir el cambio de modo.
5. En modo ventana, abrir **Menu → Exit** y pulsar **Esc** para cerrar
   el diálogo de confirmación. Abrirlo de nuevo, elegir **Quit and View
   Summary** y continuar desde el resumen. El botón reaparece al regresar
   al menú principal.

## Prueba automatizada

Detener el servidor manual. Con Chrome gráfico, WebGL 2, X11,
`xprop` y las bibliotecas `libX11` y `libXtst`, ejecutar desde la raíz del wrapper.
Dejar el foco en la ventana de prueba para que Chrome reciba las teclas X11.

```bash
bash spikes/42-pantalla-completa/correr.sh fria fallo
```

Si el escritorio usa Wayland y XWayland no entrega las teclas sintéticas
al navegador, usar un escritorio X11 aislado. El visor VNC queda
restringido a un socket local dentro del directorio temporal privado.
Se necesita `Xvnc`, `mutter`, `dbus-run-session`, `xauth` y `mcookie`.
El display `:97` debe estar libre. Se puede cambiar con `WASM_X11_DISPLAY`.

```bash
bash spikes/42-pantalla-completa/escritorio-x11.sh fria fallo
```

El arnés registra las dimensiones del área de contenido y del framebuffer,
el elemento bajo el puntero en la esquina del botón, las teclas que
llegan a SDL y las coordenadas de los clics. La visita `fallo` simula un
HTTP 503 de ICU, pulsa **Reintentar** y comprueba el regreso al menú.
El directorio de evidencia se imprime al inicio.

## Regresiones de replay

La señal del menú se compila en la entrada visual de Emscripten. Ejecutar
las cuatro puertas de replay con el binario headless del Spike 41.

```bash
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

Las puertas deben devolver `REGRESSION OK` con 200, 501, 60 y 60 hashes
respectivamente. Las dos sumas deben devolver `OK`.

## Resultado gráfico

Chrome 158.0.8127.88 sobre X11 con WebGL 2 en ANGLE e Intel UHD.
El viewport inicial midió 1196 × 605 CSS, con un canvas de
1196,25 × 605 CSS y un framebuffer de 1196 × 605. En pantalla completa,
los tres midieron 1800 × 1125. El origen del canvas fue `(0, 0)` en todos
los modos. Con el botón oculto, su caja desapareció y la esquina superior
derecha recibió los clics en el canvas.

| Comprobación | Captura |
|---|---|
| Menú en ventana con foco por Tab | Menú |
| Entrada por Enter al modo del juego | Menú en pantalla completa |
| F11 de Chrome desde el menú | Menú con F11 |
| Partida en el modo del juego | Partida en pantalla completa |
| Esc devuelve la partida a ventana | Partida en ventana |
| F11 de Chrome durante la partida | Partida con F11 |
| Esc cierra el diálogo de salida en ventana | Partida tras cerrar el diálogo |
| Resumen y regreso al menú | Resumen, menú restaurado |

F11 cambió el modo propio de Chrome sin generar el atajo del perfilador
en SDL. Esc en la ventana sí llegó a SDL como `cancel` y cerró el diálogo
de salida. En los tres casos de selección, el píxel de SDL coincidió con
el esperado y el motor seleccionó la unidad que indicó su selector.
Los dos clics de regreso a ventana se enviaron sin un movimiento previo
del puntero.

| Momento de la selección | Píxel SDL | Unidad |
|---|---|---:|
| Pantalla completa del juego | (717, 396) | 159 |
| Después de Esc | (676, 223) | 158 |
| Después de volver de F11 | (703, 241) | 157 |

- Registro de acciones y geometría
- Barra de descarga y carga de partida
- [Regresiones y sumas](evidencia/regresiones.txt) e [integridad del paquete](evidencia/integridad.txt)

La visita de recuperación recibió un HTTP 503 al descargar ICU.
**Reintentar** preparó los 6.962 archivos de arranque y devolvió el
menú con el botón flotante disponible. Error y Reintentar,
menú recuperado y registro.
