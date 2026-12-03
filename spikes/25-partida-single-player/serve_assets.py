#!/usr/bin/env python3
"""Servidor de pruebas para el árbol HTTP del build visual.

`python3 -m http.server` se queda corto con las ráfagas de este proyecto: el
perfil `gamesetup` pide 3.416 ficheros nada más arrancar y el navegador
empieza a recibir «Failed to fetch» (bitácora del spike 24B y P7 del 25). La
causa es el backlog del socket, que en `socketserver` es 5.

Este servidor es el mismo `SimpleHTTPRequestHandler` con la cola de escucha
subida y el log silenciado, para que un perfil de Chrome limpio —el que exigen
las guías de reproducibilidad, porque cada revisión del índice invalida la
Cache Storage— pueda completar el arranque a la primera.

    python3 spikes/25-partida-single-player/serve_assets.py [puerto] [directorio]
"""

from __future__ import annotations

import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):  # noqa: A002 - firma de la clase base
        pass


class DeepQueueServer(ThreadingHTTPServer):
    # 5 es el valor por defecto de socketserver y el origen de los «Failed to
    # fetch»: con 64 conexiones en vuelo el navegador ve conexiones rechazadas,
    # no respuestas lentas.
    request_queue_size = 256
    daemon_threads = True


def main() -> int:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8095
    directory = sys.argv[2] if len(sys.argv) > 2 else "."
    handler = partial(QuietHandler, directory=directory)
    with DeepQueueServer(("127.0.0.1", port), handler) as httpd:
        print(f"sirviendo {directory} en http://127.0.0.1:{port}/ "
              f"(cola de {DeepQueueServer.request_queue_size})", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
