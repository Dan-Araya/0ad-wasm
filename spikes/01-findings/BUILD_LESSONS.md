# BUILD_LESSONS.md — Problemas encontrados al compilar 0 A.D. desde cero

**Fecha:** 2026-06-18
**Rama:** `spike/spidermonkey-wasm`
**Contexto:** Build de `pyrogenesis` en Fedora 41 sin acceso a `sudo`, con el objetivo de medir el impacto de desactivar el JIT.

---

## 1. Dependencias de sistema sin `sudo`

### Síntoma

Fedora instala los paquetes runtime (`.so` versionadas) pero no los headers (`-devel`). Sin `sudo dnf install`, el build falla con:

```
fatal error: fmt/printf.h: No existe el fichero o el directorio
fatal error: boost/random/linear_congruential.hpp: No existe el fichero o el directorio
...
/usr/bin/ld: no se puede encontrar -lSDL2
```

### Solución aplicada

1. Bajar cada RPM `-devel` con `dnf download --destdir=/tmp/rpms`
2. Extraerlos a un sysroot manual: `rpm2cpio pkg.rpm | (cd /tmp/sysroot && cpio -idm)`
3. Corregir paths en los `.pc` de pkg-config para que apunten al sysroot:
   ```sh
   sed -i 's|^prefix=/usr|prefix=/tmp/sysroot/usr|' *.pc
   ```
4. Crear symlinks a las `.so` versionadas del sistema:
   ```sh
   ln -sf /usr/lib64/libSDL2-2.0.so.0 /tmp/sysroot/usr/lib64/libSDL2-2.0.so.0
   ```
5. Eliminar `Requires.private` y `Libs.private` de los `.pc` (pkgconf moderno exige que todas las dependencias transitivas estén presentes incluso para `--cflags`):
   ```sh
   sed -i '/^Requires.private:/d; /^Libs.private:/d' *.pc
   ```

### Paquetes extraídos (12)

`libxml2-devel`, `libuuid-devel`, `SDL2-devel`, `libpng-devel`, `enet-devel`, `libcurl-devel`, `libicu-devel`, `libsodium-devel`, `fmt-devel`, `boost-devel`, `freetype-devel`, `gloox-devel`, `openal-soft-devel`, `libogg-devel`, `libvorbis-devel`, `miniupnpc-devel`, `zlib-ng-compat-devel`

### Entorno final para compilar

```sh
export PKG_CONFIG_PATH=/tmp/sysroot/usr/lib64/pkgconfig:/tmp/libxml2-extracted/usr/lib64/pkgconfig
export CXXFLAGS="-isystem /tmp/sysroot/usr/include -isystem /tmp/sysroot/usr/include/fmt"
export LDFLAGS="-L/tmp/sysroot/usr/lib64 -L/tmp/libxml2-extracted/usr/lib64 -L/tmp/libuuid-extracted/usr/lib64"
export PATH="/usr/lib64/llvm18/bin:$PATH"   # llvm-objdump, cbindgen
```

### Lección para WASM

No aplica directamente (Emscripten tiene su propio sysroot), pero la fragilidad de pkg-config como mecanismo de descubrimiento será un problema similar al cross-compilar a WASM. Recomendación: generar un script que configure el entorno completo.

---

## 2. Git LFS en los assets del juego

### Síntoma

```
ERROR: Failed to load map maps/scenarios/saharan_oases.pmp: File_InvalidType
```

El archivo `.pmp` tiene 132 bytes y contiene solo metadatos LFS:
```
version https://git-lfs.github.com/spec/v1
oid sha256:e73374eb84ac17fce8ec89aa54f8be1078075de1730ee94994164fd983b90594
size 1025732
```

### Solución aplicada

Usar mapas procedurales (`random/mainland`, `random/alpine_lakes`) que no dependen de archivos binarios pregenerados.

### Lección

Para builds completos: `git lfs install && git lfs pull` en el repo `0ad/`. Para WASM: todos los assets (mapas, texturas, modelos, sonidos) deberán incluirse en el VFS de Emscripten. Una estrategia de empaquetado (preload) será necesaria.

---

## 3. SpiderMonkey requiere herramientas específicas

### Dependencias encontradas

| Herramienta | Versión requerida | Cómo se resolvió |
|---|---|---|
| `llvm-objdump` | LLVM 18+ | `/usr/lib64/llvm18/bin/llvm-objdump` (ya instalado, fuera de PATH) |
| `cbindgen` | 0.29+ | `cargo install cbindgen` |
| `rustc` + `cargo` | 1.92 | Ya instalado en `/opt/rust/` |
| Python 3 | 3.9+ | Sistema (3.13) |

### Nota

Poner `/usr/lib64/llvm18/bin` en `PATH` causó que mach usara `clang` en vez de `gcc`. No hubo problemas de ABI en el resultado final, pero es algo a monitorear — MozJS compilado con Clang enlazado contra código compilado con GCC es frágil.

---

## 4. Premake no propaga dependencias transitivas

### Síntoma

El módulo `tinygettext` incluye `ps/CLogger.h` que usa `<fmt/printf.h>`, pero el makefile generado para tinygettext no incluye la ruta a `fmt`. Similar para `boost` en otros módulos. El premake asume que las dependencias están en paths estándar (`/usr/include`).

### Solución aplicada

Pasar `CXXFLAGS` con `-isystem /tmp/sysroot/usr/include` al invocar `make`, cubriendo todas las dependencias de headers.

### Lección para WASM

El sistema Premake de 0 A.D. (`extern_libs5.lua`) usa `add_default_include_paths()` para fmt y boost en Linux, asumiendo rutas estándar. Para cross-compilación, habrá que modificar estas funciones o usar `pkgconfig.add_includes()` (que requiere fmt ≥ 5.3.0 con `.pc`).

