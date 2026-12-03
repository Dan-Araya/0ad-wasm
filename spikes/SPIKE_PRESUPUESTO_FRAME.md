# Spike 28 — dónde se va el frame

**Fecha:** 2026-09-06 · **Estado:** GO — reparto medido y publicado

> **El frame se va en `glGetError()`.** El motor llama `ogl_WarnIfError()`
> después de casi cada operación GL; esa macro sólo es un no-op bajo `NDEBUG`,
> y el build WASM **no define `NDEBUG` a propósito**. En OpenGL nativo la
> llamada es barata; en WebGL obliga a sincronizar con el proceso GPU y cuesta
> ~70-85 µs **cada una**. Son el 45 % de todas las llamadas GL del frame.
>
> Neutralizarla —lo mismo que haría `NDEBUG`, medido sin tocar el motor— deja
> el menú en **60 fps** (de 14,7), la configuración de partida en **54 fps**
> (de 5,3) y la sesión en **4,9 fps** (de 2,9).

Objetivo: **saber en qué se gasta el tiempo, sin escribir una sola
optimización**. El port está completo y jugable de principio a fin, pero en un
Chrome con GPU real va mortalmente lento. El spike termina con un reparto
medido y una recomendación; los arreglos son el corte siguiente, ya con datos.

## 0. El escenario, y por qué no es el de las puertas

Las puertas visuales de los spikes 26 y 27 corren sobre `--use-angle=swiftshader-webgl`,
un rasterizador por software. El síntoma que abrió este spike apareció en un
Chrome con **GPU real**, así que medir en SwiftShader habría medido otra cosa.

Se comprobó que `--headless=new` alcanza la GPU del equipo:

