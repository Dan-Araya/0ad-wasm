# Opciones disponibles en la alfa Mainland

La referencia es el Spike 43, wrapper `06da895`, motor `921f5f1986` en
`0ad/wasm-port` y paquete `build-premake-wasm/alpha-mainland-defectos`.
El motor y el cargador salen directamente de ese paquete. El parche de
interfaz solo se aplica al paquete web de esta alfa.

## Construir y probar localmente

Desde la raíz del wrapper, con Python 3, `patch`, Node.js 22 y Chrome
gráfico con WebGL 2:

```bash
spike=spikes/44-opciones-alfa
reference=build-premake-wasm/alpha-mainland-defectos
package=build-premake-wasm/alpha-mainland-opciones-final
output=$(mktemp -d "$PWD/build-premake-wasm/qa-opciones.XXXXXX")

python3 "$spike/paquete.py" "$reference" "$package"
WASM_ROUTE="$spike/recorrido.mjs" WASM_ACTIONS=spikes/40-vista-adaptable/medir.txt \
  bash spikes/36-arranque-diferido/correr.sh "$package" "$output" 18249 19449 candidato
```

`paquete.py` comprueba la revisión de partida y los hashes del paquete
resultante. Requiere un destino nuevo. La configuración fija de la alfa
se copia a la carpeta de la GUI, con su entrada en el índice. El
recorrido escribe una preferencia anterior en un perfil de prueba e
intenta abrir Multijugador, Cargar partida, el selector de mapa, los
selectores de civilización y Guardar. Deben seguir bloqueados. La partida
debe arrancar en Mainland Tiny templado, semilla 42, con íberos humanos,
Petra gala y conquista. Deben funcionar el resumen, el árbol de íberos y
galos y una orden de movimiento.

## Regresiones

Ejecutar las cuatro [regresiones del motor](../../README.md#construir-y-verificar).
El [registro de verificación](evidencia/regresiones.txt) documenta los
resultados de la versión.
