# Spike 14 (ICU/L10n) — guía de reproducibilidad

Camino feliz A–F. Cada paso dice **por qué** es así y **qué problema evita**
(`P1`…`P5` remiten a `BITACORA_PROBLEMAS.md`). Los comandos son ejecutables
tal cual: no hay placeholders.

**Prerrequisito:** el árbol en el estado del Spike 13 (parches 0001–0040,
`build-premake-wasm/visual/` construido y verificado), emsdk 4.0.10 en
`~/emsdk`, Chrome y Node 22.

Todos los bloques asumen estas dos líneas:

```sh
export ROOT=~/Escritorio/0ad-wasm            # raíz del repo wrapper
source ~/emsdk/emsdk_env.sh                  # emcc/em++/embuilder/emmake en PATH
```

---

## A. Reconocimiento — las tres preguntas que fijan el diseño

Contestarlas antes de tocar nada ahorra el spike entero: determinan que el
port stock (sin datos ICU) es suficiente, y anticipan el único abort del
camino.

```sh
cd "$ROOT/0ad"

# 1) ¿La traducción pasa por ICU?  NO: la resuelve tinygettext.
grep -rn "tinygettext\|m_Dictionary" source/i18n/L10n.cpp | head
#    -> Translate*() consultan m_Dictionary (tinygettext), sin una sola
#       llamada a icu. ICU solo interviene en locales y formateo.

# 2) ¿Qué partes de ICU necesitan el archivo de datos?
grep -n "getAvailableLocales\|getDisplayName\|createInstance\|TimeZone::" \
  source/i18n/L10n.cpp
#    -> esas cuatro familias abren recursos ICU; el resto de icu::Locale
#       (createCanonical, getUS, getLanguage/Country) es parseo de strings.
#       Tabla completa en SPIKE_ICU.md §1.

# 3) ¿Alguna de esas rutas es fatal sin datos?  SÍ, una:
sed -n '493,501p' source/i18n/L10n.cpp
#    -> FormatDecimalNumberIntoString llama numberFormatter->format() sin
#       comprobar el UErrorCode: sin datos, createInstance devuelve nullptr.
```

**Qué evita:** anticipar (3) evita interpretar el abort del §D.4 como un
fallo del port de ICU o del enlazado (**P3**).

## B. El port de ICU

### B.1 Corregir el port (emsdk 4.0.10 lo trae roto) — evita **P1**

`icu.py` solo inicializa `icu_source_path` dentro de
`create_libicu_common`, pero los creators solo corren para las librerías
que faltan en caché: con `libicu_common.a` cacheada y las demás no, el
resto recibe `None`. Fix del PR upstream #27019 (inicializarlo tras el
`fetch_project`):

```sh
patch -N ~/emsdk/upstream/emscripten/tools/ports/icu.py <<'PATCH'
--- a/tools/ports/icu.py
+++ b/tools/ports/icu.py
@@ -34,6 +34,12 @@
     source_path = ports.get_dir('icu', 'icu') # downloaded icu4c path
     icu_source_path = os.path.join(source_path, 'source')
 
+  # Initialize the source path early: the creators below run only for the
+  # libs that are missing from the cache, so relying on create_libicu_common
+  # to set it up leaves icu_source_path == None for the others.
+  # Upstream fix: emscripten-core/emscripten#27019.
+  prepare_build()
+
   def build_lib(lib_output, lib_src, other_includes, build_flags):
     additional_build_flags = [
         # TODO: investigate why this is needed and remove
PATCH
```

`patch -N` es idempotente: si ya está aplicado responde *"Reversed (or
previously applied) patch detected! Skipping patch"* y no toca el fichero.

### B.2 Construir el port

Descarga `icu4c-68_2-src.zip` de GitHub y compila 449 objetos: ~5 min la
primera vez, cacheado después.

```sh
embuilder build icu
ls -la ~/emsdk/upstream/emscripten/cache/sysroot/lib/wasm32-emscripten/libicu*.a
# libicu_common.a 12.6M | libicu_i18n.a 20.2M | libicu_io.a 0.5M
# libicu_stubdata.a 19K  <- "stub": el port NO trae datos (ver §D.4)
```

### B.3 Comprobar que el fix de B.1 es real (30 s) — evita creer en un fix no probado

Con la caché vacía el bug **no** se manifiesta (`create_libicu_common`
corre primero y deja el path listo), así que hay que reproducir el
escenario a propósito:

