# Bitácora de problemas — Migración de parches sombra a la rama `wasm-port`

**Fechas:** 2026-07-11 (noche) → 2026-07-12
**Contexto:** ejecución del MIGRATION_PLAN — mover los parches que vivían como
copias sombra fuera de `0ad/` a commits reales con guards `OS_EMSCRIPTEN` en la
rama `wasm-port`, usando el replay de 199 turnos como test de regresión
byte-exacto. Resultado final: 13 commits, 200/200 tras cada parche y 501/501 en
un segundo replay independiente.

Los problemas están en orden de aparición. Formato: síntoma → causa raíz →
resolución → lección.

---

## Fase 0 — Congelar el oráculo

### #1 — El estado de partida NO coincidía con lo que decía la documentación

**Síntoma:** WASM_LIBS.md afirmaba "0ad/ no fue tocado", pero `git status` del
repo interno mostró 2 archivos modificados sin commitear (`ps/Replay.cpp`,
`scriptinterface/ScriptContext.cpp`) más 1 sin trackear
(`lobby/scripting/XmppClientStub.cpp`), en la rama `spike/spidermonkey-wasm`.

**Causa raíz:** eran los 3 parches del spike 01 (hash final del replay
comentado, jit-off, stub de XmppClient) con los que se construyó el binario
nativo de referencia en junio. Nunca se commitearon; quedaron como estado
suelto del worktree. Crítico: **`Replay.cpp` modificado SÍ se compila dentro
del build WASM** (el `DIRS` de build_engine.sh incluye `ps/`), así que el
binario WASM "sin tocar 0ad/" dependía en realidad de un cambio sin versionar.

**Resolución:** (a) `0ad-patches/` ya contenía el respaldo con README que
documentaba origen y propósito de cada uno; (b) se verificó por mtime que
`obj-full/ps_Replay.o` (jul 11 13:51) era posterior a `Replay.cpp` (jun 18) —
el binario actual reflejaba el árbol modificado, no había divergencia oculta;
(c) los 3 parches se commitearon como los primeros 3 commits de `wasm-port`
para que la rama sea autocontenida.

**Lección:** antes de congelar un oráculo, auditar `git status` de TODOS los
repos involucrados y contrastar mtimes de objetos vs fuentes. "El árbol está
limpio" es una afirmación que se verifica, no se hereda de un doc.

---

### #2 — El coste de verificación del plan era inviable (~5 h solo en replays)

**Síntoma:** el plan pedía verificar con `-ooslog` tras CADA parche. Medido en
la guía del spike 05: la corrida WASM con `-ooslog` tarda **25-30 min** y
serializa ~1 GB por MEMFS. Con ~10 parches ⇒ ~5 horas solo de verificación.

**Causa raíz:** `-ooslog` paga dos costes que la verificación no necesita: el
dump de texto de debug por turno (DebugSerializer, lentísimo) y la extracción
de 1 GB de MEMFS a disco. Lo único que se compara es la primera línea de cada
dump (`State hash: <md5>`).

**Resolución:** leer `CReplayPlayer::TestHash` (ps/Replay.cpp) reveló que una
línea `hash <hex>` en el archivo de replay dispara
`ComputeStateHash(quick=false)` — **exactamente el mismo hash full** con el
que empiezan los dumps de -ooslog — y imprime `hash ok`/`hash MISMATCH` sin
abortar. Se sintetizó `verify_commands.txt` (= commands.txt + los 200 hashes
golden insertados tras cada `end`, ver `make_verify_commands.sh`) y
`verify.sh` corre eso en ~7 min. Mismos 200 valores comparados, ~4× más
rápido, cero dumps. `-ooslog` queda como herramienta forense para CUANDO algo
falle.

**Lección:** antes de industrializar el mecanismo de verificación de un plan,
buscar si el motor ya trae uno más barato que compare lo mismo. La
equivalencia se valida empíricamente: verify.sh se corrió primero contra el
build conocido-bueno (debía dar 200/200 — y dio) antes de usarlo como puerta.

