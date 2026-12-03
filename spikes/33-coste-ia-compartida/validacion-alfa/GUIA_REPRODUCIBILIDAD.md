# Repetir la revisión de la alfa interna con los mapas del Spike 33

Ejecutar desde la raíz del wrapper con Node.js 22, Python 3 y Chrome
gráfico en una sesión Wayland. La prueba usa la GPU Intel UHD física del
host. El directorio de perfiles de cada corrida está bajo
`build-premake-wasm/`, junto con los logs y capturas sin comprimir.

## Preparar la entrega

Partir de la alfa validada en `build-premake-wasm/alpha-interna`.
Si falta, reconstruirla con la [guía de Chrome predeterminado].
El wrapper de partida es `0a02a18e40d1de7150062034ce459bd6e58aff7d`.
El módulo se extrae del commit del motor
`ea2e55f63e74ed92b6e3ea0029a0e9ba7cf593ed`, en `wasm-port`.

```bash
spike=spikes/33-coste-ia-compartida
qa=spikes/31-mainland-jugable/validacion-alfa
base=build-premake-wasm/alpha-interna
paquete=build-premake-wasm/alpha-interna-spike33
entrega="$PWD/$spike/validacion-alfa"
manifiesto_base="$PWD/$qa/chrome-predeterminado/paquete.sha256"
work=$(mktemp -d "$PWD/build-premake-wasm/validacion-alpha-spike33.XXXXXX")
modulo=binaries/data/mods/public/simulation/ai/common-api/map-module.js

(cd "$base" && sha256sum -c "$manifiesto_base")
sha256sum -c "$qa/framebuffer-pass/goldens.sha256"
git -C 0ad show "ea2e55f63e74ed92b6e3ea0029a0e9ba7cf593ed:$modulo" > "$work/map-module.js"
python3 "$spike/paquete.py" "$base" "$paquete" "$work/map-module.js"
(cd "$paquete" && sha256sum -c "$entrega/paquete.sha256")
```

`paquete.py` necesita un destino nuevo. Si la entrega ya existe y el
manifiesto coincide, usarla directamente o elegir otro destino nuevo
para reproducir el empaquetado. La revisión impresa debe ser
`fdf7d2011114b6a40405f4dff4287f4fe6cdfc2ac5e50d4816cfaa90d1f7da66`.

## Partida y medición

Cerrar otras partidas y compilaciones. Mantener Chrome en primer plano
hasta volver al menú. El arnés abre la entrada normal del paquete
`index.html?arg=-gamesetup&arg=-session-gui` con los parámetros de la
alfa visual. Usa un perfil nuevo, con la plataforma y ANGLE en sus
valores predeterminados. Los únicos gestos de partida son clics y teclas
procesados por la GUI real.

```bash
ALFA_CONQUISTA=1 bash "$spike/correr.sh" "$paquete" "$work/corrida" 18103 19403
python3 "$spike/resumir.py" "$work/corrida" \
  "$spike/evidencia"/{base1,base2,mapas2,mapas3} > "$work/resumen.json"
sha256sum -c "$qa/framebuffer-pass/goldens.sha256"
(cd "$paquete" && sha256sum -c "$entrega/paquete.sha256")
```

1. Comprobar los cuatro HTTP 200 con SHA-256 del manifiesto, WebGL 2 con
   ANGLE/OpenGL e Intel UHD en el lienzo, y la revisión completa del
   índice. En los dos eventos de lectura VFS, los hashes de Cache
   Storage y del VFS deben coincidir con el manifiesto. El arnés
   restaura `FS.read` antes de iniciar las muestras.
2. Revisar la cabecera del replay y las capturas de Mainland Tiny,
   semilla 42, íberos humanos contra galos con Petra y conquista.
   Comparar los contadores iniciales y los de la Etxe seleccionada
   a 800/800. El arnés ordena recoger bayas y madera, construye la
   Etxe y envía el Ezpatari a la base gala.
3. Confirmar la baja en las capturas de combate y el regreso de la
   cámara a la base. El arnés pasa a 2× tras la orden de marcha y
   vuelve a 1× cerca del turno 5.800. La muestra avanzada de modo
   `base` comienza en el turno 5.880 y dura aproximadamente 30 s.
   Revisar que la pestaña permanezca visible y enfocada. El p99 se
   calcula entre entradas reales a callbacks de `requestAnimationFrame`
   por rango más próximo. El exceso es la suma de cada demora sobre
   150 ms para los intervalos de al menos 150 ms.
4. Esperar el final automático por conquista. Revisar la captura
   del resultado, las dos filas del resumen, el cambio a **Units**
   y el regreso con **Continue** al menú principal.

Si el arnés pierde una selección, revisar las coordenadas y la última
captura. Si se interrumpe Chrome, conservar los logs y el último replay
antes de repetir en otro directorio y con otro perfil. Un resumen por
salida manual deja pendiente la prueba de conquista. Un renderizador
de software deja pendiente la comparación a 1× sobre la GPU física.

## Regresiones

Esta revisión coincide por completo con el paquete candidato del Spike
33. El binario y el cargador coinciden también con la alfa anterior.
Usar las [regresiones del candidato] cuando se verifica esa identidad.
Si cambian el binario o el módulo, repetir las cuatro puertas con un
build headless correspondiente al binario entregado y el módulo
extraído del paquete, siguiendo la [guía del Spike 33]. Confirmar
`REGRESSION OK` en los cuatro replays, el SHA-256 montado en el VFS y
los goldens antes y después.

[guía de Chrome predeterminado]: ../../31-mainland-jugable/validacion-alfa/chrome-predeterminado/GUIA_REPRODUCIBILIDAD.md
[regresiones del candidato]: ../evidencia/regresiones-mapas/
[guía del Spike 33]: ../GUIA_REPRODUCIBILIDAD.md#regresiones-con-los-scripts-montados
