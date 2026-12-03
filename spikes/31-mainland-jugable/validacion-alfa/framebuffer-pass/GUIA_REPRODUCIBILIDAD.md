# Reproducir el bloqueo y la corrección en Chrome gráfico

Usar Node.js 22, Emscripten 4.0.10, el workspace visual Premake en `build-premake-wasm/visual` y una sesión gráfica activa. El paquete de referencia y sus hashes figuran en host.txt. Se conserva el mismo árbol HTTP con el índice `27db7235cc433b23` en todas las corridas. El directorio de perfiles del build necesita espacio para una precarga fría por corrida.

## Fallo con el paquete original

Desde la raíz del wrapper, servir el paquete.

```sh
python3 spikes/25-partida-single-player/serve_assets.py 18196 build-premake-wasm/visual/bin
```

En otra terminal, abrir cada corrida en serie y usar directorios de salida nuevos. El script crea un perfil limpio por corrida. Los clics entran por el menú y la interfaz de la partida.

```sh
qa=spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass
WASM_TRACE_UNIFORMS="$qa/traza-webgl.js" bash "$qa/probar.sh" \
  predeterminado index.html build-premake-wasm/antes-gl "$qa/acciones-traza.txt"
WASM_TRACE_UNIFORMS="$qa/traza-webgl.js" bash "$qa/probar.sh" \
  x11-gl index.html build-premake-wasm/antes-x11 "$qa/acciones-traza.txt"
```

Se espera `WebGL del lienzo` con WebGL 2 y ANGLE/OpenGL sobre la Intel UHD, el mensaje `live match started` y un `pila-cdp.json` con la aserción. La traza registra los nombres para los que WebGL devuelve `null` y el programa activo al imprimir el error. En la corrida predeterminada el script omite los flags que eligen plataforma de ventanas y backend de ANGLE.

Para resolver la pila del paquete original, reenlazar las bibliotecas **originales** de la configuración visual release.

```sh
source ~/emsdk/emsdk_env.sh
(
  cd build-premake-wasm/visual
  make -f pyrogenesis.make config=release CC=emcc CXX=em++ AR=emar \
    TARGET=bin/pyrogenesis-baseline-symbols.js LDFLAGS=--emit-symbol-map
  cmp bin/pyrogenesis.wasm bin/pyrogenesis-baseline-symbols.wasm
)
```

Buscar cada índice `$funcN` de la pila de DevTools como `N:` en `bin/pyrogenesis-baseline-symbols.js.symbols`. `columnNumber` indica el offset WASM. En este paquete, `llvm-objdump -d` muestra las instrucciones de interés en `0x773753` y `0x7ff30d`. [Pila resuelta](antes-predeterminado/pila-simbolizada.txt)

## Prueba visual de la corrección

Con el código corregido en `wasm-port`, reconstruir la biblioteca gráfica y reenlazar con nombres que permitan servir ambos binarios desde el mismo árbol de datos.

```sh
(
  cd build-premake-wasm/visual
  make -f graphics.make -j2 config=release CC=emcc CXX=em++ AR=emar
  make -f pyrogenesis.make config=release CC=emcc CXX=em++ AR=emar \
    TARGET=bin/pyrogenesis-corregido.js
  sed 's/src="pyrogenesis.js"/src="pyrogenesis-corregido.js"/' \
    bin/index.html > bin/index-corregido.html
)
WASM_TRACE_UNIFORMS="$qa/traza-webgl.js" bash "$qa/probar.sh" \
  predeterminado index-corregido.html build-premake-wasm/despues-gl "$qa/acciones-despues.txt"
head -n 8 "$qa/acciones-despues.txt" > build-premake-wasm/acciones-control.txt
WASM_TRACE_UNIFORMS="$qa/traza-webgl.js" bash "$qa/probar.sh" \
  x11-vulkan index-corregido.html build-premake-wasm/despues-vulkan build-premake-wasm/acciones-control.txt
```

En la corrida predeterminada, comparar los recursos en las capturas de inicio y de la Etxe terminada. En el replay, verificar la semilla y civilizaciones de la cabecera y las órdenes de recolección, construcción y movimiento. La última captura y el turno registrado tras mover al Ezpatari comprueban que la partida sigue activa después de terminar la Etxe. En el control, comprobar el renderer ANGLE/Vulkan, la aceptación de las órdenes de recolección y la cabecera del mismo escenario. En ambos registros, buscar `!m_InsideFramebufferPass`.

Si el servidor de caché de Chrome agota `/tmp`, comprobar que `--user-data-dir` apunta al disco del proyecto. Si el reenlace no puede escribir en la caché del SDK, copiar `~/emsdk/upstream/emscripten/cache` al workspace y exportar `EM_CACHE` con la ruta de esa copia después de cargar el SDK. Las coordenadas dependen del tamaño del lienzo y de la cámara. Si cambia la selección, usar la captura y los mensajes `session selection is now` para ubicar al constructor.

## Regresiones headless

El archivo corregido pertenece al renderer visual, excluido del build headless canónico. Ejecutar igualmente el build y los cuatro replays antes de cerrar la corrección.

```sh
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
sha256sum -c "$qa/goldens.sha256"
```

Los verificadores deben devolver `REGRESSION OK` con 200, 501, 60 y 60 hashes. La última orden comprueba los SHA-256 de los oráculos nativos congelados.

## Resultado registrado

**GO para el recorrido solicitado en Chrome gráfico con la configuración predeterminada del equipo.** La corrida final usó el commit `4a53ff2213` de `wasm-port`, un perfil limpio y el índice `27db7235cc433b23`. El lienzo confirmó WebGL 2 sobre ANGLE/OpenGL ES 3.2 en la Intel UHD del host. El paquete se sirvió como `index-corregido.html` para conservar los hashes del original. [Hashes](paquete-corregido.sha256) · Eventos

- La partida de Mainland Tiny, semilla 42, íberos contra Petra gala, aceptó las órdenes de bayas y madera. La comida pasó de **300 a 320**. La madera quedó en **235** después de gastar 75 en la casa, lo que acredita una entrega de 10. Configuración · Recursos iniciales · Replay
- El replay registró la construcción en el turno 33. La captura del turno 302 muestra la Etxe 977 seleccionada con **800/800** y el límite de población pasó de **20 a 25**. El movimiento del Ezpatari se aceptó después y el replay alcanzó el turno **320**. Etxe terminada · Sesión posterior
- X11/ANGLE Vulkan 1.4.305 también entró a partida con perfil limpio y aceptó las dos órdenes. En ambos recorridos el registro quedó libre de la aserción investigada. Eventos del control · Replay del control
- El build headless completó las cuatro regresiones con **200/200**, **501/501**, **60/60** y **60/60**. Los SHA-256 de ambos goldens coincidieron. Registro de regresiones
