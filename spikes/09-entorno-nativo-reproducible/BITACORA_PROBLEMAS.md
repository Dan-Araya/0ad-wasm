# Bitácora de problemas — Reconstrucción del entorno nativo reproducible

**Fechas:** 2026-07-13
**Contexto:** ejecución del plan de reconstrucción del entorno de build nativo
que reproduce los goldens congelados (`GOLDEN_native.txt` 200/200,
`GOLDEN2_native.txt` 501/501). El entorno original usaba un sysroot manual en
`/tmp/sysroot/` que ya no existía; el objetivo era reconstruirlo de forma
persistente y scripteada sin `sudo`. Resultado final: binario nativo
reproducible, regresión OK en ambos replays, entorno persistente en
`native-sysroot/`.

Los problemas están en orden de aparición. Formato: síntoma → causa raíz →
resolución → lección.

---

## Fase 2 — Construcción del sysroot

### #1 — `rpm2cpio | cpio -idm` creó un árbol `usr/usr/` anidado

**Síntoma:** tras extraer los RPMs al sysroot, los `.pc` files aparecían en
`native-sysroot/usr/usr/lib64/pkgconfig/` en vez de
`native-sysroot/usr/lib64/pkgconfig/`. Los `.so` estaban en
`native-sysroot/usr/usr/lib64/`. Ningún `sed` de `prefix=` hacía efecto
porque la estructura era incorrecta.

**Causa raíz:** los RPMs empaquetan las rutas como `./usr/lib64/...`. El script
extraía con `cd "$USR" && cpio -idm` donde `USR` era `$SYSROOT/usr`. Como las
rutas del RPM empiezan con `./usr/`, `cpio` las recreaba RELATIVAS a `$USR`,
resultando en `$SYSROOT/usr/usr/...`.

**Resolución:** extraer directamente en `$SYSROOT` (no en `$SYSROOT/usr`), ya
que los RPMs ya contienen el prefijo `usr/`:

```sh
# MAL:
rpm2cpio pkg.rpm | (cd "$SYSROOT/usr" && cpio -idm)  # → usr/usr/...
# BIEN:
rpm2cpio pkg.rpm | (cd "$SYSROOT" && cpio -idm)       # → usr/...
```

**Lección:** verificar SIEMPRE la estructura resultante con `find` después de
extraer un conjunto de RPMs. El contenido interno de un RPM NO se puede asumir;
`rpm -qlp` lista las rutas exactas que producirá `cpio`.

---

### #2 — `.pc` files de Fedora 41 hardcodean `exec_prefix`, `libdir` e `includedir`

**Síntoma:** tras cambiar solo `prefix=/usr` → `prefix=<sysroot>/usr` en los
`.pc`, `pkg-config --cflags libxml-2.0` seguía devolviendo `-I/usr/include/libxml2`
(ruta del sistema, no del sysroot). Lo mismo para `freetype2`, `libpng`,
`zlib` y otros.

**Causa raíz:** los `.pc` de Fedora 41 no usan variables relativas a `prefix`
para `exec_prefix`, `libdir` e `includedir`. Ejemplo típico (`libxml-2.0.pc`):

```
prefix=/usr
exec_prefix=/usr          # ← hardcodeado, NO ${prefix}
libdir=/usr/lib64         # ← hardcodeado, NO ${exec_prefix}/lib64
includedir=/usr/include   # ← hardcodeado, NO ${prefix}/include
```

Cambiar `prefix=` no propaga el cambio a las demás variables. Además, algunos
`.pc` tienen `-L/usr/lib64` literal en `Libs:` (freetype2), lo que requiere
un `sed` adicional.

**Resolución:** fixup comprehensivo de TODAS las variables independientes:

```sh
sed -i 's|^exec_prefix\s*=\s*/usr$|exec_prefix=${prefix}|' *.pc
sed -i 's|^libdir\s*=\s*/usr/lib64$|libdir=${exec_prefix}/lib64|' *.pc
sed -i 's|^sharedlibdir\s*=\s*/usr/lib64$|sharedlibdir=${exec_prefix}/lib64|' *.pc
sed -i 's|^includedir\s*=\s*/usr/include$|includedir=${prefix}/include|' *.pc
sed -i 's|^includedir\s*=\s*/usr/include/\([^ ]*\)$|includedir=${prefix}/include/\1|' *.pc
sed -i 's|-L/usr/lib64|-L${libdir}|g' *.pc   # literal en Libs:
sed -i 's|-I/usr/include|-I${includedir}|g' *.pc  # literal en Cflags:
```

