# Spike 15 — bitácora de problemas

Problemas encontrados en orden causal, con el diagnóstico que conviene
conservar para futuros recortes de datos ICU.

## 1. La biblioteca estaba enlazada, pero el decimal mataba el módulo

**Síntoma.** `NumberFormat::createInstance` terminaba en
`Uncaught RuntimeError: null function`.

**Causa.** El port enlazaba `libicu_stubdata.a`; la factory devolvía
`nullptr` con `U_MISSING_RESOURCE_ERROR` y `L10n.cpp` lo desreferenciaba sin
comprobar.

**Resolución.** Validar status y puntero; loguear y devolver formato clásico
portable. Después, con `stubdata`, el resultado fue `1234.5` y el módulo
continuó vivo.

**Lección.** Que una biblioteca enlace no prueba que sus datos separados
estén presentes. Las factories de ICU deben tratarse como fallables.

## 2. El paquete completo funcionaba, pero costaba 28 MiB

**Síntoma.** Registrar el `icudt68l.dat` completo arregló todas las llamadas,
pero añadió 28.566.176 bytes al preload.

**Causa.** El paquete contiene datos para APIs, conversiones y locales que
este arnés no usa.

**Resolución.** Usar el completo solo como control positivo y construir un
paquete desde una allowlist versionada con `icupkg`.

**Lección.** Primero demostrar la corrección con el dataset completo; luego
optimizar. Filtrar antes habría mezclado fallos de integración y contenido.

## 3. Un primer recorte de 896 KiB daba locales, pero no números/fechas

**Síntoma.** 783 locales y nombres correctos, pero fecha y decimal seguían
sin recursos.

**Causa.** `DecimalFormatSymbols` abre datos de moneda incluso para
`UNUM_DECIMAL`; el primer manifiesto no incluía `curr/`. Los estilos de
fecha/hora también resuelven nombres de zona de forma ansiosa.

**Resolución.** Añadir las ramas `curr/` y `zone/` con sus raíces, pools,
índices y locales `en`/`es`. El paquete final quedó en 1.338.016 bytes.

**Lección.** La dependencia observable de una API no siempre coincide con
su nombre. El probe debe cubrir las familias completas, no una sola salida.

## 4. Quitar `zone/` parecía funcionar hasta probar todos los estilos

**Síntoma.** El patrón explícito y el decimal pasaban sin `zone/`, pero el
probe nativo se quedaba bloqueado al ejecutar `LocalizeDateTime` full/long.

**Causa.** Esos estilos intentan resolver nombres largos de zona horaria.

**Resolución.** Mantener cinco recursos `zone/` y ampliar el probe de
navegador a full, long, medium y short.

**Lección.** Un filtro mínimo debe definirse contra el conjunto de APIs
reales del consumidor, no contra una smoke test favorable.

## 5. ICU retiene el puntero del paquete

**Riesgo.** Leer el archivo en un `vector<char>` local y registrar su
dirección deja a ICU con memoria liberada al salir de la función; además el
formato requiere alineación.

**Resolución.** `VisualState` posee un `vector<max_align_t>` durante toda la
ejecución. Se redondea el tamaño, se leen los bytes allí y solo entonces se
llama `udata_setCommonData`.

**Lección.** Vida útil y alineación son parte del contrato de una API de
registro de datos, aunque la llamada devuelva éxito inmediatamente.

## 6. La fuente del port no construía como árbol Unix

**Síntoma.** Los scripts de configuración del ICU 68.2 cacheado tenían CRLF
y carecían de bits ejecutables.

**Causa.** emsdk lo obtiene desde un ZIP; esos metadatos no sobreviven como
en un tarball Unix.

**Resolución.** El generador copia la fuente a un build ignorado, normaliza
CRLF solo en archivos que `rg` reconoce como texto y restaura permisos en
los scripts de configuración. El `.dat` binario permanece intacto.

**Lección.** Nunca normalizar recursivamente a ciegas un árbol que contiene
binarios grandes.

## 7. `icupkg` rechazó un temporal válido por su nombre

**Síntoma.** La validación desde cero llegó al filtrado y falló con
`is not recognized as a package filename (must end with .dat)`.

**Causa.** `mktemp "$OUTPUT.tmp.XXXXXX"` ya no terminaba en `.dat`, aunque
el contenido y el destino final sí lo hicieran.

**Resolución.** `mktemp --suffix=.dat ...`; luego dos generaciones dieron
el mismo SHA-256.

**Lección.** Probar el generador desde caché vacía y desde caché caliente:
son dos caminos distintos y ambos deben pasar.

## 8. Se intentó relinkear en el workspace nativo

**Síntoma.** El compilador buscó Boost/SDL del host y reportó que SDL2 no era
usable para la arquitectura.

**Causa.** `0ad/build/workspaces/gcc` es el workspace nativo. El visual WASM
generado por premake vive en `build-premake-wasm/visual` del wrapper.

**Resolución.** Relinkear en el segundo; allí los makefiles contienen
`-sUSE_ICU=1`, el sysroot Emscripten y el preload del overlay.

**Lección.** Antes de un rebuild, comprobar los flags del makefile; el nombre
genérico `gcc` no implica el toolchain deseado.