```sh
# Guardar el fichero corregido (emsdk no está bajo control de versiones):
cp ~/emsdk/upstream/emscripten/tools/ports/icu.py /tmp/icu.py.fixed

# Revertir el fix y borrar SOLO la librería pequeña (0,8 s de recompilación):
python3 - <<'PY'
import re, pathlib
p = pathlib.Path.home()/"emsdk/upstream/emscripten/tools/ports/icu.py"
s = p.read_text()
s = re.sub(r"\n  # Initialize the source path early.*?\n  prepare_build\(\)\n\n", "\n", s, flags=re.S)
p.write_text(s)
PY
rm -f ~/emsdk/upstream/emscripten/cache/sysroot/lib/wasm32-emscripten/libicu_stubdata.a
embuilder build icu 2>&1 | tail -3
#   TypeError: expected str, bytes or os.PathLike object, not NoneType
#   ...  File ".../icu.py", line 72, in create_libicu_stubdata

# Restaurar el fix y regenerar (1,7 s):
cp /tmp/icu.py.fixed ~/emsdk/upstream/emscripten/tools/ports/icu.py
embuilder build icu 2>&1 | tail -2
```

### B.4 Los headers, en la categoría correcta — evita **P2**

ICU versiona su namespace (`icu_68` / `icu_74`), así que un objeto
compilado contra headers 74 nunca resuelve contra archivos 68. El sysroot
del spike 03 entra en **todos** los proyectos como `-isystem` (por
boost/enet/fmt/curl) y también contiene `unicode/`. Como un compilador
agota **todos los `-I` antes que cualquier `-isystem`**, la única forma
fiable de ganar es un directorio propio que no exponga nada más:

```sh
cd "$ROOT"
mkdir -p wasm-libs/icu-include
ln -sfn ~/emsdk/upstream/emscripten/cache/sysroot/include/unicode \
        wasm-libs/icu-include/unicode
grep 'U_ICU_VERSION "' wasm-libs/icu-include/unicode/uvernum.h   # -> "68.2"
```

Sin esto el link falla con `undefined symbol: vtable for
icu_74::UnicodeString`. En `emscripten5.lua` este directorio entra con
`includedirs` (que emite `-I`), **no** con `externalincludedirs`
(`-isystem`).

## C. Los parches (0041–0044)

Ya aplicados en la rama `wasm-port`; la tabla explica el porqué de cada
decisión para quien los reconstruya.

| # | Qué hace | Por qué así |
|---|---|---|
| 0041 | `CONFIG2_ICU` en `config2.h` (default 1), `-DCONFIG2_ICU=0` en el target headless de premake, y `extern_lib_defs.icu` con `-sUSE_ICU=1` + `icu-include` en visual | El eje ya no es "¿es Emscripten?" sino "¿hay ICU?": visual sí, headless no, **ambos** Emscripten. Feature flag al estilo `CONFIG2_AUDIO` |
| 0042 | Los tres guards pasan de `#if OS_EMSCRIPTEN` a `#if !CONFIG2_ICU` (`JSInterface_L10n.cpp`, `JSInterface_Debug.cpp`, `FontManager.cpp`) | Comportamiento headless idéntico; el visual estrena la API real |
| 0043 | `InitL10n()` en el entry point visual, `-locale=`, el probe `-l10n-probe` y el `initData` sin `buttonCaptions` | El orden obligatorio, abajo; y el caption como oráculo visible |
| 0044 | `BUILD_WASM.md` | Convención de la serie |

**Los scripts manuales también llevan `-DCONFIG2_ICU=0`**
(`build_engine.sh`, `build_visual.sh`): con el default 1 registrarían la
API real de L10n sin ICU enlazado y romperían el link con las vtables
indefinidas del Spike 12.

**El orden de inicialización no es negociable:**

```
MountMods          -> el constructor de L10n escanea l10n/*.po por el VFS
InitBackendDevice  -> inicializa CConfigDB, de donde sale la clave "locale"
InitL10n           -> new L10n
InitEngineRenderer -> CFontManager::LoadFont resuelve el locale por g_L10n
```

Adelantar `InitL10n` rompe en un `ENSURE` de ConfigDB; atrasarlo tras el
renderer rompe en `LoadFont` (que con `CONFIG2_ICU=1` ya no está guardado).

## D. Build visual y verificación en el navegador

### D.1 Borrar los objetos compilados contra los headers de ICU 74

El método fiable es preguntárselo a los ficheros de dependencias, no
adivinar la lista (son 11, repartidos en tres static libs — `L10n.o`
aparece dos veces, porque `engine` y `gui` compilan el mismo fuente):

