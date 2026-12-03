# Spike 24A — Unidad visible y animada

**Fecha:** 2026-08-28
**Resultado:** **GO para 24A** — la entidad estable 151
(`units/iber/support_civilian`) se dibuja con su actor femenino real, modelo
skinned de 46 huesos y animaciones esqueléticas observables. El clic y el
replay siguen siendo exactamente los del Spike 23: un comando, 60 hashes y
movimiento idénticos. La selección desde `page_session.xml` queda para 24B.

## 1. Pregunta del corte

El Spike 23 probó la frontera sincronizada, pero la unidad controlada era un
actor ausente. Este subspike debía responder una sola pregunta:

> ¿Podemos cerrar por HTTP los assets reales de la misma entidad 151 y
> demostrar cuerpo, skinning y animación sin alterar el comando ni los hashes?

No se cambió template, mapa, seed, IA, turno ni payload. Tampoco se intentó
abrir todavía la GUI de sesión.

## 2. Entidad y selección visual congeladas

La entidad ya cubierta por el replay resolvió de forma estable a:

| Dato | Valor |
|---|---|
| Entity | 151 |
| Template | `units/iber/support_civilian` |
| Phenotype | `female` |
| Actor | `units/iberians/citizen_female.xml` |
| Modelo principal | `art/meshes/skeletal/new/f_dress.dae` |
| Huesos | 46 |
| Selecciones observadas | `base,face-a,hair-shoulder,iber-female-1a,idle` |

El probe consulta `ICmpVisual`, `CUnit`, `CModel` y `CSkeletonAnim`; no deduce
la animación desde la simulación. El log `skeletal yes` exige una definición
PSA real instalada en el modelo.

## 3. Cierre visual medido

[`wasm-libs/gen_unit_151_assets.sh`](../wasm-libs/gen_unit_151_assets.sh)
parte de 16 objetos LFS explícitos y usa el `-archivebuild` nativo de 0 A.D.
para producir los formatos de runtime:

- cuatro PMD: vestido, dos variaciones de cabeza ejercitadas y casco;
- nueve PSA: tres idle base, walk/run, slaughter, gather meat y el par
  idle/walk de transporte de carne;
- tres texturas LFS seleccionadas más normal/specular compartidas;
- actor principal, cabeza, casco y 30 XML de variantes, incluida la inclusión
  transitiva `base_death_infantry.xml`;
- tres materiales y el efecto/programa GLSL `model`.

El índice HTTP contiene el grupo `replay-unit-151` con **61 archivos y
1.168.081 bytes**. El generador del Spike 20 lo añade al perfil `replay`; el
runtime de Node lee el mismo árbol local y Chrome lo descarga/cachea por la
revisión SHA-256 del índice.

## 4. Animaciones realmente ejercitadas

La IA de Mainland mueve a la ciudadana antes de la barrera y la deja en la
variante de transporte de carne al turno 50. Por eso el cierre no podía
limitarse a `walk_relax_f`:

1. `idle` y `walk` base aparecen al iniciar;
2. `attack_slaughter` y `gather_meat` ejercitan sus PSA durante el trabajo;
3. el clic humano cambia a `walk` dentro de `female_carry_meat`, que requiere
   `carry_meat_f.dae`;
4. al terminar vuelve a `idle`, resuelto por `idle_carry_meat_f.dae`.

El gate rechaza errores asociados a cualquiera de esos PMD/PSA, texturas o
materiales. Las referencias a props de mano no seleccionados y los actores de
otras entidades del mapa siguen fuera del perfil; esa deuda no se oculta en
las capturas.

## 5. Puerta de navegador

[`24-unidad-animada/cdp-spike24a.mjs`](24-unidad-animada/cdp-spike24a.mjs)
reutiliza la barrera y el replay canónico del Spike 23. Exige, en una sola
corrida:

- entity 151 y phenotype femenino;
- `f_dress.dae`, 46 huesos y `idle skeletal yes`;
- frame real presentado y barrera exacta en `CurrentTurn == 50`;
- mouse derecho real entregado como píxel SDL `(717,445)`;
- `walk skeletal yes` y movimiento causal desde la posición de publicación;
- un solo comando, 60 turnos y 60 hashes;
- comando y hashes byte por byte iguales a
  `23-human-command/spike23-commands.txt`;
- cero errores de los 61 archivos del cierre.

Resultado:

```text
SPIKE 24A BROWSER GATE OK
unit closure: 61 files, 1168081 bytes
replay sha256: db531e389d3d7a8a17ab65e0900cc75495a8ba17fac8bae1b3b1f382a96724a2
```

La diferencia del SHA respecto del archivo versionado del Spike 23 proviene
del timestamp que `CReplayLogger` escribe en el header; el gate compara las
líneas sincronizadas de comando y hash, no ese metadato.

## 6. Evidencia y regresión

| Puerta | Resultado |
|---|---|
| Chrome 24A | actor real, idle/walk skeletal, movimiento, 1 comando, 60/60 |
| Visual Node, comando | 60/60, 0 mismatch |
| Visual Node, Mainland | 200/200, 0 mismatch |
| Visual Node, Anatolian | 501/501, 0 mismatch |
| Headless, comando | `REGRESSION OK (60/60)` |
| Headless, Mainland | `REGRESSION OK (200/200)` |
| Headless, Anatolian | `REGRESSION OK (501/501)` |
| Cámara Chrome | zoom +32; paneo 30,130; 200/200 |

Artefactos versionados:

| Archivo | Contenido |
|---|---|
| `spike24a-idle.png` | Entidad 151 texturizada antes del gesto. |
| `spike24a-walk.png` | Frame posterior, con posición/pose cambiadas. |
| `spike24a-evidence.json` | Actor, huesos, animaciones, gesto, replay y grupo HTTP. |
| `cdp-spike24a.mjs` | Gate E2E y comparación contra el oráculo del Spike 23. |

## 7. Frontera honesta

Este GO retira la reserva «unidad invisible y sin animación» del Spike 23,
pero no significa catálogo completo ni sesión jugable:

- otras unidades/edificios siguen mostrando el material magenta de ausencia;
- varios props opcionales de herramientas/carga no forman parte del cierre;
- la entidad continúa preseleccionada por el probe C++;
- `page_session.xml`, `g_Selection`, paneles y minimapa no entraron.

## 8. Siguiente paso

**Spike 24B:** medir el cierre mínimo de `page_session.xml`, abrirlo sobre esta
misma sesión y hacer que un gesto real elija la entidad 151 por
`Engine.PickEntityAtPoint`/`g_Selection`. El comando y sus hashes permanecen
como oráculo: no hay razón para cambiar el escenario sincronizado.
