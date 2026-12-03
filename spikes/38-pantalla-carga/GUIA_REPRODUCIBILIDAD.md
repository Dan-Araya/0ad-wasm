# Pantalla de carga de la alfa de Mainland Tiny

Ejecutar desde la raíz del wrapper. Se necesita el paquete del Spike 34
con índice `6129c5db1aac1d37…`, Python 3, Node.js 22 y Chrome gráfico
con WebGL 2. Mantener la ventana de prueba en primer plano. El servidor
HTTP y DevTools escuchan en loopback.

## Generar la copia

```bash
spike=spikes/38-pantalla-carga
ref=build-premake-wasm/alpha-mainland-arte-v2
package=build-premake-wasm/alpha-mainland-carga
python3 "$spike/paquete.py" "$ref" "$package"
cmp "$ref/pyrogenesis-corregido.wasm" "$package/pyrogenesis-corregido.wasm"
cmp "$ref/asset-index.json" "$package/asset-index.json"
python3 spikes/35-entrega-http/integridad.py "$ref"
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
```

El destino debe ser nuevo. El empaquetador copia todo el árbol y verifica
tamaño y SHA-256 de las 6.962 entradas indexadas y el manifiesto de la
alfa antes de escribir el cargador y el HTML. Sustituye el bloque de descarga en el
JS de Premake después de comprobar el SHA-256 de ese bloque. Escribe
el HTML desde `wasm-libs/visual/index.html` y enlaza el JS con el nombre
que usa la alfa de referencia.

## Abrir la alfa en Chrome

```bash
python3 spikes/35-entrega-http/servidor.py 18188 "$package"
```

Abrir [la alfa de Mainland](http://127.0.0.1:18188/index.html?arg=-gamesetup&arg=-session-gui).
La pantalla fija aparece al mostrarse el HTML. El contador avanza al
escribir cada archivo completo en el sistema de archivos en memoria.
Durante la lectura local figura **Preparando el juego**. Cuando hay
transferencias de assets en curso figura **Descargando archivos**. Si
se combinan caché y red, el contador incluye los archivos de ambos
orígenes. Las etapas sin un total medible usan la barra indeterminada. Al aparecer el
primer cuadro interactivo, cerrar el aviso y abrir **Single-player →
Matches → Start Game!**. Debe aparecer **Cargando partida** hasta que la
sesión acepte entrada.

## Repetir la validación gráfica y el fallo HTTP

Detener el servidor manual si ocupa el mismo puerto. El arnés arranca
su propio servidor y un Chrome gráfico. Usar un directorio de salida
nuevo para que la primera visita tenga un perfil vacío. El reinicio
para las demás visitas conserva el perfil y el origen. DevTools aplica
100 Mbit/s de descarga, 20 Mbit/s de subida y 20 ms de latencia.

```bash
work=$(mktemp -d "$PWD/build-premake-wasm/validacion-carga.XXXXXX")
export WASM_ROUTE="$spike/recorrido.mjs"
export WASM_ACTIONS="$spike/medir.txt"
for visit in fria cache; do
  bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18188 19388 "$visit"
done
WASM_FAIL_ASSET=/icu/icudt68l.dat \
  bash spikes/36-arranque-diferido/correr.sh "$package" "$work" 18188 19388 fallo
```

La visita fría exige archivos preparados y transferencia de red. La
segunda exige archivos preparados desde Cache Storage y cero bytes
de assets descargados. En la tercera, el arnés fuerza una consulta HTTP
para un archivo y responde una sola vez con 503 mediante DevTools.
Debe verse el error con **Reintentar**, con el HTTP 503 en consola
y antes de que el motor presente su primer cuadro. El botón recarga
la URL y reutiliza lo que Cache Storage ya tiene.

En las tres visitas se comprueba que el lienzo vuelve a admitir
interacción, se abre Mainland Tiny templado (128, semilla 42, íberos
humanos contra Petra gala) y se verifica en el replay que la
trabajadora 151 recibe `gather` sobre las bayas 167. Las capturas, el
replay, `eventos.jsonl`, `chrome.log` y `servidor.log` quedan en cada
subdirectorio. Si Chrome o el servidor no arrancan, comprobar los
logs, el acceso del proceso a la sesión gráfica y los puertos.

## Resultado del 1 de diciembre de 2026

Chrome gráfico 158.0.8127.88 presentó el juego en WebGL 2 mediante
ANGLE sobre Intel UHD. Los contadores del cargador registraron estos
cuerpos decodificados.

| Visita | Archivos preparados | Bytes de red | Bytes de Cache Storage |
|---|---:|---:|---:|
| Fría | 6.962 | 465.522.439 | 0 |
| Mismo perfil | 6.962 | 0 | 465.522.439 |
| Después del 503 y del reintento | 6.962 | 1.338.016 | 464.184.423 |

El arnés verificó la retirada de la pantalla y la orden
`gather` de la trabajadora 151 sobre las bayas 167 en las tres visitas.
El índice, el binario WASM, el árbol de assets y los goldens pasaron
la comprobación de integridad. Los cuatro replays headless registraron
`REGRESSION OK` con 200, 501, 60 y 60 hashes.

- Descarga fría
- Preparación desde caché
- Error con el botón Reintentar
- Menú recuperado
- Cargando partida
- Partida interactiva
- Replay después del reintento
