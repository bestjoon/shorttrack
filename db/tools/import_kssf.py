# -*- coding: utf-8 -*-
"""대한체육회 경기결과 사이트(result.sports.or.kr/SK)에서 Chrome 으로 수집한 선수 데이터를 DB 에 넣는다.

입력 (수집 묶음 폴더 하나):
  info.txt   : 선수 최종등록정보  고유번호(대시 허용)|이름|성별|출생년도|종별|소속팀 (팀코드)|시도|최종등록년도|등록구분
  comps.txt  : 대회명 사전        번호|대회명
  dict.txt   : 값 사전            K:종별^... / E:세부종목^... / R:라운드^... / T:소속^...
  rows*.txt  : 대회참가이력        선수순번,대회번호,일자(앞 2자리 뺌),K,E,R,T,기록,순위  (';' 또는 줄바꿈으로 구분)
  선수순번 = info.txt 의 줄 순서(0부터)

사용:  python import_kssf.py <DB 경로> <수집 폴더> [--roster roster.json --team seongnam --basis "제42회 회장배"]
- 선수는 고유번호로 upsert (성남팀이 아닌 선수도 그대로 넣을 수 있음)
- 이력은 (고유번호, 대회, 일자, 종목, 라운드, 기록) 이 같으면 건너뜀 → 사이트 종별 명칭이 바뀌어도 중복 안 생김
"""
import sys, re, json, glob, sqlite3, argparse, os
from datetime import datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from db_schema import ensure_schema, refresh_seongnam_flag

def load_bundle(folder):
    info = [l.rstrip('\n').split('|') for l in open(os.path.join(folder, 'info.txt'), encoding='utf-8') if l.strip()]
    comps = {}
    for l in open(os.path.join(folder, 'comps.txt'), encoding='utf-8'):
        if l.strip():
            i, n = l.rstrip('\n').split('|', 1); comps[int(i)] = n
    d = {}
    for l in open(os.path.join(folder, 'dict.txt'), encoding='utf-8'):
        if l.strip():
            k, v = l.rstrip('\n').split(':', 1); d[k] = v.split('^')
    rows = []
    for f in sorted(glob.glob(os.path.join(folder, 'rows*.txt'))):
        for part in re.split(r'[;\n]', open(f, encoding='utf-8').read()):
            if part.strip():
                rows.append(part.strip())
    return info, comps, d, rows

def full_date(s):
    """묶음의 일자를 DB 형식으로. 앞 2자리를 뺀 '261220' 과 온전한 '20261220' 을 모두 받는다.
    사이트가 일자를 비워 둔 값('-', '00000000')은 연도를 지어 붙이지 않고 그대로 둔다."""
    s = (s or '').strip()
    if s in ('', '-'): return '-'
    if not re.sub(r'[0.]', '', s): return '0000.00.00' if '.' in s else '00000000'
    if re.fullmatch(r'\d{8}|\d{4}\.\d{2}\.\d{2}', s): return s
    return '20' + s            # '261220' → '20261220', '12.02.10' → '2012.02.10'

def bad_date(s):
    return s == '-' or not re.sub(r'[0.]', '', s)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('db'); ap.add_argument('bundle')
    ap.add_argument('--roster'); ap.add_argument('--team', default='seongnam'); ap.add_argument('--basis')
    a = ap.parse_args()
    info, comps, d, rows = load_bundle(a.bundle)
    conn = sqlite3.connect(a.db)
    ensure_schema(conn)
    now = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    ids = []
    np = 0
    for f in info:
        pid = f[0].replace('-', '')
        ids.append(pid)
        tm = re.match(r'^(.+?)\s*\(([^)]+)\)\s*$', f[5]) or None
        team_nm, team_cd = (tm.group(1).strip(), tm.group(2).strip()) if tm else (f[5], '')
        rec = dict(player_id=pid, name=f[1], gender=f[2], birth_year=re.sub(r'\D', '', f[3]), kind_nm=f[4],
                   team_nm=team_nm, team_cd=team_cd, sido=f[6], last_reg_year=re.sub(r'\D', '', f[7]), reg_type=f[8])
        exists = conn.execute("SELECT 1 FROM player WHERE player_id=?", (pid,)).fetchone()
        if exists:
            conn.execute("""UPDATE player SET name=:name, gender=:gender, birth_year=:birth_year, kind_nm=:kind_nm,
                team_nm=:team_nm, team_cd=:team_cd, sido=:sido, last_reg_year=:last_reg_year, reg_type=:reg_type,
                updated_at=datetime('now','localtime') WHERE player_id=:player_id""", rec)
        else:
            conn.execute("""INSERT INTO player(player_id,name,gender,birth_year,kind_nm,team_nm,team_cd,sido,last_reg_year,reg_type)
                VALUES(:player_id,:name,:gender,:birth_year,:kind_nm,:team_nm,:team_cd,:sido,:last_reg_year,:reg_type)""", rec)
            np += 1
        conn.execute("UPDATE player SET source_updated_at=? WHERE player_id=?", (now, pid))
    added = skipped = 0
    for r in rows:
        p = r.split(',')
        if len(p) < 9:
            p = p + [''] * (9 - len(p))
        pi, ci, dt, k, e, rd, t = p[:7]
        record, rank = ','.join(p[7:-1]) if len(p) > 9 else p[7], p[-1]
        row = (ids[int(pi)], comps[int(ci)], full_date(dt), d['K'][int(k)], d['E'][int(e)], d['R'][int(rd)], d['T'][int(t)], record, rank)
        dup = conn.execute("""SELECT 1 FROM player_history WHERE player_id=? AND competition_nm=? AND event_date=?
            AND event_nm=? AND round_nm=? AND IFNULL(record,'')=?""", (row[0], row[1], row[2], row[4], row[5], row[7])).fetchone()
        if not dup and bad_date(row[2]):   # 일자 없는 행: DB 에서 일자를 바로잡았을 수 있으므로 일자를 빼고 비교
            dup = conn.execute("""SELECT 1 FROM player_history WHERE player_id=? AND competition_nm=? AND event_nm=? AND round_nm=?
                AND IFNULL(record,'')=?""", (row[0], row[1], row[4], row[5], row[7])).fetchone()
        if dup:
            skipped += 1; continue
        cur = conn.execute("""INSERT OR IGNORE INTO player_history(player_id,competition_nm,event_date,kind_nm,event_nm,round_nm,team_nm,record,rank)
            VALUES(?,?,?,?,?,?,?,?,?)""", row)
        if cur.rowcount: added += 1
        else: skipped += 1
    nr = 0
    if a.roster:
        roster = json.load(open(a.roster, encoding='utf-8'))
        conn.execute("DELETE FROM team_roster WHERE team_key=? AND basis_comp=?", (a.team, a.basis))
        for m in roster:
            conn.execute("""INSERT INTO team_roster(team_key,basis_comp,player_id,roster_name,roster_org,roster_group,entered,note)
                VALUES(?,?,?,?,?,?,?,?)""", (a.team, a.basis, m['player_id'], m['name'], m.get('org', ''), m.get('grp', ''),
                                            1 if m.get('entered', True) else 0, m.get('note', '')))
            nr += 1
        if a.team == 'seongnam':
            refresh_seongnam_flag(conn, a.basis)
    conn.execute("INSERT OR REPLACE INTO meta(key,value) VALUES('last_import', ?)", (now,))
    conn.commit()
    print(f"선수 {len(info)}명 (신규 {np}) / 이력 추가 {added}건, 중복 건너뜀 {skipped}건 / 명단 {nr}명")

if __name__ == '__main__':
    main()
