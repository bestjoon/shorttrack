# -*- coding: utf-8 -*-
"""선수 분석 사이트를 이 PC 에서 연다 (선수분석_실행.bat 이 실행). 표준 라이브러리만 사용.
원본 db/shorttrack_players.db 가 바뀌면 다음 새로고침 때 분석용 사본을 다시 만들어 보여 준다. 이 PC 에서만 접속된다(127.0.0.1)."""
import os, re, sys, tempfile, threading, webbrowser, urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_site_db import build
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
SRC = os.path.join(ROOT, 'db', 'shorttrack_players.db')
ALLOW = re.compile(r'^/(?:[\w.-]+\.html|analysis/(?:style\.css|engine\.js|app\.js|sql-wasm\.js|sql-wasm\.wasm)|data/[\w.-]+\.js)$')
LOCK, CACHE = threading.Lock(), {}   # 사본은 메모리에만 둔다

def site_db():
    with LOCK:
        st = os.stat(SRC); key = (st.st_mtime_ns, st.st_size)
        if CACHE.get('key') != key:
            with tempfile.TemporaryDirectory() as d:
                f = os.path.join(d, 'site.db'); r = build(SRC, f)
                with open(f, 'rb') as h: CACHE.update(key=key, data=h.read())
            print(f"DB 반영: 선수 {r['players']}명, 경기 기록 {r['results']:,}건")
        return CACHE['data']

class H(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.wasm': 'application/wasm', '.db': 'application/octet-stream'}
    def __init__(self, *a, **k): super().__init__(*a, directory=ROOT, **k)
    def do_GET(self):
        p = self.path.split('?')[0].split('#')[0]
        if p == '/': self.send_response(302); self.send_header('Location', '/analysis.html'); self.end_headers(); return
        if not re.fullmatch(r'(127\.0\.0\.1|localhost)(:\d+)?', self.headers.get('Host', '')) or not (ALLOW.match(p) or p == '/analysis/players.db'): self.send_error(404); return
        if p == '/analysis/players.db':
            try: data = site_db()
            except Exception as e: print('DB 를 읽지 못했습니다:', e); self.send_error(500); return
            self.send_response(200); self.send_header('Content-Type', 'application/octet-stream'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data); return
        super().do_GET()
    def do_HEAD(self): self.send_error(405)
    def end_headers(self): self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def log_message(self, *a): pass

def main():
    if not os.path.exists(SRC): print('DB 파일이 없습니다:', SRC); return 1
    for port in range(8765, 8775):
        url = f'http://127.0.0.1:{port}/analysis.html'
        try: srv = ThreadingHTTPServer(('127.0.0.1', port), H)
        except OSError:
            try:
                if '쇼트트랙 선수 분석' in urllib.request.urlopen(url, timeout=2).read().decode('utf-8', 'ignore'): print('이미 실행 중입니다:', url); webbrowser.open(url); return 0
            except Exception: pass
            continue
        print('선수 분석 사이트:', url); print('DB 를 갱신한 뒤에는 브라우저에서 새로고침만 하면 됩니다. 끝내려면 이 창을 닫으세요.')
        if '--no-browser' not in sys.argv: threading.Timer(.6, webbrowser.open, [url]).start()
        try: srv.serve_forever()
        except KeyboardInterrupt: pass
        return 0
    print('사용할 수 있는 포트가 없습니다.'); return 1
if __name__ == '__main__': sys.exit(main())
