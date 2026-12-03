# Spike 14 — ICU en wasm y traducción real del GUI

**Estado: GO — el botón del msgbox dice «Aceptar» (2026-08-05).
Evidencia en §5; regresión en §7.**

> Actualización 2026-08-06: la reserva de `stubdata` descrita en §6/§9
> quedó cerrada por el [Spike 15](SPIKE_ICU_DATA.md), con un paquete
> filtrado de 1.338.016 bytes y fallback portable para el null-deref.

Objetivo: dar al port un ICU real para wasm32 y con él un `L10n` vivo, de
modo que el GUI ejecute el camino de traducción real del motor
(`translate()` → `Engine.Translate` → `L10n` → tinygettext) en lugar de las
funciones identidad del parche 0035. Es el bloqueador que el Spike 12 (§8)
señaló como intransitable para el GUI del mod public.

Fuera de alcance: datos ICU (el port trae `stubdata`), el GUI del mod
public, y el catálogo de traducciones real de Transifex.

---

## 1. Qué necesita ICU de verdad, y qué no

El motor usa ICU en 8 ficheros, pero **la traducción no pasa por ICU**: las
cadenas las resuelve tinygettext (`third_party/tinygettext`) contra los
`.po`. ICU aparece en dos papeles distintos, con requisitos muy distintos:

| Ruta | API ICU | ¿Necesita datos ICU? |
|---|---|---|
| Constructor de `L10n`, `ValidateLocale`, `GetFallbackToAvailableDictLocale`, `GetDictionaryLocale` | `icu::Locale` (`createCanonical`, `getUS`, `getDefault`, `getLanguage/Country/Script`) | **No** — es parseo de identificadores y campos de la propia struct |
| `Translate*` | ninguna | No |
| `GetAllLocales`, `GetSupportedLocaleDisplayNames` | `Locale::getAvailableLocales`, `getDisplayName` | **Sí** |
| `LocalizeDateTime`, `FormatMillisecondsIntoDateString`, `ParseDateTime` | `SimpleDateFormat`, `Calendar`, `TimeZone` | **Sí** |
| `FormatDecimalNumberIntoString` | `NumberFormat::createInstance` | **Sí** |

De ahí el diseño del spike: el port stock de Emscripten (que compila
`stubdata`, sin archivo de datos) es suficiente para todo lo que el camino
de traducción atraviesa, y solo degrada las rutas de formateo. §6 mide
exactamente cuánto.

Riesgo detectado en el reconocimiento y confirmado en §6:
`FormatDecimalNumberIntoString` (`L10n.cpp:496-499`) desreferencia el
resultado de `NumberFormat::createInstance` **sin comprobar el
`UErrorCode`** — con `stubdata` eso es un puntero nulo.

## 2. El puerto de Emscripten

`~/emsdk/upstream/emscripten/tools/ports/icu.py` construye **ICU 68.2**
(`release-68-2`), más antiguo que el 74.2 del oráculo nativo. No importa
para este motor: toda la API que 0 A.D. toca (`Locale`, `DateFormat`,
`NumberFormat`, `Calendar`, `UnicodeString`) lleva estable desde ICU 4.x.

El bug documentado en `WASM_LIBS.md §2(a)` sigue presente en emsdk 4.0.10:
`icu_source_path` solo se inicializa dentro de `create_libicu_common`, así
que si esa librería está en caché y las otras no, los creators restantes
reciben `None` (`TypeError` en `icu.py:72`). Corregido en el emsdk local
con el cambio del PR upstream #27019 (inicializar el path justo tras el
`fetch_project`, 2 líneas + comentario). Ver la guía, §2.

```
embuilder build icu   → 449 objetos en 5:00 min
libicu_common.a   12.6 MB
libicu_i18n.a     20.2 MB
libicu_io.a        0.5 MB
libicu_stubdata.a   19 KB   ← sin datos: el origen de todo lo de §6
```

## 3. Integración en el build

### 3.1 `CONFIG2_ICU` (casa de 0 A.D.)

Los guards del Spike 12 usaban `OS_EMSCRIPTEN`, que ahora sería falso: el
build visual **sí** tiene ICU y el headless **no**, y ambos son Emscripten.
El eje correcto es una feature flag al estilo de la casa
(`CONFIG2_AUDIO`/`CONFIG2_NVTT`…): `CONFIG2_ICU`, default 1 en
`lib/config2.h`, puesta a 0 por premake en el target headless y por los dos
scripts manuales. Los tres guards migrados
(`JSInterface_L10n.cpp`, `JSInterface_Debug.cpp`, `FontManager.cpp`) pasan
de `#if OS_EMSCRIPTEN` a `#if !CONFIG2_ICU` sin cambiar de comportamiento
en headless.

### 3.2 La trampa de los headers (icu_74 vs icu_68)

El primer link falló con:

```
wasm-ld: error: bin/libengine.a(L10n.o): undefined symbol: vtable for icu_74::UnicodeString
```

Causa: ICU versiona su namespace (`icu_68` / `icu_74`), y los objetos se
estaban compilando contra los headers **74** del sysroot del spike 03 —
que entra en todos los proyectos como `-isystem` por boost/enet/fmt/curl y
resulta que también contiene `unicode/`. Un compilador busca **todos** los
`-I` antes que cualquier `-isystem`, así que añadir el header del port no
bastaba mientras compartiera la categoría.

