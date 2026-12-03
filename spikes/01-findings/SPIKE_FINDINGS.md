# SPIKE_FINDINGS.md — SpiderMonkey en WASM para 0 A.D.

**Fecha:** 2026-06-18
**Rama:** `spike/spidermonkey-wasm`
**Objetivo:** Reconocimiento de viabilidad de SpiderMonkey (MozJS 128) corriendo en WASM vía Emscripten, modo intérprete (sin JIT).

---

## 1. Versión y build de SpiderMonkey

### Versión exacta

- **MozJS 128.13.0 ESR**, identificador de build `128.13.0+wfg5` (wfg5 = revisión de parches de Wildfire Games).
- Declarado en `libraries/source/spidermonkey/build.sh:9` (`PV=128.13.0`).
- Verificación en tiempo de compilación en `source/scriptinterface/ScriptEngine.h:27-32`: `#if MOZJS_MAJOR_VERSION != 128`.
- Corresponde a Firefox 128 ESR, descargado desde `archive.mozilla.org/pub/firefox/releases/128.13.0esr/source/`.

### Cómo se construye actualmente

Es una dependencia **vendorizada** (compilada desde fuente), con opción de usar sistema (`--with-system-mozjs`).

**Flujo de build (Linux):**
1. `libraries/build-source-libs.sh:114-117` invoca `source/spidermonkey/build.sh`.
2. `build.sh` descarga el tarball de Firefox ESR, extrae solo `js/src/` (standalone SpiderMonkey).
3. Aplica **9 parches** desde `patches/` (Rust linkage, lib names, GC tracing fix, 32-bit FP fix, etc.).
4. Compila con `mach` (sistema moz.build de Mozilla) usando el archivo `mozconfig`:
   - `--enable-project=js --enable-shared-js --disable-jemalloc --without-intl-api --disable-js-shell --disable-tests`
   - Se compila separadamente para debug (`--enable-debug --disable-optimize --enable-gczeal`) y release (`--enable-optimize`).
5. Los artefactos se instalan en `libraries/source/spidermonkey/lib/` (`.so` + `rust.a`) y `include-debug/`/`include-release/`.
6. Finalmente se copian a `binaries/system/` para el runtime.

**Dependencias enlazadas:** `libmozjs128-release.so` (o debug), `libmozjs128-rust.a`.

**Módulos del código que enlazan contra SpiderMonkey:**
`scriptinterface`, `simulation2`, `network`, `rlinterface`, `dapinterface`, `engine`, `graphics`, `gui`, `atlas`, `pyrogenesis` (binario principal).

### Implicaciones para WASM

- MozJS 128 ESR es reciente (2024). Tiene soporte WASM en su build system de Mozilla, pero el build actual de 0 A.D. no está configurado para cross-compilar a WASM.
- Los parches de WFG (especialmente los de Rust linkage y lib names) deberán adaptarse o re-aplicarse en el contexto Emscripten.
- El build usa `mach` de Mozilla (Python + moz.build), no autotools/CMake. La integración con Emscripten requeriría pasar `--target=wasm32-unknown-emscripten` o configurar un toolchain file.

---

## 2. Modos headless de simulación

0 A.D. tiene **tres modos headless** funcionales. Ninguno requiere OpenGL, SDL, ni audio. Todos requieren SpiderMonkey (el motor de simulación es inseparable del runtime JS).

### Modo 1: Non-visual Replay (`-replay=PATH`) — **RECOMENDADO para benchmarking**

```sh
./pyrogenesis -replay=$HOME/.local/share/0ad/replays/0.0.29/.../commands.txt
```

- **Archivo:** `source/main.cpp:652-678` y `source/ps/Replay.cpp:154-362`.
- Crea su propio `JSContext` (384 MB heap), monta un VFS mínimo, y ejecuta el replay turno por turno **sin gráficos, sin SDL, sin audio**.
- Salida por stdout: progreso de turnos, hashes de estado, y `timer_DisplayClientTotals()` al final (timing acumulado por subsistema).
- Guarda snapshots de profiling cada 20 turnos en `profile.txt` y `profile2.jsonp`.
- Sub-flags útiles: `-serializationtest=N`, `-hashtest-full=true`, `-ooslog`.

**Ventaja para el spike:** Este modo ya existe, ya mide tiempos, y no requiere montar un juego completo desde cero. Solo necesita un archivo `commands.txt` de una partida grabada.

### Modo 2: Non-visual Autostart (`-autostart-nonvisual`)

```sh
./pyrogenesis -autostart="random/alpine_lakes" -autostart-nonvisual \
  -autostart-players=2 -autostart-ai=1:petra -autostart-ai=2:petra
```

- `source/main.cpp:501-525` — `NonVisualFrame()` avanza la simulación 1 turno por iteración.
- Corre hasta que hay un ganador, imprime `"Turn %u..."` por turno.
- También llama `timer_DisplayClientTotals()` al finalizar.

