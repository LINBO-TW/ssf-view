#!/usr/bin/env node
// 全股期資金適配總表 — 獨立 CLI（自 v8 market.mjs 整理；零外部依賴，只需 Node 18+）
// 用法：
//   node ssf_daily.mjs [--cap 300000] [--date YYYYMMDD] [--out out.json] [--quiet]
//   node ssf_daily.mjs --snapshot evidence_market.json [--date YYYYMMDD]   # 離線對照（不抓網）
//   node ssf_daily.mjs --out out.json --html out.html --history ssf_history.csv   # 每日產出
// 預設：cap=300000；不給 --date 時抓最新交易日（台北 14 時前取前一天）。
// 資料來源與 v8 網站相同：期交所／證交所／櫃買中心公開端點（見 Handoff.md C3）。
import { readFileSync } from 'node:fs';
import { collect, convert, enrich, validCapital, extraLinks, dated, targetDay } from './market.mjs';

// 細族群對照（站方觀察分類；與 Scripts/ssf 同一份）
let themes = null;
try { themes = JSON.parse(readFileSync(new URL('./themes.json', import.meta.url), 'utf8')); }
catch (e) { console.error('themes.json 讀取失敗：' + e.message); }

const args = process.argv.slice(2);
const arg = (k, d = null) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const cap = Number(arg('--cap', '300000'));
const dayArg = (arg('--date') || arg('--day') || '').replace(/\D/g, '') || null;
const outPath = arg('--out');
const snapPath = arg('--snapshot');
const selftest = args.includes('--selftest');
const htmlPath = arg('--html');
const historyPath = arg('--history');
const histPath = arg('--hist');
if (!(cap > 0)) { console.error('--cap 必須是正數'); process.exit(2); }
if (dayArg && !/^20\d{6}$/.test(dayArg)) { console.error('--date 格式應為 YYYYMMDD'); process.exit(2); }

// 參數：與 parameters.json rev 2 相同，只有 cap 改為可傳入（預設 300000）
const P = { cap, mc: 15, risk: 1, pain: 5000, stop: 2, amp: 4, vol: 1000, big: 500, mini: 500,
  prep: 2, fee: 30, tax: 0.002, slip: 2 };

const tick = p => p < 10 ? .01 : p < 50 ? .05 : p < 100 ? .1 : p < 500 ? .5 : p < 1000 ? 1 : 5;
const budget = Math.min(P.cap * P.risk / 100, P.pain);

const LABEL = ['期貨行情', '原始保證金', '契約清單', '契約規格', '調整公告', '上市收盤', '上櫃收盤'];
async function dl(url, i, report = false) {
  let last;
  for (let a = 0; a < 2; a++) {
    try {
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
      if (!r.ok) { try { await r.body?.cancel(); } catch {} throw new Error('HTTP ' + r.status); }
      if (report && i === 0) return new TextDecoder('big5').decode(await r.arrayBuffer());
      if (i === 3 || (report && i === 1)) return await r.text();
      return await r.json();
    } catch (e) { last = e; }
  }
  throw new Error(LABEL[i] + '暫時無法取得：' + (last && last.message));
}

async function viaDated(d) {
  const raw = await Promise.all(dated(d).map((u, i) => dl(u, i, true)));
  const input = convert(raw, d);
  const data = await collect((u, i) => input[i]);
  data.urls = dated(d);
  return data;
}
async function loadSnapshot() {
  const fs = await import('node:fs');
  const j = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const hist = Array.isArray(j.hist) ? j.hist : [j];
  const d = dayArg ? hist.find(h => h.day === dayArg) : hist[0];
  if (!d) throw new Error('snapshot 找不到該日：' + (dayArg || j.target || ''));
  return JSON.parse(JSON.stringify(d));
}
async function loadData() {
  if (snapPath) return loadSnapshot();
  if (dayArg) return viaDated(dayArg);
  try { return await collect((u, i) => dl(u, i)); }
  catch { return viaDated(targetDay()); }
}

const data = await loadData();
const day = data.day;

