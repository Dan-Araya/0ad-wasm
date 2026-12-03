#!/usr/bin/env python3
"""Entrega local HTTP/1.1 con gzip negociado para los archivos de entrada."""

import gzip
import hashlib
import io
import json
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

ENTRY_TYPES = {
    "/index.html": "text/html",
    "/pyrogenesis-corregido.js": "text/javascript",
    "/pyrogenesis-corregido.wasm": "application/wasm",
    "/asset-index.json": "application/json",
}
LOG_LOCK = Lock()


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def send_head(self):
        request = urlsplit(self.path)
        if request.path not in ENTRY_TYPES:
            return super().send_head()
        accepts_gzip = any(
            name.strip().lower() == "gzip" and float(quality or "1") > 0
            for name, _, quality in (
                item.strip().partition(";q=")
                for item in self.headers.get("Accept-Encoding", "").split(",")
            )
        )
        data, etag = self.server.entries[request.path, accepts_gzip]
        unchanged = self.headers.get("If-None-Match") == etag
        self.send_response(304 if unchanged else 200)
        self.send_header("ETag", etag)
        self.send_header("Vary", "Accept-Encoding")
        if not unchanged:
            self.send_header("Content-Type", ENTRY_TYPES[request.path])
            self.send_header("Content-Length", str(len(data)))
            if accepts_gzip:
                self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        return None if unchanged else io.BytesIO(data)

    def send_response(self, code, message=None):
        self.status = code
        super().send_response(code, message)

    def end_headers(self):
        request = urlsplit(self.path)
        versioned = request.path.startswith("/assets/") and request.query == self.server.query
        immutable = versioned and self.status in (200, 304)
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if immutable else "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        if format == '"%s" %s %s':
            with LOG_LOCK:
                print(json.dumps({"request": args[0], "status": int(args[1])}), flush=True)


class Server(ThreadingHTTPServer):
    request_queue_size = 256


if __name__ == "__main__":
    root = Path(sys.argv[2]).resolve()
    entries = {}
    for name in ENTRY_TYPES:
        original = (root / name[1:]).read_bytes()
        for use_gzip, data in [(False, original), (True, gzip.compress(original, mtime=0))]:
            entries[name, use_gzip] = data, '"' + hashlib.sha256(data).hexdigest() + '"'
    with Server(("127.0.0.1", int(sys.argv[1])), partial(Handler, directory=root)) as server:
        server.entries = entries
        server.query = "v=" + json.loads((root / "asset-index.json").read_bytes())["revision"]
        server.serve_forever()