| modo | renderer que ve WebGL2 |
|---|---|
| puertas 26/27 | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)` |
| **este spike** | `ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)` |

Todas las medidas de aquí son con la Intel UHD real, en Chrome 149 headless,
canvas de 1024×768, mapa Mainland aleatorio de dos jugadores (iber/gaul) con
una IA, que es el escenario del Spike 25.

El instrumento es un envoltorio de `requestAnimationFrame` inyectado por el
driver **antes** que cualquier script del documento: el bucle del motor es
`emscripten_set_main_loop(MainLoopIteration, 0, 0)`, que en el navegador es un
rAF, de modo que envolver el callback da la duración de la iteración entera del
motor sin tocar una línea de C++.

## 1. Fase 0 — ¿estaba cargando o estaba jugando?

**Estaba jugando.** La descarga entera —125,2 MiB en 3.908 peticiones, cero
fallidas— termina **antes del primer frame**, a los 11,6 s, y después no se
pide un solo byte más en toda la partida.

### La línea de tiempo del arranque

| instante | hito | tramo |
|---|---|---|
| 0,02 s | `Page.navigate` | |
| 11,62 s | runtime inicializado | **11,6 s** de descarga + compilación del wasm |
| 12,58 s | modo gamesetup | 1,0 s |
| 13,76 s | **primer frame del `CRenderer`** | 1,2 s de `InitVfs`/`Init`/`InitGraphics` |
| 33,79 s | menú principal (tras cerrar el splash) | *incluye 15 s de observación* |
| 59,60 s | configuración de partida lista | *incluye 20 s de observación* |
| 82,97 s | clic en «empezar partida» | *incluye 20 s de observación* |
| 112,29 s | **partida viva** | **31,1 s de carga de mapa** |
| 183,90 s | la sesión responde a un gesto | *incluye 60 s de observación* |

Descontando las tres ventanas de observación deliberadas (55 s), el camino
completo de «pestaña en blanco» a «partida jugable» son **≈ 57 s**: 13,8 s de
arranque, 31,1 s de carga de mapa y unos 12 s de navegar dos menús.

Los 25,6 s de arranque medidos en Node (`MEDICIONES_PREVIAS.md`) **no se
reproducen aquí**: aquel arranque incluía cargar y preparar un replay de 3.481
turnos; el visual arranca en 13,8 s con la descarga incluida.

### El frame, escena por escena

Ventanas quietas: nadie toca el ratón, el motor corre solo.

| escena | fps | CPU/frame p50 | p95 | ocupación |
|---|---|---|---|---|
| splash sobre el menú | 7,85 | 113,8 ms | 164,0 ms | 100 % |
| **menú principal** | **14,47** | **68,1 ms** | 75,5 ms | 100 % |
| configuración de partida | 5,07 | 191,3 ms | 237,7 ms | 101 % |
| **sesión, quieta** | **2,89** | **337,0 ms** | 491,7 ms | 101 % |
| sesión con una unidad seleccionada | 2,41 | 439,4 ms | 501,2 ms | 101 % |

Tres lecturas, y las tres importan:

1. **La ocupación es del 100 % en todas.** El hilo principal no espera por la
   red, ni por la GPU, ni por el compositor: está quemando CPU dentro del bucle
   del motor. Lo que sobra en un frame de 337 ms no es latencia, es trabajo.
2. **El menú principal ya va a 14 fps.** Una escena sin simulación, sin IA, sin
   terreno y sin unidades —un fondo, ocho botones y dos paneles de texto—
   cuesta 68 ms de CPU por frame. Sea lo que sea lo que va lento, **está
   presente antes de que empiece la partida**.
3. **El coste escala con la escena, no con la simulación.** De menú (68 ms) a
   configuración (191 ms) hay un factor 2,8 sin que haya partida alguna
   corriendo; la configuración de partida es la escena con más objetos de
   interfaz del juego.

Y el dato que cierra la fase: la simulación WASM consume 47,8 ms por turno
(`MEDICIONES_PREVIAS.md`) sobre un presupuesto de 200 ms, y un turno son varios
frames. **La sesión gasta 337 ms por frame.** El sospechoso obvio ya estaba
descartado antes de empezar; ahora, además, hay una escena sin simulación que
va lenta igual.

## 2. Fase A — el arnés queda descartado

La sospecha era razonable y estaba escrita en el traspaso: `index.html` escribe
cada línea del motor en el DOM con `logDiv.textContent +=`, que es O(n²), y
además hace un `console.log` por línea. A eso se le añadió una segunda
sospecha que el traspaso no contemplaba: **el observador**. Un jugador no tiene
un depurador conectado, pero todas las medidas de este proyecto se toman con
CDP, y con el dominio `Runtime` habilitado cada `console.log` se serializa y
viaja por el WebSocket.

Cuatro corridas sobre la misma escena, con el **mismo instrumento inyectado por
el driver** —si cada arnés trajera el suyo, la comparación mediría las
diferencias entre los cronómetros—:

| escena | documento | observador | fps | CPU/frame p50 |
|---|---|---|---|---|
| configuración | `index-sinlog.html` | no | 5,76 | 172,1 ms |
| configuración | `index-medida.html` | no | 5,69 | 172,8 ms |
| configuración | `index.html` (espejo O(n²)) | no | 5,64 | 173,0 ms |
| configuración | `index-medida.html` | sí | 5,52 | 178,0 ms |
| configuración | `index.html` (espejo O(n²)) | sí | 5,49 | 180,6 ms |
| menú | `index-medida.html` | no | 14,93 | 65,9 ms |
| menú | `index.html` (espejo O(n²)) | sí | 14,82 | 66,4 ms |

**Ni el espejo de log ni el observador explican nada.** Entre la configuración
más barata y la más cara hay un 5 %, del orden de la variación entre corridas
(la misma escena dio 191,3 ms en la fase 0 y 172,8 ms aquí, un 10 % de
dispersión entre arranques distintos). Los 68 ms del menú y los 337 ms de la
sesión son del motor.

Un matiz que sí vale, y que reconcilia esto con lo que el traspaso avisaba: el
espejo es O(n²) **en el número de líneas acumuladas**, y en régimen
estacionario el motor apenas emite líneas (12 en 20 s). Donde el espejo se
paga es en el arranque y en las transiciones de escena, que es donde el Spike
27 lo vio dejar el navegador parado. No en el frame.

## 3. Fase B — el frame, por partes

Cuatro instrumentos, porque miden cosas distintas y ninguno solo cierra el
reparto. El perfilador dice **dónde**; el contador de llamadas dice **cuántas**;
la diferencial de `glGetError` dice **cuánto**; la resolución descarta el
relleno de píxeles.

### 3.1 El perfilador: siempre la misma función

Perfil de muestreo de Chrome a 250 µs sobre un segundo ejecutable enlazado con
la tabla de nombres (`enlaza_con_simbolos.sh`; los mismos objetos, el binario
de las puertas no se toca).

| escena | `getError` (self) | wasm del motor (self) | rama mayor (total) |
|---|---|---|---|
| menú | **84,7 %** | 8,6 % | `CGUIManager::Draw` 82,3 % |
| configuración | **87,3 %** | 6,6 % | `CRenderer::RenderFrameImpl` 98,6 % |
| sesión | **34,4 %** | 34,7 % | `UploadDynamicBufferRegionImpl` 64,4 % |

La pila es siempre la misma:

```
MainLoopIteration → CRenderer::RenderFrameImpl → … → ogl_WarnIfErrorLoc
                                                   → _glGetError → getError
