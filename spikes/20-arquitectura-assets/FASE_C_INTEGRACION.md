# Spike 20 · Fase C — Integración canónica y carga tardía

**Fecha:** 2026-08-18  
**Resultado:** **GO.** El prototipo HTTP vive en Premake, no en un makefile
generado; los assets descargados después de `main()` aparecen en el VFS y el
replay visual funciona tanto en Chrome como en Node.

## 1. Criterios de cierre

La fase quedó cerrada solo cuando se cumplieron juntos:

1. regenerar el workspace visual conserva el loader HTTP y no reintroduce
   `--preload-file`;
2. un archivo ausente al montar los mods llega después de `main()`, se
   repuebla y `VfsFileExists` lo encuentra;
3. una segunda visita obtiene el arranque desde Cache Storage;
4. `-replay` selecciona un índice de escena y completa 200 hashes;
5. Node conserva el replay visual sin servidor;
6. Premake nativo es byte-idéntico y ambos goldens headless quedan verdes.

## 2. Índice reproducible por escenas

`gen_assets_http.py` acepta directamente los `.json.gz` de la fase A,
materializa la unión por enlaces simbólicos y escribe un índice compacto.
Además de tamaño, cada entrada lleva SHA-256. La revisión del índice sale de
su representación canónica antes de añadir `revision`, por lo que no depende
de timestamps ni del orden del filesystem.

La ejecución de cierre produjo:

```text
startup                 223 files     5.28 MiB
pregame-backgrounds       4 files    10.67 MiB
replay delta           2557 files    31.37 MiB
directories             157
revision   aa66754b1fcd868a...
```

Los 157 directorios se crean antes de `main()` aunque sus archivos lleguen
después. Así `MountMods` conoce la estructura y una repoblación posterior del
directorio lógico puede enumerar los nuevos bytes.

## 3. Loader único, dos transportes

En navegador:

- `fetch()` descarga `asset-index.json` y los assets;
- doce workers mantienen varias transferencias en vuelo;
- Cache Storage se consulta antes de la red;
- el query `?v=<revision>` y el nombre de caché evitan contenido obsoleto.

En Node:

- `readAsync(locateFile(...))` lee `asset-index.json` y `assets/` desde el
  directorio del ejecutable;
- los mismos argumentos eligen el mismo perfil;
- no hay HTTP ni Cache Storage, pero el contenido de MEMFS es idéntico.

Los fallos del conjunto de arranque son fatales: arrancar el motor con un VFS
incompleto produce asserts engañosos. Los grupos tardíos rechazan su promesa y
dejan el error al consumidor.

## 4. Repoblación tardía

La API pública del loader es:

```js
await Module.loadAssetGroup("pregame-backgrounds");
```

Por cada grupo:

1. trae los archivos y los escribe con `FS.writeFile`;
2. llama por `ccall` a `WasmRepopulateVfsDirectory` para cada directorio
   lógico afectado;
3. llama a `WasmVfsFileExists` para los probes definidos en el índice;
4. memoriza el grupo y reutiliza el resultado ante llamadas repetidas.

No se modificó `IVFS`: `RepopulateDirectory` ya existía. El único parche de
motor es el puente visual que hace accesible esa operación al entorno JS.

## 5. Resultado medido

El probe principal fue
`art/textures/ui/pregame/backgrounds/kush1_1.png.cached.dds`:

```text
antes de loadAssetGroup:  WasmVfsFileExists = 0
después de repoblar:      WasmVfsFileExists = 1
probes del grupo:         4/4 true
segunda llamada:          reused = true
```

La recarga inmediata informó 5.540.704 bytes desde Cache Storage, cero desde
red y 98 ms dentro del loader. La navegación a replay reutilizó esos 5,54 MB,
trajo el delta de 32,90 MB y terminó `200 hashes ok, 0 mismatches`.

## 6. Estado de la serie

| Parche | Contenido |
|---|---|
| 0059 | loader HTTP/local, bridges VFS y link visual en Premake |
| 0060 | documentación en `BUILD_WASM.md` |

La serie interna queda en 60 commits y el wrapper conserva ambos
`format-patch`. No se tocó ningún golden.
