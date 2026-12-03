# Spike 20 — Arquitectura de assets para el navegador

**Fechas:** 2026-08-13 a 2026-08-18  
**Resultado:** **GO.** El visual dejó de producir un bundle `.data`: el menú
arranca con 5,28 MiB de assets indexados, la segunda visita no transfiere
assets, los grupos descargados después de `main()` se incorporan al VFS y el
perfil de replay vuelve a completar 200/200 hashes en Chrome.

## 1. Pregunta del spike

El bundle visual ya pesaba 91 MiB con un subconjunto mínimo y el mod completo
ocupa varios GiB. La pregunta no era solo cómo descargar archivos, sino cómo
hacerlo sin convertir las miles de operaciones síncronas de metadatos del VFS
en peticiones de red y sin perder el replay determinista.

El spike se dividió en tres fases:

| Fase | Pregunta | Resultado |
|---|---|---|
| A | ¿Qué archivos y operaciones pide realmente el motor? | El menú lee 16,35 MB de 91,15 MB; 9.058 `stat` frente a 330 lecturas; archivos completos, no rangos |
| B | ¿Puede el menú arrancar desde HTTP y Cache Storage sin tocar el motor? | Sí: 20,05 MiB totales frente a 105,17 MiB, −80,9 % |
| C | ¿Puede ser el build canónico, incorporar archivos tras `main()` y recuperar el replay? | Sí: Premake, grupos tardíos + `RepopulateDirectory`, perfil replay y todas las puertas verdes |

Los informes de reconocimiento y prototipo permanecen en
`20-arquitectura-assets/FASE_A_MANIFIESTO.md` y `FASE_B_HTTP.md`. Este documento
recoge el veredicto final.

## 2. Arquitectura cerrada

`gen_assets_http.py` transforma los dos manifiestos medidos en un índice por
escenas. El árbol servido conserva la precedencia anterior: el overlay visual
gana al bundle base.

```text
manifiestos A ──► gen_assets_http.py ──► assets/ + asset-index.json
                                               │
                    navegador                 │          Node
              fetch + Cache Storage           │       readAsync local
                                               ▼
                                  MEMFS antes de main()
                                               │
                                  InitVfs + MountMods
                                               │
       Module.loadAssetGroup(nombre) ──► MEMFS + RepopulateDirectory
```

El índice generado contiene:

| Conjunto | Archivos | Tamaño | Momento |
|---|---:|---:|---|
| `startup` | 223 | 5,28 MiB | Antes de `main()` |
| `pregame-backgrounds` | 4 | 10,67 MiB | Grupo tardío de prueba |
| delta `replay` | 2.557 | 31,37 MiB | Antes de `main()` solo con `-replay` |

Una revisión SHA-256 derivada de rutas y contenidos forma el nombre de la
Cache Storage y el query de cada asset. Cambiar cualquier archivo crea una
generación de caché nueva; las anteriores se retiran.

## 3. Cambio en el motor y el build

El parche 0059 hace tres cosas:

1. Premake enlaza `http_asset_loader.js` solo en el visual y elimina sus dos
   `--preload-file`; el headless conserva su bundle congelado.
2. El loader selecciona el perfil `replay` a partir de los argumentos, trae
   el conjunto requerido a MEMFS y retiene una run dependency hasta terminar.
   En Node lee el mismo árbol desde disco y conserva la puerta visual 200/200.
3. `main_wasm_visual.cpp` exporta dos bridges mínimos:
   `WasmRepopulateVfsDirectory` y `WasmVfsFileExists`. Un grupo tardío se
   escribe primero en MEMFS, marca sus directorios para repoblación y prueba
   desde código nativo que los archivos son visibles.

El parche 0060 documenta el diseño dentro de `0ad/BUILD_WASM.md`. La generación
Premake nativa anterior y posterior fue byte-idéntica.

## 4. Evidencia de la Fase C

Chrome, perfil limpio, servidor local sin compresión:

| Prueba | Resultado |
|---|---|
| Arranque del menú | 223 archivos, 5.540.704 bytes de assets, 0 fallos |
| Grupo tardío | 4 DDS, 11.185.472 bytes; los cuatro probes VFS cambian de ausente a presente |
| Segunda llamada al grupo | Reutilizada en memoria; ninguna descarga adicional |
| Segunda visita al menú | 5.540.704 bytes desde Cache Storage, 0 bytes de assets por red |
| Perfil replay | 2.780 archivos totales; 5.540.704 bytes desde caché + 32.895.630 bytes nuevos |
| Replay visual Chrome | `Replay complete: 200 hashes ok, 0 mismatches` |
| Replay visual Node | `Replay complete: 200 hashes ok, 0 mismatches` |
| Headless mainland | `REGRESSION OK (200/200)` |
| Headless anatolian | `REGRESSION OK (501/501)` |

La evidencia cruda está en
`20-arquitectura-assets/spike20c-evidence.json`; el driver reproducible es
`20-arquitectura-assets/cdp-fase-c.mjs`.

El índice fue generado dos veces y su archivo resultó byte-idéntico
(`sha256 49b0a200ceb20763d3ef93a4a56d85f071f1e01e93980ccd85e7713b3f0567cb`).

## 5. Veredicto y reservas

**GO.** Quedan respondidas las tres preguntas de arquitectura:

- los metadatos se mantienen locales;
- los bytes pueden llegar por grupos y quedar en caché;
- un VFS ya montado puede descubrir archivos nuevos sin reiniciar el motor.

Reservas que pasan al producto, no al spike:

1. El índice cubre el menú medido y un replay, no los GiB del catálogo
   completo. Cada nueva escena necesita su manifiesto o una forma de
   derivarlo durante el pipeline de publicación.
2. El API tardío existe, pero la transición de una página o partida debe
   esperar explícitamente `Module.loadAssetGroup()` antes de consumir el
   grupo. Todavía no está conectado al GUI del gamesetup.
3. Repoblar el VFS no invalida automáticamente un fallo ya cacheado por
   `CTextureManager`; el consumidor debe cargar el grupo antes de pedir la
   textura o reabrir/reintentar la escena.
4. El perfil replay usa 2.557 peticiones pequeñas. Un servidor de producción
   necesitará HTTP/2/3, compresión y probablemente empaquetado por escena;
   la fase A demostró que `Range` por archivo no aporta al acceso actual.

Con esta infraestructura cerrada, el siguiente desbloqueo de capacidad es
`CGameView`: actores/modelos, cámara y sustitución del último render loop del
arnés.
