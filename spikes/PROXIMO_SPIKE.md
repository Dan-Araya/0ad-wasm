# Traspaso para la validación externa de Mainland Tiny

El Spike 44 cerró la interfaz de la alfa. En Chrome con WebGL 2 por HTTP
local se comprobó el preset, los controles deshabilitados, el resumen y
el árbol de civilizaciones. Una orden de movimiento quedó registrada
al ejecutarse el turno. La prueba de entrega HTTPS comprobó la revisión
activa y la continuidad de una descarga de la versión anterior.

- [Índice de spikes](README.md#spike-44--opciones-disponibles-en-la-alfa-mainland)
- [Resultados y capturas](44-opciones-alfa/evidencia/RESULTADO.md)
- [Reproducción local](44-opciones-alfa/GUIA_REPRODUCIBILIDAD.md#construir-y-probar-localmente)

## Referencias

| Pieza | Referencia |
|---|---|
| Motor | `921f5f1986c7aef9bf694f51696c45e1ef58cf00`, [99 parches](../0ad-patches/README.md) |
| Paquete final | `build-premake-wasm/alpha-mainland-opciones-final` |
| Revisión de `asset-index.json` | `6d44853a789f4e751922e1cdb2437362349837258aacd35a1521dabcf89f1194` |
| Paquete base | `build-premake-wasm/alpha-mainland-defectos`, [Spike 43](43-defectos-alfa/evidencia/RESULTADO.md) |

## Prueba pendiente en otro equipo y otra red

1. Registrar equipo, sistema, versión del navegador, red y revisión exacta
   del paquete. Abrir la entrega HTTPS desde ese entorno.
2. Para la corrida fría, usar un perfil nuevo con la caché HTTP y el
   almacenamiento del sitio vacíos. Empezar a medir al iniciar la
   navegación. Entrar a Mainland Tiny y emitir una orden de movimiento.
   Cerrar la medida cuando el motor acepte la orden y comprobar su
   ejecución en la sesión o en el replay.
3. Para la corrida caliente, cerrar la pestaña y navegar de nuevo con el
   mismo perfil y la misma revisión. Conservar la caché y dejarla habilitada
   en el navegador. Repetir el recorrido y registrar por separado el
   tiempo desde la navegación hasta la aceptación de la orden.
4. Completar una partida con el preset de la alfa hasta su desenlace y
   comprobar el resumen. Guardar el resultado y cualquier bloqueo.

## Regresiones si cambia el motor o el build

Ejecutar desde la raíz del wrapper. Las cuatro puertas deben imprimir
`REGRESSION OK`. Conservar los dos goldens nativos congelados.

```sh
bash wasm-libs/verify.sh                          # 200/200
bash wasm-libs/verify.sh verify2_commands.txt 501  # 501/501
bash wasm-libs/verify.sh spike23_commands.txt 60   # 60/60
bash wasm-libs/verify.sh spike24b_commands.txt 60  # 60/60
```
