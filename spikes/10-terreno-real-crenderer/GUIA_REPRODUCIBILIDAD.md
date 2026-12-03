# Spike 10 — Guía de reproducibilidad (terreno real vía CRenderer)

Camino feliz para reproducir el spike de punta a punta, con el porqué de
cada paso y referencia al problema que evita (P1–P8 =
`BITACORA_PROBLEMAS.md` de este directorio; el informe principal con el
reconocimiento completo es `../SPIKE_TERRENO_REAL.md`).

Resultado esperado al final: el terreno del replay mainland renderizado en
WebGL2 con las texturas reales del bioma temperate y transiciones por
alphamaps, vía el CRenderer real (FreeType stubeado), con la simulación
byte-idéntica a los goldens (200/200 + 501/501 headless, 200/200 visual).

---

## 0. Prerrequisitos y estado de partida

Punto de partida: el repo tal como quedó tras el spike 09 — `wasm-port` en
el commit 0020 (`BUILD_NATIVE.md`), goldens en verde.

- emsdk 4.0.10 en `~/emsdk`; Node.js 22; Chrome/Chromium del sistema.
- `spikes/02-sm-compilacion/sm_full.a` y `wasm-libs/install/lib/libxml2.a`.
- **`native-sysroot/`** poblado (`bash rebuild-native-env.sh`): de ahí salen
  los headers de FreeType. Sin él, nada del set de fuentes compila.
- **ImageMagick** (stock en Fedora; `magick -list format | grep DDS` debe
  decir `rw+`): es el encoder de los `.cached.dds` (P8).
- Assets del spike 03 en su sitio (`spikes/03-integracion/assets/`).
- Nada que instalar con sudo. Lo único nuevo (git-lfs) va standalone a
  `~/.local/bin` en el paso 5, **con aprobación previa de Dan** (regla del
  proyecto: avisar antes de instalar o descargar volúmenes).

**Antes de tocar nada, atestar los verdes** (Fase 0 de los spikes 06/08):

```sh
bash wasm-libs/verify.sh                          # → REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501 # → REGRESSION OK (501/501)
```

**Por qué:** sin baseline, un rojo posterior no distingue "lo rompí yo" de
"ya estaba roto".

## 1. Código: rama `wasm-port` con los commits 0021–0027

```sh
cd 0ad && git log --oneline main..wasm-port | head -7
# 0027 Document the visual CRenderer patches in BUILD_WASM.md
# 0026 Render the replay terrain through CRenderer in the visual entry point
# 0025 Upload dynamic buffer regions without glMapBuffer under Emscripten
# 0024 Fix infinite recursion in LoadAlphaMap when the standard set is missing
# 0023 Null-check the CVideoMode device in the gpuskinning hook under Emscripten
# 0022 Require a backend device for CGameView under Emscripten
# 0021 Link the real CRenderer in the visual WASM build via FreeType stubs
```

(O reconstruir desde upstream con `git am ../0ad-patches/*.patch`, serie de
27 — ver `../../0ad-patches/README.md`.)

Qué evita cada parche:

- **0021** — los stubs FT_* (`lib/sysdep/os/emscripten/efreetype.cpp`, con
  firmas planas — evita **P3**) y el cableado premake: el modo
  `--emscripten=visual` deja de excluir `Renderer.cpp`/`Font*.cpp`;
  `extern_lib_defs.freetype` apunta `wasm-libs/ft-include` + el freetype2
  del sysroot (en ESE orden — evita **P2**); overlay opcional
  `wasm-libs/visual-assets` en el link visual. El modo headless queda con
  su set de objetos golden intacto.
- **0022** — CGame solo crea CGameView si CVideoMode tiene device. Sin
  esto, con CRenderer vivo CGame construiría CGameView con device nulo. El
  efecto lateral es deliberado: sin view, el UnitManager nunca recibe
  ObjectManager y la simulación es EXACTAMENTE la headless de los goldens
  (cero carga de actores/modelos).
- **0023** — null-check del device en el hook `gpuskinning` — evita **P5**
  (es el único hook de `ReadConfigAndSetupHooks` que toca el device, y los
  hooks se ejecutan al registrarse).
- **0024** — `LoadAlphaMap` compara `alphaMapType` y no la ruta completa —
  evita la recursión infinita de **P6** cuando el set standard falta.
