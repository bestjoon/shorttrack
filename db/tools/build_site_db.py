# -*- coding: utf-8 -*-
"""선수 분석 사이트(analysis.html)용 DB 사본 생성기.

원본 shorttrack_players.db(읽기 전용)에서 분석에 필요한 것만 뽑아 작은 SQLite DB 를 만든다.
- 고유번호·출생년도·팀코드·비밀 소금(salt)은 넣지 않는다. 학년만 계산해서 넣고, 선수 키는 players.html 과 같은 해시.
- 롱트랙(스피드스케이팅) 기록, 계주, 채점종합, 이름 없는 선수 행은 뺀다.
- 있을 수 없는 기록(예: 1000M 12초)은 시간만 비우고 순위는 살린다.

사용:  python build_site_db.py <원본 DB> <출력 DB>          (보통은 serve_analysis.py / publish_analysis.py 가 부른다)
"""
import os, re, sys, sqlite3, hashlib, tempfile
from datetime import date, datetime
from pathlib import Path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from export_seongnam import short_org, short_comp, norm_date, season_of, secs, rec_disp, grade

EVENTS = {'500M': ('500M', 0), '1000M': ('1000M', 0), '1500M': ('1500M', 0), '2000M': ('2000M', 0), '3000M': ('3000M', 0),
          '1000M S.F': ('1000M', 1), '1500M S.F': ('1500M', 1), '3000M S.F': ('3000M', 1)}
FLOOR = {'500M': 39.0, '1000M': 80.0, '1500M': 125.0, '2000M': 165.0, '3000M': 255.0}   # 이보다 빠르면 입력 오류로 본다
ROUNDS = [('예비예선', 0), ('예선', 1), ('준준결승', 2), ('준결승', 3)]

def is_short_track(comp, dt, rnd):
    if '공인기록회' in comp: return False
    if '스피드스케이팅' in comp and '쇼트트랙' not in comp: return False
    if re.fullmatch(r'\d+조', rnd) and '.' in (dt or '') and '쇼트트랙' not in comp: return False   # 롱트랙은 일자에 점, 라운드가 'N조'
    return True

def norm_div(kind):
    """종별 표기 통일. 사이트 명칭이 바뀐 것(15세이하부=중학부 등)을 같은 종별로 본다."""
    k = re.sub(r'\s|\(B조\)', '', kind or ''); k = re.sub(r'^[남여]자', '', k)
    if re.search(r'1,2학년|[12]학년', k): return '초1-2'
    if re.search(r'3,4학년|[34]학년', k): return '초3-4'
    if re.search(r'5,6학년|[56]학년', k): return '초5-6'
    if '초등' in k or '12세' in k: return '초등'
    if '중학' in k or '15세' in k: return '중등'
    if '고등' in k or '18세' in k: return '고등'
    if '대학' in k: return '대학'
    if '일반' in k or '실업' in k: return '일반'
    return '통합'

def norm_round(r):
    """(라운드 번호, 조) — 0 예비예선 1 예선 2 준준결승 3 준결승 4 결승B 5 결승(A)"""
    r = (r or '').strip()
    m = re.search(r'(\d+)조', r); heat = int(m.group(1)) if m else 0
    if r.startswith('결승'):
        if r.startswith('결승B'): return 4, 0
        if '오픈' in r or heat: return None, 0
        return 5, 0
    for k, v in ROUNDS:
        if r.startswith(k): return v, heat
    return None, 0

def level_of(g, kind):
    if '대학' in (kind or ''): return '대학'
    if '실업' in (kind or '') or '일반' in (kind or ''): return '일반'
    if not g: return '일반'
    n = int(g[1:])
    if g[0] == '초': return '초1-2' if n <= 2 else '초3-4' if n <= 4 else '초5-6'
    return '중등' if g[0] == '중' else '고등'

