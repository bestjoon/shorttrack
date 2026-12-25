# -*- coding: utf-8 -*-
"""DB → 선수 대시보드(players.html) 공개용 데이터 (data/seongnam_players.js)

공개 범위: 이름 · 학년(계산값) · 소속(약칭) · 종별 · 경기 결과만. 선수 고유번호·출생년도는 넣지 않는다.
페이지 주소용 키(key)는 고유번호에 비밀 소금(salt, DB meta 에만 저장)을 붙인 해시 앞 10자리.

시즌: 3월(또는 4월 초) 종별종합 대회까지가 한 시즌.  예) 2026년 3월 종별종합 = 2025 시즌
  - 대회명에 '종별종합/종별 종합' 이 있고 1~6월이면 → (연도-1) 시즌
  - 그 밖의 대회는 1~3월이면 (연도-1) 시즌, 4월 이후면 그 해 시즌
메달: 모든 대회의 개인전 결승(결승Final·결승A·결승) 1~3위. 결승B·결승1조 등·계주·채점종합 제외.
쇼트트랙만: 롱트랙 기록은 is_short_track() 으로 제외. 있을 수 없는 기록(FLOOR 미만)은 시간만 비운다.

사용: python export_seongnam.py <DB> <출력 js> [--season 2026] [--today 2026-12-22]
"""
import sys, re, json, sqlite3, hashlib, secrets, argparse
from datetime import date

DISTS = ['500M', '1000M', '1500M']
MEDAL_ROUNDS = {'결승Final', '결승A', '결승'}
ROUND_ORDER = [('예비예선', 0), ('예선', 1), ('준준결승', 2), ('준결승', 3), ('결승B', 4), ('결승', 5)]

FLOOR = {'500M': 39.0, '1000M': 80.0, '1500M': 125.0, '2000M': 165.0, '3000M': 255.0}   # 이보다 빠르면 사이트 입력 오류로 본다

def is_short_track(comp, dt, rnd):
    """롱트랙(스피드스케이팅) 행 거르기. 동계체전처럼 두 종목이 섞인 대회는 일자에 점이 있고 라운드가 'N조'인 행이 롱트랙"""
    if '공인기록회' in comp: return False
    if '스피드스케이팅' in comp and '쇼트트랙' not in comp: return False
    if re.fullmatch(r'\d+조', rnd or '') and '.' in (dt or '') and '쇼트트랙' not in comp: return False
    return True

def short_org(o):
    o = o or ''
    for a, b in [('여자고등학교', '여고'), ('여자중학교', '여중'), ('초등학교', '초'), ('중학교', '중'), ('고등학교', '고'), ('대학교', '대')]:
        if o.endswith(a): return o[:-len(a)] + b
    return o

def short_comp(n):
    n = re.sub(r'\s+', ' ', n or '').strip()
    m = re.search(r'(제\s?\d+회)', n)
    no = m.group(1).replace(' ', '') if m else ''
    if '종별' in n: return f'{no} 종별종합'
    if '회장배' in n: return f'{no} 회장배'
    if '국무총리배' in n: return f'{no} 국무총리배'
    if '교보생명컵' in n: return f'{no} 교보생명컵'
    if '꿈나무' in n and '쇼트트랙' in n: return f'{no} 꿈나무선수권'
    if '동계체' in n: return f'{no} 동계체전'
    if '유라클배' in n: return f'{no} 유라클배'
    if '주니어' in n:
        y = re.match(r'(\d{4})', n); return f'{y.group(1) if y else ""} 주니어선수권'.strip()
    if '국가대표' in n and '종합' in n: return f'{no} 종합선수권(국대 2차)'
    if '국가대표' in n:
        s = re.search(r'(\d{4}/\d{2,4})시즌', n); k = re.search(r'(\d)차', n)
        return f'{s.group(1) if s else ""} 국가대표 {k.group(1) + "차 " if k else ""}선발전'.strip()
    if '유니버시아드' in n or '세계대학' in n: return '유니버시아드 선발전'
    if '종합' in n: return f'{no} 종합선수권'
    return n[:24]

