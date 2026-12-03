# Spike 18 — Bitácora de problemas

Cinco problemas encontrados durante la implementación y la evidencia.

---

## 1. IDBFS no forma parte del runtime por defecto

**Síntoma esperado.** Referenciar `IDBFS` desde un `pre-js` sin cambiar el
link deja el mensaje generado por Emscripten: “IDBFS is no longer included by
default; build with `-lidbfs.js`”.

**Causa raíz.** El filesystem se separó del runtime base para no cobrar su
tamaño a quien solo usa MEMFS. `--preload-file` hace que `FS` esté vivo, pero
no arrastra IDBFS.

**Resolución.** `-lidbfs.js` exclusivamente en el target visual.

**Lección.** Tener el API `FS` no implica tener todos sus backends; cada
filesystem adicional es una dependencia explícita del enlace.

---

## 2. La restauración correcta seguía mostrando el splash

**Síntoma.** IndexedDB contenía `user.cfg`, el archivo reaparecía en MEMFS
antes de `Init()` y aun así la pila subía a 2 tras recargar. Parecía que
ConfigDB ignoraba el archivo.

**Causa raíz.** El contenido exacto despejó la falsa alarma:

```text
gui.splashscreen.enable = "true"
gui.splashscreen.version = "54612afb83b1888b49e92b06116ba4e3"
```

`SplashscreenHandler` abre si `enable === true` **o** si la versión no
coincide. El driver pulsaba OK dejando marcada la casilla “Show this message in
the future”, por lo que el primer término era deliberadamente cierto. La
persistencia funcionaba.

**Resolución.** Desmarcar la casilla antes de OK y guardar una captura de esa
acción. El siguiente archivo lleva `enable = "false"`; al recargar, versión y
flag evitan el splash.

**Lección.** Ante una aparente lectura fallida, observar el valor persistido,
no solo la existencia del archivo. La condición del consumidor importaba más
que el backend.

---

## 3. `--outpath` relativo creó el workspace en el sitio equivocado

**Síntoma.** Premake generó
`0ad/build/premake/build-premake-wasm/visual/` como un árbol nuevo dentro del
repo interno en vez de actualizar el workspace canónico del wrapper.

**Causa raíz.** Premake resuelve `--outpath` contra el directorio del
`premake5.lua`, no necesariamente contra el cwd desde el que se invoca.

**Resolución.** Borrar el directorio generado tras verificar su contenido y
repetir con ruta absoluta (o ejecutar desde `0ad/build/premake` con
`../../../build-premake-wasm/visual`).

**Lección.** Las rutas de output de Premake se interpretan en su contexto de
script. Para automatización, ruta absoluta.

---

## 4. El primer enlace no podía escribir la caché de Emscripten

**Síntoma.** `em++` abortó antes de `wasm-ld`:

```text
OSError: [Errno 30] Read-only file system:
.../emscripten/cache/symbol_lists/<hash>.json.lock
```

**Causa raíz.** El entorno restringido permitía escribir el workspace, pero
el enlazador necesitó crear un nuevo lock en la caché del SDK, fuera de él.

**Resolución.** Repetir el mismo `emmake make` con permiso explícito para esa
caché. No hubo download ni cambio de versión.

**Lección.** Un relink que incorpora una biblioteca JS nueva puede necesitar
actualizar `cache/symbol_lists` aunque todos los ports binarios ya estén
cacheados.

---

## 5. Dos smoke tests de Node que no probaban el replay verificador

**Síntoma A.** Desde el directorio padre, Node terminó sin arrancar y registró
`ENOENT: pyrogenesis.data`.

**Causa A.** El glue busca `.data` relativo al cwd en Node; los tres artefactos
deben ejecutarse desde `bin/`.

**Síntoma B.** Desde `bin/`, `-norender` salió 0 con
`Replay complete: 0 hashes ok, 0 mismatches`.

**Causa B.** `-norender` implica replay, pero usa `commands.txt` por defecto;
ese replay normal no lleva las líneas `hash` incrustadas por la puerta.

**Resolución.** Ejecutar desde `bin/` con
`-replay=verify_commands.txt -norender`: `200 hashes ok, 0 mismatches`.

**Lección.** Exit 0 y “Replay complete” no bastan para una puerta de
determinismo: el conteo esperado forma parte del criterio.

---

## Lo que no dio problemas

- Dos mounts IDBFS pueden participar en un único `FS.syncfs(true)`.
- `autoPersist` observó directamente las escrituras realizadas por
  `g_VFS->CreateFile` al cerrar `user.cfg`; no hizo falta tocar ConfigDB.
- El probe de `saves/` sobrevivió con contenido byte-idéntico.
- La inyección `preRun` conservó el orden incluso con el `.data` de 91 MiB.
- Sobrescribir `window.indexedDB` con `undefined` reprodujo el fallback y el
  motor alcanzó el GUI sin un backend persistente.
- La generación nativa quedó byte-idéntica y el link mantuvo los 42 símbolos
  sin resolver conocidos.

