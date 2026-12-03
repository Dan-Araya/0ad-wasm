# Arte de Mainland Tiny para íberos y galos

Ejecutar desde la raíz del wrapper. Las bases son `132cbe6` y
`ea2e55f63e` de `0ad/wasm-port`. El paquete usa el shader de
`bdb4ac1263`, respaldado en el [parche 0093](../../0ad-patches/0093-Use-a-GLES-1.00-float-literal-in-the-model-water-sha.patch).
Se necesita la alfa de Spike 33,
Python 3, Git LFS, ImageMagick, el ejecutable nativo del proyecto,
Node.js 22 y Chrome gráfico con WebGL 2. Usar un perfil nuevo por
corrida. El lienzo mide 1024×768.

## Inventario y paquete

```bash
spike=spikes/34-arte-mainland
base=build-premake-wasm/alpha-interna-spike33
candidate=build-premake-wasm/alpha-mainland-arte-v2
work=$(mktemp -d "$PWD/build-premake-wasm/arte-mainland.XXXXXX")
python3 "$spike/paquete.py" "$base" "$candidate" --plan --inventario "$work/plan.json"
```

El plan escribe un inventario aunque devuelva 1 por fuentes pendientes.
Cada fuente Git LFS pendiente muestra ruta y OID. Con autorización
previa, extraer las rutas exactas y ejecutar la descarga selectiva.
Para reconstruir el paquete de esta entrega, usar también la sonda
guardada durante la inspección de referencia.

```bash
gzip -dc "$spike/evidencia/sonda-referencia.json.gz" > "$work/sonda.json"
python3 "$spike/paquete.py" "$base" "$candidate" --plan \
  --probe "$work/sonda.json" --inventario "$work/plan.json"
```

```bash
python3 - "$work/plan.json" <<'PY'
import json
import subprocess
import sys
with open(sys.argv[1]) as file:
    report = json.load(file)
paths = ["binaries/data/mods/" + entry["fuente"] for entry in report["assets"]
         if entry.get("detalle", "").startswith("Git LFS object")]
for start in range(0, len(paths), 150):
    subprocess.run(["git", "-C", "0ad", "lfs", "fetch",
                    "--include=" + ",".join(paths[start:start + 150]),
                    "--exclude=", "origin", "HEAD"], check=True)
PY
```

No hace falta materializar el checkout. El empaquetador resuelve cada
OID en la caché local y lo comprueba con SHA-256. También admite un
checkout alternativo mediante `--public-lfs`. Puede recibir varias
sondas de Spike 27 con `--probe`. Al final verifica el tamaño y el
SHA-256 de cada entrada del índice, y registra los archivos y bytes
añadidos. El destino debe ser nuevo.

```bash
python3 "$spike/paquete.py" "$base" "$candidate" \
  --probe "$work/sonda.json" --inventario "$work/inventario.json"
(cd "$base" && sha256sum -c ../../spikes/33-coste-ia-compartida/validacion-alfa/paquete.sha256)
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

## Recorrido dirigido y sonda

La copia de diagnóstico entra desde **Single-player → Matches**, revela
el terreno, visita ambas bases y cuatro cuadrantes, selecciona un
ciervo y pasa al observador. Hace falta dejar Chrome en primer plano. Con SwiftShader usar
`MAINLAND_CHROME=swiftshader`. El arnés avanza una vista con cada
pulsación de punto y registra el destino de la cámara.
En el candidato se puede adjuntar la galería. Agrupa plantillas
por tipo, incluidos cimientos y escombros, y los sitúa temporalmente
dentro del mapa para inspeccionar modelos fuera del recorrido natural.

```bash
python3 "$spike/preparar-inspeccion.py" "$base" "$work/qa-base"
bash "$spike/correr.sh" "$work/qa-base" "$work/antes" "$spike/inspeccion.txt"
pages=$(python3 "$spike/preparar-inspeccion.py" "$candidate" "$work/qa-candidate" \
  --inventario "$work/inventario.json" | cut -d' ' -f1)
MAINLAND_GALLERY_PAGES="$pages" bash "$spike/correr.sh" \
  "$work/qa-candidate" "$work/despues" "$spike/inspeccion.txt"
```

Las capturas WebP omiten el navegador y se guardan junto a
`eventos.jsonl`. El log da el turno y el objetivo de cámara.
`sonda.json` registra las consultas sin respuesta al cierre de la
inspección. Incluye búsquedas tentativas, como consultar el PNG de
origen de una textura que sí carga desde su DDS. Para corroborar
un defecto, comparar la captura con la consola del motor y la ruta
de caché en el inventario.

## Partida continua

```bash
MAINLAND_CHROME=grafico-compacto bash "$spike/correr.sh" "$candidate" "$work/conquista" "$spike/partida.txt" \
  18134 19334 'arg=-gamesetup&arg=-session-gui&arg=-asset-probe&arg=-camera-probe'
```

Comprobar en el replay Mainland Tiny (128), templado, semilla 42,
íberos humanos contra Petra gala y victoria por conquista. Mantener
la sesión desde el menú hasta el resumen, fotografiar el mapa
explorado y el modo observador. Los eventos de navegación, primer
frame y sesión activa permiten medir el arranque en frío. Un
triunfo o derrota por conquista debe aparecer antes de abrir el
resumen. Si Chrome falla al cargar, usar un perfil nuevo y revisar
que el índice y los activos del paquete estén presentes antes de
arrancar.

## Repetir el intento de replay visual

```bash
replay=spikes/33-coste-ia-compartida/validacion-alfa/evidencia/partida.commands.txt.gz
python3 "$spike/preparar-replay.py" "$base" "$replay" "$work/paquete-replay"
bash "$spike/correr.sh" "$work/paquete-replay" "$work/replay" "$spike/replay.txt" \
  18136 19336 'arg=-replay=/mainland-spike33.commands.txt&arg=-asset-probe&arg=-camera-probe'
```

La corrida registrada queda detenida después de cargar las 25
definiciones de terreno. La captura interactiva de referencia parte
del menú y usa los turnos del replay histórico como guía.

Para usar el paquete directamente, servir su directorio en el puerto
8095 y abrir `http://127.0.0.1:8095/index.html?arg=-gamesetup&arg=-session-gui`.

```bash
python3 spikes/25-partida-single-player/serve_assets.py 8095 "$candidate"
```
