# Spike 29 — cobrar la palanca del frame

**Fecha:** 2026-09-06 · **Estado:** GO — el port es jugable a velocidad de juego

> **El juego va a 60 fps.** El menú principal pasó de 14,2 a 60,0 fps, la
> configuración de partida de 5,3 a 60,0 y la sesión de juego de 2,7 a 55,8,
> con el hilo principal libre entre el 55 % y el 84 % del tiempo. En
> milisegundos de CPU por frame: 69,4 → 3,1; 185,3 → 2,4; 359,7 → 5,7.
>
> Tres cambios, ninguno específico de este motor y ninguno inventado aquí:
> no llamar a `glGetError()` en WebGL, definir `NDEBUG` y compilar con `-O3`.
> Los tres estaban ya escritos en el árbol como excepciones deliberadas para
> el target Emscripten; el spike los retira uno a uno, midiendo cada uno por
> separado y pasando los cuatro replays golden después de cada paso.
>
> **Ningún hash se movió.** Ni con `NDEBUG`, que apaga `assert()`, ni con
> `-O3`, que reescribe el código generado de todo el motor. Eso es el
> resultado más informativo del corte: si `-O3` hubiera movido un golden
> habría significado comportamiento indefinido en el camino determinista.

El Spike 28 midió y no tocó nada. Éste cobra lo que aquél midió. El punto 6
del «mínimo jugable» —que se pueda jugar a una velocidad razonable— queda
cerrado.

## 1. El resultado, en una tabla

Escenario: GPU Intel UHD real (no SwiftShader), Chrome 149 headless, lienzo
1024×768, mapa Mainland aleatorio de dos jugadores (iber/gaul) con una IA. Cada
fila es una tanda completa de tres escenas medida el mismo día con el mismo
instrumento; la dispersión entre arranques de Chrome en esta máquina es del
orden del 10 %, así que sólo se comparan tandas de la misma sesión.

| escena | tanda | fps | CPU/frame p50 | ocupación |
|---|---|---|---|---|
| **menú principal** | antes | 14,19 | 69,4 ms | 100 % |
| | A — sin `glGetError` | 59,87 | 11,3 ms | 69 % |
| | B1 — `NDEBUG` | 60,00 | 9,1 ms | 57 % |
| | B2 — `-O3` | 60,00 | 3,0 ms | 19 % |
| | C — buffer reutilizado | 60,00 | **3,1 ms** | 19 % |
| **configuración** | antes | 5,33 | 185,3 ms | 101 % |
| | A | 59,45 | 15,8 ms | 97 % |
| | B1 | 59,79 | 15,4 ms | 94 % |
| | B2 | 60,00 | 2,5 ms | 16 % |
| | C | 60,00 | **2,4 ms** | 16 % |
| **sesión de juego** | antes | 2,74 | 359,7 ms | 101 % |
| | A | 4,63 | 192,7 ms | 101 % |
| | B1 | 4,42 | 198,3 ms | 101 % |
| | B2 | 55,83 | 6,0 ms | 47 % |
| | C | 55,77 | **5,7 ms** | 45 % |

Los factores de punta a punta: **22× el menú, 77× la configuración y 63× la
sesión**. La ocupación —la fracción del tiempo que el hilo principal pasa
dentro del bucle del motor— es el número que dice que ahora hay margen: era del
100 % en las tres escenas y ahora va del 16 % al 45 %.

El arranque también cambió, sin haberlo perseguido. Medido dentro de la misma
corrida de la escena `sesion`, que hace siempre el mismo recorrido:

| hito | antes | después |
|---|---|---|
| primer frame del `CRenderer` | 11,58 s | **10,59 s** |
| partida viva | 58,04 s | **39,20 s** |

El primer tramo es descarga y compilación del wasm, y casi no se mueve: la red
manda ahí. El segundo —navegar dos menús y generar el mapa— pasa de 46,5 s a
28,6 s, y eso sí es trabajo de CPU.

## 2. Fase A — no llamar a `glGetError()` en WebGL

El motor llama `ogl_WarnIfError()` después de casi cada operación GL. Esa macro
sólo desaparece bajo `NDEBUG` (`lib/ogl.h`), y el build WASM no definía
`NDEBUG`. En un driver nativo la llamada cuesta nanosegundos; en WebGL obliga a
sincronizar con el proceso GPU y el Spike 28 la midió en **70-85 µs cada una**,
el 45 % de todas las llamadas GL del frame y el 46 % de su CPU.