```sh
cd "$ROOT/build-premake-wasm/visual"
grep -rl "unicode/" obj/ --include="*.d" | sed 's/\.d$/.o/' | xargs rm -f
rm -f obj/pyrogenesis_Release/main_wasm_visual.o bin/pyrogenesis.js bin/pyrogenesis.wasm
```

`main_wasm_visual.o` se borra **aparte** aunque el parche 0043 le añada
`#include "i18n/L10n.h"`: su `.d` es del build anterior, cuando el fichero
todavía no incluía nada de ICU, así que el `grep` no lo encuentra. Regla
general: los `.d` describen el build **pasado**, no el que se va a hacer.

El `rm` de `bin/pyrogenesis.js` es la **trampa del relink** (spike 11): si
el binario existe y es más nuevo que los objetos, make no vuelve a
enlazar y se verifica un binario viejo.

### D.2 Regenerar el workspace y compilar

```sh
cd "$ROOT/0ad/build/premake"
../../libraries/source/premake-core/bin/premake5 --file=premake5.lua \
  --outpath=../../../build-premake-wasm/visual --emscripten=visual --gles \
  --minimal-flags --without-pch --without-tests --without-atlas \
  --without-audio --without-lobby --without-nvtt --without-miniupnpc \
  --without-dap-interface gmake

# Pre-flight: el flag tiene que estar en visual y NO en headless
grep -c "sUSE_ICU=1" ../../../build-premake-wasm/visual/engine.make      # -> 2
grep -o "CONFIG2_ICU=0" ../../../build-premake-wasm/headless/engine.make # -> CONFIG2_ICU=0
# y el -I debe preceder a todos los -isystem:
grep "^INCLUDES" ../../../build-premake-wasm/visual/engine.make | cut -c1-120

cd "$ROOT/build-premake-wasm/visual"
emmake make config=release pyrogenesis -j$(nproc) 2>&1 | tee /tmp/spike14-build.log
grep -c "undefined symbol: .*icu" /tmp/spike14-build.log    # -> 0
```

Los warnings de `curl_*`, `sodium_*` y `QuitEngine` son los de siempre (por
diseño, header-only). Un `icu_74::` aquí significa que falta el §B.4.

### D.3 El diccionario sintético y el arnés

El árbol upstream **no trae ficheros `.po`** (se bajan de Transifex al
publicar), así que el spike fabrica el suyo. Va en el overlay visual, que
se emite antes del bundle base:

```sh
mkdir -p "$ROOT/wasm-libs/visual-assets/data/mods/mod/l10n"
cat > "$ROOT/wasm-libs/visual-assets/data/mods/mod/l10n/es.mod.po" <<'PO'
msgid ""
msgstr ""
"MIME-Version: 1.0\n"
"Content-Type: text/plain; charset=UTF-8\n"
"Content-Transfer-Encoding: 8bit\n"
"Language: es\n"
"Plural-Forms: nplurals=2; plural=(n != 1);\n"

msgid "OK"
msgstr "Aceptar"
PO

# Relink para que el .po entre en el .data (el --preload-file corre al enlazar):
cd "$ROOT/build-premake-wasm/visual"
rm -f bin/pyrogenesis.js && emmake make config=release pyrogenesis
```

Los tres HTML del arnés solo difieren en `Module.arguments`; se derivan del
`index.html` que ya dejó el spike 12:

```sh
cd "$ROOT/build-premake-wasm/visual/bin"
sed "s/arguments: \[\]/arguments: ['-locale=es']/"                 index.html > index-es.html
sed "s/arguments: \[\]/arguments: ['-locale=en_US']/"              index.html > index-en.html
sed "s/arguments: \[\]/arguments: ['-locale=es', '-l10n-probe']/"  index.html > index-probe.html
```

### D.4 Correr y capturar

```sh
# Server: verificar con curl, NUNCA con pgrep (se empareja a sí mismo)
cd "$ROOT/build-premake-wasm/visual/bin" && python3 -m http.server 8095 &
curl -sI http://localhost:8095/index-es.html | head -1        # HTTP 200

# Chrome headless. --window-size mayor que el canvas o el screenshot sale
# cortado (falsa "GO con reservas" del spike 12).
google-chrome --headless=new --user-data-dir=/tmp/spike14-profile \
  --window-size=1280,980 --remote-debugging-port=9333 \
  --enable-logging=stderr --no-first-run \
  "http://localhost:8095/index-es.html" > /tmp/spike14-run.log 2>&1 &
sleep 8

# targetId sin copiar/pegar a mano:
TID=$(curl -s localhost:9333/json | python3 -c \
  "import sys,json; print([t['id'] for t in json.load(sys.stdin) if 'index-es' in t.get('url','')][0])")
node "$ROOT/spikes/14-icu-l10n/cdp-l10n.mjs" "$TID" /tmp/spike14-es.png
```

