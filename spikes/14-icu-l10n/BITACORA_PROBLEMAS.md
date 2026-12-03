# Spike 14 (ICU/L10n) — bitácora de problemas

Problemas en orden de aparición, con síntoma, causa raíz, fix y lección.
Cada uno cierra con **Cómo se evita**, que apunta al paso de
`GUIA_REPRODUCIBILIDAD.md` donde el camino feliz ya lo esquiva.

| # | Problema | Se evita en |
|---|---|---|
| P1 | El port de ICU aborta con la caché parcialmente poblada | guía §B.1 |
| P2 | `undefined symbol: vtable for icu_74::UnicodeString` | guía §B.4 + §D.1 |
| P3 | `FormatDecimalNumberIntoString` mata el módulo (stubdata) | guía §A.3 + §D.4 |
| P4 | El control A/B "sin traducción" traducía igual | guía §D.4 |
| P5 | `pkill -f` se mata a sí mismo | guía §D.4 |

---

## P1 — El port ICU de emsdk 4.0.10 aborta si su caché está parcialmente poblada

**Síntoma**

```
File ".../tools/ports/icu.py", line 72, in create_libicu_stubdata
    lib_src = os.path.join(icu_source_path, 'stubdata')
TypeError: expected str, bytes or os.PathLike object, not NoneType
```

**Causa raíz.** `get()` declara `icu_source_path = None` y solo lo rellena
`prepare_build()`, que se invoca desde `create_libicu_common` y
`create_libicu_io`. Pero `shared.cache.get_lib` **solo llama al creator de
las librerías que faltan**: si `libicu_common.a` ya está en caché y
`libicu_stubdata.a` no, el creator de stubdata corre con el path a `None`.

**Fix.** El del PR upstream emscripten-core/emscripten#27019: inicializar
el path justo después de `fetch_project`, en lugar de depender de qué
creator corra. Dos líneas más comentario en
`~/emsdk/upstream/emscripten/tools/ports/icu.py`.

**Nota sobre la verificación.** En una caché vacía el bug **no** se
manifiesta: `create_libicu_common` corre primero y deja el path listo para
los demás. Para no documentar un fix no visto fallar, se reprodujo a
propósito (icu.py original + `rm libicu_stubdata.a`) y se obtuvo el
`TypeError` de arriba; luego se restauró el fix y la librería se regeneró
en 1,7 s.

**Lección.** Un bug de caché parcial se esconde detrás de la primera
corrida limpia. Si la reproducción "no falla", comprobar que el escenario
del bug se ha reproducido de verdad, no solo el camino feliz.

**Cómo se evita.** Guía §B.1: aplicar el parche con `patch -N` (idempotente)
*antes* del primer `embuilder build icu`. §B.3 da los comandos para
comprobar que el fix es real, reproduciendo el escenario a propósito.

---

## P2 — `undefined symbol: vtable for icu_74::UnicodeString` con el port 68.2 enlazado

**Síntoma.** Con `-sUSE_ICU=1` en compilación y link, el link del binario
visual falla con cuatro vtables indefinidas, todas en el namespace
`icu_74`, referenciadas desde `libengine.a(L10n.o)`.

**Causa raíz.** ICU versiona su namespace (`icu::` es un alias del inline
namespace `icu_68` / `icu_74`), de modo que un objeto compilado contra
headers 74 nunca resuelve contra archivos 68. Los objetos seguían viendo
los headers de ICU **74** del sysroot del spike 03: ese sysroot entra en
todos los proyectos por boost/enet/fmt/curl/sodium y, además de esos,
contiene `unicode/`. Añadir los headers del port no bastaba: premake los
habría emitido como `-isystem`, y **un compilador agota todos los `-I`
antes de mirar cualquier `-isystem`**, así que el orden relativo dentro de
la lista era irrelevante.

**Fix.** `wasm-libs/icu-include/`, un directorio que expone únicamente
`unicode/` (symlink a los headers del port) y que entra como `-I` (premake:
`includedirs`, no `externalincludedirs`). El sysroot compartido no se toca:
el headless lo sigue necesitando para compilar `L10n.cpp` con
`CONFIG2_ICU=0`.

**Lección.** Con dos versiones de una misma librería en juego, la pregunta
no es "¿está el include correcto en la lista?" sino "¿en qué **categoría**
de include está cada uno?". Y el mismo patrón del Spike 11 con FreeType
(un directorio de includes propio) resuelve el problema sin tocar
artefactos compartidos.

**Cómo se evita.** Guía §B.4 (crear `icu-include` antes de compilar, y el
pre-flight de §D.2 que comprueba que el `-I` precede a todos los
`-isystem`) y §D.1 (borrar los objetos viejos guiándose por los `.d`: un
objeto que sobreviva sigue arrastrando `icu_74::` al link).

---

