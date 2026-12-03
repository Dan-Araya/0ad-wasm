# Spikes — 0 A.D. WebAssembly Migration

Documento maestro de todos los spikes de investigación ejecutados durante el port de 0 A.D. a WebAssembly (Emscripten). Cada spike está numerado por orden cronológico de ejecución.

> **¿Empezando una sesión nueva?** [`PROXIMO_SPIKE.md`](PROXIMO_SPIKE.md)
> es el traspaso: estado del port ya jugable y a 60 fps, entorno, puertas,
> alcance sugerido para el Spike 30 y el prompt de arranque en frío.

---

## Spike 01 — Viabilidad inicial: SpiderMonkey en WASM
**Directorio:** `01-findings/`  
**Fechas:** 2026-06-18  
**Resultado:** Viabilidad confirmada teóricamente

Investigación preliminar para determinar si SpiderMonkey 128 ESR puede ejecutarse en WASM vía Emscripten.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_FINDINGS.md` | Reconocimiento de viabilidad de MozJS 128 en WASM. Analiza la versión exacta usada por 0 A.D. (128.13.0 ESR + 9 parches WFG), el sistema de build actual (`mach` de Mozilla), y los 3 modos headless del motor (replay, RL, DAP) que no requieren OpenGL/SDL/audio pero sí SpiderMonkey. |
| `BUILD_LESSONS.md` | Lecciones prácticas compilando 0 A.D. desde cero en Fedora 41 sin `sudo`. Cubre la extracción manual de RPMs de desarrollo a un sysroot, parcheo de archivos `.pc` de pkg-config, y el entorno de compilación resultante. |

---

## Spike 02 — SpiderMonkey 128 cross-compilado a WASM (Etapa C)
**Directorio:** `02-sm-compilacion/`  
**Fechas:** 2026-06-19 a 2026-06-21  
**Resultado:** GO DEFINITIVO — SpiderMonkey evalúa JS en WASM (`40+2=42`)

Cross-compilación exitosa de SpiderMonkey 128.13.0 ESR (standalone) a `wasm32-unknown-emscripten`, single-threaded, sin WASI. Prueba de vida funcional: `test_sm.wasm` ejecuta `40+2` y retorna 42.

### Artefactos principales
| Archivo | Descripción |
|---|---|
| `test_sm.wasm` (~163 MB) | Binario WASM final con SpiderMonkey completo |
| `sm_full.a` (369 MB) | Librería estática combinada de SpiderMonkey |
| `test_sm.cpp` | Programa de prueba que inicializa SpiderMonkey y evalúa JS |
| `test_sm.js` | JS glue de Emscripten (~180 KB) |
| `mozjs-128.13.0/` | Árbol fuente de Firefox ESR con parches aplicados |
| `mozjs-128.13.0.tar.xz` | Tarball original (sin modificar) |
| `wasm-tools/` | 8 wrappers de toolchain Emscripten (clang, clang++, ar, ranlib) |
| `stubs.c` | Stub de `madvise` para WASM |

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_ETAPA_C.md` | Documento principal: enfoque, parches necesarios al build system de Mozilla (18 modificaciones en `init.configure`, `constants.py`, `toolchain.configure`, `moz.build`), configuración de `mach`, pasos de compilación, verificación de la prueba de vida. |
| `DIFICULTADES_ETAPA_C1.md` | 9 dificultades encontradas durante la compilación: MozJS no reconoce `wasm32-unknown-emscripten`, no encuentra el compilador Emscripten, emcc usado como compilador host, falta `llvm-objdump`, `intl/components.h` no soporta Emscripten, Rust/Cargo en el build, ICU opcional, rutas de include faltantes, y configuración de enlazado. |
| `SPIKE_ETAPA_C_BLOCKERS2.md` | 10 bloqueos de runtime que impedían la inicialización de SpiderMonkey: `JS_NewContext()` retorna NULL (TLS/pthreads), `MutexPlatformData_noop.h` error WASI-only, `GetNativeStackBaseImpl()` crash, `MapAlignedPages()` abort (mmap), `WasmSignalHandlers` falla, `AtomicOperations` sin pthreads, `PosixNSPR` no definido, `profiler` hook faltante, `TimeStamp` no definido, y `FutexAPI` no disponible. |
| `REPRODUCIBILIDAD_SPIKE_C.md` | Guía paso a paso (737 líneas) para reproducir el spike desde cero: prerrequisitos de entorno, extracción del tarball, creación de wrappers, parches a moz.build, configuración con `mach`, compilación con `mozmake`, enlazado final con `emcc`, y verificación con Node.js. |

---

## Spike 03 — Integración del motor headless + SpiderMonkey en WASM
**Directorio:** `03-integracion/`  
**Fechas:** 2026-06-23 a 2026-06-25  
**Resultado:** GO CON RESERVAS / NO-GO (Fase 1) — El motor compila y enlaza (195+ archivos fuente), pero la inicialización del runtime aborta por falta de módulos no compilables sin ICU/libxml2 compilados.

Compilación del motor C++ de 0 A.D. (`pyrogenesis`) a WASM, enlazado con SpiderMonkey-WASM del Spike 02. Prueba de concepto: ejecutar un replay headless en WASM.

### Artefactos principales
| Archivo/Directorio | Descripción |
|---|---|
| `build/pyrogenesis.wasm` (6.5 MB) | Binario WASM final del motor |
| `build/pyrogenesis.js` | JS glue de Emscripten |
| `build/pyrogenesis.data` (1.1 MB) | Assets preloadeados (simulación, mapas, scripts) |
| `build/obj/` | ~252 archivos objeto compilados |
| `build/include/lib/sysdep/arch.h` | `arch.h` parcheado con soporte `ARCH_WASM32` |
| `assets/` | Assets mínimos del mod público (114 archivos) |
| `sysroot/` | Headers extraídos de RPMs (boost, libxml2, fmt, enet, sodium) |
| `stubs/` | Stubs de módulos excluidos (gráficos, renderer, GUI, audio, lobby) |
| `stubs.cpp` | Implementaciones dummy de globales (`g_GUI`, `g_Renderer`, etc.) |
| `wasm_main.cpp` | Entry point WASM que intenta ejecutar `CReplayPlayer::Replay()` |
| `build_all.sh` | Script completo de compilación paso a paso |
| `build_new.sh` | Versión actualizada del script de compilación |
| `build.sh` | Script original de compilación |
| `hash_compare.sh` | Herramienta de comparación de hashes |

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_INTEGRACION.md` | Documento principal (473 líneas): estrategia de compilación, módulos incluidos/excluidos, configuración de sysroot, setup de includes y flags, orden de enlazado, preload de assets, 12 hitos alcanzados en el cierre de Fase 1, análisis del bloqueo de inicialización del engine, y camino trazado hacia un replay funcional. |
| `SPIKE_DIFICULTADES.md` | 11 dificultades encontradas y resueltas: arquitectura no detectada (`arch.h`), shadowing de `time.h` por `enet/time.h`, headers de `fmt` no encontrados, `CLightEnv` sin definir, `g_GUI`/`g_Renderer` sin definir, `xmlFree` sin resolver, `g_SoundManager` stub, `g_NetClient`/`g_AtlasGameLoop` stub, includes de ICU requeridos en GameSetup, y falta de `cmptinfo.h`. |

---

## Spike 05 — Replay completo y determinismo verificado (Fase 1: libs nativas)
**Directorio:** `05-replay-determinismo/`
**Fechas:** 2026-07-11
**Resultado:** GO DEFINITIVO — El replay de 199 turnos corre COMPLETO en WASM y los 200 hashes de estado full por turno son idénticos al binario nativo (dumps binarios serializados byte a byte incluidos).

Resolución de las dependencias nativas que bloqueaban el arranque (libxml2 2.12.10 cross-compilado; ICU evaluado y descartado para headless), diagnóstico del ABI mismatch de SpiderMonkey (headers PUNBOX64 nativos vs NUNBOX32 wasm32) que forzó el rebuild completo del motor, y comparación de determinismo nativo↔WASM vía `-ooslog`. Todo el trabajo vive en `wasm-libs/` (build canónico: `wasm-libs/build_engine.sh`); `0ad/` intacto. Documento ejecutivo: `../WASM_LIBS.md`.

### Artefactos principales (en `wasm-libs/`)
| Archivo/Directorio | Descripción |
|---|---|
| `install/lib/libxml2.a` (1.1 MB) | libxml2 2.12.10 estático wasm32 (parser + RelaxNG) |
| `sm-include/` | Headers de SpiderMonkey del build WASM, materializados (JS_NUNBOX32) |
| `build_engine.sh` | Build canónico completo del motor (~310 objetos + link + assets) |
| `build/pyrogenesis.{wasm,js,data}` | Binario final (7.2 MB + 5.9 MB de assets) |
| `wasm_main.cpp`, `stubs/`, `patched/`, `include/aio.h` | Entry point, stubs de plataforma y copias parcheadas (debug.cpp, ScriptContext.cpp) fuera de `0ad/` |
| `native-shim/fs_status_shim.cpp` | LD_PRELOAD que desbloquea `-replay -ooslog` en el binario nativo (bug upstream) |
| `build/runner_ooslog.js` | Extractor de dumps OOS desde MEMFS en Node |
| `hash-comparison/` | Las dos series de 200 hashes (evidencia del GO) |

### Documentos
| Archivo | Contenido |
|---|---|
| `BITACORA_PROBLEMAS.md` | 27 problemas en orden de aparición con causa raíz y resolución, organizados en 6 oleadas: libxml2, evaluación ICU, arranque, ABI de SpiderMonkey, runtime de la simulación y comparación de hashes. Incluye meta-problemas de higiene de proceso. |
| `GUIA_REPRODUCIBILIDAD.md` | Guía paso a paso para replicar el resultado sin caer en los errores: headers SM correctos, build de libxml2, build del motor con los flags críticos explicados, assets, corrida del replay y comparación de hashes con verificación reforzada. Con tabla de troubleshooting síntoma→fix. |

---

## Spike 09 — Reconstrucción del entorno de build nativo reproducible
**Directorio:** `09-entorno-nativo-reproducible/`
**Fechas:** 2026-07-13
**Resultado:** GO — El binario nativo reconstruido reproduce ambos goldens (200/200 y 501/501) byte a byte. Entorno scripteado y persistente.

El sysroot original del build nativo vivía en `/tmp/sysroot/`, que ya no
existe. Este spike reconstruye el entorno de build desde cero de forma
documentada y scripteada: 14 RPMs `-devel` extraídos a un sysroot persistente
(`native-sysroot/`), `.pc` files corregidos comprehensivamente, makefiles
regenerados con Premake, y binario compilado y verificado contra los goldens
congelados. El script `rebuild-native-env.sh` en la raíz del repo wrapper
ejecuta todo el proceso de forma idempotente.

### Artefactos principales
| Archivo | Descripción |
|---|---|
| `../../rebuild-native-env.sh` | Script idempotente de reconstrucción completa del entorno |
| `../../native-sysroot/` | Sysroot persistente (gitignored) con headers, `.pc` y symlinks |
| `../../0ad/BUILD_NATIVE.md` | Documentación en la rama `wasm-port` con proveniencia y dependencias |

### Documentos
| Archivo | Contenido |
|---|---|
| `BITACORA_PROBLEMAS.md` | 7 problemas: `usr/usr/` anidado por `cpio`, `.pc` con variables hardcodeadas, `openal` probeado sin guard en premake, Atlas requiere wxWidgets, includes no propagados a static libs, `.pc` de ICU con espacios, errores 404 cosméticos de `dnf download`. |
| `GUIA_REPRODUCIBILIDAD.md` | Camino feliz con el porqué de cada paso y referencia al problema que evita: ubicación del sysroot, extracción al nivel correcto, stub de openal.pc, fixup comprehensivo de `.pc`, symlinks a `.so` del sistema, flags de premake, CXXFLAGS/LDFLAGS en `make`, y verificación contra goldens. |

---

## Dependencia entre spikes

```
Spike 01 (viabilidad)
    │
    └──► Spike 02 (SpiderMonkey en WASM) ──┐
                                            │
                                            └──► Spike 03 (motor headless + SM)
                                                      │
                                                      └──► Spike 05 (replay completo + determinismo GO)
