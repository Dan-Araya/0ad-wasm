# Spike 18 — Persistencia del usuario con IDBFS

**Fecha:** 2026-08-12  
**Rama:** `wasm-port` (parches 0057–0058)  
**Resultado:** **GO** — la configuración y los datos creados por el usuario
sobreviven a una recarga; IndexedDB se restaura antes de `main()` y el motor
continúa sobre MEMFS si el navegador no ofrece persistencia.

---

## 1. Objetivo e hipótesis

El Spike 17 dejó el arranque visual en el camino real del motor, pero cada
recarga partía de un MEMFS vacío. Eso hacía que `ConfigDB`, el idioma, las
opciones y las partidas guardadas fueran efímeros.

Hipótesis fijada antes de implementar:

> El build visual puede restaurar desde IndexedDB las rutas de configuración
> y datos del usuario antes de que `Init()` lea `user.cfg`, y persistir sus
> escrituras automáticamente, sin cambiar el target nativo ni el headless.

El criterio de GO fue el ciclo completo sobre un mismo origen: primera carga,
escritura real desde el GUI, evidencia en IndexedDB, recarga, restauración
antes de `Init()`, y degradación controlada sin IndexedDB.

---

## 2. Diseño

### 2.1 Qué se persiste

`Paths` usa el layout XDG Unix también en Emscripten, cuyo home es
`/home/web_user`. El spike monta dos IDBFS independientes:

| Mount IDBFS | Clientes |
|---|---|
| `/home/web_user/.config/0ad` | `config/user.cfg`: ConfigDB, locale, opciones, hotkeys |
| `/home/web_user/.local/share/0ad` | `saves/`, screenshots y mods del usuario |

No se persisten `/home/web_user/.cache/0ad` ni
`/home/web_user/.local/state/0ad/log`: son regenerables y pueden crecer sin
límite. Esto conserva la semántica de `Paths` sin añadir un guard de plataforma
ni cambiar C++.

### 2.2 Orden de arranque

IDBFS vive sobre IndexedDB, cuyo API es asíncrono. El enlace visual inyecta
`source/lib/sysdep/os/emscripten/persistent_storage.js` con `--pre-js` y enlaza
la biblioteca explícita `-lidbfs.js` (IDBFS ya no entra por defecto en
Emscripten).

El hook `preRun`:

1. añade una run dependency;
2. crea y monta las dos rutas con `{ autoPersist: true }`;
3. ejecuta `FS.syncfs(true)` para poblar MEMFS desde IndexedDB;
4. retira la dependencia solo en el callback.

Por tanto `main()` no puede entrar hasta que la restauración termina. Después,
`InitVfs` monta esas rutas físicas en `config/` y `saves/`, y `Init()` carga
`config/user.cfg` como siempre. Las escrituras se copian a IndexedDB al cerrar
el archivo; `autoPersist` las agrupa si ocurren en el mismo tick.

Si `indexedDB` no existe, el montaje lanza o `syncfs` falla, el hook registra un
warning, retira igualmente la run dependency y el motor continúa sobre MEMFS.

---

## 3. Implementación

El parche 0057 contiene solo dos piezas:

- `persistent_storage.js`: ciclo de montaje, restauración y fail-open;
- `emscripten5.lua`: `-lidbfs.js` y `--pre-js`, exclusivamente bajo
  `--emscripten=visual`.

La generación nativa se ejecutó antes y después con los argumentos del Spike
08. `diff -r` fue vacío: sin `--emscripten=visual`, el módulo no modifica un
solo byte de los makefiles nativos.

El link final conserva los mismos 42 símbolos sin resolver conocidos
(`curl`, `enet`, `sodium`); IDBFS no añade ninguno.

---

## 4. Evidencia en Chrome

`18-persistencia/cdp-persistencia.mjs` automatiza tres fases en el mismo target
y origen.

### Primera carga y escritura

Con un perfil de Chrome vacío aparece el splash. El driver desmarca “Show this
message in the future”, pulsa OK y deja que el mod ejecute su camino real:

```js
Engine.ConfigDB_CreateValue(...);
Engine.ConfigDB_SaveChanges("user");
```

Además escribe un probe en `saves/`. El driver abre directamente los dos
object stores `FILE_DATA` y comprueba:

```text
IndexedDB: user.cfg persistido (128 bytes)
gui.splashscreen.enable = "false"
gui.splashscreen.version = "54612afb83b1888b49e92b06116ba4e3"
IndexedDB: probe persistido (23 bytes)
```

### Recarga

Tras `Page.reload` la traza conserva el orden requerido:

```text
WASM persistence: restored 2 mount points before main()
0 A.D. WASM - visual spike entry
SPIKE: Init() done (locale 'en_US', 0 dictionaries loaded)
SPIKE: InitGraphics() done (1024x768, 1 page(s) on the stack)
```

El driver lee de MEMFS los mismos 128 bytes de `user.cfg` y el probe exacto.
La pila permanece en profundidad 1 durante cuatro segundos: el splash no se
abre porque ConfigDB ya leyó la versión guardada.

### Navegador sin IndexedDB

El driver inyecta `indexedDB = undefined` antes de una tercera carga:

```text
WASM persistence: IndexedDB unavailable; using ephemeral storage
SPIKE: InitGraphics() done (1024x768, 1 page(s) on the stack)
SPIKE: GUI page stack depth is now 2
PERSISTENCE REGRESSION OK
```

El splash reaparece porque la config es efímera, pero el motor llega al primer
GUI: es el fail-open esperado.

### Capturas

| Captura | Qué prueba |
|---|---|
| `18-persistencia/spike18-primera-carga.png` | Perfil limpio: splash visible |
| `18-persistencia/spike18-splash-desmarcado.png` | Acción de usuario que desactiva futuras apariciones |
| `18-persistencia/spike18-recarga-persistida.png` | Menú tras recargar, sin splash |

---

## 5. Regresión

| Puerta | Resultado |
|---|---|
| Generación nativa pristine vs modified | byte-idéntica (`diff -r` vacío) |
| Build visual en Chrome | `PERSISTENCE REGRESSION OK` |
| Visual en Node, sin IndexedDB | `Replay complete: 200 hashes ok, 0 mismatches` |
| Headless manual, replay mainland | `REGRESSION OK (200/200)` |
| Headless manual, replay anatolian plateau | `REGRESSION OK (501/501)` |

Los goldens congelados no se modificaron.

---

## 6. Veredicto y reservas

**GO.** La hipótesis se cumple: la hidratación termina antes de `main()`, las
escrituras reales de ConfigDB se persisten, `saves/` comparte el backend, y la
ausencia de IndexedDB no impide arrancar.

Reservas explícitas:

1. IndexedDB está aislado por origen: cambiar host, puerto o perfil crea otro
   almacenamiento desde la perspectiva del juego.
2. `autoPersist` es eventual. El archivo se agenda al cerrarse; cerrar la
   pestaña en el mismo instante que una escritura puede competir con la
   transacción. Antes de depender de confirmaciones de guardado críticas,
   conviene exponer un flush esperado por la UI.
3. Cuota denegada o fallo posterior de una transacción automática no tiene aún
   una notificación dentro del GUI.
4. Se probó el backend de `saves/` con un archivo, no el flujo completo de una
   partida guardada: todavía no hay partida jugable en el navegador.

La continuación natural es abrir `page_locale.xml` y `page_options.xml`: ya
pueden escribir cambios que sobrevivan a la recarga.

