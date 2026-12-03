# Bitácora de la pantalla de carga

- **El cargador histórico tenía un contrato distinto.** El pre-JS del
  Spike 20 toleraba archivos ausentes. El paquete `6129c5db1aac1d37…`
  usa el cargador HTTP de Premake, que aborta el arranque cuando falla un
  asset. El empaquetador identifica y verifica el bloque que realmente
  ejecuta la alfa. Así el contador mide las escrituras del cargador
  entregado y el fallo llega a `Module.onAbort`.
- **El runtime inicializado aún no implica que el menú acepte entrada.**
  Emscripten llama su callback antes de ejecutar `main`. El HTML mantiene
  el indicador hasta el primer cuadro del renderer. Para una partida
  con `-session-gui` espera la señal de instalación de los observadores
  de gestos de la sesión, que llega después del arranque de la simulación.
- **La primera ejecución local no pudo abrir el socket del servidor.**
  El aislamiento del proceso bloqueó los sockets de loopback. La
  validación gráfica se ejecutó con acceso al servidor local y al
  escritorio de Chrome.
- **La primera copia incluía solo las rutas indexadas.** La comparación
  del árbol encontró material auxiliar y archivos de arte fuera del
  índice. El empaquetador copia ahora el árbol completo y verifica el
  manifiesto antes de modificar las dos entradas de la experiencia de
  carga. Los archivos HTTP consumidos por el juego conservan los
  mismos bytes.
