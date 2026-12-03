# Spike 27 — Guía de reproducibilidad

Objetivo: cerrar el punto 5 del «mínimo jugable» —que el juego se vea como el
juego— en las cuatro escenas que el port ya recorre: menú principal,
configuración de partida, sesión y resumen.

La guía sigue el orden en que hay que ejecutarlo, no el orden en que se
descubrió. Los problemas están en `BITACORA_PROBLEMAS.md`.

Prerrequisitos: emsdk 4.0.10, Node 22, Chrome con WebGL2, `sm_full.a`,
`wasm-libs/install/lib/libxml2.a`, ImageMagick (`magick`) y el árbol de assets
HTTP del spike 20.

## 1. Fase 0 — la sonda del cierre observado

Un cierre **declarado** sólo ve lo que se declara. Los spikes 25 y 26
tropezaron dos veces con ese punto ciego —los directorios que el JS lee por
nombre, y `page_msgbox.xml`, que se abre con `Engine.OpenChildPage` desde una
cadena de JavaScript—, y las dos veces el síntoma fue una línea de
`CCacheLoader` perdida entre cientos.

El motor sí sabe qué le faltó. La fase 0 lo convierte en herramienta.

### 1.1 Qué se añadió al motor

| Parche | Qué hace |
|---|---|
| `vfs: report the paths it failed to find` | Registro en `lib/file/vfs/vfs.cpp`: cada `LoadFile`, `GetFileInfo` y `GetDirectoryEntries` que no encuentra su ruta la reporta una vez por escena. Apagado por defecto. |
| `Name the CCacheLoader dead ends` | `TextureManager.cpp` y `Xeromyces.cpp` reportan la ruta en el punto exacto en el que la textura de reemplazo sustituye a la real. |
| `GUIManager: name the active page` | `GetActivePageName()`, y el propio cargador de páginas etiqueta la escena mientras carga: una página pide su arte dentro de `TickObjects`, así que un sondeo por frame lo archivaría bajo la página anterior. |
| `Emscripten visual: -asset-probe` | Enciende la sonda antes de `InitVfs`, mantiene la escena al día y expone `WasmDumpMissingAssets()`. |

Los cuatro van con guard `OS_EMSCRIPTEN`. La sonda apagada cuesta una rama por
lookup, que es lo que permite dejarla en el motor sin tocar la salida del
replay headless.

### 1.2 Los cuatro tipos de fallo, y por qué no valen lo mismo

| tipo | significa | ¿falta algo? |
|---|---|---|
| `cache` | `CCacheLoader` se quedó sin caché y sin fuente | sí, siempre: es la línea en la que un panel se vuelve magenta |
| `load` | el motor iba a leer el fichero | sí, siempre |
| `dir` | alguien enumeró el directorio | sí (es el punto ciego del spike 25) |
| `stat` | comprobación de existencia | casi nunca: cada textura pregunta si tiene caché suelta |

Por eso la clasificación se hace sobre `cache,load,dir` y `stat` queda como
información.

### 1.3 El volcado, y por qué se re-comprueba

Los grupos de assets llegan por HTTP mientras el juego ya corre, así que un
primer intento fallido dice «todavía no» tan a menudo como dice «no servido».
`WasmDumpMissingAssets()` recorre lo reportado y **vuelve a preguntar al VFS**:
sólo publica las rutas que siguen ausentes. Sin esa pasada el inventario
tendría entradas falsas, y una lista con entradas falsas no la usa nadie.

### 1.4 Correr el inventario

```sh
bash spikes/27-arte-de-escena/corre_puerta.sh \
  spikes/27-arte-de-escena/cdp-spike27.mjs /tmp/spike27-inventario
```

`corre_puerta.sh` existe por la regla 14: mata cualquier Chrome anterior,
**espera a que no quede ningún proceso** (no sólo a que se libere el puerto
9333) y sirve con `serve_assets.py`, no con `python3 -m http.server`.