```

### 3.2 El contador: el 45 % de las llamadas GL son `getError`

Envolviendo los métodos del prototipo `WebGL2RenderingContext` (parchear el
prototipo y no el objeto: ver P3 de la bitácora).

| escena | llamadas GL/frame | de ellas `getError` | ms/frame |
|---|---|---|---|
| menú | 1.727 | **787 (45,6 %)** | 66,9 |
| configuración | 5.339 | **2.438 (45,7 %)** | 188,2 |
| sesión | 4.050 | **1.827 (45,1 %)** | 335,8 |

El resto son `bindBuffer`, `bufferData`, `bufferSubData`, `uniform4fv` y
`vertexAttribPointer`, en proporción fija: **dos `getError` por operación
útil**, que es exactamente lo que produce un `ogl_WarnIfError()` después de
cada llamada.

Y el frame es proporcional al número de llamadas: 1.727 → 66,9 ms y 5.339 →
188,2 ms son 38,7 y 35,2 µs por llamada. **El coste está en cruzar la
frontera, no en dibujar.**

### 3.3 La diferencial: cuánto cuesta exactamente

`glGetError` neutralizado desde la página —devuelve `GL_NO_ERROR` sin ir al
driver, que es lo que el motor vería compilado con `NDEBUG`—, en pares de
corridas consecutivas para que la deriva entre arranques afecte a las dos:

| escena | hoy | con `getError` neutralizado | factor |
|---|---|---|---|
| menú | 66,9 ms · 14,69 fps | **9,2 ms · 59,95 fps** | **7,3×** |
| configuración | 188,2 ms · 5,28 fps | **17,4 ms · 54,26 fps** | **10,8×** |
| sesión | 335,8 ms · 2,88 fps | **179,5 ms · 4,86 fps** | **1,9×** |

El menú llega al tope de 60 fps del navegador con el hilo principal **libre el
42 % del tiempo** (ocupación 58 %). El número de llamadas GL no cambia (1.727
→ 1.768): lo que cambia es lo que cuesta cada una. Dividiendo, **cada
`glGetError` cuesta entre 70 y 85 µs** en esta GPU.

### 3.4 La resolución: no es relleno de píxeles

Splashscreen, la única escena a la que se llega sin pulsar nada, con lo único
distinto entre corridas siendo el lienzo (verificado en el JSON: `css` y
`buffer` a 512×384):

| lienzo | píxeles | ms/frame |
|---|---|---|
| 1024×768 | 786.432 | 108,8 |
| 512×384 | 196.608 (¼) | 110,7 |

Con **la cuarta parte de los píxeles el frame no baja**. Ni la GPU ni el
relleno son el problema.

## 4. Por qué está esto así, en el árbol

No es un descuido escondido: está escrito, con su motivo, en tres sitios.

**`source/lib/ogl.h`** — la macro sólo desaparece con `NDEBUG`:

```c
#ifdef NDEBUG
# define ogl_WarnIfError()
#else
# define ogl_WarnIfError() ogl_WarnIfErrorLoc(__FILE__, __LINE__)
#endif
```

Hay 24 en `renderer/backend/gl/DeviceCommandContext.cpp` y 19 más en
`ShaderProgram.cpp`, todas en el camino caliente.

**`build/premake/premake5.lua:281`** — el build WASM lo excluye a propósito:

```lua
if not _OPTIONS["emscripten"] then
    -- The golden-verified WASM builds define neither (they mirror
    -- wasm-libs/build_engine.sh, which never passed them).
    defines { "NDEBUG", "CONFIG_FINAL=1" }
