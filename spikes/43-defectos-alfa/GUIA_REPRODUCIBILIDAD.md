# Correcciones de la alfa de Mainland Tiny

La referencia parte de `a29cda1` en el wrapper y `4fc795ac6c` en
`0ad/wasm-port`. Usar la raíz del wrapper para los comandos. Se necesitan
Emscripten 4.0.10, los objetos del workspace Premake visual, el entorno
headless de `AGENTS.md`, Chrome gráfico con WebGL 2, Node.js 22,
Python 3, Git LFS e ImageMagick.

## Construir el paquete

```bash
spike=spikes/43-defectos-alfa
reference=build-premake-wasm/alpha-mainland-pantalla-completa
package=build-premake-wasm/alpha-mainland-defectos
visual=build-premake-wasm/visual
bin="$visual/bin/defectos-alfa-final"
work=$(mktemp -d "$PWD/build-premake-wasm/assets-defectos.XXXXXX")
source ~/emsdk/emsdk_env.sh
export EM_CACHE="$PWD/build-premake-wasm/emscripten-cache"

for project in gui graphics; do
  make -C "$visual" -f "$project.make" -j3 config=release CC=emcc CXX=em++ AR=emar
done
mkdir -p "$bin"
make -C "$visual" -f pyrogenesis.make -j3 config=release CC=emcc CXX=em++ AR=emar \
  TARGET=bin/defectos-alfa-final/pyrogenesis-corregido.js

python3 "$spike/paquete.py" "$reference" "$bin" "$package" --plan > "$work/plan.json"
```

El plan lista los objetos LFS pendientes y devuelve 1 si falta alguno.
Para descargarlos del origen configurado en el repositorio del motor,
usar la caché de trabajo. El comando omite la descarga si el plan no
contiene rutas pendientes.

```bash
python3 - "$work" <<'PY'
import json
from pathlib import Path
import subprocess
import sys

work = Path(sys.argv[1])
plan = json.loads((work / "plan.json").read_text())
paths = ["binaries/data/mods/" + path for path, reason in plan["missing"]
         if reason.startswith("Git LFS object ")]
if paths:
    subprocess.run([
        "git", "-C", "0ad", "-c", f"lfs.storage={work / 'lfs'}", "lfs", "fetch",
        "--include=" + ",".join(paths), "--exclude=", "origin", "wasm-port",
    ], check=True)
PY
python3 "$spike/paquete.py" "$reference" "$bin" "$package" --lfs-storage "$work/lfs"
cmp "$reference/index.html" "$package/index.html"
```

El destino debe ser nuevo. El empaquetador conserva el HTML y el bloque de
descarga del paquete de referencia. Incorpora las páginas, plantillas y
retratos que usan íberos y galos, instala los DDS de interfaz y actualiza
los hashes y los directorios que el cargador vuelve a indexar.

## Jugar en Chrome

```bash
python3 spikes/35-entrega-http/servidor.py 18248 build-premake-wasm/alpha-mainland-defectos
```