El driver (estructura del spike 13, sin input) espera `SPIKE: L10n
initialized`, `SPIKE: GUI page loaded` y `SPIKE: mbButton1 caption`, y
recorta el botón en `(300,425)+420x50`. Salida esperada:

```
SPIKE: L10n initialized (locale 'es', 1 dictionary loaded)
SPIKE: mbButton1 caption = 'Aceptar'
```

**El control tiene que fijar el locale** — evita **P4**. Sin `-locale`,
ICU toma el del sistema; si es español (`es_419`), hace fallback a `es` y
**también traduce**: un control así no prueba nada. El control válido es
`index-en.html` (`-locale=en_US`) → `0 dictionaries loaded` → `OK`.

**Matar Chrome y lanzarlo en comandos separados** — evita **P5**. `pkill
-f` compara contra la línea de comandos entera, así que una línea que mata
*y* lanza contiene el patrón dos veces y el shell se mata a sí mismo:

```sh
pkill -f "user-data-dir=/tmp/spike14[-]profile"; sleep 1   # comando 1
# comando 2, aparte:
rm -rf /tmp/spike14-profile
google-chrome --headless=new --user-data-dir=/tmp/spike14-profile ... &
```

El probe de datos (`index-probe.html`) **está previsto que mate el
módulo** en su última llamada (**P3**), por eso va opt-in y ordenado de
menos a más destructivo — el log conserva los tres resultados anteriores:

```
SPIKE: L10n probe: GetAllLocales() -> 0 locale(s)
SPIKE: L10n probe: display name -> 'en (US)'
SPIKE: L10n probe: FormatMillisecondsIntoDateString(0) -> '-'
SPIKE: L10n probe: calling FormatDecimalNumberIntoString(1234.5)
                   -> Uncaught RuntimeError: null function   (en /tmp/spike14-run.log)
```

## E. Regresión

`config2.h` es un header y la lista de flags cambió: la regla de build
incremental-**por-existencia-de-objeto** no lo detecta, así que toca build
limpio. Saltarse el `rm -rf` daría un OK falso con objetos viejos.

```sh
cd "$ROOT"
rm -rf wasm-libs/obj-full
bash wasm-libs/build_engine.sh
bash wasm-libs/verify.sh                          # -> REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501 # -> REGRESSION OK (501/501)
```

**Protocolo sagrado del Spike 08** (se tocó `premake5.lua`): la generación
**nativa** debe quedar byte-idéntica. Todos los cambios viven bajo
`if _OPTIONS["emscripten"]`, pero eso se verifica, no se supone:

⚠ `git checkout --` **descarta el worktree**: la copia en `/tmp/lua-mine`
es la única red si los cambios aún no están commiteados. Lo más seguro es
correr este bloque con los `.lua` ya commiteados (§F), de modo que el
`checkout` sea recuperable con `git checkout HEAD -- ...`.

```sh
mkdir -p /tmp/lua-mine
cd "$ROOT/0ad/build/premake"
PM=../../libraries/source/premake-core/bin/premake5

cp premake5.lua emscripten5.lua /tmp/lua-mine/
git checkout -- premake5.lua emscripten5.lua          # vuelve a HEAD
$PM --file=premake5.lua --outpath=/tmp/gcc-pristine --without-tests --without-atlas gmake >/dev/null

cp /tmp/lua-mine/*.lua .                              # restaura los cambios
$PM --file=premake5.lua --outpath=/tmp/gcc-mine --without-tests --without-atlas gmake >/dev/null

diff -r /tmp/gcc-pristine /tmp/gcc-mine && echo "IDÉNTICOS"
git -C "$ROOT/0ad" status --short build/premake/      # debe listar los 2 .lua modificados
```

La última línea es la red de seguridad del propio protocolo: confirma que
los cambios volvieron al worktree tras el `git checkout --`.

## F. Cierre

```sh
cd "$ROOT/0ad"
git add -A && git commit          # un parche = un commit, guardado con CONFIG2_ICU
cd "$ROOT"
rm -f 0ad-patches/*.patch
git -C 0ad format-patch --no-signature -o ../0ad-patches --quiet main..wasm-port
```

`--no-signature` no es opcional: sin él, cada regeneración reescribe la
firma `2.x.y` de los 44 ficheros y el diff del repo wrapper se vuelve
ilegible.
