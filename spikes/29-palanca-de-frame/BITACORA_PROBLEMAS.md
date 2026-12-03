# Bitácora de problemas — Spike 29

Cinco. Ninguno tumbó el spike, pero dos costaron una tanda de medida y uno
cambió el alcance del corte.

---

## P1 — El reparto medido caduca en cuanto se quita el término dominante

**Síntoma.** El traspaso traía la fase C escrita y justificada: «con `getError`
fuera, la sesión se queda en ~180 ms y el perfil ya dice dónde:
`UploadDynamicBufferRegionImpl`, 64,4 % del total». Al llegar a esa fase, la
sesión no estaba en 180 ms sino en **6,0 ms**, y el perfil ya no decía eso.

**Causa raíz.** El perfil del Spike 28 se tomó con el motor entero a `-O0`. En
ese binario el `std::vector<u8>` que se crea y se destruye en cada subida es
caro de verdad —`allocator_traits<…>::construct/destroy` sumaban el 15,8 % del
self-time—, porque a `-O0` nada se inlinea ni se elide. A `-O3` ese coste
desaparece del perfil: `UploadDynamicBufferRegionImpl` baja a **1,5 % de self**
y lo que queda debajo de él es `bufferSubData`, que es la subida de verdad y no
se puede quitar.

**Resolución.** Volver a perfilar **antes** de escribir la fase C, que es lo
que el propio traspaso mandaba hacer («volver a medir después de cada paso: el
reparto cambia en cuanto se quita el término dominante»). El cambio se hizo
igualmente y se midió; el número está en el informe.

**Lección.** Un reparto de perfil es una foto de **un binario**, no de un
programa. Heredar la lista de sospechosos de un corte anterior sin volver a
medir es heredar también las condiciones en que se tomó. La fase C del
traspaso no estaba equivocada: estaba fechada.

---

## P2 — `pgrep -f` y `pkill -f` encontrándose a sí mismos

**Síntoma.** Dos veces, con dos caras distintas:

1. Esperando a que terminara el build del visual, `pgrep -f "make config=release"`
   siguió diciendo que seguía vivo diez minutos después de que hubiera
   terminado. Diez minutos de espera tirados.
2. `pkill -f serve_assets.py`, para limpiar antes de una corrida, mató el
   proceso que lo estaba ejecutando: el comando salió con **144** y sin una
   sola línea de salida.

**Causa raíz.** La misma en los dos casos: `-f` compara contra la **línea de
órdenes completa**, y la línea de órdenes del propio `pgrep`/`pkill` contiene
el patrón. En el segundo caso el shell que lo ejecutaba también lo contenía, de
modo que `pkill` se suicidó a través de su padre.

**Resolución.** `pgrep -x <nombre>` cuando se busca un proceso por nombre
exacto —lo que `corre_medida.sh` ya hacía, y por este mismo motivo (P4 del
spike 28)—, o un patrón que no case consigo mismo (`"serve_assets[.]py"`).
Para esperar un build, mejor una condición sobre el artefacto (`find -newermt`)
que sobre el proceso.

**Lección.** Esto ya estaba en la bitácora del Spike 28 y volvió a pasar. Vale
la pena decirlo como regla y no como anécdota: **ningún patrón de `-f` es
seguro si describe la tarea en curso**.

---

## P3 — El reintento del lanzador es ciego cuando se mide sin consola

**Síntoma.** La tanda de la fase C murió en la primera escena con «FALLO: el
motor nunca empezó a dibujar frames», lienzo negro y **cero líneas de log**.
Repetir exactamente la misma corrida, a mano, funcionó a la primera y dio el
mismo número que la tanda anterior.

**Causa raíz.** Es el flake de sockets del spike 26 (P5 de aquella bitácora),
pero disfrazado. `corre_medida.sh` reintenta cuando el driver sale con código
**3**, y el driver sólo devuelve 3 cuando **lee en la consola** el
`Aborted(WASM asset startup failed … Failed to fetch)`. Las escenas `menu` y
`gamesetup` se miden con `--sin-consola` a propósito —un jugador no tiene un
depurador conectado—, así que no hay consola que leer: el mismo fallo llega
como un timeout genérico, el lanzador no lo reconoce y `set -e` tumba la tanda
entera.

**Resolución.** `bateria_medida.sh` reintenta cada escena una vez por su
cuenta, sin depender del código de salida.

**Lección.** Un mecanismo de reintento que depende de un canal de diagnóstico
deja de existir en cuanto se apaga ese canal. Y la medida que apaga el canal es
justo la más realista, así que es la que se queda sin red.

---

## P4 — Los dos builds ignoran los cambios de flags, cada uno a su manera

**Síntoma.** Riesgo evitado, no fallo consumado: una tanda que hubiera medido
el binario anterior y salido idéntica a la de antes.

**Causa raíz.** Dos mecanismos distintos y los dos ciegos al mismo cambio:

* `wasm-libs/build_engine.sh` es incremental **por existencia del objeto**
  (`[ -f "$out" ] && continue`). Añadir `-DNDEBUG` o `-O3` no recompila nada.
* El makefile de premake sí lleva dependencias (`-MMD`), pero sobre **fuentes y
  cabeceras**. Un `DEFINES` o un `ALL_CXXFLAGS` distinto en el `.make` no marca
  ningún `.o` como viejo.

**Resolución.** `rm -rf wasm-libs/obj-full` y `rm -rf build-premake-wasm/visual/obj`
en cada fase que tocó flags. Está escrito en la guía como paso obligatorio, no
como consejo.

**Lección.** «Incremental» describe qué mira el build, no qué garantiza. Los
dos de este proyecto miran las fuentes; ninguno mira la línea de órdenes.

---

## P5 — Borrar un `.o` no garantiza volver a tenerlo

**Síntoma.** Para la fase A se borró `wasm-libs/obj-full/lib_ogl.o` con la
intención de recompilarlo con la macro nueva. El build lo intentó y falló, sin
detenerse: `build_engine.sh` compila con `|| true` y sigue.

**Causa raíz.** `lib/ogl.cpp` incluye `<glad/gl.h>`, que no está en los
`-I` del build headless. Ese objeto **nunca ha existido** en este build: el
motor headless no dibuja, y el enlace no lo echa de menos porque lo único que
define, `ogl_WarnIfErrorLoc`, no lo llama nadie sin renderer.

**Resolución.** Ninguna, salvo entenderlo: la lista de enlace se quedó en los
mismos 325 objetos de siempre, que es lo que había que comprobar. Las cuatro
puertas siguieron verdes.

**Lección.** En un build que tolera fallos de compilación por diseño —porque
hay 28 ficheros de otras plataformas que no pueden compilar aquí—, el número
que hay que vigilar no es «cuántos objetos se construyeron» sino **cuántos
entran al enlace**. El primero varía con la basura que quede en el directorio;
el segundo es el que define el binario.
