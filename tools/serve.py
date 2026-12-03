#!/usr/bin/env python3
"""
Local preview server for the portfolio.

  python3 tools/serve.py        -> http://localhost:8080

- Never caches, so a normal refresh always shows the latest files.
- Rebuilds works/works.js on every page load, so adding or deleting
  a folder in works/ shows up on the next refresh.
"""

import functools
import http.server
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import importlib.util

ROOT = Path(__file__).resolve().parent.parent


def load_builder():
    """Load build-works.py fresh, so edits to it apply without restarting the server."""
    spec = importlib.util.spec_from_file_location('build_works', Path(__file__).with_name('build-works.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split('?')[0] == '/works/works.js':
            _, problems = load_builder().build()
            for p in problems:
                print('  ! ' + p)
        super().do_GET()

    def send_head(self):
        """Serve part of a file when the browser asks for it (videos need this to jump to a
        point in the middle; GitHub Pages does it too)."""
        want = re.match(r'bytes=(\d*)-(\d*)$', self.headers.get('Range', ''))
        path = Path(self.translate_path(self.path))
        if not want or not path.is_file() or not (want.group(1) or want.group(2)):
            return super().send_head()
        size = path.stat().st_size
        if want.group(1):
            start, end = int(want.group(1)), min(int(want.group(2) or size - 1), size - 1)
        else:
            start, end = max(0, size - int(want.group(2))), size - 1
        if start > end:
            self.send_error(416)
            return None
        self.send_response(206)
        self.send_header('Content-Type', self.guess_type(str(path)))
        self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Content-Length', str(end - start + 1))
        self.end_headers()
        with open(path, 'rb') as f:
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0 and self.command != 'HEAD':
                    chunk = f.read(min(1 << 18, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                pass  # the browser had enough
        return None

    def end_headers(self):
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        super().end_headers()

    def log_message(self, *args):
        pass  # keep the terminal quiet


if __name__ == '__main__':
    handler = functools.partial(Handler, directory=str(ROOT))
    print(f'Portfolio running at http://localhost:{PORT}  (Ctrl+C to stop)')
    http.server.ThreadingHTTPServer.request_queue_size = 128  # the home page asks for many videos at once
    http.server.ThreadingHTTPServer(('', PORT), handler).serve_forever()
