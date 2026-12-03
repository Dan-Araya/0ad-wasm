# Spike 27 — Bitácora de problemas

## P1 — `/tmp` lleno de perfiles de Chrome, y una puerta que se degrada sin decirlo

**Síntoma.** La primera corrida del inventario arrancó, abrió Chrome y se quedó
ahí: ocho minutos sin una sola captura y sin un solo error. Cualquier comando
del entorno empezó a fallar con `ENOSPC` en el sistema de ficheros temporal.

**Causa raíz.** `/tmp` es un `tmpfs` de 3,8 GB y estaba al 100 %. Lo llenaban
diez perfiles de Chrome de puertas de spikes anteriores —`/tmp/0ad-spike25-profile`,
`/tmp/0ad-spike26-run2`, `/tmp/0ad-regress24b-profile`…—, entre 240 y 380 MB
cada uno. El perfil es donde Chrome guarda su Cache Storage, que es justo donde
el loader del spike 20 cachea los assets descargados: sin espacio, las
descargas fallan y el arranque no termina nunca.

**Resolución.** Borrar los perfiles de spikes cerrados (son `tmpfs`: se pierden
al reiniciar de todos modos) y relanzar. `corre_puerta.sh` usa un perfil propio
y lo borra antes de cada corrida.

**Lección.** Una puerta de navegador tiene una dependencia que no aparece en
ningún prerrequisito: espacio en `/tmp`. Y falla de la peor manera —callada—
porque el arnés espera un log que no va a llegar. Conviene mirar `df -h /tmp`
antes de acusar al código.

## P2 — El inventario no converge en una pasada: hay cascada y hay azar

**Síntoma.** Servidas las 255 rutas del cierre observado, la puerta volvió a
fallar: quedaban 54. Ninguna de ellas estaba en el inventario de la primera
corrida.

**Causa raíz.** Dos mecanismos distintos, y conviene no confundirlos.

*Cascada.* Un asset ausente detiene la carga en seco. Mientras
`art/actors/flora/trees/oak_hungarian.xml` no estaba servido, el motor nunca
llegaba a pedir `oak_hungarian_branches.xml`, que es un prop suyo. Al servir el
primer nivel, el motor llega más lejos y pide el segundo. No es un error del
inventario: es el inventario funcionando, sólo que la medida es por niveles.
Treinta y una de las 54 son de este tipo, y pesan 21 KB entre todas: el árbol
converge rápido porque cada nivel añade menos.

*Elección en tiempo de ejecución.* Las otras 23 son de tres familias que no
convergen nunca por medición: el menú **sortea** su fondo en cada arranque
(`ui/pregame/backgrounds/`, 15 candidatos), y la animación del agua **cicla**
por más fotogramas cuanto más dura la partida (`animated/water/{default,ocean}/`,
180 fotogramas). Lo que una corrida observa no es lo que pedirá la siguiente. Un
inventario observado tiene aquí exactamente el mismo punto ciego que un cierre
declarado, sólo que por el otro extremo.

**Resolución.** Las 31 de cascada se añaden fichero a fichero, que es lo que
corresponde a algo medido. Las tres familias de azar se cierran **por
directorio**, y el generador trata una entrada terminada en `/` expandiéndola a
sus ficheros. El pull fueron 74 objetos y 3,3 MiB: los fondos ya estaban en
local del grupo `pregame-backgrounds`.

**Lección.** «Observado» no quiere decir «completo». Un cierre observado es
completo respecto a lo que el motor hizo, no respecto a lo que puede hacer, y
hay tres formas de que eso no baste: la carga se detiene en el primer fallo
(cascada), la elección es aleatoria (fondos) o la elección depende del tiempo
(agua). Para las dos últimas, la unidad de cierre correcta no es el fichero
sino el directorio.

## P3 — Un grupo servido no es un grupo descargado

**Síntoma.** Cerrado por directorio el de los fondos del menú y convertidos los
quince, el menú principal seguía sobre fondo magenta y el motor seguía diciendo
que le faltaban `kush1_1..4.png`. Los quince `.cached.dds` estaban en el
overlay, en el índice y con su enlace en el árbol servido.

**Causa raíz.** Estaban en el grupo `pregame-backgrounds`, que **no pertenece a
ningún perfil**: nació en el Spike 20 como la demostración de que un grupo
descargado después de montar los mods se hace visible al VFS, y nunca se le
asignó un perfil porque nunca hizo falta. El filtro que impide duplicar
ficheros entre grupos los excluyó de `scene-art` por estar «ya servidos», sin
comprobar que ese grupo llegase a descargarse.

**Resolución.** `pregame-backgrounds` entra en el perfil `gamesetup`. El menú
es una escena como las demás y ése es su arte.

**Lección.** «Está en el índice» y «se descarga» son dos cosas distintas, y el
filtro de deduplicación entre grupos daba por buena la primera. Un grupo
huérfano de perfil es una trampa silenciosa: el fichero existe, el enlace
existe, el índice lo lista, y nadie lo pide nunca.

