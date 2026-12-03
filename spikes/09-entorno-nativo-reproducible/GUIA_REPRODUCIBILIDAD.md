# Guía de reproducibilidad — Entorno nativo reproducible

**Objetivo:** reconstruir desde cero el entorno de build nativo que produce un
`pyrogenesis` cuyos hashes de replay coinciden byte a byte con los goldens
congelados (`GOLDEN_native.txt` 200/200, `GOLDEN2_native.txt` 501/501), **sin
caer en los problemas** de `BITACORA_PROBLEMAS.md`. Cada paso explica por qué se
hace así y qué problema evita (→ Bitácora #N).

El camino feliz asume Fedora 41 x86_64 sin `sudo` y con los requisitos
mínimos: GCC 14, `dnf`, `rpm2cpio`, `cpio`, `make`. Si se parte de este
repositorio, el script `rebuild-native-env.sh` YA ejecuta todos los pasos
automáticamente; esta guía documenta el razonamiento detrás de cada uno.

En toda la guía:

```sh
export ROOT=~/Escritorio/0ad-wasm     # rutas ABSOLUTAS siempre
```

---

## 0. Verificar punto de partida

```sh
cat /etc/fedora-release        # debe decir Fedora 41
git -C "$ROOT/0ad" branch      # debe estar en wasm-port
git -C "$ROOT/0ad" log --oneline -1  # a63dab5048 o posterior
stat "$ROOT/0ad/binaries/system/pyrogenesis"  # el binario actual (será reemplazado)
```

**Por qué auditar el estado:** (→ #1 de la bitácora del spike 06, mismo
principio). Antes de tocar nada, confirmar que se está en la rama correcta
(`wasm-port`) y que los goldens congelados están intactos:

```sh
ls -la "$ROOT/wasm-libs/hash-comparison/GOLDEN"*_native.txt
# Deben existir y tener permisos 444 (read-only).
```

---

## 1. Crear el sysroot persistente (→ #1, #2, #3, #6)

### 1a. Ubicación

```sh
SYSROOT="$ROOT/native-sysroot"   # PERSISTENTE, fuera de /tmp, fuera de 0ad/
mkdir -p "$SYSROOT/rpms"         # cache de RPMs descargados
```

**Por qué no `/tmp`:** (pecado original). `/tmp` se limpia en cada reboot.
El sysroot debe vivir en un lugar persistente junto al proyecto.

**Por qué fuera de `0ad/`:** es un artefacto de build, no código fuente.
Está en `.gitignore`.

### 1b. Bajar los RPMs -devel

```sh
PKGS=(
    libxml2-devel libuuid-devel SDL2-devel libpng-devel enet-devel
    libcurl-devel libicu-devel libsodium-devel fmt-devel boost-devel
    freetype-devel miniupnpc-devel zlib-ng-compat-devel libX11-devel
)
dnf download --destdir="$SYSROOT/rpms" --arch=x86_64 "${PKGS[@]}"
```

**Por qué estos 14 y no otros:** son exactamente los que el linker del
binario de referencia referencia (`-lSDL2`, `-lxml2`, `-lboost_*`, etc.)
para un build con `--without-audio --without-nvtt --without-lobby`.
`openal-devel` NO se incluye (se usa un stub → #3).

**Versiones pinnadas** (Fedora 41, julio 2026) para referencia si hay
que diagnosticar divergencias futuras — ver `BUILD_NATIVE.md`.

### 1c. Extraer los RPMs AL NIVEL CORRECTO (→ #1)

```sh
for rpm in "$SYSROOT/rpms"/*.rpm; do
    rpm2cpio "$rpm" | (cd "$SYSROOT" && cpio -idm)
done
```

**Por qué `cd "$SYSROOT"` y no `cd "$SYSROOT/usr"`:** los RPMs empaquetan
rutas que empiezan con `./usr/...`. Extraer dentro de `$SYSROOT` produce
`$SYSROOT/usr/include/...` (correcto). Extraer dentro de `$SYSROOT/usr`
produciría `$SYSROOT/usr/usr/...` (→ #1).

Verificar:

```sh
ls "$SYSROOT/usr/include"        # debe mostrar boost/, SDL2/, libxml2/, png.h, ...
ls "$SYSROOT/usr/lib64/pkgconfig"  # debe mostrar sdl2.pc, libxml-2.0.pc, ...
```

### 1d. Crear stub de openal.pc (→ #3)

```sh
PKGCONFIG_DIR="$SYSROOT/usr/lib64/pkgconfig"
cat > "$PKGCONFIG_DIR/openal.pc" << 'EOF'
prefix=/usr
exec_prefix=${prefix}
libdir=${exec_prefix}/lib64
includedir=${prefix}/include

Name: OpenAL
Description: OpenAL stub (audio disabled)
Version: 1.23.1
Libs: -L${libdir} -lopenal
Cflags: -I${includedir}
EOF
```

**Por qué el stub:** el módulo `lowlevel` de premake5.lua declara `openal`
en sus `extern_libs` SIN guard `--without-audio`. Premake ejecuta
`pkg-config --cflags openal` durante la generación; si el `.pc` no existe,
aborta. Con el stub, el probe pasa y el build continúa. OpenAL no se linkea
al binario final porque `lowlevel` es una `StaticLib` y el guard
`--without-audio` SÍ existe en `used_extern_libs` (que controla el link del
ejecutable). (→ #3)

### 1e. Corregir TODAS las rutas en los `.pc` (→ #2, #6)

```sh
for pc in "$PKGCONFIG_DIR"/*.pc; do
    # prefix (tolera espacios: ICU usa "prefix = /usr")
    sed -i "s|^prefix\s*=\s*/usr$|prefix=$SYSROOT/usr|" "$pc"

    # exec_prefix hardcodeado → variable
    sed -i "s|^exec_prefix\s*=\s*/usr$|exec_prefix=\${prefix}|" "$pc"

    # libdir /usr/lib64 → ${exec_prefix}/lib64
    sed -i "s|^libdir\s*=\s*/usr/lib64$|libdir=\${exec_prefix}/lib64|" "$pc"
    sed -i "s|^sharedlibdir\s*=\s*/usr/lib64$|sharedlibdir=\${exec_prefix}/lib64|" "$pc"

    # includedir: /usr/include → ${prefix}/include
    # también con subdirectorio: /usr/include/libxml2 → ${prefix}/include/libxml2
    sed -i "s|^includedir\s*=\s*/usr/include$|includedir=\${prefix}/include|" "$pc"
    sed -i "s|^includedir\s*=\s*/usr/include/\(.*\)$|includedir=\${prefix}/include/\1|" "$pc"

    # Literales en Libs: y Cflags:
    sed -i 's|-L/usr/lib64|-L${libdir}|g' "$pc"
    sed -i 's|-I/usr/include|-I${includedir}|g' "$pc"
done
```

**Por qué un fixup tan agresivo:** Fedora 41 hardcodea `exec_prefix=/usr`,
`libdir=/usr/lib64` e `includedir=/usr/include` en casi todos los `.pc`.
Cambiar solo `prefix=` NO propaga el cambio (→ #2). ICU además usa espacios
alrededor del `=` (→ #6). La solución es reescribir TODAS las variables
independientes para que dependan de `${prefix}` o `${exec_prefix}`.

Verificar:

```sh
export PKG_CONFIG_PATH="$PKGCONFIG_DIR"
pkg-config --cflags libxml-2.0    # debe mostrar ruta DENTRO del sysroot
pkg-config --cflags freetype2     # ídem
pkg-config --libs sdl2            # debe mostrar -L.../native-sysroot/usr/lib64
```

### 1f. Symlinks a los `.so` del sistema (→ link)

```sh
for so_link in "$SYSROOT"/usr/lib64/lib*.so; do
    [ -L "$so_link" ] || continue
    target=$(readlink "$so_link")
    [ -n "$target" ] && [[ "$target" != /* ]] || continue
    [ -e "$SYSROOT/usr/lib64/$target" ] && continue  # ya existe
    ln -sf "/usr/lib64/$target" "$SYSROOT/usr/lib64/$target"
done
```

**Por qué:** los RPMs `-devel` instalan symlinks `libSDL2.so` → `libSDL2-2.0.so.0`,
pero el archivo versionado (`libSDL2-2.0.so.0`) solo existe en `/usr/lib64/`
del sistema (viene del paquete runtime, no del `-devel`). Sin estos symlinks,
el linker no puede resolver `-lSDL2`.

### 1g. Eliminar deps privadas de los `.pc`

```sh
sed -i '/^Requires\.private:/d; /^Libs\.private:/d' "$PKGCONFIG_DIR"/*.pc
```

**Por qué:** `pkgconf` moderno exige que todas las dependencias transitivas
(incluso las privadas) tengan su `.pc` presente. Como el sysroot solo
contiene los 14 paquetes mínimos, las deps privadas de algunos `.pc`
referencian paquetes ausentes y hacen fallar `pkg-config --cflags`.

---

## 2. Regenerar makefiles con Premake (→ #4)

```sh
cd "$ROOT/0ad/build/workspaces"
export PKG_CONFIG_PATH="$SYSROOT/usr/lib64/pkgconfig"

./update-workspaces.sh \
    --without-audio \
    --without-nvtt \
    --without-lobby \
    --without-pch \
    --without-atlas
```

**Flags y por qué cada uno:**

| Flag | Razón |
|---|---|
| `--without-audio` | OpenAL/Ogg/Vorbis no instalados; no afectan simulación |
| `--without-nvtt` | NVIDIA Texture Tools no instalado; no afecta simulación |
| `--without-lobby` | gloox/XMPP no instalado; requiere stubs (→ BUILD_LESSONS §5) |
| `--without-pch` | Acelera compilación evitando regeneración de precompiled headers |
| `--without-atlas` | wxWidgets no disponible (→ #4); Atlas es solo el editor de mapas |

**Verificar que el sysroot está en los makefiles:**

```sh
grep -c "native-sysroot" gcc/pyrogenesis.make
# Debe ser > 0. Si es 0, PKG_CONFIG_PATH no se propagó correctamente.
```

---

## 3. Compilar el binario nativo (→ #5)

```sh
cd "$ROOT/0ad/build/workspaces/gcc"

make -j$(nproc) config=release \
    CXXFLAGS="-isystem $SYSROOT/usr/include" \
    LDFLAGS="-L$SYSROOT/usr/lib64"
```

**Por qué `CXXFLAGS` y `LDFLAGS` explícitos:** algunos makefiles de módulos
individuales (como `rlinterface.make`) no heredan todas las rutas de include
que pkg-config devuelve — premake no las propaga correctamente a todas las
static libs (→ #5). Pasar `CXXFLAGS`/`LDFLAGS` al `make` provee una red de
seguridad: el makefile generado las antepone a sus propias flags
(`ALL_CXXFLAGS += $(CXXFLAGS) $(ALL_CPPFLAGS) ...`), cubriendo boost, fmt
y cualquier otro header que el módulo necesite pero cuyo `-isystem` no
aparezca en su `.make`.

El binario se escribe en `$ROOT/0ad/binaries/system/pyrogenesis`.

---

## 4. Verificar contra los goldens congelados

```sh
cd "$ROOT"
bash wasm-libs/verify.sh                       # → REGRESSION OK (200/200)
bash wasm-libs/verify.sh verify2_commands.txt 501  # → REGRESSION OK (501/501)
```

**Qué esperar:** ambos comandos deben imprimir `REGRESSION OK` y salir con
código 0. El script compara los hashes de turno producidos por el nuevo
binario contra los goldens congelados línea por línea.

**Si algo falla:** ver `BITACORA_PROBLEMAS.md` del spike 05 §27 problemas
para diagnóstico de divergencias de hash. Las causas más probables en una
reconstrucción son:
- Versión diferente de un paquete `-devel` (comparar contra la tabla de
  versiones en `BUILD_NATIVE.md`)
- Rama incorrecta (debe ser `wasm-port`, commit `a63dab5048` o posterior)
- CXXFLAGS/LDFLAGS no pasados al `make` (→ #5)

---

## Resumen del camino feliz

```sh
# 1. Sysroot (una vez)
export ROOT=~/Escritorio/0ad-wasm
bash "$ROOT/rebuild-native-env.sh"

# 2. Compilar
cd "$ROOT/0ad/build/workspaces/gcc"
make -j$(nproc) config=release \
    CXXFLAGS="-isystem $ROOT/native-sysroot/usr/include" \
    LDFLAGS="-L$ROOT/native-sysroot/usr/lib64"

# 3. Verificar
cd "$ROOT"
bash wasm-libs/verify.sh
bash wasm-libs/verify.sh verify2_commands.txt 501
```

Cada paso es idempotente: si algo falla, corregir la causa y re-ejecutar.
El script `rebuild-native-env.sh` puede correrse sobre un sysroot existente
sin pérdida de datos (los RPMs cacheados no se re-descorgan, las
extracciones se saltan si los headers ya existen).