Solución (patrón `ft-include/` del Spike 11): `wasm-libs/icu-include/`,
un directorio que no expone nada más que `unicode/` → los headers del
port, y que entra como `-I`. Determinista y sin tocar el sysroot
compartido, que el headless sigue necesitando.

## 4. L10n vivo en el entry point visual

`new L10n` (espejo de `GameSetup.cpp:620`) con un orden que el
reconocimiento fijó y que no es negociable:

```
MountMods            (el constructor escanea l10n/*.po por el VFS)
  → InitBackendDevice  (inicializa CConfigDB, de donde sale la clave "locale")
    → InitL10n
      → InitEngineRenderer  (CFontManager::LoadFont resuelve el locale por g_L10n)
```

`-locale=<código>` escribe la clave de configuración antes de construir el
singleton; sin el flag rige el comportamiento nativo (locale del sistema,
si no en_US).

El `initData` del msgbox **deja de pasar `buttonCaptions`**: así
`msgbox.js:24` toma su fallback `translate("OK")` y el caption del botón se
convierte en el oráculo visible del spike.

## 5. Evidencia — la traducción real, en pantalla

Diccionario sintético `l10n/es.mod.po` (el árbol upstream no trae `.po`:
se bajan de Transifex al publicar), con `msgid "OK" / msgstr "Aceptar"`,
emitido en el overlay de assets visuales.

Mismo binario, tres arranques:

| Arranque | Log del motor | Caption |
|---|---|---|
| `-locale=es` | `L10n initialized (locale 'es', 1 dictionary loaded)` | **`Aceptar`** |
| `-locale=en_US` | `L10n initialized (locale 'en_US', 0 dictionaries loaded)` | `OK` |
| sin flag | `L10n initialized (locale 'es_419', 1 dictionary loaded)` | `Aceptar` |

La tercera fila es evidencia extra no buscada: el locale del sistema
llegó como `es_419` (español de Latinoamérica) y
`GetFallbackToAvailableDictLocale` lo redujo a `es` por `getLanguage()`
— la ruta de fallback de ICU funcionando de verdad.

Capturas: `14-icu-l10n/spike14-es.png` (página completa sobre el terreno
real) y los recortes del botón `spike14-{es,en}-btn.png`.

## 6. Lo que el `stubdata` no da (medido, no supuesto)

Probe opt-in `-l10n-probe` (`RunL10nProbe`, ordenado de menos a más
destructivo). Resultado real:

| Llamada | Con datos (nativo) | Con `stubdata` (aquí) |
|---|---|---|
| `GetAllLocales()` | ~700 locales | **0 locales** |
| `GetSupportedLocaleDisplayNames()` | `English (United States)`, `español` | **`en (US)`, `es`** (el código, no el nombre) |
| `FormatMillisecondsIntoDateString(0, "yyyy-MM-dd HH:mm:ss")` | `1970-01-01 00:00:00` | **`-`** |
| `FormatDecimalNumberIntoString(1234.5)` | `1234,5` | **`Uncaught RuntimeError: null function`** — el módulo muere |

La última fila es el `nullptr` sin comprobar de §1 llegando hasta el final.
No afecta a este spike (ninguna página del mod base formatea números), pero
**es un bloqueador duro para el HUD del mod public**, que formatea
recursos y tiempos continuamente. Las opciones para el siguiente spike
están en §9.

## 7. Regresión

- `verify.sh` (mainland, 200 turnos): **REGRESSION OK — 200/200**
- `verify.sh verify2_commands.txt 501` (3 AIs): **REGRESSION OK — 501/501**
- Generación nativa de premake: **byte-idéntica** (diff recursivo
  pristine-vs-modificado, protocolo del Spike 08).

El binario headless se reconstruyó **limpio** (`rm -rf obj-full`) porque el
cambio toca un header (`config2.h`) y la lista de flags, condición que la
regla de build incremental-por-existencia exige.

## 8. Veredicto

**GO.** El port tiene ICU real para wasm32, `L10n` se construye y opera, y
el texto del GUI se traduce por la cadena real del motor — verificado con
un A/B en el mismo binario y respaldado por el caption leído del objeto GUI
y por los píxeles. El camino de traducción, que era el bloqueador nº 1
para el GUI del mod public, **queda abierto**.

Cuatro commits (0041–0044), la generación nativa intacta y los goldens
intactos.

## 9. Fuera de alcance (mapa para el siguiente spike)

- **Datos ICU.** Necesarios para formateo de fechas/números y para la
  pantalla de selección de idioma. Caminos, de menor a mayor coste:
  (a) parchear `FormatDecimalNumberIntoString` para comprobar el status
  —fix portable, candidato a upstream, evita la muerte del módulo pero no
  da formateo; (b) `icudt68l.dat` filtrado con `ICU_DATA_FILTER_FILE` +
  `udata_setCommonData` (requiere build host de ICU para `genrb`/`pkgdata`);
  (c) ICU 74.2 manual en dos etapas, paridad con el oráculo nativo.
- **Catálogo real de traducciones**: el pipeline de Transifex
  (`source/tools/webservices/`) y la decisión de empaquetado (¿LFS?, ¿solo
  algunos idiomas?).
- **El locale como preferencia persistente**: `SaveLocale` escribe en la
  configuración de usuario, que en el navegador no persiste (sin
  IDBFS/localStorage montado).
- **`GetSupportedLocaleDisplayNames` en la GUI de opciones**: hoy
  devolvería códigos; sin datos no hay nombres nativos.
- **El locale «long»** (LongStringsLocale) del pipeline de i18n de 0 A.D.
