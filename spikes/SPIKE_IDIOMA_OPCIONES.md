# Spike 19 — Idioma y opciones persistentes desde el menú

**Fecha:** 2026-08-12

**Rama del motor:** `wasm-port` (sin parches nuevos; la serie permanece en
0058)

**Resultado:** **GO** — las páginas reales `page_options.xml` y
`page_locale.xml` abren desde el menú, una opción y el idioma se guardan en
`user.cfg`, IndexedDB los conserva y el siguiente arranque consume `es` antes
de abrir el GUI.

---

## 1. Objetivo e hipótesis

El Spike 18 dio persistencia a ConfigDB, pero solo la había ejercitado con la
casilla del splash. El siguiente paso natural era probar un flujo de usuario
completo que uniera menú, GUI, ICU/L10n e IDBFS sin entrar todavía en la
simulación.

Hipótesis fijada antes de implementar:

> El usuario puede abrir las páginas originales de idioma y opciones desde el
> menú, guardar un idioma y una opción reales, y `Init()` puede restaurarlos
> desde IndexedDB en el arranque siguiente.

Criterio de GO:

1. `page_locale.xml` y `page_options.xml` abren y cierran mediante el código
   del mod, sin excepción JS ni textura ausente;
2. el cambio de idioma produce un efecto visible;
3. una opción modifica `user.cfg` mediante `ConfigDB_SaveChanges`;
4. ambos valores aparecen en IndexedDB y en MEMFS después de navegar de nuevo;
5. `Init()` registra `locale 'es'` sin un argumento `-locale`;
6. visual Node y las dos puertas headless permanecen verdes.

No se buscó traducir el juego completo: upstream no incluye los catálogos de
Transifex en el checkout. El oráculo usa el `.po` sintético y mínimo que ya
existía desde el Spike 14.

---

## 2. Reconocimiento

### 2.1 No hacía falta cambiar el motor

Las dos páginas ya tenían toda su superficie JSI viva:

- idioma: `GetSupportedLocale*`, `SaveLocale`,
  `ReevaluateCurrentLocaleAndReload`, `ValidateLocale`;
- opciones: `ReadJSONFile`, `ConfigDB_CreateValue`,
  `ConfigDB_SaveChanges`, `ConfigDB_Reload` y `ConfigDB_HasChanges`.

El Spike 16 había enlazado `GuiScriptingInit`; el 15 había dado datos ICU; el
18 había montado ConfigDB sobre IDBFS. El trabajo real era cerrar archivos y
ejecutar el flujo.

### 2.2 Cierre de archivos

`wasm-libs/gen_settings_assets.sh` copia al overlay:

| Página | Contenido copiado |
|---|---|
| `page_locale.xml` | `gui/locale/{locale.js,locale.xml}` |
| `page_locale_advanced.xml` | `gui/locale_advanced/{locale_advanced.js,locale_advanced.xml}` |
| `page_options.xml` | `gui/options/{options.js,options.xml,options.json}` |

El hijo `page_colormixer.xml` no pertenece al mod `public`: vive en `mod` y ya
estaba completo en el bundle base del Spike 03. El generador lo verifica, pero
no lo duplica.

Los estilos y sprites ya estaban cerrados por los spikes 12, 16 y 17. La
ejecución descubrió dos texturas nuevas realmente dibujadas:
`dropdown-arrow.png` y `white-separator.png`. Se descargaron únicamente esos
dos objetos LFS y `gen_ui_cache.sh` genera sus `.cached.dds` DXT5 sin mipmaps.

---

## 3. Oráculos visibles

El catálogo sintético `es.mod.po` se amplió con diez cadenas de las páginas,
entre ellas `Game Options`, `Player name (single-player)`, `Save` y `Close`.
No pretende sustituir un catálogo de publicación; solo vuelve observables los
puntos atravesados por el spike.

La opción elegida fue `playername.singleplayer`, porque:

- es la primera fila de la pestaña General;
- no dispara efectos secundarios del renderer;
- usa un control de texto, por lo que también prueba `SDL_TEXTINPUT`;
- su persistencia es inequívoca en `user.cfg`.

