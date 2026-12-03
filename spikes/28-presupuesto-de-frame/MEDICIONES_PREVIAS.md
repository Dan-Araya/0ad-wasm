# Mediciones previas al Spike 28

Tomadas el **2026-09-06**, después de que la primera prueba del port en un
Chrome con GPU real resultara «mortalmente lenta, con pasos pegados». Son el
punto de partida del spike: no responden por qué va lento, pero descartan la
respuesta que todo el mundo daría.

## 1. El método: dos longitudes, no una

Medir un replay y dividir por sus turnos **mezcla el arranque con el juego**, y
en este motor el arranque es enorme. Con dos corridas del mismo replay a
distinta longitud se despeja:

```
t(n) = arranque + n · coste_por_turno
```

Ambas corridas usan `spikes/03-integracion/assets/commands.txt` (200 turnos) y
`commands_full.txt` (3.481 turnos), que comparten cabecera `start` byte a byte
—Mainland, dos jugadores, iber/gaul— y **no llevan hashes incrustados**, así
que no se paga el `ComputeStateHash` por turno que sí paga `verify.sh`.

## 2. Los números

| corrida | 200 turnos | 3.481 turnos |
|---|---|---|
| Nativo con JIT | 10,95 s | 30,63 s |
| WASM headless (Node) | 35,16 s | 191,86 s |

Despejado:

| | arranque | por turno (régimen) |
|---|---|---|
| Nativo con JIT | 9,8 s | **6,0 ms** |
| WASM sin JIT | 25,6 s | **47,8 ms** |
| factor | 2,6× | **8,0×** |

## 3. Lo que esto dice

**La simulación cabe.** El presupuesto de turno de 0 A.D. son 200 ms y la
simulación WASM consume **47,8 ms: el 24 %**. La premisa de viabilidad del
proyecto estimó ~12 % con un proxy nativo sin JIT; la realidad es el doble, no
un orden de magnitud. **La falta de JIT no explica lo que se ve en pantalla.**

**El arranque sí es enorme:** 25,6 s en Node, sin descargar nada. En el
navegador hay que sumarle bajar 109 MiB en 3.903 peticiones. Antes de culpar al
juego de ir lento conviene distinguir cuánto de lo observado era el juego
**todavía cargando**.

## 4. Dos avisos para quien repita esto

**El nativo tiene warmup de JIT y el WASM no.** En el nativo los primeros 200
turnos cuestan ~35 ms cada uno y los 3.281 siguientes 6 ms: arranca
interpretando y va compilando. Por eso una comparación a 200 turnos **favorece
al WASM** y da un factor 3,2× que no es el real. El de régimen es 8×.

**Esto es el caso fácil.** Mapa Tiny, dos jugadores, una IA, y los primeros 12
minutos de partida. El coste por turno crece con el número de unidades: estas
cifras son un suelo, no un techo.

## 5. Lo que NO está medido

Nada de lo que de verdad se sospecha ahora:

- cuánto cuesta un frame en el navegador, y qué parte es render, GUI o motor;
- cuánto cuesta el espejo de log del arnés (`index.html` hace
  `logDiv.textContent +=` por línea, que es O(n²), más un `console.log`);
- cuánto de los 47,8 ms es JS interpretado y cuánto peaje de WASM sobre el C++;
- cuánto pesa la IA Petra, que es JS puro y tiene un pico de ~117 ms registrado
  en las mediciones tempranas del proyecto.

## 6. Cómo reproducirlas

```sh
# Nativo (el binario del oráculo reproducible)
cd 0ad
/usr/bin/time ./binaries/system/pyrogenesis -mod=mod -mod=public \
  -replay=../spikes/03-integracion/assets/commands.txt
/usr/bin/time ./binaries/system/pyrogenesis -mod=mod -mod=public \
  -replay=../spikes/03-integracion/assets/commands_full.txt

# WASM headless. Ojo: el runner solo lee de MEMFS, así que el replay tiene que
# estar en el bundle preload; los de spikes/03-integracion/assets/ lo están.
cd wasm-libs/build
/usr/bin/time node pyrogenesis.js -replay=commands.txt
/usr/bin/time node pyrogenesis.js -replay=commands_full.txt
```
