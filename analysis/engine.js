/* 선수 분석 엔진 — 화면(app.js)과 검증 스크립트가 같이 쓴다. DB 에서 읽은 행만으로 계산하며 네트워크를 쓰지 않는다. */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.SA = factory(); })(this, function () {
  'use strict';
  const EVS = ['500M', '1000M', '1500M', '2000M', '3000M'];
  const DISTS = ['500M', '1000M', '1500M'];
  const RND = ['예비예선', '예선', '준준결승', '준결승', '결승B', '결승'];
  const LEVELS = ['초1-2', '초3-4', '초5-6', '중등', '고등', '대학', '일반'];
/* IR 지수 시작 점수 — DB 에서 순위가 있는 첫 경기의 종별 기준, 한 번만 부여. 늦게 시작한 선수일수록 또래보다 경험이 적어 낮게 둔다.
     (2026-12-25 조정: 2022.4~2026.10.15 대회로 정하고 국무총리배·회장배로 검증. 이전 값은 1000~1650 으로 신인을 과대평가) */
  const START = { '초1-2': 1000, '초3-4': 1000, '초등': 950, '초5-6': 900, '중등': 800, '고등': 800, '대학': 800, '일반': 800, '통합': 800 };
  const grpOf = ev => ev === '500M' ? 0 : ev === '1000M' ? 1 : 2;
  /* 계수: 2024.7~2026.10.15 대회에서 추정 → 국무총리배(10.30)·회장배(12.18)로 검증. 2000·3000M(득점경기)는 'PTS'
     w = [IR 지수/100, 종목별 IR/100, 그 종목 최고기록 차(%), 상위3 평균 차(%), 최근 90일 IR 변화/100,
          500M·1000M·1500M 기록 차(%), 같은 종목 맞대결, 다른 종목 맞대결, 종목 성향]
     종목은 500M / 1000M / 장거리(1500·2000·3000M) 세 묶음. 기록은 최근 13개월, 1년 지날 때마다 2% 느린 것으로 본다
     (2026-12-25 변경: 이전 5개 → 11개 항목. 같은 조 두 선수 순서 71.6% → 72.7%) */
  const MODEL = { w: { '500M': [0.1734, 0.125, 0.0819, 0.0098, 0.3943, 0.0819, 0.0556, -0.0072, 0.6858, 0.3674, 1.8105], '1000M': [0.209, 0.043, 0.0129, 0.0289, 0.2493, 0.0973, 0.0129, 0.0361, 0.6276, 0.7888, 0.8315], '1500M': [0.15, 0.1308, 0.0128, 0, 0.2667, 0.0924, 0.0508, 0.0128, 0.8386, 0.5078, 2.2299], 'PTS': [0, 0.2763, 0.0085, 0.0063, 0.1371, 0.0789, 0.0434, 0.0085, 1.6979, 0.1115, 2.1207] },
    time: { '500M': [0.015, 0.0135], '1000M': [0.0297, 0.0195], '1500M': [0.078, 0.0391] } };   // [조 페이스 폭, 개인 폭] (로그초)

  const dnum = d => Date.UTC(Math.floor(d / 1e4), Math.floor(d / 100) % 100 - 1, d % 100) / 864e5;

  /** DB(sql.js 등) 조회 결과를 메모리 구조로. all(sql) 은 객체 배열을 돌려주는 함수 */
  function load(all) {
    const meta = {}; all('SELECT key,value FROM meta').forEach(r => meta[r.key] = r.value);
    const players = new Map(), byKey = new Map(), comps = new Map();
    all('SELECT * FROM player').forEach(p => { p.res = []; players.set(p.pid, p); byKey.set(p.key, p); });
    all('SELECT * FROM comp').forEach(c => comps.set(c.cid, c));
    const hm = new Map();
    all('SELECT * FROM result ORDER BY d,rnd').forEach(r => {
      const p = players.get(r.pid); if (!p) return;
      r.comp = comps.get(r.cid); r.dn = dnum(r.d); p.res.push(r);
      const k = [r.cid, p.gender, r.div, r.ev, r.sf, r.rnd, r.heat].join('|');
      let h = hm.get(k); if (!h) hm.set(k, h = { k, cid: r.cid, comp: r.comp, gender: p.gender, div: r.div, ev: r.ev, sf: r.sf, rnd: r.rnd, heat: r.heat, d: r.d, dn: r.dn, rows: [] });
      r.h = h; h.rows.push(r);
    });
    const heats = [...hm.values()];
    heats.forEach(h => h.rows.sort((a, b) => (a.rk || 99) - (b.rk || 99)));
    heats.sort((a, b) => a.comp.d1 - b.comp.d1 || a.cid - b.cid || a.d - b.d || a.rnd - b.rnd);
    const D = { meta, players, byKey, comps, heats, list: [...players.values()] };
    D.latest = Math.max(0, ...heats.map(h => h.d)); D.season = Math.max(0, ...[...comps.values()].map(c => c.season));
    return D;
  }

  /** 대회 단위로 쌓이는 상태: 실력점수(Elo), 맞대결, 기록 */
  function newState() { return { R: new Map(), E: [new Map(), new Map(), new Map()], h2h: new Map(), hg: [new Map(), new Map(), new Map()], hist: new Map(), dev: [new Map(), new Map(), new Map()], R0: new Map(), cid: null, T: new Map(), n: new Map(), until: 0 }; }
  const hk = (a, b) => a * 100000 + b;
  function feed(st, h) {
    const v = h.rows.filter(r => r.rk), g = grpOf(h.ev), base = START[h.div] || 1000;
    h.rows.forEach(r => { if (r.t && !h.sf && r.ev === h.ev) { const k = r.pid + '|' + r.ev; let a = st.T.get(k); if (!a) st.T.set(k, a = []); a.push([r.dn, r.t]); } });
    if (v.length < 2) return;
    const m = v.length - 1, cid = h.cid == null ? 'live' : h.cid;
    if (st.cid !== cid) { st.cid = cid; st.R0 = new Map(st.R); }   // 대회 시작 시점의 IR
    /* 종목 성향: 대회 시작 때 IR 로 예상한 것보다 얼마나 앞섰나(-1~1) */
    { const rt = v.map(r => st.R0.has(r.pid) ? st.R0.get(r.pid) : base);
      v.forEach((r, i) => { let x = 0; v.forEach((q, j) => { if (i !== j) x += (r.rk < q.rk ? 1 : r.rk === q.rk ? 0.5 : 0) - 1 / (1 + Math.pow(10, (rt[j] - rt[i]) / 400)); }); let a = st.dev[g].get(r.pid); if (!a) st.dev[g].set(r.pid, a = []); a.push([h.dn, x / m]); }); }
    for (const M of [st.R, st.E[g]]) {
      const dl = v.map(() => 0), rt = v.map(r => M.has(r.pid) ? M.get(r.pid) : base);
      for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) {
        if (v[i].rk === v[j].rk) continue;
        const x = 1 / (1 + Math.pow(10, (rt[j] - rt[i]) / 400)), k = 40 / m; dl[i] += k * (1 - x); dl[j] -= k * (1 - x);
      }
      v.forEach((r, i) => M.set(r.pid, rt[i] + dl[i]));
    }
    v.forEach(r => { st.n.set(r.pid, (st.n.get(r.pid) || 0) + 1); let a = st.hist.get(r.pid); if (!a) st.hist.set(r.pid, a = []); a.push([h.dn, st.R.get(r.pid)]); });
    for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) if (v[i].rk !== v[j].rk) {
      const a = hk(v[i].pid, v[j].pid); for (const M of [st.h2h, st.hg[g]]) { let x = M.get(a); if (!x) M.set(a, x = []); x.push(h.dn); }
    }
  }
  function stateAt(D, before) { const st = newState(); for (const h of D.heats) if (!before || h.comp.d1 < before) feed(st, h); st.until = before || D.latest; return st; }
  /** 최근일수록 무겁게 센 맞대결 승수(1년마다 절반). gs 는 종목 묶음 번호 */
  const half = (dn, d) => Math.pow(0.5, (dn - d) / 365);
  const wins = (st, gs, a, b, dn) => { let s = 0; for (const g of gs) { const x = st.hg[g].get(hk(a, b)); if (x) for (const d of x) s += half(dn, d); } return s; };
  function times(st, pid, ev, dn, days) { const a = st.T.get(pid + '|' + ev); return a ? a.filter(x => dn - x[0] <= (days || 400) && dn >= x[0]).map(x => x[1]).sort((p, q) => p - q) : []; }

  /** 한 조(또는 비교 묶음)의 특징값 — 기록·점수가 없는 선수는 조 평균으로 둔다 */
  function feats(st, pids, ev, dn) {
    const tev = ev === '2000M' || ev === '3000M' ? '1500M' : ev, g = grpOf(ev), fill = a => { const v = a.filter(x => x != null); const m = v.length ? v.reduce((p, q) => p + q, 0) / v.length : 0; return a.map(x => x == null ? 0 : x - m); };
    const R = fill(pids.map(p => st.R.has(p) ? st.R.get(p) / 100 : null)), E = fill(pids.map(p => st.E[g].has(p) ? st.E[g].get(p) / 100 : null));
    const lt = (p, e) => (st.T.get(p + '|' + e) || []).filter(x => dn - x[0] <= 400 && dn >= x[0]).map(x => 100 * Math.log(x[1]) + 2 * (dn - x[0]) / 365).sort((a, b) => a - b);
    const tt = pids.map(p => lt(p, tev)), C = a => a.map(x => clamp(x, 12));
    const B = C(fill(tt.map(a => a.length ? -a[0] : null))), M = C(fill(tt.map(a => a.length ? -a.slice(0, 3).reduce((s, x) => s + x, 0) / Math.min(3, a.length) : null)));
    const X = DISTS.map(e => C(fill(pids.map(p => { const a = lt(p, e); return a.length ? -a[0] : null; }))));
    const U = fill(pids.map(p => { let o = null; for (const x of st.hist.get(p) || []) { if (dn - x[0] >= 90) o = x[1]; else break; } return o == null ? null : (st.R.get(p) - o) / 100; }));
    const H = gs => pids.map((p, i) => { if (pids.length < 2) return 0; let s = 0; pids.forEach((q, j) => { if (i !== j) { const w = wins(st, gs, p, q, dn), l = wins(st, gs, q, p, dn); s += (w - l) / (w + l + 2); } }); return s / (pids.length - 1); });
    const H1 = H([g]), H2 = H([0, 1, 2].filter(x => x !== g));
    const Q = fill(pids.map(p => { let s = 0, w = 0; for (const x of st.dev[g].get(p) || []) { const k = half(dn, x[0]); s += k * x[1]; w += k; } return s / (w + 5); }));
    return pids.map((p, i) => [R[i], E[i], B[i], M[i], U[i], X[0][i], X[1][i], X[2][i], H1[i], H2[i], Q[i]]);
  }
  const clamp = (x, m) => Math.max(-m, Math.min(m, x));
  const wOf = ev => MODEL.w[ev] || MODEL.w.PTS;
  function strengths(st, pids, ev, dn) { const w = wOf(ev); return feats(st, pids, ev, dn).map(f => f.reduce((s, x, i) => s + x * w[i], 0)); }
  const sig = x => 1 / (1 + Math.exp(-x));

  /** 순위 확률(정확 계산, Plackett–Luce). out[i][k] = i 가 k+1 위일 확률 */
  function rankProbs(s) {
    const n = s.length, e = s.map(x => Math.exp(x)), N = 1 << n, P = new Float64Array(N), out = s.map(() => new Array(n).fill(0)); P[0] = 1;
    const tot = new Float64Array(N); for (let m = 0; m < N; m++) { let t = 0; for (let i = 0; i < n; i++) if (!(m >> i & 1)) t += e[i]; tot[m] = t; }
    for (let m = 0; m < N; m++) { if (!P[m]) continue; let k = 0; for (let x = m; x; x &= x - 1) k++; for (let i = 0; i < n; i++) if (!(m >> i & 1)) { const q = P[m] * e[i] / tot[m]; out[i][k] += q; P[m | 1 << i] += q; } }
    return out;
  }
  function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /** 라운드 전체 모의 — T(조별 자동 진출)+X(차순위 기록/득점). heats: [[pid|null...]]. 미등록 선수는 조 평균 실력으로 둔다 */
  function simRound(D, st, heats, ev, auto, extra, dn, runs) {
    runs = runs || 4000; const pts = ev === '2000M' || ev === '3000M', rand = rng(heats.length * 7919 + heats.flat().reduce((s, p) => s * 31 + (p || 7) | 0, 1));
    const gum = () => -Math.log(-Math.log(rand() || 1e-12)), nor = () => Math.sqrt(-2 * Math.log(rand() || 1e-12)) * Math.cos(6.283185 * rand());
    const S = heats.map(h => { const known = h.filter(p => p), s = strengths(st, known, ev, dn); let i = 0; return h.map(p => p ? s[i++] : 0); });
    const tev = pts ? '1500M' : ev, base = heats.map(h => { const b = h.map(p => { const a = p ? times(st, p, tev, dn) : []; return a.length ? Math.log(a[0]) : null; }); const v = b.filter(x => x != null), m = v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0; return b.map(x => x == null ? m : x); });
    const sg = MODEL.time[ev] || [0.05, 0.02], pt = pts ? pointsTable(D, ev) : null;
    const dir = heats.map(h => h.map(() => 0)), ext = heats.map(h => h.map(() => 0)), rk = heats.map(h => h.map(() => h.map(() => 0)));
    for (let r = 0; r < runs; r++) {
      const cand = [];
      heats.forEach((h, hi) => {
        const o = S[hi].map((s, i) => [s + gum(), i]).sort((a, b) => b[0] - a[0]), pace = nor() * sg[0];
        o.forEach((x, k) => { rk[hi][x[1]][k]++; if (k < auto) dir[hi][x[1]]++; });
        if (pts) o.slice(auto).forEach((x, k) => { const q = pt[Math.min(k + auto, pt.length - 1)]; cand.push([q.length ? -q[Math.floor(rand() * q.length)] : k, hi, x[1]]); });
        else if (o[auto]) cand.push([base[hi][o[auto][1]] + pace + nor() * sg[1], hi, o[auto][1]]);
      });
      cand.sort((a, b) => a[0] - b[0]).slice(0, extra).forEach(c => ext[c[1]][c[2]]++);
    }
    return heats.map((h, hi) => h.map((p, i) => ({ pid: p, s: S[hi][i], direct: dir[hi][i] / runs, extra: ext[hi][i] / runs, adv: (dir[hi][i] + ext[hi][i]) / runs, rank: rk[hi][i].map(x => x / runs) })));
  }
  /** 준결승 순위별 득점 분포 (최근 3년) */
  function pointsTable(D, ev) {
    D._pt = D._pt || {}; if (D._pt[ev]) return D._pt[ev]; const T = Array.from({ length: 9 }, () => []);
    D.heats.forEach(h => { if (h.ev === ev && h.rnd === 3 && h.d > D.latest - 30000) h.rows.filter(r => r.pts != null).sort((a, b) => b.pts - a.pts).forEach((r, i) => { if (i < 9) T[i].push(r.pts); }); });
    return D._pt[ev] = T;
  }

  /* ── 조편성(대회 페이지) ── */
  function parseEntry(str) {
    const t = String(str).trim().split(/ +/), o = { name: t[0].replace(/\u00a0/g, ' '), org: (t[1] || '').replace(/\u00a0/g, ' '), rec: '', q: '', ad: false, pts: null };
    const rest = t.slice(2); const rec = [];
    rest.forEach(x => { if (x === 'AD') o.ad = true; else if (x === 'Q' || x === '+Q') o.q = x; else if (/^P\d+$/.test(x)) o.pts = +x.slice(1); else rec.push(x); });
    o.rec = rec.join(' '); const m = o.rec.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); o.t = m ? (+(m[1] || 0)) * 60 + +m[2] : null; return o;
  }
  const GL = { W: '여', M: '남' }, LL = { E: ['초1-2', '초3-4', '초5-6'], 12: ['초1-2'], 34: ['초3-4'], 56: ['초5-6'], M: ['중등'], H: ['고등'], U: ['대학'], G: ['일반'] };
  const orgKey = s => String(s || '').replace(/\(.*?\)/g, '').replace(/초등학교|초$/, '초').replace(/중학교|중$/, '중').replace(/고등학교|고$/, '고').replace(/대학교|대$/, '대').replace(/\s/g, '');
  /** 조편성의 이름을 DB 선수와 연결. 동명이인은 소속 → 종별 순으로 가린다 */
  function matcher(D) {
    const by = new Map(); D.list.forEach(p => { const k = p.name.replace(/\s/g, ''); if (!by.has(k)) by.set(k, []); by.get(k).push(p); });
    return (a, grp) => {
      const g = GL[grp[0]], lv = LL[grp.slice(1)] || [], nm = a.name.replace(/\(.*?\)/g, '').replace(/\s/g, ''), alt = (a.name.match(/\((.*?)\)/) || [])[1];
      let c = (by.get(nm) || by.get(a.name.replace(/\s/g, '')) || (alt && by.get(alt)) || []).filter(p => p.gender === g); if (!c.length) return { p: null };
      const o = orgKey(a.org), sc = p => { const q = orgKey(p.org); return (q === o ? 4 : q.length > 2 && (q.endsWith(o) || o.endsWith(q)) ? 3 : p.res.slice(-60).some(r => orgKey(r.org) === o) ? 2 : 0) + (lv.includes(p.level) ? 1 : 0) + (/입단예정/.test(a.org) && p.level !== '일반' ? 1.5 : 0); };
      c = c.map(p => [sc(p), p]).sort((x, y) => y[0] - x[0]);
      if (c.length > 1) { if (c[0][0] === c[1][0]) return { p: null, dup: c.map(x => x[1]) }; if (c[0][0] < 2) return { p: c[0][1], unsure: true }; }
      if (c[0][0] === 0) return { p: c[0][1], unsure: true };
      return { p: c[0][1] };
    };
  }
  function parseProgram(html) {
    const i = html.indexOf('const PROGRAM'); if (i < 0) throw new Error('조편성을 찾을 수 없습니다'); const j = html.indexOf('\n];', i);
    const P = new Function(html.slice(i, j + 3) + ';return PROGRAM')();
    return P.filter(x => x.n && x.grp && !x.relay && EVS.includes(x.dist)).map(x => { const m = String(x.adv || '').match(/T(\d+)(?:\+(\d+))?/);
      return { n: x.n, day: x.day, time: x.time, ev: x.dist, grp: x.grp, round: x.round, adv: x.adv, auto: m ? +m[1] : 0, extra: m && m[2] ? +m[2] : 0, prio: (x.prio || []).map(parseEntry),
        heats: (x.heats || []).map(h => Array.isArray(h) ? h.map(parseEntry) : []), slots: (x.heats || []).map(h => Array.isArray(h) ? h.length : h) }; });
  }
  /** 결과가 들어온 경기의 실제 진출자 (대회 페이지와 같은 규칙) */
  function qualified(E) {
    const all = E.heats.flat(), q = new Map(); if (all.some(a => a.q)) { all.forEach(a => { if (a.ad) q.set(a, 'AD'); else if (a.q) q.set(a, a.q); }); return q; }
    if (!E.auto) return q;
    if (E.ev === '2000M' || E.ev === '3000M') {   // 득점제: 조 최다 득점 + 나머지 득점순
      const by = (x, y) => y.pts - x.pts || (x.t || 1e9) - (y.t || 1e9), rest = []; all.forEach(a => { if (a.ad) q.set(a, 'AD'); });
      E.heats.forEach(h => { const v = h.filter(a => a.pts != null).sort(by); v.slice(0, E.auto).forEach(a => q.has(a) || q.set(a, 'Q')); rest.push(...v.slice(E.auto)); });
      rest.filter(a => !q.has(a)).sort(by).slice(0, Math.max(0, E.heats.length * E.auto + E.extra - q.size)).forEach(a => q.set(a, '+Q')); return q; }
    const next = []; E.heats.forEach(h => { const v = h.filter(a => a.t).sort((x, y) => x.t - y.t); v.slice(0, E.auto).forEach(a => q.set(a, 'Q')); if (v[E.auto]) next.push(v[E.auto]); h.forEach(a => { if (a.ad) q.set(a, 'AD'); }); });
    const left = E.heats.length * E.auto + E.extra - q.size; if (left > 0) next.filter(a => !q.has(a)).sort((x, y) => x.t - y.t).slice(0, left).forEach(a => q.set(a, '+Q')); return q;
  }
  /** 대회 페이지에 올라온 결과를 상태에 반영 (DB 에 아직 없는 진행 중 대회용) */
  function feedProgram(st, E, d) {
    const div = (LL[E.grp.slice(1)] || ['통합']).slice(-1)[0], dn = dnum(d), pts = E.ev === '2000M' || E.ev === '3000M';
    E.heats.forEach(h => { const v = h.filter(a => a.p && (pts ? a.pts != null : a.t)).sort((x, y) => pts ? y.pts - x.pts || x.t - y.t : x.t - y.t); if (v.length < 2) return;
      feed(st, { ev: E.ev, div, sf: 0, dn, rows: v.map((a, i) => ({ pid: a.p.pid, rk: i + 1, t: a.t, dn, ev: E.ev })) }); });
  }
  const levelsOf = grp => LL[grp.slice(1)] || [], genderOf = grp => GL[grp[0]];
  return { feedProgram, levelsOf, genderOf, EVS, DISTS, RND, LEVELS, MODEL, START, grpOf, dnum, load, newState, feed, stateAt, wins, times, feats, strengths, sig, rankProbs, simRound, pointsTable, parseEntry, parseProgram, qualified, matcher, orgKey, hk };
});