def norm_date(s):
    """올바른 날짜면 YYYYMMDD, 아니면 '' ('-', '00000000', '20000000' 등)"""
    d = re.sub(r'\D', '', s or '')
    try: return d if len(d) == 8 and date(int(d[:4]), int(d[4:6]), int(d[6:])).year >= 1990 else ''
    except ValueError: return ''

def season_of(comp, d8):
    y, mth = int(d8[:4]), int(d8[4:6])
    if ('종별종합' in comp or '종별 종합' in comp) and mth <= 6: return y - 1
    return y - 1 if mth <= 3 else y

def secs(rec):
    r = re.sub(r'\([^)]*\)?', '', rec or '').strip()
    m = re.fullmatch(r'(\d+):(\d+(?:\.\d+)?)', r)
    if m: return int(m.group(1)) * 60 + float(m.group(2))
    m = re.fullmatch(r'(\d+(?:\.\d+)?)', r)
    return float(m.group(1)) if m else None

def fmt(t):
    if t is None: return ''
    m, s = divmod(t, 60)
    return f'{int(m)}:{s:06.3f}' if m else f'{s:.3f}'

def rec_disp(rec):
    rec = (rec or '').strip()
    pts = None
    m = re.match(r'^\((\d+)(?:점)?\)\s*(.*)$', rec) or re.match(r'^(?P<t>.*?)\((\d+)\)$', rec)
    if m:
        if rec.startswith('('): pts, rec = int(m.group(1)), m.group(2)
        else: rec, pts = m.group(1), int(m.group(2))
    r = re.sub(r'^00:', '', rec); r = re.sub(r'^0(\d:)', r'\1', r)
    return r, pts

def round_rank(r):
    if r.startswith('결승') and r not in ('결승B',) and not r.startswith('결승B'):
        return 5 if (r in MEDAL_ROUNDS or 'Final' in r) else 4.5
    for k, v in ROUND_ORDER:
        if r.startswith(k): return v
    return -1

def round_label(r):
    if r.startswith('결승B'): return '결승B'
    if r.startswith('결승'): return '결승'
    m = re.match(r'(예비예선|예선|준준결승|준결승)(\d+조)?', r)
    return (m.group(1) + (' ' + m.group(2) if m.group(2) else '')) if m else r