```

El Spike 02 produce `sm_full.a`, la librería estática de SpiderMonkey que usa el Spike 03 como dependencia de enlazado. El Spike 01 estableció la viabilidad teórica y las lecciones de build que se aplicaron en todos los spikes subsiguientes. El Spike 05 parte del cierre del Spike 03 (motor enlazado pero abortando en init), resuelve las dependencias nativas y el ABI de SpiderMonkey, y cierra la Fase 1 con el replay determinista verificado. (El directorio `04-port/` contiene documentación consolidada del build de SpiderMonkey del Spike 02.)

---

## Spike 06 — Migración de parches sombra a la rama `wasm-port` (cierre de la fase de viabilidad)
**Directorio:** `06-migracion-wasm-port/`
**Fechas:** 2026-07-11 → 2026-07-12
**Resultado:** MIGRACIÓN COMPLETA — 13 commits en `wasm-port`, 200/200 hashes tras cada parche y 501/501 en un segundo replay independiente

La fase de spikes/viabilidad está **completa**. Todos los parches sombra que
vivían fuera del árbol (`wasm-libs/patched/`, stubs de plataforma, arch.h
inyectado por include-path) se migraron a la rama **`wasm-port`** del repo
interno `0ad/` como una serie de commits atómicos con guards
`OS_EMSCRIPTEN`/`ARCH_WASM32`, verificando tras CADA parche la puerta de
regresión `wasm-libs/verify.sh` contra el golden nativo congelado (Fase 0:
oráculo con hashes incrustados vía `TestHash`, ~4× más rápido que -ooslog).

Resultado: la rama `wasm-port` es un port headless WASM **reproducible y
determinista** — 200/200 hashes (mainland, 2 AIs) y 501/501 hashes en un
segundo replay independiente (anatolian_plateau, seed 9001, 3× petra,
partida generada con `-autostart-nonvisual`). Ver `0ad/BUILD_WASM.md` (en la
rama), `0ad-patches/README.md` (serie completa) y `WASM_LIBS.md` (informe de
la Fase 1).

### Documentos
| Archivo | Contenido |
|---|---|
| `BITACORA_PROBLEMAS.md` | 13 problemas en orden de aparición con causa raíz, fix y lección: estado de partida no auditado, coste de verificación de -ooslog, CWD persistente + errores tragados por pipes, trampas de git add/rm, warnings vs errores en .err, build incremental por existencia, colisiones de basename per-OS, sintaxis real del autostart de AIs, y por qué los replays de AIs no llevan líneas `cmd`. |
| `GUIA_REPRODUCIBILIDAD.md` | Camino feliz completo con el porqué de cada paso: auditoría previa, congelado del oráculo, mecanismo de verificación rápida (hashes incrustados), convención de guards, protocolo por parche (editar → des-sombrar → rm objetos → build → verify → commit), orden de los 9 parches con su justificación, generación del segundo replay y checklist de cierre. Con tabla de resultados esperados. |

---

## Spike 07 — Renderer: backend OpenGL sobre WebGL2 (inicio de la fase visible)
**Directorio:** `07-renderer-webgl2/` (informe principal en `SPIKE_RENDERER.md` + captura `SPIKE_RENDERER_terreno.png`)
**Fechas:** 2026-07-12
**Resultado:** GO — el backend GL del motor renderiza terreno en WebGL2

Primer spike de la fase visible. El backend real (`renderer/backend/gl/`,
compilado con `CONFIG2_GLES=1`) crea un contexto WebGL2 vía SDL2/Emscripten,
compila shaders por su pipeline XML completo y renderiza la malla del
`CTerrain` del replay determinista con textura procedural, mientras la
simulación avanza 1 turno por frame bajo `emscripten_set_main_loop`
(200/200 hashes golden intactos en Node con `-norender`). Sin CRenderer
(evita FreeType), sin arte real. Commits 0014–0015 de la serie; build:
`wasm-libs/build_visual.sh` → `wasm-libs/build-visual/` + `python3 -m
http.server`.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_RENDERER.md` | Informe principal: estado inicial del renderer, obtención del contexto WebGL2, compatibilidad de shaders, veredicto GO con reservas, estado del build manual y Human Blockers. |
| `07-renderer-webgl2/BITACORA_PROBLEMAS.md` | 5 problemas en orden de aparición con causa raíz, fix y lección: bit-rot GLES upstream (`GLAD_GL_ARB_texture_float`), dos símbolos ausentes convertidos en aborts crípticos por `ERROR_ON_UNDEFINED_SYMBOLS=0` (`ogl_Init`, `CColor::operator==`), SDL/`screen` en Node, y la falsa alarma del contador de hashes en 0. |
| `07-renderer-webgl2/GUIA_REPRODUCIBILIDAD.md` | Camino feliz con el porqué de cada paso y referencia al problema que evita: build/objetos separados del headless (Trap #7 + ODR), `-DCONFIG2_GLES=1` per-file, por qué WebGL2 es el mínimo, puerta de determinismo en Node antes de mirar píxeles, receta de Chrome headless, y las decisiones del camino de render (sin CRenderer, shader stock, validador RelaxNG manual, índices u16, buffers no-DYNAMIC, estado en heap…). |

---

## Spike 08 — Sistema de build: target Emscripten en Premake
**Directorio:** `08-buildsystem-premake/` (informe principal en `SPIKE_BUILDSYSTEM.md`, raíz de `spikes/`)
**Fechas:** 2026-07-12
**Resultado:** GO — el binario headless generado por Premake clava los goldens (200/200 y 501/501)

Mata el modo de fallo estructural de los builds manuales (lista adivinada +
`|| true` + `ERROR_ON_UNDEFINED_SYMBOLS=0` = abort críptico en runtime,
bitácora spike 07 P2/P3): la opción `--emscripten` de
`build/premake/premake5.lua` + el módulo `emscripten5.lua` (rama
`wasm-port`) generan makefiles con la lista real de archivos y dependencias
por header, que se compilan con `emmake make`. Coexiste con los scripts
(que no se tocan); workspace y artefactos en `build-premake-wasm/`. La
generación nativa queda byte-idéntica (regla sagrada verificada por diff) y
la auditoría de listas encontró 172 archivos que el build manual no conocía
— incluido `HWDetect.cpp`, que llevaba fallando en silencio desde siempre.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_BUILDSYSTEM.md` | Informe principal: reconocimiento del Premake de 0 A.D. (proyectos, selección de plataforma, mecanismos stock reutilizables), punto de inyección elegido y descartados, comparación cuantificada script-vs-premake, verificación contra goldens, estado de los verdes, recomendación sobre los scripts y bloqueadores humanos. |
| `08-buildsystem-premake/BITACORA_PROBLEMAS.md` | 7 problemas en orden de aparición con causa raíz, fix y lección: `links` que parte los `.a` en `-L`/`-l`, el `-s` pelado del toolset gcc de beta7 (bisecado con workspace mínimo), `sigevent` incompleto bajo musl, el prototipo de `ogl_Init` de 3 args (y su secuela en el cuerpo), `<numbers>` dentro del guard de audio, y la falsa alarma del exit 1 por `grep -c` en cero. |
| `08-buildsystem-premake/GUIA_REPRODUCIBILIDAD.md` | Camino feliz con el porqué de cada paso y el problema que evita: baseline de verdes antes de tocar, generación con las opciones stock correctas (y por qué NO `--strip-binaries`), pre-flight del makefile, `emmake -k` en modo cosecha, smoke test antes de la verificación larga (archives caídos son silenciosos con `=0`), goldens 200+501, re-atestado de verdes, target visual con `-norender`, y el protocolo del byte-diff pristine-vs-modificado para tocar premake sin contaminar el oráculo. |

---

## Spike 10 — Terreno con texturas reales vía CRenderer (FreeType stubeado)
**Directorio:** `10-terreno-real-crenderer/` (informe principal en `SPIKE_TERRENO_REAL.md`, raíz de `spikes/`, + captura `SPIKE_TERRENO_REAL_terreno.png`)
**Fechas:** 2026-07-17
**Resultado:** GO — terreno multi-textura del bioma temperate con blending real en WebGL2, vía el CRenderer real

Dos niveles por encima del spike 07: se instancia el **CRenderer real**
(CFontManager satisfecho con stubs no-op de FreeType, `efreetype.cpp`) y el
terreno del replay determinista se renderiza por el pipeline completo
(CTerrainTextureManager → CTextureManager → CSceneRenderer/TerrainRenderer/
CPatchRData), con una Scene mínima que somete solo patches. Texturas: los
PNG fuente son pointers Git LFS; pull selectivo aprobado (16 difusas,
127 MB) y `.cached.dds` DXT1 pre-generados (`wasm-libs/gen_terrain_cache.sh`,
ImageMagick — el oráculo nativo no trae NVTT) servidos por el camino de
archive-cache del CCacheLoader. Simulación intacta: verify.sh 200/200 y
501/501, visual `-norender` 200/200. Parches 0021–0027 de la serie.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_TERRENO_REAL.md` | Informe principal: reconocimiento (FreeType/CFontManager, pipeline de texturas y NVTT, Git LFS, assets exactos), diseño de las fases B/C, resumen de las corridas, regresión y veredicto GO con reservas documentadas. |
| `10-terreno-real-crenderer/BITACORA_PROBLEMAS.md` | 8 problemas en orden de aparición con síntoma, causa raíz, fix y lección: el "build OK" con exit de `tail` y artefactos stale, el ftconfig biarch de Fedora, `FT_EXPORT_DEF`, `UNUSED()` sin PCH, el hook `gpuskinning` con deref de device nulo (y el método de stacks wasm con `--profiling-funcs` + dump-dom), la recursión infinita de `LoadAlphaMap` (bug latente upstream destapado por pointers LFS), `glMapBuffer` inexistente en WebGL (y por qué FULL_ES3 era un falso fix), y el oráculo nativo sin NVTT que forzó el encoder ImageMagick. |
| `10-terreno-real-crenderer/GUIA_REPRODUCIBILIDAD.md` | Camino feliz con el porqué de cada paso y el problema que evita: baseline de verdes, qué evita cada parche 0021–0027, las piezas del wrapper (shim ftconfig, overlay solo-XML, exclusión de efreetype en el build headless), workspace premake visual + regla del byte-diff, puerta `-norender` antes de píxeles, pull LFS selectivo con lista explícita (y por qué no un glob), `.cached.dds` por archive-cache (y por qué no loose cache ni PNGs), el `rm` del relink, el ruido esperado del log, y las puertas headless con el `rm` de los 3 objetos compartidos. |

---

## Spike 11 — Texto real por FreeType (puerto oficial de Emscripten)
**Directorio:** `11-texto-real-freetype/` (informe principal en `SPIKE_REAL_TEXT.md`, raíz de `spikes/`, + captura `SPIKE_REAL_TEXT.png`)
**Fechas:** 2026-07-18
**Resultado:** GO — texto real rasterizado por FreeType 2.13.3 (`-sUSE_FREETYPE=1`) sobre el terreno del spike 10

Los stubs `efreetype.cpp` salen del link visual y entra el puerto oficial de
FreeType de Emscripten (misma familia 2.13 del oráculo nativo). El pipeline
CFontManager/CFont → CTextRenderer → CCanvas2D dibuja cadenas reales con los
`.ttf` del mod base (overlay emitido antes del bundle: file_packager
deduplica por ruta y los .ttf reales ganan a los punteros LFS).
`LoadFont` sin icu bajo `OS_EMSCRIPTEN`; staging de arrays client-side en
buffers GL (WebGL2 no los admite — desbloquea todo el camino 2D). Parches
0028–0032 de la serie. Verify 200/200 y 501/501.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_REAL_TEXT.md` | Informe principal: reconocimiento del pipeline de fuentes, integración del puerto FreeType, fases, corridas y veredicto GO. |
| `11-texto-real-freetype/BITACORA_PROBLEMAS.md` | Problemas con síntoma, causa raíz, fix y lección (incluye la trampa `ar rcs` con miembros obsoletos y los client-side arrays). |
| `11-texto-real-freetype/GUIA_REPRODUCIBILIDAD.md` | Camino feliz del spike con el porqué de cada paso. |

---

## Spike 12 — Página GUI real (XML + JS init + render en WebGL2)
**Directorio:** `12-gui-real/` (informe principal en `SPIKE_GUI.md`, raíz de `spikes/`, + capturas `captura-msgbox{,-zoom}.png`)
**Fechas:** 2026-07-18 → 2026-07-21
**Resultado:** GO — `page_msgbox.xml` del mod base renderiza completa y correcta sobre el terreno real

El hallazgo de Fase A: `libgui.a` completo compila y linkea desde el spike
08 — el trabajo real era vivacidad de símbolos, assets y hosting. El entry
point visual crea `CGUIManager` + ScriptInterface "gui" y abre
`page_msgbox.xml` (XML + RelaxNG, estilos/sprites, `init()` de `msgbox.js`
en SpiderMonkey con initData clonado); `TickObjects` + `Draw(canvas)` por
frame; 16 texturas UI como `.cached.dds` DXT5 sin mipmaps
(`gen_ui_cache.sh`, pull LFS de 848 KiB con lista explícita). Dos fixes
portables candidatos a upstream (guards L10n inoperantes; `LocalizePath`
en draw-time) y el registro identidad de `Translate*` bajo
`OS_EMSCRIPTEN` (sin icu wasm, ningún miembro de L10n puede ser código
vivo). Parches 0033–0038 de la serie. Verify 200/200 y 501/501.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_GUI.md` | Informe principal: reconocimiento (estado real del subsistema, fan-in JSI, ciclo de vida de páginas, cierre de assets), plan B–D, resultado GO y mapa de lo que falta para el port GUI completo (§8). |
| `12-gui-real/BITACORA_PROBLEMAS.md` | 5 problemas: el guard inoperante de L10n (bug upstream por expansión de macro), las vtables icu por vivacidad post-GC de wasm-ld (`--why-extract` + experimento de control), el canal de observación que sobrevive al cuelgue (console mirror), el "cuelgue GL" que era un prompt de aserción interactivo, y el ScopedLinearAllocator no reentrante. |
| `12-gui-real/GUIA_REPRODUCIBILIDAD.md` | Camino feliz A–D: los 11 pasos del reconocimiento y el camino real de parches, cache UI, relink, diagnóstico por bisección (`-nogui`/`-noguidraw`/`Debugger.pause`) y puertas de regresión. |

---

## Spike 13 — Input: el botón OK responde al click
**Directorio:** `13-input/` (informe principal en `SPIKE_INPUT.md`, raíz de `spikes/`, + capturas `spike13-*.png`)
**Fechas:** 2026-07-21
**Resultado:** GO — hover, click y callback JS del mod funcionando en el navegador

El clic del navegador recorre la cadena nativa completa: port SDL2 de
Emscripten → `in_dispatch_event` → `gui_handler` → `CGUIManager` →
hit-test de `CGUI` → `IGUIButtonBehavior` → `onPress` del mod (el
`resolve` que cierra la página). Solo `gui_handler` se registra de la
pila nativa; el despacho se guarda con `GetPageCount() != 0` porque
`CGUIManager::top()` aserta con la pila vacía — anticipado en Fase A por
inspección (es artefacto del spike, no bug upstream: en nativo el motor
se apaga al cerrarse la página raíz). El hover (`sprite_over` con
`add_color`, primera vez renderizado en el port) y el click se
verificaron con CDP (`Input.dispatchMouseEvent`) al primer intento.
Probes JS one-shot envuelven `onPress` sin tocar ficheros del mod.
Parche 0039 de la serie. Verify 200/200 y 501/501.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_INPUT.md` | Informe principal: la traza completa del pipeline de input con file:line (§1), análisis de globals/singletons (§4), riesgos (§5, incluido el ENSURE de `top()`), lo conectado (§6), evidencia hover/click (§7), regresión (§8) y el mapa de lo que falta para comandos de simulación (§10). |
| `13-input/BITACORA_PROBLEMAS.md` | El análisis bug-vs-artefacto del ENSURE de `top()`, los riesgos de Fase A que no se materializaron (con verificación), y el único problema real (include de `CGUI.h`). |
| `13-input/GUIA_REPRODUCIBILIDAD.md` | Camino feliz A–E con comandos: las tres decisiones de Fase A que evitaron los problemas (press en mouse-down, guard de `top()`, probes tras el primer tick), build, arnés CDP (driver íntegro en apéndice), medición del hover con ImageMagick y puertas de regresión. |
| `13-input/spike13-{before,hover,after}.png` + `spike13-{before,hover}-btn.png` | Capturas: msgbox antes, con hover (recortes ampliados del botón: el `add_color` es visible, RMSE 12.3%), y tras el click (página cerrada, replay siguiendo). |

---

## Spike 14 — ICU en wasm y traducción real del GUI
**Directorio:** `14-icu-l10n/` (informe principal en `SPIKE_ICU.md`, raíz de `spikes/`, + capturas `spike14-*.png`)
**Fechas:** 2026-08-05
**Resultado:** GO — el botón del msgbox dice «Aceptar» por la cadena de traducción real del motor

Cae el bloqueador nº 1 que el Spike 12 (§8) señaló para el GUI del mod
public. El build visual enlaza el **port oficial de ICU** (`-sUSE_ICU=1` →
icu4c 68.2; el oráculo nativo usa 74.2, sin incompatibilidad de API) tras
corregir el bug de caché parcial del port en emsdk 4.0.10 (PR upstream
#27019). Entra `CONFIG2_ICU` al estilo de la casa —el eje ya no es
`OS_EMSCRIPTEN`, porque visual y headless son ambos Emscripten y solo uno
tiene icu— y los tres guards del spike GUI pasan a `#if !CONFIG2_ICU`.
`L10n` se construye de verdad en el entry point visual (orden obligatorio:
MountMods → ConfigDB → L10n → renderer) y `msgbox.js` toma su fallback
`translate("OK")`: con un `.po` sintético en el overlay, el botón sale
traducido. Reserva medida, no supuesta: el port trae `stubdata`, así que
`GetAllLocales()` devuelve 0, los nombres de idioma salen como códigos, el
formateo de fechas da `-` y `FormatDecimalNumberIntoString` **mata el
módulo** (deref sin comprobar status, `L10n.cpp:496-499`). Parches
0041–0044. Verify 200/200 y 501/501; generación nativa byte-idéntica.

### Documentos
| Archivo | Contenido |
|---|---|
| `SPIKE_ICU.md` | Informe principal: qué de ICU necesita datos y qué no (§1), el port y su fix (§2), `CONFIG2_ICU` y la trampa `-I`/`-isystem` de los namespaces versionados (§3), el orden de inicialización de L10n (§4), el A/B de traducción (§5), lo que el `stubdata` no da, medido (§6), regresión (§7) y el mapa de datos ICU para el siguiente spike (§9). |
| `14-icu-l10n/BITACORA_PROBLEMAS.md` | 5 problemas: el bug de caché parcial del port (reproducido a propósito para no documentar un fix no visto fallar), `icu_74` vs `icu_68` por categoría de include, el null-deref del formateo de números, el control A/B que traducía igual (y por qué eso resultó ser la mejor evidencia), y el `pkill -f` que se mata a sí mismo. |
| `14-icu-l10n/GUIA_REPRODUCIBILIDAD.md` | Camino feliz A–E: las tres preguntas del reconocimiento que fijan el diseño, el port y la verificación de su fix, la tabla de parches con su porqué, el borrado de objetos guiado por los `.d`, el arnés de tres HTML (y por qué el control debe fijar el locale), y las puertas de regresión con el protocolo sagrado del byte-diff. |
| `14-icu-l10n/spike14-{es,en}.png` + `spike14-{es,en}-btn.png` | Capturas del A/B en el mismo binario: `-locale=es` → «Aceptar», `-locale=en_US` → «OK». |
| `14-icu-l10n/cdp-l10n.mjs` | Driver CDP del spike (espera los logs del motor, recorta el botón). |

---

## Spike 15 — datos ICU reales y filtrados en el navegador

**Directorio:** `15-icu-data/` (informe principal en
`SPIKE_ICU_DATA.md`, raíz de `spikes/`)

**Fecha:** 2026-08-06

**Resultado:** GO — locales, nombres, fechas y números funcionan con datos
ICU reales; el paquete pesa 1.338.016 bytes y el módulo no aborta

Se cierra la reserva del Spike 14. `FormatDecimalNumberIntoString` valida
ahora el resultado fallable de ICU y tiene fallback portable; un generador
reproducible construye `icupkg` nativo desde la misma fuente ICU 68.2 del
port y filtra el dataset completo de 28.566.176 bytes mediante una lista de
31 recursos. El entry point visual registra el paquete alineado con
`udata_setCommonData` antes de crear L10n. Chrome verificó 783 locales,
nombres localizados, patrón explícito, cuatro estilos de fecha/hora,
decimal `1.234,5`, caption «Aceptar» y primer frame. Parches 0045–0047;
regresión 200/200 y 501/501.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_ICU_DATA.md` | Informe principal: baseline, control con 28 MiB, defensa portable, filtro de 1,3 MiB, integración, evidencia y veredicto. |
| `15-icu-data/GUIA_REPRODUCIBILIDAD.md` | Camino feliz: generar, relinkear, probar en Chrome y ejecutar ambas puertas headless. |
| `15-icu-data/BITACORA_PROBLEMAS.md` | Ocho problemas y sus causas: null-deref, tamaño, dependencias `curr/`/`zone/`, vida útil/alineación, ZIP CRLF, sufijo `.dat` y workspace correcto. |
| `wasm-libs/icu-data-files.txt` | Allowlist versionada de los 31 recursos del paquete. |
| `wasm-libs/gen_icu_data.sh` | Generador reproducible; el `.dat` resultante y su build host son artefactos ignorados. |

---

## Spike 16 — El menú principal del mod `public` en el navegador

**Directorio:** `16-menu-principal/` (informe principal en
`SPIKE_MENU_PRINCIPAL.md`, raíz de `spikes/`)

**Fecha:** 2026-08-08

**Resultado:** GO — `page_pregame.xml` del mod `public` se dibuja con arte
real, responde al ratón, y abre y cierra `page_credits.xml` como página
hija

El GUI sale del mod base. `-pregame` abre el menú principal real: módulo
ES resuelto por el ModuleLoader del `GUIManager`, scripts de
`gui/common/`, y `GuiScriptingInit` registrando la superficie JSI del
motor (46 funciones `Engine.*` distintas en el árbol; las 22 unidades de
`ScriptFunctions.cpp` ya enlazaban desde el spike 08 — el riesgo estimado
era alto y resultó nulo). La configuración deja de construirse a mano:
se monta `config/` y se llama `CONFIG_Init`, el primer trozo del flujo
real de arranque que **sustituye** código del arnés en vez de añadirse.
El msgbox sigue siendo el defecto, así que las guías de los spikes 12–15
valen sin cambios (verificado: `caption = 'Aceptar'`). Assets: 25
texturas por pull selectivo (26,2 MB) → 28 `.cached.dds` con mipmaps;
la lista buena sale de ejecutar el motor, no de leer los `sprites.xml`
(declaran 83, dibuja 28) y hay que ejercitar el hover para verla entera.
De los 45 símbolos que el link deja sin resolver, tres no eran
bibliotecas ausentes sino el contrato de `main.cpp` que el entry point
sustituye (`QuitEngine`/`IsQuitRequested`/`RestartEngine`, parche 0051);
los otros 42 (`curl`/`enet`/`sodium`) quedan como deuda documentada.
Parches 0048–0052. Verify 200/200 y 501/501.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_MENU_PRINCIPAL.md` | Informe principal: reconocimiento (§2, las cuatro preguntas y por qué tres salieron mejor de lo esperado), los parches, assets y degradación medida, evidencia, regresión, los dos casos de símbolos sin resolver (§7) y mapa de lo que falta. |
| `16-menu-principal/GUIA_REPRODUCIBILIDAD.md` | Camino feliz A–F con comandos: baseline, assets, pull LFS explícito, caché con mipmaps, receta exacta de Chrome y las puertas (incluida la del msgbox, que es la que sí podía romperse). |
| `16-menu-principal/BITACORA_PROBLEMAS.md` | 8 problemas: el pin de `Math.random` anulado por el ciclo de vida síncrono de `SwitchPage`, el contexto EGL roto por flags de Chrome inventados, el `pkill -f` autocoincidente (dos veces), el cwd persistente, el cierre estático de texturas que no es el real, los 45 símbolos indefinidos que resultaron ser dos problemas distintos, el `Terms_and_Conditions.txt` ausente y el tooltip congelado (artefacto de un arnés que no mueve el ratón: `TickObjects` tickea todas las páginas pero `HandleEvent` solo alimenta a `top()`). Con la lista de lo que se esperaba que fallara y no falló. |
| `16-menu-principal/spike16-{menu,hover,hover-item,credits,cerrada,tooltip-resuelto}.png` | El menú con arte real, el hover con su tooltip, el recorte del sprite dorado, la página de créditos abierta encima, el menú tras cerrarla y el frame siguiente a mover el ratón. Las cuatro corridas de evidencia salieron con los cuatro biomas distintos. |
| `16-menu-principal/spike16-sin-texturas.png` | El mismo menú antes del pull LFS: maquetado correcto, todo magenta. |
| `16-menu-principal/cdp-pregame.mjs` | Driver CDP del spike (hover, click, log de la pila y volcado de texturas ausentes). |
| `wasm-libs/gen_pregame_assets.sh` | Copia el árbol GUI del public y `default.cfg` al overlay; falla si el árbol de includes está incompleto. |
| `wasm-libs/gen_pregame_cache.sh` | Genera las 28 `.cached.dds` (DXT5 con mipmaps) desde los PNG del pull selectivo. |

---

## Spike 17 — El motor arranca solo

**Directorio:** `17-arranque-real/` (informe principal en
`SPIKE_ARRANQUE_REAL.md`, raíz de `spikes/`)

**Fecha:** 2026-08-08

**Resultado:** GO — sin argumentos, el módulo llega al menú principal por
`InitVfs` → `Init` → `InitGraphics` → `InitPs`, el camino del motor, sin
simulación ninguna. El replay pasa a `-replay`.

### Objetivo

Que el visual arranque por el arranque real del motor en vez de por las
986 líneas del arnés, que hacían a mano lo que `GameSetup.cpp` hace de
verdad. El síntoma de que aquello era un arnés y no un arranque: el menú
principal **solo existía porque el replay arrancaba** — `InitGuiPage()`
se llamaba desde `ReplayStartGame()`, así que el navegador necesitaba un
`commands.txt` para mostrar un menú.

### Resumen

El inventario previo cambió la evaluación del riesgo: `GameSetup.o` ya
estaba enlazado (el arnés usaba `MountMods` y `EarlyInit`), así que
llamar a `Init()` **no añadía símbolos al enlace, solo los ejecutaba**.
El riesgo no era de enlace sino de ejecución, y se concretó en cinco
puntos que se guardaron con `OS_EMSCRIPTEN`: `CNetHost` (enet), curl +
`UserReport`, el HTTP del profiler (cpp-httplib, alcanzable por
`profiler2.autoenable`: trampa, no código muerto), `RunHardwareDetection`
(`HWDetect.cpp` no se compila en wasm32) y `game_view_handler`
(desreferencia `g_Game->GetView()` sin comprobarlo). El binario final
vuelve a tener exactamente **42 símbolos sin resolver**, los mismos de
antes.

El hallazgo de fondo fue otro: **el guard de `CGameView` dejó de guardar
en silencio**. Dependía de que `g_VideoMode.GetBackendDevice()` fuera
nulo, cosa cierta solo mientras el entry point creaba el device a
espaldas de `CVideoMode`; con el `InitGraphics` real ese puntero pasó a
ser válido, se construyó `CGameView` y la simulación empezó a cargar
actores. Ahora es explícito (`m_GameView(nullptr)`).

Como `InitPs` pasa `isStartup`, el mod abre `page_splashscreen.xml` en el
primer tick: la primera página hija del arranque la pide el mod, no el
arnés — y por eso se empaquetó (3 ficheros, ninguna textura nueva salvo
5 iconos por pull selectivo). El arnés pasa de 986 a 909 líneas; lo que
desapareció es todo el arranque duplicado (`InitBackendDevice`,
`InitGuiPage`, `InitL10n`, el montaje VFS a mano), y lo que queda escrito
a mano es lo que el motor no puede hacer sin `CGameView`: recorrer
`commands.txt`, `LiteScene` y un `RenderFrame` propio.

Parches 0053–0056. Verify 200/200 y 501/501.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_ARRANQUE_REAL.md` | Informe principal: el inventario bloque a bloque de `Init`/`InitGraphics` (§2), los parches, el guard que dejó de guardar (§4), evidencia de los cuatro modos y las cinco reservas. |
| `17-arranque-real/GUIA_REPRODUCIBILIDAD.md` | Camino feliz A–H: prerrequisitos, assets, pull LFS explícito, build con sus dos trampas de incrementalidad, receta exacta de Chrome, los otros tres modos y la regresión. |
| `17-arranque-real/BITACORA_PROBLEMAS.md` | 6 problemas: el guard de `CGameView` que dejó de guardar, el splash sin empaquetar, la ventana a 1026x770 por el borde CSS del canvas, el cursor sin decodificar, y el `pkill` autocoincidente y el cwd persistente otra vez. Con la lista de lo que se esperaba que fallara y no falló. |
| `17-arranque-real/spike17-{splash,menu,hover,child,closed}.png` | El splash que abre el mod, el menú tras cerrarlo, el hover, `page_credits.xml` encima y el menú operativo de nuevo. |
| `17-arranque-real/cdp-arranque.mjs` | Driver CDP del arranque (splash, hover, click, pila y texturas ausentes). |
| `17-arranque-real/cdp-replay.mjs` | Driver CDP del modo `-replay`. |

---

## Spike 18 — Persistencia del usuario con IDBFS

**Directorio:** `18-persistencia/` (informe principal en
`SPIKE_PERSISTENCIA.md`, raíz de `spikes/`)

**Fecha:** 2026-08-12

**Resultado:** GO — `user.cfg` y `saves/` sobreviven a una recarga; la
restauración termina antes de `main()` y la ausencia de IndexedDB degrada a
MEMFS sin impedir el arranque

El target visual enlaza IDBFS explícitamente e inyecta un hook `preRun` que
monta con `autoPersist` las dos raíces XDG no regenerables:
`/home/web_user/.config/0ad` y `/home/web_user/.local/share/0ad`. Una run
dependency retiene el motor durante `FS.syncfs(true)`, por lo que `Init()` lee
el `user.cfg` restaurado desde su primer acceso; caché y logs permanecen
efímeros. Chrome verificó el ciclo real del mod (desmarcar el splash →
`ConfigDB_SaveChanges` → IndexedDB → reload sin splash), un archivo probe en
`saves/` y el fail-open con IndexedDB forzadamente ausente. El visual en Node
conserva 200 hashes, la generación nativa es byte-idéntica y las puertas
headless quedan 200/200 y 501/501. Parches 0057–0058.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_PERSISTENCIA.md` | Informe principal: hipótesis, selección de rutas, orden asíncrono, implementación, evidencia, regresión y reservas. |
| `18-persistencia/GUIA_REPRODUCIBILIDAD.md` | Camino feliz: byte-diff nativo, generación/link, Chrome, driver y tres puertas. |
| `18-persistencia/BITACORA_PROBLEMAS.md` | Cinco problemas: biblioteca IDBFS explícita, falso rojo del splash, `outpath`, caché restringida y smoke tests que no probaban hashes. |
| `18-persistencia/cdp-persistencia.mjs` | Driver CDP: primera carga, lectura directa de IndexedDB, reload, validación MEMFS y fallback sin IndexedDB. |
| `18-persistencia/spike18-{primera-carga,splash-desmarcado,recarga-persistida}.png` | Evidencia visual del antes, la acción guardada y la recarga sin splash. |

---

## Spike 19 — Idioma y opciones persistentes desde el menú

**Directorio:** `19-idioma-opciones/` (informe principal en
`SPIKE_IDIOMA_OPCIONES.md`, raíz de `spikes/`)

**Fecha:** 2026-08-12

**Resultado:** GO — `page_locale.xml` y `page_options.xml` funcionan desde el
menú; `locale = "es"` y `playername.singleplayer = "Jugador WASM"` sobreviven
en IndexedDB y el siguiente `Init()` arranca en español

Sin tocar el motor, el spike une las capacidades de los cuatro anteriores:
menú/input real, ICU/L10n con datos, ConfigDB e IDBFS. Un generador copia el
cierre de las dos páginas y sus hijas; el único arte nuevo son dos caches DDS
para la flecha del dropdown y el separador de Opciones, obtenidos con un pull
LFS explícito de dos archivos. El driver CDP no invoca callbacks internos:
escribe y pulsa mediante la cadena DOM → SDL2 → GUI → JS del mod, comprueba el
`user.cfg` directamente en IndexedDB, navega sin el override inicial
`-locale=en_US` y observa `Init() done (locale 'es', 1 dictionary loaded)`.
Después reabre Opciones: título/etiqueta/botones salen traducidos y el nombre
restaurado sigue visible. No hubo parche 0059: la serie interna permanece en
58 commits. Visual Node 200/200 y puertas headless 200/200 + 501/501.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_IDIOMA_OPCIONES.md` | Informe principal: hipótesis, cierre, oráculos, flujo de input/persistencia, evidencia, regresión y reservas. |
| `19-idioma-opciones/GUIA_REPRODUCIBILIDAD.md` | Camino feliz: assets, pull LFS selectivo, relink, Chrome, driver y tres puertas. |
| `19-idioma-opciones/BITACORA_PROBLEMAS.md` | Cinco problemas: procedencia de colormixer, punteros LFS, caché de Emscripten, falso rojo del splash y evidencia de arranque sin override. |
| `19-idioma-opciones/cdp-spike19.mjs` | Puerta end-to-end: input real, lectura de IndexedDB, nueva navegación, lectura de MEMFS y capturas. |
| `19-idioma-opciones/spike19-*.png` | Edición/guardado de la opción, selector de idioma y opción restaurada con traducción visible. |
| `wasm-libs/gen_settings_assets.sh` | Cierre idempotente de las páginas y guardia del colormixer aportado por el mod base. |

---

## Spike 20 — Arquitectura de assets: HTTP, caché y carga tardía

**Directorio:** `20-arquitectura-assets/` (informe principal en
`SPIKE_ARQUITECTURA_ASSETS.md`, raíz de `spikes/`)

**Fechas:** 2026-08-13 a 2026-08-18

**Resultado:** GO — el visual ya no produce `.data`; el menú trae 223 archivos
(5,28 MiB), Cache Storage deja la segunda visita sin red de assets, un grupo
descargado tras `main()` aparece en el VFS y el perfil replay completa 200/200
en Chrome y Node

La fase A midió el problema: el menú leía 16,35 MB de un bundle de 91,15 MB y
hacía 9.058 `stat` frente a 330 lecturas completas. La fase B validó el modelo
prefetch → MEMFS con un prototipo. La fase C lo llevó a Premake, convirtió los
manifiestos medidos en un índice reproducible por escenas, añadió revisión
SHA-256 y expuso `RepopulateDirectory` al loader visual. El headless conserva
su bundle congelado. Generación nativa byte-idéntica; puertas 200/200 y
501/501. Parches 0059–0060.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_ARQUITECTURA_ASSETS.md` | Informe final de las tres fases, arquitectura, medidas, veredicto y reservas. |
| `20-arquitectura-assets/FASE_A_MANIFIESTO.md` | Traza de lecturas/metadatos y decisión de arquitectura. |
| `20-arquitectura-assets/FASE_B_HTTP.md` | Prototipo HTTP y medidas frente al bundle. |
| `20-arquitectura-assets/FASE_C_INTEGRACION.md` | Integración en Premake, grupos tardíos, Node y cierre de la serie. |
| `20-arquitectura-assets/GUIA_REPRODUCIBILIDAD.md` | Camino feliz completo: índice, build, Node, Chrome/CDP y goldens. |
| `20-arquitectura-assets/BITACORA_PROBLEMAS.md` | Diez problemas con síntoma, causa, solución y lección. |
| `20-arquitectura-assets/gen_assets_http.py` | Generador reproducible del árbol servido y del índice por escenas. |
| `20-arquitectura-assets/cdp-fase-c.mjs` | Puerta E2E: menú, carga tardía/VFS, caché y replay 200/200. |
| `20-arquitectura-assets/spike20c-evidence.json` | Medidas y probes crudos de la corrida de cierre. |

---

## Spike 21 — `CGameView` y primer actor real

**Directorio:** `21-cgameview-actor/` (informe principal en
`SPIKE_CGAMEVIEW_ACTOR.md`, raíz de `spikes/`)

**Fecha:** 2026-08-19

**Resultado:** GO — el visual crea `CGameView`/`ObjectManager` de forma
explícita, elimina `LiteScene` y dibuja un pasto Gaia 3D por la escena real;
navegador 200/200 y ambos replays visual/headless 200/200 + 501/501

`CGame` añade un constructor con device explícito: el default Emscripten
permanece headless-safe y solo `main_wasm_visual.cpp` opta por la vista. El
frame delega `BeginFrame`/`Prepare`/`Render` a `CGameView`, usa su cámara y
enfoca una entidad reproducible. El primer actor cierra dos PMD, tres DDS,
actor/material/grammar y el shader transparente en un grupo HTTP de 13
archivos (0,04 MiB). La captura final muestra el modelo sobre el terreno; el
JSON registra revisión, posición, cero errores del cierre y 200/200. Parches
0061–0062.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_CGAMEVIEW_ACTOR.md` | Diseño, cierre de assets, evidencia, regresión, veredicto y siguiente corte. |
| `21-cgameview-actor/GUIA_REPRODUCIBILIDAD.md` | Pull LFS exacto, generación PMD/DDS, índice, builds y cinco puertas. |
| `21-cgameview-actor/BITACORA_PROBLEMAS.md` | Nueve problemas: frustum, shaders, barrera de captura, LOS, segundo replay, memoria e higiene de objetos. |
| `21-cgameview-actor/cdp-spike21.mjs` | Puerta Chrome que exige actor/CGameView, captura al turno 50 y termina 200/200. |
| `21-cgameview-actor/spike21-actor.png` | Evidencia visible del pasto 3D enfocado por la cámara real. |
| `21-cgameview-actor/spike21-evidence.json` | Revisión del índice, posición del entity, assets y resultado del replay. |
| `wasm-libs/gen_actor_assets.sh` | Generador idempotente del cierre PMD/DDS/shader. |

---

## Spike 22 — Cámara humana y frame nativo

**Directorio:** `22-camera-frame/` (informe principal en
`SPIKE_CAMARA_FRAME.md`, raíz de `spikes/`)

**Fecha:** 2026-08-19

**Resultado:** GO — rueda y drag central recorren DOM/CDP → SDL2 → dispatcher
→ hotkeys → `game_view_handler`, modifican la cámara real y el frame visual se
presenta mediante `g_Renderer.RenderFrame(true)`; navegador 200/200 y cuatro
puertas Node verdes

`game_view_handler` vuelve a registrarse en Emscripten, pero ahora comprueba
la capacidad en uso (`g_Game`, partida, vista y cinema) en vez de confundirla
con plataforma. `gui_handler` pasa eventos con manager/pila ausentes, así que
el entry puede despachar la cola completa. La copia manual de swap chain,
escena, canvas y presentación desaparece; `CGameView::Update` recibe tiempo
real acotado y la cámara inicial entra por su controller. El probe solo
observa. La puerta Chrome midió zoom +32, paneo horizontal de pivote 27,174 y
cerró 200/200. Parches 0064–0067.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_CAMARA_FRAME.md` | Diseño, seguridad, convergencia del frame, evidencia, regresión y frontera posterior. |
| `22-camera-frame/GUIA_REPRODUCIBILIDAD.md` | Builds, cuatro puertas Node, Chrome/CDP y oráculos finales. |
| `22-camera-frame/BITACORA_PROBLEMAS.md` | Siete problemas: guards por capacidad, GUI vacía, copia de frame, controller, coordenadas CDP, agua y build incremental. |
| `22-camera-frame/cdp-spike22.mjs` | Driver que genera eventos de ratón, exige SDL/hotkeys, mide cámara y termina el replay. |
| `22-camera-frame/spike22-{before,zoom,pan}.png` | Evidencia visual antes, tras rueda y tras drag central. |
| `22-camera-frame/spike22-evidence.json` | Eventos crudos, estados numéricos, assets, actor y resultado 200/200. |

---

## Spike 23 — Comando humano reproducible

**Directorio:** `23-human-command/` (informe principal en
`SPIKE_COMANDO_HUMANO.md`, raíz de `spikes/`)

**Fecha:** 2026-08-25

**Resultado:** GO con reserva — un clic derecho real cruza DOM/CDP → SDL2 →
handler nativo → `ICmpCommandQueue` → `CLocalTurnManager`, se asigna con
`CurrentTurn == 50` a la ejecución 51, mueve una unidad y queda grabado una
sola vez. El replay independiente reproduce 60/60 en WASM y nativo; los
goldens 200/501 y la cámara siguen verdes.

El modo opt-in `-command-probe` usa los atributos Mainland ya cubiertos por
los oráculos, selecciona una entidad móvil del jugador 1 y congela el avance
en una barrera de turno estable. El píxel del clic se proyecta a terreno y se
cuantiza a 1/16 antes de cruzar la frontera sincronizada. `CReplayLogger`
graba el comando y un hash full por turno. La selección todavía vive en el
probe y el actor de la unidad no está en el perfil; `page_session.xml` y el
catálogo visual quedan fuera de alcance. Parches 0068–0070.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_COMANDO_HUMANO.md` | Contrato de turnos, implementación, evidencia, regresión, reserva y veredicto. |
| `23-human-command/GUIA_REPRODUCIBILIDAD.md` | Builds, Chrome/CDP, replay nativo/WASM, tres oráculos y troubleshooting. |
| `23-human-command/BITACORA_PROBLEMAS.md` | Ocho problemas, incluidas las variantes de IA y el baseline causal del movimiento. |
| `23-human-command/cdp-spike23.mjs` | Gate E2E: barrera 50, clic real, movimiento, extracción MEMFS y validación estructural. |
| `23-human-command/spike23-commands.txt` | Replay independiente: 60 turnos/hashes y exactamente un comando en el bloque 50. |
| `23-human-command/spike23-evidence.json` | Entidad, coordenadas, logs de turno/movimiento, SHA-256 y conteos. |
| `23-human-command/spike23-{before,after}.png` | Terreno antes del gesto y último frame tras ejecutar la orden. |

---

## Spike 24A — Unidad visible y animada

**Directorio:** `24-unidad-animada/` (informe principal en
`SPIKE_UNIDAD_ANIMADA.md`, raíz de `spikes/`)

**Fecha:** 2026-08-28

**Resultado:** GO para 24A — la misma entidad 151 del comando humano carga el
actor `units/iberians/citizen_female.xml`, el modelo skinned `f_dress.dae` de
46 huesos y los PSA reales de idle, walk, trabajo y transporte ejercitados en
los 60 turnos. El grupo HTTP explícito contiene 61 archivos / 1.168.081 bytes.

El generador resuelve 16 objetos LFS medidos y usa el archive builder nativo
para producir cuatro PMD y nueve PSA, además de DDS, variantes, materiales y
shader. El gate Chrome observa `idle`/`walk` esqueléticos, movimiento y cero
errores de ese cierre; luego exige comando y 60 hashes byte por byte iguales
al Spike 23. Visual y headless terminan 60/200/501, y la cámara Chrome sigue
verde. Otras entidades/props continúan fuera del perfil y la selección de
sesión queda para 24B. Parche 0071.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_UNIDAD_ANIMADA.md` | Entidad, cierre medido, animaciones, evidencia, regresión, frontera y siguiente corte. |
| `24-unidad-animada/GUIA_REPRODUCIBILIDAD.md` | Pull LFS exacto, generación PMD/PSA/DDS, índice, build y siete puertas. |
| `24-unidad-animada/BITACORA_PROBLEMAS.md` | Nueve problemas: LFS, variantes recursivas, cabeza, carry, cámara, coordenadas y filtros. |
| `24-unidad-animada/cdp-spike24a.mjs` | Gate E2E contra actor/esqueleto/animaciones y el oráculo exacto del Spike 23. |
| `24-unidad-animada/spike24a-{idle,walk}.png` | Unidad ibera texturizada en dos estados/posiciones del recorrido. |
| `24-unidad-animada/spike24a-evidence.json` | Grupo HTTP, modelo/huesos, clips, gesto, movimiento y equivalencia de hashes. |
| `wasm-libs/gen_unit_151_assets.sh` | Generador idempotente del cierre visual 151. |

---

## Spike 24B — Selección de sesión

**Directorio:** `24b-seleccion-sesion/` (informe principal en
`SPIKE_SELECCION_SESION.md`, raíz de `spikes/`)

**Fecha:** 2026-09-05

**Resultado:** GO — `page_session.xml` del mod `public` abre sobre la sesión
viva del command probe, un clic izquierdo selecciona la entidad 151 por
`Engine.PickEntityAtPoint`/`g_Selection` y un clic derecho publica la orden por
`unit_actions.js` → `Engine.PostNetworkCommand`. Con `-session-gui` el handler
nativo del Spike 23 no se registra: C++ deja de elegir la entidad ordenada y la
reserva de preselección queda retirada.

La orden grabada trae `"formation":"special/formations/box"` (el default del
mod) y no el marcador que construía el arnés. Los **50 hashes anteriores a la
orden son byte a byte los del Spike 23**: la GUI de sesión abierta, con sus
scripts corriendo y una unidad seleccionada, no perturba la simulación. El
replay nuevo se reproduce 60/60 en el binario nativo x86_64, en WASM headless y
en el WASM visual; los dos goldens siguen 200/200 y 501/501. El grupo HTTP
`session-gui` tiene 198 archivos / 647.358 bytes en su propio perfil `session`.
Parches 0072–0074, uno de ellos portable sin guard (`%hs` en `CLogger` y
`ProfileViewer`).

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_SELECCION_SESION.md` | Quién decide cada parte, la orden del mod, inercia de la GUI, cierre medido, puertas y reservas. |
| `24b-seleccion-sesion/GUIA_REPRODUCIBILIDAD.md` | Pull LFS de tres máscaras, overlay, índice, build, gate Chrome y las siete puertas de replay. |
| `24b-seleccion-sesion/BITACORA_PROBLEMAS.md` | Ocho problemas: `Engine` inmutable, máscara de ratón, aserción del minimapa, `%hs`, píxel real y desfase CDP/SDL. |
| `24b-seleccion-sesion/cdp-spike24b.mjs` | Gate E2E: calibra el mapeo CDP→SDL, selecciona por gesto, ordena y valida replay y hashes. |
| `24b-seleccion-sesion/spike24b-commands.txt` | Cuarto oráculo: 60 turnos/hashes y un comando nacido en la GUI de sesión. |
| `24b-seleccion-sesion/spike24b-evidence.json` | Grupo HTTP, gesto, comando del mod, movimiento y equivalencia de los 50 primeros hashes. |
| `24b-seleccion-sesion/spike24b-{session,selected,walk}.png` | Sesión abierta, unidad seleccionada y unidad en movimiento. |
| `wasm-libs/gen_session_assets.sh` | Cierre de texto de la página de sesión en el overlay visual. |
| `wasm-libs/gen_session_cache.sh` | DDS de las tres máscaras de ratón del minimapa. |

---

## Spike 25 — Partida desde «Single-player»

**Directorio:** `25-partida-single-player/` (informe principal en
`SPIKE_PARTIDA_SINGLE_PLAYER.md`, raíz de `spikes/`)

**Fecha:** 2026-09-05

**Resultado:** GO — la partida se inicia desde el menú principal real:
«Single-player» → «Matches» abre `page_gamesetup.xml` del mod, «Start Game!»
llama a `Engine.StartGame`, el motor drena `PS::Loader` y `loading.js` entrega
`page_session.xml`. La sesión resultante corre en tiempo real, la unidad 151 se
selecciona con un clic y se ordena por `unit_actions.js`. Punto 1 del «mínimo
jugable» cerrado.

La fase A midió el cierre antes de escribir código: **409 ficheros / 387.477
bytes**, 0,6× en bytes el grupo `session-gui`, sin un solo objeto LFS nuevo.
Escaramuzas (66 MiB) y escenarios (26 MiB) quedan fuera. Como el tipo de mapa
por defecto del mod es «skirmish» y su catálogo está fuera, la partida arranca
configurada por `config/matchsettings.json`, derivado de la cabecera `start` del
golden Mainland: la partida del menú son los ajustes del oráculo. Parches
0075–0078, uno de ellos un guard `OS_EMSCRIPTEN` que había dejado de guardar
(`GetDefaultGameViewDevice`). Los cuatro oráculos siguen 200/501/60/60.

**Seguimiento del 27 de noviembre de 2026.** Se corrigió el empaquetado de
filtros de construcción y bajas del perfil `gamesetup`. En Mainland Tiny con
semilla 42, la Etxe se completó y Petra registró la baja de un espadachín
íbero que desapareció de la simulación. Quedaron reservas de arte que
impiden ver la casa e identificar al espadachín por su modelo.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_PARTIDA_SINGLE_PLAYER.md` | Medición de la fase A, los tres parches, evidencia, regresión, reservas y qué queda del mínimo jugable. |
| `25-partida-single-player/GUIA_REPRODUCIBILIDAD.md` | Medición, overlay, índice, build, gate Chrome, regresiones y troubleshooting. |
| `25-partida-single-player/BITACORA_PROBLEMAS.md` | Problemas del arranque y seguimiento de los filtros de construcción y bajas. |
| `25-partida-single-player/mide_cierre_gamesetup.py` | Medición reproducible del cierre declarado contra `asset-index.json`. |
| `25-partida-single-player/cdp-fase-a.mjs` | Reconocimiento: confirma que el gesto del menú llega a pedir la página. |
| `25-partida-single-player/cdp-spike25.mjs` | Gate E2E: menú → gamesetup → partida → selección → orden. |
| `25-partida-single-player/spike25-evidence.json` | Ajustes de la partida, entidad, píxeles, selección y orden del mod. |
| `25-partida-single-player/spike25-construccion-bajas.json` | Estado del VFS antes de iniciar, construcción y baja antes y después, y contadores verificados. |
| `25-partida-single-player/spike25-{menu,gamesetup,session,selected,ordered}.png` | Los cinco estados del camino. |
| `wasm-libs/gen_gamesetup_assets.sh` | Cierre de texto del camino menú→partida y los ajustes de arranque. |

---

## Spike 26 — Puertas fiables y cierre de partida

**Directorio:** `26-puertas-y-cierre/` (informe principal en
`SPIKE_CIERRE_PARTIDA.md`, raíz de `spikes/`)

**Fecha:** 2026-09-05

**Resultado:** GO — una partida se inicia desde el menú, se juega, se cierra por
el menú del mod («Exit» → confirmación → `Engine.EndGame`), muestra su resumen,
vuelve al menú principal y otra partida arranca detrás y es jugable. Punto 4 del
«mínimo jugable» cerrado salvo guardar/cargar, que quedó fuera del alcance a
propósito. Los cuatro oráculos siguen 200/501/60/60 y las cuatro puertas
visuales verdes.

Dos tramos. La **fase 0** devolvió la confianza a las tres puertas visuales:
la del 24B llevaba fallando desde antes del spike 25 y las otras dos pasaban
por suerte. El diagnóstico heredado —el canvas se movía entre la calibración y
el clic de la orden, y el port SDL2 usaba una posición cacheada— era una
inferencia, así que se instrumentó `aim()` y se midió antes de tocar nada. La
medición lo desmintió y lo mejoró: no hay caché ni escala (el port relee el
rect en cada evento), el canvas se movía 7,5 px —media barra de
desplazamiento— y se movía **durante la calibración**, no después, porque
`Page.captureScreenshot` con `captureBeyondViewport` retira la barra y la
restaura de forma asíncrona. La calibración medía el movimiento del canvas y lo
aplicaba a un clic donde ya no ocurría: 717 − 7 = 710. Arreglo: una regla de
CSS que ancla el canvas, sin tocar el motor ni `ORDER_PIXEL`.

La **fase A** midió el cierre de `page_summary.xml` —6 ficheros / 59.350
bytes, ninguno binario— y acotó `Engine.EndGame`, con el hallazgo de que el
entry point visual ya destruía `g_Game` en `FinishCommandProbe` y llevaba tres
regresiones ejercitando ese destructor en el navegador.

La **fase B** añadió el grupo `summary` (8 ficheros / 0,05 MiB) y dos funciones
al entry point visual: una sonda que publica la caja y el rótulo de los botones
del camino de salida, y un observador que se entera de que `EndGame` destruyó
`g_Game` y limpia el estado de partida viva. Dos de esos ocho ficheros
—`page_msgbox.xml` del mod base y su directorio— no los da ningún cierre
declarado, porque el diálogo se abre con `Engine.OpenChildPage` y ningún
recorrido de `<include>` puede ver una cadena en JS; el síntoma era una línea de
`CCacheLoader` perdida en el log. Y la segunda partida destapó el puntero
colgante que este tipo de corte existe para encontrar: `sessionProbesInstalled`
no volvía a `false`, así que la sesión nueva corría sin observadores —sus gestos
funcionaban y nada lo decía—. Parches 0079–0080.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_CIERRE_PARTIDA.md` | Informe: la medición de la fase 0, el reconocimiento de la fase A y el cierre de partida. |
| `26-puertas-y-cierre/GUIA_REPRODUCIBILIDAD.md` | Fase 0, assets del resumen, sonda, build, puerta y regresiones. |
| `26-puertas-y-cierre/BITACORA_PROBLEMAS.md` | Seis problemas: el desfase fantasma de 7 px, la sonda lenta, el cierre que no ve `OpenChildPage`, el observador caducado y dos del entorno de Chrome. |
| `26-puertas-y-cierre/geometria-{antes,despues}.json` | La geometría cruda de cada clic, antes y después del arreglo. |
| `26-puertas-y-cierre/cierre-summary.json` | Cierre declarado de `page_summary.xml` contra el índice HTTP. |
| `26-puertas-y-cierre/cdp-spike26.mjs` | Gate E2E: partida, cierre por el menú del mod, resumen, menú y segunda partida. |
| `26-puertas-y-cierre/spike26-evidence.json` | Botones pulsados con su rótulo y caja, selección de ambas partidas y el cierre. |
| `26-puertas-y-cierre/spike26-{primera-partida,menu-sesion,resumen,menu-principal,segunda-partida}.png` | Los cinco estados del ciclo completo. |
| `wasm-libs/gen_summary_assets.sh` | Cierre de texto de la pantalla de resumen. |

---

## Spike 27 — El arte de las cuatro escenas (2026-09-06)

**Objetivo:** cerrar el punto 5 del «mínimo jugable» —assets suficientes para
una escena coherente— en las cuatro escenas que el port recorre: menú
principal, configuración de partida, sesión y resumen.

**Estado: GO**, con una reserva medida (la pantalla de carga).

La **fase 0** construyó lo que más va a durar del spike: el **cierre
observado**. Hasta aquí cada subconjunto de assets se calculaba recorriendo
declaraciones, y un cierre declarado no ve ni los directorios que el JS lee por
nombre ni las páginas que `Engine.OpenChildPage` abre con una cadena; las dos
veces que eso pasó, el único síntoma fue una línea de `CCacheLoader` perdida
entre cientos. La sonda registra en el VFS toda ruta que no encontró, una vez,
etiquetada con la escena que había en pantalla y con un tipo que distingue un
`LoadFile` fallido —siempre un agujero real— de un `GetFileInfo` fallido, que
casi nunca lo es. Esa distinción resolvió el caso del cielo. Parches 0081–0085.

El primer inventario fueron **255 rutas**, de las que 249 eran exactamente las
líneas `CCacheLoader failed` del log: el inventario y el criterio del GO
resultaron ser el mismo conjunto medido dos veces.

Las fases **A y B** trajeron 290 objetos de Git LFS (59,5 MiB) en tres rondas,
los convirtieron a caché de archivo con ImageMagick y los sirvieron en el grupo
`scene-art` —655 ficheros, 59,4 MiB—, el primero cuya pertenencia se observó en
vez de deducirse. Hicieron falta tres rondas porque un asset ausente detiene la
carga: cada ronda llega un nivel más lejos (255 → 54 → 14 → 4).

La **fase C** puso el criterio en el código: con `--go` el mismo recorrido exige
cero rutas ausentes en vez de anotarlas. Las cuatro escenas del alcance cierran
a cero.

**El coste, que era el número a vigilar:** el perfil `gamesetup` pasa de 3.424 a
**3.903 peticiones**, por debajo del umbral de ~4.500 fijado de antemano, así
que el Spike 28 sigue empezando por guardar/cargar. El margen, eso sí, bajó de
1.076 a 597, y los bytes se triplicaron (39 → 106 MiB), que es lo que ha hecho
que cada puerta de navegador tarde ahora entre 40 y 70 minutos.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_ARTE_DE_ESCENA.md` | Informe: la sonda, las tres rondas, el resultado por escena y el gatillo del Spike 28. |
| `27-arte-de-escena/GUIA_REPRODUCIBILIDAD.md` | Fases 0, A, B y C, los tres tipos de entrada de la lista y el troubleshooting. |
| `27-arte-de-escena/BITACORA_PROBLEMAS.md` | Siete problemas: `/tmp` lleno, la no convergencia en una pasada, el grupo huérfano de perfil, el cielo que no pasa por `CCacheLoader`, la deduplicación que lo deshizo, la lentitud de las puertas y `pgrep -x`. |
| `27-arte-de-escena/cdp-spike27.mjs` | Arnés: inventario de las cuatro escenas y, con `--go`, la puerta. |
| `27-arte-de-escena/corre_puerta.sh` | Lanza cualquier puerta sobre un Chrome limpio (regla 14). |
| `27-arte-de-escena/clasifica_inventario.py` | Clasifica el inventario, mide el tamaño real leyendo los punteros de LFS y calcula el coste en peticiones. |
| `27-arte-de-escena/arte-de-escena.txt` | La lista explícita del cierre, con sus tres rondas comentadas. |
| `27-arte-de-escena/spike27-cierre-observado.json` | El inventario medido por la sonda. |
| `27-arte-de-escena/spike27-{menu-principal,gamesetup,sesion,resumen}.png` | Las cuatro escenas, antes y después. |
| `wasm-libs/gen_scene_art_assets.sh` | Pull comprobado, conversión a DDS y copia del cierre. |

---

## Spike 28 — Dónde se va el frame (2026-09-06)

**Objetivo:** saber en qué se gasta el tiempo del frame en el navegador, **sin
escribir una sola optimización**. El port estaba completo y jugable de
principio a fin, pero en un Chrome con GPU real iba «mortalmente lento, con
pasos pegados», y nadie había medido un frame.

**Estado: GO** — reparto medido, publicado y con la causa localizada en el
árbol.

**El frame se va en `glGetError()`.** El motor llama `ogl_WarnIfError()`
después de casi cada operación GL; esa macro sólo es un no-op bajo `NDEBUG`, y
el build WASM no define `NDEBUG` **a propósito** (`premake5.lua:281`: los
goldens salieron de `build_engine.sh`, que nunca lo pasó). En OpenGL nativo la
llamada es barata; en WebGL sincroniza con el proceso GPU y cuesta 70-85 µs
cada una. Son el **45 % de todas las llamadas GL** del frame: 787 por frame en
el menú, 2.438 en la configuración de partida, 1.827 en la sesión.

La **fase 0** contestó la pregunta barata primero: la descarga entera —125,2
MiB en 3.908 peticiones— termina **antes del primer frame** (11,6 s) y después
no se pide un solo byte. No estaba cargando: estaba jugando, a 2,9 fps. Y el
**menú principal ya iba a 14,5 fps** sin simulación, sin IA y sin terreno, lo
que descartó de entrada media lista de sospechosos.

La **fase A** descartó el arnés, que era la sospecha escrita en el traspaso:
los tres documentos (con espejo de log O(n²), sin él, y el de medida) y las dos
configuraciones de observador dan lo mismo dentro de un 5 %. El espejo se paga
en el arranque y en las transiciones, no en el frame.

La **fase B** midió con cuatro instrumentos que se corroboran: el perfilador de
Chrome sobre un binario enlazado con nombres (84,7 % del menú en `getError`),
el contador de llamadas WebGL (45 % de ellas son `getError`), la **diferencial**
—neutralizar `getError` desde la página, que es justo lo que haría `NDEBUG`— y
la resolución del lienzo.

**Los números de la diferencial**, que son el resultado del spike:

| escena | hoy | con `getError` neutralizado | factor |
|---|---|---|---|
| menú | 66,9 ms · 14,7 fps | **9,2 ms · 60,0 fps** | **7,3×** |
| configuración | 188,2 ms · 5,3 fps | **17,4 ms · 54,3 fps** | **10,8×** |
| sesión | 335,8 ms · 2,9 fps | **179,5 ms · 4,9 fps** | **1,9×** |

Con la cuarta parte de los píxeles (512×384) el frame **no baja** (108,8 →
110,7 ms): no es relleno de píxeles ni es la GPU. Y el sospechoso original
—la falta de JIT en la simulación— queda confirmado como inocente.

En la sesión, donde `getError` «sólo» es el 46 %, el segundo sumidero es
`UploadDynamicBufferRegionImpl` (64,4 % del total): WebGL no tiene
`glMapBuffer`, así que el parche del port copia cada región a un
`std::vector<u8>` que se crea y se destruye en cada subida, con todo el motor
compilado a **-O0** (`emscripten5.lua:62`).

**El spike no tocó el motor:** no hay commits en `wasm-port`, las cuatro
puertas headless siguen valiendo y el binario de las puertas visuales no
cambia. La única adición es un segundo ejecutable con símbolos que sólo se
carga si se pide.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_PRESUPUESTO_FRAME.md` | Informe: las cuatro fases, el reparto en milisegundos, la causa en el árbol y la recomendación ordenada. |
| `28-presupuesto-de-frame/GUIA_REPRODUCIBILIDAD.md` | Prerrequisitos, camino feliz, opciones del driver, evidencia esperada y troubleshooting. |
| `28-presupuesto-de-frame/BITACORA_PROBLEMAS.md` | Cinco problemas: el escenario heredado (SwiftShader), el flake de assets, el instrumento GL que impedía arrancar, `pgrep` encontrándose a sí mismo y la batería bloqueada. |
| `28-presupuesto-de-frame/MEDICIONES_PREVIAS.md` | Los números de partida (nativo vs WASM headless) y cómo se tomaron. |
| `28-presupuesto-de-frame/cdp-fase0.mjs` | Cronómetro del arranque: línea de tiempo, red por tramo y fps de las cinco escenas. |
| `28-presupuesto-de-frame/cdp-frame.mjs` | Driver de una escena quieta: observa, perfila, cuenta GL, neutraliza `getError`, cambia resolución. |
| `28-presupuesto-de-frame/instrumento.mjs` | Los tres instrumentos, inyectados por el driver y no por el documento. |
| `28-presupuesto-de-frame/corre_medida.sh` | Lanzador sobre Chrome limpio, con GPU real por defecto y reintento del flake de assets. |
| `28-presupuesto-de-frame/bateria_faseA.sh`, `bateria_faseB.sh` | Las dos tandas en serie. |
| `28-presupuesto-de-frame/enlaza_con_simbolos.sh` | Segundo ejecutable con tabla de nombres, sin recompilar. |
| `28-presupuesto-de-frame/analiza_perfil.py`, `resume_medidas.py` | Lectura de los `.cpuprofile` y tabla comparativa de las corridas. |
| `28-presupuesto-de-frame/spike28-*.json`, `*.cpuprofile.gz`, `*.txt`, `*.png` | Las medidas, los perfiles y la captura de cada escena medida. |

---

## Spike 29 — Cobrar la palanca del frame (2026-09-06)

**Objetivo:** convertir el reparto que midió el Spike 28 en velocidad de juego,
por orden de riesgo creciente y midiendo cada paso por separado.

**Estado: GO** — el punto 6 del «mínimo jugable» cerrado: el juego va a 60 fps.

| escena | antes | después | factor |
|---|---|---|---|
| menú principal | 69,4 ms · 14,19 fps · 100 % ocup. | **3,1 ms · 60,00 fps · 19 %** | **22×** |
| configuración de partida | 185,3 ms · 5,33 fps · 101 % | **2,4 ms · 60,00 fps · 16 %** | **77×** |
| sesión de juego | 359,7 ms · 2,74 fps · 101 % | **5,7 ms · 55,77 fps · 45 %** | **63×** |

**Las tres palancas eran excepciones que el port se había puesto a sí mismo**,
cada una con su comentario explicando por qué, y las tres se retiraron con el
mismo argumento: el binario nativo que produce los goldens nunca las tuvo.

1. **`ogl_WarnIfError()` vacío bajo `OS_EMSCRIPTEN`.** En WebGL cada
   `glGetError` sincroniza con el proceso GPU (70-85 µs) y el motor emite uno
   tras casi cada operación GL. Va primero porque no toca ningún `assert` y por
   tanto no puede mover un hash: menú 6,1× y configuración 11,7×, que es casi
   exactamente lo que la diferencial del 28 había predicho (7,3× y 10,8×).
2. **`NDEBUG` y `CONFIG_FINAL` también en el build WASM.** La exclusión era
   cautela, no hallazgo: los goldens los produjo el nativo, que siempre los ha
   definido, así que el WASM sin ellos ya venía reproduciéndolos byte a byte.
   Compra el chequeo posterior a `SwapBuffers` y las etiquetas de depuración de
   GL: menú de 11,3 a 9,1 ms.
3. **El motor a `-O3`.** `--minimal-flags` existe para recortar avisos y
   endurecimiento, y de paso se llevaba `optimize "Speed"`: **todo el motor se
   compilaba sin `-O` ninguno**. Es el cambio grande, y no estaba en el perfil:
   la sesión pasa de 198,3 a 6,0 ms —de 4,4 a 55,8 fps— y el replay
   determinista de 47,8 a 34,3 ms por turno.

**Ningún hash se movió** en ninguno de los tres pasos. Que `-O3` no mueva un
golden es el resultado más informativo del corte: no hay comportamiento
indefinido en el camino determinista.

> **Nota posterior al cierre.** Jugarlo a mano destapó lo que el promedio
> callaba: con la mediana en 5,7 ms, el **1,9 % de los frames se lleva el 20 %
> del tiempo** y el peor son 268 ms, todos en frontera de turno y todos con una
> ráfaga de `CAIWorker::GetCommands` dentro. No invalida nada de lo anterior —el
> port pasó de 2,7 a 55,8 fps— pero abre el Spike 30. La herramienta que lo
> mide (`analiza_tirones.py`) y el perfil quedan en este directorio.

La **fase C** heredada del traspaso —reutilizar el buffer de staging de
`UploadDynamicBufferRegionImpl`, que el perfil del 28 ponía en el 64,4 % de la
sesión— llegó con la premisa caducada: ese perfil se tomó a `-O0`, y a `-O3` la
función baja al 1,5 % de self-time con el frame **47,7 % inactivo**. El cambio
se hizo y se midió igualmente (6,0 → 5,7 ms), y se conserva por quitar una
petición de memoria del camino caliente, **no** como mejora: está dentro de la
dispersión entre corridas y así se dice.

### Documentos y artefactos

| Archivo | Contenido |
|---|---|
| `SPIKE_PALANCA_FRAME.md` | Informe: las cuatro fases, la tabla completa, el argumento que desbloquea `NDEBUG` y lo que esto no arregla. |
| `29-palanca-de-frame/GUIA_REPRODUCIBILIDAD.md` | Camino feliz por fases, las dos trampas de build, la comprobación obligatoria de premake y las puertas. |
| `29-palanca-de-frame/BITACORA_PROBLEMAS.md` | Cinco problemas: el reparto caducado, `pgrep -f` encontrándose a sí mismo, el reintento ciego sin consola, los builds que ignoran los flags y el `.o` que no se puede reconstruir. |
| `29-palanca-de-frame/bateria_medida.sh` | La tanda de tres escenas, siempre con los mismos parámetros y con reintento propio. |
| `29-palanca-de-frame/puertas_headless.sh` | Las cuatro puertas seguidas, con veredicto. |
| `29-palanca-de-frame/resume.py` | Tabla comparativa de tandas, con el factor contra una tanda base. |
| `29-palanca-de-frame/analiza_tirones.py` | La cola de la distribución de frames y qué se ejecuta durante un tirón. Escrita **después** de cerrar el spike, cuando jugarlo destapó que la mediana de 5,7 ms esconde frames de 268 ms; es el punto de partida del Spike 30. |
| `29-palanca-de-frame/spike29-perfil-sesion-o3.cpuprofile.gz` | Perfil de muestreo de la sesión a `-O3` (`gunzip -c` para abrirlo). En él se ven las ráfagas de `CAIWorker::GetCommands` que coinciden con los tirones. |
| `29-palanca-de-frame/spike29-<tanda>-<escena>.json/.png` | Las cinco tandas medidas y la captura de cada escena. |

---

## Spike 31 — Mainland Tiny jugable desde el menú

**Base** `9034207`  ·  **Fechas** 2026-11-27 y 2026-11-28

**Resultado** GO para el recorrido probado, con faltantes de arte secundario documentados.

Cierre de assets del escenario Mainland Tiny con semilla 42, íberos humanos
contra Petra gala. El perfil `gamesetup` incluye los actores, props, variantes,
PMD, PSA, DDS y dependencias de interfaz observados durante la partida.
Con clics en el terreno se validaron las órdenes y entregas de comida y
madera, la construcción y selección de una Etxe y la baja del espadachín
en combate. Petra consiguió la derrota por conquista y el resumen se
abrió desde el aviso automático. Pasaron las cuatro regresiones headless.

La validación alfa reprodujo un bloqueo en Chrome gráfico con ANGLE/OpenGL.
Con el arreglo en `wasm-port`, un perfil predeterminado completó la Etxe,
recibió recursos y aceptó una orden posterior. X11/Vulkan aceptó órdenes
en el control y volvieron a pasar las cuatro regresiones.

La alfa interna desde `index.html` quedó en **GO con reservas** para
Mainland Tiny, semilla 42, en Chrome predeterminado sobre Intel UHD.
El reintento llegó a derrota por conquista, abrió el resumen y regresó al
menú. La muestra a 1× de partida avanzada registró un máximo de 549,5 ms.

- [Guía de reproducibilidad](31-mainland-jugable/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora de problemas](31-mainland-jugable/BITACORA_PROBLEMAS.md)
- [Evidencia, capturas y replay](31-mainland-jugable/EVIDENCIA.md)
- [Validación alfa original en Chrome gráfico](31-mainland-jugable/validacion-alfa/INFORME.md)
- [Diagnóstico del framebuffer en Chrome gráfico](31-mainland-jugable/validacion-alfa/framebuffer-pass/BITACORA_PROBLEMAS.md)
- [Reproducción y pruebas de la corrección](31-mainland-jugable/validacion-alfa/framebuffer-pass/GUIA_REPRODUCIBILIDAD.md)
- [Alfa interna desde index.html en Chrome predeterminado](31-mainland-jugable/validacion-alfa/chrome-predeterminado/INFORME.md)
- [Generador del cierre](20-arquitectura-assets/mainland_art.py)

---

## Spike 32 — Diagnóstico de los tirones de la alfa interna

**Base** `9396165`  ·  **Fecha** 2026-11-28

**Resultado** GO con reservas para la atribución de los tirones de CPU.

En Chrome 153 predeterminado sobre la Intel UHD física se repitieron
ventanas a 1× con la cámara fija en Mainland Tiny. El perfil simbolizado
del WASM de referencia atribuyó los huecos largos principalmente al
`onUpdate` compartido de la IA y a `HandleMessage` de Petra. La traza
confirmó CPU en el hilo principal en los principales picos avanzados.
Quedaron abiertos varios huecos tempranos y la causalidad del aviso
histórico de la caballería ausente.

- [Informe y primer cambio a probar](32-tirones-alfa/INFORME.md)
- [Guía de reproducibilidad](32-tirones-alfa/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora de problemas](32-tirones-alfa/BITACORA_PROBLEMAS.md)
- [Intervalos, perfiles, trazas y replays](32-tirones-alfa/evidencia/)

---

## Spike 33 — Coste de la IA compartida y reconstrucción de mapas

**Base** `f41fe26` · **Motor** `4a53ff2213` · **Fecha** 2026-11-29

**Resultado** GO para la optimización de mapas. El agrupamiento de
colecciones se descartó por cambios de pertenencia en estados
intermedios. En Chrome sobre Intel UHD física, entre los turnos 5.880
y 6.019 el p99 pasó de 223–224 a 150–163 ms en dos partidas
candidatas. Las cuatro regresiones de estado completo pasaron. El
cambio de mapas vive en `ea2e55f63e` y en el parche 0092.

- [Informe y comparación](33-coste-ia-compartida/INFORME.md)
- [Guía de reproducibilidad](33-coste-ia-compartida/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora de problemas](33-coste-ia-compartida/BITACORA_PROBLEMAS.md)
- [Muestras, replays y regresiones](33-coste-ia-compartida/evidencia/)

**Revisión de la alfa interna** GO con reservas. El paquete
`build-premake-wasm/alpha-interna-spike33` llegó a derrota por
conquista, abrió el resumen de ambos jugadores y regresó al menú.
La ventana desde el turno 5.880 a 1× dio 146,0 ms de p99 en la
Intel UHD física. El primer intento perdió la conexión con
Chrome y el reintento completó el recorrido.

- [Informe de la revisión y evidencia](33-coste-ia-compartida/validacion-alfa/INFORME.md)
- [Guía para repetir la partida y medición](33-coste-ia-compartida/validacion-alfa/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora de validación](33-coste-ia-compartida/validacion-alfa/BITACORA_PROBLEMAS.md)

---

## Spike 34 — Arte de Mainland Tiny para íberos y galos

**Base** `132cbe6` · **Motor** `ea2e55f63e` → `bdb4ac1263` · **Fecha** 2026-11-29

**GO con reservas.** El paquete `build-premake-wasm/alpha-mainland-arte-v2`
añade 2.168 archivos de arte y plantillas. El recorrido dirigido
verificó los retratos, las dos bases, el minimapa y los grupos de
unidades, cimientos y escombros. La partida en Chrome gráfico con
Intel UHD llegó a conquista en el turno 7.131 y abrió el resumen.
Queda pendiente localizar el parche magenta 3D reportado al mirar
el replay histórico.

- [Informe e inventario](34-arte-mainland/INFORME.md)
- [Guía de reproducibilidad](34-arte-mainland/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](34-arte-mainland/BITACORA_PROBLEMAS.md)
- [Evidencia y manifiestos](34-arte-mainland/evidencia/)

---

## Spike 35 — Entrega HTTP de la alfa de Mainland

**Base** `fd1d530` · **Motor** `bdb4ac1263` · **Fecha** 2026-11-29

**GO con reservas para un grupo interno acotado.** La copia intacta
de la alfa se sirvió en loopback con red emulada. En Chrome gráfico,
el menú abrió en 103,0 s en frío y 30,0 s con el mismo perfil y caché.
La transferencia bajó de 472.067.410 B a 1.449 B. Ambas visitas
confirmaron la recolección y el arte de las bases íbera y gala.
La prioridad es reducir el arte que se prepara antes del menú.
El magenta del terreno queda sin reproducir en las vistas comparadas.

- [Informe y mediciones](35-entrega-http/INFORME.md)
- [Guía de reproducibilidad](35-entrega-http/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](35-entrega-http/BITACORA_PROBLEMAS.md)
- [Trazas HTTP y capturas](35-entrega-http/evidencia/)
- [Comparación visual previa](35-entrega-http/evidencia/terreno/RESUMEN.md)

---

## Spike 36 — Arranque diferido de Mainland Tiny

**Base** `bdee7d7` · **Motor** `bdb4ac1263` · **Fecha** 2026-11-30

**NO-GO para sustituir la alfa interna.** La copia redujo la carga
antes del menú a 1.067 entradas y dejó 5.895 para la partida. El menú
se adelantó 65 s en frío y 2,3 s con caché en la repetición. El
tiempo total en frío quedó en el rango de la referencia y con caché
aumentó 2,1 s. Se comprobó
el reintento tras un 503, el montaje de VFS y la recolección y el
arte en las dos bases.

- [Informe y comparativa](36-arranque-diferido/INFORME.md)
- [Guía de reproducibilidad](36-arranque-diferido/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](36-arranque-diferido/BITACORA_PROBLEMAS.md)
- [Trazas, inventario, capturas y replays](36-arranque-diferido/evidencia/)

---

## Spike 37 — Entrega de assets en paquetes

**Base** `85810c0` · **Motor** `bdb4ac1263` · **Fecha** 2026-11-30

**NO-GO para sustituir la alfa interna.** Los 98 paquetes de entrega
conservaron los 6.962 archivos y redujeron los cuerpos de assets a
192,79 MB. La primera orden se adelantó 52,25 s y 16,76 s en dos pares
fríos. Un bloqueo del controlador afectó el otro par frío. Con caché,
el tiempo total mejoró en un par y empeoró en dos, con 76–364 MiB de
PSS adicional en Chrome. El reintento tras un 503, el SHA-256 de los
archivos montados, la recolección y el arte de ambas bases pasaron. También
se verificaron la conquista y el terreno en modo observador. La
repetición del 1 de diciembre de 2026 abrió el resumen con ambos
puntajes e insignias.

- [Informe y comparativa](37-paquetes-assets/INFORME.md)
- [Guía de reproducibilidad](37-paquetes-assets/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](37-paquetes-assets/BITACORA_PROBLEMAS.md)
- [Trazas, muestras, capturas y replays](37-paquetes-assets/evidencia/)

---

## Spike 38 — Pantalla de carga de la alfa de Mainland

**Base** `bcee94d` · **Motor** `bdb4ac1263` · **Fecha** 2026-12-01

**GO para la experiencia de carga.** La pantalla aparece desde el HTML,
cuenta los archivos preparados y distingue red, preparación local y
carga de la partida. Chrome gráfico pasó las visitas fría y con caché,
recuperó el menú al reintentar tras un 503 y confirmó la recolección
en Mainland Tiny en las tres visitas.

- [Guía de reproducibilidad y resultados](38-pantalla-carga/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](38-pantalla-carga/BITACORA_PROBLEMAS.md)

---

## Spike 39 — Diagnóstico en la consola del navegador

**Base** `c30701c` · **Motor** `29123760d2` · **Fecha** 2026-12-01

**GO para la copia de prueba.** Chrome registró un aviso y un error del
motor en DevTools y la partida quedó libre de texto técnico. El aviso
de ataque apareció en el HUD. El reintento tras el 503 abrió Mainland
Tiny y el replay confirmó una orden de recolección. Pasaron los cuatro
replays de regresión y el cotejo de los 6.962 assets de la alfa.

- [Guía de reproducibilidad y resultados](39-diagnostico-consola/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](39-diagnostico-consola/BITACORA_PROBLEMAS.md)
- [Capturas y registros de consola](39-diagnostico-consola/evidencia/)

---

## Spike 40 — Vista adaptable y pantalla completa

**Base** `c8518d1` · **Motor** `7b4b3a1e27` · **Fecha** 2026-12-01

**GO para la copia de prueba.** El lienzo se ajusta al área disponible
en 4:3 y conserva los 1024 × 768 internos. Chrome gráfico amplió la
vista al entrar en pantalla completa y restauró la ventana al salir
por botón o por Esc. Pasaron la selección, el clic derecho, el minimapa
y el zoom en los cinco modos probados. El replay confirmó cinco órdenes
de movimiento con sus destinos. También pasaron Reintentar tras un
503 y los cuatro replays headless.

- [Guía de reproducibilidad y resultados](40-vista-adaptable/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](40-vista-adaptable/BITACORA_PROBLEMAS.md)
- [Capturas, órdenes y regresiones](40-vista-adaptable/evidencia/)
- [Parche del motor](../0ad-patches/0095-Keep-the-browser-SDL-window-at-the-configured-resolu.patch)

---

## Spike 41 — Vista panorámica con redimensionado del motor

**Base** `acef5b4` · **Motor** `d4a5abe8c1` · **Fecha** 2026-12-01

**GO para la copia de prueba.** El canvas llena el ancho disponible
y el motor redimensiona el framebuffer, la cámara y la GUI. Chrome
gráfico verificó el menú y la partida en ventana pequeña, panorámica
y pantalla completa a 1367 × 768 píxeles físicos. Pasaron la selección,
las órdenes de movimiento, el minimapa, el zoom y la vuelta por botón
y por Esc. Reintentar recuperó la carga tras un 503. Pasaron los
cuatro replays deterministas y la comprobación de los goldens.

- [Guía de reproducibilidad y medidas](41-vista-panoramica/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](41-vista-panoramica/BITACORA_PROBLEMAS.md)
- [Capturas, órdenes y regresiones](41-vista-panoramica/evidencia/)
- [Parche del motor](../0ad-patches/0096-Resize-the-WASM-renderer-to-the-browser-canvas.patch)

---

## Spike 42 — Pantalla completa desde el menú principal

**Base** `a51e693` · **Motor** `4fc795ac6c` · **Fecha** 2026-12-01

**GO para la copia de prueba.** El canvas ocupa toda el área de contenido.
El botón flotante aparece en el menú principal en ventana y se activa
con Tab y Enter o con un clic. Chrome gráfico verificó el menú, Mainland,
la selección alineada tras los cambios de modo y el regreso al menú.
F11 quedó en Chrome y Esc conservó su acción en ventana. Reintentar
recuperó el menú tras un HTTP 503. Pasaron los cuatro replays y la
comprobación de los goldens.

- [Guía de reproducibilidad y medidas](42-pantalla-completa/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](42-pantalla-completa/BITACORA_PROBLEMAS.md)
- [Capturas, acciones y regresiones](42-pantalla-completa/evidencia/)
- [Parche del motor](../0ad-patches/0097-Notify-the-browser-when-the-main-menu-is-active.patch)

---

## Spike 43 — Civilización, decals y HUD de la alfa

**Base** `a29cda1` · **Motor** `4fc795ac6c` → `921f5f1986` · **Fecha** 2026-12-02

**GO para el paquete separado.** Chrome gráfico abrió y cerró el árbol y
el resumen de íberos y galos, recuperó la sesión tras una apertura fallida
y aceptó órdenes después. Se corrigió el muestreo de sangre y huellas en
WebGL y se comparó el centro cívico y el cultivo con OpenGL nativo. Se
restituyeron las texturas del temporizador, el emblema y el indicador de
grupos. El reintento, la barra y la vista panorámica pasaron en el paquete
final. Pasaron los cuatro replays con los goldens congelados.

- [Guía de reproducibilidad](43-defectos-alfa/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](43-defectos-alfa/BITACORA_PROBLEMAS.md)
- [Capturas, consola y veredictos](43-defectos-alfa/evidencia/RESULTADO.md)
- [Parche del cargador y botón](../0ad-patches/0098-Restore-the-WASM-session-after-a-failed-reference-pa.patch)
- [Parche de los decals](../0ad-patches/0099-Clamp-WebGL-terrain-decals-to-their-footprint.patch)

---

## Spike 44 — Opciones disponibles en la alfa Mainland

**Base** `06da895` · **Motor** `921f5f1986` · **Fecha** 2026-12-02

**GO para la alfa.** Chrome por HTTP local verificó el preset de
Mainland Tiny, los controles deshabilitados, el resumen, el árbol y una
orden de movimiento. La prueba HTTPS comprobó la revisión activa y la
continuidad de una descarga del Spike 43. Pasaron las cuatro
regresiones de simulación. Falta completar una partida en otro equipo
y otra red y medir allí el arranque frío y caliente hasta la primera
orden aceptada.

- [Guía de reproducibilidad](44-opciones-alfa/GUIA_REPRODUCIBILIDAD.md)
- [Bitácora](44-opciones-alfa/BITACORA_PROBLEMAS.md)
- [Resultados y capturas](44-opciones-alfa/evidencia/RESULTADO.md)
- [Parche de interfaz](44-opciones-alfa/interfaz.patch)