1. Abrir [la alfa](http://127.0.0.1:18248/index.html?arg=-gamesetup&arg=-session-gui).
   Desde el aviso inicial, entrar por **Single-player → Matches** y confirmar
   **Mainland / Tiny**, íberos en la primera plaza y **Petra / Gauls** en la
   segunda. La alfa fija la semilla 42. Pulsar **Start Game!**.
2. Pasar el puntero por el emblema de íberos y pulsarlo. El primer clic abre
   **Structure Tree**. Cambiar a **Gauls** en el desplegable, cerrar con
   **Close** y abrir **Civilization Overview** con **Alt+Shift+H**. Allí
   cambiar a **Iberians** y cerrar. **Alt+Shift+T** abre el árbol y el
   emblema recuerda la última página. Después de cerrar, seleccionar una
   trabajadora y ordenar que camine o recolecte.
3. Seleccionar el centro cívico y poner una tanda de civiles en producción.
   Mirar el icono de producción con la cuenta regresiva. Mover el puntero
   lejos del emblema y seleccionar la cantera y la mina de la base por
   separado. Verificar retrato, barra y contador de recolectores.
4. Observar el pavimento del centro cívico inicial. Ordenar a varias
   trabajadoras que construyan un campo, observar la vista previa antes
   de colocarla, el cimiento al empezar y el cultivo al terminar.
   Ordenar a un soldado que mate una gallina y observar el decal bajo el
   cadáver antes de que desaparezca. El borde del pavimento, el cultivo y
   la sangre deben seguir el contorno de sus texturas.

Para registrar la consola VFS, añadir `&arg=-asset-probe` a la URL. Desde
DevTools se puede obtener el inventario con
`JSON.parse(Module.ccall("WasmDumpMissingAssets", "string", [], []))`.
Una consulta `stat` del PNG puede acompañar a la lectura correcta del
DDS. La consola del motor indica con `CCacheLoader failed` cuando no
encuentra ninguna de las dos variantes.

## Capturas automatizadas

Detener el servidor manual antes de iniciar el arnés. Cada corrida usa
un perfil aislado. Se puede usar un puerto distinto para cada visita
mediante `WASM_HTTP_PORT` y `WASM_CDP_PORT`.

```bash
bash spikes/43-defectos-alfa/correr.sh antes
bash spikes/43-defectos-alfa/correr.sh despues
bash spikes/43-defectos-alfa/correr.sh fallo
```

Para comprobar tanto la recuperación como el redimensionado durante el
mismo recorrido del paquete final, usar un directorio de salida nuevo.

```bash
WASM_FAIL_ASSET=/icu/icudt68l.dat WASM_PANORAMA=1 bash spikes/43-defectos-alfa/correr.sh despues
```

El recorrido usa la consola interna para centrar la cámara y reproducir
estados de interés. Construye con una orden de partida y activa
`fastactions` después de capturar el cimiento. Mata la gallina con
`killunits` para capturar la sangre desde una cámara fija. La prueba de
recuperación del diálogo provoca una apertura de página ausente y
comprueba el avance del replay y una orden emitida con el ratón.
La visita `fallo` inyecta un único HTTP 503 al descargar ICU y ejerce el
botón **Reintentar**.

## Comparación con el nativo

Ejecutar el binario nativo de la rama upstream con el mod `public` y sus
assets hidratados. Usar el backend OpenGL para observar el mismo efecto
`terrain_decal`.

```bash
0ad/binaries/system/pyrogenesis -mod=public -noaudio \
  -conf=windowed:true -conf=rendererbackend:gl \
  -autostart=random/mainland -autostart-size=128 -autostart-seed=42 \
  -autostart-aiseed=0 -autostart-placement=circle \
  -autostart-biome=generic/temperate -autostart-civ=1:iber \
  -autostart-civ=2:gaul -autostart-ai=2:petra
```

Repetir las fases del punto 4. **F2** guarda una captura PNG del juego.
Usar la cámara sobre el centro cívico y después sobre el campo o la
gallina para comparar el contorno de cada decal.

Para el control registrado se usó una copia de diagnóstico con
`-writableRoot`, OpenGL en X11 y los DDS archivados de la referencia.
El binario local dejaba visible la carga al 100 %. En la copia se usó una
página pregame sin paneles y se ocultó el objeto raíz de `gui/loading/loading.xml`
al abrir `page_session.xml` con `Engine.OpenChildPage` desde `reallyStartGame`.
El control conservó el renderizador nativo y usó los DDS de archivo de
la alfa. Se añadió `escenas-nativas.js` al final de
`gui/session/session.js` de la copia.
La tecla **punto** avanza por las posiciones y órdenes de la prueba.

## Regresiones

Recompilar `graphics_ObjectEntry.o` con el build headless antes de ejecutar
las puertas. El script incremental recompila por existencia del objeto.

```bash
rm -f wasm-libs/obj-full/graphics_ObjectEntry.o
export WASM_VERIFICATION_CACHE="$PWD/build-premake-wasm/emscripten-cache"
emcc() { EM_CACHE="$WASM_VERIFICATION_CACHE" command emcc "$@"; }
export -f emcc
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh spike24b_commands.txt 60
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

Las cuatro puertas deben devolver `REGRESSION OK` con 200, 501, 60 y 60
hashes. Consultar [regresiones.txt](evidencia/regresiones.txt).