Salida: `spike27-cierre-observado.json` y una captura por escena.

### 1.5 Lo que midió

Ocho escenas, porque el recorrido pasa por más páginas de las cuatro que el
spike cubre —el splashscreen, la pantalla de carga y el msgbox de confirmación
son páginas y tienen su arte—:

| escena | `cache` | `load` | `dir` | `stat` |
|---|---|---|---|---|
| `boot` | – | – | – | 5 |
| `pregame` | 26 | – | – | 44 |
| `splashscreen` | – | – | – | 49 |
| `gamesetup` | 9 | – | – | 82 |
| `loading` | 51 | 2 | 1 | 3.755 |
| `session` | 117 | 2 | 1 | 245 |
| `msgbox` | 10 | – | – | 37 |
| `summary` | 36 | – | – | 52 |

**255 rutas** en las tres columnas que significan que algo falta, de las cuales
**249 son exactamente las líneas `CCacheLoader failed`** del log: el inventario
observado y el criterio del GO son el mismo conjunto medido dos veces.

Las 4.269 de `stat` son ruido esperado y por eso están separadas: 3.755 de
ellas ocurren en la pantalla de carga, donde el generador del mapa pregunta por
la caché suelta de cada textura del bioma.

### 1.6 Clasificar y medir el coste

```sh
python3 spikes/27-arte-de-escena/clasifica_inventario.py \
  spikes/27-arte-de-escena/spike27-cierre-observado.json \
  --json spikes/27-arte-de-escena/spike27-clasificacion.json \
  --lista spikes/27-arte-de-escena/arte-de-escena.txt
```

| categoría | ficheros | bytes reales |
|---|---|---|
| `escena-texturas` | 125 | 48.698.902 |
| `interfaz-sesion` | 60 | 3.184.741 |
| `interfaz` | 24 | 976.819 |
| `escena-actores` | 41 | 65.077 |
| `otros` | 4 | 1.398.841 |
| `guiones` | 1 | – |
| **total** | **255** | **54.324.380** |

«Bytes reales» y no los del árbol: 211 de esas rutas son punteros de Git LFS de
128 bytes, y el tamaño del fichero de verdad está escrito dentro del propio
puntero. Medirlo no descarga nada.

**El coste, que es el número que decide el spike siguiente:** el perfil
`gamesetup` pide hoy **3.424** ficheros y servir el cierre entero lo dejaría en
**3.678**. El umbral fijado de antemano eran ~4.500 peticiones, así que **no se
supera**: el Spike 28 sigue empezando por guardar/cargar y no por el
empaquetado por escena.

Conviene saber que el reparto es muy desigual: nueve ficheros —los
`*_norm.png`/`*_spec.png` del terreno temperate— son el 70 % de los bytes y no
producen magenta visible, sólo cambian el sombreado del suelo. El magenta de
las capturas es casi todo `interfaz` + `interfaz-sesion`: 84 ficheros y 4,2 MB.

## 2. Fase A — la lista, y la autorización

`arte-de-escena.txt` es la lista explícita que consumen el pull selectivo y el
generador de DDS. **No se ejecuta ningún `git lfs pull` sin autorización
previa** (regla 8 del traspaso), y la autorización se pide con esta tabla
delante, no con una estimación.

Ninguno de los 211 objetos está en la caché local de LFS: el pull descarga
51,7 MiB.

```sh
cd 0ad
git lfs install --local --skip-smudge          # ya hecho desde el spike 10
git lfs pull --include="$(sed -e '/^#/d' -e '/^$/d' \
  ../spikes/27-arte-de-escena/arte-de-escena.txt |
  sed 's|^|binaries/data/mods/|' | paste -sd,)"
```

## 3. Fase B — convertir y servir