### Modo 3: RL Interface (`--rl-interface=ADDR:PORT`)

```sh
./pyrogenesis -autostart-nonvisual --rl-interface=127.0.0.1:6000
```

- `source/rlinterface/RLInterface.cpp` — servidor HTTP que expone endpoints `/step`, `/reset`, `/evaluate`.
- Control turno a turno desde un cliente externo (Python). Ideal para experimentos automatizados.
- Cliente Python en `source/tools/rlclient/python/`.

### Herramienta complementaria: Replay Profile

- `source/tools/replayprofile/extract.pl` — extrae datos de timing del `profile.txt` generado por `-replay` y los convierte a JSON.
- `graph.html` + `graph.js` — visualización interactiva de los perfiles por turno.

### ¿Requiere SpiderMonkey?

**Sí, obligatorio.** El motor de simulación (`CSimulation2Impl`) depende de SpiderMonkey para cargar y ejecutar componentes JS. No hay modo de simulación que funcione sin el runtime JS. La buena noticia es que los modos headless **no requieren renderer ni audio**, lo cual simplifica enormemente un port a WASM (solo hay que portar el engine core + JS runtime).

---

## 3. Hot path de scripting por turno

### Flujo de ejecución por turno

El ciclo de simulación está en `source/simulation2/system/TurnManager.cpp:73-163` y `source/simulation2/system/Simulation2.cpp:383-618`. Cada turno (200ms por defecto) ejecuta esta secuencia de broadcasts:

| Fase | Mensaje | Manejadores JS | Instancias típicas |
|---|---|---|---|
| Turn Start | `CMessageTurnStart` → `OnTurnStart` | **0 JS** | Ninguno |
| Update | `CMessageUpdate` → `OnUpdate` | **6 JS** | ~3-5 system entities + O(n) flying |
| Motion Formation | `CMessageUpdate_MotionFormation` | **0 JS** | Solo C++ |
| Motion Unit | `CMessageUpdate_MotionUnit` | **0 JS** | Solo C++ (`CCmpUnitMotion`) |
| Update Final | `CMessageUpdate_Final` | **0 JS** | Solo C++ |
| AI Script | `CCmpAIManager::PerformComputation` | **1-7 JS** | 1 shared + 1 por AI player |

### Volumen de JS ejecutado por turno

- **85 archivos JS** en `binaries/data/mods/public/simulation/components/` (~29,500 líneas total).
- **190 handlers `On*`** definidos en total. **Solo 6** reciben `OnUpdate` cada turno.
- Los handlers masivos como `UnitAI.js` (6,842 líneas, 13 handlers) son **event-driven**: solo se ejecutan cuando una entidad recibe una orden o se mueve.
- La computación pesada (pathfinding, range queries, obstrucción) corre en **C++**, no en JS.

**Estimado de llamadas JS por turno:** decenas a pocas centenas (no miles). El JS actúa como capa de coordinación/state machine, delegando trabajo pesado a C++ vía `Engine.QueryInterface`.

### Dónde está el cuello de botella potencial

El dispatch ocurre en `source/simulation2/scripting/ScriptComponent.cpp:58-68`:

```cpp
void CComponentTypeScript::HandleMessage(const CMessage& msg, bool global) {
    ScriptFunction::CallVoid(rq, GetInstance(), name, msgVal);
}
```

Cada `HandleMessage` llama a `ScriptFunction::CallVoid()` → `JS_GetProperty()` + `JS_CallFunctionValue()`. Si el intérprete es lento, **cada una de estas llamadas** se verá afectada. El impacto real depende de cuánto tiempo pasa SpiderMonkey dentro de `JS_CallFunctionValue()` para handlers JS vs. el tiempo total del turno (dominado por pathfinding C++ y motion).

**El peor caso sería la AI** (`petra`): corre JS intensivo cada turno (planificación, análisis de estado). Con varios jugadores AI, esto podría ser el punto más afectado por la falta de JIT.

---

## 4. Posibilidad de desactivar el JIT en build nativo

### Estado actual: JIT explícitamente habilitado

0 A.D. **activa activamente** el JIT en `source/scriptinterface/ScriptContext.cpp:138-153`:

```cpp
JS_SetOffthreadIonCompilationEnabled(m_cx, true);        // línea 138
JS_SetGlobalJitCompilerOption(m_cx, JSJITCOMPILER_ION_ENABLE, 1);       // línea 145
JS_SetGlobalJitCompilerOption(m_cx, JSJITCOMPILER_BASELINE_ENABLE, 1);  // línea 146
// Spectre mitigations desactivadas (5 opciones en líneas 149-153)
```

Además, `source/scriptinterface/ScriptInterface.cpp:337` preserva el código JIT entre GCs:
```cpp
creationOpt.setPreserveJitCode(true);
```

