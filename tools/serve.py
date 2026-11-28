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

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        super().end_headers()

    def log_message(self, *args):
        pass  # keep the terminal quiet


if __name__ == '__main__':
    handler = functools.partial(Handler, directory=str(ROOT))
    print(f'Portfolio running at http://localhost:{PORT}  (Ctrl+C to stop)')
    http.server.ThreadingHTTPServer(('', PORT), handler).serve_forever()