```sh
bash wasm-libs/gen_scene_art_assets.sh          # PNG/DDS → .cached.dds (DXT5)
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

El grupo nuevo se llama `scene-art` y es **el primero cuya pertenencia no se
dedujo de declaraciones sino que se observó**: su fuente es la lista que produjo
la sonda. Entra en los perfiles `session` y `gamesetup`, y descarta las rutas
que otro grupo ya sirve —el número que este proyecto vigila son peticiones, no
megabytes—.

Las texturas se sirven como su caché de archivo (`<fichero>.png.cached.dds`)
porque el build WASM no lleva NVTT y `CCacheLoader` es el único camino que
puede cargarlas. El resto se sirve tal cual.

### 3.1 Los tres tipos de entrada de la lista

`arte-de-escena.txt` admite tres formas, y las tres hicieron falta:

| forma | qué hace | por qué existe |
|---|---|---|
| `public/ruta/fichero.png` | convierte a `.cached.dds` | el caso normal |
| `public/ruta/` | expande el directorio y trata cada fichero por su extensión | familias que el motor **enumera** (`art/skeletons/`) o **sortea** (fondos del menú, fotogramas del agua) |
| `raw:public/ruta/` | sirve tal cual, sin convertir | el skybox, que se carga con `LoadFile` directo y quiere el `.dds` de verdad |

### 3.2 Tres rondas, no una

El cierre no converge en una pasada, y conviene saberlo de antemano:

| ronda | ausentes al empezar | qué añadió |
|---|---|---|
| 1 | 255 | el inventario inicial |
| 2 | 54 | cascada de nivel 2 + tres familias sorteadas |
| 3 | 14 | cascada de nivel 3 + el skybox |
| — | 4 | todas de `loading`, reserva declarada |

La causa está en `BITACORA_PROBLEMAS.md` (P2): un asset ausente **detiene la
carga**, así que el motor nunca llega a pedir lo que hay detrás. Cada ronda
llega un nivel más lejos y añade menos.

## 4. Fase C — la puerta

```sh
bash spikes/27-arte-de-escena/corre_puerta.sh \
  spikes/27-arte-de-escena/cdp-spike27.mjs /tmp/spike27-go --go
```

Con `--go` el mismo recorrido deja de anotar el inventario y pasa a exigir que
esté vacío. El criterio no es «se ve bien»: es **cero rutas de tipo `cache`,
`load` o `dir`** en todas las escenas menos `loading`, que es la reserva
declarada en el propio driver con su motivo.

Salida esperada:

```
reserva declarada (loading): 4 rutas, todas de familias sorteadas
SPIKE 27 BROWSER GATE OK (cero assets ausentes fuera de loading)
```

## 5. Regresiones obligatorias

```sh
bash wasm-libs/verify.sh                          # 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501 # 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60  # 60/60
bash wasm-libs/verify.sh spike24b_commands.txt 60 # 60/60
```

Y las cuatro puertas visuales anteriores, cada una con Chrome limpio y en
serie. `corre_puerta.sh` sirve para todas:

```sh
for d in 26-puertas-y-cierre/cdp-spike26 24b-seleccion-sesion/cdp-spike24b \
         24-unidad-animada/cdp-spike24a 22-camera-frame/cdp-spike22; do
  bash spikes/27-arte-de-escena/corre_puerta.sh "spikes/$d.mjs" "/tmp/regress-$(basename "$d")"
done
```

## 6. Troubleshooting

| Síntoma | Causa probable |
|---|---|
| La puerta arranca y no pasa nada, sin errores | `/tmp` lleno de perfiles de Chrome de spikes anteriores (bitácora P1). Mirar `df -h /tmp`. |
| Un fichero está en el overlay, en el índice y con su enlace, y el motor dice que falta | Su grupo no pertenece a ningún perfil (P3), o el motor lo pide sin pasar por `CCacheLoader` (P4: mirar si el tipo es `load` y no `cache`). |
| La puerta pasa una vez y falla la siguiente sin tocar nada | Una familia sorteada servida a medias (P2). La unidad de cierre correcta es el directorio. |