## P3 — `FormatDecimalNumberIntoString` mata el módulo con el port stock

**Síntoma.** `Uncaught RuntimeError: null function`; el módulo wasm muere.

**Causa raíz.** El port compila `libicu_stubdata.a`: ICU sin archivo de
datos. `NumberFormat::createInstance` no encuentra recursos y devuelve
`nullptr` con el `UErrorCode` en fallo, pero `L10n.cpp:496-499` **no
comprueba el status** y llama `numberFormatter->format(...)` directamente.

**Estado.** No se corrige en este spike (fuera de alcance: es un cambio de
comportamiento en un fichero upstream, y sin datos el formateo tampoco
daría un resultado útil). Queda medido y documentado como bloqueador para
el HUD del mod public, con las tres opciones de solución en
`SPIKE_ICU.md §9`. El fix del `if (U_FAILURE(...))` es portable y
candidato a upstream.

**Lección.** "La librería enlaza" y "la librería funciona" son cosas
distintas cuando la librería tiene datos separados del código. Medir las
rutas dependientes de datos antes de darlas por buenas — aquí lo hizo un
probe explícito (`-l10n-probe`), ordenado de menos a más destructivo para
que el log conserve los resultados anteriores al abort.

**Cómo se evita.** No se evita: se anticipa. Guía §A.3 lo detecta leyendo
el código antes de construir nada, y §D.4 deja el probe **opt-in** y en un
HTML aparte, de modo que el camino normal (`index-es.html`) nunca lo toca.
Quien vea el abort sabrá que es el resultado esperado del probe, no un
fallo del port.

---

## P4 — El control A/B "sin traducción" traducía igual

**Síntoma.** Arrancando sin `-locale`, el botón salía traducido
(`Aceptar`), no `OK` como se esperaba del control.

**Causa raíz.** No es un fallo: `icu::Locale::getDefault()` devolvió el
locale del entorno (`es_419`) y `GetFallbackToAvailableDictLocale` lo
redujo a `es` por `getLanguage()`, que sí tiene diccionario. El "control"
estaba ejerciendo la ruta de fallback de ICU en vez de la ruta sin
traducción.

**Fix.** El control fija un locale sin diccionario: `-locale=en_US` →
`0 dictionaries loaded` → caption `OK`.

**Lección.** Un control que depende del entorno no es un control. Y el
"fallo" resultó ser la mejor evidencia del spike: demuestra el fallback de
locale real, que ninguna prueba explícita cubría.

**Cómo se evita.** Guía §D.3/§D.4: el arnés trae un `index-en.html` con
`-locale=en_US` fijado, y la guía advierte de que un arranque sin `-locale`
**no** sirve como control. El log del motor
(`N dictionaries loaded`) lo delata antes que la captura.

---

## P5 — `pkill -f <patrón>` se mata a sí mismo (variante del pgrep del Spike 12)

**Síntoma.** El comando termina con código 144 sin hacer nada visible; los
pasos siguientes no llegan a ejecutarse.

**Causa raíz.** El patrón aparecía literalmente en la línea de comandos del
propio shell — no en el `pkill`, que ya se protegía con la clase de
caracteres (`spike14b[-]profile`), sino en el `google-chrome
--user-data-dir=/tmp/spike14b-profile` que venía **después en la misma
línea**. `pkill -f` compara contra la línea completa del proceso, y ese
shell la contenía entera.

**Fix.** Matar en un comando y lanzar en otro.

**Lección.** La protección con clase de caracteres solo cubre el patrón;
no sirve de nada si el literal aparece en otra parte de la misma línea.
Separar en comandos distintos es más robusto que hacer malabares con el
regex.

**Cómo se evita.** Guía §D.4: el bloque de reinicio de Chrome está partido
en dos comandos, con el `pkill` aislado. Síntoma de que se ha vuelto a
caer en ello: código de salida 144 y ningún efecto visible.

---

## Riesgos anticipados que no se materializaron

- **Los scripts manuales rompiéndose por `CONFIG2_ICU`.** `config2.h` da
  default 1, así que `build_engine.sh`/`build_visual.sh` habrían intentado
  registrar la API L10n real sin ICU enlazado (el modo de fallo de las
  vtables del Spike 12). Se les añadió `-DCONFIG2_ICU=0` en el mismo
  cambio; el build limpio del headless lo confirma.
- **API de ICU 68 vs 74.** Ninguna incompatibilidad: todo lo que el motor
  usa (`Locale`, `DateFormat`, `NumberFormat`, `Calendar`,
  `UnicodeString`) es API estable desde hace muchas versiones. Cero
  cambios de código por la diferencia de versión.
- **Vivacidad wasm-ld** (el modo de fallo del Spike 12, problema 1): con
  ICU real enlazado desaparece por construcción — ya no hay símbolos de
  datos indefinidos que dependan del garbage collection de secciones.
