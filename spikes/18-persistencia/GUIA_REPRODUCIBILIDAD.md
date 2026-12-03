# Spike 18 — Guía de reproducibilidad

Camino feliz para reproducir la persistencia de ConfigDB y `saves/` sobre
IDBFS, incluida la restauración antes de `main()` y el fallback efímero.

---

## A. Prerrequisitos y baseline

Se necesitan los mismos artefactos del Spike 17 y Emscripten **4.0.10**. La
rama interna debe ser `wasm-port` y ambos repos deben empezar limpios.

```sh
cd $WRAPPER
git status --short
git -C 0ad status --short
git -C 0ad branch --show-current       # wasm-port
bash wasm-libs/verify.sh               # REGRESSION OK (200/200)
```

No hay downloads ni assets nuevos.

---

## B. Comprobar que el nativo no cambia

`emscripten5.lua` solo debe afectar el modo visual. Antes de editar, generar el
snapshot prístino; después, generar el modificado con los mismos argumentos:

```sh
mkdir -p /tmp/spike18-premake/{pristine,modified}

cd $WRAPPER/0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=/tmp/spike18-premake/pristine --without-audio --without-lobby \
  --without-nvtt --without-atlas --without-tests gmake

# Aplicar el parche 0057 y repetir cambiando pristine por modified.
diff -r /tmp/spike18-premake/pristine /tmp/spike18-premake/modified
# salida vacía
```

Los avisos de `pkg-config` son inocuos si aparecen igual en ambas corridas.

---

## C. Generar y enlazar el visual

IDBFS no se incluye por defecto: `pyrogenesis.make` debe contener tanto
`-lidbfs.js` como el `--pre-js`.

```sh
cd $WRAPPER/0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake

grep -E 'lidbfs|persistent_storage' \
  $WRAPPER/build-premake-wasm/visual/pyrogenesis.make

cd $WRAPPER/build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
rm -f bin/pyrogenesis.js bin/pyrogenesis.wasm bin/pyrogenesis.data
emmake make config=release pyrogenesis -j4
cp ../../wasm-libs/visual/index.html bin/index.html
```

El borrado del target es obligatorio: cambiar solo una entrada `--pre-js` no
convierte el archivo JS en una dependencia que el makefile siga por timestamp.
El enlace debe terminar con los 42 warnings conocidos de curl/enet/sodium y
ninguno nuevo.

---

## D. Prueba end-to-end en Chrome

Terminal 1:

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2, con un perfil **nuevo** (IndexedDB vive en el perfil y por origen):

```sh
google-chrome --headless=new \
  --user-data-dir=/tmp/spike18-profile \
  --window-size=1280,1100 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  http://127.0.0.1:8095/index.html
```

No añadir `--use-gl=swiftshader` ni `--disable-gpu-sandbox`: rompen el contexto
EGL en esta máquina. Si hay que terminar un Chrome viejo, `pkill` debe ir en
otra llamada.

Obtener el `id` de la página 0 A.D.:

```sh
curl -s http://127.0.0.1:9333/json
```

Terminal 3:

```sh
node $WRAPPER/spikes/18-persistencia/cdp-persistencia.mjs \
  TARGET_ID /tmp/spike18
```

El driver:

1. espera la restauración y el splash inicial;
2. desmarca su casilla, pulsa OK y espera `user.cfg` en IndexedDB;
3. escribe y verifica `saves/spike18-idbfs-probe.txt`;
4. recarga y comprueba ambos archivos en MEMFS;
5. asegura que el splash no reaparece;
6. deshabilita IndexedDB, recarga y comprueba el fail-open.

La última línea debe ser:

```text
PERSISTENCE REGRESSION OK
```

Deja tres capturas con los sufijos `-primera-carga`,
`-splash-desmarcado` y `-recarga-persistida`.

---

## E. Node y las dos puertas

Node no ofrece IndexedDB; por tanto también comprueba el fallback. Hay que
pasar explícitamente el replay verificador: `-norender` solo usa
`commands.txt`, que no contiene hashes esperados.

```sh
cd $WRAPPER/build-premake-wasm/visual/bin
node pyrogenesis.js -replay=verify_commands.txt -norender
# WASM persistence: IndexedDB unavailable; using ephemeral storage
# Replay complete: 200 hashes ok, 0 mismatches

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
| `IDBFS is no longer included by default` | falta la biblioteca JS | añadir `-lidbfs.js` al link visual |
| El primer `Init()` ocurre antes del log de restauración | `syncfs(true)` no retiene una run dependency | añadirla antes del sync y retirarla solo en el callback |
| El splash reaparece con `user.cfg` correcto | `gui.splashscreen.enable = "true"` | desmarcar la casilla antes de OK; la versión solo gobierna el otro término del OR |
| Un perfil “limpio” ya tiene datos | se reutilizó `--user-data-dir` | directorio nuevo y mismo origen para las dos fases de la prueba |
| Persistencia vacía al cambiar de URL | IndexedDB está aislado por origen | mantener esquema, host y puerto |
| `package error ... pyrogenesis.data` en Node | cwd fuera de `bin/` | ejecutar desde el directorio de los tres artefactos |
| `Replay complete: 0 hashes ok` | se usó el `commands.txt` normal | añadir `-replay=verify_commands.txt` |