def grade(by, today):
    sy = today.year if today.month >= 3 else today.year - 1
    g = sy - int(by) - 6
    if 1 <= g <= 6: return f'초{g}'
    if 7 <= g <= 9: return f'중{g-6}'
    if 10 <= g <= 12: return f'고{g-9}'
    return ''

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('db'); ap.add_argument('out')
    ap.add_argument('--season', type=int); ap.add_argument('--today')
    a = ap.parse_args()
    today = date.fromisoformat(a.today) if a.today else date.today()
    conn = sqlite3.connect(a.db)
    salt = conn.execute("SELECT value FROM meta WHERE key='public_key_salt'").fetchone()
    if not salt:
        salt = (secrets.token_hex(16),); conn.execute("INSERT INTO meta(key,value) VALUES('public_key_salt',?)", salt); conn.commit()
    salt = salt[0]
    players = conn.execute("""SELECT p.player_id,p.name,p.gender,p.birth_year,p.kind_nm,p.team_nm,
        (SELECT roster_org FROM team_roster r WHERE r.player_id=p.player_id AND r.team_key='seongnam' ORDER BY added_at DESC LIMIT 1),
        (SELECT roster_group FROM team_roster r WHERE r.player_id=p.player_id AND r.team_key='seongnam' ORDER BY added_at DESC LIMIT 1)
        FROM player p WHERE p.is_seongnam=1""").fetchall()
    comp_date = {}; _n = {}
    for comp, dt, n in conn.execute("SELECT competition_nm,event_date,COUNT(*) FROM player_history GROUP BY 1,2 ORDER BY 1,2"):
        d8 = norm_date(dt)
        if d8 and n > _n.get(comp, 0): _n[comp] = n; comp_date[comp] = d8
    out = []; all_seasons = set()
    for pid, name, gender, by, kind_nm, team_nm, r_org, r_grp in players:
        rows = conn.execute("""SELECT competition_nm,event_date,kind_nm,event_nm,round_nm,team_nm,record,rank
            FROM player_history WHERE player_id=?""", (pid,)).fetchall()
        H = []; orgs = {}   # orgs: 시즌별 소속 (소속 이력은 롱트랙 출전 때의 소속도 센다)
        for comp, dt, kind, ev, rnd, team, rec, rk in rows:
            d8 = norm_date(dt) or (comp_date.get(comp, '') if rec else '')   # 기록은 있는데 일자가 없으면 그 대회의 대표 일자
            if not d8 or rnd == '채점종합' or '릴레이' in ev or 'RELAY' in ev.upper(): continue
            if '스피드스케이팅' in comp and '쇼트트랙' not in comp: continue
            if ev not in ('500M', '1000M', '1500M', '2000M', '3000M', '1500M S.F', '3000M S.F'): continue
            if team: orgs.setdefault(season_of(comp, d8), []).append(team)
            if not is_short_track(comp, dt, rnd): continue
            base = ev.replace(' S.F', ''); t0 = secs(rec_disp(rec)[0])
            if t0 is not None and t0 < FLOOR[base]: rec = ''   # 불가능한 기록(예: 1000M 13초)은 시간만 비우고 순위는 살린다
            H.append(dict(comp=comp, d=d8, kind=kind, ev=ev, rnd=rnd, team=team, rec=rec, rk=int(rk) if (rk or '').isdigit() else None,
                          s=season_of(comp, d8), t=secs(rec) if ev in DISTS else None))
        if not H: continue
        cur = a.season or max(h['s'] for h in H)
        seasons = sorted({h['s'] for h in H}); all_seasons.update(seasons)
        def is_medal(h): return h['rnd'] in MEDAL_ROUNDS and h['rk'] in (1, 2, 3)
        med_by_season = {}
        for h in H:
            if is_medal(h): med_by_season.setdefault(h['s'], [0, 0, 0])[h['rk'] - 1] += 1
        season_best = {}; best = {}
        for h in H:
            if h['t'] is None: continue
            k = (h['s'], h['ev'])
            if k not in season_best or h['t'] < season_best[k]['t']: season_best[k] = h
            if h['ev'] not in best or h['t'] < best[h['ev']]['t']: best[h['ev']] = h
        def prev_best(ev, s):
            v = [h['t'] for h in H if h['ev'] == ev and h['t'] is not None and h['s'] < s]
            return min(v) if v else None
        def pb_new(ev, s):   # (새 개인최고 여부, 줄인 시간) — 그 시즌 최고가 이전 시즌들 최고보다 빠르면
            sb = season_best.get((s, ev)); pv = prev_best(ev, s)
            if not sb: return False, None
            if pv is None: return False, None
            return (sb['t'] < pv), (round(pv - sb['t'], 3) if sb['t'] < pv else None)
        pb = {}
        for ev in DISTS:
            if ev not in best: continue
            b = best[ev]
            pb[ev] = dict(rec=fmt(b['t']), comp=short_comp(b['comp']), season=b['s'], rnd=round_label(b['rnd']))
        yearly = [dict(season=s, **{ev: fmt(season_best[(s, ev)]['t']) if (s, ev) in season_best else '' for ev in DISTS},
                       medals=med_by_season.get(s, [0, 0, 0])) for s in seasons]
        bys = {}
        for s in seasons:
            cs = [h for h in H if h['s'] == s]
            comps = {}
            for h in cs:
                c = comps.setdefault(h['comp'], dict(name=short_comp(h['comp']), d1=h['d'], d2=h['d'], ev={}))
                c['d1'] = min(c['d1'], h['d']); c['d2'] = max(c['d2'], h['d'])
                cur_e = c['ev'].get(h['ev'])
                if cur_e is None or round_rank(h['rnd']) > round_rank(cur_e['rnd']): c['ev'][h['ev']] = h
            comp_list = []
            for c in sorted(comps.values(), key=lambda c: c['d1'], reverse=True):
                evs = []
                for ev, h in sorted(c['ev'].items(), key=lambda kv: ['500M', '1000M', '1500M', '1500M S.F', '2000M', '3000M', '3000M S.F'].index(kv[0])):
                    sbh = season_best.get((s, ev)); new, _ = pb_new(ev, s) if ev in DISTS else (False, None)
                    is_pb = bool(new and h['t'] is not None and sbh and abs(h['t'] - sbh['t']) < 1e-6)
                    r, pts = rec_disp(h['rec'])
                    evs.append(dict(ev=ev.replace(' S.F', ' 슈퍼파이널'), rnd=round_label(h['rnd']), rk=h['rk'], rec=r, pts=pts,
                                    medal=h['rk'] if is_medal(h) else 0, pb=is_pb))
                y1 = c['d1'][:4]
                comp_list.append(dict(name=c['name'], date=f"{y1}.{c['d1'][4:6]}.{c['d1'][6:]}" + (f"~{c['d2'][4:6]}.{c['d2'][6:]}" if c['d2'] != c['d1'] else ''), ev=evs))
            hl = []
            multi = set()
            for c in comp_list:
                golds = [e for e in c['ev'] if e['medal'] == 1]
                if len(golds) >= 2:
                    multi.add(c['name'])
                    hl.append(dict(p=0, kind='gold', title=f"{c['name']} {len(golds)}관왕", text=' · '.join(f"{e['ev']} {e['rec']}" for e in golds), sub=c['date']))
            pbn = 0
            for ev in DISTS:
                new, diff = pb_new(ev, s)
                if new:
                    pbn += 1; h = season_best[(s, ev)]
                    hl.append(dict(p=1, kind='pb', title=f"{ev} 개인 최고 경신 −{diff:.3f}초", text=f"{round_label(h['rnd'])} {fmt(h['t'])}", sub=short_comp(h['comp'])))
            for pri, mv, label in [(2, 1, '금메달'), (3, 2, '은메달'), (4, 3, '동메달')]:
                for c in comp_list:
                    if mv == 1 and c['name'] in multi: continue
                    for e in c['ev']:
                        if e['medal'] == mv:
                            hl.append(dict(p=pri, kind=['', 'gold', 'silver', 'bronze'][mv], title=f"{c['name']} {e['ev']} {label}", text=f"결승 {mv}위 {e['rec']}", sub=c['date']))
            hl.sort(key=lambda x: x['p']); hl = hl[:5]
            for x in hl: x.pop('p')
            bys[str(s)] = dict(medals=med_by_season.get(s, [0, 0, 0]), comps=len(comp_list),
                               finals=sum(1 for c in comp_list for e in c['ev'] if e['rnd'] == '결승'), pbNew=pbn,
                               highlights=hl, results=comp_list,
                               best={ev: fmt(season_best[(s, ev)]['t']) for ev in DISTS if (s, ev) in season_best})
        org_hist = []
        for s in sorted(orgs):
            ts = orgs[s]
            if ts:
                t = short_org(max(sorted(set(ts)), key=ts.count))
                if not org_hist or org_hist[-1]['org'] != t: org_hist.append(dict(org=t, season=s))
        key = hashlib.sha256((salt + pid).encode()).hexdigest()[:10]
        g = grade(by, today) if by else ''
        lvl = g[0] if g else ('대학' if '대학' in (kind_nm or '') or (r_grp or '').find('대학') >= 0 else '일반')
        out.append(dict(key=key, name=name, gender=gender, grade=g, level=lvl, org=r_org or short_org(team_nm), group=r_grp or kind_nm,
                        pb=pb, yearly=yearly, orgHistory=org_hist, seasons=bys,
                        careerMedals=[sum(y['medals'][i] for y in yearly) for i in range(3)]))
    out.sort(key=lambda p: p['name'])
    payload = dict(generated=today.isoformat(), season=a.season or max(all_seasons), seasonList=sorted(all_seasons, reverse=True), seasonRule='3월 종별종합까지가 한 시즌 (예: 2026년 3월 종별종합 = 2025 시즌)',
                   medalRule='모든 대회 개인전 결승(결승A) 1~3위 · 결승B·계주 제외', players=out)
    open(a.out, 'w', encoding='utf-8').write('/* 자동 생성: db/tools/export_seongnam.py — 직접 고치지 마세요 */\nwindow.SN_PLAYERS = '
                                            + json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + ';\n')
    print('players', len(out), 'season', payload['season'])

if __name__ == '__main__':
    main()