---

### #3 — `hash MISMATCH` no aborta el replay

**Síntoma:** (detectado leyendo TestHash, no sufrido) un mismatch solo imprime
y sigue; el exit code del replay sería 0 igual.

**Causa raíz:** TestHash está pensado para diagnóstico, no como assert.

**Resolución:** verify.sh no confía en el exit code solo: exige
(a) exit 0, (b) `grep -c '^hash ok'` == N esperado, (c) 0 `MISMATCH`,
(d) "Replay complete" presente. El primer turno divergente se calcula como el
índice del primer resultado `hash` que no es `ok` (salen en orden de turno).

**Lección:** una puerta de regresión define éxito por contenido de salida, no
por exit code de un camino que no fue diseñado como test.

---

## Fase 2 — Migración de parches

### #4 — "Fallo" fantasma del parche 4a: el CWD persistente se comió el build

**Síntoma:** la cadena en background `rm -f wasm-libs/obj-full/ps_GameSetup.o
&& bash wasm-libs/build_engine.sh | grep … && verify.sh` terminó con exit 1 y
**salida completamente vacía**. Parecía una regresión del parche MUST_INIT_X11.

**Causa raíz:** el working directory **persiste entre llamadas** al shell, y
un comando anterior había hecho `cd …/0ad` (para commitear). Las rutas
relativas apuntaban a la nada: `bash wasm-libs/build_engine.sh` falló con
"file not found"… que fue **tragado por el `| grep`** del pipeline. Nada se
compiló y nada se verificó. La prueba: `ps_GameSetup.o` conservaba el mtime de
un build anterior (22:04), anterior a la edición del fuente — el objeto jamás
se rehizo.

**Resolución:** relanzar con rutas absolutas en todos los comandos de
build/verify. El parche verificó 200/200 al primer intento real.

**Lección doble:** (a) rutas absolutas SIEMPRE en cadenas de build (el CWD es
estado mutable compartido); (b) ante un fallo "imposible", mirar mtimes: si el
objeto no es más nuevo que el fuente, no se testeó nada — no hay regresión que
depurar, hay un build que nunca ocurrió.

---

### #5 — `git add` con una ruta ya borrada (git rm) anula TODO el add

**Síntoma:** dos veces. (1) `git add build_engine.sh patched/debug.cpp` falló
con "no concordó con ningún archivo". (2) Peor: con `2>/dev/null` el mismo
fallo fue silencioso y el commit resultante salió SIN build_engine.sh (se
detectó porque `git show --stat` mostraba 1 archivo en vez de 2).

**Causa raíz:** `git rm` ya deja el borrado EN el índice; volver a nombrar esa
ruta en `git add` es error (el archivo no existe en el worktree), y git add es
todo-o-nada: si una ruta falla, no stagea ninguna.

**Resolución:** tras `git rm <X>`, el commit posterior solo debe añadir los
archivos restantes (el borrado ya viaja en el índice). El commit incompleto se
reparó con `git add` + `git commit --amend --no-edit`.

**Lección:** verificar cada commit con `git show --stat` contra la lista
mental de archivos esperados; jamás silenciar stderr de comandos git en
cadenas compuestas.

---

### #6 — Falsa alarma: los `.err` del build contienen warnings, no solo errores

**Síntoma:** tras el primer rebuild completo, `find errors -size +0` listó 31
archivos, incluidos `ps_Profiler2.err` y `network_HttpServer.err`. Profiler2
se llama CADA turno del replay — si de verdad no compilaba, el replay habría
abortado… pero corría.

**Causa raíz:** build_engine.sh redirige **stderr completo** de cada emcc a su
`.err`; un archivo no-vacío puede ser solo warnings con objeto generado
correctamente.

