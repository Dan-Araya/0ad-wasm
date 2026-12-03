# Spike 19 — Guía de reproducibilidad

Camino feliz para reproducir las páginas reales de idioma/opciones, guardar
`locale` y `playername.singleplayer`, y comprobar su restauración desde
IndexedDB en el arranque siguiente.

---

## A. Prerrequisitos y baseline

Se necesita el estado cerrado del Spike 18, Emscripten 4.0.10, Chrome, Node
22 y los artefactos grandes descritos en `PROXIMO_SPIKE.md`.

```sh
cd $WRAPPER
git status --short
git -C 0ad status --short
git -C 0ad branch --show-current       # wasm-port
bash wasm-libs/verify.sh               # REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501
# REGRESSION OK (501/501)
```

Los dos repos deben empezar limpios. Los goldens no se regeneran.

---

## B. Materializar el cierre de assets

Primero se copian los árboles XML/JS/JSON reproducibles:

```sh
cd $WRAPPER
bash wasm-libs/gen_pregame_assets.sh
bash wasm-libs/gen_settings_assets.sh
```

La segunda salida debe terminar con:

```text
árbol de includes de page_locale.xml: completo
árbol de includes de page_locale_advanced.xml: completo
árbol de includes de page_options.xml: completo
página hija page_colormixer.xml: presente en mod base
```

Dos texturas del tema Modern son objetos LFS. Esta es la única descarga del
spike y debe autorizarse antes de ejecutarla:

```sh
cd $WRAPPER/0ad
git lfs pull \
  --include=binaries/data/mods/mod/art/textures/ui/global/modern/dropdown-arrow.png,binaries/data/mods/mod/art/textures/ui/global/modern/white-separator.png \
  --exclude=

cd ..
bash wasm-libs/gen_ui_cache.sh
```

La salida debe generar, o encontrar cacheados:

```text
dropdown-arrow.png
white-separator.png
```

No hacer un pull con glob: el árbol de arte completo es mucho mayor.

---

## C. Relink visual

Los preloads se empaquetan durante el enlace. Borrar solo `.data` no fuerza
nada; hay que borrar el target `.js` (aquí se borran los tres por claridad):

```sh
cd $WRAPPER/build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
rm -f bin/pyrogenesis.js bin/pyrogenesis.wasm bin/pyrogenesis.data
emmake make config=release pyrogenesis -j4
cp ../../wasm-libs/visual/index.html bin/index.html
```

Son esperables los 42 warnings conocidos de curl/enet/sodium y ninguno nuevo.
Si falla creando `cache/symbol_lists/*.lock`, repetir con permiso de escritura
para la caché del SDK; ver bitácora P3.

---

## D. Puerta end-to-end en Chrome

Terminal 1:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2, con un perfil nuevo y un control inicial explícito en inglés:

```sh
PROFILE=$(mktemp -d /tmp/spike19-profile.XXXXXX)
google-chrome --headless=new \
  --user-data-dir="$PROFILE" \
  --window-size=1280,1100 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  'http://127.0.0.1:8095/index.html?arg=-locale%3Den_US'
```

No añadir `--use-gl=swiftshader` ni `--disable-gpu-sandbox`; esa variante
rompe el EGL de esta máquina, como documentan los spikes 16–18.

Terminal 3: obtener el `id` del target cuyo `type` sea `page` y ejecutar:

```sh
curl -s http://127.0.0.1:9333/json

node $WRAPPER/spikes/19-idioma-opciones/cdp-spike19.mjs \
  TARGET_ID \
  /tmp/spike19
```

El driver usa ratón y teclado reales para cambiar las preferencias. Lee
IndexedDB directamente y luego navega sin `-locale`. La salida esperada
incluye:

```text
SPIKE: Init() done (locale 'en_US', 0 dictionaries loaded)
IndexedDB: opción persistida (168 bytes)
IndexedDB: idioma y opción persistidos (182 bytes)
WASM persistence: restored 2 mount points before main()
SPIKE: Init() done (locale 'es', 1 dictionary loaded)
MEMFS: idioma y opción restaurados (182 bytes)
SPIKE 19 REGRESSION OK
```

Los tamaños pueden cambiar si `user.cfg` gana otras claves; las cadenas y la
última línea son el contrato.

---

## E. Visual Node y regresiones headless

Node prueba que el mismo target visual conserva determinismo y degrada a
MEMFS sin IndexedDB:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
node pyrogenesis.js -replay=verify_commands.txt -norender
# Replay complete: 200 hashes ok, 0 mismatches
```

Después, las dos puertas canónicas:

```sh
cd $WRAPPER
bash wasm-libs/verify.sh
# REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501
# REGRESSION OK (501/501)
```

---

## F. Troubleshooting

| Síntoma | Causa | Solución |
|---|---|---|
| `cp: cannot stat ... public/gui/page_colormixer.xml` | colormixer vive en el mod base | usar `gen_settings_assets.sh` actual; verifica el bundle base |
| `Unknown texture format` para dropdown/separator | el PNG sigue siendo puntero LFS o falta DDS | pull selectivo y `gen_ui_cache.sh`; después relink |
| Página no encontrada pese a existir en el overlay | se ejecuta un `.data` viejo | borrar `bin/pyrogenesis.js` y relinkear |
| Primera carga no empieza en inglés | perfil reutilizado o falta query | perfil nuevo y `?arg=-locale%3Den_US` |
| Segunda carga sigue diciendo `en_US` | se navegó manteniendo la query | el driver debe navegar a `index.html` sin `arg` |
| `IndexedDB` no contiene ambas claves | se inspeccionó antes de `autoPersist` | esperar la transacción como hace el driver |
| El splash aparece en la segunda carga | `gui.splashscreen.enable` está en true | esperado en esta guía; el driver lo cierra y continúa |
| `Replay complete: 0 hashes ok` | replay equivocado en Node | pasar `-replay=verify_commands.txt` |
