'use strict';
/* 화면. 데이터는 DB(SQLite) 파일을 브라우저에서 직접 열어 읽는다 — PC: 실행 프로그램이 주는 사본, 웹: 암호화된 사본. */
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k, d) { try { const v = localStorage.getItem('sa-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('sa-' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }, del(k) { try { localStorage.removeItem('sa-' + k); } catch (e) {} } };
const fmt = t => t == null ? '-' : t >= 60 ? Math.floor(t / 60) + ':' + (t % 60).toFixed(3).padStart(6, '0') : t.toFixed(3);
const pct = p => p >= .995 ? '99%+' : p > 0 && p < .01 ? '<1%' : Math.round(p * 100) + '%';
const rate = (w, n) => Math.round(w / n * 100) + '%';
const dstr = d => { d = String(d); return d.slice(0, 4) + '.' + d.slice(4, 6) + '.' + d.slice(6); };
const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const LANES = [['흰', '#f0f0f0'], ['노', '#f5c842'], ['빨', '#e63946'], ['파', '#4895ef'], ['보', '#9b5de5'], ['검', '#3a3a4a'], ['주', '#f4823a'], ['초', '#2fbf71'], ['회', '#9aa3ad']];
const GRP = { E: '초등부', 12: '초1-2', 34: '초3-4', 56: '초5-6', M: '중학부', H: '고등부', U: '대학부', G: '일반부' };
const grpName = g => (g[0] === 'W' ? '여자 ' : '남자 ') + (GRP[g.slice(1)] || g.slice(1));
const TRAITS = ['스타트 빠름', '선두 유지형', '후반 추월형', '인코스 추월', '아웃코스 추월', '자리싸움 강함', '막판 스퍼트', '체력형', '반칙 주의'];
const PTS = ev => ev === '2000M' || ev === '3000M';
let D, ST, NOW, match, MEETS = [];
/* 화면 종류: ROLE 은 연 파일이 정하고(coach·athlete), 코치는 VIEW 로 선수 화면을 미리 볼 수 있다 */
let ROLE = 'coach', VIEW = false;
const AM = () => ROLE === 'athlete' || VIEW, NK = () => AM() ? 'notes-s' : 'notes';
const app = $('#app');

/* ── DB 열기 ── */
async function decrypt(buf, pass) {
  const u = new Uint8Array(buf); if (new TextDecoder().decode(u.slice(0, 5)) !== 'SADB1') throw new Error('형식');
  const it = new DataView(buf).getUint32(5), salt = u.slice(9, 25), iv = u.slice(25, 37), km = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: it }, km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const z = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, u.slice(37));
  return new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
async function openDb(buf) {
  const SQL = await initSqlJs({ locateFile: f => 'analysis/' + f }), db = new SQL.Database(new Uint8Array(buf));
  const all = q => { const r = db.exec(q)[0]; return r ? r.values.map(v => Object.fromEntries(r.columns.map((c, i) => [c, v[i]]))) : []; };
  D = SA.load(all); db.close(); ROLE = D.meta.role === 'athlete' ? 'athlete' : 'coach'; D.heats.forEach(h => h.comp0 = SA.dnum(h.comp.d1)); ST = SA.stateAt(D); NOW = Math.max(SA.dnum(D.latest), Math.floor(Date.now() / 864e5)); match = SA.matcher(D);
}
/* 파일이 두 개다: 코치용(players.db.enc)과 선수용(players_s.db.enc). 비밀번호로 열리는 쪽의 화면을 보여 준다.
   구분은 암호화된 DB 안의 meta.role 로 하므로 주소나 저장값을 바꿔도 코치 화면이 열리지 않는다 */
const FILES = { coach: 'analysis/players.db.enc', athlete: 'analysis/players_s.db.enc' }, _enc = {};
const encOf = k => _enc[k] || (_enc[k] = fetch(FILES[k], { cache: 'no-cache' }).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null).then(b => { if (!b) delete _enc[k]; return b; }));
/** 비밀번호로 열리는 파일을 찾는다. 'net' = 파일을 하나도 못 받음, null = 비밀번호가 맞지 않음 */
async function unlock(pass) {
  const first = store.get('role', 'coach') === 'athlete' ? 'athlete' : 'coach'; let got = 0;
  for (const k of [first, first === 'coach' ? 'athlete' : 'coach']) { const e = await encOf(k); if (!e) continue; got++; try { return await decrypt(e, pass); } catch (x) {} }
  return got ? null : 'net';
}
const NETERR = '<div class="empty">선수 DB를 불러오지 못했습니다. 인터넷 연결을 확인하고 새로고침해 주세요.</div>';
async function boot() {
  if (location.protocol === 'file:') { app.innerHTML = '<div class="card gate"><h2>실행 파일로 열어 주세요</h2><p class="note">이 파일을 바로 열면 브라우저가 DB를 읽지 못합니다. 폴더의 “선수분석_실행.bat”을 더블클릭해 주세요.</p></div>'; return; }
  const local = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  if (local) { try { const r = await fetch('analysis/players.db', { cache: 'no-store' }); if (r.ok) { await openDb(await r.arrayBuffer()); return start(); } } catch (e) { console.error(e); } }
  const saved = store.get('pass'); if (saved) { const b = await unlock(saved); if (b === 'net') { app.innerHTML = NETERR; return; } if (b) { await openDb(b); store.set('role', ROLE); $('#logout').hidden = false; return start(); } store.del('pass'); store.del('role'); }
  gate();
}
function gate() {
  encOf('coach'); encOf('athlete');   // 입력하는 동안 미리 받아 둔다
  app.innerHTML = `<form class="card gate" id="g"><h2>🔒 팀 전용</h2><p class="note">팀 전용 자료입니다. 팀 비밀번호를 입력해 주세요.</p><input type="password" id="pw" autocomplete="current-password" aria-label="팀 비밀번호" placeholder="팀 비밀번호" required><label class="row sub"><input type="checkbox" id="keep" checked> 이 기기에서 다시 묻지 않기</label><button class="btn fill">열기</button><div class="err" id="ge" role="alert"></div></form>`;
  $('#g').onsubmit = async e => { e.preventDefault(); const b = $('button', e.target), pw = $('#pw').value.trim(); b.disabled = true; b.textContent = '여는 중…'; $('#ge').textContent = '';
    const buf = await unlock(pw); if (!buf || buf === 'net') { $('#ge').textContent = buf === 'net' ? '선수 DB를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.' : typeof DecompressionStream === 'undefined' ? '이 브라우저는 지원하지 않습니다. 브라우저를 최신 버전으로 업데이트해 주세요.' : '비밀번호가 맞지 않습니다.'; b.disabled = false; b.textContent = '열기'; return; }
    await openDb(buf); if ($('#keep').checked) { store.set('pass', pw); store.set('role', ROLE); } $('#logout').hidden = false; start(); };
  $('#pw').focus();
}
async function start() {
  try { const h = await (await fetch('portal.html', { cache: 'no-cache' })).text(), re = /start:\s*'([\d-]+)',\s*end:\s*'([\d-]+)'[^}]*?url:\s*'([\w.-]+\.html)'/g; let m;
    while (m = re.exec(h)) { const i = Math.max(h.lastIndexOf("name: '", m.index), h.lastIndexOf("name:'", m.index)), n = (h.slice(i).match(/name:\s*'([^']+)'/) || [])[1]; MEETS.push({ url: m[3], d1: +m[1].replace(/-/g, ''), d2: +m[2].replace(/-/g, ''), name: n || m[3] }); } } catch (e) {}
  MEETS = MEETS.filter(m => !/schedule/.test(m.url)).sort((a, b) => b.d1 - a.d1);
  suggest($('#gs'), p => { $('#gs input').value = ''; $('#gs ul').hidden = true; $('#gs input').blur(); location.hash = '#/p/' + p.key; }, null, '선수 이름으로 검색...'); $('#gs').hidden = false; $('.bar .sp').hidden = true;
  document.addEventListener('pointerdown', e => $$('.sug').forEach(b => { if (!b.contains(e.target)) { const u = $('ul', b); if (u) u.hidden = true; } }));
  addEventListener('hashchange', route); route();
}

/* ── 공통 조각 ── */
const lvTxt = p => p.grade || p.level;
const nameA = (p, extra) => `<a class="nm${p.sn ? ' sn' : ''}" href="#/p/${p.key}">${esc(p.name)}</a>${extra ? ` <span class="sub">${esc(p.org)} · ${esc(lvTxt(p))}</span>` : ''}`;
const bar = p => `<span class="pb"><i><u style="width:${Math.round(p * 100)}%"></u></i><b>${pct(p)}</b></span>`;
const best = (p, ev, days, st, now) => { const a = SA.times(st || ST, p.pid, ev, now || NOW, days || 400); return a.length ? a[0] : null; };
const pbOf = (p, ev) => { let b = null; for (const r of p.res) if (r.ev === ev && !r.sf && r.t && (!b || r.t < b.t)) b = r; return b; };
const seasonBest = (p, ev, s) => { let b = null; for (const r of p.res) if (r.ev === ev && !r.sf && r.t && r.comp.season === s && (!b || r.t < b)) b = r.t; return b; };
const medals = rs => { const m = [0, 0, 0]; rs.forEach(r => { if (r.rnd === 5 && r.rk >= 1 && r.rk <= 3) m[r.rk - 1]++; }); return m; };
const h2h = (a, b, days, st, now) => { const f = (x, y) => ((st || ST).h2h.get(SA.hk(x.pid, y.pid)) || []).filter(d => !days || (now || NOW) - d <= days).length; return [f(a, b), f(b, a)]; };
const chipset = (id, items, cur, cls) => `<div class="chips ${cls || ''}" data-set="${id}">${items.map(([v, l]) => `<button type="button" class="chip${String(v) === String(cur) ? ' on' : ''}" aria-pressed="${String(v) === String(cur)}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>`;
const onset = (id, fn) => $$(`[data-set="${id}"] .chip`).forEach(b => b.onclick = () => fn(b.dataset.v));
const pick = (id, label, opts, cur, cls) => `<label class="pick ${cls || ''}${cur ? ' set' : ''}"><span>${esc((opts.find(o => String(o[0]) === String(cur)) || opts[0])[1])}</span><select id="${id}" aria-label="${label}">${opts.map(o => `<option value="${esc(o[0])}"${String(o[0]) === String(cur) ? ' selected' : ''}>${esc(o[1])}</option>`).join('')}</select></label>`;
const ttl = (t, meta, btn, cls) => `<div class="ttl"><i class="dot"></i><h1${cls ? ` class="${cls}"` : ''}>${t}</h1>${btn || ''}<span class="meta">${meta || ''}</span></div>`;
/* IR(Iceline Rating) 지수: 엔진의 종합 점수(ST.R). 계산에 쓰인 경기가 적으면 시작 점수의 영향이 커서 '참고'로 표시 */
const IR_MIN = 20, irN = p => ST.n.get(p.pid) || 0, irV = p => ST.R.has(p.pid) ? Math.round(ST.R.get(p.pid)) : null, irLow = p => irN(p) < IR_MIN, irTag = p => irV(p) != null && irLow(p) ? ` <span class="tag ref" title="IR 계산에 쓰인 경기가 ${irN(p)}경기뿐입니다">참고</span>` : '';
/* 그 종목 최근 13개월 경기가 적으면 다른 종목 성적으로 추정한 확률이라 표시한다. 2000·3000M 는 득점경기로 함께 센다 */
const EV_MIN = 3, evn = ev => PTS(ev) ? '2000·3000M' : ev, evRes = (p, ev, now) => p.res.filter(r => r.rk && !r.sf && (PTS(ev) ? PTS(r.ev) : r.ev === ev) && (now || NOW) - r.dn <= 400 && r.dn < (now || NOW) + 1), evLow = (p, ev, now) => evRes(p, ev, now).length < EV_MIN;
const lackTag = (p, ev, now) => { const n = evRes(p, ev, now).length; return n < EV_MIN ? ` <span class="tag ref" title="최근 13개월 ${evn(ev)} 경기가 ${n}경기라 다른 종목 성적으로 추정한 값입니다">자료 부족 ${n}경기</span>` : ''; };
const LACK = ev => `‘자료 부족’은 최근 13개월 ${evn(ev)} 경기가 ${EV_MIN}경기 미만인 선수입니다. 다른 종목 성적으로 추정한 확률이라 덜 정확합니다.`;
const irAgo = p => { const S = D._y || (D._y = SA.stateAt(D, +new Date((NOW - 365) * 864e5).toISOString().slice(0, 10).replace(/-/g, ''))); return S.R.has(p.pid) && irV(p) != null ? irV(p) - Math.round(S.R.get(p.pid)) : null; };
const IRHELP = () => `<details class="irh"><summary>IR 지수란?<span class="tog" aria-hidden="true">▼</span></summary><div>IR(Iceline Rating) 지수는 같은 조에서 뛴 선수끼리 순위를 비교해 매긴 실력 점수입니다. 강한 상대를 앞서면 많이, 약한 상대를 앞서면 조금 오릅니다.<ul><li>처음 출전한 종별에 따라 800~1000점에서 시작합니다. 순위로만 계산하며 기록(초)은 반영하지 않습니다.</li><li>계산에 쓰인 경기가 ${IR_MIN}경기 미만이면 <span class="tag ref">참고</span>로 표시합니다. 아직 시작 점수의 영향이 큽니다.</li><li>남녀 사이, 나이 차이가 큰 선수 사이의 비교에는 맞지 않습니다.</li></ul></div></details>`;
const rkTxt = k => k ? `<span class="rk${k < 4 ? ' r' + k : ''}">${k}위</span>` : '-';
const medalChips = m => ['금', '은', '동'].map((l, i) => `<span class="mch r${i + 1}">${l} ${m[i]}</span>`).join('');
const FOOT = () => AM() ? `<p class="note foot">DB 기준: ${dstr(D.latest)} 대회까지 · 대한체육회 경기기록</p>` : `<p class="note foot">DB 기준: ${dstr(D.latest)} 대회까지 · 대한체육회 경기기록. 확률은 지난 기록·순위·맞대결로 계산한 참고값입니다. 진출 여부를 제42회 회장배에서 78%, 제5회 국무총리배에서 74% 맞혔습니다(대회 이전 자료와 앞 라운드 결과로 계산).</p>`;
function suggest(box, onPick, filter, ph) {
  ph = ph || '선수 이름으로 추가';
  box.innerHTML = '<input type="search" autocomplete="off" placeholder="' + ph + '" aria-label="' + ph + '"><ul hidden></ul>'; const i = $('input', box), u = $('ul', box);
  const go = () => { const q = i.value.trim(); if (!q) { u.hidden = true; return; } const L = D.list.filter(p => p.name.includes(q) && (!filter || filter(p))).slice(0, 30); u.hidden = false;
    u.innerHTML = L.length ? L.map(p => `<li><button type="button" data-k="${p.key}"><b class="${p.sn ? 'sn' : ''}">${esc(p.name)}</b> <span class="sub">${esc(p.gender)} · ${esc(lvTxt(p))} · ${esc(p.org)}</span></button></li>`).join('') : '<li class="empty">DB에 없는 선수입니다</li>'; $$('button', u).forEach(b => b.onclick = () => onPick(D.byKey.get(b.dataset.k))); };
  i.addEventListener('input', e => { if (!e.isComposing) go(); }); i.addEventListener('compositionend', go); i.addEventListener('focus', go);
}
const tip = $('#tip');
document.addEventListener('pointerover', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (!t) { tip.className = ''; return; } tip.textContent = t.dataset.tip; tip.className = 'on'; const r = t.getBoundingClientRect(), w = tip.offsetWidth; tip.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + 'px'; tip.style.top = Math.max(6, r.top - 34) + 'px'; });

/** 시즌별 최고기록 선 그래프 — 위로 갈수록 빠름 */
function lines(ps, ev) {
  const ss = []; for (let s = D.season - 6; s <= D.season; s++) ss.push(s);
  const S = ps.map(p => ss.map(s => seasonBest(p, ev, s))), v = S.flat().filter(x => x); if (!v.length) return '<div class="empty">최근 7시즌 기록이 없습니다</div>';
  let lo = Math.min(...v), hi = Math.max(...v); const pad = Math.max((hi - lo) * .12, .3); lo -= pad; hi += pad; const W = 640, H = 250, L = 58, R = 14, T = 12, B = 28, x = i => L + i * (W - L - R) / (ss.length - 1), y = t => T + (t - lo) / (hi - lo) * (H - T - B);
  const ticks = [0, 1, 2, 3].map(i => lo + (hi - lo) * (i + .5) / 4);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${ev} 시즌별 최고기록">${ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--border)"/><text x="${L - 7}" y="${y(t) + 4}" text-anchor="end" font-size="12">${t >= 60 ? fmt(t).slice(0, -2) : t.toFixed(1)}</text>`).join('')}${ss.map((s, i) => `<text x="${x(i)}" y="${H - 7}" text-anchor="middle" font-size="12">${s}</text>`).join('')}
  ${S.map((a, k) => { const pt = a.map((t, i) => t && [x(i), y(t), t, i]).filter(Boolean); return `<polyline points="${pt.map(q => q[0] + ',' + q[1]).join(' ')}" fill="none" stroke="var(--c${k + 1})" stroke-width="2" stroke-linejoin="round"/>` + pt.map(q => `<circle cx="${q[0]}" cy="${q[1]}" r="4.5" fill="var(--c${k + 1})" stroke="var(--card)" stroke-width="2"/><circle cx="${q[0]}" cy="${q[1]}" r="14" fill="transparent" data-tip="${esc(ps[k].name)} ${ss[q[3]]} 시즌 ${fmt(q[2])}"/>`).join(''); }).join('')}</svg>`;
}

/* ── 1. 조 편성 분석 ── */
const cache = {};
/** 기권(DNS) 선수. 경기 전에 미리 적히기도 하므로 DNS만 있는 경기는 아직 치르지 않은 경기로 본다 */
const dns = a => /^DNS/i.test(a.rec || '');
/** 기권 선수를 빼고 계산한 뒤 원래 자리에 맞춰 돌려준다 */
function simActive(st, E, dn) {
  const R = SA.simRound(D, st, E.heats.map(h => h.filter(a => !dns(a)).map(a => a.p ? a.p.pid : null)), E.ev, E.auto || 3, E.auto ? E.extra : 0, dn);
  return E.heats.map((h, i) => { let k = 0; return h.map(a => dns(a) ? { s: -99, adv: 0, direct: 0, extra: 0, rank: h.map(() => 0), off: true } : R[i][k++]); });
}
async function loadMeet(url) {
  if (cache[url]) return cache[url]; const m = MEETS.find(x => x.url === url), html = await (await fetch(url, { cache: 'no-cache' })).text(), P = SA.parseProgram(html);
  P.sort((a, b) => (a.day || 1) - (b.day || 1) || a.n - b.n); P.forEach((E, i) => { E.id = i; E.day = E.day || 1; [...E.heats.flat(), ...E.prio].forEach(a => { const r = match(a, E.grp); a.p = r.p; a.unsure = r.unsure; }); });
  const past = m.d1 <= D.latest, st = SA.stateAt(D, past ? m.d1 : 0), st0 = past ? SA.stateAt(D, m.d1) : st, dn = SA.dnum(m.d1); let live = 0;
  P.forEach(E => { const has = E.heats.length && E.heats.every(h => h.length); E.done = has && E.heats.flat().some(a => a.rec && !dns(a)); E.q = E.done ? SA.qualified(E) : new Map();
    if (has) { E.sim = simActive(st, E, dn); }
    if (E.done) { live++; SA.feedProgram(st, E, m.d1); } });
  if (!live || m.d2 >= +new Date().toLocaleDateString('sv').replace(/-/g, '')) setTimeout(() => delete cache[url], 60000);
  return cache[url] = { m, P, st, st0, dn, past };
}
const isSn = a => a.p && a.p.sn;
async function meetPage() {
  const u = store.get('meet', ''), def = [...MEETS].reverse().find(m => m.d2 >= +new Date().toLocaleDateString('sv').replace(/-/g, '')) || MEETS[0]; if (!def) { app.innerHTML = '<div class="empty">대회 페이지를 찾지 못했습니다.</div>'; return; }
  const url = MEETS.some(m => m.url === ui.meet) ? ui.meet : def.url; let M; try { M = await loadMeet(url); } catch (e) { console.error(e); app.innerHTML = `<div class="empty">이 대회의 조편성을 읽지 못했습니다.</div>`; return; } if (!/^#?\/?(meet)?$/.test(location.hash.replace('#/', ''))) return;
  const grps = [...new Set(M.P.map(e => e.grp))], days = [...new Set(M.P.map(e => e.day))], evs = [...new Set(M.P.map(e => e.ev))];
  if (!days.includes(+ui.day)) ui.day = 0; if (!grps.includes(ui.grp)) ui.grp = ''; if (!evs.includes(ui.ev)) ui.ev = '';
  const L = M.P.filter(e => (!+ui.day || e.day === +ui.day) && (!ui.grp || e.grp === ui.grp) && (!ui.ev || e.ev === ui.ev) && (!ui.sn || e.heats.flat().some(isSn)));
  const miss = [...new Set(M.P.flatMap(e => e.heats.flat()).filter(a => !a.p).map(a => a.name + '(' + a.org + ')'))];
  const F = foldOf(url);
  const dayHd = d => { const t = new Date(Date.UTC(Math.floor(M.m.d1 / 1e4), Math.floor(M.m.d1 / 100) % 100 - 1, M.m.d1 % 100 + d - 1)), k = L.filter(e => e.day === d); return `<div class="ttl"><i class="dot d${d}"></i><span class="dayt">${d}일차</span><span class="meta">${t.toISOString().slice(0, 10).replace(/-/g, '.')} (${'일월화수목금토'[t.getUTCDay()]}) · ${k.length}경기</span></div>`; };
  app.innerHTML = `${AM() ? ttl('조 편성') : ttl('조 편성 분석', '', '<a class="btn sm" href="#/heat/new">직접 조 만들기</a>')}
  <div class="filters">${pick('mt', '대회', MEETS.map(m => [m.url, m.name]), url, 'full')}${days.length > 1 ? pick('dy', '일차', [[0, '전체 일차'], ...days.map(d => [d, d + '일차'])], +ui.day || 0) : ''}${pick('ev', '종목', [['', '전체 종목'], ...evs.map(g => [g, g])], ui.ev || '')}${pick('gr', '종별', [['', '전체 종별'], ...grps.map(g => [g, grpName(g)])], ui.grp || '')}</div>
  <div class="ctls"><button type="button" class="ctl" data-fold="open">▼ 모두 펼치기</button><button type="button" class="ctl" data-fold="shut">▲ 모두 접기</button><button type="button" class="ctl" data-fold="heat">조만 접기</button><span class="sp"></span><button type="button" class="ctl gold${ui.sn ? ' on' : ''}" id="sn" aria-pressed="${!!ui.sn}">⭐ 성남팀 only</button></div>
  ${M.past && !AM() ? `<p class="note">이 대회 <b>이전</b> 기록만으로 계산한 예상과 실제 결과를 함께 보여 줍니다.${miss.length ? ` 기록 없는 선수: ${esc(miss.join(', '))} (조 평균 실력으로 가정)` : ''}</p>` : ''}
  ${L.length ? days.filter(d => L.some(e => e.day === d)).map(d => dayHd(d) + `<div class="evts">${L.filter(e => e.day === d).map(e => eventCard(M, e, F)).join('')}</div>`).join('') : '<div class="empty">조건에 맞는 경기가 없습니다</div>'}${FOOT()}`;
  $('#mt').onchange = e => { ui.meet = e.target.value; meetPage(); }; if ($('#dy')) $('#dy').onchange = e => { ui.day = +e.target.value; meetPage(); }; $('#gr').onchange = e => { ui.grp = e.target.value; meetPage(); }; $('#ev').onchange = e => { ui.ev = e.target.value; meetPage(); }; $('#sn').onclick = () => { ui.sn = !ui.sn; meetPage(); };
  $$('details[data-id]', app).forEach(d => d.addEventListener('toggle', () => { const c = foldOf(url); if (d.open) delete c[d.dataset.id]; else c[d.dataset.id] = 1; saveFold(url, c); }));
  $$('[data-fold]').forEach(b => b.onclick = () => { const k = b.dataset.fold; $$('details[data-id]', app).forEach(d => { d.open = k === 'open' || (k === 'heat' && d.classList.contains('evt')); }); });
}
/* 접은 경기·조를 대회별로 이 기기에 기억한다 (기본은 모두 펼침) */
const foldOf = url => (store.get('fold', {})[url] || {}), saveFold = (url, c) => { const a = store.get('fold', {}); a[url] = c; store.set('fold', a); };
/** 접었을 때 보이는 한 줄: 성남팀 선수의 예상 (없으면 가장 유력한 선수) */
function peek(e, ids) {
  if (AM()) { const L = ids.flatMap(i => e.heats[i]).filter(a => isSn(a) && !dns(a)); return L.length ? `<span class="peek">${L.map(a => `<span class="sn">${esc(a.p.name)}</span>`).join(' · ')}</span>` : ''; }
  const fin = !e.auto, v = ids.flatMap(i => e.heats[i].map((a, j) => ({ a, s: e.sim[i][j] }))).filter(x => !x.s.off), val = x => fin ? x.s.rank[0] + (x.s.rank[1] || 0) + (x.s.rank[2] || 0) : x.s.adv, sn = v.filter(x => isSn(x.a)).sort((x, y) => val(y) - val(x)), L = sn.length ? sn : [...v].sort((x, y) => val(y) - val(x)).slice(0, 2);
  return `<span class="peek">${fin ? '3위 안 ' : '진출 '}${L.map(x => `<span class="${sn.length ? 'sn' : ''}">${esc(x.a.p ? x.a.p.name : x.a.name)}</span> ${pct(val(x))}`).join(' · ')}</span>`;
}
const RICON = r => r === '결승' ? '🏆 결승' : r === '준결승' ? '🥈 준결승' : r === '준준결승' ? '🔹 준준결승' : '🔸 ' + r;
function eventCard(M, e, F) {
  const fin = !e.auto, id = e.day + '-' + e.n, head = extra => `<span class="tb">${esc(e.time || '-')}</span><div class="evm"><div class="evn">${e.n}. ${grpName(e.grp)} ${e.ev} ${esc(e.round)}${e.heats.flat().some(isSn) ? '<i title="성남팀 출전">★</i>' : ''}</div>${extra}</div><div class="evr">${esc(RICON(e.round))}<span>${esc(e.adv || '')}</span></div>`;
  if (!e.sim) return `<div class="evt wait"><div class="evh">${head(`<span class="sub">조 편성 전 (${e.slots.join('·')}명)</span>`)}</div></div>`;
  const one = e.heats.length < 2, link = i => `<a class="go" href="#/heat/${esc(M.m.url)}/${e.id}/${i}">${AM() ? '경기 준비' : '상대 분석'} ›</a>`;
  return `<details class="evt" data-id="${id}"${F[id] ? '' : ' open'}><summary class="evh">${head(peek(e, e.heats.map((_, i) => i)))}<span class="tog" aria-hidden="true">▼</span></summary><div class="evb${one ? ' one' : ''}">${one ? `<div class="ht"><div class="hth"><span></span><span>결승</span>${link(0)}</div>${heatTable(M, e, e.heats[0], 0, fin)}</div>` : e.heats.map((h, i) => { const k = id + '-' + (i + 1); return `<details class="ht" data-id="${k}"${F[k] ? '' : ' open'}><summary class="hth"><span class="tog" aria-hidden="true">▼</span><span>${i + 1}조</span>${link(i)}${peek(e, [i])}</summary>${heatTable(M, e, h, i, fin)}</details>`; }).join('')}</div></details>`;
}
const resTxt = (a, rk, q) => `${rk.has(a) ? rkTxt(rk.get(a)) : `<span class="rk" style="color:var(--bad)">${esc((a.rec || '-').replace(/\(.*/, ''))}</span>`} ${q ? `<span class="qb${q === '+Q' ? ' p' : q === 'AD' ? ' a' : ''}">${q}</span>` : ''}`;
function heatTable(M, e, h, i, fin) {
  const val = s => fin ? s.rank[0] + (s.rank[1] || 0) + (s.rank[2] || 0) : s.adv, order = h.map((a, j) => j).sort((x, y) => dns(h[x]) - dns(h[y]) || (fin ? e.sim[i][y].rank[0] - e.sim[i][x].rank[0] : e.sim[i][y].adv - e.sim[i][x].adv));
  const rk = new Map(); if (e.done) [...h].filter(a => PTS(e.ev) ? a.pts != null : a.t).sort((x, y) => PTS(e.ev) ? y.pts - x.pts || x.t - y.t : x.t - y.t).forEach((a, k) => rk.set(a, k + 1));
  if (AM()) { const L = h.map((a, j) => j); if (e.done) L.sort((x, y) => (rk.get(h[x]) || 99) - (rk.get(h[y]) || 99));
    return `<ul class="ath s${e.done ? ' done' : ''}"><li class="h"><span></span><span>선수</span><span>소속</span>${e.done ? '<span>결과</span>' : ''}</li>${L.map(j => { const a = h[j], ln = LANES[j] || LANES[8], q = e.q.get(a);
      return `<li class="${isSn(a) ? 'me' : ''}"><span class="lane" style="background:${ln[1]}" title="${j + 1}번 레인"></span><span>${a.p ? nameA(a.p) + `<span class="gr">${esc(a.p.grade)}</span>` : `<span class="nm">${esc(a.name)}</span>`}</span><span class="or">${esc(a.org)}${!e.done && dns(a) ? ' <span class="tag w">기권</span>' : ''}</span>${e.done ? `<span class="res">${resTxt(a, rk, q)}</span>` : ''}</li>`; }).join('')}</ul>`; }
  return `<ul class="ath${e.done ? ' done' : ''}"><li class="h"><span></span><span>선수</span><span></span><span>${fin ? '우승' : '1위'}</span><span>${fin ? '3위 안' : '진출'}</span>${e.done ? '<span>결과</span>' : ''}</li>${order.map(j => { const a = h[j], s = e.sim[i][j], ln = LANES[j] || LANES[8], q = e.q.get(a), tev = PTS(e.ev) ? '1500M' : e.ev, t = a.p && best(a.p, tev, 400, M.st0, M.dn);
    return `<li class="${isSn(a) ? 'me' : ''}"><span class="lane" style="background:${ln[1]}" title="${ln[0]}"></span><span>${a.p ? nameA(a.p) + `<span class="gr">${esc(a.p.grade)}</span>` : `<span class="nm">${esc(a.name)}</span>`}</span><span class="or">${esc(a.org)}${t ? `<span class="tm" title="${tev} 최근 13개월 최고"> · ${fmt(t)}</span>` : ''}${!a.p ? ' <span class="tag w">기록 없음</span>' : (a.unsure ? ' <span class="tag w">소속 확인</span>' : '') + (evLow(a.p, e.ev, M.dn) ? ` <span class="tag w" title="${LACK(e.ev)}">자료 부족</span>` : '')}${!e.done && s.off ? ' <span class="tag w">기권</span>' : ''}</span><span class="p1">${s.off ? '-' : pct(s.rank[0])}</span><span>${s.off ? '-' : bar(val(s))}</span>${e.done ? `<span class="res">${resTxt(a, rk, q)}</span>` : ''}</li>`; }).join('')}</ul>`;
}

/* ── 조 상세: 상대 분석과 대응 ── */
/** 같은 종별·종목·라운드의 최근 기준선: 조 k위 기록, 다음 라운드에 오른 선수들의 기록/득점 */
function cutline(gender, divs, ev, rnd, k, now) {
  now = now || NOW;
  const pts = PTS(ev), H = D.heats.filter(h => h.gender === gender && h.ev === ev && h.rnd === rnd && !h.sf && divs.includes(h.div) && h.comp0 < now && now - h.dn < 460), by = new Map(); H.forEach(h => { const k = h.cid + h.div; if (!by.has(k)) by.set(k, []); by.get(k).push(h); });
  return [...by.values()].map(hs => { const nx = new Set(); D.heats.forEach(h => { if (h.cid === hs[0].cid && h.ev === ev && h.gender === gender && h.div === hs[0].div && h.rnd > rnd && h.rnd !== 4) h.rows.forEach(r => nx.add(r.pid)); });
    const key = r => pts ? r.pts : r.t, win = hs.map(h => h.rows.find(r => r.rk === 1)).filter(r => r && key(r) != null).map(key), kth = hs.map(h => h.rows.find(r => r.rk === k)).filter(r => r && key(r) != null).map(key), ex = hs.flatMap(h => h.rows).filter(r => r.rk > k && nx.has(r.pid) && key(r) != null).map(key);
    return { comp: hs[0].comp, div: hs[0].div, n: hs.length, win: med(win), kth: med(kth), last: ex.length ? (pts ? Math.min(...ex) : Math.max(...ex)) : null }; }).filter(x => x.win).sort((a, b) => b.comp.d1 - a.comp.d1).slice(0, 5 * divs.length);
}
function advice(me, foes, s, ctx) {
  const A = [], pts = PTS(ctx.ev), near = foes.filter(f => f.p && f.win > .35 && f.win < .65), strong = foes.filter(f => f.p && f.win <= .35), weak = foes.filter(f => f.p && f.win >= .65), nm = a => a.map(f => f.p.name).join(', ');
  if (ctx.auto) {
    if (s.adv >= .8) A.push(['안정적으로 진출할 수 있는 조', `진출 확률 ${pct(s.adv)}. 무리한 추월과 접촉을 피하고 ${pts ? '중간점수보다 실격 없는 완주' : `${ctx.auto}위 안 자리 유지`}를 우선해 볼 만합니다.`]);
    else if (s.adv >= .4) A.push(['진출 경계에 있는 조', `진출 확률 ${pct(s.adv)}.${near.length ? ` ${nm(near)} 선수와의 순위가 진출을 가를 가능성이 큽니다.` : ''} 마지막 바퀴들을 누구 앞에서 맞을지 먼저 정해 두세요.`]);
    else A.push(['도전하는 조', `진출 확률 ${pct(s.adv)}. 강한 선수의 뒤를 따라가며 순위가 흔들리는 순간을 노리는 편이 현실적입니다.`]);
    if (ctx.extra && s.extra >= .12) A.push([pts ? '득점 추가 진출을 함께 계산' : '기록 추가 진출을 함께 계산', pts ? `조 1위가 아니어도 득점으로 오를 확률이 ${pct(s.extra)}입니다. 중간 통과 점수(1위 15점·2위 10점)를 노릴 시점을 정해 두세요.` : `조 ${ctx.auto + 1}위로도 오를 확률이 ${pct(s.extra)}입니다. 느린 레이스가 되면 불리하므로, 조가 눈치를 보면 앞에서 속도를 올리는 선택도 준비하세요.`]);
  } else A.push([`${ctx.n}명 결승`, `우승 확률 ${pct(s.rank[0])}, 3위 안 ${pct(s.rank[0] + (s.rank[1] || 0) + (s.rank[2] || 0))}.${near.length ? ` 비슷한 전력: ${nm(near)}.` : ''}`]);
  if (strong.length) A.push(['경계할 상대', `${nm(strong)} 선수가 예상에서 앞섭니다.${pts ? '' : ' 초반에 이 선수들보다 뒤에 갇히지 않도록 출발 자리와 첫 코너를 확인하세요.'}`]);
  const beat = foes.filter(f => f.p && f.all[0] + f.all[1] >= 3 && f.all[0] > f.all[1] && f.gap > .2), lose = foes.filter(f => f.p && f.all[0] + f.all[1] >= 3 && f.all[0] < f.all[1] && f.gap < -.2);
  if (beat.length) A.push(['기록은 뒤져도 순위 싸움은 앞선 상대', `${beat.map(f => `${f.p.name}(${f.all[0]}승 ${f.all[1]}패)`).join(', ')}. 빠른 기록 경쟁보다 전술적인 레이스가 유리할 수 있습니다.`]);
  if (lose.length) A.push(['기록은 앞서도 자주 진 상대', `${lose.map(f => `${f.p.name}(${f.all[0]}승 ${f.all[1]}패)`).join(', ')}. 느린 레이스로 끌려가지 않도록 일찍 속도를 올리는 방법을 검토하세요.`]);
  if (!strong.length && !near.length && weak.length && ctx.auto) A.push(['가장 큰 위험은 실격과 넘어짐', '전력이 앞서므로 접촉이 생길 수 있는 추월은 서두르지 않아도 됩니다.']);
  return A;
}
async function heatPage(parts) {
  if (AM()) return prepPage(parts);
  let pids, ev, ctx, title, back = '#/meet', st = ST, dn = NOW, sims, idx = 0, H, noteKey, lanes = true, builder = '', actual = '', extraTxt = '';
  if (parts[0] === 'new') {
    const b = ui.build || (ui.build = { ks: [], ev: '500M', auto: 2, extra: 0 }), ps = b.ks.map(k => D.byKey.get(k)).filter(Boolean); ev = b.ev; H = ps.map(p => ({ p, name: p.name, org: p.org })); noteKey = 'c:' + ev + ':' + [...b.ks].sort().join(','); title = '직접 만든 조';
    ctx = { ev, auto: b.auto, extra: 0, n: ps.length }; sims = [ps.length ? SA.simRound(D, st, [ps.map(p => p.pid)], ev, b.auto || 3, 0, dn)[0] : []];
    builder = `<div class="card noprint"><div class="row">${chipset('bev', SA.EVS.map(x => [x, x]), ev, 'fillw')}</div><div class="row"><span class="sub">진출 규칙</span>${chipset('ba', [[0, '결승'], [1, '1위'], [2, '2위까지'], [3, '3위까지']], b.auto)}</div><div class="row"><div class="sug" id="add"></div></div><div class="chips">${ps.map(p => `<button type="button" class="chip" data-rm="${p.key}" aria-label="${esc(p.name)} 빼기">${esc(p.name)} ✕</button>`).join('')}</div><p class="note">추가한 순서가 레인 순서입니다. 다른 조와의 기록 비교가 필요한 추가 진출은 계산하지 않습니다.</p></div>`;
  } else {
    let M; try { M = await loadMeet(parts[0]); } catch (e) { app.innerHTML = '<div class="empty">조편성을 읽지 못했습니다</div>'; return; } const e = M.P[+parts[1]]; idx = +parts[2] || 0; if (!e || !e.sim) { location.hash = '#/meet'; return; }
    ev = e.ev; H = e.heats[idx]; sims = e.sim; dn = M.dn; ctx = { ev, auto: e.auto, extra: e.extra, n: H.filter(a => !dns(a)).length, e }; noteKey = `h:${parts[0]}:${e.day}-${e.n}-${idx + 1}`; title = `${grpName(e.grp)} ${ev} ${e.round}${e.heats.length > 1 ? ' ' + (idx + 1) + '조' : ''}`; extraTxt = `${M.m.name} · ${e.day}일차 #${e.n} · ${e.time || ''}`; st = M.st0;
    actual = e.done ? heatTable(M, e, H, idx, !e.auto) : '';
  }
  const S = sims[idx] || [], known = H.filter(a => a.p && !dns(a)); let me = known.find(a => a.p.key === ui.me) || known.find(isSn) || known[0];
  const head = `<div class="row noprint"><a class="ctl" style="display:inline-flex;align-items:center" href="${back}">‹ 조 편성</a><span class="sp"></span><button class="ctl" id="pr" type="button">🖨 인쇄</button></div><div>${ttl(esc(title))}<div class="sub" style="margin-top:7px">${esc(extraTxt)}${ctx.auto ? `${extraTxt ? ' · ' : ''}조 ${ctx.auto}위까지 진출${ctx.extra ? ` + ${PTS(ev) ? '득점' : '기록'} 상위 ${ctx.extra}명` : ''}` : ''}</div></div>${builder}`;
  const bindB = () => { $('#pr').onclick = () => print(); if (!builder) return; const b = ui.build; onset('bev', v => { b.ev = v; route(); }); onset('ba', v => { b.auto = +v; route(); }); $$('[data-rm]').forEach(x => x.onclick = () => { b.ks = b.ks.filter(k => k !== x.dataset.rm); route(); }); suggest($('#add'), p => { if (b.ks.length < 9 && !b.ks.includes(p.key)) b.ks.push(p.key); route(); }, p => !b.ks.length || p.gender === D.byKey.get(b.ks[0]).gender); };
  if (known.length < 2) { app.innerHTML = head + `<div class="empty">${ctx.e ? 'DB에 기록이 있는 출전 선수가 두 명 이상이어야 분석이 나옵니다' : '선수를 두 명 이상 넣으면 분석이 나옵니다'}</div>${actual}`; bindB(); return; }
  const mi = H.indexOf(me), s = S[mi], tev = PTS(ev) ? '1500M' : ev, mt = best(me.p, tev, 400, st, dn), notes = store.get(NK(), {});
  const foes = H.map((a, j) => { if (a === me || dns(a)) return null; const o = { a, p: a.p, j, s: S[j], win: SA.sig(s.s - S[j].s) }; if (a.p) { o.all = h2h(me.p, a.p, 0, st, dn); o.rec = h2h(me.p, a.p, 400, st, dn); o.t = best(a.p, tev, 400, st, dn); o.gap = mt && o.t ? mt - o.t : 0; o.tr = ((notes['p:' + a.p.key] || {}).tags || []); } return o; }).filter(Boolean).sort((x, y) => x.win - y.win);
  const rn = ctx.e ? SA.RND.indexOf(ctx.e.round) : 3, divs = ctx.e ? SA.levelsOf(ctx.e.grp).slice(-1) : [me.p.level], cl = cutline(me.p.gender, divs, ev, ctx.auto ? rn : 5, ctx.auto || 3, dn), val = x => x == null ? '-' : PTS(ev) ? Math.round(x) + '점' : fmt(x);
  const nt = notes[noteKey] || {};
  app.innerHTML = head + `<div class="card noprint"><div class="sub">어느 선수 입장에서 볼까요?</div>${chipset('me', known.map(a => [a.p.key, a.p.name + (a.p.sn ? ' ✓' : '')]), me.p.key)}</div>
  <div class="stats"><div class="stat"><span>${ctx.auto ? '진출 확률' : '3위 안'}</span><b>${pct(ctx.auto ? s.adv : s.rank.slice(0, 3).reduce((x, y) => x + y, 0))}</b><em>${ctx.auto && ctx.extra ? `순위 ${pct(s.direct)} + 추가 ${pct(s.extra)}` : esc(me.p.name)}</em></div><div class="stat"><span>1위 확률</span><b>${pct(s.rank[0])}</b><em>${ctx.n}명 중</em></div><div class="stat"><span>${tev} 최근 최고</span><b>${fmt(mt)}</b><em>최근 13개월</em></div><div class="stat"><span>${tev} 개인 최고</span><b>${fmt((pbOf(me.p, tev) || {}).t)}</b><em>${pbOf(me.p, tev) ? esc(pbOf(me.p, tev).comp.short) : ''}</em></div></div>
  <div class="grid2"><div class="stack"><section class="card"><h2>대응 방안<small>${esc(me.p.name)} 기준 참고 제안</small></h2><ul class="adl">${advice(me, foes, s, ctx).map(a => `<li class="adv"><b>${esc(a[0])}</b>${esc(a[1])}</li>`).join('')}</ul></section>
  <section class="card"><h2>예상 순위 분포</h2><div class="rankbar">${s.rank.map((x, k) => `<div class="${ctx.auto && k < ctx.auto ? 'in' : ''}" data-tip="${k + 1}위 ${pct(x)}"><b>${pct(x)}</b><u style="height:${Math.round(x / Math.max(...s.rank) * 66)}%"></u>${k + 1}위</div>`).join('')}</div></section>
  <section class="card"><h2>작전 메모<small>이 기기에만 저장</small></h2><textarea id="nt" placeholder="예) 첫 코너 2번 자리 확보, 4바퀴 남기고 바깥으로 추월" aria-label="작전 메모">${esc(nt.text || '')}</textarea><div class="sub" id="ns" role="status"></div></section></div>
  <div class="stack"><section class="card pad0"><div class="hd"><h2>상대별 비교<small>강한 상대부터</small></h2></div><div class="scroll"><table><thead><tr><th class="l">상대</th><th>내가 앞설 확률</th><th>맞대결<br>전체</th><th>최근<br>13개월</th><th>기록 차<br>(초)</th></tr></thead><tbody>${foes.map(f => `<tr><td class="l wrapt"><span class="lane" style="background:${(LANES[f.j] || LANES[8])[1]}"></span>${f.p ? nameA(f.p) + irTag(f.p) + lackTag(f.p, ev, dn) : `<span class="nm">${esc(f.a.name)}</span> <span class="tag w">기록 없음</span>`}${f.p && f.tr.length ? `<div class="sub">${esc(f.tr.join(' · '))}</div>` : ''}</td>${f.p ? `<td>${bar(f.win)}</td><td>${f.all[0] + f.all[1] ? f.all.join('-') : '없음'}</td><td>${f.rec[0] + f.rec[1] ? f.rec.join('-') : '없음'}</td><td>${mt && f.t ? (f.gap > 0 ? '+' : f.gap < 0 ? '−' : '') + Math.abs(f.gap).toFixed(2) : '-'}</td>` : '<td colspan="4">-</td>'}</tr>`).join('')}</tbody></table></div><p class="note" style="padding:10px 14px">맞대결은 승-패입니다. 기록 차는 최근 13개월 ${tev} 최고기록 기준이며 −면 내가 빠릅니다.${foes.some(f => f.p && irLow(f.p)) ? ` ‘참고’는 순위가 있는 경기가 ${IR_MIN}경기 미만이라 예상이 덜 정확한 선수입니다.` : ''}${known.some(a => evLow(a.p, ev, dn)) ? ' ' + LACK(ev) : ''}${evLow(me.p, ev, dn) ? ` ${esc(me.p.name)} 선수도 해당합니다.` : ''}</p></section>
  <section class="card pad0"><div class="hd"><h2>기준 ${PTS(ev) ? '득점' : '기록'}<small>같은 종별 ${ctx.auto ? '같은 라운드' : '결승'}의 최근 대회</small></h2></div>${cl.length ? `<div class="scroll"><table><thead><tr><th class="l">대회</th><th>조 1위</th><th>조 ${ctx.auto || 3}위</th>${ctx.auto ? '<th>추가 진출<br>마지막</th>' : ''}</tr></thead><tbody>${cl.map(c => `<tr><td class="l wrapt">${esc(c.comp.short)} <span class="sub">${esc(c.div)}</span></td><td>${val(c.win)}</td><td class="best">${val(c.kth)}</td>${ctx.auto ? `<td>${val(c.last)}</td>` : ''}</tr>`).join('')}</tbody></table></div><p class="note" style="padding:10px 14px">조가 여럿이면 가운데 값입니다. ${PTS(ev) ? '' : '레이스 흐름에 따라 기록은 크게 달라집니다.'}</p>` : '<div class="empty">비교할 최근 대회가 없습니다</div>'}</section>${PTS(ev) && /^26_/.test(parts[0]) ? `<a class="btn noprint" href="${esc(parts[0].replace('.html', '_scoring.html'))}">득점 계산·작전 페이지 열기</a>` : ''}</div></div>${actual ? `<div class="ht"><div class="hth"><span></span><span>실제 결과</span><span></span></div>${actual}</div>` : ''}${FOOT()}`;
  bindB(); onset('me', v => { ui.me = v; const y = scrollY; heatPage(parts).then(() => scrollTo(0, y)); });
  const ta = $('#nt'); let tm; ta.oninput = () => { clearTimeout(tm); tm = setTimeout(() => saveNote(noteKey, { text: ta.value, title, sub: extraTxt || H.map(a => a.name).join(', '), href: parts[0] === 'new' ? '' : location.hash }), 400); };
}
function saveNote(k, v) { const n = store.get(NK(), {}); if (!v.text.trim() && !(v.tags || []).length) delete n[k]; else n[k] = { ...v, at: Date.now() }; const ok = store.set(NK(), n), s = $('#ns'); if (s) s.textContent = ok ? '저장했습니다' : '저장하지 못했습니다. 브라우저 저장 공간을 확인해 주세요.'; }

/* ── 2. 선수 찾기 ── */
function playersPage() {
  const lv = [['', '전체'], ...SA.LEVELS.map(l => [l, l])];
  app.innerHTML = `${ttl('선수 찾기', `전체 ${D.list.length}명`)}<div class="row"><input type="search" id="q" autocomplete="off" placeholder="이름이나 소속으로 목록 거르기" aria-label="이름이나 소속으로 목록 거르기" value="${esc(ui.q || '')}"></div>${chipset('lv', lv, ui.lv || '', 'fillw')}<div class="srow">${chipset('gd', [['', '남녀'], ['여', '여자'], ['남', '남자']], ui.gd || '')}<button type="button" class="ctl gold${ui.psn ? ' on' : ''}" id="psn" aria-pressed="${!!ui.psn}">⭐ 성남팀 only</button>${AM() ? '' : pick('so', '정렬', [['', '이름순'], ['R', 'IR 지수순']], ui.so || '', 'sort')}</div>${AM() ? '' : IRHELP()}<div id="pl"></div>${FOOT()}`;
  const so = AM() ? '' : ui.so, draw = () => { const q = (ui.q || '').trim(); let L = D.list.filter(p => (!ui.lv || p.level === ui.lv) && (!ui.gd || p.gender === ui.gd) && (!ui.psn || p.sn) && (!q || p.name.includes(q) || p.org.includes(q))); L.sort((a, b) => so === 'R' ? irLow(a) - irLow(b) || (ST.R.get(b.pid) || 0) - (ST.R.get(a.pid) || 0) : a.name.localeCompare(b.name, 'ko')); const n = ui.more || 60;
    $('#pl').innerHTML = `<p class="sub">${L.length}명${so === 'R' ? ` · ${IR_MIN}경기 미만(참고) 선수는 뒤에 따로 모았습니다` : ''}</p><div class="plist">${L.slice(0, n).map(p => { const m = medals(p.res.filter(r => r.comp.season === D.season)); return `<a class="pitem" href="#/p/${p.key}"><div><span class="nm${p.sn ? ' sn' : ''}">${esc(p.name)}</span> <span class="sub">${esc(lvTxt(p))} · ${esc(p.gender)}</span><div class="sub">${esc(p.org)}</div></div><div class="sub" style="text-align:right">${AM() ? '' : irV(p) != null ? `${irTag(p)} IR <b class="nm">${irV(p)}</b> · ${irN(p)}경기` : '기록 없음'}${m[0] + m[1] + m[2] ? `<div>올해 <span class="r1">금 ${m[0]}</span> <span class="r2">은 ${m[1]}</span> <span class="r3">동 ${m[2]}</span></div>` : ''}</div></a>`; }).join('') || '<div class="empty">조건에 맞는 선수가 없습니다</div>'}</div>${L.length > n ? `<div style="text-align:center;margin-top:14px"><button type="button" class="btn" id="mr">더 보기 (${L.length - n}명)</button></div>` : ''}`; const b = $('#mr'); if (b) b.onclick = () => { ui.more = n + 120; draw(); }; };
  draw(); const i = $('#q'), go = () => { ui.q = i.value; ui.more = 0; draw(); }; i.addEventListener('input', e => { if (!e.isComposing) go(); }); i.addEventListener('compositionend', go);
  onset('lv', v => { ui.lv = v; ui.more = 0; playersPage(); }); onset('gd', v => { ui.gd = v; ui.more = 0; playersPage(); }); $('#psn').onclick = () => { ui.psn = !ui.psn; playersPage(); }; if ($('#so')) $('#so').onchange = e => { ui.so = e.target.value; playersPage(); };
}

/* ── 3. 선수 상세 ── */
const poolOf = (g, lv) => D.list.filter(p => p.gender === g && p.level === lv && p.res.length && NOW - p.res[p.res.length - 1].dn < 460);
function standing(pool, ev) { const s = SA.strengths(ST, pool.map(p => p.pid), ev, NOW); return pool.map((p, i) => ({ p, s: s[i] })).sort((a, b) => b.s - a.s); }
/** 기록 대비 순위: 같은 조 선수들의 '경기 전 1년 최고기록' 순위와 실제 순위의 차이 (+면 기록보다 좋은 순위) */
function overRank(p) { let s = 0, n = 0; p.res.forEach(r => { if (!r.rk || NOW - r.dn > 760 || r.sf || PTS(r.ev)) return; const v = r.h.rows.filter(x => x.rk), b = v.map(x => { const a = (ST.T.get(x.pid + '|' + x.ev) || []).filter(q => q[0] < r.comp0 && r.comp0 - q[0] < 400); return a.length ? Math.min(...a.map(q => q[1])) : null; }); if (v.length < 4 || b.some(x => x == null)) return; const i = v.indexOf(r), er = b.filter(x => x < b[i]).length + 1; s += er - (v.filter(x => x.rk < r.rk).length + 1); n++; }); return n >= 5 ? { v: s / n, n } : null; }
function seasonTable(p) {
  const seasons = [...new Set(p.res.map(r => r.comp.season))].sort((a, b) => b - a);
  return `<section class="stack" style="gap:6px"><h2>대회별 결과<small>종목별 마지막 라운드</small></h2>${seasons.map((s, i) => { const by = new Map(); p.res.filter(r => r.comp.season === s).forEach(r => { let c = by.get(r.cid); if (!c) by.set(r.cid, c = { c: r.comp, e: new Map() }); const q = r.ev + r.sf, o = c.e.get(q); if (!o || r.rnd > o.rnd) c.e.set(q, r); }); const m = medals(p.res.filter(r => r.comp.season === s)); return `<details class="sea"${i ? '' : ' open'}><summary>${s} 시즌<span class="meta">${by.size}개 대회${AM() && !m.some(Boolean) ? '' : ` · <span class="r1">금 ${m[0]}</span> <span class="r2">은 ${m[1]}</span> <span class="r3">동 ${m[2]}</span>`}</span><span class="tog" aria-hidden="true">▼</span></summary><div class="scroll"><table><tbody>${[...by.values()].sort((a, b) => b.c.d1 - a.c.d1).map(c => [...c.e.values()].sort((a, b) => SA.EVS.indexOf(a.ev) - SA.EVS.indexOf(b.ev)).map((r, j) => `<tr><td class="l wrapt">${j ? '' : `<b class="nm">${esc(c.c.short)}</b> <span class="sub">${dstr(c.c.d1)}</span>`}</td><td class="l">${r.ev}${r.sf ? ' 슈퍼파이널' : ''} ${SA.RND[r.rnd]}</td><td>${rkTxt(r.rk)}</td><td><span class="rec">${fmt(r.t)}</span>${r.pts != null ? ` <span class="sub">${r.pts}점</span>` : ''}</td></tr>`).join('')).join('')}</tbody></table></div></details>`; }).join('') || '<div class="empty">쇼트트랙 출전 기록이 없습니다</div>'}</section>`;
}
function addCompare(p) { const L = store.get('cmp', []).filter(x => D.byKey.has(x) && x !== p.key); if (L.length && D.byKey.get(L[0]).gender !== p.gender) L.length = 0; L.push(p.key); location.hash = '#/compare/' + L.slice(-4).join(','); }
function playerPage(k) {
  if (AM()) return profilePage(k);
  const p = D.byKey.get(k); if (!p) { app.innerHTML = '<div class="empty">선수를 찾을 수 없습니다</div>'; return; } p.res.forEach(r => r.comp0 = SA.dnum(r.comp.d1));
  const R2 = p.res.filter(r => NOW - r.dn < 760), pool = poolOf(p.gender, p.level), M = medals(p.res), notes = store.get(NK(), {}), nk = 'p:' + k, nt = notes[nk] || { text: '', tags: [] }, over = overRank(p), ago = irAgo(p), inFinal = {};
  R2.forEach(r => { const q = r.cid + r.ev + r.sf; if (r.rnd === 5) inFinal[q] = 1; else if (!(q in inFinal)) inFinal[q] = 0; }); const fv = Object.values(inFinal), noRk = R2.filter(r => !r.rk).length;
  const stand = SA.DISTS.map(ev => { const L = standing(pool, ev), i = L.findIndex(x => x.p === p); return { ev, i: i + 1, n: L.length }; }), okS = stand.filter(x => x.i && best(p, x.ev)), top = okS.length ? okS.reduce((a, b) => b.i < a.i ? b : a) : null;
  const rv = new Map(); R2.forEach(r => { if (r.rk) r.h.rows.forEach(o => { if (o.rk && o !== r && o.rk !== r.rk) { let x = rv.get(o.pid); if (!x) rv.set(o.pid, x = [0, 0]); x[o.rk > r.rk ? 0 : 1]++; } }); }); const riv = [...rv].map(([q, x]) => ({ p: D.players.get(q), w: x[0], l: x[1] })).sort((a, b) => b.w + b.l - a.w - a.l).slice(0, 8);
  const ev = ui.pev || '500M';
  const rt = [1, 2, 3, 5].map(rd => [rd, ...SA.DISTS.map(e => med(R2.filter(r => r.rnd === rd && r.ev === e && !r.sf && r.t).map(r => r.t)))]).filter(x => x.slice(1).some(Boolean));
  app.innerHTML = `<div class="row noprint"><a class="ctl" style="display:inline-flex;align-items:center" href="#/players">‹ 선수 찾기</a><span class="sp"></span><button type="button" class="btn sm" id="cmp">비교에 추가</button></div>
  ${ttl(esc(p.name), `${esc(lvTxt(p))} · ${esc(p.gender)}자 · ${esc(p.org)}${p.sido ? ' · ' + esc(p.sido) : ''}`, '', p.sn ? 'sn' : '')}<div class="row"><span class="sub">통산 결승 메달</span>${medalChips(M)}</div>
  <div class="stats six"><div class="stat"><span>IR 지수</span><b>${irV(p) != null ? irV(p) : '-'}</b><em>${irN(p)}경기로 계산${irTag(p)}</em></div><div class="stat"><span>IR 1년 변화</span><b>${ago == null ? '-' : (ago > 0 ? '+' : ago < 0 ? '−' : '') + Math.abs(ago)}</b><em>${ago == null ? '1년 전 지수 없음' : '1년 전과 비교'}</em></div><div class="stat"><span>강한 종목</span><b>${top ? top.ev : '-'}</b><em>${top ? `${p.level} ${p.gender}자 ${top.n}명 중 예상 ${top.i}위` : '최근 기록 부족'}</em></div><div class="stat"><span>결승 진출률</span><b>${fv.length ? rate(fv.reduce((a, b) => a + b, 0), fv.length) : '-'}</b><em>최근 2년 ${fv.length}개 종목 출전</em></div><div class="stat"><span>기록 대비 순위</span><b>${over ? (over.v > .15 ? '기록보다 강함' : over.v < -.15 ? '기록보다 약함' : '기록만큼') : '-'}</b><em>${over ? `평균 ${over.v > 0 ? '+' : over.v < 0 ? '−' : ''}${Math.abs(over.v).toFixed(1)}계단 · ${over.n}경기` : '비교할 경기 부족'}</em></div><div class="stat"><span>순위 없는 경기</span><b>${noRk}회</b><em>최근 2년 ${R2.length}경기 중</em></div></div>${IRHELP()}
  <div class="grid2"><div class="stack"><section class="card pad0"><div class="hd"><h2>종목별 기록과 위치</h2></div><div class="scroll"><table><thead><tr><th class="l">종목</th><th>개인 최고</th><th>최근 13개월</th><th>종별 예상 순위</th></tr></thead><tbody>${stand.map(x => { const b = pbOf(p, x.ev); return `<tr><td class="l">${x.ev}</td><td class="best" ${b ? `data-tip="${esc(b.comp.short)} ${dstr(b.d)}"` : ''}>${b ? fmt(b.t) : '-'}</td><td>${fmt(best(p, x.ev))}</td><td>${x.i ? `${x.i}위 / ${x.n}명` : '-'}</td></tr>`; }).join('')}</tbody></table></div></section>
  <section class="card"><div class="row"><h2>시즌별 최고기록</h2><span class="sp"></span>${chipset('pev', SA.DISTS.map(x => [x, x]), ev)}</div>${lines([p], ev)}<p class="note">위로 갈수록 빠릅니다. 시즌은 3월 종별종합까지입니다.</p></section>
  ${rt.length ? `<section class="card pad0"><div class="hd"><h2>라운드별 보통 기록<small>최근 2년 가운데 값</small></h2></div><div class="scroll"><table><thead><tr><th class="l">라운드</th>${SA.DISTS.map(e => `<th>${e}</th>`).join('')}</tr></thead><tbody>${rt.map(x => `<tr><td class="l">${SA.RND[x[0]]}</td>${x.slice(1).map(t => `<td>${fmt(t)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>` : ''}</div>
  <div class="stack"><section class="card pad0"><div class="hd"><h2>자주 만난 상대<small>최근 2년</small></h2></div>${riv.length ? `<div class="scroll"><table><thead><tr><th class="l">상대</th><th>승-패</th><th>승률</th><th></th></tr></thead><tbody>${riv.map(x => `<tr><td class="l wrapt">${nameA(x.p, 1)}</td><td>${x.w}-${x.l}</td><td>${rate(x.w, x.w + x.l)}</td><td><a href="#/compare/${k},${x.p.key}">비교</a></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">최근 맞대결이 없습니다</div>'}</section>
  <section class="card"><h2>관찰 메모<small>이 기기에만 저장</small></h2><div class="chips" id="tg">${TRAITS.map(t => `<button type="button" class="chip${(nt.tags || []).includes(t) ? ' on' : ''}" aria-pressed="${(nt.tags || []).includes(t)}">${t}</button>`).join('')}</div><textarea id="nt" placeholder="주행 스타일, 약점, 상대할 때 주의할 점" aria-label="관찰 메모">${esc(nt.text || '')}</textarea><div class="sub" id="ns" role="status"></div><p class="note">DB에는 랩타임과 추월 정보가 없어 주행 스타일은 직접 기록합니다. 표시한 항목은 조 분석의 상대 표에 함께 나옵니다.</p></section></div></div>
  ${seasonTable(p)}${FOOT()}`;
  onset('pev', v => { ui.pev = v; const y = scrollY; playerPage(k); scrollTo(0, y); }); $('#cmp').onclick = () => addCompare(p);
  const save = () => saveNote(nk, { text: $('#nt').value, tags: $$('#tg .on').map(b => b.textContent), title: p.name, sub: p.org + ' · ' + lvTxt(p), href: '#/p/' + k }); let tm; $('#nt').oninput = () => { clearTimeout(tm); tm = setTimeout(save, 400); }; $$('#tg .chip').forEach(b => b.onclick = () => { b.classList.toggle('on'); b.setAttribute('aria-pressed', b.classList.contains('on')); save(); });
}

/* ── 4. 비교 ── */
function comparePage(arg) {
  if (AM()) return matchPage(arg);
  const ks = (arg ? arg.split(',') : store.get('cmp', [])).filter(k => D.byKey.has(k)).slice(0, 4), ps = ks.map(k => D.byKey.get(k)), ev = ui.cev || '500M'; store.set('cmp', ks); const go = L => { store.set('cmp', L); const h = '#/compare/' + L.join(','); if (location.hash === h) comparePage(L.join(',')); else location.hash = h; };
  const head = `${ttl('선수 비교', '2~4명')}<div class="card noprint"><div class="chips">${ps.map((p, i) => `<button type="button" class="chip" data-rm="${p.key}" aria-label="${esc(p.name)} 빼기"><i class="lane" style="background:var(--c${i + 1});margin:0"></i>${esc(p.name)} ✕</button>`).join('')}${ps.length > 1 ? '<button type="button" class="ctl" id="clr">전체 삭제</button>' : ''}</div>${ps.length < 4 ? '<div class="sug" id="add"></div>' : '<div class="sub">최대 4명입니다</div>'}</div>`;
  const bind = () => { $$('[data-rm]').forEach(b => b.onclick = () => go(ks.filter(k => k !== b.dataset.rm))); if ($('#clr')) $('#clr').onclick = () => go([]); if ($('#add')) suggest($('#add'), p => go([...ks.filter(k => k !== p.key), p.key]), p => !ps.length || p.gender === ps[0].gender); };
  if (ps.length < 2) { app.innerHTML = head + '<div class="empty">' + (ps.length ? '비교할 선수를 한 명 더 추가해 주세요' : '선수를 두 명 이상 추가해 주세요') + '</div>'; bind(); return; }
  const s = SA.strengths(ST, ps.map(p => p.pid), ev, NOW), rp = SA.rankProbs(s), tb = (label, f, lo) => { const v = ps.map(f), n = v.map(x => x && x.n != null ? x.n : null), ok = n.filter(x => x != null), b = ok.length ? (lo ? Math.min(...ok) : Math.max(...ok)) : null; return `<tr><td class="l">${label}</td>${v.map((x, i) => `<td class="${n[i] != null && n[i] === b && ok.length > 1 ? 'best' : ''}">${x ? x.t : '-'}</td>`).join('')}</tr>`; };
  const T = t => t ? { n: t, t: fmt(t) } : null, R2 = p => p.res.filter(r => NOW - r.dn < 760), fr = p => { const m = {}; R2(p).forEach(r => { const q = r.cid + r.ev + r.sf; m[q] = m[q] || r.rnd === 5; }); const v = Object.values(m); return v.length ? { n: v.filter(Boolean).length / v.length, t: rate(v.filter(Boolean).length, v.length) } : null; };
  const set = new Set(ps.map(p => p.pid)), races = D.heats.filter(h => h.rows.filter(r => set.has(r.pid)).length > 1).reverse();
  app.innerHTML = head + `<section class="card"><div class="row"><h2>같이 뛴다면</h2><span class="sp"></span>${chipset('cev', SA.EVS.map(x => [x, x]), ev)}</div><div class="scroll"><table><thead><tr><th class="l">선수</th>${ps.map((_, i) => `<th>${i + 1}위</th>`).join('')}</tr></thead><tbody>${ps.map((p, i) => `<tr><td class="l wrapt"><i class="lane" style="background:var(--c${i + 1})"></i>${nameA(p, 1)}${lackTag(p, ev)}</td>${rp[i].map(x => `<td>${pct(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="note">같은 종목의 맞대결과 성적을 따로 반영합니다. 1500M와 2000·3000M는 장거리로 묶어 계산합니다.${ps.some(p => evLow(p, ev)) ? ' ' + LACK(ev) : ''}</p></section>
  <section class="card pad0"><div class="hd"><h2>종목별 최근 결승 순위<small>최근 13개월, 최신순</small></h2></div><div class="scroll"><table class="fin"><thead><tr><th class="l"></th>${ps.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${['500M', '1000M', '1500M', '2000M'].map(e => `<tr class="${evn(e) === evn(ev) ? 'me' : ''}"><td class="l">${evn(e)}</td>${ps.map(p => { const a = evRes(p, e), F = a.filter(r => r.rnd === 5).sort((x, y) => y.dn - x.dn); return `<td>${F.length ? `<span class="fr">${F.slice(0, 5).map(r => `<span data-tip="${esc(r.comp.short)} ${r.ev}">${rkTxt(r.rk)}</span>`).join('')}</span>` : `<span class="sub">${a.length ? '결승 없음' : '출전 없음'}</span>`}${a.length ? `<div class="sub">${a.length}경기${F.length > 5 ? ` · 결승 ${F.length}번` : ''}</div>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></section>
  <div class="grid2"><section class="card pad0"><div class="hd"><h2>기본 비교</h2></div><div class="scroll"><table><thead><tr><th class="l"></th>${ps.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${SA.DISTS.map(e => tb(e + ' 개인 최고', p => T((pbOf(p, e) || {}).t), 1) + tb(e + ' 최근 13개월', p => T(best(p, e)), 1)).join('')}${tb('IR 지수', p => irV(p) != null ? { n: irV(p), t: irV(p) + irTag(p) } : null)}${tb('IR 계산 경기 수', p => ({ n: null, t: irN(p) + '경기' }))}${tb('결승 진출률(2년)', fr)}${tb('올해 메달(금-은-동)', p => { const m = medals(p.res.filter(r => r.comp.season === D.season)); return { n: null, t: m.join('-') }; })}</tbody></table></div>${IRHELP()}</section>
  <div class="stack"><section class="card"><h2>${PTS(ev) ? '1500M' : ev} 시즌별 최고기록</h2><div class="leg">${ps.map((p, i) => `<span><i style="background:var(--c${i + 1})"></i>${esc(p.name)}</span>`).join('')}</div>${lines(ps, PTS(ev) ? '1500M' : ev)}<p class="note">위로 갈수록 빠릅니다.</p></section>
  <section class="card pad0"><div class="hd"><h2>맞대결<small>왼쪽 선수의 승-패 (전체 / 최근 13개월)</small></h2></div><div class="scroll"><table><thead><tr><th class="l"></th>${ps.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${ps.map(a => `<tr><td class="l nm">${esc(a.name)}</td>${ps.map(b => { if (a === b) return '<td>·</td>'; const x = h2h(a, b), y = h2h(a, b, 400); return `<td class="${x[0] > x[1] ? 'best' : ''}">${x[0] + x[1] ? `${x.join('-')} / ${y.join('-')}` : '없음'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></section></div></div>
  <section class="card pad0"><div class="hd"><h2>함께 뛴 경기<small>${races.length}경기 중 최근 ${Math.min(20, races.length)}경기</small></h2></div>${races.length ? `<div class="scroll"><table><thead><tr><th class="l">경기</th>${ps.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${races.slice(0, 20).map(h => `<tr><td class="l wrapt">${esc(h.comp.short)} <span class="sub">${dstr(h.d)} · ${h.ev} ${SA.RND[h.rnd]}</span></td>${ps.map(p => { const r = h.rows.find(x => x.pid === p.pid); return `<td>${r ? `${rkTxt(r.rk)}<div class="sub">${fmt(r.t)}</div>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">같은 조에서 뛴 기록이 없습니다</div>'}</section>${FOOT()}`;
  bind(); onset('cev', v => { ui.cev = v; const y = scrollY; comparePage(ks.join(',')); scrollTo(0, y); });
}

/* ── 5. 경쟁 구도 ── */
function rankPage() {
  if (AM()) return goalPage();
  const lv = ui.rlv || '중등', gd = ui.rgd || '여', ev = ui.rev || '500M', nx = !!ui.nx; const up = p => { if (!p.grade) return p.level; const n = +p.grade.slice(1), c = p.grade[0]; return c === '초' ? n === 6 ? '중등' : n >= 4 ? '초5-6' : n >= 2 ? '초3-4' : '초1-2' : c === '중' ? n === 3 ? '고등' : '중등' : n === 3 ? '' : '고등'; };
  const pool = D.list.filter(p => p.gender === gd && (nx ? up(p) : p.level) === lv && p.res.length && NOW - p.res[p.res.length - 1].dn < 460), tev = PTS(ev) ? '1500M' : ev, L = standing(pool, ev), inPool = L.find(x => x.p.key === ui.rme), top8 = L.slice(0, 8).map(x => best(x.p, tev)).filter(Boolean), pastB = p => { const a = SA.times(ST, p.pid, tev, NOW - 400, 400); return a[0] || null; };
  const cl = cutline(gd, [lv], ev, 5, 3), val = x => x == null ? '-' : PTS(ev) ? Math.round(x) + '점' : fmt(x), meT = inPool && best(inPool.p, tev), meI = inPool && L.indexOf(inPool);
  const goals = inPool ? [[`한 계단 위 ${meI ? `(${L[meI - 1].p.name})` : ''}`, meI ? best(L[meI - 1].p, tev) : null], ['상위 8명 가운데 값', med(top8)], ['상위 3명 가운데 값', med(L.slice(0, 3).map(x => best(x.p, tev)).filter(Boolean))]] : [];
  app.innerHTML = `${ttl('종별 경쟁 구도', '최근 13개월 출전 선수의 예상 순위')}${chipset('rev', SA.EVS.map(x => [x, x]), ev, 'fillw')}${chipset('rlv', SA.LEVELS.map(x => [x, x]), lv, 'fillw')}<div class="row">${chipset('rgd', [['여', '여자'], ['남', '남자']], gd)}</div><button type="button" class="ctl${nx ? ' gold on' : ''}" id="nx" aria-pressed="${nx}" style="align-self:flex-start">다음 학년도 기준으로 보기 (한 학년 올림)</button>
  ${nx ? '<p class="note">내년 3월 진급을 가정합니다. 고3은 진로를 알 수 없어 빠집니다.</p>' : ''}
  <div class="grid2"><section class="card pad0"><div class="hd"><h2>${gd}자 ${lv} ${ev}<small>${L.length}명</small></h2></div>${L.length ? `<div class="scroll"><table><thead><tr><th>순위</th><th class="l">선수</th><th>IR 지수</th><th>${tev}<br>최근 13개월</th><th>1년<br>전보다</th></tr></thead><tbody>${L.map((x, i) => { const b = best(x.p, tev), o = pastB(x.p), df = b && o ? b - o : null; return `<tr class="${x === inPool ? 'me' : ''}"><td><span class="rk${i < 3 ? ' r' + (i + 1) : ''}">${i + 1}</span></td><td class="l wrapt">${nameA(x.p)}${irTag(x.p)}${lackTag(x.p, ev)} <span class="sub">${esc(lvTxt(x.p))} ${esc(x.p.org)}</span></td><td><b class="nm">${irV(x.p) ?? '-'}</b><div class="sub">${irN(x.p)}경기</div></td><td>${fmt(b)}</td><td>${df == null ? '-' : (df < 0 ? '▲ ' : df > 0 ? '▼ ' : '') + Math.abs(df).toFixed(2)}</td></tr>`; }).join('')}</tbody></table></div><p class="note" style="padding:10px 14px">순위는 IR 지수, 최근 기록, 맞대결, 종목별 성적을 합친 예상이라 IR 지수 순서와 다를 수 있습니다. ▲는 빨라진 초입니다.${L.some(x => evLow(x.p, ev)) ? ' ' + LACK(ev) : ''}</p>${IRHELP()}` : '<div class="empty">해당 선수가 없습니다</div>'}</section>
  <div class="stack"><section class="card"><h2>목표까지 남은 차이</h2>${pick('rme', '선수 고르기', [['', '선수 고르기'], ...[...L].sort((a, b) => b.p.sn - a.p.sn || a.p.name.localeCompare(b.p.name, 'ko')).map(x => [x.p.key, `${x.p.name}${x.p.sn ? ' ✓' : ''} (${x.p.org})`])], inPool ? ui.rme : '', 'full')}${inPool ? `<div>${esc(inPool.p.name)} 예상 <b class="nm">${meI + 1}위</b> · ${tev} 최근 최고 <b class="nm">${fmt(meT)}</b></div><table><tbody>${goals.map(g => `<tr><td class="l wrapt">${esc(g[0])}</td><td>${fmt(g[1])}</td><td class="best">${meT && g[1] ? (meT - g[1] > 0 ? `${(meT - g[1]).toFixed(2)}초 단축 필요` : `${(g[1] - meT).toFixed(2)}초 앞섬`) : '-'}</td></tr>`).join('')}</tbody></table><a class="btn" href="#/compare/${[inPool, L[meI - 1], L[meI + 1]].filter(Boolean).map(x => x.p.key).join(',')}">바로 위·아래 선수와 비교</a>` : '<p class="note">선수를 고르면 위 순위와 결승권 선수들의 기록까지 얼마나 남았는지 보여 줍니다.</p>'}</section>
  <section class="card pad0"><div class="hd"><h2>최근 결승 ${PTS(ev) ? '득점' : '기록'}</h2></div>${cl.length ? `<div class="scroll"><table><thead><tr><th class="l">대회</th><th>1위</th><th>3위</th></tr></thead><tbody>${cl.map(c => `<tr><td class="l wrapt">${esc(c.comp.short)} <span class="sub">${dstr(c.comp.d1)}</span></td><td>${val(c.win)}</td><td>${val(c.kth)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">최근 결승 기록이 없습니다</div>'}</section></div></div>${FOOT()}`;
  onset('rlv', v => { ui.rlv = v; rankPage(); }); onset('rgd', v => { ui.rgd = v; rankPage(); }); onset('rev', v => { ui.rev = v; rankPage(); }); $('#nx').onclick = () => { ui.nx = !nx; rankPage(); }; $('#rme').onchange = e => { ui.rme = e.target.value; const y = scrollY; rankPage(); scrollTo(0, y); };
}

/* ── 선수용 화면 ──
   확률·예상 순위·IR 지수·승률을 쓰지 않는다. 진출 규칙, 레인, 실제 기록과 승패만 보여 준다 */
const COACH = '<p class="coach"><b>작전은 꼭 코치님과 상의해서 정하세요.</b> 아래 내용은 AI가 진출 규칙과 지난 기록으로 자동 생성한 참고 자료입니다.</p>';
const sh = t => t >= 60 ? Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0') : t.toFixed(1) + '초';
const sh2 = t => t >= 60 ? Math.floor(t / 60) + ':' + (t % 60).toFixed(2).padStart(5, '0') : t.toFixed(2) + '초';
/** 경기 준비 문구: 규칙·레인·종목·기준 기록만 쓴다. 기준보다 느리면 차이를 말하지 않는다 */
function tips(e, n, lane, mt, cl) {
  const A = [], pts = PTS(e.ev), k = e.auto || 3, v = cl.map(c => c.kth).filter(x => x != null), lo = Math.min(...v), hi = Math.max(...v);
  if (!e.auto) A.push(['결승', pts ? '통과할 때마다 받는 점수를 모두 더해 순위를 정합니다. 중간 점수와 마지막 점수를 함께 생각하세요.' : `${n}명이 함께 뜁니다. 결승선을 통과한 순서로 순위가 정해집니다.`]);
  else if (pts) A.push(['진출 방법', `조에서 득점이 가장 많은 ${k > 1 ? k + '명' : '선수'}이 바로 진출합니다.${e.extra ? ` 나머지 선수 중에서는 전체 득점이 많은 ${e.extra}명이 올라가니 중간 점수도 꼭 챙기세요.` : ''}`.replace('선수이', '선수가')]);
  else A.push(['진출 방법', `조 ${k}위까지 바로 진출합니다.${e.extra ? ` ${k + 1}위도 기록이 빠르면 올라갈 수 있으니 끝까지 속도를 유지하세요.` : ''}`]);
  if (pts) { if (v.length) A.push(['참고할 점수', `최근 대회에서 ${e.auto ? `조 ${k}위` : `결승 ${k}위`}는 ${lo === hi ? Math.round(lo) : Math.round(lo) + '~' + Math.round(hi)}점이었습니다.`]); }
  else if (mt && v.length && mt <= hi) A.push(['참고할 기록', `최근 대회에서 ${e.auto ? `조 ${k}위` : `결승 ${k}위`} 기록은 ${sh(lo) === sh(hi) ? sh(lo) : (lo >= 60 ? sh(lo) : lo.toFixed(1)) + '~' + sh(hi)}였습니다. 내 최근 최고기록은 ${sh2(mt)}입니다.`]);
  else if (mt) A.push(['내 기록', `최근 최고기록은 ${sh2(mt)}입니다. 이 기록을 넘어서는 레이스를 목표로 해 보세요.`]);
  A.push(['출발', `${lane}번 레인에서 출발합니다. ${lane === 1 ? '가장 안쪽이니 첫 코너까지 내 자리를 지키는 데 집중하세요.' : '첫 코너에서 들어갈 자리를 미리 정해 두세요.'}`]);
  A.push(['레이스 준비', { '500M': '초반 자리가 중요한 종목입니다. 출발 신호부터 첫 두 코너까지의 움직임을 머릿속으로 반복해 보세요.', '1000M': '중반까지 앞자리를 지킬지, 뒤에서 힘을 아낄지 정해 두세요. 속도를 올릴 바퀴도 미리 정하면 좋습니다.', '1500M': '초반에 힘을 너무 많이 쓰지 마세요. 남은 바퀴 수를 확인하면서 앞으로 나갈 때를 정해 두세요.' }[e.ev] || '중간 점수와 마지막 점수 중 어디에 힘을 쓸지 정해 두세요. 점수를 딴 뒤 숨을 고를 구간도 함께 생각하세요.']);
  A.push(['안전', '추월은 자리가 충분할 때 하세요. 접촉과 실격을 피하고 끝까지 완주하는 것이 먼저입니다.']);
  return A;
}
async function prepPage(parts) {
  if (parts[0] === 'new') { location.hash = '#/meet'; return; }
  let M; try { M = await loadMeet(parts[0]); } catch (x) { app.innerHTML = '<div class="empty">조편성을 읽지 못했습니다</div>'; return; }
  const e = M.P[+parts[1]], idx = +parts[2] || 0; if (!e || !e.heats[idx] || !e.sim) { location.hash = '#/meet'; return; }
  const H = e.heats[idx], ev = e.ev, tev = PTS(ev) ? '1500M' : ev, st = M.st0, dn = M.dn, known = H.filter(a => a.p && !dns(a)), me = known.find(a => a.p.key === ui.me) || known.find(isSn) || known[0], nk = `h:${parts[0]}:${e.day}-${e.n}-${idx + 1}`, nt = store.get(NK(), {})[nk] || {};
  const title = `${grpName(e.grp)} ${ev} ${e.round}${e.heats.length > 1 ? ' ' + (idx + 1) + '조' : ''}`, extraTxt = `${M.m.name} · ${e.day}일차 #${e.n} · ${e.time || ''}`;
  const head = `<div class="row noprint"><a class="ctl" style="display:inline-flex;align-items:center" href="#/meet">‹ 조 편성</a><span class="sp"></span><button class="ctl" id="pr" type="button">🖨 인쇄</button></div><div>${ttl(esc(title))}<div class="sub" style="margin-top:7px">${esc(extraTxt)}${e.auto ? ` · 조 ${e.auto}위까지 진출${e.extra ? ` + ${PTS(ev) ? '득점' : '기록'} 상위 ${e.extra}명` : ''}` : ''}</div></div>`;
  if (!me) { app.innerHTML = head + '<div class="empty">DB에 기록이 있는 선수가 없습니다</div>'; $('#pr').onclick = () => print(); return; }
  const lane = H.indexOf(me) + 1, mt = best(me.p, tev, 400, st, dn), pb = pbOf(me.p, tev), cl = cutline(me.p.gender, SA.levelsOf(e.grp).slice(-1), ev, e.auto ? SA.RND.indexOf(e.round) : 5, e.auto || 3, dn), val = x => x == null ? '-' : PTS(ev) ? Math.round(x) + '점' : fmt(x);
  app.innerHTML = head + `<div class="card noprint"><div class="sub">어느 선수의 경기를 준비할까요?</div>${chipset('me', known.map(a => [a.p.key, a.p.name + (a.p.sn ? ' ✓' : '')]), me.p.key)}</div>
  ${e.done ? `<div class="ht"><div class="hth"><span></span><span>경기 결과</span><span></span></div>${heatTable(M, e, H, idx, !e.auto)}</div>` : ''}
  <div class="stats"><div class="stat"><span>출발 레인</span><b>${lane}번</b><em>${esc(me.p.name)}</em></div><div class="stat"><span>함께 뛰는 선수</span><b>${H.filter(a => !dns(a)).length}명</b><em>${e.auto ? `${e.auto}위까지 바로 진출` : '결승'}</em></div><div class="stat"><span>${tev} 최근 최고</span><b>${fmt(mt)}</b><em>최근 13개월</em></div><div class="stat"><span>${tev} 개인 최고</span><b>${fmt((pb || {}).t)}</b><em>${pb ? esc(pb.comp.short) : ''}</em></div></div>
  <div class="grid2"><div class="stack"><section class="card"><h2>경기 준비<small>${esc(me.p.name)}</small></h2>${COACH}<ul class="adl">${tips(e, H.filter(a => !dns(a)).length, lane, mt, cl).map(a => `<li class="adv"><b>${esc(a[0])}</b>${esc(a[1])}</li>`).join('')}</ul></section>
  <section class="card"><h2>내 메모<small>이 기기에만 저장</small></h2><textarea id="nt" placeholder="코치님과 정한 작전을 적어 두세요" aria-label="내 메모">${esc(nt.text || '')}</textarea><div class="sub" id="ns" role="status"></div></section></div>
  <div class="stack"><section class="card pad0"><div class="hd"><h2>함께 뛰는 선수<small>레인 순</small></h2></div><div class="scroll"><table><thead><tr><th class="l">선수</th><th>맞대결<br>승-패</th><th>${tev}<br>최근 최고</th><th></th></tr></thead><tbody>${H.map((a, j) => { if (a === me) return ''; const x = a.p && h2h(me.p, a.p, 0, st, dn); return `<tr><td class="l wrapt"><span class="lane" style="background:${(LANES[j] || LANES[8])[1]}"></span>${a.p ? nameA(a.p) : `<span class="nm">${esc(a.name)}</span>`} <span class="sub">${esc(a.org)}</span>${dns(a) ? ' <span class="tag w">기권</span>' : ''}</td><td>${x ? x[0] + x[1] ? x.join('-') : '없음' : '-'}</td><td>${a.p ? fmt(best(a.p, tev, 400, st, dn)) : '-'}</td><td>${a.p ? `<a href="#/compare/${me.p.key},${a.p.key}">경기 보기</a>` : ''}</td></tr>`; }).join('')}</tbody></table></div><p class="note" style="padding:10px 14px">승-패는 ${esc(me.p.name)} 선수가 같은 조에서 앞선 횟수와 뒤진 횟수입니다.</p></section>
  <section class="card pad0"><div class="hd"><h2>최근 대회 ${PTS(ev) ? '득점' : '기록'}<small>같은 종별 ${e.auto ? '같은 라운드' : '결승'}</small></h2></div>${cl.length ? `<div class="scroll"><table><thead><tr><th class="l">대회</th><th>${e.auto ? '조 ' : ''}1위</th><th>${e.auto ? '조 ' : ''}${e.auto || 3}위</th></tr></thead><tbody>${cl.map(c => `<tr><td class="l wrapt">${esc(c.comp.short)}</td><td>${val(c.win)}</td><td>${val(c.kth)}</td></tr>`).join('')}</tbody></table></div>${PTS(ev) ? '' : '<p class="note" style="padding:10px 14px">레이스 흐름에 따라 기록은 크게 달라집니다.</p>'}` : '<div class="empty">최근 대회 자료가 없습니다</div>'}</section></div></div>${FOOT()}`;
  $('#pr').onclick = () => print(); onset('me', v => { ui.me = v; const y = scrollY; prepPage(parts).then(() => scrollTo(0, y)); });
  let tm; $('#nt').oninput = ev2 => { const t = ev2.target.value; clearTimeout(tm); tm = setTimeout(() => saveNote(nk, { text: t, title, sub: extraTxt, href: location.hash }), 400); };
}
function profilePage(k) {
  const p = D.byKey.get(k); if (!p) { app.innerHTML = '<div class="empty">선수를 찾을 수 없습니다</div>'; return; }
  const R2 = p.res.filter(r => NOW - r.dn < 760), nk = 'p:' + k, nt = store.get(NK(), {})[nk] || { text: '' }, cur = p.res.filter(r => r.comp.season === D.season), ev = ui.pev || '500M', m = medals(cur), fin = new Set(cur.filter(r => r.rnd === 5).map(r => r.cid + r.ev + r.sf)).size;
  const rv = new Map(); R2.forEach(r => { if (r.rk) r.h.rows.forEach(o => { if (o.rk && o !== r && o.rk !== r.rk) { let x = rv.get(o.pid); if (!x) rv.set(o.pid, x = [0, 0]); x[o.rk > r.rk ? 0 : 1]++; } }); }); const riv = [...rv].map(([q, x]) => ({ p: D.players.get(q), w: x[0], l: x[1] })).sort((a, b) => b.w + b.l - a.w - a.l).slice(0, 8);
  const rt = [1, 2, 3, 5].map(rd => [rd, ...SA.DISTS.map(e => med(R2.filter(r => r.rnd === rd && r.ev === e && !r.sf && r.t).map(r => r.t)))]).filter(x => x.slice(1).some(Boolean));
  const box = [['출전 대회', new Set(cur.map(r => r.cid)).size + '개'], ['결승 진출', fin && fin + '번'], ['메달', m[0] + m[1] + m[2] && m[0] + m[1] + m[2] + '개']].filter(x => x[1] && x[1] !== '0개');
  app.innerHTML = `<div class="row noprint"><a class="ctl" style="display:inline-flex;align-items:center" href="#/players">‹ 선수 찾기</a><span class="sp"></span><button type="button" class="btn sm" id="cmp">맞대결에 추가</button></div>
  ${ttl(esc(p.name), `${esc(lvTxt(p))} · ${esc(p.gender)}자 · ${esc(p.org)}${p.sido ? ' · ' + esc(p.sido) : ''}`, '', p.sn ? 'sn' : '')}${medals(p.res).some(Boolean) ? `<div class="row"><span class="sub">통산 결승 메달</span>${medalChips(medals(p.res))}</div>` : ''}
  ${box.length ? `<div class="stats six">${box.map(b => `<div class="stat"><span>${b[0]}</span><b>${b[1]}</b><em>${D.season} 시즌</em></div>`).join('')}</div>` : ''}
  <div class="grid2"><div class="stack"><section class="card pad0"><div class="hd"><h2>종목별 기록</h2></div><div class="scroll"><table><thead><tr><th class="l">종목</th><th>개인 최고</th><th>세운 대회</th><th>최근 13개월</th></tr></thead><tbody>${SA.DISTS.map(e => { const b = pbOf(p, e); return `<tr><td class="l">${e}</td><td class="best">${b ? fmt(b.t) : '-'}</td><td class="wrapt">${b ? `${esc(b.comp.short)} <span class="sub">${dstr(b.d)}</span>` : '-'}</td><td>${fmt(best(p, e))}</td></tr>`; }).join('')}</tbody></table></div></section>
  <section class="card"><div class="row"><h2>시즌별 최고기록</h2><span class="sp"></span>${chipset('pev', SA.DISTS.map(x => [x, x]), ev)}</div>${lines([p], ev)}<p class="note">위로 갈수록 빠릅니다. 시즌은 3월 종별종합까지입니다.</p></section>
  ${rt.length ? `<section class="card pad0"><div class="hd"><h2>라운드별 보통 기록<small>최근 2년 가운데 값</small></h2></div><div class="scroll"><table><thead><tr><th class="l">라운드</th>${SA.DISTS.map(e => `<th>${e}</th>`).join('')}</tr></thead><tbody>${rt.map(x => `<tr><td class="l">${SA.RND[x[0]]}</td>${x.slice(1).map(t => `<td>${fmt(t)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>` : ''}</div>
  <div class="stack"><section class="card pad0"><div class="hd"><h2>자주 만난 선수<small>최근 2년</small></h2></div>${riv.length ? `<div class="scroll"><table><thead><tr><th class="l">선수</th><th>승-패</th><th></th></tr></thead><tbody>${riv.map(x => `<tr><td class="l wrapt">${nameA(x.p, 1)}</td><td>${x.w}-${x.l}</td><td><a href="#/compare/${k},${x.p.key}">경기 보기</a></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">최근 맞대결이 없습니다</div>'}</section>
  <section class="card"><h2>내 메모<small>이 기기에만 저장</small></h2><textarea id="nt" placeholder="기억해 둘 점을 적어 두세요" aria-label="내 메모">${esc(nt.text || '')}</textarea><div class="sub" id="ns" role="status"></div></section></div></div>
  ${seasonTable(p)}${FOOT()}`;
  onset('pev', v => { ui.pev = v; const y = scrollY; profilePage(k); scrollTo(0, y); }); $('#cmp').onclick = () => addCompare(p);
  let tm; $('#nt').oninput = e => { const t = e.target.value; clearTimeout(tm); tm = setTimeout(() => saveNote(nk, { text: t, title: p.name, sub: p.org + ' · ' + lvTxt(p), href: '#/p/' + k }), 400); };
}
function matchPage(arg) {
  const ks = (arg ? arg.split(',') : store.get('cmp', [])).filter(k => D.byKey.has(k)).slice(0, 4), ps = ks.map(k => D.byKey.get(k)), ev = SA.DISTS.includes(ui.cev) ? ui.cev : '500M'; store.set('cmp', ks);
  const go = L => { store.set('cmp', L); const h = '#/compare/' + L.join(','); if (location.hash === h) matchPage(L.join(',')); else location.hash = h; };
  const head = `${ttl('맞대결', '2~4명')}<div class="card noprint"><div class="chips">${ps.map((p, i) => `<button type="button" class="chip" data-rm="${p.key}" aria-label="${esc(p.name)} 빼기"><i class="lane" style="background:var(--c${i + 1});margin:0"></i>${esc(p.name)} ✕</button>`).join('')}${ps.length > 1 ? '<button type="button" class="ctl" id="clr">전체 삭제</button>' : ''}</div>${ps.length < 4 ? '<div class="sug" id="add"></div>' : '<div class="sub">최대 4명입니다</div>'}</div>`;
  const bind = () => { $$('[data-rm]').forEach(b => b.onclick = () => go(ks.filter(k => k !== b.dataset.rm))); if ($('#clr')) $('#clr').onclick = () => go([]); if ($('#add')) suggest($('#add'), p => go([...ks.filter(k => k !== p.key), p.key]), p => !ps.length || p.gender === ps[0].gender); };
  if (ps.length < 2) { app.innerHTML = head + '<div class="empty">' + (ps.length ? '함께 볼 선수를 한 명 더 추가해 주세요' : '선수를 두 명 이상 추가해 주세요') + '</div>'; bind(); return; }
  const set = new Set(ps.map(p => p.pid)), races = D.heats.filter(h => h.rows.filter(r => set.has(r.pid)).length > 1).reverse(), hd = ps.map(p => `<th>${esc(p.name)}</th>`).join('');
  app.innerHTML = head + `<section class="card pad0"><div class="hd"><h2>맞대결 승-패<small>왼쪽 선수 기준 (전체 / 최근 13개월)</small></h2></div><div class="scroll"><table><thead><tr><th class="l"></th>${hd}</tr></thead><tbody>${ps.map(a => `<tr><td class="l nm">${esc(a.name)}</td>${ps.map(b => { if (a === b) return '<td>·</td>'; const x = h2h(a, b), y = h2h(a, b, 400); return `<td>${x[0] + x[1] ? `${x.join('-')} / ${y.join('-')}` : '없음'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></section>
  <section class="card pad0"><div class="hd"><h2>함께 뛴 경기<small>${races.length}경기 중 최근 ${Math.min(20, races.length)}경기</small></h2></div>${races.length ? `<div class="scroll"><table><thead><tr><th class="l">경기</th>${hd}</tr></thead><tbody>${races.slice(0, 20).map(h => `<tr><td class="l wrapt">${esc(h.comp.short)} <span class="sub">${dstr(h.d)} · ${h.ev} ${SA.RND[h.rnd]}</span></td>${ps.map(p => { const r = h.rows.find(x => x.pid === p.pid); return `<td>${r ? `${rkTxt(r.rk)}<div class="sub">${fmt(r.t)}</div>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">같은 조에서 뛴 기록이 없습니다</div>'}</section>
  <div class="grid2"><section class="card pad0"><div class="hd"><h2>종목별 기록</h2></div><div class="scroll"><table><thead><tr><th class="l"></th>${hd}</tr></thead><tbody>${SA.DISTS.map(e => `<tr><td class="l">${e} 개인 최고</td>${ps.map(p => `<td>${fmt((pbOf(p, e) || {}).t)}</td>`).join('')}</tr><tr><td class="l">${e} 최근 13개월</td>${ps.map(p => `<td>${fmt(best(p, e))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>
  <section class="card"><div class="row"><h2>시즌별 최고기록</h2><span class="sp"></span>${chipset('cev', SA.DISTS.map(x => [x, x]), ev)}</div><div class="leg">${ps.map((p, i) => `<span><i style="background:var(--c${i + 1})"></i>${esc(p.name)}</span>`).join('')}</div>${lines(ps, ev)}<p class="note">위로 갈수록 빠릅니다.</p></section></div>${FOOT()}`;
  bind(); onset('cev', v => { ui.cev = v; const y = scrollY; matchPage(ks.join(',')); scrollTo(0, y); });
}
function goalPage() {
  const p = D.byKey.get(ui.rme) || null, ev = SA.DISTS.includes(ui.rev) ? ui.rev : '500M', act = D.list.filter(q => q.sn && q.res.length).sort((a, b) => a.name.localeCompare(b.name, 'ko')), opts = p && !act.includes(p) ? [p, ...act] : act;
  const cl = p ? cutline(p.gender, [p.level], ev, 5, 3) : [];
  app.innerHTML = `${ttl('기록 목표')}<div class="card noprint"><div class="sub">성남팀 선수를 고르거나 이름으로 찾으세요</div>${pick('rme', '선수 고르기', [['', '선수 고르기'], ...opts.map(q => [q.key, `${q.name} (${q.org} · ${lvTxt(q)})`])], p ? p.key : '', 'full')}<div class="sug" id="gsel"></div></div>
  ${p ? `<section class="card pad0"><div class="hd"><h2>${esc(p.name)}<small>${esc(p.gender)}자 ${esc(p.level)} 결승 기록과 비교</small></h2></div><div class="scroll"><table><thead><tr><th class="l">종목</th><th>개인 최고</th><th>최근 13개월</th><th>최근 결승<br>3위 기록</th><th>목표까지</th></tr></thead><tbody>${SA.DISTS.map(e => { const t = best(p, e), c = med(cutline(p.gender, [p.level], e, 5, 3).map(x => x.kth).filter(Boolean)); return `<tr><td class="l">${e}</td><td>${fmt((pbOf(p, e) || {}).t)}</td><td class="best">${fmt(t)}</td><td>${fmt(c)}</td><td>${t && c ? t <= c ? '<span class="rk r1">도달</span>' : (t - c).toFixed(2) + '초' : '-'}</td></tr>`; }).join('')}</tbody></table></div><p class="note" style="padding:10px 14px">최근 결승 3위 기록은 같은 종별 최근 다섯 번의 결승에서 가운데 값입니다. 결승 기록은 레이스 흐름에 따라 크게 달라집니다.</p></section>
  <section class="card pad0"><div class="hd"><h2>최근 결승 기록</h2><span class="sp"></span>${chipset('rev', SA.DISTS.map(x => [x, x]), ev)}</div>${cl.length ? `<div class="scroll"><table><thead><tr><th class="l">대회</th><th>1위</th><th>3위</th></tr></thead><tbody>${cl.map(c => `<tr><td class="l wrapt">${esc(c.comp.short)} <span class="sub">${dstr(c.comp.d1)}</span></td><td>${fmt(c.win)}</td><td>${fmt(c.kth)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">최근 결승 기록이 없습니다</div>'}</section>` : '<div class="empty">선수를 고르면 내 기록과 최근 결승 기록을 함께 보여 줍니다</div>'}${FOOT()}`;
  $('#rme').onchange = e => { ui.rme = e.target.value; goalPage(); }; suggest($('#gsel'), q => { ui.rme = q.key; goalPage(); }, null, '다른 선수 이름으로 찾기'); onset('rev', v => { ui.rev = v; const y = scrollY; goalPage(); scrollTo(0, y); });
}
/* ── 6. 노트 ── */
function notesPage() {
  const n = store.get(NK(), {}), L = Object.entries(n).sort((a, b) => b[1].at - a[1].at);
  app.innerHTML = `${ttl(AM() ? '내 노트' : '대응 노트', `${L.length}개`, '<button type="button" class="btn sm noprint" id="pr">인쇄</button>')}<p class="note noprint">노트는 이 기기의 브라우저에만 저장됩니다. 다른 기기로 옮기거나 보관하려면 파일로 내보내 주세요.</p><div class="row noprint"><button type="button" class="btn" id="ex">내보내기</button><button type="button" class="btn" id="im">가져오기</button><input type="file" id="fi" accept=".json,application/json" hidden><span class="sub" id="ns" role="status"></span></div>${L.map(([k, v]) => `<section class="card"><div class="row"><h2>${v.href ? `<a href="${esc(/^#\//.test(v.href) ? v.href : '#/notes')}">${esc(v.title)}</a>` : esc(v.title)}<small>${esc(v.sub)}</small></h2><span class="sp"></span><button type="button" class="chip noprint" data-del="${esc(k)}">삭제</button></div>${(v.tags || []).length ? `<div class="chips">${v.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}<div style="white-space:pre-wrap">${esc(v.text)}</div></section>`).join('') || '<div class="empty">아직 메모가 없습니다. 경기나 선수 화면에서 적으면 여기에 모입니다.</div>'}`;
  $('#pr').onclick = () => print(); $('#ex').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(n, null, 1)], { type: 'application/json' })); a.download = '쇼트트랙_대응노트.json'; a.click(); };
  $('#im').onclick = () => $('#fi').click(); $('#fi').onchange = async e => { try { const j = JSON.parse(await e.target.files[0].text()), c = {}; Object.entries(j).forEach(([k, v]) => { if (v && typeof v.text === 'string' && typeof v.at === 'number') c[k] = { text: v.text, tags: Array.isArray(v.tags) ? v.tags.map(String) : [], title: String(v.title || ''), sub: String(v.sub || ''), href: String(v.href || ''), at: v.at }; }); const cur = store.get(NK(), {}); Object.entries(c).forEach(([k, v]) => { if (!cur[k] || cur[k].at < v.at) cur[k] = v; }); store.set(NK(), cur); notesPage(); $('#ns').textContent = `${Object.keys(c).length}개를 가져왔습니다`; } catch (x) { $('#ns').textContent = '노트 파일을 읽지 못했습니다'; } };
  $$('[data-del]').forEach(b => b.onclick = () => { if (!confirm('이 메모를 삭제할까요?')) return; const c = store.get(NK(), {}); delete c[b.dataset.del]; store.set(NK(), c); notesPage(); });
}

/* ── 이동 ── */
const ui = { sn: true };
const NAVS = [['meet', '조 편성'], ['players', '선수'], ['compare', '맞대결'], ['rank', '기록 목표'], ['notes', '노트']];
const NAV = [['meet', '조 편성'], ['players', '선수'], ['compare', '비교'], ['rank', '경쟁 구도'], ['notes', '노트']];
let last = '';
function route() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, '')), a = h.split('/'), v = a[0] || 'meet', on = v === 'p' ? 'players' : v === 'heat' ? 'meet' : v;
  document.body.classList.toggle('as', AM()); $('.t-desc').textContent = AM() ? '선수 기록 · 맞대결 · 경기 준비를 한곳에서' : '선수 조회 · 비교 · 조 편성 예측을 한곳에서'; const vb = $('#view'); vb.hidden = ROLE !== 'coach'; vb.textContent = VIEW ? '코치 화면으로' : '선수 화면으로 보기'; vb.classList.toggle('on', VIEW); vb.classList.toggle('gold', VIEW);
  $('#nav').innerHTML = (AM() ? NAVS : NAV).map(([k, l]) => `<a href="#/${k}"${k === on ? ' class="on" aria-current="page"' : ''}>${l}</a>`).join('');
  const old = last; last = h; const r = v === 'heat' ? heatPage(a.slice(1)) : v === 'p' ? playerPage(a[1]) : v === 'players' ? playersPage() : v === 'compare' ? comparePage(a[1]) : v === 'rank' ? rankPage() : v === 'notes' ? notesPage() : meetPage(); if (old !== h) scrollTo(0, 0); return r;
}
/* 로그아웃: 이 기기에 저장한 비밀번호를 지우고 새로 연다(메모·접기 설정은 남긴다). 다른 탭도 함께 닫힌다 */
$('#logout').onclick = () => { if (!confirm('로그아웃할까요?\n다시 보려면 팀 비밀번호를 입력해야 합니다. 저장한 메모는 이 기기에 남습니다.')) return; store.del('pass'); store.del('role'); try { localStorage.setItem('sa-logout', Date.now()); } catch (e) {} location.reload(); };
addEventListener('storage', e => { if (e.key === 'sa-logout' && !$('#logout').hidden) location.reload(); });
$('#view').onclick = () => { if (ROLE !== 'coach') return; VIEW = !VIEW; route(); scrollTo(0, 0); };
$('#theme').onclick = () => { const l = document.documentElement.getAttribute('data-theme') === 'light'; if (l) document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', 'light'); try { localStorage.setItem('hjb-theme', l ? 'dark' : 'light'); } catch (e) {} };
boot();
