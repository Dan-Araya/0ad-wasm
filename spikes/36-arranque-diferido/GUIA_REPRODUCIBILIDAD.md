# Repetir el arranque diferido de Mainland Tiny

Ejecutar desde la raíz del wrapper. El paquete de entrada es
`build-premake-wasm/alpha-mainland-arte-v2`, revisión
`6129c5db1aac1d37c97e10bffed6869674bb3a1567b2a48e7653972a6808318b`.
Se necesita Python 3.11+, Node.js 22 y Chrome gráfico con WebGL 2.
Dejar Chrome en primer plano y ejecutar una visita a la vez.
El arnés comprueba que arranque Chrome en un perfil de pruebas y espera
la disponibilidad del servidor antes de navegar.

## Preparación e inventario

```bash
spike=spikes/36-arranque-diferido
original=build-premake-wasm/alpha-mainland-arte-v2
work=$(mktemp -d /dev/shm/0ad-spike36.XXXXXX)
ref="$work/referencia"
cand="$work/candidato"
python3 "$spike/copiar_paquete.py" "$original" "$ref"
python3 "$spike/preparar.py" "$ref" "$cand"
python3 "$spike/inventario.py" "$ref" > "$work/inventario.json"
python3 spikes/35-entrega-http/integridad.py "$ref"
cmp "$ref/pyrogenesis-corregido.wasm" "$cand/pyrogenesis-corregido.wasm"
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

Para reproducir las medidas en tmpfs, reservar espacio para los 466 MB
del paquete y los dos perfiles de Chrome. La copia verifica tamaño y
SHA-256 para cada cuerpo. Para trabajar en disco, crear el directorio de
trabajo allí y anotar ese entorno en las muestras.

El preparador escribe un índice nuevo, una copia del binario y archivos
HTML/JS del experimento. El árbol `assets` se comparte por enlace
simbólico al árbol de la copia de referencia. `candidato.etapas.json` lista cada ruta
por fase. El binario y los metadatos de cada cuerpo indexado se pueden
comparar con los originales.

## Cronometraje

```bash
mkdir "$work/ref" "$work/cand"
export WASM_QUERY='arg=-gamesetup&arg=-session-gui&arg=-asset-probe'
for visit in fria cache; do
  bash "$spike/correr.sh" "$ref" "$work/ref" 18136 19336 "$visit"
done
for visit in fria cache; do
  bash "$spike/correr.sh" "$cand" "$work/cand" 18137 19337 "$visit"
done
python3 "$spike/resumir.py" "$work/candidato.etapas.json" \
  referencia-fria="$work/ref/fria" referencia-cache="$work/ref/cache" \
  candidato-frio="$work/cand/fria" candidato-cache="$work/cand/cache"
```

La primera visita de cada paquete usa un perfil nuevo. El perfil y el
origen se reutilizan tras cerrar Chrome y el servidor. Las peticiones se
observan con CDP y se cotejan con el log del servidor HTTP/1.1 de Spike
35. CDP aplica 100 Mbit/s de descarga, 20 Mbit/s de subida y 20 ms de
latencia. El arnés registra el navegador y el renderer del lienzo. La
marca del menú es el cierre del aviso inicial. La marca de configuración
se toma cuando el motor habilita el botón nativo. La primera orden es
`gather` de la trabajadora 151 sobre las bayas 167. El arnés comprueba
también la configuración del escenario en el replay y visita las dos bases.

Para repetir en orden inverso, crear dos directorios nuevos y medir
primero el candidato. Mantener el perfil propio de cada paquete
para su visita con caché. El recorrido cronometrado no toma una
captura mientras espera en el diálogo. `reloj-chrome.json` guarda
los hitos de Chrome junto con la hora de recepción por CDP.

## Descarga fallida

Tras una visita completa del candidato, se puede usar el mismo perfil
para aislar el retraso de un solo recurso de partida.

```bash
WASM_FAIL_ASSET=/data/mods/public/art/textures/ui/tips/relic.png.cached.dds \
  bash "$spike/correr.sh" "$cand" "$work/cand" 18137 19337 fallo
```

DevTools devuelve un 503 una sola vez para ese archivo. El arnés omite
Cache Storage para esa ruta y desactiva la caché HTTP durante este ensayo.
La evidencia esperada es el diálogo con **Reintentar**, un segundo intento
con un solo archivo, las comprobaciones VFS y el mismo `gather` en el
replay. `WASM_FAST_DIAGNOSTIC=1` retira la limitación de red en una
corrida de diagnóstico.

Si no aparece el primer frame, revisar `chrome.log`, `servidor.log` y
`eventos.jsonl`. Si la configuración no habilita Start Game, buscar
`CCacheLoader`, `Alphamap` y los primeros errores JavaScript del motor.
Si falla el montaje, revisar el directorio físico de la ruta. La
repoblación usa el directorio asociado de mayor prioridad en el VFS.