---

## 5. `--without-lobby` deja símbolos indefinidos

### Síntoma

```
undefined reference to `XmppClient::recv()'
undefined reference to `XmppClient::~XmppClient()'
undefined reference to `XmppClient::GetJID()'
...
```

### Causa

El flag `--without-lobby` define `CONFIG2_LOBBY=0` y excluye `source/lobby/XmppClient.cpp` de la compilación. Pero el código en `NetClient.cpp`, `GameSetup.cpp`, `main.cpp` y `GameView.cpp` referencia métodos de `XmppClient` sin guards `#if CONFIG2_LOBBY`. Aunque `g_XmppClient` es `nullptr` en runtime, el linker necesita los símbolos.

### Solución aplicada

Archivo stub en `source/lobby/scripting/XmppClientStub.cpp` con implementaciones vacías de todos los métodos referenciados desde fuera del módulo lobby:

```cpp
class XmppClient::Impl {};

XmppClient::XmppClient(...) {}
XmppClient::~XmppClient() {}
void XmppClient::recv() {}
void XmppClient::SendIqGetConnectionData(...) {}
// ... etc
```

Se colocó en `lobby/scripting/` porque ese directorio sí se compila incluso con `--without-lobby`.

### Lección para WASM

Posiblemente quieras deshabilitar networking, audio, atlas, etc. con los flags `--without-*`. Cada uno puede requerir stubs similares. Conviene revisar sistemáticamente los guards `#if CONFIG2_*` en el código que referencia símbolos de módulos deshabilitados.

---

## 6. Replay corrupto causa crash en serialización final

### Síntoma

```
ERROR: JavaScript error: simulation/ai/petra/attackPlan.js line 2287
deepcopy requires one argument.
terminate called after throwing an instance of 'PSERROR_Serialize_ScriptError'
```

### Causa

La partida se generó con `pkill` para detenerla (ya había 18K turnos), lo que dejó el estado interno de la AI en un punto inconsistente. Al final del replay, `ComputeStateHash()` intenta serializar todo el estado de simulación y falla.

### Solución aplicada

Comentar temporalmente `Replay.cpp:331-333`:
```cpp
// std::string hash;
// bool ok = g_Game->GetSimulation2()->ComputeStateHash(hash, false);
// ENSURE(ok);
// debug_printf("# Final state: %s\n", Hexify(hash).c_str());
```

### Lección

Para benchmarks reproducibles:
- Dejar que la partida termine con condición de victoria (ej. `conquest`, varios AIs para asegurar que alguien gane)
- O usar `-autostart-speed` alto para acelerar la partida
- O truncar el replay limpiamente (el formato `commands.txt` permite cortar en cualquier `end`)

---

## 7. Formato de profile.txt no documentado

### Formato

Columnas separadas por `|`. La indentación jerárquica se marca con `|-` y `| |-`, etc. Cada nivel de indentación agrega un `|` extra, desplazando las columnas de datos:

```
|  ← columna 0: vacía (primer | es marcador de nivel)
|-sim update             | count | time_ms | 0.0 | 0.000
| |-AI script            | count | time_ms | 0.0 | 0.000
| | |-Subevent           | count | time_ms | 0.0 | 0.000
```

- Nivel 1 (`|-`): tiempo en `$4` (awk -F'|')
- Nivel 2 (`| |-`): tiempo en `$5`
- Nivel 3 (`| | |-`): tiempo en `$6`

### Parsing correcto

```sh
# Nivel 1
grep "sim update" profile.txt | awk -F'|' '{print $4}' | tr -d ' '

# Nivel 2
grep "AI script" profile.txt | awk -F'|' '{print $5}' | tr -d ' '
```

---

## 8. `mach` de Mozilla (build de SpiderMonkey)

### Complejidad

El build de MozJS no usa autotools/CMake, sino `mach` + `moz.build` + Python configure. Esto hace que sea difícil de instrumentar para cross-compilación.

### Archivos clave

| Archivo | Rol |
|---|---|
| `libraries/source/spidermonkey/build.sh` | Script principal (download, patch, build, install) |
| `libraries/source/spidermonkey/mozconfig` | Configuración de `mach` |
| `libraries/source/spidermonkey/patches/` | 9 parches WFG |

### Flags relevantes para WASM

`mach` soporta `--target=wasm32-unknown-emscripten` pero requiere un toolchain configurado. La sección de mozconfig que controla el target:
```
ac_add_options --target=x86_64  # actual
```
Debería cambiarse a `wasm32-unknown-emscripten` para WASM, pero esto activa todo un árbol de configuración diferente en el build system de Mozilla.

---

## Resumen rápido

```
# Entorno mínimo para recompilar en el futuro:
export PKG_CONFIG_PATH=/tmp/sysroot/usr/lib64/pkgconfig
export CXXFLAGS="-isystem /tmp/sysroot/usr/include"
export LDFLAGS="-L/tmp/sysroot/usr/lib64"
export PATH="/usr/lib64/llvm18/bin:$PATH"

# Replay funcional:
cd binaries/system
./pyrogenesis-baseline-jit-on \
  -replay="$HOME/.local/share/0ad/replays/0.29.0/2026-06-18_0004/commands.txt"

# Re-generar replay limpio:
./pyrogenesis-baseline-jit-on \
  -autostart="random/mainland" -autostart-nonvisual \
  -autostart-ai=1:petra -autostart-ai=2:petra \
  -autostart-players=2 -autostart-size=192 \
  -autostart-seed=42 -mod=public
```
