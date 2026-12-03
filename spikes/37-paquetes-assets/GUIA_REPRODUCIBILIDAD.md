# Repetir la entrega de assets en paquetes

Ejecutar desde la raíz del wrapper en Linux. Se necesita Python 3.11+,
Node.js 22, Chrome gráfico con WebGL 2 en GPU física y acceso a loopback.
El arnés mide Linux PSS a través de `/proc`. Mantener una sola ventana
de prueba y dejarla en primer plano. Reservar unos 3 GiB para el árbol
verificado, la muestra, el candidato y los perfiles. Usar tmpfs para
los paquetes, perfiles y trazas. La primera prueba en disco encontró
presión de E/S y quedó fuera de los pares.

## Referencia y muestra

```bash
set -euo pipefail
spike=spikes/37-paquetes-assets
runner=spikes/36-arranque-diferido/correr.sh
original=build-premake-wasm/alpha-mainland-arte-v2
work=$(mktemp -d /tmp/0ad-spike37.XXXXXX)
ref="$work/referencia"
python3 spikes/36-arranque-diferido/copiar_paquete.py "$original" "$ref"
python3 "$spike/paquetes.py" sample "$ref" "$work/muestra" > "$work/inventario.json"
mkdir "$work/muestras"
for mode in loose raw gzip; do
  WASM_OBSERVER="$spike/red.mjs" WASM_ROUTE="$spike/muestra.mjs" \
    WASM_SAMPLE_MODE="$mode" WASM_PROFILE="$work/muestras/profile-$mode" \
    bash "$runner" "$work/muestra" "$work/muestras" 18175 19375 "$mode"
done
python3 "$spike/resumir.py" loose="$work/muestras/loose" \
  raw="$work/muestras/raw" gzip="$work/muestras/gzip" > "$work/muestras.json"
```

La selección ordena cada extensión por tamaño y ruta. Toma un elemento
por cada bloque de ocho y siempre incluye las familias pequeñas. El
inventario incluye el número y tamaño de los archivos en la población y
la muestra, y la suma gzip por archivo a nivel 6. Los tres recorridos
escriben los mismos 880 archivos en el MEMFS que usa el binario original
y comprueban sus SHA-256 después de detener el cronómetro. Deben aparecer
880, 12 y 12 peticiones de assets, respectivamente. La tabla HTTP de
cada muestra también admite las peticiones de entrada y favicon.

## Pares gráficos

```bash
python3 "$spike/paquetes.py" candidate "$ref" "$work/candidato"
cmp "$ref/pyrogenesis-corregido.wasm" "$work/candidato/pyrogenesis-corregido.wasm"
mkdir "$work/comparacion"
bash "$spike/comparar.sh" "$ref" "$work/candidato" "$work/comparacion"
```

El empaquetador comprueba tamaño y SHA-256 de los 6.962 originales.
Con el índice `6129c5db1aac1d37…` debe generar 98 paquetes y
192.785.979 bytes de cuerpos HTTP. Cada paquete contiene hasta 6 MiB
decodificados. Agrupa por pertenencia a los perfiles del índice y
conserva los tamaños y las rutas lógicas. El cargador comprueba SHA-256
del paquete antes de montarlo. Se permiten hasta ocho paquetes en
curso. Usa gzip si reduce el paquete al menos un 2 %. Guarda en Cache
Storage la representación de la descarga.

El arnés usa HTTP/1.1 local y el perfil CDP del Spike 36 de 100 Mbit/s,
20 Mbit/s de subida y 20 ms de latencia. Alterna el orden de los pares,
reinicia Chrome entre visitas y conserva el perfil y el origen de cada
par frío/caliente. Registra el renderer WebGL del lienzo. Pulsa Start
Game al habilitarse y comprueba la orden `gather` de la trabajadora 151
sobre el arbusto 167 en el replay. La primera fría de cada variante
también explora la base gala y guarda ambas bases.

## Repetición en orden inverso

Para repetir el par que quedó afectado por E/S, usar perfiles nuevos
y el mismo puerto para las dos visitas de cada variante.

```bash
mkdir "$work/cand3" "$work/ref3"
for variant in cand3 ref3; do
  package="$ref"
  if [[ "$variant" == cand3 ]]; then package="$work/candidato"; fi
  for visit in fria cache; do
    WASM_OBSERVER="$spike/red.mjs" WASM_ROUTE="$spike/recorrido.mjs" \
      WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-asset-probe' \
      bash "$runner" "$package" "$work/$variant" 18176 19376 "$visit"
  done
done
python3 "$spike/resumir.py" cand3-fria="$work/cand3/fria" \
  cand3-cache="$work/cand3/cache" ref3-fria="$work/ref3/fria" \
  ref3-cache="$work/ref3/cache" > "$work/repeticion.json"
```

## Fallo y SHA-256 de MEMFS

```bash
mkdir "$work/recuperacion"
pack=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["packs"][2]["path"])' \
  "$work/candidato/asset-index.json")
WASM_FAIL_ASSET="$pack" WASM_AUDIT_MOUNT=1 WASM_FAST_DIAGNOSTIC=1 \
  WASM_OBSERVER="$spike/red.mjs" WASM_ROUTE="$spike/recorrido.mjs" \
  WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-asset-probe' \
  bash "$runner" "$work/candidato" "$work/recuperacion" 18177 19377 fallo
python3 "$spike/resumir.py" recuperacion="$work/recuperacion/fallo"
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

El servidor conserva las respuestas de la prueba en loopback. DevTools
sirve un 503 sintético una vez y el arnés pulsa **Reintentar** después de
confirmar que el motor sigue bloqueado. Deben registrarse 98 montajes,
99 intentos y un reintento. Tras confirmar el escenario y la orden, el
auditor lee cada ruta de MEMFS y coteja el SHA-256 de los 6.962 cuerpos.
Las sumas de los goldens son una verificación de integridad. El spike
usa el mismo binario visual y un cargador experimental generado por el
wrapper.

Para investigar un fallo, revisar primero `acciones.log`,
`eventos.jsonl`, `http.jsonl`, `chrome.log` y `servidor.log`. Si el
lienzo cae en SwiftShader, abrir Chrome en la sesión de escritorio con
acceso a `/dev/dri`. Si cambia el espacio visible del lienzo, revisar
los clics del arnés y la escala. Si cambia el SHA-256 del índice o del
JavaScript original, usar el paquete y la revisión indicados.

## Partida completa y observador

```bash
mkdir "$work/conquista"
WASM_ACTIONS="$spike/conquista.txt" WASM_FAST_DIAGNOSTIC=1 \
  WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-asset-probe&arg=-camera-probe' \
  bash "$runner" "$work/candidato" "$work/conquista" 18178 19378 partida
```

El recorrido reutiliza los gestos del Spike 34. Selecciona la
velocidad 2× en partida y espera el resultado natural por conquista.
En el diálogo final, **Stay** conserva la sesión para inspeccionar
el minimapa y el terreno desde el observador. **Menu → Summary**
debe mostrar los dos jugadores, sus insignias y puntuaciones. La
prueba visual se ejecuta fuera del cronometraje de arranque.

## Replays de regresión

```bash
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
```

Los cuatro deben imprimir `REGRESSION OK` con 200, 501, 60 y 60
hashes, respectivamente. El experimento no requiere recompilar el
motor. Se usó el binario headless existente para estas comprobaciones.
