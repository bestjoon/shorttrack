# -*- coding: utf-8 -*-
"""DB → 선수 대시보드(players.html) 공개용 데이터 (data/seongnam_players.js)

공개 범위: 이름 · 학년(계산값) · 소속(약칭) · 종별 · 경기 결과만. 선수 고유번호·출생년도는 넣지 않는다.
페이지 주소용 키(key)는 고유번호에 비밀 소금(salt, DB meta 에만 저장)을 붙인 해시 앞 10자리.

시즌: 3월(또는 4월 초) 종별종합 대회까지가 한 시즌.  예) 2026년 3월 종별종합 = 2025 시즌
  - 대회명에 '종별종합/종별 종합' 이 있고 1~6월이면 → (연도-1) 시즌
  - 그 밖의 대회는 1~3월이면 (연도-1) 시즌, 4월 이후면 그 해 시즌
메달: 모든 대회의 개인전 결승(결승Final·결승A·결승) 1~3위. 결승B·결승1조 등·계주·채점종합 제외.
쇼트트랙만: 대회명에 '스피드스케이팅' 이 있고 '쇼트트랙' 이 없는 대회(롱트랙)는 제외.

사용: python export_seongnam.py <DB> <출력 js> [--season 2026] [--today 2026-12-22]
"""
import sys, re, json, sqlite3, hashlib, secrets, argparse
from datetime import date