- **0025** — buffers dinámicos por staging + `glBufferSubData` — evita
  **P7**. No usar `-sFULL_ES3=1`: emula la API equivocada
  (`glMapBufferRange`, no el `glMapBuffer` que llama el backend).
- **0026** — el entry point (`main_wasm_visual.cpp`): CRenderer se crea
  DESPUÉS de `MountMods` (su ctor registra los validadores RelaxNG de
  terrain, que necesitan `art/terrains/` montado) y ANTES de `new CGame`
  (el MapReader asigna entradas de terreno a los tiles solo si
  `CTerrainTextureManager::IsInitialised()`); las entradas se cargan eager
  en el main (el task del Loader solo lo registra CGameView, que aquí no
  existe); la escena es una `LiteScene` mínima que somete SOLO patches
  (LOS/territorio/minimapa son las clases reales leyendo la sim real);
  config conservadora fijada por código ANTES de crear CRenderer
  (`materialmgr.quality=3` — clave, ver paso 6 — y shadows/postproc/water
  off). La sonda `AlphamapsUsable()` decodifica un alphamap antes de
  habilitar la sumisión de patches (defensa de **P6**: existencia ≠
  decodificable con pointers LFS).
- **0027** — documentación en `BUILD_WASM.md`.

## 2. Piezas del repo wrapper (ya versionadas; verificar que están)

```sh
ls wasm-libs/ft-include/freetype/config/ftconfig.h   # shim de P2
ls wasm-libs/visual-assets/data/mods/public/art/terrains/biome-temperate-europe/ | wc -l  # 26 XML
ls wasm-libs/gen_terrain_cache.sh                    # encoder de la fase C
grep efreetype wasm-libs/build_engine.sh             # exclusión del stub
```

**Por qué el shim vive en el wrapper y no en el sysroot:** `native-sysroot/`
lo regenera `rebuild-native-env.sh` desde los RPMs — cualquier edición ahí
se pierde y lo ensucia como referencia (P2).

**Por qué el overlay versiona SOLO los XML:** los 26 terrain XML son texto
diminuto y definen el mapeo tag→textura→material; los binarios (alphamaps
del pull LFS, `.cached.dds` generados) son regenerables y están
gitignorados (`.gitignore` del wrapper).

**Por qué `build_engine.sh` excluye `efreetype.cpp`:** el build headless
canónico globa `lib/` entero; sin la exclusión compilaría el stub sin
headers de FreeType. Excluirlo mantiene el set de objetos del golden
byte-por-byte (nada headless referencia FT_*).

## 3. Generar el workspace visual

```sh
cd 0ad/build/premake
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake
```

**Por qué premake y no `build_visual.sh`:** este spike enlaza CRenderer y
decenas de archivos nuevos; la lista real de archivos y dependencias del
premake (spike 08) es lo que evita el ciclo "símbolo olvidado → abort
críptico" (bitácora 07 P2/P3). El script manual del spike 07 quedó
obsoleto para este alcance (no conoce los archivos de fuentes/renderer).

**Si tocás cualquier `.lua`:** protocolo del byte-diff pristine-vs-modified
del spike 08 §9 (la generación NATIVA debe quedar byte-idéntica). En este
spike se corrió tras CADA edición de `premake5.lua`/`emscripten5.lua`.

## 4. Build y verificación de la fase B (CRenderer vivo, sin arte todavía)

```sh
source ~/emsdk/emsdk_env.sh
cd build-premake-wasm/visual && emmake make -j"$(nproc)" config=release pyrogenesis
echo "BUILD_EXIT=$?"    # ← mirar ESTE número y grep -c "error:" en el log — evita P1
```

Primero la puerta de determinismo en Node, después los píxeles (disciplina
del spike 07):

```sh
cd bin && node pyrogenesis.js -replay=verify_commands.txt -norender
# → Replay complete: 200 hashes ok, 0 mismatches   (exit 0)
```

Después el navegador:

```sh
cp ../../../wasm-libs/visual/index.html . && python3 -m http.server 8093 &
google-chrome --headless=new --disable-gpu --enable-unsafe-swiftshader \
  --window-size=1060,1400 --virtual-time-budget=240000 \
  --dump-dom http://localhost:8093/ | grep -o 'SPIKE:[^<]*'
```

**Por qué `--dump-dom` y no la consola:** el harness vuelca el log del
motor al DOM; la captura `CONSOLE` de Chrome headless trunca. Para
depurar crashes, añadir al harness el hook de `window.onerror` que vuelca
`e.error.stack` al log y relinkar con `--profiling-funcs` (solo link, no
recompila) — el método que resolvió **P5**.

