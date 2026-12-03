# Spike 15 — datos ICU reales y filtrados en el navegador

**Estado: GO — L10n usa datos reales de ICU en wasm sin abortar
(2026-08-06). Evidencia en §5; regresión en §6.**

Objetivo: cerrar la reserva explícita del Spike 14. El port oficial de ICU
68.2 enlazaba correctamente, pero Emscripten solo aportaba `stubdata`; las
rutas de idiomas, fechas y números carecían de recursos y el formateo
decimal desreferenciaba un puntero nulo. Este spike debía conseguir datos
reales sin añadir los 28 MiB completos al artefacto visual.

Fuera de alcance: catálogos reales de Transifex, selector de idioma del GUI
completo, persistencia del locale e IDBFS.

---

## 1. Línea base y control positivo

El probe `-l10n-probe` del Spike 14 dio la línea base reproducible:

| Operación | `stubdata` | Datos completos | Paquete filtrado |
|---|---:|---:|---:|
| Tamaño de datos | 0 | 28.566.176 B | **1.338.016 B** |
| `GetAllLocales()` | 0 | 783 | **783** |
| nombres `en_US` / `es` | `en (US)` / `es` | nombres localizados | **`English (United States)` / `español`** |
| patrón explícito epoch | `-` | `1970-01-01 00:00:00` | **`1970-01-01 00:00:00`** |
| decimal español 1234,5 | abort | `1.234,5` | **`1.234,5`** |

Antes de filtrar se registró el `icudt68l.dat` completo de la propia caché
del port. Ese control aisló la causa: el código y las bibliotecas wasm eran
correctos; solo faltaba el archivo de datos.

## 2. Falla portable corregida

`NumberFormat::createInstance` puede fallar y devolver `nullptr`. El código
de `L10n::FormatDecimalNumberIntoString` no comprobaba ni el `UErrorCode` ni
el puntero antes de llamar `format`, por lo que `stubdata` terminaba en
`Uncaught RuntimeError: null function`.

El parche 0045 comprueba ambas condiciones, registra el error y devuelve el
número con `std::ostringstream` y locale clásica. No tiene guard de
Emscripten: es defensa portable ante datos ICU ausentes o dañados. Con
`stubdata`, `1234.5` vuelve como `1234.5` y el módulo sigue vivo.

## 3. Paquete filtrado reproducible

`wasm-libs/gen_icu_data.sh` construye una vez el `icupkg` nativo de la misma
fuente ICU 68.2 que usa el port, extrae su paquete completo y genera el
archivo reducido desde `wasm-libs/icu-data-files.txt`.

La lista versionada contiene 31 recursos:

- raíz y locales `en`, `en_US`, `es`;
- metadatos de locales, numeración, zonas y fallback;
- árboles `lang/` y `region/` para nombres localizados;
- árbol `curr/`, que `DecimalFormatSymbols` abre incluso para decimal;
- árbol `zone/`, requerido por los estilos full/long de fecha/hora.

El script compara la lista solicitada con el índice del paquete resultante
en ambas direcciones. El resultado fue idéntico en dos ejecuciones:

```
1338016 bytes
SHA-256 9e1b590fdc45cbfb8e29e6712563def01aa8e2a093fbc5f94b4a9ee70de4345c
```

El `.dat` y el build auxiliar son regenerables y quedan ignorados; el
manifiesto y el generador sí se versionan.

`res_index` conserva la enumeración de 783 IDs, pero el paquete solo lleva
datos específicos de `en`/`en_US` y `es`, los locales soportados por el
overlay del spike. Añadir catálogos implica ampliar también la cadena padre
correspondiente en el manifiesto y repetir el probe.

## 4. Integración en el entry point visual

Emscripten precarga `wasm-libs/visual-assets` en MEMFS, por lo que el
paquete aparece como `/icu/icudt68l.dat`. El parche 0046:

1. lo lee antes de construir `L10n`;
2. lo copia a un `vector<max_align_t>` propiedad de `VisualState`;
3. llama `udata_setCommonData` y valida el resultado;
4. conserva el backing store durante toda la vida del proceso;
5. solo inicializa L10n/renderer si el registro fue correcto.

La alineación y la vida útil no son optimizaciones: ICU conserva el puntero
recibido y exige datos alineados. No se puede registrar un buffer temporal.

Orden final:

```
MountMods → ConfigDB/backend → udata_setCommonData → L10n → renderer → GUI
```

## 5. Evidencia de navegador

El target visual se enlazó con el paquete de 1.338.016 bytes y se ejecutó en
Chrome headless con `-locale=es -l10n-probe`. Extracto del log:

```
SPIKE: ICU common data initialized (1338016 bytes)
SPIKE: L10n initialized (locale 'es', 1 dictionary loaded)
SPIKE: L10n probe: GetAllLocales() -> 783 locale(s)
SPIKE: L10n probe: display name -> 'English (United States)'
SPIKE: L10n probe: display name -> 'español'
SPIKE: L10n probe: FormatMillisecondsIntoDateString(0) -> '1970-01-01 00:00:00'
SPIKE: L10n probe: LocalizeDateTime(0, full) -> 'miércoles, 31 de diciembre de 1969, 20:00:00 (GMT-04:00)'
SPIKE: L10n probe: LocalizeDateTime(0, long) -> '31 de diciembre de 1969, 20:00:00 GMT-4'
SPIKE: L10n probe: LocalizeDateTime(0, medium) -> '31 dic 1969 20:00:00'
SPIKE: L10n probe: LocalizeDateTime(0, short) -> '31/12/69 20:00'
SPIKE: L10n probe: FormatDecimalNumberIntoString(1234.5) -> '1.234,5'
SPIKE: mbButton1 caption = 'Aceptar'
SPIKE: first CRenderer frame presented
```

La fecha localizada refleja `America/Santiago` (epoch UTC menos cuatro
horas); el patrón explícito pide GMT y por eso queda en 1970-01-01. No hubo
abort ni error ICU y el renderer presentó el frame después del probe.

## 6. Regresión

- `bash wasm-libs/verify.sh`: **REGRESSION OK (200/200)**.
- `bash wasm-libs/verify.sh verify2_commands.txt 501`:
  **REGRESSION OK (501/501)**.
- `bash -n wasm-libs/gen_icu_data.sh`: correcto.
- Dos generaciones consecutivas: tamaño y SHA-256 idénticos.
- Build visual Emscripten: link completo y prueba de Chrome verde.

El target headless mantiene `CONFIG2_ICU=0`; no carga el archivo ni cambia
su simulación.

## 7. Veredicto y siguiente límite

**GO.** Quedan cerradas las rutas de datos ICU que el Spike 14 dejó como
bloqueador para `en_US`/`es`: enumeración, nombres de idiomas, fechas y
números ya funcionan con datos reales en el navegador. La reducción
conserva las APIs medidas con un 4,7 % del paquete original.

El siguiente límite ya no es ICU: es pasar del arnés visual de terreno +
msgbox al flujo normal del GUI/mod `public`, elegir qué catálogos reales se
empaquetan y persistir las preferencias del usuario.
