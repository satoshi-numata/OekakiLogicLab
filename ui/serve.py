# The local static server behind `npm start`: serves dist/wwwroot on 127.0.0.1 only.
# Every response carries `Cache-Control: no-cache`, so the browser revalidates (a cheap 304 when unchanged) instead of
# reusing a stored copy by heuristic freshness. Without it, a rebuild could leave the browser with old files whose
# names do not change between builds (index.html, refs/*.dll, dotnet-worker.js, _framework/dotnet.js), e.g. compiling plugins against
# the previous plugin API while the page is the new one.
import functools
import http.server
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent / "dist" / "wwwroot"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 38471


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    if not ROOT.is_dir():
        sys.exit(f"{ROOT} がありません。先に npm run build を実行してください。")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Handler, directory=str(ROOT)))
    print(f"Serving {ROOT} at http://127.0.0.1:{PORT}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