**Resolución:** el criterio de fallo real es "existe `.err` no vacío **y NO
existe** el `.o` correspondiente". Con ese filtro, el set de fallos era
exactamente el esperado: 28 archivos per-OS/arch (w*/b*/o*/ldbg/e2k/x86_x64/
apic/ogl/HWDetect/CCmpExample…).

**Lección:** definir el criterio de éxito de cada fase del build por su
artefacto (el objeto), no por su ruido (stderr).

---

### #7 — El build incremental es por EXISTENCIA de objeto (sin dependencias)

**Síntoma:** (trampa conocida del spike 05, aquí sistematizada) tocar un
archivo del árbol y relanzar build_engine.sh NO lo recompila: el job se salta
con `[ -f "$out" ] && continue`.

**Causa raíz:** no hay tracking de dependencias ni de flags: ni mtimes de
fuentes, ni headers, ni cambios en la línea de comandos (p.ej. quitar
`-DCONFIG2_FILE_ENABLE_AIO=0` no invalida nada).

**Resolución (protocolo aplicado en TODA la migración):**
- Parche a un `.cpp` → `rm obj-full/<dir>_<base>.o` antes del build
  (ej.: `ps_Replay.o`, `ps_GameSetup.o`, `ps_TaskManager.o`,
  `scriptinterface_ScriptContext.o`, `lib_debug.o`).
- Parche a un header o cambio de flags → `rm -rf obj-full errors` (rebuild
  completo, ~4-5 min): se hizo para arch.h/os.h (parche 1) y AIO/config2
  (parche 5).
- Al des-sombrar, borrar TAMBIÉN el objeto de la copia sombra
  (`zz_patched_*.o`, `zz_stubs_*.o`): sigue en obj-full y el link lo
  recogería → símbolos duplicados.

**Lección:** documentado ahora en CLAUDE.md como regla de diseño. El coste de
un wipe completo (4-5 min) es SIEMPRE menor que el de perseguir un binario
stale.

---

### #8 — Colisión de nombres de objeto en el layout per-OS

**Síntoma:** (detectado en diseño, antes de sufrirlo) al crear
`lib/sysdep/os/emscripten/dir_watch.cpp` habría colisionado con
`os/bsd/dir_watch.cpp` y `os/osx/dir_watch.cpp`: build_engine.sh nombra los
objetos `<dirTope>_<basename>.o`, así que los tres serían `lib_dir_watch.o`
(hoy es benigno solo porque bsd/osx no compilan bajo emcc — carrera latente).

**Resolución:** basenames únicos con prefijo, siguiendo además la costumbre
upstream (ldbg/odbg/bdbg): `edbg.cpp`, `edir_watch.cpp`, `emscripten.cpp`.

**Lección:** el esquema de nombres de objetos del build script es global; al
añadir archivos nuevos, comprobar unicidad de basename dentro de cada `DIRS`.

---

### #9 — `UNUSED2` no existe en este codebase

**Síntoma:** el guard del ctor de TaskManager deja `numberOfWorkers` sin usar
bajo Emscripten; el reflejo fue usar `UNUSED2(x)` (convención histórica de
0 A.D.)… que `grep -rn 'define UNUSED2' source/` demostró inexistente hoy.

**Causa raíz:** el 0 A.D. moderno eliminó esas macros; el estilo actual es
comentar el nombre del parámetro (`void* /*context*/`).

**Resolución:** sin macro; el branch guardado simplemente no usa el parámetro
(sin -Wextra no hay warning, y el branch nativo queda intacto).

**Lección:** verificar con grep las convenciones "recordadas" antes de
usarlas: el estilo de un proyecto es el de HOY, no el de su historia.

---

## Fase 3 — Segundo replay independiente

### #10 — Los flags de AI del autostart se ignoraron en silencio

