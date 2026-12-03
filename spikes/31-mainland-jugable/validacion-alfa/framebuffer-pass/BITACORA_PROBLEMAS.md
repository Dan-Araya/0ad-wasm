# Bloqueo al renderizar las siluetas de Mainland Tiny

## Síntoma y alcance

En Chrome gráfico 153.0.8010.36 sobre la Intel UHD (CML GT2), el motor anuncia el comienzo de la sesión y se detiene en `!m_InsideFramebufferPass`, en `DeviceCommandContext.cpp:488`. La configuración de referencia es Mainland Tiny (128), semilla 42, íberos contra galos con Petra e índice `27db7235cc433b23`. Los hashes del paquete original constan en host.txt.

- Con el perfil limpio y los flags predeterminados, el proceso de render de Chrome seleccionó Wayland y el lienzo informó WebGL 2 sobre ANGLE/OpenGL ES 3.2. El paquete original volvió a fallar al instrumentar las consultas de uniformes, con el framebuffer 0 y cero bloques de uniformes. Primera corrida · [Pila de DevTools](antes-predeterminado/pila-cdp.json) · Traza predeterminada
- Con solo `--ozone-platform=x11`, el lienzo informó ANGLE/OpenGL 4.6 y se repitió la aserción con la misma GPU. La traza observó el framebuffer 0, un viewport de 1024×768 y un programa con cero bloques de uniformes. Eventos
- Con X11 y ANGLE/Vulkan, la alfa original entró a partida y registró órdenes. El backend del motor y la API del lienzo siguen siendo GL y WebGL 2. Vulkan es el backend de traducción de ANGLE en esa corrida. Control original · Replay

Forzar solo X11 conserva el fallo aun cuando cambia de OpenGL ES a OpenGL de escritorio dentro de ANGLE. El control X11/Vulkan permite comparar ambos backends de ANGLE bajo la misma plataforma de ventanas. La causa interna de la diferencia dentro de ANGLE o Mesa queda sin atribuir.

Con el binario corregido y el mismo arnés de observación, la ruta predeterminada siguió devolviendo ubicaciones nulas para `cameraPos`. El control X11/Vulkan entró a partida y aceptó las órdenes de bayas y madera sin registrar ubicaciones nulas hasta ese punto. Esa diferencia se observó en las consultas WebGL sin modificar sus resultados. Traza OpenGL · Traza Vulkan

## Pila y buffer

DevTools capturó la pila de la llamada que imprimió la aserción. Un reenlace con `--emit-symbol-map` produjo un WASM con el mismo SHA-256, por lo que sus índices resuelven la pila del paquete original. [Pila simbolizada](antes-predeterminado/pila-simbolizada.txt)

```text
MainLoopIteration
  CRenderer::RenderFrameImpl
    CGameView::RenderOverlays
      CSceneRenderer::Internals::CallModelRenderers
        ShaderModelRenderer::Render
          ShaderRenderModifier::BeginPass
            GL::CDeviceCommandContext::SetUniform(span)
              GL::CDeviceCommandContext::UploadBufferRegion
```

La instrucción WASM en `0x773753` pasa el grupo 7 a `CallModelRenderers`, correspondiente a `CULL_SILHOUETTE_OCCLUDER` dentro de `RenderSilhouettes`. La instrucción en `0x7ff30d` pasa el span de tres floats que `ShaderRenderModifier::BeginPass` construye para `cameraPos`. El pase activo es el de overlays en el backbuffer de la escena, durante el dibujo de los modelos que ocluyen siluetas.

`glGetActiveUniform` enumeró `cameraPos` como `vec3`, pero la llamada nativa de WebGL a `getUniformLocation` devolvió `null`. Emscripten lo representó como `-1`. La sobrecarga `GL::CShaderProgram::SetUniform(span)`, integrada en la llamada de `CDeviceCommandContext`, interpretó `-1` como un uniforme respaldado por `m_UniformBuffer` e intentó subir 12 bytes. En este build GLES la capacidad de almacenamiento está desactivada, el programa tiene cero bloques y `m_UniformBuffer` es nulo. La aserción se ejecutó antes de acceder al buffer. Traza de WebGL

## Corrección

`CShaderProgram::Link` omite en Emscripten los uniformes enumerados cuya ubicación es `-1`. Así el nombre sin ubicación se comporta como un uniforme ausente y el setter retorna antes de intentar una subida. Las ubicaciones válidas se siguen usando, y `UploadBufferRegion` conserva su aserción de pase. El filtro está guardado con `OS_EMSCRIPTEN`, en el punto donde se construye el catálogo de bindings.

La investigación encontró además que la caché del SDK requiere escritura durante el reenlace. En un sandbox con el SDK de solo lectura se puede apuntar `EM_CACHE` a una copia en el workspace después de cargar `emsdk_env.sh`. Los perfiles de Chrome también se crearon en el disco del proyecto para que la precarga fría cupiera.

En el primer ensayo del binario corregido, el arnés dio la orden de construcción en el turno 227 y trató de seleccionar la casa en el 293. El registro mostró la selección del cimiento 976. La orden de movimiento del turno 326 desvió al constructor antes de completar la obra. El arnés pasó a contar 260 turnos desde el `construct` escrito en el replay y a leer el ID seleccionado, que depende del momento en que se ejecuten las órdenes. Primer ensayo · [Acciones corregidas](acciones-despues.txt)
