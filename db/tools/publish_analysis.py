# -*- coding: utf-8 -*-
"""GitHub 에 올릴 암호화 DB 두 개를 만든다 (선수분석_게시파일.bat 이 실행).
- 선수용 analysis/players_s.db.enc ← 비밀번호 db/analysis_password.txt        (확률·예상 순위가 없는 화면)
- 코치용 analysis/players.db.enc   ← 비밀번호 db/analysis_password_coach.txt  (전체 화면)
- 원본 DB → 개인정보를 뺀 사본(meta.role 에 화면 종류) → gzip → AES-256-GCM (비밀번호에서 PBKDF2-SHA256 60만 회로 만든 열쇠)
- 비밀번호 파일이 없으면 새로 만든다. 이 파일들은 절대 GitHub 에 올리지 않는다.
- 비밀번호를 바꾸려면 그 파일을 고치고 다시 실행해 두 .enc 파일을 올린다. (이미 내려받은 예전 파일은 예전 비밀번호로 계속 열린다)
파일 형식: 'SADB1' + 반복 횟수(4바이트) + salt(16) + iv(12) + 암호문"""
import gzip, hashlib, os, secrets, struct, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_site_db import build
try: from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError: print('암호화 도구가 없습니다. 명령창에서 다음을 한 번 실행해 주세요:  py -m pip install cryptography'); sys.exit(1)
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
SRC = os.path.join(ROOT, 'db', 'shorttrack_players.db')
KIND = [('선수용', 'athlete', 'players_s.db.enc', 'analysis_password.txt'), ('코치용', 'coach', 'players.db.enc', 'analysis_password_coach.txt')]
ITER = 600000
def password(label, name):
    f = os.path.join(ROOT, 'db', name)
    if not os.path.exists(f):
        a = 'abcdefghjkmnpqrstuvwxyz23456789'
        open(f, 'w', encoding='utf-8').write('-'.join(''.join(secrets.choice(a) for _ in range(4)) for _ in range(3)) + '\n')
        print(f'{label} 비밀번호를 새로 만들었습니다: db\\{name}')
    p = open(f, encoding='utf-8-sig').readline().strip()
    if len(p) < 10: print(f'{label} 비밀번호가 너무 짧습니다. 10자 이상으로 해 주세요: db\\{name}'); sys.exit(1)
    return p
def main():
    pw = [password(k[0], k[3]) for k in KIND]
    if pw[0] == pw[1]: print('선수용과 코치용 비밀번호가 같습니다. 서로 다르게 해 주세요.'); sys.exit(1)
    for (label, role, name, _), p in zip(KIND, pw):
        tmp = os.path.join(tempfile.mkdtemp(), 'site.db'); r = build(SRC, tmp, role=role); raw = open(tmp, 'rb').read(); os.remove(tmp)
        salt, iv = secrets.token_bytes(16), secrets.token_bytes(12); key = hashlib.pbkdf2_hmac('sha256', p.encode(), salt, ITER, 32)
        data = b'SADB1' + struct.pack('>I', ITER) + salt + iv + AESGCM(key).encrypt(iv, gzip.compress(raw, 9), None); open(os.path.join(ROOT, 'analysis', name), 'wb').write(data)
        print(f"{label} 게시 파일 완성: analysis\\{name} ({len(data)/1024:.0f}KB, 선수 {r['players']}명, 기록 {r['results']:,}건)")
if __name__ == '__main__': main()