Secuencia esperada SIN los assets de la fase C (los alphamaps aún son
pointers LFS):

```
SPIKE: GL device created: ... OpenGL ES 3.0 (WebGL 2.0 ...)
SPIKE: CRenderer initialized (FreeType stubbed)
ERROR: Failed to load alphamap: standard      ← ×25, esperado (P6 parcheado: ya no recurre)
SPIKE: 25 terrain texture entries loaded
GAME STARTED, ALL INIT COMPLETE
SPIKE: alphamaps missing/undecodable; terrain patch submission disabled
SPIKE: first CRenderer frame presented        ← fase B cumplida
Turn 0 done ... Turn 150 done ...
```

(El contador de hashes en 0 en el navegador es la falsa alarma conocida de
la bitácora 07 P5: `commands.txt` no lleva oráculo.)

## 5. Pull LFS selectivo (REQUIERE aprobación humana previa)

Las texturas del arte son pointers Git LFS de 129 bytes. Este paso baja
**127 MB** de gitea.wildfiregames.com y **se pregunta antes** (regla del
proyecto). Aprobado en el spike: git-lfs standalone, sin sudo.

```sh
mkdir -p ~/.local/bin && cd /tmp
VER=$(curl -fsSL https://api.github.com/repos/git-lfs/git-lfs/releases/latest | grep -o '"tag_name": *"[^"]*"' | cut -d'"' -f4)
curl -fsSL -o lfs.tgz "https://github.com/git-lfs/git-lfs/releases/download/$VER/git-lfs-linux-amd64-$VER.tar.gz"
tar xzf lfs.tgz && cp git-lfs-*/git-lfs ~/.local/bin/ && export PATH="$HOME/.local/bin:$PATH"

cd 0ad && git lfs install --local --skip-smudge
git lfs pull --include="binaries/data/mods/public/art/textures/terrain/types/temperate/cliff_01.png,...(las 16 difusas; lista completa en wasm-libs/gen_terrain_cache.sh)...,binaries/data/mods/public/art/textures/terrain/alphamaps/standard/*.png"
```

**Por qué `--local --skip-smudge`:** config SOLO en este repo (no toca
`~/.gitconfig`) y sin re-smudgear el checkout entero (que dispararía
descargas masivas en el próximo checkout).

**Por qué lista EXPLÍCITA de 16 archivos y no `types/temperate/*.png`:** el
glob arrastraría también los `_norm`/`_spec` del directorio (~150 MB extra
que no se usan — ver paso 6). Los tamaños exactos se leen de los propios
pointers (`size <bytes>`) SIN descargar: así se presupuestó el pedido de
aprobación.

**Por qué alphamaps aparte:** son 14 PNG grises de 33 KB en total que el
motor decodifica DIRECTO (sin cache/NVTT) al construir las entradas de
terreno; van como PNG reales, no como DDS.

## 6. Generar los `.cached.dds` e instalar el overlay

```sh
bash wasm-libs/gen_terrain_cache.sh
# → 16 × .cached.dds (DXT1, mips completos, ~2.8 MB c/u) + 14 alphamaps
#   en wasm-libs/visual-assets/ (39 MB)
```

**Por qué `.cached.dds` (archive cache) y no PNGs sueltas ni loose cache:**
el WASM se construye sin NVTT → una PNG sin cache termina en textura de
error magenta (`ConvertTexture` → "NVTT not available"). El loose cache
tampoco sirve: su nombre incluye un hash de **mtime+tamaño de la fuente**,
irreproducible bajo `--preload-file`/MEMFS. El archive cache
(`<fuente>.png.cached.dds`) es el único camino estable: `CCacheLoader` lo
usa **incondicionalmente cuando la fuente ni siquiera existe** — por eso el
overlay lleva SOLO los DDS, sin las PNG.

**Por qué ImageMagick y no `pyrogenesis -archivebuild`:** el oráculo nativo
del spike 09 está construido `--without-nvtt` y su ArchiveBuilder asserta
sin producir nada — **P8**. El DDS de ImageMagick es estándar (fourcc DXT1
+ cadena mip completa) y el motor lo decodifica por el mismo camino de
runtime que un cache de NVTT. Reserva documentada: en producción, generar
el cache con un build nativo CON NVTT.

