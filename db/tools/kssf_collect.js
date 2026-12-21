/* 대한체육회 경기결과 사이트(빙상 SK) 선수 상세 수집기 — import_kssf.py 입력 묶음을 만든다.
   사용: Chrome 에서 https://result.sports.or.kr/SK/INF701.do 탭을 열고 이 파일 전체 + 마지막 줄
         await kssfCollect(['202011002965', ...], { since: { '202011002965': '20260322' }, download: true })
   - ids     : 선수 고유번호(대시 없이)
   - since   : 선수별로 이 일자 이후(같은 날 포함) 이력만 담기 (DB 에 이미 있는 부분은 빼서 작게). 없으면 전체.
   - download: true 면 kssf_bundle_YYYYMMDD.json 을 내려받기 (사람이 직접 실행할 때)
   결과: { info:[...], comps:{번호:대회명}, dict:{K,E,R,T}, rows:[...] }  → import_kssf.py 의 txt 묶음과 같은 내용
   사이트 부하를 줄이려 요청 사이 0.3초 쉰다. */
async function kssfCollect(ids, opts) {
  opts = Object.assign({ since: {}, delayMs: 300, download: false }, opts || {});
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function fetchP(id) {
    const r = await fetch('/SK/INF503.do', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'idNo=' + id + '&classCd=2&platform=pc' });
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const t = doc.querySelectorAll('table'); const info = {};
    if (t[0]) t[0].querySelectorAll('tr').forEach(tr => { const c = [...tr.querySelectorAll('th,td')];
      for (let i = 0; i + 1 < c.length; i += 2) info[c[i].textContent.trim()] = c[i + 1].textContent.trim(); });
    const hist = []; let comp = '';
    if (t[1]) (t[1].querySelector('tbody') || t[1]).querySelectorAll('tr').forEach(tr => {
      const c = [...tr.querySelectorAll('td')]; if (!c.length) return;
      if (c.length === 1 || c.some(x => x.getAttribute('colspan'))) { comp = c[0].textContent.trim(); return; }
      if (c.length >= 6) hist.push([comp, ...c.slice(0, 7).map(x => x.textContent.trim())]); });
    return { info, hist };
  }
  const F = ['이름', '성별', '출생년도', '종별', '소속팀', '시도', '최종등록년도', '등록구분'];
  const comps = [], dict = { K: [], E: [], R: [], T: [] }, info = [], rows = [], errors = [];
  const idx = (arr, v) => { let i = arr.indexOf(v); if (i < 0) { arr.push(v); i = arr.length - 1; } return i; };
  for (const id of ids) {
    let p; try { p = await fetchP(id); } catch (e) { errors.push(id + ' ' + e.message); continue; }
    const n = info.length;
    info.push([id, ...F.map(f => p.info[f] || '')].join('|'));
    const since = opts.since[id] || '';
    p.hist.filter(h => h[1] >= since).forEach(h => rows.push([n, idx(comps, h[0]), (h[1] || '').slice(2),
      idx(dict.K, h[2]), idx(dict.E, h[3]), idx(dict.R, h[4]), idx(dict.T, h[5]), h[6], h[7]].join(',')));
    await sleep(opts.delayMs);
  }
  const out = { info, comps: Object.fromEntries(comps.map((c, i) => [i, c])), dict, rows, errors };
  if (opts.download) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
    a.download = 'kssf_bundle_' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.json'; a.click();
  }
  window.__kssfBundle = out;
  return { players: info.length, rows: rows.length, errors };
}
