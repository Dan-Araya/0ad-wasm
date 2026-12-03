# Spike 20 · Fase B — Assets por HTTP en lugar del bundle

**Fecha:** 2026-08-13
**Resultado:** **GO.** El motor arranca hasta el menú principal con los assets
servidos por HTTP; la primera visita baja de 105,17 MiB a **20,05 MiB
(−80,9 %)** y la segunda no vuelve a pedir nada. **Cero parches en el motor**
(la serie sigue en 58).

> Estado histórico del prototipo. La Fase C llevó el diseño a Premake, añadió
> carga tardía y recuperó el replay; ver `FASE_C_INTEGRACION.md`.

---

## 1. Qué se cambió

Se eliminaron los dos `--preload-file` del enlace visual y se sustituyeron
por un `--pre-js` (`asset_loader.js`) que, antes de `main()`:

1. descarga `asset-index.json`,
2. crea los directorios que el VFS va a enumerar,
3. descarga en paralelo (12 en vuelo) los archivos del arranque y los
   escribe en MEMFS con `FS.writeFile`,
4. retiene la `runDependency` hasta terminar, y
5. consulta y rellena **Cache Storage** en cada petición.

El índice sale del manifiesto medido en la fase A (`gen_assets_http.py`), no
de una lista escrita a mano. Los assets se sirven desde `bin/assets/`, que es
la unión por enlaces simbólicos del overlay y el bundle base, con la misma
precedencia que aplica `file_packager` (el overlay gana).

**Por qué prefetch a MEMFS y no un backend VFS que hable HTTP:** la fase A
contó 9.058 `FS.stat` frente a 330 lecturas en el arranque (25.321 en el
replay). Con la red detrás de cada operación mandarían los metadatos, no los
bytes. Aquí los metadatos son locales desde el primer instante.

---

## 2. Medidas

Chrome headless, `Network.*` (`encodedDataLength`, cabeceras incluidas),
mismo perfil para las dos cargas:

| | Antes (bundle) | Primera visita | Segunda visita |
|---|---|---|---|
| Bytes por red | 110.281.797 (105,17 MiB) | **21.026.376 (20,05 MiB)** | **104 bytes** |
| Peticiones | 2 | 227 | 4 |
| Hasta el primer frame | — | 2,1 s | 1,7 s |

Reparto de la primera visita:

| Recurso | MiB |
|---|---|
| `pyrogenesis.wasm` | 14,45 |
| assets (223 archivos) | 5,33 |
| `pyrogenesis.js` | 0,26 |
| `asset-index.json` | 0,02 |

El cargador tardó **717 ms** en traer los 223 archivos en la primera visita y
**125 ms** en la segunda, ya desde Cache Storage.

**El binario pasa a ser el grueso de la descarga.** Con el bundle fuera, los
14,45 MiB del `.wasm` son el 72 % de la primera visita: cualquier trabajo
futuro sobre el tiempo de arranque se juega ahí (y en la compresión, que este
servidor de pruebas no aplica), no en los assets.

---

## 3. Evidencia visual

`spike20-menu-http.png`: el menú principal completo —logo, lista de botones,
panel de release, splash «Welcome!» con su texto y sus dos botones— servido
con 5,28 MiB de assets.

El fondo sale **magenta**: es la textura ausente del motor. Los cuatro
`.cached.dds` del fondo de pregame (10,67 MiB, 2,67 cada uno) se marcaron
como diferidos a propósito, y el motor los reclama sin abortar:

```
ERROR: CCacheLoader failed to find archived or source file for:
       "art/textures/ui/pregame/backgrounds/carthage1_1.png"
```

Esto confirma la reserva que quedó abierta en la fase A: **la ausencia de un
asset de arte es tolerable**, el motor la registra y sigue dibujando.

---

## 4. Lo que se aprendió

### 4.1 El manifiesto de lecturas no basta: hay assets que solo se comprueban

El primer arranque murió con:

```
ERROR: Cannot find executable (expected at '/system/pyrogenesis')
```

`Paths.cpp:190` usa ese archivo para localizar la raíz de la instalación y
**nunca lo lee**, así que no aparecía en el manifiesto de la fase A. El
`LOGERROR` no es fatal, pero el `WARN_IF_ERR` que le sigue dispara el prompt
de aserción y **bloquea el hilo principal** — el síntoma es un cuelgue, no un
error (la misma trampa que el spike 12 documentó como «cuelgue GL»).

