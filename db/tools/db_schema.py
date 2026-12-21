# -*- coding: utf-8 -*-
"""shorttrack_players.db 스키마 보강 (기존 player / player_history 테이블은 그대로 두고 확장만 함).

추가 내용 (v2)
- player.is_seongnam        : 1 = 성남팀, 0 = 아님 (기준: team_roster 의 'seongnam' 명단)
- player.seongnam_basis     : 성남팀 판정 근거 (예: '제42회 회장배')
- player.source_updated_at  : 대한체육회 사이트에서 마지막으로 가져온 시각
- team_roster               : 팀 명단(여러 팀·여러 기준 대회 저장 가능). 지금은 team_key='seongnam' 만 사용
- meta                      : schema_version 등
"""
import sqlite3

SCHEMA_VERSION = '2'

def ensure_schema(conn: sqlite3.Connection) -> None:
    cols = {r[1] for r in conn.execute("PRAGMA table_info(player)")}
    for name, ddl in [('is_seongnam', 'INTEGER NOT NULL DEFAULT 0'),
                      ('seongnam_basis', 'TEXT'),
                      ('source_updated_at', 'TEXT')]:
        if name not in cols:
            conn.execute(f"ALTER TABLE player ADD COLUMN {name} {ddl}")
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS team_roster (
        team_key        TEXT NOT NULL,          -- 'seongnam' 등
        basis_comp      TEXT NOT NULL,          -- 명단 기준 대회 (예: '제42회 회장배')
        player_id       TEXT NOT NULL,          -- 선수 고유번호 (player.player_id)
        roster_name     TEXT,                   -- 대회 페이지에 적힌 이름
        roster_org      TEXT,                   -- 대회 페이지에 적힌 소속(약칭)
        roster_group    TEXT,                   -- 대회 출전 종별 (예: '여자 중학부')
        entered         INTEGER NOT NULL DEFAULT 1,  -- 그 대회 실제 출전 여부
        note            TEXT,
        added_at        TEXT DEFAULT (datetime('now','localtime')),
        PRIMARY KEY (team_key, basis_comp, player_id)
    );
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE INDEX IF NOT EXISTS idx_history_player ON player_history(player_id, event_date);
    CREATE INDEX IF NOT EXISTS idx_player_seongnam ON player(is_seongnam);
    """)
    conn.execute("INSERT OR REPLACE INTO meta(key,value) VALUES('schema_version', ?)", (SCHEMA_VERSION,))


def refresh_seongnam_flag(conn: sqlite3.Connection, basis_comp: str) -> int:
    """team_roster 의 seongnam 명단(basis_comp 기준)으로 player.is_seongnam 를 다시 계산."""
    conn.execute("UPDATE player SET is_seongnam = 0, seongnam_basis = NULL")
    cur = conn.execute("""UPDATE player SET is_seongnam = 1, seongnam_basis = ?
        WHERE player_id IN (SELECT player_id FROM team_roster WHERE team_key='seongnam' AND basis_comp=?)""",
        (basis_comp, basis_comp))
    return cur.rowcount
