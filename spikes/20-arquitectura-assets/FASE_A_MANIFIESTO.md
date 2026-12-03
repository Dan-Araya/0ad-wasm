# Spike 20 · Fase A — Qué archivos pide el motor de verdad

**Fecha:** 2026-08-13
**Estado:** fase A cerrada. El Spike 20 completo cerró después en
`FASE_C_INTEGRACION.md`. Instrumento y datos en este directorio; **sin
tocar el motor** (cero parches nuevos, la serie sigue en 58).

El objetivo de la fase A no era añadir capacidad, sino sustituir por medidas
las dos estimaciones que bloqueaban la decisión de arquitectura: cuánto del
bundle se usa realmente y cómo llega el motor a los archivos.

---

## 1. Cómo se midió

`--preload-file` mete todos los assets en MEMFS, así que **toda** lectura del
motor pasa por el FS de Emscripten. `index-trace.html` envuelve `FS.open`,
`FS.read`, `FS.readdir` y `FS.stat` en `preRun` y acumula el resultado en
`window.__fsTrace`; `cdp-manifiesto.mjs` conduce el arranque por CDP, marca
las fases y vuelca un resumen; `analiza_manifiesto.py` lo interpreta.

Se descartó activar el trace propio del motor (`lib/file/common/trace.h`):
`VFS()` se construye siempre con `CreateDummyTrace` (`vfs.cpp:59`) e `IVFS`
no expone ningún setter, así que habría exigido un parche en la serie para
medir. El hook de FS mide lo mismo un nivel más abajo y además ve las rutas
*reales*, que son las que tendría que servir un servidor de assets.

Dos recorridos, ambos sobre el build canónico `build-premake-wasm/visual`:

| Modo | Recorrido |
|---|---|
| `menu` | arranque real → splash → cerrar splash → menú → página hija → cerrar |
| `replay` | arranque real → `-replay` → turnos del replay con su terreno |

---

## 2. El resultado que decide la arquitectura

| | Menú | Replay |
|---|---|---|
| Peso del bundle en MEMFS | 91,15 MB | 93,36 MB |
| **Leído por el motor** | **16,35 MB** (330 archivos) | **38,36 MB** (3.698 archivos) |
| Nunca leído | 74,80 MB (3.477 archivos) | 55,01 MB (2.177 archivos) |
| **Desperdicio** | **82,1 %** | **58,9 %** |

**Para llegar al menú principal el motor lee 16 MB de los 91 MB que el
usuario descarga antes de ver nada.** El bundle no es solo poco escalable de
cara a los 6,24 GB del mod completo: hoy ya sobra el 82 % de lo que se envía.

Reparto de lo leído en el arranque del menú:

| Fase | Archivos | Bytes |
|---|---|---|
| `A-initvfs-mods` (VFS + mods) | 2 | 1,28 MB |
| `B-init-l10n` (`Init`, ICU, config) | 17 | 0,08 MB |
| `C-initgraphics` | 215 | 0,93 MB |
| `D-gui-primer-frame` | 76 | **13,98 MB** |
| `menu-estable` (interacción) | 19 | 0,08 MB |

Casi todo el peso está en una sola fase, y dentro de ella en muy pocos
archivos: **cuatro fondos de pregame a 2,67 MB cada uno (10,7 MB)**, la
textura de fondo del mod base (1 MB) y tres `.ttf` (1,6 MB). El resto del
arranque —215 archivos de `InitGraphics`— pesa menos de 1 MB.

Los fondos son además *aleatorios por sesión*: el recorrido `menu` cargó
`kush1_1..4` y el `replay` cargó `seleucid1_1..3`. El bundle transporta el
catálogo entero para usar un juego por partida; solo esto explica ~48 MB de
lo que nunca se lee.

---

## 3. Cuatro hallazgos que cambian el diseño

### 3.1 El motor lee los archivos enteros: los Range requests no aportan

De 3.422 archivos leídos en el replay, **ninguno** se leyó parcialmente
(umbral: >64 KB y <90 % del archivo). El motor abre, lee entero y cierra.

Un servidor de archivos sueltos no necesita `Range` en absoluto. `Range`
solo tendría sentido para extraer entradas individuales de un `.zip` remoto
—que el motor ya sabe leer (`vfs_populate.cpp:127`)—, y ese es un diseño
distinto que habría que justificar aparte.

### 3.2 La enumeración es pequeña y se puede servir como índice

El VFS enumera **94 directorios** en el arranque del menú y 276 en el
replay. Es un índice diminuto: cabe en un JSON de unos pocos KB junto al
tamaño de cada archivo. No hace falta que el servidor liste directorios ni
que se replique un árbol remoto.

### 3.3 Un FS remoto síncrono ingenuo está descartado por los `stat`

El arranque hace **9.058 `FS.stat`** (25.321 en el replay), frente a 330
lecturas. Si cada operación de metadatos fuese una petición de red, el coste
lo dominarían los `stat`, no los bytes.

La consecuencia de diseño es clara: **los metadatos tienen que estar en
memoria** (de ahí el índice de 3.2) **y los bytes deben llegar a MEMFS antes
de que el motor los pida**. Es exactamente el modelo de prefetch por fases, y
es también la razón por la que un backend VFS que hable HTTP en cada `Load()`
sería el camino caro aunque se resolviera la sincronía.

### 3.4 Hay repetición de lecturas, y el motor no siempre cachea

`LinBiolinum_RBah.ttf` (0,67 MB) se abre y se lee **entero 5 veces**;
`LinBiolinum_Rah.ttf`, 3 veces. Sobre MEMFS es gratis, pero indica que una
capa de assets debe cachear el contenido, no solo descargarlo: con red
detrás, esas relecturas serían transferencia repetida si el archivo no
quedara retenido.

---

## 4. Qué implica para la fase B

Los datos apuntan a un objetivo concreto y medible en lugar de a un rediseño:

1. **Bundle de arranque ≈ 5-6 MB** en vez de 91 MB: los 330 archivos que el
   menú lee de verdad, *menos* los fondos de pregame (10,7 MB), que pasan a
   carga bajo demanda porque solo se usa uno por sesión.
2. **Índice servido** con rutas, tamaños y los ~94 directorios, para que el
   VFS pueble sin tocar la red.
3. **Prefetch dirigido por manifiesto** antes de cada fase síncrona, con los
   manifiestos de este directorio como punto de partida.
4. **Cache Storage** para la segunda visita.

Queda por comprobar en la fase B si los fondos de pregame se pueden servir
tarde sin que el GUI falle al no encontrarlos (el motor ya registra
`CCacheLoader failed` sin abortar, así que el fallo probablemente sea
tolerable, pero hay que verlo).

---

## 5. Artefactos

| Archivo | Contenido |
|---|---|
| `index-trace.html` | Harness con el hook de FS. Copia de `index.html` + `preRun` |
| `cdp-manifiesto.mjs` | Driver CDP: recorre, marca fases y vuelca el resumen |
| `analiza_manifiesto.py` | Análisis: desperdicio, fases, lectura parcial, enumeración |
| `spike20-manifiesto-menu.json.gz` | Manifiesto del arranque del menú (330 lecturas) |
| `spike20-manifiesto-replay.json.gz` | Manifiesto del replay con terreno (3.698 lecturas) |

Reproducción: ver `GUIA_REPRODUCIBILIDAD.md`.
