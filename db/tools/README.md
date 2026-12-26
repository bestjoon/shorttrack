# 선수 DB 도구 (shorttrack_players.db)

## 테이블
| 테이블 | 내용 |
|---|---|
| player | 선수 마스터. **player_id = 대한체육회 선수 고유번호(12자리)** — 모든 연결의 고유값. `is_seongnam`(1/0), `seongnam_basis`(판정 기준 대회), `source_updated_at` |
| player_history | 대회참가이력 (대회·일자·종별·종목·라운드·소속·기록·순위). 중복 키: 고유번호+대회+일자+종목+라운드 |
| team_roster | 팀 명단. `team_key`(seongnam 등) × `basis_comp`(기준 대회) × `player_id`, 대회 표기 이름·소속·종별·실제 출전 여부 |
| meta | schema_version, last_import |
| collect_log | (기존) data_scrap.py 대회 단위 수집 기록 |

성남팀 여부는 `team_roster` 의 seongnam 명단(현재 기준: 제42회 회장배)에서 계산해 `player.is_seongnam` 에 반영한다.
다른 선수도 같은 방법으로 넣을 수 있고(is_seongnam=0), 기준 대회를 바꾸면 `refresh_seongnam_flag()` 로 다시 계산한다.

## 갱신 절차
1. Chrome 에서 result.sports.or.kr/SK/INF701.do 를 열고 `kssf_collect.js` 실행 (고유번호 목록, DB 최신 일자 since 지정).
2. 결과 묶음(txt 또는 내려받은 json → `bundle_from_json.py`)을 `import_kssf.py` 로 넣기:
   `python tools/import_kssf.py shorttrack_players.db <묶음 폴더> [--roster roster.json --team seongnam --basis "제42회 회장배"]`
3. 대회 데이터 단위 대량 수집은 기존 `data_scrap.py` (2026-12-25 저장소에서 내리고 PC Backup/github_db_20261225/db 에 보관, requests, 사이트 접속 가능한 PC 에서).

## 선수 분석 사이트 게시 (선수분석_게시파일.bat)
- 비밀번호에 따라 화면이 다르다. 선수용 `db/analysis_password.txt` → `analysis/players_s.db.enc`, 코치용 `db/analysis_password_coach.txt` → `analysis/players.db.enc`.
- DB 나 비밀번호를 바꾼 뒤 실행하고 **두 .enc 파일을 모두** GitHub 의 `analysis` 폴더에 올린다. 비밀번호 파일과 원본 DB 는 올리지 않는다.
- PC 의 선수분석_실행.bat 은 비밀번호 없이 코치 화면으로 열린다.
