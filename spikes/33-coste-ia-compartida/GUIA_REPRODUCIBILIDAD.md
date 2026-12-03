# Reproducir el desglose de la IA compartida

Ejecutar desde la raíz del wrapper. Se partió del wrapper `f41fe26` y del
motor `4a53ff2213` en `wasm-port`. Se necesita la alfa interna del
[Spike 31](../31-mainland-jugable/validacion-alfa/chrome-predeterminado/GUIA_REPRODUCIBILIDAD.md),
una sesión de escritorio Wayland con Chrome gráfico sobre la GPU física,
Node 22 y Python 3. Para las regresiones se necesita el build headless
canónico de `wasm-libs/build`.

```bash
spike=spikes/33-coste-ia-compartida
work=$(mktemp -d "$PWD/build-premake-wasm/spike33.XXXXXX")
base=build-premake-wasm/alpha-interna
qa=spikes/31-mainland-jugable/validacion-alfa
api=0ad/binaries/data/mods/public/simulation/ai/common-api

git rev-parse HEAD
git -C 0ad rev-parse HEAD
(cd "$base" && sha256sum -c "../../$qa/chrome-predeterminado/paquete.sha256")
sha256sum -c "$qa/framebuffer-pass/goldens.sha256"
mkdir -p "$work/agrupado" "$work/mapas"
```

## Diagnóstico gráfico

```bash
python3 "$spike/paquete.py" "$base" "$work/diagnostico" "$spike/diagnostico.js" --append
bash "$spike/correr.sh" "$work/diagnostico" "$work/diagnostico-repetido"
python3 "$spike/resumir.py" "$work/diagnostico-repetido"
```

El arnés reutiliza las acciones, la captura y el analizador del Spike 32.
Abre `index.html?arg=-gamesetup&arg=-session-gui`, entra a Mainland Tiny
con semilla 42, íberos contra Petra gala y conquista, y aplica las
órdenes originales. Mantener Chrome en primer plano. La pérdida de foco
puede pausar la partida. La vista permanece centrada en la base íbera.
El avance intermedio va a 2× y vuelve a 1× alrededor del turno 5.800.
La ventana empieza después del turno 5.880 y dura 30 segundos.

La revisión del índice de diagnóstico tiene que ser la que imprimió
`paquete.py`. Esperar `SPIKE33 DIAGNOSTICO ACTIVO` al iniciar la IA y
líneas `SPIKE33 {…}` con una fila por actualización entre los 1.174.000
y los 1.260.000 ms de simulación. El filtro del analizador conserva las
filas emitidas dentro de la ventana. El contador de repetición indexa por
ID de entidad e identidad de colección e incluye las reevaluaciones
desde creación, metadatos y propiedades. Los tiempos usan `Date.now()`
dentro de SpiderMonkey, con resolución de 1 ms. El coste del conteo
forma parte de `entitiesMs`. `rebuildMs` está incluido en `resourceMs`.

El replay auxiliar se puede repetir por separado para comprobar la
instrumentación o ampliar el rango de observación.

```bash
python3 "$spike/headless.py" wasm-libs/build "$work/headless-diag" \
  "$work/diagnostico/assets/data/mods/public/simulation/ai/common-api/shared.js" \
  --replay spikes/32-tirones-alfa/evidencia/corrida/partida.commands.txt.gz
(cd "$work/headless-diag" && node pyrogenesis.js -replay=spike33_commands.txt) > "$work/headless-diag.log"
```

Para separar el origen de los despachos en el mismo replay, combinar
el diagnóstico con `despachos.js`. La comparación de despachos usa
los contadores, sin comparar tiempos con Chrome.

```bash
mkdir -p "$work/despachos"
cat "$work/diagnostico/assets/data/mods/public/simulation/ai/common-api/shared.js" \
  "$spike/despachos.js" > "$work/despachos/shared.js"
python3 "$spike/headless.py" wasm-libs/build "$work/headless-despachos" \
  "$work/despachos/shared.js" \
  --replay spikes/32-tirones-alfa/evidencia/corrida/partida.commands.txt.gz
(cd "$work/headless-despachos" && node pyrogenesis.js -replay=spike33_commands.txt) > "$work/headless-despachos.log"
```

## Agrupamiento y candidato de mapas

Partir de los dos scripts exactos del commit del motor de referencia.

```bash
git -C 0ad show 4a53ff2213:binaries/data/mods/public/simulation/ai/common-api/shared.js \
  > "$work/agrupado/shared.js"
git -C 0ad show 4a53ff2213:binaries/data/mods/public/simulation/ai/common-api/map-module.js \
  > "$work/mapas/map-module.js"
patch "$work/agrupado/shared.js" < "$spike/agrupamiento-descartado.patch"
patch "$work/mapas/map-module.js" < "$spike/mapas.patch"
node --experimental-vm-modules "$spike/estados-intermedios.mjs" "$api" "$work/agrupado/shared.js"
node "$spike/mapas-equivalencia.mjs" "$base/assets/data/mods/public/simulation/ai/common-api/map-module.js" "$work/mapas/map-module.js"
```

