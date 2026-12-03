# Spike 27 — Que el juego se vea como el juego

**Veredicto: GO**, con una reserva medida y declarada.

Objetivo: cerrar el punto 5 del «mínimo jugable» —disponer de assets
suficientes para una escena coherente— en las cuatro escenas que el port ya
recorre: menú principal, configuración de partida, sesión y resumen.

El Spike 26 dejó el juego entero jugable de principio a fin y pintado de
magenta. Este lo pinta.

---

## 1. Lo que se midió, y por qué es lo importante

La pieza que más va a durar de este spike no son las texturas: es la **sonda
del cierre observado**.

Hasta aquí, cada subconjunto de assets servido por HTTP se calculaba
recorriendo declaraciones —`<include>` de XML, referencias de actores, imports
de scripts—. Un cierre declarado sólo ve lo que se declara, y los Spikes 25 y
26 tropezaron dos veces con el mismo punto ciego: los directorios que el JS lee
por nombre y las páginas que `Engine.OpenChildPage` abre con una cadena. Las
dos veces el único síntoma fue **una línea de `CCacheLoader` perdida entre
cientos**.

El VFS, en cambio, sabe exactamente qué no encontró. La sonda lo registra —una
vez por ruta, etiquetado con la escena que había en pantalla— y distingue
cuatro tipos de fallo, porque no valen lo mismo:

| tipo | significa | ¿falta algo? |
|---|---|---|
| `cache` | `CCacheLoader` sin caché y sin fuente | sí: es la línea en la que un panel se vuelve magenta |
| `load` | el motor iba a leer el fichero | sí |
| `dir` | alguien enumeró el directorio | sí: es el punto ciego del Spike 25 |
| `stat` | comprobación de existencia | casi nunca: toda textura pregunta si tiene caché suelta |

Esa distinción no es cosmética. El cielo se resolvió gracias a ella (§4, P4).

**El primer inventario:** 255 rutas ausentes de verdad, de las cuales 249 eran
exactamente las líneas `CCacheLoader failed` del log. El inventario observado y
el criterio del GO resultaron ser el mismo conjunto medido dos veces.

## 2. Lo que se sirvió

| ronda | qué la motivó | ficheros | pull LFS |
|---|---|---|---|
| 1 | el inventario inicial | 254 | 211 objetos, 51,8 MiB |
| 2 | cascada + familias sorteadas | +35 y 3 directorios | 74 objetos, 3,3 MiB |
| 3 | cascada + el skybox | +6 y 1 directorio | 5 objetos, 4,4 MiB |

Grupo HTTP `scene-art`: **475 ficheros, 59,4 MiB**. Es el primer grupo del
proyecto cuya pertenencia no se dedujo de declaraciones sino que **se observó**.
Fueron 655 hasta que se vio que expandir un directorio arrastraba la textura
fuente junto a su `.cached.dds`, y el motor sólo lee la segunda: 182 peticiones
que el navegador pedía y tiraba (bitácora P5).

Conversión con ImageMagick a caché de archivo (`<fichero>.png.cached.dds`,
DXT5 sin mipmaps), que es el oráculo del proyecto desde el Spike 10 porque el
build WASM no lleva NVTT. La reserva que se declaró al pedir autorización —que
los normal maps podían crecer al convertirse— **no se materializó**: 31 MiB de
DDS frente a 51,8 MiB de PNG fuente en la primera ronda, porque DXT5 comprime
4:1 sobre RGBA y esos PNG eran de 24 bits.

## 3. El resultado

Cero rutas ausentes en las cuatro escenas del alcance, medido por la sonda:

| escena | `cache` | `load` | `dir` |
|---|---|---|---|
| `boot` | 0 | 0 | 0 |
| `pregame` | **0** | 0 | 0 |
| `splashscreen` | 0 | 0 | 0 |
| `gamesetup` | **0** | 0 | 0 |
| `loading` | 4 | 0 | 0 |
| `session` | **0** | 0 | 0 |
| `msgbox` | 0 | 0 | 0 |
| `summary` | **0** | 0 | 0 |

