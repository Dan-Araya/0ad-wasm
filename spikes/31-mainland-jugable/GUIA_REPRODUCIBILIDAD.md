# Mainland Tiny desde la interfaz — Spike 31

Base del wrapper `9034207`, motor `ba9c0d3d0a` en `wasm-port`.
La partida es Mainland Tiny (128), bioma templado, semilla 42, íberos humanos
contra galos con Petra normal y equilibrada, victoria por conquista.

## Generar y servir

Partir del build visual y los overlays de los spikes 24–27. Se necesita
`0ad/binaries/system/pyrogenesis` nativo para crear los PMD y PSA,
ImageMagick para los DDS, Node 22 para el arnés y Chrome con WebGL2.

```sh
python3 spikes/20-arquitectura-assets/mainland_art.py --list-sources
python3 spikes/20-arquitectura-assets/mainland_art.py
python3 spikes/20-arquitectura-assets/gen_assets_http.py
python3 spikes/25-partida-single-player/serve_assets.py 8095 build-premake-wasm/visual/bin
```

Si quedan punteros de Git LFS, el generador enumera las rutas y los OID que
faltan. Hacer un `git -C 0ad lfs fetch --include=<rutas-separadas-por-coma>
--exclude='' origin HEAD` limitado a esas rutas, anteponiendo
`binaries/data/mods/` a cada ruta. También se puede usar
`--public-lfs /ruta/al/otro/checkout/binaries/data/mods/public`.
El generador acepta los objetos recuperados solo si su SHA-256 coincide
con el puntero. Los archivos iniciales del overlay se documentan en la
[guía del Spike 27](../27-arte-de-escena/GUIA_REPRODUCIBILIDAD.md).

Usar un perfil limpio y abrir el menú normal.

```sh
profile=$(mktemp -d /tmp/0ad-mainland.XXXXXX)
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir="$profile" --no-first-run --window-size=1280,1100 \
  --use-angle=swiftshader-webgl --enable-unsafe-swiftshader \
  'http://127.0.0.1:8095/index.html?arg=-gamesetup&arg=-session-gui'
```

En Chrome gráfico, quitar `--headless=new` y abrir la misma URL. En el menú,
cerrar el splash, elegir **Single-player → Matches**, comprobar la
configuración y pulsar **Start Game!**. En el lienzo de 1024×768 los píxeles
de abajo son relativos a la esquina superior izquierda del lienzo. Si la
cámara o las unidades se han movido, guiarse por los modelos y el panel.

## Clics de verificación

1. Clic en las bayas al noreste del centro (761, 246), en el roble a la
   derecha (954, 270) y en el centro cívico (512, 340), observando sucesivamente
   **Berries**, **Oak** e **Iltun** en el panel.
2. Seleccionar la trabajadora a la izquierda (303, 414) y enviar con clic
   derecho a las bayas. Seleccionar la otra trabajadora (341, 441) y enviar
   con clic derecho al roble. Esperar al regreso al centro. La recolección
   solo queda verificada cuando aumenta el inventario superior.
3. Seleccionar una unidad con panel de construcción. El espadachín
   **Ezpatari** inicia junto a la esquina inferior derecha del centro
   (685, 438). Pulsar **Etxe** (686, 626), colocar en suelo libre
   (820, 516) y esperar los 800/800 de salud y el aumento de población de 20
   a 25. Pulsar sobre la casa terminada para volver a seleccionarla.
4. Seleccionar **Ezpatari** sobre el terreno y dar una orden de movimiento
   hacia los galos con clic derecho en el minimapa (156, 658). El clic
   izquierdo allí mueve la cámara. Mantenerlo en cuadro o volver a pulsar
   sobre el modelo. Registrar una baja en el enfrentamiento.
5. Seguir jugando hasta el aviso automático de conquista. En la primera
   corrida, Petra llegó a la base pasada la marca de 22 minutos de juego
   mientras los trabajadores seguían recolectando. El botón del reloj
   permite acelerar a 2×. En el aviso, pulsar **Quit and View Summary**
   y comprobar que el resumen muestre las estadísticas de ambos jugadores.

Para comprobar solo los assets incorporados tras el cierre, iniciar otra
partida con el mismo índice, terminar una Etxe y usar **Self-Destruct**
primero sobre la casa y luego sobre el centro íbero. Deben verse los
escombros y el límite debe bajar de 25 a 20 y después a 0. En esa prueba
auxiliar, **Menu → Resign → Yes → Quit and View Summary** permite ver
las dos insignias del resultado.

La consola del navegador muestra `Module.wasmAssetStats.revision`. El log
de la sesión identifica las selecciones de ratón y el registro de replay
contiene las órdenes aceptadas. Se puede extraer en DevTools con lo
siguiente mientras la sesión está abierta.

```js
const log = document.querySelector("#log").textContent;
const replay = [...log.matchAll(/Replay written to '([^']+)'/g)].at(-1)[1];
copy(FS.readFile(replay + "/commands.txt", { encoding: "utf8" }));
```

## Regresiones

```sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
```

Esperados `REGRESSION OK (200/200)`, `REGRESSION OK (501/501)`,
`REGRESSION OK (60/60)` y `REGRESSION OK (60/60)`.