// 附加來源（與 server.js refresh 同順序）：上市/上櫃基本資料、法人、處置…
// snapshot 模式已含 enrich 結果，不重抓。
if (!snapPath) {
  const bundle = await Promise.all(extraLinks(day).map(async u => {
    try { const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(12000) }); if (r.ok) return await r.json(); } catch {}
    return null;
  }));
  const sets = [validCapital(bundle[0], 0, day), validCapital(bundle[1], 1, day)];
  enrich(data, [null, null, ...bundle.slice(2)], sets);
  data.screen.capitalCounts = sets.map(x => x.length);
  data.screen.cacheFailed = false;
}

// 逐檔試算（對應 index.html 的 calc / evaluate）
const rows = data.rows.map(x => {
  const u = x.unit, price = x.settle, dist = x.p * P.stop / 100;
  const margin = Math.ceil(price * u * x.rate / 100);
  const fees = 2 * P.fee + P.slip * tick(price) * u + Math.ceil(price * u * P.tax / 100) + Math.ceil((price + dist) * u * P.tax / 100);
  const loss = Math.ceil(dist * u + fees - 1e-8);
  const mr = Math.floor(P.cap * P.mc / 100 / (margin * P.prep));
  const rr = Math.floor(budget / loss);
  const why = [x.issue, x.block,
    x.amp < P.amp && '振幅不足', x.vol < P.vol && '現貨量不足',
    x.qty < (u === 100 ? P.mini : P.big) && '近月量不足',
    !(mr >= 1) && '保證金不足', !(rr >= 1) && '超過風險預算'].filter(Boolean).join(' · ');
  return { id: x.id, code: x.code, name: x.name, unit: u, otc: x.otc,
    p: x.p, o: x.o, hi: x.hi, lo: x.lo, base: x.base, pct: x.pct, amp: x.amp, vol: x.vol,
    qty: x.qty, oi: x.oi, settle: x.settle, rate: x.rate, month: x.month,
    margin, fees, loss, mr, rr, lots: why ? 0 : Math.min(mr, rr),
    costPct: loss ? +(100 * fees / loss).toFixed(4) : null,
    upRank: x.upRank, downRank: x.downRank, turnRank: x.turnRank, turnover: x.turnover,
    group: x.group, shares: x.shares, sectorAvg: x.sectorAvg, sectorN: x.sectorN,
    net: x.net, trust: x.trust,
    issue: x.issue || null, block: x.block || null, why: why || null, events: x.events || [] };
});

const fit = rows.filter(r => !r.why);
const themeCodes = themes && themes.codes ? themes.codes : {};
const unassigned = [...new Set(rows.map(r => r.code))].filter(c => !(Array.isArray(themeCodes[c]) && themeCodes[c].length)).sort();
if (themes && unassigned.length) console.error('themes.json 未涵蓋 ' + unassigned.length + ' 檔：' + unassigned.join(','));
const out = { schema: 'ssf-fund-fit-table/1', day, front: data.front, rolled: data.rolled, at: data.at,
  marginDate: data.rateDate || null,
  source: snapPath ? 'snapshot' : (dayArg ? 'dated' : 'live'),
  cap: P.cap, budget, params: P,
  urls: data.urls || null,
  themes: themes ? { updated: themes.updated || null, basis: themes.basis || null, codes: themeCodes, unassigned } : null,
  screen: { counts: data.screen.counts, n: data.screen.n, ready: data.screen.ready,
    bench: data.screen.bench, limits: data.screen.limits, capitalCounts: data.screen.capitalCounts,
    urls: data.screen.urls || null },
  counts: { contracts: rows.length, issue: rows.filter(r => r.issue && !r.block).length,
    block: rows.filter(r => r.block).length, fit: fit.length },
  rows };
if (out.marginDate && out.marginDate < day) console.error('保證金率沿用 ' + out.marginDate + ' 公告版（期交所 ' + day + ' 未重新公告）');
const text = JSON.stringify(out, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v), 1);
if (outPath) { const fs = await import('node:fs'); fs.writeFileSync(outPath, text + '\n'); }