### Cómo desactivar el JIT — viable y trivial

**Opción A — Runtime (recomendado para el proxy nativo):**

Modificar 2 líneas en `source/scriptinterface/ScriptContext.cpp`:

```cpp
// Cambiar de 1 a 0:
JS_SetGlobalJitCompilerOption(m_cx, JSJITCOMPILER_ION_ENABLE, 0);       // línea 145
JS_SetGlobalJitCompilerOption(m_cx, JSJITCOMPILER_BASELINE_ENABLE, 0);  // línea 146
```

Opcionalmente desactivar también compilación off-thread (línea 138):
```cpp
JS_SetOffthreadIonCompilationEnabled(m_cx, false);
```

Esto haría que SpiderMonkey corra **solo en modo intérprete** (C++ interpreter loop), que es exactamente lo que ocurriría en WASM. Es un **proxy directo y barato** del rendimiento WASM sin necesidad de compilar a WASM.

**Opción B — Build-time:**

Agregar `--disable-jit` al archivo `libraries/source/spidermonkey/mozconfig`. Esto elimina el compilador JIT del binario por completo (reduce tamaño, imposibilita reactivarlo).

### Conclusión sobre el proxy

**Es perfectamente viable.** Con cambiar 2 líneas de código podemos obtener una medición nativa que emula fielmente el rendimiento que tendría SpiderMonkey en WASM (donde JIT no está disponible). Esto nos permite evaluar el impacto sin compilar nada a WASM.

---

## 5. Preguntas abiertas / Bloqueos

1. **Dependencias del build de MozJS para WASM.** MozJS 128 usa partes en Rust. ¿El toolchain de Emscripten soporta compilar el código Rust de SpiderMonkey a WASM? El parche `FixRustLinkage.diff` que aplica WFG podría necesitar adaptación para el target `wasm32-unknown-emscripten`.

2. **Intl API ausente.** El build actual de MozJS se configura con `--without-intl-api`. ¿Es esto un problema para 0 A.D.? La respuesta probable es no (0 A.D. no parece usar internacionalización en el runtime JS de simulación), pero hay que verificarlo.

3. **Multithreading en WASM.** SpiderMonkey usa threads para GC y compilación off-thread. En WASM, los threads requieren `SharedArrayBuffer` + COOP/COEP headers. ¿Se puede ejecutar MozJS en modo single-threaded? Probablemente sí si se configura con `--disable-threadsafe` o similar, pero requiere investigación adicional.

4. **Acceso al sistema de archivos.** El VFS de 0 A.D. (`source/lib/file/`) usa `fopen`, `mmap`, `stat`. En WASM/Emscripten esto se mapea al VFS virtual de Emscripten. ¿Qué tan profundo es el acoplamiento? ¿Se puede precargar todo el game data como un paquete?

5. **SDK de Emscripten vs. sistema de build Premake.** 0 A.D. usa Premake5 para generar makefiles. Sería necesario extender Premake para soportar un target `emscripten` o generar los makefiles de Emscripten manualmente.

6. **Tamaño del heap de SpiderMonkey.** El replay headless asigna 384 MB de heap JS (`source/ps/Replay.cpp:225`). En WASM, la memoria está limitada (típicamente 2-4 GB con `wasm64`, o 4 GB con `wasm32`). ¿384 MB es suficiente para todo el engine + game data + JS heap?

7. **Medición de referencia.** Necesitamos grabar un replay representativo (partida completa con 2-4 AIs, ~1000-2000 turnos) para usarlo como benchmark consistente entre build nativo con/sin JIT y eventualmente WASM.

---

## Próximos pasos sugeridos

1. ~~**Medir el proxy nativo sin JIT:** Hacer el cambio de 2 líneas en `ScriptContext.cpp`, recompilar `pyrogenesis`, correr un replay headless y comparar `timer_DisplayClientTotals()` con y sin JIT. Esto nos dará el impacto real del intérprete puro.~~ **COMPLETADO en Etapa B.**
2. **Estimar el "peor caso":** Medir con más AIs (4 petra), ya que la AI es el mayor consumidor de JS por turno.
3. **Investigar dependencia Rust de MozJS para WASM:** Verificar si el toolchain Emscripten puede compilar el componente Rust de SpiderMonkey.

---

## Etapa B — Mediciones (JIT ON vs JIT OFF)

### Setup experimental

- **Replay:** `0.29.0/2026-06-18_0004` — partida generada con `-autostart="random/mainland" -autostart-nonvisual`, 2 AIs petra (han y cart), mapa tamaño 192, pop cap 300, seed 42.
- **Turnos procesados:** 18,111 por ejecución.
- **Binarios:** Ambos compilados con `config=release`, GCC 14.3.1, sin Atlas/audio/NVTT/tests. Solo difieren en `ScriptContext.cpp:138,145-146` (JIT on/off).
- **Repeticiones:** 3 ejecuciones por binario.