El cambio es una línea:

```c
#if defined(NDEBUG) || OS_EMSCRIPTEN
# define ogl_WarnIfError()
```

Se hizo primero **por su perfil de riesgo, no por su tamaño**: no toca ningún
`assert()`, ningún `ENSURE()` y ningún camino de simulación, así que no puede
mover un hash. Es la parte de la palanca que se puede cobrar sin discutir nada.

Y cobra casi toda la que el Spike 28 había predicho: el menú **6,1×** (la
diferencial del 28 decía 7,3×) y la configuración **11,7×** (decía 10,8×). La
sesión, **1,9×**, clava la predicción.

Una observación que importa para leer el resto: tras la fase A las dos escenas
de menú ya tocan el techo de 60 fps del navegador, con la ocupación al 69 % y
al 97 %. A partir de aquí los fps dejan de medir nada en esas dos escenas y lo
que hay que mirar es la CPU por frame y la ocupación.

## 3. Fase B1 — `NDEBUG`, y el argumento que lo desbloquea

`build/premake/premake5.lua` excluía a propósito los dos defines de release
para el target Emscripten:

```lua
if not _OPTIONS["emscripten"] then
    -- The golden-verified WASM builds define neither (they mirror
    -- wasm-libs/build_engine.sh, which never passed them).
    defines { "NDEBUG", "CONFIG_FINAL=1" }
end
```

La cautela era razonable —`NDEBUG` apaga `ASSERT()` y cambia `Fixed.h`,
`Grid.h`, `Los.h`, `PriorityQueue.h` y el pathfinder— pero se apoyaba en una
premisa que no se sostiene mirándola de frente: **los goldens los produjo el
binario nativo, y el build nativo de release siempre ha definido los dos**. Que
el WASM sin `NDEBUG` reprodujera esos hashes byte a byte ya era, desde la fase
1 del proyecto, la prueba de que estos dos defines no llegan al camino
determinista. Los dos lados de esa comparación llevaban dos años discrepando en
`NDEBUG`.

Así que el cambio es **quitar la excepción**, no añadir una segunda: todos los
targets quedan con el mismo estado de preprocesador en release. Lo mismo se
añadió a `wasm-libs/build_engine.sh`, que es el build que corren las puertas,
para que lo que se verifica sea lo que se describe.

Lo que compra en el navegador es exactamente el resto de la familia de
`glGetError`: el chequeo posterior a `SwapBuffers` en `gl/SwapChain.cpp` pasa a
ser opcional (`gl.checkerrorafterswap`) y `gl/Device.cpp` deja de forzar
etiquetas de depuración. Menú de 11,3 a **9,1 ms** y del 69 % al 57 % de
ocupación. La configuración y la sesión no se mueven más allá del ruido.

`CONFIG_FINAL` va con él porque va con él en todas partes; en el árbol de hoy
no lo lee nadie.

## 4. Fase B2 — `-O3`, que era la grande y no estaba en el perfil

`--minimal-flags` existe para recortar los avisos y el endurecimiento que el
build nativo de *nix añade, y de paso —en la misma condición— se lleva por
delante `optimize "Speed"`. El workspace Emscripten pasa esa opción, así que
**todo el motor se compilaba sin `-O` ninguno**: un build de release en todo lo
demás, entregando código `-O0` a un navegador.

No era una decisión sobre el target: era la consecuencia de una opción pedida
por su otra mitad. Dejar que el build Emscripten vuelva a `optimize "Speed"` le
da `-O3`, que es **con lo que está compilado el binario nativo que produjo los
goldens** (`0ad/build/workspaces/gcc/simulation2.make`). Los goldens juzgan
ahora los dos lados al mismo nivel de optimización, y siguen verdes.

En el navegador es el cambio grande, y no donde apuntaba el perfil:

| escena | B1 | B2 (`-O3`) |
|---|---|---|
| menú | 9,1 ms · 57 % | **3,0 ms · 19 %** |
| configuración | 15,4 ms · 94 % | **2,5 ms · 16 %** |
| sesión | 198,3 ms · 101 % | **6,0 ms · 47 %** |