**Por qué basta con las difusas (`materialmgr.quality=3`, fijado en 0026):**
los terrain XML de temperate usan materiales norm/spec, pero con quality<4
`CMaterialManager` redirige a la alternativa `terrain_base.xml` (del mod
base `mod`, ya presente en los assets del spike 03), que muestrea SOLO
`baseTex` — sin defines `USE_NORMAL_MAP`/`USE_SPECULAR_MAP` y sin ~150 MB
más de pull.

## 7. Relink del target visual

```sh
cd build-premake-wasm/visual && rm -f bin/pyrogenesis.js
emmake make config=release pyrogenesis
# bin/pyrogenesis.data pasa de ~6.0 MB a ~46.6 MB
```

**Por qué el `rm`:** el contenido del overlay entra al `.data` en el LINK
(`--preload-file`), pero los archivos preloadeados NO son prerrequisitos
del makefile — sin borrar el target, `make` diría "nothing to be done" y el
`.data` quedaría viejo (variante del P1: artefacto presente ≠ artefacto
correcto).

## 8. Verificación de la fase C (terreno real visible)

```sh
python3 -m http.server 8093 &   # en build-premake-wasm/visual/bin, con index.html
google-chrome --headless=new --disable-gpu --enable-unsafe-swiftshader \
  --window-size=1060,1000 --virtual-time-budget=300000 \
  --screenshot=terreno.png http://localhost:8093/
```

Secuencia esperada (las diferencias contra el paso 4):

```
SPIKE: 25 terrain texture entries loaded      ← ya sin errores de alphamap
GAME STARTED, ALL INIT COMPLETE
ERROR: Error creating sky cubemap 'cumulus'...             ← esperado (cielo fuera de alcance)
ERROR: CCacheLoader failed ... temperate/..._norm.png      ← esperado: los XML declaran los
ERROR: CCacheLoader failed ... temperate/..._spec.png        samplers pero terrain_base no
SPIKE: first CRenderer frame presented                       los muestrea; textura de error
Turn 0 done ... Replay complete                              sin efecto visual
```

Y en la captura: pasto real, parches de dirt, suelos de bosque y roca de
cliff **con transiciones suaves** (el composite A8 de alphamaps en el blend
pass). Referencia: `../SPIKE_TERRENO_REAL_terreno.png`.

Re-atestar el determinismo del binario final:

```sh
cd bin && node pyrogenesis.js -replay=verify_commands.txt -norender
# → Replay complete: 200 hashes ok, 0 mismatches   (exit 0)
```

## 9. Puertas de regresión headless (fase D)

Tres de los archivos parcheados también los compila el build headless
canónico: `ps/Game.cpp`, `graphics/TerrainTextureManager.cpp`,
`renderer/RenderingOptions.cpp`. El build es incremental **por existencia
de objetos** (trampa documentada desde el spike 05), así que:

```sh
rm wasm-libs/obj-full/ps_Game.o \
   wasm-libs/obj-full/graphics_TerrainTextureManager.o \
   wasm-libs/obj-full/renderer_RenderingOptions.o
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh                          # → REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501 # → REGRESSION OK (501/501)
```

**Por qué el `rm` manual:** sin él, `build_engine.sh` linkea los objetos
VIEJOS y la puerta "pasa" sin haber probado los parches — un verde falso.

Y respaldar la serie (regla del proyecto tras commits en `wasm-port`):

```sh
rm 0ad-patches/*.patch
git -C 0ad format-patch --no-signature -o ../0ad-patches main..wasm-port
```

## Resultados esperados (tabla de cierre)

| Verificación | Resultado |
|---|---|
| `emmake make ... pyrogenesis` (visual) | BUILD_EXIT=0, 0 errores en el log |
| Node `-replay=verify_commands.txt -norender` | `Replay complete: 200 hashes ok, 0 mismatches`, exit 0 |
| Navegador fase B (sin arte) | `SPIKE: first CRenderer frame presented`, sin crash, patches deshabilitados |
| `gen_terrain_cache.sh` | 16 `.cached.dds` DXT1 + 14 alphamaps, overlay de 39 MB |
| Navegador fase C (con arte) | Terreno multi-textura real con blending; réplica completa renderizando |
| `verify.sh` (headless) | `REGRESSION OK (200/200)` |
| `verify.sh verify2_commands.txt 501` | `REGRESSION OK (501/501)` |