De 255 a 54 a 14 a 4, y las cuatro que quedan están fuera del alcance.

Las capturas —`spike27-menu-principal.png`, `spike27-gamesetup.png`,
`spike27-sesion.png`, `spike27-resumen.png`— son la evidencia visual: el menú
con su fondo sorteado, la configuración con la previsualización del mapa
renderizada, la sesión con su minimapa enmarcado, el retrato real de la
ciudadana ibera y el panel de comandos completo, y el resumen con sus emblemas
de civilización.

### La reserva, con su número

La pantalla de carga conserva 4 rutas, y no por descuido: son familias que el
motor **sortea** —un tip de un catálogo de 103, y las variantes de actor que
elige por `frequency`—. Servir el elemento observado no las cierra, porque la
corrida siguiente elegiría otro; cerrarlas exige servir sus directorios
enteros: **713 peticiones más y ~46 MiB**, que dejarían el perfil en 4.616.

Eso cruzaría el umbral y sería, además, exactamente lo que este proyecto lleva
seis spikes sin hacer: servir el catálogo del que sale la escena en vez del
cierre de la escena. La reserva está escrita en el propio driver, con su
motivo, para que sea una decisión y no un olvido.

## 4. El coste, y el gatillo del Spike 28

El número que se fijó de antemano para no discutirlo con el resultado delante:
si el perfil más pesado superaba las **~4.500 peticiones**, el Spike 28
empezaría por el empaquetado por escena en vez de por guardar/cargar.

| | peticiones | bytes |
|---|---|---|
| perfil `gamesetup` antes | 3.424 | 39,2 MiB |
| perfil `gamesetup` ahora | **3.903** | 106,3 MiB |
| umbral | 4.500 | — |

**No se supera.** El Spike 28 sigue empezando por guardar/cargar.

Con dos matices que conviene no perder:

1. El margen bajó de 1.076 a **597 peticiones**. La siguiente escena que se
   cubra probablemente lo cruce.
2. Cerrar la pantalla de carga lo cruzaría **hoy** (4.616). El gatillo no se
   ha esquivado: se ha medido dónde está.
3. Y hay un segundo número que el umbral no mira: los **bytes**, que pasaron de
   39 a 106 MiB. Eso no cuenta para el gatillo, pero es lo que se nota al
   arrancar: cada puerta de navegador tarda ahora entre 40 y 70 minutos, tres
   veces más que antes (bitácora P6).

## 5. Lo que este spike deja para siempre

La sonda. `-asset-probe` más `WasmDumpMissingAssets()` convierten en detectable
cualquier asset que falte en el futuro, que es justo lo que costó dos spikes
descubrir a mano. Y el driver con `--go` convierte esa medida en puerta: el
criterio no es «se ve bien» sino cero rutas, contadas por el motor.

## 6. Regresiones

Los cuatro oráculos headless con la sonda dentro del motor: 200/200, 501/501,
60/60 y 60/60. Las cuatro puertas visuales anteriores —26, 24B, 24A y 22— en
verde con el arte servido.

Una precisión sobre el 24B: el `sha256` que publica es el del replay que graba
en esa corrida, y cambia entre corridas porque el destino del `walk` se cuantiza
a partir del píxel real del gesto. El oráculo no es ése sino el congelado
`spike24b_commands.txt`, que se verifica en headless y sigue 60/60.

La sonda está apagada por defecto: cuesta una rama por lookup y el replay
headless conserva su salida byte a byte.

## 7. Documentos

| Documento | Para qué |
|---|---|
| `27-arte-de-escena/GUIA_REPRODUCIBILIDAD.md` | Fases 0, A, B y C con los comandos exactos |
| `27-arte-de-escena/BITACORA_PROBLEMAS.md` | Siete problemas, incluidos el grupo huérfano de perfil, el cielo que no pasa por `CCacheLoader` y la deduplicación que lo deshizo |
| `27-arte-de-escena/arte-de-escena.txt` | La lista explícita del cierre, con sus tres rondas comentadas |
| `27-arte-de-escena/spike27-cierre-observado.json` | El inventario medido |
