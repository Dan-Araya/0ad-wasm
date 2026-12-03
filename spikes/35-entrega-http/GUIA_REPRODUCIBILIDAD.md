# Repetir la entrega HTTP de la alfa de Mainland

Ejecutar desde la raíz del wrapper. Hace falta el paquete de Spike 34,
Chrome gráfico con WebGL 2, Node.js 22, Python 3.11 o posterior, curl, ripgrep y espacio
para una copia del paquete y el perfil de Chrome. Mantener Chrome al
frente y dejar libres los puertos de prueba. El servidor y DevTools se
usan en loopback. La ejecución medida usó Chrome 153.0.8010.36 y la
Intel UHD física.

```bash
spike=spikes/35-entrega-http
candidate=build-premake-wasm/alpha-mainland-arte-v2
reference=build-premake-wasm/alpha-interna-spike33
work=$(mktemp -d "$PWD/build-premake-wasm/entrega-http.XXXXXX")
python3 "$spike/integridad.py" "$reference" "$candidate"
bash "$spike/correr.sh" "$candidate" "$work" 18135 19335 fria
bash "$spike/correr.sh" "$candidate" "$work" 18135 19335 cache
python3 "$spike/integridad.py" "$reference" "$candidate" "$work/paquete"
diff -qr "$candidate" "$work/paquete"
sha256sum -c spikes/31-mainland-jugable/validacion-alfa/framebuffer-pass/goldens.sha256
git -C 0ad status --short --branch
git -C 0ad rev-parse --short HEAD
python3 "$spike/resumir.py" "$work" > "$work/resumen.json"
```

La URL es `http://127.0.0.1:18135/index.html?arg=-gamesetup&arg=-session-gui`.
El arnés abre un perfil nuevo en el directorio de trabajo y reinicia
Chrome con ese mismo perfil y origen antes de la segunda visita.
DevTools configura 100 Mbit/s de descarga, 20 Mbit/s de subida y 20 ms
de latencia en ambas visitas. El servidor entrega HTTP/1.1, negocia gzip
para las cuatro entradas y deja los assets versionados con sus bytes
originales. Confirma en cada visita el renderer del lienzo.

El arnés cierra el aviso inicial, abre **Single-player → Matches**,
comprueba que **Start Game** se habilita y comienza la partida. Selecciona
a la trabajadora 151, ordena recolectar bayas y verifica el comando
`gather` al objetivo 167 en el archivo de la partida. Después manda a un
Ezpatari hacia la base gala, espera a que explore la zona y guarda las
dos vistas. Para comparar duraciones, usar los mismos gestos del arnés
y revisar también la marca de sesión activa, independiente del tiempo
empleado en apuntar y emitir la orden.

`resumir.py` comprueba el SHA-256 de los cuatro cuerpos decodificados
vistos por Chrome. Las trazas guardan estados HTTP reales, estados
expuestos por Chrome, fallos y bytes de respuesta terminada registrados
por CDP. El log del servidor permite cotejar los códigos. En la visita
caliente, `Module.wasmAssetStats.startup.cacheBytes` debe dar cuenta de los
activos reutilizados. Los accesos directos a Cache Storage quedan fuera
del contador de peticiones HTTP. Los replays deben confirmar Mainland
Tiny templado, semilla 42, íberos humanos y Petra gala.

Si el servidor o Chrome no arranca, revisar `servidor.log` y
`fria/chrome.log` o `cache/chrome.log`. Si falla una acción, revisar
`eventos.jsonl`, los clics y la escala del lienzo. Para repetir el par,
crear un directorio nuevo. La comparación visual previa está archivada
con las láminas emparejadas. [Comparación del terreno](evidencia/terreno/RESUMEN.md)

Los recursos auxiliares se pueden inspeccionar en otra ejecución del mismo
servidor, fuera de las dos visitas cronometradas. Arrancar el servidor en
una terminal y consultar, por ejemplo, la primera ruta de arte solicitada
en el registro HTTP.

```bash
python3 "$spike/servidor.py" 18136 "$work/paquete"
```

```bash
asset=$(python3 - "$work/http-fria.jsonl" <<'PY'
import json
import sys
with open(sys.argv[1]) as log:
    for line in log:
        url = json.loads(line)["request"].split()[1]
        if url.startswith("/assets/") and ".dds?" in url:
            print(url)
            break
PY
)
curl -sSI -H 'Accept-Encoding: gzip' "http://127.0.0.1:18136$asset"
```

Los bytes CDP corresponden a respuestas HTTP recibidas. El contador incluye
cabeceras cuando Chrome las contabiliza y excluye solicitudes salientes y
tramas TCP. El contador de JS usa cuerpos decodificados. La ventana entre
el primer y el último asset HTTP en frío incluye trabajo que se solapa
con las descargas, como escrituras a Cache Storage y al sistema de archivos
en memoria. En caliente, el tiempo de assets mide la ruta local de lectura
y preparación, incluidos sus costes de coordinación.
