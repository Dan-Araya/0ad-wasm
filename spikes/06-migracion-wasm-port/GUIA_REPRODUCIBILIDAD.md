# Guía de reproducibilidad — Migración de parches sombra a `wasm-port`

**Objetivo:** repetir de principio a fin la migración (parches sombra →
commits con guards en la rama `wasm-port`, con regresión byte-exacta tras cada
paso) **sin caer en los problemas** de `BITACORA_PROBLEMAS.md`. Cada paso
explica por qué se hace así y qué problema evita (→ Bitácora #N).

El camino feliz asume el estado de cierre de la Fase 1 (spike 05): build WASM
funcionando con copias sombra, binario nativo de referencia compilado, y los
artefactos de `wasm-libs/`. Si se parte del repo actual, la migración YA está
hecha (rama `wasm-port`, 13 commits) — esta guía documenta cómo se llegó y
sirve de plantilla para migraciones futuras del mismo estilo.

En toda la guía:

```sh
export ROOT=~/Escritorio/0ad-wasm     # rutas ABSOLUTAS siempre (→ #4)
source ~/emsdk/emsdk_env.sh
```

---

## 0. Auditar el estado real ANTES de congelar nada (→ #1)

No confiar en lo que digan los docs sobre el estado del árbol: verificarlo.

```sh
git -C "$ROOT" status --short          # repo wrapper
git -C "$ROOT/0ad" status --short      # repo interno: ¿worktree sucio? ¿qué rama?
git -C "$ROOT/0ad" branch -a
ls "$ROOT/0ad-patches/" 2>/dev/null    # ¿hay respaldos de cambios locales?
```

**Por qué:** aquí aparecieron 3 cambios sin commitear del spike 01, y uno de
ellos (`ps/Replay.cpp`) se compila DENTRO del build WASM. Todo lo que el
binario dependa debe quedar commiteado en `wasm-port` o la rama no es
autocontenida.

Verificar además que el binario WASM refleja el árbol actual (build
incremental por existencia → objetos stale posibles, → #7):

```sh
stat -c '%y %n' "$ROOT/0ad/source/ps/Replay.cpp" "$ROOT/wasm-libs/obj-full/ps_Replay.o"
# el .o debe ser MÁS NUEVO que el .cpp; si no: rm del .o + rebuild antes de seguir
```

---

## 1. Congelar el oráculo (Fase 0)

### 1a. Corrida nativa fresca y comparación con lo archivado

```sh
cd "$ROOT/0ad/binaries/system"
LD_PRELOAD="$ROOT/wasm-libs/native-shim/fs_status_shim.so" \
  ./pyrogenesis -replay="$ROOT/spikes/03-integracion/assets/commands.txt" -ooslog
# ~2 min; dumps en oos_logs/<fecha>/ (identificar el dir NUEVO por mtime)

D="oos_logs/$(ls -t oos_logs | head -1)"
( cd "$D" && for f in $(ls *.txt | sort); do echo "$f $(head -1 $f)"; done ) \
  > /tmp/hashes_native_fresh.txt
diff "$ROOT/wasm-libs/hash-comparison/hashes_native.txt" /tmp/hashes_native_fresh.txt
# → VACÍO obligatorio: el binario nativo se reproduce a sí mismo.
#   Si difiere: STOP — el punto de partida no es el que se cree.
```

**Por qué el shim:** el binario nativo es PRE-migración y aún tiene el bug de
`psSetLogDir` (parche 0006); es la última vez que se necesita. **Por qué una
corrida fresca:** demuestra que el oráculo es reproducible, no solo archivado.

### 1b. Congelar

```sh
cp /tmp/hashes_native_fresh.txt "$ROOT/wasm-libs/hash-comparison/GOLDEN_native.txt"
chmod 444 "$ROOT/wasm-libs/hash-comparison/GOLDEN_native.txt"
rm -rf "$D"    # el 1 GB de dumps ya no aporta; el golden es el artefacto
```

**Invariante:** el golden NUNCA se regenera. Si parece necesario regenerarlo,
algo se rompió — ese es precisamente el punto.

### 1c. Verificación rápida en vez de -ooslog (→ #2)

`-ooslog` bajo WASM cuesta 25-30 min y 1 GB por corrida; con ~10 parches el
plan se va a ~5 h. El motor ya trae un mecanismo equivalente:
`CReplayPlayer::TestHash` recalcula `ComputeStateHash(quick=false)` — el
MISMO hash de los dumps — por cada línea `hash <hex>` del replay.

```sh
cd "$ROOT/wasm-libs/hash-comparison"
./make_verify_commands.sh > verify_commands.txt      # commands.txt + 200 hashes tras cada `end`
chmod 444 verify_commands.txt
cp verify_commands.txt "$ROOT/spikes/03-integracion/assets/"   # entra al preload .data
bash "$ROOT/wasm-libs/build_engine.sh"               # relink para empaquetarlo (~2 min)
```

### 1d. Validar el mecanismo contra el build conocido-bueno (→ #2, #3)

```sh
bash "$ROOT/wasm-libs/verify.sh"
# → "REGRESSION OK (200/200)" OBLIGATORIO antes de usarlo como puerta.
```

**Por qué:** calibra empíricamente la sintetización (alineación turno↔hash) y
el parseo de salida. verify.sh no confía en el exit code del replay (TestHash
no aborta en mismatch): exige N × `hash ok` + 0 mismatch + "Replay complete"
+ exit 0.

---

## 2. Preparar la rama y la convención (Fase 1)

```sh
cd "$ROOT/0ad"
git checkout wasm-port        # el worktree sucio viaja (ramas en el mismo commit)
# 3 commits atómicos: Replay.cpp, ScriptContext.cpp, XmppClientStub.cpp
# (mensajes en inglés estilo upstream; los del wrapper en español)
```

**Convención de guards (decidir UNA vez):** `OS_EMSCRIPTEN` en
`lib/sysdep/os.h` + `ARCH_WASM32` en `lib/sysdep/arch.h`, al estilo del resto
de plataformas — no `#ifdef __EMSCRIPTEN__` disperso (es lo que pediría un
maintainer). Datos que la sustentan (verificar con
`emcc -dM -E -x c /dev/null | grep -E 'unix|linux'`):

- emcc predefine `__unix__` → `OS_UNIX=1` ya valía (el build linkea
  `os/unix/*`).
- emcc **NO** predefine `__linux__` → `OS_LINUX=0`; por eso el default de
  AIO se voltearía a 1 si no se lista Emscripten explícito (§3, parche 0009).
- `lib/precompiled.h` incluye `os.h` → el guard está disponible en todo TU.

---

## 3. El bucle de migración (Fase 2) — protocolo por parche

Para CADA parche, en este orden estricto:

```text
a. Editar 0ad/source/... en wasm-port (guard OS_EMSCRIPTEN salvo fixes portables)
b. Des-sombrar en build_engine.sh (quitar compile de la copia + su exclusión del filtro)
c. rm de objetos afectados (tabla abajo)                                   (→ #7)
d. bash $ROOT/wasm-libs/build_engine.sh      # rutas absolutas SIEMPRE     (→ #4)
e. bash $ROOT/wasm-libs/verify.sh            # 200/200 o no se avanza
f. Commit atómico en 0ad/ + commit en wrapper; verificar con git show --stat (→ #5)
```

Reglas de `rm` (el build es incremental por EXISTENCIA de objeto, sin
dependencias ni tracking de flags, → #7):

| Cambio | rm necesario |
|---|---|
| Un `.cpp` del árbol | `obj-full/<dirTope>_<basename>.o` (ej. `ps_GameSetup.o`) |
| Un header o un flag de compilación | `rm -rf obj-full errors` (rebuild completo ~4-5 min) |
| Des-sombrar una copia | ADEMÁS `obj-full/zz_patched_*.o` / `zz_stubs_*.o` (si queda, símbolo duplicado) |

Trampas de git a evitar (→ #5): tras `git rm X`, el borrado ya está en el
índice — NO volver a nombrar X en `git add` (anula todo el add, y con stderr
silenciado produce commits incompletos). Confirmar cada commit con
`git show --stat`.

Diagnóstico de builds "raros" (→ #4, #6): salida vacía en una cadena con
`| grep` = probable fallo tragado por el pipe — mirar mtimes de los objetos
(¿se recompiló ALGO?); y un `.err` no vacío solo es fallo real si falta su
`.o` (stderr incluye warnings).

### Orden de los parches (riesgo creciente) y su porqué

**Grupo 1 — inertes:**
1. `os.h` + `arch.h` (la convención; rebuild completo por ser headers del pch).
2. `debug.cpp` `%hs`→`%s` — **sin guard**: `%s` estrecho en printf wide es
   C99, válido en glibc/MSVC/musl; guardarlo sería duplicar format strings
   sin ganancia. (Quedan `%hs` en `ps/Pyrogenesis.cpp`, inalcanzables
   headless.)
3. `psSetLogDir` en `CReplayPlayer::Replay()` — **sin guard**, es un bug
   upstream (la ruta -replay nunca fija el log dir → recursión infinita con
   -ooslog). Se pone EN Replay() (código compartido) y no en main.cpp para
   servir a ambos entry points; con `if (psLogDir().empty())` para no pisar a
   quien ya lo fijó. En WASM es un no-op conductual (main_wasm lo fijaba
   antes) — por eso su verify no debe mover nada.
4. `MUST_INIT_X11` en GameSetup.cpp: añadir `OS_EMSCRIPTEN` a la lista de
   exclusión. Mata el stub de XInitThreads Y la dependencia de headers X11
   del sysroot (solo compilaba porque el sysroot los aportaba).
5. `lib/sysdep/os/emscripten/{emscripten,edbg,edir_watch}.cpp` — el hogar
   per-OS canónico (premake selecciona dirs explícitamente vía
   `sysdep_dirs`, no globbing → sin guard interno, como linux.cpp).
   Basenames prefijados para no colisionar con `dir_watch.cpp` de bsd/osx
   (→ #8). Mantener EXACTAMENTE la superficie de símbolos de los stubs que
   reemplazan (mismo comportamiento, cero cambio de hash). Los globales de
   módulos excluidos (g_GUI, g_AtlasGameLoop, g_SoundManager) NO van al
   árbol: son artefactos del set de objetos del link headless
   (quedan en `wasm-libs/stubs/PlatformStubs.cpp`).

**Grupo 2 — infraestructura:**
6. AIO: `config2.h` (`OS_LINUX || OS_OPENBSD || OS_EMSCRIPTEN → 0`; ¡ojo!:
   sin esto el default sería 1 porque Emscripten no es OS_LINUX) +
   `posix_aio.h` (`OS_ANDROID || OS_OPENBSD || OS_EMSCRIPTEN` define
   aiocb/LIO_* inline — patrón ya existente). Elimina el shim `aio.h` y el
   `-D` explícito. Rebuild completo (header + flag, → #7).
7. `source/main_wasm.cpp` (guard de archivo completo): réplica de la ruta
   -replay de main.cpp. Sin `psSetLogDir` ni creación de Logs (eso ya lo hace
   Replay() desde el parche 3). premake lista main.cpp explícitamente, así
   que el archivo nuevo es invisible al build nativo.
   `-fexceptions` NO se migra: es flag de build, no parche de código.

**Grupo 3 — vivos (de a uno, máximo cuidado):**
8. `ps/TaskManager.cpp`: guard quirúrgico en ctor (no spawnear workers) y en
   `Impl::PushTask` (ejecutar inline) — NO reemplazar el TU entero: la
   maquinaria de threads queda intacta para el resto de plataformas y el
   diff es mínimo. Semántica idéntica al stub (0 workers, futures síncronos).
9. `scriptinterface/ScriptContext.cpp` (commit propio): JSContext
   refcounteado compartido + JobQueue del creador, como diff mínimo sobre el
   árbol **conservando los comentarios upstream** (la copia sombra los había
   borrado — no migrar ese ruido). Puntos exactos: statics guardados arriba;
   adopción temprana en el ctor (antes de JS_NewContext); publicación tras
   `ENSURE(m_cx)` y tras `JS::SetJobQueue`; early-return con refcount en el
   dtor; `RunJobs` bombea SIEMPRE la cola compartida. Restricción documentada:
   el primer ScriptContext muere último (la ruta del replay lo cumple).

Al cierre de cada grupo: regenerar el respaldo
`git -C 0ad format-patch --no-signature -o ../0ad-patches main..wasm-port`
(+ README) y commitear el wrapper.

---

## 4. Segundo replay independiente (Fase 3)

**Por qué:** un solo escenario puede esconder coincidencias; el JSContext
compartido y el RangeManager main-thread merecen un mapa/seed/nº de AIs
distintos y un horizonte más largo.

### 4a. Generar la partida (binario nativo, sin shim — autostart SÍ corre InitVfs)

```sh
cd "$ROOT/0ad/binaries/system"
timeout 360 ./pyrogenesis -autostart="random/anatolian_plateau" \
  -autostart-seed=9001 -autostart-players=3 \
  -autostart-ai=1:petra -autostart-ai=2:petra -autostart-ai=3:petra \
  -autostart-aiseed=7 -autostart-player=-1 -autostart-nonvisual
```

Sintaxis EXACTA (→ #10): `-autostart-ai=JUGADOR:AI` — el parseo vive en JS
(`mods/public/autostart/cmd_line_args.js`) y los flags mal formados se
ignoran EN SILENCIO. Verificar la config efectiva en la línea `start` del
replay grabado (PlayerData debe mostrar las AIs) y desconfiar de turnos a
cientos por segundo (= sim vacía). `-autostart-player=-1` = observador.

Expectativas correctas (→ #11, #12): el replay grabado NO tendrá líneas `cmd`
(la AI corre dentro de la sim, determinista con AIseed); la partida puede
terminar sola con exit 0 (victoria) — mejor aún.

### 4b. Truncar + golden + verificación

```sh
R=$(ls -td ~/.local/share/0ad/replays/0.29.0/*/ | head -1)
awk '/^turn 501 /{exit} {print}' "$R/commands.txt" \
  > "$ROOT/spikes/03-integracion/assets/commands2.txt"   # corte limpio tras el end del turno 500

# Golden2: MISMO procedimiento de §1a-1b con -replay=...commands2.txt
#   → GOLDEN2_native.txt (501 hashes, chmod 444; sanity: 501 valores ÚNICOS)
# Sintetizar e integrar:
cd "$ROOT/wasm-libs/hash-comparison"
./make_verify_commands.sh GOLDEN2_native.txt \
  ../../spikes/03-integracion/assets/commands2.txt > verify2_commands.txt
chmod 444 verify2_commands.txt
cp verify2_commands.txt "$ROOT/spikes/03-integracion/assets/"
bash "$ROOT/wasm-libs/build_engine.sh"                    # relink
bash "$ROOT/wasm-libs/verify.sh" verify2_commands.txt 501 # ~25-30 min
# → "REGRESSION OK (501/501)"
```

Los assets NO necesitan reempaquetado extra: la guía del spike 05 §6 ya
empaqueta `maps/random/` completo, así que cualquier mapa random funciona.

---

## 5. Cierre (Fase 4) — checklist

- [ ] `wasm-libs/patched/` e `include/` no existen; `stubs/` solo con los
      globales de módulos excluidos.
- [ ] `build_engine.sh` compila el motor 100% desde `0ad/source` (rama
      `wasm-port`) + libs externas (`sm_full.a`, `libxml2.a`) — que
      legítimamente siguen fuera del árbol (artefactos de build).
- [ ] `0ad-patches/` = serie format-patch completa + README con tabla.
- [ ] `0ad/BUILD_WASM.md` en la rama (build desde cero, guards, pendientes).
- [ ] Docs del wrapper actualizados: WASM_LIBS.md (nota de actualización),
      spikes/README.md (cierre de fase), CLAUDE.md (reglas nuevas, incl. la
      trampa del build incremental).
- [ ] Sanity final: `verify.sh` (200/200) y `verify.sh verify2_commands.txt
      501` (501/501) sobre el estado final; worktree de `0ad/` limpio.

---

## 6. Inventario de resultados esperados

| Artefacto | Valor esperado |
|---|---|
| Rama `wasm-port` | 13 commits sobre `62e116340e`, worktree limpio |
| `verify.sh` (mainland) | REGRESSION OK (200/200), ~7 min |
| `verify.sh verify2_commands.txt 501` | REGRESSION OK (501/501), ~25-30 min |
| Golden 1: turno 0 / 199 | `ab2d513462b51b0b5e4ac4b297cd2427` / `1f72579f1cec45ba22833050eecdbf12` |
| Golden 2: turno 0 / 500 | `6304fca50b53ef73fac60cb2daabf4dc` / `9e26ef9d2154ffe4250163435168ab30` |
| Hashes únicos por golden | 200/200 y 501/501 (el estado evoluciona cada turno) |
| Fallos de compilación del build | exactamente el set per-OS/arch (28), con criterio ".err no vacío Y sin .o" (→ #6) |
| Verificación por parche | ~10-12 min (rm objetos + build incremental + verify) |

**Documentos relacionados:** `BITACORA_PROBLEMAS.md` (este spike),
`0ad-patches/README.md` (la serie), `0ad/BUILD_WASM.md` (rama `wasm-port`),
spike 05 (`GUIA_REPRODUCIBILIDAD.md` de la Fase 1, prerrequisito de esta).
