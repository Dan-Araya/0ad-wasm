# Bitácora del diagnóstico de tirones

| Síntoma | Causa y resolución |
|---|---|
| El servidor y el socket de depuración no eran accesibles desde el proceso aislado. Tampoco aparecía `/dev/dri` allí. | La sesión de escritorio sí tenía la Intel física. Se ejecutaron el servidor y Chrome con acceso local autorizado y se verificó WebGL 2 sobre la GPU desde el lienzo. Los perfiles quedaron en el disco del proyecto. |
| El reenlace para extraer símbolos falló al crear un lock en el SDK. | Se usó el caché Emscripten del proyecto mediante `EM_CACHE`. El JS y el WASM resultantes pasaron `cmp` contra los originales. |
| La pareja temprana del piloto coincidió con el reenlace y mostró caídas irregulares. | La compilación concurrente invalida la comparación de cadencia de esa pareja. Se conservaron las muestras como exploratorias y se repitió la referencia temprana tras terminar el enlace. |
| El analizador anterior no permite cruzar los picos con el perfil actual. | Calcula series relativas a orígenes distintos y agrupa todo `GetCommands` como Petra. Se añadió un analizador con calibración monotónica, marcas de cada turno y ramas separadas para preparación, trabajo compartido y `HandleMessage`. |
| En un mismo par de frames, un intervalo rAF de 33,3 ms coincidió con 814,4 ms entre las entradas reales a los callbacks. | El timestamp que Chrome entregó al callback iba retrasado. El salto del timestamp apareció en el intervalo siguiente. Se guardaron ambas series y se cruzó el perfil por la hora real del callback. |
| La traza avanzada completa pesa 19 MiB comprimida. | El analizador consume el JSON de CDP línea por línea y puede exportar un recorte verificable con el hilo principal, GPU, compositor, navegador y marcas. La traza original permanece en el directorio de trabajo con su hash publicado. |
| El reintento de la base temprana perdió el foco unos 0,9 s, aunque el documento siguió visible. | Quedó registrado en el JSON. El intervalo de 1.501 ms solapa la pérdida de foco. Sin un perfil o una traza de ese intervalo no se conoce el coste asociado al foco. |
| La ruta humana y los turnos tempranos variaron con la latencia de los gestos. | Se guardaron las órdenes y los turnos reales. La comparación se hace por fase y se indica el rango exacto de cada muestra. |
| CDP devolvió 721 deltas negativos en el perfil simultáneo de CPU y traza. | El mayor retroceso fue de 1,712 ms. El analizador suma los deltas con su signo para recuperar la hora de cada muestra y ordena después por esa hora. Las marcas de la traza permiten comprobar el anclaje. |