De ahí `index-faltantes.html`: envuelve `FS.stat/lstat/open/readdir` y anota
todo ENOENT. Es el mismo método con el que el spike 10 cerró la lista de
texturas: la lista está cerrada cuando ejecutar el motor deja de nombrar
ausentes. Hoy quedan 4 entradas, todas benignas:

| Ruta | Por qué es inocua |
|---|---|
| `data/l10n`, `data/l10n/` | Consultadas en relativo; el locale carga igual (`Init() done (locale 'es_419', 1 dictionary loaded)`) |
| `//data/mods/mod/mod.json` | `Mod::EnableMods` salta explícitamente el `mod.json` de `"mod"` |
| (ruta vacía) | Consulta degenerada del VFS |

### 4.2 El techo de este diseño: el VFS puebla su árbol una sola vez

`VFS::Mount` recorre el directorio real **en el momento del montaje**
(`InitVfs`, al principio de `main`). Un archivo que aparezca en MEMFS después
no existe para el motor aunque esté en disco: el árbol es una copia en
memoria y el `VFS_MOUNT_WATCH` del port de Emscripten es un no-op.

Consecuencia directa: **todo lo que el prefetch traiga tiene que estar antes
de `InitVfs`**. Eso vale para el arranque —que es lo que demuestra esta
fase— pero **no escala a cargar un mapa a mitad de partida**, que es el caso
que exigen los 6,24 GB del mod completo.

Incorporar assets después del arranque necesita que el motor repueble:
`IVFS::RepopulateDirectory` ya existe (`vfs.h:217`) pero no está expuesto a
JS. **Ese es el primer parche que el streaming va a pedir**, y es pequeño.

### 4.3 El índice es por escena, y hoy solo existe el del arranque

Con el bundle fuera, `-replay` deja de funcionar: su manifiesto son 3.698
archivos y 38,36 MiB que este índice no trae. La forma natural es un índice
por escena (arranque, replay, mapa X) que el cargador seleccione — pero
cargar la escena de replay *después* del arranque vuelve a chocar con 4.2.

---

## 5. Estado del build (importante)

El prototipo vive en el makefile **generado**, no en premake:

```
build-premake-wasm/visual/pyrogenesis.make   (gitignored, regenerable)
  - --preload-file .../wasm-libs/visual-assets@/
  - --preload-file .../spikes/03-integracion/assets@/
  + --pre-js .../spikes/20-arquitectura-assets/asset_loader.js
```

Se hizo así a propósito: tocar `0ad/build/premake/emscripten5.lua` es un
parche en la serie y exige el protocolo de byte-diff del spike 08. Mientras
el diseño estaba sin validar no compensaba pagarlo.

**Consecuencias mientras esto siga así:**

- Regenerar el workspace con premake **revierte** el cambio y vuelve el bundle.
- El build visual actual **no tiene `pyrogenesis.data`**: cualquier arnés
  necesita el servidor con `assets/` y `asset-index.json` al lado.
- `-replay` no funciona sin su índice (§4.3).

Llevarlo a premake es trabajo de cierre del spike, y conviene hacerlo junto
con la decisión sobre `RepopulateDirectory`.

---

## 6. Reproducción

```sh
# 1. arbol servible + indice, desde el manifiesto de la fase A
cd $WRAPPER/spikes/20-arquitectura-assets
python3 gen_assets_http.py <manifiesto-menu.json>

# 2. enlazar sin bundle (ver §5) y forzar el relink borrando el target
cd ../../build-premake-wasm/visual
rm -f bin/pyrogenesis.js
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j"$(nproc)"

# 3. servir y medir
cd bin && python3 -m http.server 8095 --bind 127.0.0.1     # en su propia llamada
pkill -f "[r]emote-debugging-port=9333"                     # idem (spike 17)
google-chrome --headless=new --user-data-dir=/tmp/spike20-faseb \
  --window-size=1280,1100 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  http://127.0.0.1:8095/index.html
node cdp-fase-b.mjs <targetId> /tmp/spike20b
```

Para cerrar la lista de ausentes, la misma receta con
`index-faltantes.html` y el probe de `window.__spike20Faltantes`.

---

## 7. Artefactos

| Archivo | Contenido |
|---|---|
| `asset_loader.js` | El `--pre-js` que sustituye al bundle |
| `gen_assets_http.py` | Árbol servible (symlinks) + `asset-index.json` |
| `index-faltantes.html` | Detector de assets que el motor consulta y no existen |
| `cdp-fase-b.mjs` | Driver: primera visita vs segunda, bytes y capturas |
| `spike20b-medidas.json` | Medidas crudas de las dos cargas |
| `spike20-menu-http.png` | El menú servido por HTTP (fondo diferido en magenta) |