La primera prueba registra dos diferencias verificadas de pertenencia.
La segunda compara los contenidos completos de los mapas después de cada
adición. Cubre recorte en bordes, caída lineal y cuadrática, valores
constantes, saturaciones, fracciones y aportes negativos.

## Comparación sin perfilador

```bash
python3 "$spike/paquete.py" "$base" "$work/candidato-mapas" "$work/mapas/map-module.js"
SPIKE33_WINDOWS=2 bash "$spike/correr.sh" "$base" "$work/base-repetida"
SPIKE33_WINDOWS=2 bash "$spike/correr.sh" "$work/candidato-mapas" "$work/mapas-repetida"
python3 "$spike/resumir.py" "$work/base-repetida" "$work/mapas-repetida"
```

Las dos ventanas tienen umbrales de entrada de 5.880 y 6.035, siempre a
1×. Esperar WebGL 2, ANGLE/OpenGL sobre Intel UHD y cuatro respuestas HTTP
con el manifiesto de la corrida. El arnés comprueba en el arranque que la
respuesta de Cache Storage y la lectura del VFS coinciden por SHA-256
para ambos módulos de la IA. Retira el observador VFS antes de medir y
usa el modo `base` de la captura, con el muestreador CPU y la traza
inactivos. Mantener apagadas las otras partidas y compilaciones en cada
ventana. Los replays permiten cotejar las órdenes y las capturas muestran
la velocidad y la cámara.

El umbral de una pausa es de 150 ms entre entradas a callbacks. Se
reporta tanto la suma de los intervalos que alcanzaron el umbral como
su exceso acumulado respecto de 150 ms por intervalo. Los scripts
conservan la duración real y el número de turnos avanzados.

## Regresiones con los scripts montados

```bash
for type in agrupado mapas; do
  script=shared.js
  if [[ $type == mapas ]]; then script=map-module.js; fi
  input="$work/$type/$script"
  python3 "$spike/headless.py" wasm-libs/build "$work/headless-$type" "$input"
  hash=$(sha256sum "$input" | cut -d' ' -f1)
  bash "$spike/regresiones.sh" "$work/headless-$type" "$work/regresiones-$type" "$hash"
done
(cd "$base" && sha256sum -c "../../$qa/chrome-predeterminado/paquete.sha256")
```

El reempaquetado cambia el módulo dentro del preload en una copia del
build. El enganche de Emscripten registra la primera lectura real del
módulo desde el VFS durante cada replay. El verificador canónico debe
dar 200/200, 501/501, 60/60 y 60/60 y la lectura debe tener el hash
esperado. Los goldens se verifican antes y después. Si falta el marcador
VFS, verificar que la corrida está usando la copia y que el replay
configura jugadores Petra. Si el navegador falla al comprobar el JS,
revisar la revisión del índice, la respuesta del cargador y el path
montado. Usar un directorio de salida nuevo para cada repetición.

## Contraste adicional en los turnos avanzados

El replay histórico se usa con las mismas órdenes y los mismos turnos
en ambos builds. Para reproducir el intento de digest completo, insertar
una línea `hash 00000000000000000000000000000000` tras el `end`
del turno 5.880. Ambos builds muestran el mismo error de serialización
de Petra en ese punto.

El contraste rápido añade `hash-quick` en una copia del replay. El
marcador de ceros solicita el digest calculado y se compara ese valor
entre builds. La prueba cubre posiciones, RNG e ID siguiente.
Ningún archivo bajo `wasm-libs/hash-comparison` interviene en esta prueba.

```bash
python3 - "$work/contraste-rapido.commands.txt.gz" <<'PY'
import gzip
from pathlib import Path
import sys

source = Path("spikes/32-tirones-alfa/evidencia/corrida/partida.commands.txt.gz")
lines = []
for line in gzip.decompress(source.read_bytes()).splitlines(keepends=True):
    lines.append(line)
    if line.startswith(b"turn "):
        turn = int(line.split()[1])
    elif line.strip() == b"end" and (5880 <= turn <= 6165 or turn == 6461):
        lines.append(b"hash-quick " + b"0" * 32 + b"\n")
Path(sys.argv[1]).write_bytes(gzip.compress(b"".join(lines), mtime=0))
PY
for mode in control mapas; do
  script="$base/assets/data/mods/public/simulation/ai/common-api/map-module.js"
  if [[ $mode == mapas ]]; then script="$work/mapas/map-module.js"; fi
  python3 "$spike/headless.py" wasm-libs/build "$work/headless-rapido-$mode" \
    "$script" --replay "$work/contraste-rapido.commands.txt.gz"
  (cd "$work/headless-rapido-$mode" && node pyrogenesis.js \
    -replay=spike33_commands.txt -hashtest-quick=true) > "$work/rapido-$mode.log"
  awk '/^Turn [0-9]+ / { turn=$2 }
       /^hash-quick MISMATCH/ { print turn "\t" substr($3,2) }' \
    "$work/rapido-$mode.log" > "$work/rapido-$mode.tsv"
done
cmp "$work/rapido-control.tsv" "$work/rapido-mapas.tsv"
test "$(wc -l < "$work/rapido-control.tsv")" -eq 287
```