if (selftest) {
  // 回歸測試：2026-12-23 snapshot 的已知期望（見 README「驗收」）
  const ex = (id, k) => rows.find(r => r.id === id)?.[k];
  const chk = [
    ['day', day, dayArg || '20261223'],
    ['contracts', rows.length, 300],
    ['screen.n', data.screen?.n, 1942],
    ['counts', JSON.stringify(data.screen?.counts), '[1083,859]'],
    ['limits', JSON.stringify(data.screen?.limits), '[true,false]'],
    ['CFF margin', ex('CFF', 'margin'), 18987], ['CFF loss', ex('CFF', 'loss'), 2794],
    ['CFF mr/rr', `${ex('CFF', 'mr')}/${ex('CFF', 'rr')}`, '1/1'],
    ['PBF margin', ex('PBF', 'margin'), 10409], ['PBF loss', ex('PBF', 'loss'), 1296],
    ['PBF lots', ex('PBF', 'lots'), 2],
  ];
  const bad = chk.filter(([, got, want]) => String(got) !== String(want));
  for (const [k, got, want] of chk) console.log(`${String(got) === String(want) ? 'ok  ' : 'FAIL'} ${k}: got=${got} want=${want}`);
  if (bad.length) { console.error('selftest FAIL', bad.length); process.exit(1); }
  console.log('selftest PASS');
}
if (histPath) {
  // 寫入/更新每日快照檔（供頁面「新增／退出」與 22 日 K、均量、波動使用）
  const fs = await import('node:fs');
  let cur = null;
  try { cur = JSON.parse(fs.readFileSync(histPath, 'utf8')); } catch {}
  let days = Array.isArray(cur) ? cur : (cur && Array.isArray(cur.days) ? cur.days : []);
  let sectors = (cur && cur.sectors) || {};
  if (!Object.keys(sectors).length) { try { sectors = JSON.parse(fs.readFileSync(new URL('./sectors.json', import.meta.url), 'utf8')); } catch {} }
  const keep = ['id','code','name','otc','unit','p','o','hi','lo','base','qty','issue','block','amp','vol','settle','rate','oi','month','pct','turnover','upRank','downRank','turnRank','group','shares','sectorAvg','sectorN','net','trust'];
  const crows = rows.map(r => Object.fromEntries(keep.map(k => [k, r[k] ?? null])));
  days = days.filter(d => d.day !== day);
  days.push({ day, front: data.front, rolled: data.rolled, at: data.at, marginDate: out.marginDate, screen: out.screen, rows: crows });
  days.sort((a, b) => String(b.day).localeCompare(String(a.day)));
  days = days.slice(0, 22);
  fs.writeFileSync(histPath, JSON.stringify({ sectors, days }));
  console.error('hist:', histPath, days.length, 'days');
}

if (htmlPath) {
  const fs = await import('node:fs');
  const tpl = fs.readFileSync(new URL('./ssf_view.html', import.meta.url), 'utf8');
  const payload = JSON.stringify(out).replace(/<\//g, '<\\/');
  if (!tpl.includes('/*__SSF_DATA__*/null')) throw new Error('ssf_view.html 找不到資料插槽');
  fs.writeFileSync(htmlPath, tpl.replace('/*__SSF_DATA__*/null', payload));
  console.error('html:', htmlPath);
}

if (historyPath) {
  const fs = await import('node:fs');
  const f2000 = fit.filter(r => r.unit === 2000).length, f100 = fit.filter(r => r.unit === 100).length;
  const line = [day, new Date().toISOString(), P.cap, budget, rows.length,
    rows.filter(r => r.issue && !r.block).length, rows.filter(r => r.block).length, fit.length, f2000, f100,
    data.screen?.n ?? '', JSON.stringify(data.screen?.counts ?? []), JSON.stringify(data.screen?.limits ?? []), data.screen?.ready].join(',');
  let old = '';
  try { old = fs.readFileSync(historyPath, 'utf8'); } catch {}
  const dup = old.split(/\r?\n/).some(l => l.startsWith(`${day},`) && l.split(',')[2] === String(P.cap));
  if (!old) fs.writeFileSync(historyPath, 'day,written_at,cap,budget,contracts,issue,block,fit,fit2000,fit100,screen_n,screen_counts,limits,ready\n');
  if (dup) console.error('history: 同日同 cap 已存在，略過'); else fs.appendFileSync(historyPath, line + '\n');
}

console.log(JSON.stringify({ day, front: data.front, cap: P.cap, budget, screen: out.screen,
  counts: out.counts,
  sample: fit.slice(0, 3).map(r => ({ id: r.id, code: r.code, unit: r.unit, margin: r.margin, loss: r.loss, lots: r.lots })) }));
