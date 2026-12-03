# Bitácora de problemas — Spike 20

Formato: **síntoma → causa raíz → solución → lección**.

## P1. El bundle enviaba 82 % de bytes inútiles al menú

**Síntoma:** 91,15 MB antes de ver el menú, aunque la escena era pequeña.

**Causa:** `--preload-file` empaquetaba el overlay completo; cuatro fondos
aleatorios y muchos assets de replay viajaban aunque no se usaran.

**Solución:** instrumentar MEMFS y construir manifiestos desde lecturas reales.

**Lección:** medir el conjunto de trabajo antes de diseñar streaming.

## P2. Un filesystem remoto síncrono habría multiplicado la latencia

**Síntoma:** la idea inicial de resolver `Load()` por HTTP parecía directa.

**Causa:** el menú hace 9.058 `stat` frente a 330 lecturas; poner la red detrás
de cada operación convierte metadatos diminutos en el coste dominante.

**Solución:** índice y directorios locales; prefetch de bytes a MEMFS.

**Lección:** la interfaz VFS, no el tamaño de archivo, decide la arquitectura.

## P3. El manifiesto de lecturas omitió un archivo obligatorio

**Síntoma:** sin bundle, el motor se detenía esperando un prompt de aserción por
`/system/pyrogenesis` ausente.

**Causa:** `Paths.cpp` solo comprueba la existencia del ejecutable; nunca lo
abre, así que no apareció en la traza de lecturas.

**Solución:** trazar también ENOENT de `stat/lstat/open/readdir` y añadir al
índice las rutas de existencia.

**Lección:** cerrar un manifiesto exige observar accesos exitosos y ausencias.

## P4. El prototipo vivía en un makefile regenerable

**Síntoma:** Premake reintroducía ambos preloads y deshacía la Fase B.

**Causa:** se editó `pyrogenesis.make` a propósito para validar barato antes de
pagar el protocolo del sistema de build.

**Solución:** mover el loader a `source/lib/sysdep/os/emscripten/` y configurar
el link en `emscripten5.lua`; comprobar byte-diff nativo vacío.

**Lección:** prototipar fuera de la fuente de verdad es válido solo con una fase
de integración explícita.

## P5. Los archivos posteriores a `MountMods` no existían para el motor

**Síntoma:** `FS.writeFile` mostraba el archivo en MEMFS, pero `VfsFileExists`
seguía devolviendo falso.

**Causa:** el VFS copia la estructura de los mounts; el watcher de Emscripten es
no-op y no observa cambios del filesystem.

**Solución:** crear los directorios antes de `main()` y exponer el método ya
existente `IVFS::RepopulateDirectory` mediante un bridge visual.

**Lección:** filesystem y VFS son dos índices distintos y deben sincronizarse.

## P6. Quitar `.data` rompió la puerta visual de Node

**Síntoma:** el browser podía usar `fetch`, pero `node pyrogenesis.js
-replay=... -norender` no tenía servidor ni URL para `asset-index.json`.

**Causa:** la Fase B solo contempló navegador.

**Solución:** el mismo loader usa `readAsync(locateFile(...))` bajo Node y
selecciona el perfil desde `arguments_`.

**Lección:** cambiar el transporte no debe eliminar un oráculo ya establecido.

## P7. Cache Storage podía servir contenido viejo

**Síntoma:** un nombre fijo (`0ad-assets-v1`) no distinguía cambios de assets.

**Causa:** la URL y el nombre de caché no dependían del contenido.

**Solución:** SHA-256 por archivo y revisión canónica del índice, usada en el
cache name y en `?v=`; limpiar revisiones anteriores.

**Lección:** una caché persistente necesita invalidación por contenido desde el
primer diseño.

## P8. El primer enlace falló en la caché del SDK

**Síntoma:** `OSError: Read-only file system` al crear
`emscripten/cache/symbol_lists/*.lock`.

**Causa:** el sandbox permitía escribir el workspace pero no la caché externa de
Emscripten.

**Solución:** repetir el enlace con permiso de escritura para esa caché.

**Lección:** separar fallos de infraestructura del resultado del compilador.

## P9. Una prueba parecía usar el JS antiguo aunque el link había empezado

**Síntoma:** `pyrogenesis.wasm` tenía fecha nueva, pero `pyrogenesis.js` aún
contenía el loader de la Fase B.

**Causa:** el proceso de enlace seguía ejecutando la etapa JS; se lanzó la prueba
antes de observar su exit 0 real.

**Solución:** esperar la sesión del proceso hasta completarse y comprobar una
cadena del loader nuevo antes de ejecutar.

**Lección:** en enlaces Emscripten largos, la aparición del `.wasm` no es el
criterio de finalización.

## P10. El driver de cierre dependía de la URL anterior

**Síntoma:** una repetición etiquetó como «menú» un arranque de 2.780 archivos.

**Causa:** el driver limpiaba cachés y usaba `Page.reload`; la pestaña había
quedado en `?arg=-replay...` tras la corrida anterior.

**Solución:** `Page.navigate` explícito a `index.html`, además de limpiar la
caché HTTP y Cache Storage.

**Lección:** una prueba reproducible debe fijar estado inicial, no solo borrar
datos persistentes.
