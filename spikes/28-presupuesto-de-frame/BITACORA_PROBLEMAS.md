# Bitácora de problemas — Spike 28

Problemas encontrados al montar y correr las medidas, con síntoma, causa y
lección. Un spike de rendimiento tiene un riesgo propio y peor que el de los
demás: aquí un problema no rompe la corrida, la **falsea**, y el resultado
falso se parece mucho a un hallazgo.

## P1 — El escenario de las puertas no es el escenario del síntoma

**Síntoma.** El spike nace de «en un Chrome con GPU real va mortalmente
lento», pero las puertas visuales de los spikes 26 y 27 —el único arnés de
navegador que había— corren con `--use-angle=swiftshader-webgl`.

**Causa.** SwiftShader es un rasterizador por software. Medir el frame ahí es
medir la CPU dibujando píxeles, que es justo lo que el síntoma dice que NO
estaba pasando: el usuario tenía una GPU.

**Resolución.** Se comprobó que `--headless=new` alcanza la GPU real del equipo
y se hizo de ese el modo por defecto de `corre_medida.sh`, con `GPU=swiftshader`
disponible para reproducir el escenario de las puertas:

| modo | renderer |
|---|---|
| `GPU=swiftshader` | `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)` |
| `GPU=gpu` (por defecto) | `ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)` |

**Lección.** Un arnés heredado trae sus decisiones dentro. La primera pregunta
de un spike de rendimiento no es qué medir sino **dónde**, y la respuesta tiene
que ser el escenario del síntoma, no el que ya estaba montado.

## P2 — «Failed to fetch» en siete assets, otra vez

**Síntoma.** La primera corrida de la batería de la fase A murió en el arranque
sin dibujar un solo frame:

```
Aborted(WASM asset startup failed: startup: 7 asset(s) failed:
  /data/mods/public/simulation/templates/vision_revealers/40_meters.xml: Failed to fetch; ...)
```

**Causa.** Es el P5 del spike 26: procesos hijos del Chrome anterior que siguen
cerrando sockets cuando el siguiente ya está pidiendo 3.908 ficheros. Se
descartó el servidor como culpable en el momento —`serve_assets.py` seguía vivo
con un solo hilo y sin acumulación— y las corridas siguientes sobre el mismo
servidor arrancaron bien.

**Resolución.** Repetir la corrida. `corre_medida.sh` ya espera a que no quede
ningún proceso `chrome` (regla 14), y aun así el fallo aparece de vez en cuando.

**Lección.** Y la de verdad importante para este spike: **un arranque que
falla no es un arranque lento**. La primera lectura del síntoma fue «el arnés
con espejo de log es tan lento que ni arranca en 300 s», que encajaba
perfectamente con lo que se estaba buscando. Era falso: el motor había
abortado. En un spike de rendimiento, la hipótesis que uno lleva en la cabeza
encuentra confirmación en cualquier fallo; hay que leer el log antes de
celebrar.

**Reincidencia y arreglo.** El fallo salió cinco veces a lo largo del día y se
llevó por delante cuatro corridas, dos de ellas de una batería desatendida.
Ahora el driver distingue ese caso —sale con **código 3** cuando el log trae
`asset startup failed` o `Failed to fetch`— y `corre_medida.sh` repite la
corrida hasta tres veces (`INTENTOS`). Una batería de doce corridas ya no
pierde tres por un flake conocido desde el spike 25.

## P3 — El instrumento de GL impedía arrancar el motor

**Síntoma.** Con `--gl=contar`, los 3.903 assets cargaban bien (8,4 s), el
arranque llegaba hasta `SPIKE: Init() done` y ahí moría con
`JS-EXCEPTION: "Uncaught (in promise)"`. Sin el instrumento, la misma corrida
arrancaba en 11 s.

**Causa.** El instrumento envolvía el contexto WebGL así:

```js
const espia = Object.create(ctx);   // hereda el prototipo, parece el mismo
for (const nombre in ctx) espia[nombre] = envolver(ctx[nombre]);
return espia;                        // …pero NO es el mismo objeto
```

El razonamiento era que `Object.create` conserva la cadena de prototipos, de
modo que las constantes (`gl.TRIANGLES`) y el `instanceof` seguirían valiendo.
Y valen. Lo que no vale es la identidad: el glue de Emscripten no trata su
contexto como un objeto cualquiera —lo guarda, le añade propiedades al
habilitar extensiones y lo compara consigo mismo—, y un objeto derivado deja de
ser el mismo objeto.

**Resolución.** Parchear los métodos **en el prototipo**
(`WebGL2RenderingContext.prototype`) en vez del objeto. Así el motor recibe
exactamente el contexto que le da el navegador; sólo cambian las funciones que
hereda, y `this` sigue siendo el contexto real. Con eso el conteo funciona y no
distorsiona la medida (66,9 ms con contador frente a 65,9-69,3 ms sin él).

**Lección.** Un instrumento que se interpone entre dos piezas tiene que ser
transparente en las dos direcciones, y «parece el mismo objeto» no es «es el
mismo objeto». Cuando se puede elegir, se parchea el comportamiento (el
prototipo) y no la identidad (la instancia).

## P4 — `pgrep -f` encontrándose a sí mismo

**Síntoma.** Después de detener una batería, toda comprobación decía que seguía
viva: `pgrep -f bateria_faseB` devolvía siempre un PID, y `kill` fallaba con
código 1. Se llegó a desactivar el sandbox para matar procesos que ya estaban
muertos.

**Causa.** El comando que ejecuta la comprobación **contiene el patrón en su
propia línea de órdenes**. `pgrep -f` busca en la línea completa, así que el
`bash -c '… pgrep -f bateria_faseB …'` se encuentra a sí mismo. El diagnóstico
«sigue vivo» era un reflejo.

**Resolución.** Consultar con una clase de caracteres, que no puede coincidir
consigo misma: `pgrep -a -f "bateria_[f]aseB"`. Es el mismo truco clásico de
`ps aux | grep "[s]sh"`, y `corre_medida.sh` ya lo tenía resuelto por otra vía
(`pgrep -x chrome`, por nombre de proceso y no por línea de órdenes).

**Lección.** Una herramienta de diagnóstico que se incluye en lo que mide da
una respuesta que siempre es «sí». Vale para `pgrep` y vale, en este spike,
para el arnés: es la misma clase de error que la fase A fue a descartar.

## P5 — Una batería desatendida que se detiene sin avisar

**Síntoma.** La batería de la fase B quedó parada tras la séptima corrida y no
avanzó más, sin mensaje de error.

**Causa.** Se mató el Chrome de una corrida en curso desde fuera. El driver se
quedó esperando un WebSocket que ya no iba a abrirse, y con él el `bash` que lo
esperaba. La batería no murió: se quedó bloqueada, que es peor porque no se
distingue de «va lenta».

**Resolución.** Detener la batería entera y relanzar sólo lo que faltaba, con
`SALTAR_PERFIL=1` para no repetir los `.cpuprofile` ya tomados.

**Lección.** En una tanda larga, tocar los procesos de una corrida en marcha
cuesta más de lo que ahorra. Y conviene que las baterías puedan reanudarse por
partes: la de este spike lo permite con una variable de entorno, y eso convirtió
un percance en diez minutos en vez de en media hora.
