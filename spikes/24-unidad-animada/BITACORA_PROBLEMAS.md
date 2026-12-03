# Bitácora de problemas — Spike 24A

## P1. Los assets fuente eran pointers Git LFS

**Síntoma:** mesh, animaciones y texturas tenían apenas tres líneas de texto;
el conversor no podía producir PMD/PSA reales.

**Causa raíz:** el clon conserva pointers para el arte grande por defecto.

**Solución:** resolver primero el actor/RNG y descargar solo los 16 objetos
ejercitados, siempre con `git lfs pull --include=... --exclude=` y permiso
explícito.

**Lección:** medir antes del pull evita convertir «una unidad» en una descarga
accidental del catálogo completo.

## P2. Una inclusión transitiva invalidaba todo el actor

**Síntoma:** el actor femenino llegaba por HTTP, pero el motor informaba
`Invalid actor` y `visual unavailable`.

**Causa raíz:** `female_death.xml` incluye `death_infantry.xml`, que a su vez
incluye `base_death_infantry.xml`. El primer cierre tenía los dos primeros y
omitía el tercero.

**Solución:** añadir la inclusión transitiva al generador y al grupo HTTP.

**Lección:** en el grammar de actores, una rama no seleccionada también debe
ser parseable; medir solo el payload elegido no basta para los XML incluidos.

## P3. La selección de cabeza observada no describía todo lo materializado

**Síntoma:** el log decía `hair-shoulder` y cargaba `head_female_d`, pero
ObjectManager también intentaba construir `dudette_head_a` y emitía error.

**Causa raíz:** el cache de `CObjectEntry` materializa otra variación estable
del prop al cambiar la variación del actor principal.

**Solución:** incluir ambos PMD de cabeza realmente observados, sin descargar
la tercera alternativa no ejercitada.

**Lección:** la lista de selecciones es evidencia necesaria, no un inventario
completo de las entradas que el cache puede construir durante la corrida.

## P4. `walk_relax_f` no era el walk del turno 50

**Síntoma:** el modelo tenía esqueleto en idle, pero después del clic aparecía
`walk skeletal no` pese a haber empaquetado el walk base.

**Causa raíz:** Petra hizo que la ciudadana llegara a la barrera transportando
carne. `female_carry_meat.xml` reemplaza Walk por `carry_meat_f.dae` e Idle por
`idle_carry_meat_f.dae`.

**Solución:** cerrar el estado real del turno, más `slaughter` y `gather_meat`
ejercitados antes de la barrera.

**Lección:** una animación se resuelve por la variación activa, no solo por el
nombre lógico que expone `ICmpVisual`.

## P5. Acercar la cámara cambió el oráculo sincronizado

**Síntoma:** la unidad se veía más grande, pero el mismo porcentaje de canvas
produjo otro destino y, por tanto, otro comando.

**Causa raíz:** `GetWorldCoordinates` depende de la cámara; el destino entra a
la simulación después de cuantizarse.

**Solución:** conservar zoom 60 y el píxel SDL del Spike 23. El gate compara el
comando exacto antes de aceptar las capturas.

**Lección:** una mejora puramente visual deja de ser presentación cuando se
usa la misma cámara para proyectar un input sincronizado.

## P6. CDP y SDL diferían ocho píxeles horizontales

**Síntoma:** con Chrome 1280×1100, la coordenada porcentual llegaba como SDL
709/445; el oráculo había congelado 717/445. El destino quedó en
54,3125/234,8125 en vez de 54,6875/234,5000.

**Causa raíz:** la geometría CSS/CDP y la coordenada que entrega el bridge SDL
no comparten el mismo origen horizontal en esta página.

**Solución:** el driver preserva explícitamente el píxel SDL canónico con un
offset CDP de ocho píxeles y exige el payload resultante.

**Lección:** el observable válido está al otro lado del puente bajo prueba;
un porcentaje DOM no es un oráculo de coordenadas SDL.

## P7. El filtro de errores confundió otra civilización

**Síntoma:** todo el cierre pasó, pero el gate falló por
`units/celts/citizen_female.xml`.

**Causa raíz:** el regex buscaba el basename genérico `citizen_female`, que
también pertenece a otras entidades ausentes.

**Solución:** anclar el actor bajo `units/iberians/` y mantener patrones
específicos para PMD/PSA/DDS/materiales del grupo 151.

**Lección:** un gate de cierre parcial debe identificar namespace y ruta, no
solo nombres comunes del catálogo.

## P8. El enlace necesitaba escribir en la caché externa de Emscripten

**Síntoma:** la compilación terminó, pero `em++` falló con `EROFS` al crear un
lock en `emscripten/cache/symbol_lists`.

**Causa raíz:** el sandbox permite escribir en el workspace, no en la
instalación compartida del SDK; el linker actualiza esa caché.

**Solución:** repetir únicamente el enlace con autorización externa.

**Lección:** el traceback del lock distingue un fallo ambiental posterior de
un error de fuente; no hay que limpiar objetos ni cambiar flags por reflejo.

## P9. Las capturas aún contienen actores magenta y errores de agua

**Síntoma:** la ciudadana enfocada está texturizada y animada, pero otra unidad
aparece magenta y el overlay enumera assets ausentes.

**Causa raíz:** 24A cierra una entidad, no el mapa completo. Las texturas
animadas de agua, edificios, otras unidades y props opcionales siguen fuera de
los grupos medidos.

**Decisión:** conservar esa evidencia visible y declarar la frontera. El gate
solo exige cero errores para los 61 archivos de la entidad 151.

**Lección:** un cierre parcial útil debe ser preciso y honesto; ampliar assets
solo para silenciar el overlay ocultaría el coste real del siguiente corte.