El valor de evidencia es `Jugador WASM`.

---

## 4. Prueba end-to-end

`19-idioma-opciones/cdp-spike19.mjs` controla Chrome mediante CDP, pero no
llama funciones internas del GUI. Las acciones entran como ratón y teclado:

```text
CDP Input → DOM/canvas → SDL2 de Emscripten → in_dispatch_event
          → gui_handler → hit-test/control GUI → callback JS del mod
          → ConfigDB/SaveLocale → user.cfg → IDBFS → IndexedDB
```

La corrida empieza con `?arg=-locale=en_US` para tener un control conocido.
El driver:

1. cierra el splash;
2. abre Settings → Options;
3. escribe `Jugador WASM` y pulsa Save;
4. lee directamente el object store `FILE_DATA` de IndexedDB;
5. abre Settings → Language, despliega la lista, selecciona `español` y
   acepta;
6. espera en IndexedDB las dos líneas:

   ```text
   locale = "es"
   playername.singleplayer = "Jugador WASM"
   ```

7. navega a `index.html` sin `-locale`;
8. comprueba que la restauración precede a `main()` y que `Init()` dice:

   ```text
   WASM persistence: restored 2 mount points before main()
   SPIKE: Init() done (locale 'es', 1 dictionary loaded)
   ```

9. lee ambas claves desde MEMFS y reabre Opciones.

Resultado final:

```text
IndexedDB: opción persistida (168 bytes)
IndexedDB: idioma y opción persistidos (182 bytes)
MEMFS: idioma y opción restaurados (182 bytes)
SPIKE 19 REGRESSION OK
```

No apareció `JS-EXCEPTION`, `Aborted`, `ERROR:` ni un fallo de cache UI.

---

## 5. Evidencia visual

| Captura | Evidencia |
|---|---|
| `spike19-opcion-editada.png` | control real con `Jugador WASM` antes de guardar |
| `spike19-opcion-guardada.png` | Save/Revert vuelven a deshabilitarse después de `ConfigDB_SaveChanges` |
| `spike19-idioma-lista.png` | dropdown real con `English (United States)` y `español` |
| `spike19-idioma-es-seleccionado.png` | locale `es` seleccionado, con la flecha DDS ya resuelta |
| `spike19-opcion-restaurada-es.png` | después del nuevo arranque: título, etiqueta y botones traducidos, y nombre restaurado |

Las capturas `menu-es-inmediato` y `recarga-es` documentan los menús entre
fases. El catálogo es deliberadamente parcial, por lo que no se usa la
traducción de todo el menú como criterio.

---

## 6. Regresión

| Puerta | Resultado |
|---|---|
| Chrome, input + IndexedDB + navegación | `SPIKE 19 REGRESSION OK` |
| Visual en Node, `verify_commands.txt` | `200 hashes ok, 0 mismatches` |
| Headless mainland | `REGRESSION OK (200/200)` |
| Headless anatolian plateau | `REGRESSION OK (501/501)` |

No cambió ningún fichero del repo interno, así que no hubo parche 0059 ni
necesidad de regenerar la serie. Los goldens permanecen intactos.

---

## 7. Veredicto y reservas

**GO.** El primer flujo de preferencias de usuario completo funciona en el
navegador: UI original → binding original → `user.cfg` → IndexedDB → arranque
siguiente → UI original.

Reservas:

1. El `.po` es sintético y solo contiene unas pocas cadenas. Incorporar
   traducciones completas exige decidir qué catálogos descargar y empaquetar.
2. `autoPersist` sigue siendo eventual, como en el Spike 18; el driver espera
   la transacción antes de navegar.
3. Se probó una opción de texto inocua. Opciones con función inmediata
   (`SetGUIScale`, renderer, audio) pueden necesitar validación individual.
4. El bundle de 91 MiB sigue siendo monolítico; este spike añadió pocos
   archivos, pero no resuelve el streaming de assets.

La continuación de mayor capacidad vuelve a ser `CGameView`: actores/modelos,
cámara y sustitución del último bucle visual del arnés.