### Resultados agregados (promedio de 3 ejecuciones, lecturas de `profile.txt` cada 20 turnos, N=905 muestras por ejecución)

| Métrica | Baseline (JIT ON) | Proxy-WASM (JIT OFF) | Factor |
|---|---|---|---|
| **ms/turn (sim update)** | 10.74 ms | 23.44 ms | **2.18x** |
| **ms/turn (AI script, JS)** | 2.00 ms | 8.60 ms | **4.30x** |
| **ms/turn (C++ restante)** | 8.74 ms | 14.84 ms | **1.70x** |
| **% del presupuesto 200ms** | 5.4% | 11.7% | — |
| **Tiempo total (18K turnos)** | ~194 s (3.2 min) | ~424 s (7.1 min) | 2.18x |
| **GCs por snapshot** | 18 | 28 | 1.56x |

**Desviación entre ejecuciones:** <±0.1 ms en sim update (alta estabilidad, el replay es determinista).

### Desglose por subsistema (% del tiempo de turno)

| Subsistema | Baseline | Proxy |
|---|---|---|
| AI script (petra JS) | 19% | 37% |
| C++ (pathfinding, motion, range, obstrucción, etc.) | 81% | 63% |

### Evolución early vs late game

En el proxy (JIT OFF), el perfil de la AI cambia drásticamente con la carga:
- **Early game (turnos 1-1000):** AI script ~5-10 ms, sim update ~15-25 ms.
- **Mid game (turnos 1000-5000):** AI script ~3-6 ms, sim update ~12-18 ms.
- **Late game (turnos 10000+):** AI script ~2-4 ms, sim update ~10-14 ms.
- **Pico observado en AI:** 117 ms en un snapshot puntual (probablemente inicialización o GC masiva).

En baseline (JIT ON), el patrón es similar pero con valores ~2-4x menores.

### Interpretación

**¿Qué % del tiempo de turno es JS interpretado en el peor caso?**
En modo intérprete (proxy), la AI en JS consume el 37% del tiempo de turno (8.60 ms de 23.44 ms), frente al 19% con JIT (2.00 ms de 10.74 ms). El JS pasa de ser un quinto del turno a más de un tercio. El AI script es el componente más afectado (4.30x más lento), mientras que el C++ sufre una ralentización menor (1.70x) atribuible al overhead de las llamadas C++→JS (ScriptFunction::CallVoid, JS_GetProperty, etc.) que ahora pasan por el intérprete.

**Proyección grosera WASM:**
Asumiendo que en WASM:
- El código C++ corre ~1.5-2.0x más lento que nativo.
- El intérprete JS en WASM tiene rendimiento similar o algo peor que el intérprete nativo (dato clave a verificar, pero sin JIT en ambos casos la diferencia debería ser menor que en C++).

Escenario optimista (C++ 1.5x, JS 1.0x):
> 8.74 × 1.5 + 8.60 × 1.0 = **21.7 ms/turn** (10.9% del presupuesto)

Escenario conservador (C++ 2.0x, JS 1.5x):
> 8.74 × 2.0 + 8.60 × 1.5 = **30.4 ms/turn** (15.2% del presupuesto)

Escenario pesimista (todo 2.0x):
> 23.44 × 2.0 = **46.9 ms/turn** (23.4% del presupuesto)

En todos los escenarios, el tiempo por turno se mantiene **muy por debajo del presupuesto de 200 ms**. Incluso en el peor caso proyectado, la simulación correría a ~4.3x velocidad real (200/46.9), perfectamente jugable.

**¿El tiempo por turno en modo proxy se mantiene por debajo de 200ms?**
Sí, holgadamente. 23.44 ms es solo el 11.7% del presupuesto de 200 ms. Incluso con 4 AIs en vez de 2 (extrapolando linealmente la porción AI: 8.60 × 2 + 14.84 = 32.04 ms), seguiría siendo solo el 16% del presupuesto.

### Notas metodológicas

1. **Replay incompleto:** La partida fue interrumpida con `pkill`, por lo que el replay termina abruptamente. Se deshabilitó temporalmente el cómputo de hash de estado final en `Replay.cpp:331-333` para evitar el crash por serialización de estado corrupto. Esto no afecta las métricas de simulación por turno.
2. **Solo 2 AIs:** Es un "peor caso" moderado. Con 4 AIs petra, la porción JS crecería. Recomendación: repetir con 4 AIs.
3. **GC aumentado con JIT OFF:** 28 GCs vs 18 (+55%), lo que contribuye al overhead adicional.
4. **Git LFS:** Los archivos `.pmp` de mapas son punteros LFS. Solo funcionan mapas procedurales (`random/*`).
