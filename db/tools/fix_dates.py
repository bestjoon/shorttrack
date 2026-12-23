# -*- coding: utf-8 -*-
"""일자가 비어 있는 이력 정리 (여러 번 실행해도 결과가 같음). 사용: python fix_dates.py <DB>
1) 예전 가져오기 도구가 만든 값 되돌리기: '' → '-', '20000000' → '00000000', '2000.00.00' → '0000.00.00'
   같은 선수·대회·종목·라운드·기록이 이미 있으면 중복 행 삭제
2) 확인된 실제 일자 채우기 (FIX)"""
import sys, sqlite3
FIX = [  # 대회, 종별, 종목, 라운드, 실제 일자, 근거
    ('제30회 회장배 전국남녀 쇼트트랙 스피드스케이팅대회', '여자초등5,6학년', '2000M', '결승Final', '20141206', '같은 날 예선, 다른 종별 2000M 결승 전부 2014-12-06'),
]
c = sqlite3.connect(sys.argv[1]); deleted = changed = fixed = 0
for bad, good in [('', '-'), ('20000000', '00000000'), ('2000.00.00', '0000.00.00')]:
    for id_, pid, comp, ev, rnd, rec in c.execute("SELECT id,player_id,competition_nm,event_nm,round_nm,IFNULL(record,'') FROM player_history WHERE event_date=?", (bad,)).fetchall():
        if c.execute("SELECT 1 FROM player_history WHERE player_id=? AND competition_nm=? AND event_nm=? AND round_nm=? AND IFNULL(record,'')=? AND id<>?", (pid, comp, ev, rnd, rec, id_)).fetchone():
            c.execute("DELETE FROM player_history WHERE id=?", (id_,)); deleted += 1
        else:
            c.execute("UPDATE player_history SET event_date=? WHERE id=?", (good, id_)); changed += 1
for comp, kind, ev, rnd, d, why in FIX:
    fixed += c.execute("UPDATE player_history SET event_date=? WHERE competition_nm=? AND kind_nm=? AND event_nm=? AND round_nm=? AND event_date IN ('-','00000000')", (d, comp, kind, ev, rnd)).rowcount
c.commit()
print(f'중복 삭제 {deleted} / 일자 표기 되돌림 {changed} / 실제 일자 채움 {fixed} / 이력 {c.execute("SELECT COUNT(*) FROM player_history").fetchone()[0]} / {c.execute("PRAGMA integrity_check").fetchone()[0]}')
