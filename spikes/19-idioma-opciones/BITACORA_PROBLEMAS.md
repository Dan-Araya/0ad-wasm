# Spike 19 — Bitácora de problemas

Cinco problemas encontrados al cerrar y verificar idioma y opciones.

---

## 1. `page_colormixer.xml` no pertenece al mod `public`

**Síntoma.** La primera versión de `gen_settings_assets.sh` intentó copiar
`public/gui/page_colormixer.xml` y terminó con `cp: cannot stat`.

**Causa raíz.** `options.js` abre esa página, pero el recurso es parte de la
infraestructura común del mod base `mod`, no del mod `public`. Ya estaba en
`spikes/03-integracion/assets` junto con `gui/colormixer/`.

**Resolución.** Copiar solo `locale/`, `locale_advanced/` y `options/`; añadir
una guardia que comprueba los tres archivos de colormixer en el bundle base.

**Lección.** El mod que referencia una página no determina necesariamente el
mod que la provee. La resolución VFS entre mods forma parte del cierre.

---

## 2. Dos punteros LFS sobrevivían como texturas de texto

**Síntoma.** Las páginas abrían y eran utilizables, pero el log contenía:

```text
ERROR: Failed to decode texture "art/textures/ui/global/modern/dropdown-arrow.png" Unknown texture format
ERROR: Failed to decode texture "art/textures/ui/global/modern/white-separator.png" Unknown texture format
```

**Causa raíz.** Ambos `.png` eran punteros Git LFS de 128/129 bytes. Sin NVTT,
el motor buscó primero `<png>.cached.dds`; al no encontrarlo, intentó
decodificar el puntero textual como imagen.

**Resolución.** Pull LFS explícito de solo esos dos archivos (1.412 bytes de
contenido total) y dos entradas nuevas en `gen_ui_cache.sh`, con DXT5 y sin
mipmaps según `mod/art/textures/ui/textures.xml`.

**Lección.** Una página visualmente casi correcta todavía puede estar usando
fallbacks. El cierre termina cuando el log ejecutado queda limpio, no cuando
la captura parece suficiente.

---

## 3. El primer relink no podía crear un lock de Emscripten

**Síntoma.** `em++` llegó a `get_js_sym_info()` y abortó:

```text
OSError: [Errno 30] Read-only file system:
.../emscripten/cache/symbol_lists/<hash>.json.lock
```

**Causa raíz.** El nuevo contenido del `--preload-file` cambió el hash del
enlace y Emscripten quiso materializar una entrada de su caché fuera del
workspace permitido.

**Resolución.** Repetir exactamente el enlace con permiso para la caché del
SDK. No hubo descarga ni cambio de toolchain.

**Lección.** Cambiar solo assets puede activar escritura en la caché del
enlazador: el bundle `.data` es una entrada del link, no un artefacto copiado
después.

---

## 4. Una aserción auxiliar del driver produjo un falso rojo

**Síntoma.** La primera puerta final había demostrado ya:

```text
IndexedDB: idioma y opción persistidos
SPIKE: Init() done (locale 'es', 1 dictionary loaded)
```

pero terminó fallando porque el splash apareció en la segunda carga.

**Causa raíz.** El driver había convertido la preferencia del splash en un
criterio secundario, aunque ese flujo ya pertenece al Spike 18. La observación
del archivo restaurado mostró el estado real:

```text
gui.splashscreen.enable = "true"
```

Con ese valor, abrir el splash es el comportamiento correcto y no dice nada
sobre idioma u opciones.

**Resolución.** Dejar la preferencia deliberadamente en `true`, cerrar el
splash en ambas cargas y limitar el criterio a las dos claves del Spike 19.

**Lección.** Una puerta debe fallar solo por el contrato que pretende probar.
Leer el valor persistido evitó culpar a IDBFS por el comportamiento correcto
de otro consumidor.

---

## 5. Ver páginas no bastaba: había que probar el arranque sin override

**Riesgo.** `SaveLocale` llama `ReevaluateCurrentLocaleAndReload`, por lo que
ver texto español inmediatamente solo demostraría que el singleton vivo puede
recargar su diccionario. No probaría que IndexedDB alimenta el siguiente
`Init()`.

**Resolución.** La primera URL fija `?arg=-locale=en_US`; después de guardar
`es`, el driver navega a `index.html` sin query. La línea
`Init() done (locale 'es', 1 dictionary loaded)` solo puede salir de
`user.cfg`, restaurado antes de `main()`.

**Lección.** Para preferencias de arranque, la evidencia fuerte está antes de
construir el GUI. La captura final complementa el log, no lo sustituye.

---

## Lo que no dio problemas

- Todos los bindings `Engine.*` requeridos ya estaban registrados.
- `options.json` completo se leyó y sus nueve categorías se construyeron.
- `SDL_TEXTINPUT` aceptó `Jugador WASM` mediante eventos CDP reales.
- `SaveLocale` y `ConfigDB_SaveChanges` escribieron en el mismo `user.cfg`
  sin carrera visible; el driver esperó `autoPersist` antes de navegar.
- No aparecieron símbolos indefinidos nuevos: el link conserva los 42
  conocidos de curl/enet/sodium.
- No hubo cambios ni suciedad en el repo interno `0ad/`.