def build(src, out, today=None):
    today = today or date.today()
    s = sqlite3.connect(Path(src).resolve().as_uri() + '?mode=ro', uri=True)
    if os.path.exists(out): open(out, 'wb').close()
    o = sqlite3.connect(out); o.execute('PRAGMA journal_mode=MEMORY')
    o.executescript("""PRAGMA page_size=4096;
    CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE player(pid INTEGER PRIMARY KEY, key TEXT, name TEXT, gender TEXT, grade TEXT, level TEXT, org TEXT, sido TEXT, sn INTEGER);
    CREATE TABLE comp(cid INTEGER PRIMARY KEY, name TEXT, short TEXT, d1 INTEGER, d2 INTEGER, season INTEGER);
    CREATE TABLE result(pid INTEGER, cid INTEGER, d INTEGER, div TEXT, ev TEXT, sf INTEGER, rnd INTEGER, heat INTEGER, t REAL, pts INTEGER, rk INTEGER, org TEXT);""")
    meta = dict(s.execute('SELECT key,value FROM meta'))
    salt = meta.get('public_key_salt', '')
    has_roster = bool(s.execute("SELECT 1 FROM sqlite_master WHERE name='team_roster'").fetchone())
    roster = {}
    if has_roster:
        for pid, org in s.execute("SELECT player_id,roster_org FROM team_roster WHERE team_key='seongnam' ORDER BY added_at"): roster[pid] = org
    pid_of = {}
    for i, (pid, name, gender, by, kind, team, sido, sn) in enumerate(s.execute(
            "SELECT player_id,name,gender,birth_year,kind_nm,team_nm,sido,is_seongnam FROM player WHERE IFNULL(name,'')<>'' ORDER BY name,player_id"), 1):
        pid_of[pid] = i
        g = grade(by, today) if (by or '').isdigit() and not re.search('대학|실업|일반', kind or '') else ''
        o.execute('INSERT INTO player VALUES(?,?,?,?,?,?,?,?,?)', (i, hashlib.sha256((salt + pid).encode()).hexdigest()[:10], name, gender, g,
                  level_of(g, kind), roster.get(pid) or short_org(team), sido, sn or 0))
    # 일자가 빈 행은 그 대회에서 가장 많은 일자로 본다
    main_day, best = {}, {}
    for comp, dt, n in s.execute('SELECT competition_nm,event_date,COUNT(*) FROM player_history GROUP BY 1,2'):
        d8 = norm_date(dt)
        if d8 and n > best.get(comp, 0): best[comp] = n; main_day[comp] = d8
    cid_of, comps, seen, drop, rows = {}, {}, set(), dict(롱트랙=0, 종목=0, 라운드=0, 중복=0, 일자=0, 불가능기록=0), []
    for pid, comp, dt, kind, ev, rnd, team, rec, rk in s.execute("""SELECT player_id,competition_nm,event_date,kind_nm,event_nm,round_nm,team_nm,record,rank
            FROM player_history ORDER BY event_date,id"""):
        if pid not in pid_of: continue
        if ev not in EVENTS: drop['종목'] += 1; continue
        if not is_short_track(comp, dt, rnd or ''): drop['롱트랙'] += 1; continue
        r, heat = norm_round(rnd)
        if r is None: drop['라운드'] += 1; continue
        d8 = norm_date(dt) or main_day.get(comp)
        if not d8: drop['일자'] += 1; continue
        e, sf = EVENTS[ev]
        k = (pid, comp, e, sf, r, heat)
        if k in seen: drop['중복'] += 1; continue
        seen.add(k)
        disp, pts = rec_disp(rec); t = secs(disp)
        if t is not None and t < FLOOR[e]:
            t = None; drop['불가능기록'] += 1
        if comp not in cid_of: cid_of[comp] = len(cid_of) + 1
        c = cid_of[comp]; d = int(d8)
        a = comps.setdefault(c, [comp, d, d]); a[1] = min(a[1], d); a[2] = max(a[2], d)
        rows.append((pid_of[pid], c, d, norm_div(kind), e, sf, r, heat, t, pts, int(rk) if (rk or '').isdigit() else None, short_org(team)))
    o.executemany('INSERT INTO result VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', rows)
    for c, (name, d1, d2) in comps.items():
        o.execute('INSERT INTO comp VALUES(?,?,?,?,?,?)', (c, re.sub(r'\s+', ' ', name).strip(), short_comp(name), d1, d2, season_of(name, str(d1))))
    o.executemany('INSERT INTO meta VALUES(?,?)', [('built_at', datetime.now().strftime('%Y-%m-%d %H:%M')), ('today', today.isoformat()),
                  ('source_updated', meta.get('last_import', '')), ('latest', str(max((a[2] for a in comps.values()), default='')))])
    o.commit(); o.execute('VACUUM'); o.close(); s.close()
    return dict(players=len(pid_of), results=len(rows), comps=len(comps), dropped=drop)

if __name__ == '__main__':
    print(build(sys.argv[1], sys.argv[2]))
