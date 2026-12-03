# Spike 15 — guía de reproducibilidad

Camino feliz para regenerar el paquete ICU filtrado, enlazar el target
visual, ejecutar el probe de navegador y comprobar los goldens headless.

## A. Prerrequisitos

- Repo wrapper en `$WRAPPER`.
- emsdk 4.0.10 en `~/emsdk`, con el port ICU ya materializado por
  `-sUSE_ICU=1`.
- Workspace premake visual existente en `build-premake-wasm/visual`.
- Assets de los spikes 10–14 ya regenerados.

Confirmar la entrada completa del port:

```sh
ROOT=$WRAPPER
FULL="$HOME/emsdk/upstream/emscripten/cache/ports/icu/icu/source/data/in/icudt68l.dat"
stat -c '%s %n' "$FULL"
# 28566176 .../icudt68l.dat
```

Si no existe, construir primero cualquier objetivo con `-sUSE_ICU=1` o
seguir la guía del Spike 14. No mezclar datos ICU 74 con bibliotecas 68.

## B. Generar los datos reducidos

```sh
cd "$ROOT"
bash -n wasm-libs/gen_icu_data.sh
bash wasm-libs/gen_icu_data.sh
sha256sum wasm-libs/visual-assets/icu/icudt68l.dat
stat -c '%s bytes' wasm-libs/visual-assets/icu/icudt68l.dat
```

Primera ejecución: copia/normaliza la fuente del port y construye las
herramientas nativas en `wasm-libs/icu-host-build/`. Las siguientes
reutilizan ese build. Resultado esperado:

```
9e1b590fdc45cbfb8e29e6712563def01aa8e2a093fbc5f94b4a9ee70de4345c
1338016 bytes
```

El propio script falla si el contenido del paquete no coincide exactamente
con las 31 entradas de `wasm-libs/icu-data-files.txt`.

## C. Relink visual

Usar el workspace Emscripten generado en el wrapper, no
`0ad/build/workspaces/gcc` (ese es nativo):

```sh
cd "$ROOT/build-premake-wasm/visual"
rm -f obj/pyrogenesis_Release/main_wasm_visual.o \
      bin/pyrogenesis.js bin/pyrogenesis.wasm bin/pyrogenesis.data
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
ls -lh bin/pyrogenesis.{js,wasm,data}
```

Se elimina también `.data` porque el paquete es un input del link, no de la
compilación C++.

## D. Probe en Chrome

Terminal 1:

```sh
cd "$ROOT/build-premake-wasm/visual/bin"
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2:

```sh
google-chrome --headless=new \
  --user-data-dir=/tmp/spike15-profile \
  --window-size=1280,980 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  http://127.0.0.1:8095/index-probe.html
```

Terminal 3, tras consultar `http://127.0.0.1:9333/json` y copiar el `id` de
`index-probe.html`:

```sh
node "$ROOT/spikes/14-icu-l10n/cdp-l10n.mjs" TARGET_ID /tmp/spike15.png
```

El log debe contener, como mínimo:

```text
ICU common data initialized (1338016 bytes)
GetAllLocales() -> 783 locale(s)
display name -> 'español'
FormatMillisecondsIntoDateString(0) -> '1970-01-01 00:00:00'
LocalizeDateTime(0, full) -> ...
LocalizeDateTime(0, long) -> ...
LocalizeDateTime(0, medium) -> ...
LocalizeDateTime(0, short) -> ...
FormatDecimalNumberIntoString(1234.5) -> '1.234,5'
mbButton1 caption = 'Aceptar'
first CRenderer frame presented
```

La parte textual de las fechas full/long cambia con la zona horaria; no
compararla byte a byte fuera de `America/Santiago`.

## E. Regresión headless

```sh
cd "$ROOT"
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
git diff --check
git -C 0ad diff --check
```

Resultados obligatorios: `REGRESSION OK (200/200)` y
`REGRESSION OK (501/501)`.

## F. Diagnóstico rápido

| Síntoma | Causa probable | Acción |
|---|---|---|
| `port data not found` | el port ICU aún no está en caché | materializar `-sUSE_ICU=1` según Spike 14 |
| `not recognized as a package filename` | archivo temporal sin sufijo `.dat` | usar el generador versionado; no invocar `icupkg new` con otro sufijo |
| decimal `1234.5` o error de recursos | faltó el árbol `curr/` | no quitar entradas del manifiesto sin repetir todo el probe |
| full/long cuelga o falla | faltó el árbol `zone/` | restaurar las cinco entradas `zone/` |
| compila contra SDL/Boost del host | workspace nativo equivocado | usar `build-premake-wasm/visual` |
| el browser carga el paquete anterior | `.data` no se relinkó | borrar los cuatro outputs de §C y enlazar otra vez |
