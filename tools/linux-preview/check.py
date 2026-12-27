"""Smoke test the packaged UI at an isolated origin, never user data."""
import hashlib
from pathlib import Path
import runpy
import subprocess
import sys
import tarfile
import threading
import urllib.request

archive, target, browser, png = map(Path, sys.argv[1:])
with tarfile.open(archive) as bundle:
    for item in bundle.getmembers():
        if (not item.isfile() or not item.name.startswith('DigWriter-preview/') or
                '..' in Path(item.name).parts or '\\' in item.name):
            raise ValueError(item.name)
    bundle.extractall(target, filter='data')
home = target / 'DigWriter-preview'
code = runpy.run_path(str(home / 'preview.py'))
with code['http'].server.ThreadingHTTPServer(('127.0.0.1', 0), code['Static']) as server:
    server.authority = '127.0.0.1:' + str(server.server_port)
    link = 'http://' + server.authority + code['BASE']
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        assert b'DigWriter' in urllib.request.urlopen(link,timeout=8).read()
        assert b'SF.waveDeck' in urllib.request.urlopen(link+'js/wave-deck.js',timeout=8).read()
        subprocess.run([str(browser), '--headless', '--disable-gpu', '--disable-background-networking',
                        '--no-first-run', '--no-default-browser-check', '--noerrdialogs',
                        '--user-data-dir='+str(target/'edge'), '--screenshot='+str(png),
                        '--window-size=1280,800','--virtual-time-budget=5400',link],
                       check=True,timeout=60,stderr=subprocess.DEVNULL)
    finally:
        server.shutdown()
        thread.join(5)
assert png.stat().st_size > 3000
print('OK', archive.name, hashlib.sha256(archive.read_bytes()).hexdigest())