**Síntoma:** primera generación (`-autostart-ai:1=petra …`): la partida corrió
a ~190 turnos/segundo, llegó al turno 563.357 en 7 minutos y el replay tenía
0 comandos. El JSON de la línea `start` mostró la verdad: `"AI": false` en los
3 jugadores.

**Causa raíz:** la sintaxis correcta es **`-autostart-ai=1:petra`**
(PLAYER:AI como VALOR), no `-autostart-ai:1=petra`. El parseo de autostart
vive en JS (`binaries/data/mods/public/autostart/cmd_line_args.js`, no en
GameSetup.cpp) y los flags mal formados se ignoran sin error.

**Resolución:** regenerar con
`-autostart-ai=1:petra -autostart-ai=2:petra -autostart-ai=3:petra
-autostart-aiseed=7 -autostart-player=-1 -autostart-nonvisual`
(el `-autostart-player=-1` = jugador local observador, patrón documentado en
el propio cmd_line_args.js para partidas AI-vs-AI). Verificación inmediata:
PlayerData con `('petra', …)` × 3.

**Lección:** con autostart, validar la línea `start` del replay grabado (es
la configuración EFECTIVA), no los flags que uno cree haber pasado. Turnos a
centenares por segundo = simulación vacía.

---

### #11 — "0 líneas `cmd`" parecía un fallo y es lo NORMAL en partidas de AIs

**Síntoma:** incluso con las AIs bien configuradas, el replay grabado no tiene
ni una línea `cmd` en 501 turnos. Primera hipótesis (errónea): las AIs no
actúan.

**Causa raíz:** en 0 A.D. la AI corre DENTRO de la simulación (CCmpAIManager,
determinista con `AIseed` en los settings); el stream del replay solo graba
comandos de jugadores humanos/red. Confirmación: el commands.txt ORIGINAL del
spike (mainland, 2 AIs) tampoco tiene líneas `cmd` — 4.507 bytes = start +
200×(turn+end) exactos — igual que los replays viejos de junio.

**Resolución:** ninguna acción; el criterio de "partida con actividad real" no
es el conteo de cmds sino la evolución del estado: los 501 hashes golden
resultaron TODOS distintos entre sí.

**Lección:** entender qué graba el mecanismo antes de usar su contenido como
señal de éxito. El determinismo de la AI-en-sim es justamente lo que hace que
estos replays sirvan como test cross-plataforma.

---

### #12 — La partida terminó sola (exit 0, no timeout): rasgo, no bug

**Síntoma:** la generación con timeout 360 s salió con exit 0 (no 124): la
partida 3×petra en anatolian_plateau llegó a victoria natural en el turno
9.908.

**Resolución:** truncar a los turnos 0..500 con
`awk '/^turn 501 /{exit} {print}'` (el corte queda tras el `end` del turno
500). Los replays truncados son exactamente el caso que cubre el parche 0001
(hash final deshabilitado), así que reproducen sin crash.

**Lección:** un replay truncado limpio (después de un `end`) es un artefacto
de test perfectamente válido; la serie golden se corta donde uno decida.

---

## Meta

### #13 — El protocolo no encontró ninguna regresión: eso también es un dato

Los 8 parches migrados dieron 200/200 a la primera (el único "fallo" fue el
fantasma de #4). En particular los dos "vivos": TaskManager con 0 workers
(la ruta main-thread de CCmpRangeManager es determinista por diseño
multiplayer — ahora verificado también a 501 turnos con 3 AIs) y el JSContext
compartido (la restricción "el primer ScriptContext muere último" se cumple en
la ruta del replay). La clasificación inerte/infra/vivo del plan resultó
correcta, y el orden de riesgo creciente hizo que cada verificación acotara al
único parche nuevo.

**Lección:** cuando un plan de migración está bien clasificado por riesgo y el
oráculo es barato de consultar, la disciplina "un parche = un commit = una
verificación" cuesta poco (~10-12 min por parche con verify.sh) y convierte
cualquier futura regresión en bisecable por construcción.
