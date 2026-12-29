"""Fail the first link and hold its retry until the suite reads the title."""
import http.server
from pathlib import Path
import sys
import time

root = Path(sys.argv[3])


class Page(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=root, **kwargs)

    def do_GET(self):
        if self.path != '/settings':
            return super().do_GET()
        if not (root / 'retry').exists():
            self.close_connection = True
            return
        end = time.monotonic() + 60
        while not (root / 'ready').exists():
            if time.monotonic() >= end:
                self.send_error(504)
                return
            time.sleep(0.1)
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.end_headers()
        self.wfile.write(b'<title>Settings</title><p>Saved settings page</p>')


if __name__ == '__main__':
    http.server.ThreadingHTTPServer((sys.argv[1], int(sys.argv[2])), Page).serve_forever()