**Lección:** la estructura de `.pc` files NO es estándar entre distribuciones.
No asumir que basta con cambiar `prefix=`; auditar CADA variable del `.pc` que
incluya una ruta absoluta. Fedora 41 resultó ser particularmente "plana" en
este aspecto comparado con otras versiones.

---

### #3 — `lowlevel` sondea `openal` incondicionalmente (incluso con `--without-audio`)

**Síntoma:** al correr premake con `--without-audio`, fallaba con:

```
Package openal was not found in the pkg-config search path.
```

**Causa raíz:** en `premake5.lua`, el módulo `lowlevel` declara `openal` en su
lista de `extern_libs` SIN guard `--without-audio` (línea 1034). El guard
`if not _OPTIONS["without-audio"]` solo existe en los módulos `engine` y `gui`,
y en la lista global `used_extern_libs` (que controla el link del ejecutable
final, no la compilación de las static libs). Como `lowlevel` es una `StaticLib`,
solo se llama `compile_settings` (que ejecuta `pkg-config --cflags openal`),
pero `link_settings` no — así que no se linkea contra OpenAL, pero el probe de
pkg-config igual falla.

**Resolución:** crear un `.pc` stub mínimo en el sysroot que satisfaga el probe
sin aportar headers ni librerías reales:

```sh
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

Aplicar el mismo fixup de paths que a los demás `.pc`. El probe de premake
exige que `.pc` exista; no verifica que la librería sea linkeable (eso
solo pasa en el link step, que para `lowlevel` no se ejecuta).

**Lección:** los guards `--without-*` de premake5.lua NO cubren todos los
módulos. Ante un error de pkg-config en un módulo que "no debería" usar esa
dependencia, revisar su `extern_libs` en el fuenta Lua. Un `.pc` stub es
más limpio que parchear el premake.

---

### #4 — Atlas requiere `wxwidgets` (y `wx-config` no está disponible)

**Síntoma:** premake fallaba con:

```
WX_CONFIG must be set and valid or wx-config must be present when atlas is enabled
current value: wx-config
```

**Causa raíz:** el binario original de junio SÍ incluía atlas (`libatlas.a`
aparece en su link line). Atlas depende de wxWidgets, cuyo `wx-config` no
está instalado en el sistema (ni es trivial conseguir sin `sudo`).

**Resolución:** agregar `--without-atlas` a los flags de premake. Esto es
seguro para la verificación de goldens: Atlas es el editor de mapas, no
interviene en la simulación. Confirmado empíricamente: ambos replays (200 y
501 turnos) dan REGRESSION OK sin Atlas.

**Lección:** no todos los módulos del build original son necesarios para la
verificación del oráculo. Identificar qué módulos tocan la simulación y
cuáles son UI/herramientas. Si un módulo innecesario bloquea el build por
dependencias faltantes, deshabilitarlo.

---

### #5 — Los makefiles de módulos individuales no heredan includes de pkg-config

**Síntoma:** al compilar `rlinterface`, fallaba con:

```
fatal error: boost/random/linear_congruential.hpp: No such file or directory
```

`rlinterface.make` solo tenía `-isystem` para glad, spidermonkey y
cpp-httplib. Faltaban las rutas del sysroot (`SDL2`, `enet`, `libcurl`, y
sobre todo `usr/include/` para boost).

**Causa raíz:** premake genera cada `.make` independientemente. Los módulos
solo reciben los `externalincludedirs` de SUS propios `extern_libs`. El
módulo `rlinterface` declara `sdl`, `enet`, `libcurl` — pero sus resultados
de `pkgconfig.add_includes()` NO aparecían en el makefile generado. El
mecanismo exacto no se determinó (posiblemente un bug sutil de la versión
5.0.0-beta7 de premake o de cómo el módulo `pkgconfig.lua` interactúa con
`externalincludedirs` en static libs), pero el efecto era claro: algunas
rutas de pkg-config se perdían en la generación de ciertos `.make`.

Es importante notar que el `pyrogenesis.make` SÍ tenía todas las rutas
correctas; el problema solo afectaba a los makefiles de las static libs.

**Resolución:** pasar `CXXFLAGS="-isystem <sysroot>/usr/include"` y
`LDFLAGS="-L<sysroot>/usr/lib64"` como variables de entorno al invocar
`make`. La variable `CXXFLAGS` se antepone a `ALL_CXXFLAGS` en los makefiles
generados (`ALL_CXXFLAGS += $(CXXFLAGS) $(ALL_CPPFLAGS) ...`), proveyendo
una red de seguridad para TODOS los módulos. Este era exactamente el enfoque
del build original (documentado en `BUILD_LESSONS.md` §1).

**Lección:** nunca confiar en que premake propagará correctamente todas las
rutas de include a cada submódulo. Pasar `CXXFLAGS`/`LDFLAGS` con las rutas
del sysroot como red de seguridad es barato, no interfiere, y cubre el caso
en que falle la propagación. Este patrón ya estaba en el build original por
la misma razón.

---

### #6 — `.pc` de ICU usa espacios alrededor del `=`

**Síntoma:** los `.pc` de `icu-i18n`, `icu-uc` e `icu-io` no fueron
modificados por el `sed` de `prefix=`.

**Causa raíz:** ICU escribe sus `.pc` con espacios:

```
prefix = /usr
exec_prefix = /usr
libdir = /usr/lib64
```

El patrón `^prefix=/usr$` (sin espacios) no matchea `prefix = /usr`.

**Resolución:** usar `\s*` alrededor del `=` en todos los patrones `sed`:

```sh
# Antes: ^prefix=/usr$
# Después: ^prefix\s*=\s*/usr$
sed -i "s|^prefix\s*=\s*/usr$|prefix=$SYSROOT/usr|" *.pc
```

Aplicar el mismo ajuste a `exec_prefix`, `libdir`, `includedir`.

**Lección:** los `.pc` files son texto libre; no hay un formato canónico.
Siempre usar patrones flexibles con `\s*` para tolerar variaciones de
whitespace entre paquetes.

---

### #7 — `dnf download` imprime errores 404 de repos rotos pero no falla

**Síntoma:** durante `dnf download`, aparecían repetidos errores 404 del
repositorio HashiCorp:

```
>>> Status code: 404 for https://rpm.releases.hashicorp.com/fedora/41/...
>>> Usable URL not found
```

Sin embargo, los RPMs se descargaban correctamente.

**Causa raíz:** el repositorio HashiCorp (instalado por Vagrant o Terraform)
está configurado en el sistema pero su URL para Fedora 41 no existe. `dnf5`
intenta todos los repos configurados y reporta el error, pero continúa con
los demás.

**Resolución:** ninguna requerida. Los errores son cosméticos. Si se desea
limpiar la salida, deshabilitar el repo con
`dnf config-manager --set-disabled hashicorp` (requiere sudo) o redirigir
stderr en el script.

**Lección:** los warnings de `dnf download` sobre repos externos no implican
fallo. Verificar que el conteo de RPMs descargados coincide con el esperado.

---

## Resumen

| # | Problema | Raíz | Tipo |
|---|---|---|---|
| 1 | `usr/usr/` anidado | `cpio` extrae relativo al CWD, RPMs ya traen `usr/` | Script |
| 2 | `.pc` con variables hardcodeadas | Fedora 41 no usa `${prefix}` para derivadas | Plataforma |
| 3 | `openal` probeado sin `--without-audio` | `lowlevel` no tiene guard en premake5.lua | Upstream |
| 4 | Atlas requiere wxWidgets | wx-config ausente en el sistema | Dependencia |
| 5 | Includes no propagados a static libs | premake no pasa pkg-config a todos los `.make` | Tooling |
| 6 | `.pc` de ICU con espacios | ICU usa `key = val` con espacios | Plataforma |
| 7 | Errores 404 cosméticos en `dnf download` | Repos externos rotos, no bloquean | Entorno |