La sesión pasa de 4,4 a **55,8 fps**. Con `glGetError` fuera, el 100 % del
frame de la sesión era código C++ del motor sin optimizar.

También corre más rápido el replay determinista, medido con el método del Spike
28 (dos replays de la misma cabecera y distinto número de turnos, y se despeja
`t(n) = arranque + n · coste_por_turno`):

| | arranque | por turno |
|---|---|---|
| WASM antes (Spike 28) | 25,6 s | 47,8 ms |
| WASM hoy | **17,6 s** | **34,3 ms** |
| Nativo con JIT (referencia) | 9,8 s | 6,0 ms |

La simulación WASM consume ahora el **17 %** del presupuesto de turno de 200 ms,
donde antes consumía el 24 %.

## 5. Fase C — el segundo sumidero, que ya no lo era

El traspaso traía la fase C escrita: con `getError` fuera la sesión se quedaría
en ~180 ms y el perfil señalaba `UploadDynamicBufferRegionImpl`, el 64,4 % del
total, porque WebGL no tiene `glMapBuffer` y el parche del port copia cada
región a un `std::vector<u8>` que se crea y se destruye **en cada subida**.

Al llegar aquí esa premisa había caducado. Re-perfilar la sesión sobre el
binario `-O3` —lo que el propio traspaso mandaba hacer después de cada paso—
da otro reparto:

| | self | total |
|---|---|---|
| **inactivo** | **47,7 %** | — |
| `js::RunScript` | 6,0 % | 16,1 % |
| `bufferSubData` (la subida de verdad) | 5,5 % | — |
| `UploadDynamicBufferRegionImpl` | **1,5 %** | 8,3 % |
| `CSimulation2::Update` | — | 11,8 % |
| `CRenderer::RenderFrame2D` | — | 10,5 % |
| `CAIWorker::GetCommands` | — | 9,3 % |

El `allocator_traits<…>::construct/destroy` que sumaba el 15,8 % del self-time
a `-O0` **ha desaparecido del perfil**. Lo que queda debajo de la subida de
buffers es `bufferSubData`, que es la llamada WebGL real y no se puede quitar.

El cambio se hizo igualmente —reutilizar un buffer entre llamadas en vez de
pedir memoria en cada una— y se midió: la sesión pasa de 6,0 a **5,7 ms** y la
ocupación del 47 % al 45 %. **Está dentro de la dispersión entre corridas y no
se reclama como mejora**; se conserva porque quita una petición de memoria del
camino caliente y porque con cientos de unidades la carga volverá a cambiar. No
se le inventa un número que no tiene.

## 6. Lo que esto no arregla

- **No es un veredicto sobre escenas grandes.** La sesión medida es Mainland
  con dos jugadores y una IA. El coste por turno crece con el número de
  unidades y habrá que volver a medir; medir una escena es hoy rutina
  (`spikes/28-presupuesto-de-frame/`).
- **El arranque sigue siendo 39 s** hasta tener partida, de los cuales 10,6 s
  son descarga y compilación del wasm y los otros 28,6 s son navegar dos menús
  y generar el mapa. Ese segundo tramo es trabajo de CPU, no red: la descarga
  entera termina antes del primer frame (Spike 28, fase 0).
- **La sesión es la única escena que no llega a 60 fps.** Se queda en 55,8 con
  el 45 % de ocupación: el techo ya no es el hilo principal.
- `--minimal-flags` sigue quitando los avisos (`-Wall`, `-Wextra`) del build
  WASM. Este spike sólo le devolvió la optimización.

## 7. Veredicto

**GO.** Tres cambios, cada uno medido por separado, cada uno con las cuatro
puertas headless antes y después, y las cuatro visuales al cierre. El punto 6
del «mínimo jugable» —jugar a una velocidad razonable— queda cerrado: las tres
escenas del recorrido van a 60, 60 y 56 fps con el hilo principal mayormente
libre.

Lo que queda del «mínimo jugable» es guardar y cargar. Y la lección que se
lleva el corte, que no es sobre rendimiento: **las tres palancas eran
excepciones que el port se había puesto a sí mismo**, cada una con su comentario
explicando por qué, y las tres se retiraron con el mismo argumento —que el
binario nativo que produce los goldens nunca las tuvo—. Ninguna hacía falta
para que los hashes cuadraran; hacían falta mientras nadie las hubiera
comprobado.