DISTS = ['500M', '1000M', '1500M']
MEDAL_ROUNDS = {'결승Final', '결승A', '결승'}
ROUND_ORDER = [('예비예선', 0), ('예선', 1), ('준준결승', 2), ('준결승', 3), ('결승B', 4), ('결승', 5)]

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
    s = (s or '').strip()
    if re.fullmatch(r'\d{8}', s): return s
    m = re.fullmatch(r'(\d{4})\.(\d{2})\.(\d{2})', s)
    return ''.join(m.groups()) if m else ''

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
    out = []; all_seasons = set()
    for pid, name, gender, by, kind_nm, team_nm, r_org, r_grp in players:
        rows = conn.execute("""SELECT competition_nm,event_date,kind_nm,event_nm,round_nm,team_nm,record,rank
            FROM player_history WHERE player_id=?""", (pid,)).fetchall()
        H = []
        for comp, dt, kind, ev, rnd, team, rec, rk in rows:
            d8 = norm_date(dt)
            if not d8 or rnd == '채점종합' or '릴레이' in ev or 'RELAY' in ev.upper(): continue
            if '스피드스케이팅' in comp and '쇼트트랙' not in comp: continue
            if ev not in ('500M', '1000M', '1500M', '2000M', '3000M', '1500M S.F', '3000M S.F'): continue
            H.append(dict(comp=comp, d=d8, kind=kind, ev=ev, rnd=rnd, team=team, rec=rec, rk=int(rk) if (rk or '').isdigit() else None,
                          s=season_of(comp, d8), t=secs(rec) if ev in DISTS else None))
        if not H: continue
        cur = a.season or max(h['s'] for h in H if True)
        seasons = sorted({h['s'] for h in H}); all_seasons.update(seasons)
        # 메달
        def is_medal(h): return h['rnd'] in MEDAL_ROUNDS and h['rk'] in (1, 2, 3)
        med_by_season = {}
        for h in H:
            if is_medal(h): med_by_season.setdefault(h['s'], [0, 0, 0])[h['rk'] - 1] += 1
        # 시즌 최고·개인 최고
        best = {}; season_best = {}
        for h in H:
            if h['t'] is None: continue
            k = (h['s'], h['ev'])
            if k not in season_best or h['t'] < season_best[k]['t']: season_best[k] = h
            if h['ev'] not in best or h['t'] < best[h['ev']]['t']: best[h['ev']] = h
        pb = {}
        for ev in DISTS:
            if ev not in best: continue
            b = best[ev]; prev = [h['t'] for h in H if h['ev'] == ev and h['t'] is not None and h['s'] < cur]
            pb[ev] = dict(rec=fmt(b['t']), comp=short_comp(b['comp']), season=b['s'], rnd=round_label(b['rnd']),
                          new=b['s'] == cur and (not prev or b['t'] < min(prev)),
                          diff=round(min(prev) - b['t'], 3) if (b['s'] == cur and prev and b['t'] < min(prev)) else None,
                          seasonRec=fmt(season_best[(cur, ev)]['t']) if (cur, ev) in season_best else '')
        yearly = [dict(season=s, **{ev: fmt(season_best[(s, ev)]['t']) if (s, ev) in season_best else '' for ev in DISTS},
                       medals=med_by_season.get(s, [0, 0, 0])) for s in seasons]
        # 이번 시즌 대회별 결과: 대회·종목별 가장 멀리 간 라운드
        cs = [h for h in H if h['s'] == cur]
        comps = {}
        for h in cs:
            c = comps.setdefault(h['comp'], dict(name=short_comp(h['comp']), full=h['comp'], d1=h['d'], d2=h['d'], ev={}))
            c['d1'] = min(c['d1'], h['d']); c['d2'] = max(c['d2'], h['d'])
            cur_e = c['ev'].get(h['ev'])
            if cur_e is None or round_rank(h['rnd']) > round_rank(cur_e['rnd']): c['ev'][h['ev']] = h
        comp_list = []
        for c in sorted(comps.values(), key=lambda c: c['d1'], reverse=True):
            evs = []
            for ev, h in sorted(c['ev'].items(), key=lambda kv: ['500M', '1000M', '1500M', '1500M S.F', '2000M', '3000M', '3000M S.F'].index(kv[0])):
                is_pb = h['t'] is not None and ev in pb and pb[ev]['new'] and abs(h['t'] - best[ev]['t']) < 1e-6
                evs.append(dict(ev=ev.replace(' S.F', ' 슈퍼파이널'), rnd=round_label(h['rnd']), rk=h['rk'], rec=rec_disp(h['rec'])[0], pts=rec_disp(h['rec'])[1],
                                medal=h['rk'] if is_medal(h) else 0, pb=is_pb))
            comp_list.append(dict(name=c['name'], date=f"{c['d1'][4:6]}.{c['d1'][6:]}" + (f"~{c['d2'][4:6]}.{c['d2'][6:]}" if c['d2'] != c['d1'] else ''), ev=evs))
        # 하이라이트
        hl = []
        for c in comp_list:
            golds = [e for e in c['ev'] if e['medal'] == 1]
            if len(golds) >= 2:
                hl.append(dict(p=0, kind='gold', title=f"{c['name']} {len(golds)}관왕", text=' · '.join(f"{e['ev']} {e['rec']}" for e in golds), sub=c['name'] + ' · ' + c['date']))
        multi = {c['name'] for c in comp_list if sum(e['medal'] == 1 for e in c['ev']) >= 2}
        for ev in DISTS:
            if ev in pb and pb[ev]['new'] and pb[ev]['diff']:
                hl.append(dict(p=1, kind='pb', title=f"{ev} 개인 최고 경신 −{pb[ev]['diff']:.3f}초", text=f"{pb[ev]['rnd']} {pb[ev]['rec']}", sub=pb[ev]['comp']))
        for pri, mv, label in [(2, 1, '금메달'), (3, 2, '은메달'), (4, 3, '동메달')]:
            for c in comp_list:
                if mv == 1 and c['name'] in multi: continue
                for e in c['ev']:
                    if e['medal'] == mv:
                        hl.append(dict(p=pri, kind=['', 'gold', 'silver', 'bronze'][mv], title=f"{e['ev']} {label}", text=f"결승 {mv}위 {e['rec']}", sub=c['name'] + ' · ' + c['date']))
        hl.sort(key=lambda x: x['p']); hl = hl[:5]
        for x in hl: x.pop('p')
        sm = med_by_season.get(cur, [0, 0, 0])
        org_hist = []
        for s in seasons:
            ts = [h['team'] for h in H if h['s'] == s and h['team']]
            if ts:
                t = short_org(max(set(ts), key=ts.count))
                if not org_hist or org_hist[-1]['org'] != t: org_hist.append(dict(org=t, from_=s))
        key = hashlib.sha256((salt + pid).encode()).hexdigest()[:10]
        g = grade(by, today) if by else ''
        lvl = g[0] if g else ('대학' if '대학' in (kind_nm or '') or (r_grp or '').find('대학') >= 0 else '일반')
        out.append(dict(key=key, name=name, gender=gender, grade=g, level=lvl, org=r_org or short_org(team_nm), group=r_grp or kind_nm,
                        season=cur, medals=sm, comps=len(comp_list), finals=sum(1 for c in comp_list for e in c['ev'] if e['rnd'] == '결승'),
                        pbNew=sum(1 for v in pb.values() if v['new'] and v['diff']), pb=pb, highlights=hl, seasonComps=comp_list,
                        yearly=yearly, orgHistory=[dict(org=o['org'], season=o['from_']) for o in org_hist],
                        careerMedals=[sum(y['medals'][i] for y in yearly) for i in range(3)]))
    out.sort(key=lambda p: (-(p['medals'][0] * 100 + p['medals'][1] * 10 + p['medals'][2]), p['name']))
    payload = dict(generated=today.isoformat(), season=a.season or max(all_seasons), seasonRule='3월 종별종합까지가 한 시즌 (예: 2026년 3월 종별종합 = 2025 시즌)',
                   medalRule='모든 대회 개인전 결승(결승A) 1~3위 · 결승B·계주 제외', players=out)
    open(a.out, 'w', encoding='utf-8').write('/* 자동 생성: db/tools/export_seongnam.py — 직접 고치지 마세요 */\nwindow.SN_PLAYERS = '
                                            + json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + ';\n')
    print('players', len(out), 'season', payload['season'])

if __name__ == '__main__':
    main()
