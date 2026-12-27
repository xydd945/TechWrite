#!/usr/bin/env python3
"""Local browser preview. Bind only on loopback and serve packaged UI assets."""
import argparse
import http.server
import mimetypes
import os
from pathlib import Path
import secrets
import shutil
import sys
import urllib.parse
import webbrowser

ROOT = (Path(__file__).resolve().parent / 'ui').resolve()
BASE = '/' + secrets.token_hex(18) + '/'
TYPES = {'.mjs': 'application/javascript', '.js': 'application/javascript',
         '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.webp': 'image/webp',
         '.css': 'text/css', '.json': 'application/json', '.html': 'text/html'}


class Static(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.serve(False)

    def do_HEAD(self):
        self.serve(True)

    def serve(self, head):
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if self.headers.get('Host') != self.server.authority or not path.startswith(BASE):
            self.send_error(404)
            return
        try:
            target = (ROOT / (path[len(BASE):] or 'index.html')).resolve()
            target.relative_to(ROOT)
            if not target.is_file():
                raise ValueError
            size = target.stat().st_size
            stream = target.open('rb')
        except (OSError, ValueError):
            self.send_error(404)
            return
        with stream:
            self.send_response(200)
            mime = TYPES.get(target.suffix) or mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
            self.send_header('Content-Type', mime)
            self.send_header('Content-Length', str(size))
            self.send_header('Referrer-Policy', 'same-origin')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            if not head:
                try:
                    shutil.copyfileobj(stream, self.wfile)
                except (ConnectionResetError, BrokenPipeError):
                    pass


def main():
    parser = argparse.ArgumentParser(description='DigWriter Linux UI preview')
    parser.add_argument('--no-browser', action='store_true')
    args = parser.parse_args()
    if not (ROOT / 'index.html').is_file():
        sys.exit('Please extract the complete preview archive first.')
    httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Static)
    httpd.authority = '127.0.0.1:' + str(httpd.server_port)
    url = 'http://' + httpd.authority + BASE
    print(url, flush=True)
    print('DigWriter · 本机界面预览，按 Ctrl+C 退出。', flush=True)
    if not args.no_browser and (os.environ.get('DISPLAY') or os.environ.get('WAYLAND_DISPLAY')):
        webbrowser.open(url)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == '__main__':
    main()