## P4 — El cielo no pasa por `CCacheLoader`

**Síntoma.** Con todo lo demás servido, quedaban cuatro rutas de
`art/textures/skies/cumulus/`, y tres de ellas como tipo `load` y no `cache`:
el motor pedía `front.dds`, no `front.dds.cached.dds`. El `.cached.dds` estaba
servido desde la primera ronda.

**Causa raíz.** El skybox no se carga por `CTextureManager`/`CCacheLoader` sino
con un `LoadFile` directo, así que quiere el `.dds` de verdad. Convertirlo a
caché de archivo —lo correcto para todo lo demás, porque el build WASM no lleva
NVTT— lo dejaba justamente invisible.

**Resolución.** Un prefijo `raw:` en la lista sirve el fichero tal cual. Se
aplica al directorio entero del skybox: son las seis caras de un cubo y que
falte una se ve.

**Lección.** El tipo del fallo era el dato: `load` y `cache` no significan lo
mismo y por eso la sonda los distingue. Con una sola categoría «falta esto»,
este caso habría costado una tarde de mirar por qué un fichero servido seguía
faltando.

## P5 — Deduplicar el índice dejó el cielo invisible otra vez

**Síntoma.** La puerta 26 murió en el arranque con «Failed to fetch» en siete
assets al azar. Al mirar por qué, apareció otra cosa: el grupo `scene-art`
servía 182 texturas fuente **además** de su `.cached.dds`. Expandir un
directorio recoge las dos, y el motor sólo lee la segunda: 182 peticiones que
el navegador pedía y tiraba, justo el peso que convierte una ráfaga en «Failed
to fetch».

Filtrarlas fue correcto y bajó el perfil de 4.083 a 3.901 peticiones. Pero la
corrida siguiente falló con dos rutas nuevas: `skies/cumulus/{back,front}.dds`.

**Causa raíz.** El filtro quitaba toda fuente que tuviera su `.cached.dds` al
lado, y el skybox es exactamente eso… salvo que está en la lista en modo `raw:`
porque el motor lo lee crudo (P4). El arreglo de un problema deshizo el del
anterior.

**Resolución.** El filtro respeta las rutas marcadas `raw:`. El perfil queda en
3.903 peticiones: las 182 duplicadas fuera, las dos del cielo dentro.

**Lección.** Una regla que dice «esto sobra porque hay otra copia» tiene que
saber por qué existía cada copia. Y lo que la cazó fue la propia puerta, en la
corrida siguiente: por eso el criterio del GO está en el código y no en la
lectura de una captura.

## P6 — Las puertas se han vuelto mucho más lentas, y hay que contarlo

**Síntoma.** Con el arte servido, cada puerta de navegador tarda entre 40 y 70
minutos, cuando antes eran 15-20. La del Spike 26, que arranca dos partidas,
pasó de ~25 minutos a más de una hora.

**Causa raíz.** No es un fallo: el perfil `gamesetup` pasó de 39 a 106 MiB. Bajo
SwiftShader, cada textura nueva se descarga, se descomprime y se sube, y la
generación del mapa compite con todo eso.

**Resolución.** Ninguna: es el precio del arte, y era previsible. Lo que sí
cambia es la operativa — los `timeout` de las puertas hay que dimensionarlos
para ~70 minutos, no para 30, y correr cuatro regresiones seguidas es ahora un
trabajo de varias horas.

**Lección.** El umbral que este proyecto vigila cuenta **peticiones**, y por
peticiones vamos sobrados (3.903 de 4.500). Pero el que se nota al usar el
juego son los **bytes**, y ésos se han triplicado. Conviene tener los dos
números a la vista cuando llegue la decisión del empaquetado.

## P7 — `pgrep -x chrome_crashpad_handler` no encuentra nada, nunca

**Síntoma.** El guardián de la regla 14 («esperar a que no quede ningún proceso
`chrome`») avisaba en cada corrida: *pattern that searches for process name
longer than 15 characters will result in zero matches*.

**Causa raíz.** `pgrep -x` compara con el nombre del proceso, que el núcleo
trunca a 15 caracteres (`TASK_COMM_LEN`). `chrome_crashpad_handler` tiene 23.
El patrón no casaba nunca: el guardián daba por limpio un sistema que podía no
estarlo.

**Resolución.** Buscar el crashpad handler por línea de órdenes (`pgrep -f`) y
el navegador por nombre exacto (`pgrep -x chrome`). Lo segundo importa: el
conector de GNOME es un `python3` con `chrome-extension://…` en su línea de
órdenes y no se va nunca, así que un `pgrep -f chrome` a secas esperaría para
siempre.

**Lección.** Un guardián que no puede fallar es un guardián que no se ha
probado. El aviso de `pgrep` estaba en pantalla desde la primera corrida.
