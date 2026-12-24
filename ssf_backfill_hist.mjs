#!/usr/bin/env node
// 一次性回補 hist 缺日（期交所 futDataDown + 證交所 MI_INDEX + 櫃買 afterTrading）
// 用法: node ssf_backfill_hist.mjs --hist path/hist.json --from 20261125 --to 20261214
import { dated } from './market.mjs';
import fs from 'node:fs';

const args = process.argv.slice(2);
const arg = (k, d = null) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const histPath = arg('--hist'), from = arg('--from'), to = arg('--to');
if (!histPath || !from || !to) { console.error('usage: ssf_backfill_hist.mjs --hist file --from YYYYMMDD --to YYYYMMDD'); process.exit(2); }
const j = JSON.parse(fs.readFileSync(histPath, 'utf8'));
let days = Array.isArray(j) ? j : (j.days || []);
const sectors = j.sectors || {};
if (!days.length) { console.error('hist empty (先跑 ssf_daily --hist 產生最新日)'); process.exit(1); }
const idmap = new Map(days[0].rows.map(r => [r.id, { code: r.code, name: r.name, otc: r.otc, unit: r.unit }]));

const num = s => (s == null || String(s).trim() === '') ? NaN : Number(String(s).replaceAll(',', '').trim());
const signed = s => { const t = String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s/g, ''); if (!t || t === 'X' || t === 'x') return 0; return Number(t.replaceAll(',', '')); };
const ymd = n => n.replace(/(....)(..)(..)/, '$1/$2/$3');

function datesBetween(a, b) {
  const out = []; const d = new Date(Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)));
  const end = new Date(Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)));
  while (d <= end) { const w = d.getUTCDay(); if (w !== 0 && w !== 6) out.push(d.toISOString().slice(0, 10).replaceAll('-', '')); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

async function fetchFut(d) {
  const u = dated(d)[0];
  const r = await fetch(u, { signal: AbortSignal.timeout(40000) });
  if (!r.ok) throw new Error('futDataDown HTTP ' + r.status);
  const txt = new TextDecoder('big5').decode(await r.arrayBuffer());
  const lines = txt.trim().split(/\r?\n/); lines.shift();
  return lines.map(l => { const c = l.split(',').map(x => x.trim()); return { Date: c[0].replaceAll('/', ''), Contract: c[1], month: c[2], vol: c[9], settle: c[10], oi: c[11], halt: c[16], session: c[17] }; })
    .filter(x => x.Date === d && x.session === '一般' && /^\d{6}$/.test(x.month) && x.month >= d.slice(0, 6));
}
async function fetchTwse(d) {
  const u = `https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${d}&type=ALLBUT0999&response=json`;
  const jj = await (await fetch(u, { signal: AbortSignal.timeout(40000) })).json();
  const t = (jj.tables || []).find(t => t.fields?.[0] === '證券代號' && t.fields[8] === '收盤價' && t.fields[2] === '成交股數');
  const m = new Map(); if (!t) return m;
  for (const r of t.data) {
    const sg = r[9].replace(/<[^>]+>/g, '').trim(), delta = num(r[10]);
    const chg = sg === '-' ? -delta : sg === '+' || (!sg && delta === 0) ? delta : NaN;
    const p = num(r[8]); if (!(p > 0)) continue;
    m.set(String(r[0]).trim(), { p, o: num(r[5]), hi: num(r[6]), lo: num(r[7]), base: +(p - chg).toFixed(4), vol: num(r[2]) });
  }
  return m;
}
async function fetchTpex(d) {
  const roc = String(+d.slice(0, 4) - 1911) + '/' + d.slice(4, 6) + '/' + d.slice(6, 8);
  const u = `https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date=${roc}&type=EW&response=json`;
  const jj = await (await fetch(u, { signal: AbortSignal.timeout(40000) })).json();
  const t = (jj.tables || [])[0]; const m = new Map(); if (!t) return m;
  const idx = n => t.fields.findIndex(f => String(f).trim().startsWith(n));
  const iC = idx('代號'), iP = idx('收盤'), iCh = idx('漲跌'), iO = idx('開盤'), iH = idx('最高'), iL = idx('最低'), iV = idx('成交股數');
  for (const r of t.data) {
    const code = String(r[iC]).trim(), p = num(r[iP]); if (!(p > 0)) continue;
    const chg = signed(r[iCh]);
    m.set(code, { p, o: num(r[iO]), hi: num(r[iH]), lo: num(r[iL]), base: +(p - chg).toFixed(4), vol: num(r[iV]) });
  }
  return m;
}

let added = 0, skipped = [];
for (const d of datesBetween(from, to)) {
  if (days.some(x => x.day === d)) { console.log(d, 'already'); continue; }
  try {
    const fut = await fetchFut(d);
    if (!fut.length) { skipped.push(d + ' 無行情(休市?)'); continue; }
    const months = [...new Set(fut.map(x => x.month))].sort(); let front = months[0];
    const only = fut.filter(x => x.month === front);
    if (front === d.slice(0, 6) && Number(d.slice(-2)) >= 15 && only.every(x => num(x.settle) === 0)) front = months[1];
    const fm = new Map(fut.filter(x => x.month === front).map(x => [x.Contract, x]));
    const [tw, tp] = [await fetchTwse(d), await fetchTpex(d)];
    const rows = [];
    for (const [id, meta] of idmap) {
      const f = fm.get(id); if (!f) continue;
      const q = (meta.otc ? tp : tw).get(String(meta.code)); if (!q || !(q.p > 0) || !(q.base > 0)) continue;
      rows.push({ id, code: meta.code, name: meta.name, otc: meta.otc, unit: meta.unit, p: q.p, o: q.o, hi: q.hi, lo: q.lo, base: q.base,
        qty: num(f.vol), issue: '', block: null,
        amp: +(((q.hi - q.lo) / q.base) * 100).toFixed(6), vol: +(q.vol / 1000).toFixed(3),
        settle: num(f.settle), rate: null, oi: num(f.oi), month: front,
        pct: +((q.p / q.base - 1) * 100).toFixed(7) });
    }
    days.push({ day: d, front, rolled: false, screen: { counts: null, n: null, ready: false, bench: null, limits: null }, rows });
    added++; console.log(d, 'ok front', front, 'rows', rows.length);
  } catch (e) { skipped.push(d + ' ' + e.message); console.log(d, 'FAIL', e.message); }
}
days.sort((a, b) => String(b.day).localeCompare(String(a.day)));
days = days.slice(0, 22);
fs.writeFileSync(histPath, JSON.stringify({ sectors, days }));
console.log('hist days', days.length, 'added', added, 'skipped', skipped.length);
