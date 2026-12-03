# Guía de reproducibilidad — Spike 24A

Camino feliz para regenerar y verificar la unidad animada de la entidad 151.

## 1. Estado esperado

```sh
cd $WRAPPER
git -C 0ad branch --show-current
git -C 0ad rev-list --count main..wasm-port
git -C 0ad status --short
```

Tras aplicar la serie final: `wasm-port`, 71 commits y worktree limpio.
Prerrequisitos: emsdk 4.0.10, Node 22, ImageMagick, Chrome, el build nativo
`0ad/binaries/system/pyrogenesis` y los artefactos grandes de las guías
anteriores.

## 2. Descargar solo los 16 objetos LFS medidos

Desde el repo interno:

```sh
cd 0ad
git lfs pull --include=binaries/data/mods/public/art/meshes/skeletal/new/f_dress.dae,binaries/data/mods/public/art/meshes/props/new/dudette_head_a.dae,binaries/data/mods/public/art/meshes/props/new/head_female_d.dae,binaries/data/mods/public/art/meshes/props/helmet/old/iberian_02.dae,binaries/data/mods/public/art/animation/biped/citizen/idle_relax_f.dae,binaries/data/mods/public/art/animation/biped/citizen/idle_relax_f_long.dae,binaries/data/mods/public/art/animation/biped/citizen/idle_relax_f_short.dae,binaries/data/mods/public/art/animation/biped/citizen/walk_relax_f.dae,binaries/data/mods/public/art/animation/biped/citizen/run.dae,binaries/data/mods/public/art/animation/biped/gatherer/idle_carry_meat_f.dae,binaries/data/mods/public/art/animation/biped/gatherer/carry_meat_f.dae,binaries/data/mods/public/art/animation/biped/gatherer/slaughter.dae,binaries/data/mods/public/art/animation/biped/gatherer/gather_meat.dae,binaries/data/mods/public/art/textures/skins/skeletal/iber/dress_female_01_04.png,binaries/data/mods/public/art/textures/skins/props/head/achae_fem_a.dds,binaries/data/mods/public/art/textures/skins/props/helmet/old/iber_02.dds --exclude=
```

No usar `git lfs pull` sin `--include`: el catálogo público completo está
fuera del alcance del spike.

## 3. Generar PMD, PSA, DDS y XML

```sh
cd $WRAPPER
bash wasm-libs/gen_unit_151_assets.sh
```

El script falla si un objeto sigue siendo pointer LFS. Esperado:

```text
Checking the sixteen selective Git LFS objects
Converting four meshes and nine animations
Unit 151 overlay generated
```

La salida vive bajo `wasm-libs/visual-assets/` y está ignorada porque es
regenerable. `git -C 0ad status --short` debe seguir vacío: el smudge LFS no
es un cambio versionado.

## 4. Generar el árbol HTTP y construir

```sh
python3 spikes/20-arquitectura-assets/gen_assets_http.py
```

Exigir `replay unit 151 61 files` y aproximadamente 1,11 MiB.

```sh
cd build-premake-wasm/visual
source ~/emsdk/emsdk_env.sh
emmake make config=release pyrogenesis -j4
```

Los dos miembros host de `sm_full.a` y los 42 símbolos conocidos de
curl/enet/sodium son warnings existentes. Un fallo al crear
`emscripten/cache/*.lock` es de permisos del sandbox, no del código.

## 5. Chrome y gate 24A

Terminal 1:

```sh
cd build-premake-wasm/visual/bin
python3 -m http.server 8095 --bind 127.0.0.1
```

Terminal 2:

```sh
google-chrome --headless=new --remote-debugging-port=9333 \
  --user-data-dir=/tmp/0ad-spike24a-profile --no-first-run \
  --window-size=1280,1100 --use-angle=swiftshader-webgl \
  http://127.0.0.1:8095/index.html
curl -s http://127.0.0.1:9333/json/list
```

Con el ID del target `page`:

```sh
cd $WRAPPER
node spikes/24-unidad-animada/cdp-spike24a.mjs \
  TARGET_ID spikes/24-unidad-animada
```

Esperado:

```text
SPIKE 24A BROWSER GATE OK
unit closure: 61 files, 1168081 bytes
```

El driver congela el píxel SDL `(717,445)`, no una coordenada de mundo nueva,
y exige el comando/hashes del Spike 23. También crea las dos PNG y el JSON.

## 6. Puertas visuales de Node

```sh
cd build-premake-wasm/visual/bin
node pyrogenesis.js -replay=spike23_commands.txt -norender
node pyrogenesis.js -replay=verify_commands.txt -norender
node pyrogenesis.js -replay=verify2_commands.txt -norender
```

Esperado: 60/60, 200/200 y 501/501; cero mismatch.

## 7. Headless canónico

```sh
cd $WRAPPER
bash wasm-libs/verify.sh spike23_commands.txt 60
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
```

Esperado: `REGRESSION OK` 60/60, 200/200 y 501/501.

No se crea un replay nativo nuevo: el gate demuestra que comando y 60 hashes
son exactamente los del replay del Spike 23, ya validado contra x86_64.

## 8. Regresión de cámara y oráculos finales

```sh
node spikes/22-camera-frame/cdp-spike22.mjs \
  TARGET_ID /tmp/spike24a-camera-regression

node --check spikes/24-unidad-animada/cdp-spike24a.mjs
python3 -m py_compile spikes/20-arquitectura-assets/gen_assets_http.py
git diff --check
git -C 0ad diff --check
git -C 0ad rev-list --count main..wasm-port
find 0ad-patches -maxdepth 1 -name '*.patch' | wc -l
```

Esperado: gate de cámara OK, 71 commits/parches y ningún error de formato.

## Troubleshooting

| Síntoma | Causa | Acción |
|---|---|---|
| `Invalid actor citizen_female.xml` | falta una inclusión de variantes | comprobar `base_death_infantry.xml` y regenerar índice |
| `animation ... skeletal no` | PSA no convertido o variante distinta al turno 50 | ejecutar el generador; incluir carry/slaughter/gather observados |
| `Could not load dudette_head_a.dae` | ObjectManager materializó la segunda variación estable de cabeza | descargar ese LFS y regenerar PMD |
| comando X/Z distinto | el gesto no llegó como SDL 717/445 | usar el driver y geometría Chrome de esta guía |
| aparece otra figura magenta | actor de otra entidad fuera del corte | no confundirlo con la ciudadana texturizada enfocada |
| índice conserva una revisión anterior | generador ejecutado antes de los assets | regenerar `asset-index.json` y recargar Chrome |