end
```

**`build/premake/emscripten5.lua:62`** — y además el motor va sin optimizar:

```lua
-- Objects are compiled -O0 (--minimal-flags); -O2 here runs the
-- binaryen post-link optimizer, same as the manual scripts.
```

Es decir: el visual corre con **todo el C++ a -O0** y con las comprobaciones de
depuración de GL activas, porque así lo hacía `wasm-libs/build_engine.sh` y de
ahí salieron los goldens. La decisión era razonable cuando lo único que se
medía eran hashes; se vuelve cara en cuanto hay que dibujar.

Eso explica también el segundo sumidero del perfil de la sesión, que no es
`getError`: `UploadDynamicBufferRegionImpl` (64,4 % del total). WebGL no tiene
`glMapBuffer`, así que el parche del port copia cada región a un
`std::vector<u8> staging` **que se crea y se destruye en cada subida** —
`allocator_traits<...>::construct/destroy` suman ~15,8 % del self-time— y ese
código, a -O0, no se inlinea ni se elide.

## 5. El reparto, en milisegundos

Sesión quieta, mapa Mainland, dos jugadores, una IA, 1024×768, GPU Intel UHD:

| parte | ms/frame | cómo se sabe |
|---|---|---|
| `glGetError` (`ogl_WarnIfError`) | **≈ 156 ms (46 %)** | diferencial 335,8 → 179,5 |
| resto del motor | ≈ 180 ms (54 %) | lo que queda al neutralizar |
| └ subida de buffers + *skinning* en CPU | rama dominante | `UploadDynamicBufferRegionImpl` 64,4 % total, `CPUSkinnedModelVertexRenderer::UploadModelsData` 40,7 % |
| └ GUI 2D | `RenderFrame2D` 29,6 % total | |
| └ simulación y IA | menor | `js::RunScript` 2,4 % self |
| relleno de píxeles | **≈ 0** | ¼ de píxeles, mismo frame |
| red | **0** | cero peticiones tras el arranque |
| arnés y observador | ≈ 0 (< 5 %) | fase A |

Y en el menú principal, donde no hay simulación ni terreno, el reparto es aún
más simple: **el 85 % del frame es `glGetError`**.

## 6. Veredicto y recomendación

**GO.** El reparto está medido y publicado, y el sospechoso que abrió el spike
—la falta de JIT en la simulación— queda confirmado como inocente: la
simulación consume 47,8 ms por turno sobre un presupuesto de 200 ms, y el
frame se va en otra parte.

Para el corte siguiente, por orden de rentabilidad medida:

1. **Definir `NDEBUG` en el build visual** (o dar a `ogl_WarnIfError` una
   variante vacía bajo `OS_EMSCRIPTEN`). Es la palanca de 7-11× en los menús y
   de 1,9× en la sesión. **Cuidado:** `NDEBUG` también apaga `assert()`, y el
   comentario de `premake5.lua` avisa de por qué se evitó; hay que pasarlo por
   las cuatro puertas headless y las visuales antes de darlo por bueno. La
   alternativa quirúrgica —vaciar sólo `ogl_WarnIfError` en WASM— toca una
   macro y no cambia ningún `assert`, así que es la primera que hay que probar.
2. **Compilar el motor con `-O2`** en vez de `-O0` (`--minimal-flags`). No está
   medido en este spike y debería medirse antes de prometer nada, pero el
   perfil está lleno de `std::vector` y `allocator_traits` que a -O0 no se
   eliden.
3. **Reutilizar el buffer de *staging*** de `UploadDynamicBufferRegionImpl` en
   vez de crear y destruir un `std::vector<u8>` por subida.
4. Sólo después, y si hiciera falta: `turnLength`, LOD, aliviar la IA. Ninguna
   de ellas aparece en las medidas como el problema.

**Lo que este spike NO hizo, por alcance:** no se tocó el motor, no hay
commits en `wasm-port` y las cuatro puertas headless siguen valiendo tal cual.
La única adición al árbol de build es un segundo ejecutable
(`bin/pyrogenesis-perfil.*`) que ningún arnés carga si no se le pide.
