// Store chart (owner): sales, purchases, returns, expenses and net profit over the last 7 days / weeks / months.
// Plain SVG, no library: light, works offline. Time runs left -> right, dirhams go up.
import { esc, money } from './ui-core.js';
import { direction } from './trend.js';

const SERIES = [
  { k: 'sales', name: 'المبيعات', color: '#4da3ff' },
  { k: 'purchases', name: 'المشتريات', color: '#ff9f43' },
  { k: 'returns', name: 'المرتجعات', color: '#ff5c7a' },
  { k: 'expenses', name: 'المصاريف', color: '#b388ff' },
  { k: 'net', name: 'صافي الربح', color: '#2ee59d' },
];
const UNITS = [['day', 'أيام'], ['week', 'أسابيع'], ['month', 'أشهر']];
const MAIN = new Set(['sales', 'net']);              // the two lines that matter: bold. The others: thin and faded.
const W = 360, H = 210, PL = 46, PR = 10, PT = 12, PB = 26;
const compact = (v) => { const a = Math.abs(v), r = (x) => String(+x.toFixed(1)); return a >= 1e6 ? `${r(v / 1e6)}M` : a >= 1e3 ? `${r(v / 1e3)}k` : String(Math.round(v)); };

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

// the bucket tapped on the chart, from the tap position
export function pickIndex(svg, clientX, n) {
  const r = svg.getBoundingClientRect(), x = ((clientX - r.left) / r.width) * W;
  return Math.max(0, Math.min(n - 1, Math.floor((x - PL) / ((W - PL - PR) / n))));
}

export function trendHtml(data, st, currency = 'DH') {
  const bs = data.buckets, n = bs.length, hidden = new Set(st.hidden);
  const sel = st.sel == null ? n - 1 : Math.min(st.sel, n - 1);
  const vis = SERIES.filter((s) => !hidden.has(s.k));
  const all = vis.flatMap((s) => bs.map((b) => b[s.k] / 100));
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all), step = niceStep((hi - lo || 1) / 4);
  const tmin = Math.floor(lo / step) * step, tmax = Math.max(Math.ceil(hi / step) * step, tmin + step);
  const X = (i) => PL + ((i + 0.5) * (W - PL - PR)) / n, Y = (v) => PT + ((tmax - v) / (tmax - tmin)) * (H - PT - PB);

  let grid = '';
  for (let v = tmin; v <= tmax + step / 2; v += step) {
    const y = Y(v).toFixed(1);
    grid += `<line x1="${PL}" x2="${W - PR}" y1="${y}" y2="${y}" stroke="${v === 0 ? '#9fb2e6' : '#2f5fd0'}" stroke-width="${v === 0 ? 1.2 : 0.6}" opacity="${v === 0 ? 0.9 : 0.55}"/>`
      + `<text x="${PL - 5}" y="${(+y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#9fb2e6">${compact(v)}</text>`;
  }
  const xl = bs.map((b, i) => `<text x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="${i === sel ? '#fdc621' : '#9fb2e6'}" font-weight="${i === sel ? 700 : 400}">${esc(b.label)}${b.current ? '*' : ''}</text>`).join('');
  const guide = `<line x1="${X(sel).toFixed(1)}" x2="${X(sel).toFixed(1)}" y1="${PT}" y2="${H - PB}" stroke="#fdc621" stroke-width="1" stroke-dasharray="3 3" opacity="0.8"/>`;

  const lines = [...vis.filter((s) => !MAIN.has(s.k)), ...vis.filter((s) => MAIN.has(s.k))].map((s) => {
    const pts = bs.map((b, i) => [X(i), Y(b[s.k] / 100)]), main = MAIN.has(s.k), w = main ? 3.4 : 1.5, op = main ? 1 : 0.55;
    const solid = pts.slice(0, n - 1).map((p) => p.map((c) => c.toFixed(1)).join(',')).join(' ');
    const dots = pts.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === sel ? 4.6 : main ? 3.6 : 2}" fill="${bs[i].current ? '#00175f' : s.color}" stroke="${s.color}" stroke-width="1.6" opacity="${bs[i].current ? 0.65 : 1}"/>`).join('');
    return `<g opacity="${op}">${n > 2 ? `<polyline points="${solid}" fill="none" stroke="${s.color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>` : ''}${dots}</g>`;
  }).join('');

  const b = bs[sel], empty = SERIES.every((s) => bs.every((x) => !x[s.k]));
  const read = SERIES.map((s) => `<button class="kv trow" data-ts="${s.k}" style="${hidden.has(s.k) ? 'opacity:.4' : ''}"><span><i class="tdot" style="background:${s.color}"></i>${s.name}</span><b dir="ltr" style="${s.k === 'net' ? `font-size:1.1rem;color:${b.net < 0 ? 'var(--red)' : 'var(--ok)'}` : ''}">${s.k === 'expenses' && b.expenses ? '−' : ''}${money(b[s.k])}</b></button>`).join('');
  // first glance: is it going up? (sales and net profit only)
  const tiles = SERIES.filter((s) => MAIN.has(s.k)).map((s) => {
    const d = direction(bs.map((x) => x[s.k]), bs.map((x) => x.current));
    const arrow = d.dir === 'up' ? '▲' : d.dir === 'down' ? '▼' : d.dir === 'flat' ? '►' : '…';
    const cls = d.dir === 'up' ? 'up' : d.dir === 'down' ? 'down' : 'flat';
    const pct = d.pct == null ? '' : ` ${d.pct > 0 ? '+' : ''}${d.pct}%`;
    return `<div class="ttile" style="border-color:${s.color}"><span><i class="tdot" style="background:${s.color}"></i>${s.name}</span><b class="${cls}" dir="ltr">${arrow}${pct}</b><small>${d.h ? `آخر ${d.h} مقابل أول ${d.h}` : 'لا بيانات كافية'}</small></div>`;
  }).join('');
  return `
    <div class="grp" style="margin:0 0 6px">حركة المحل</div>
    <div class="ttiles">${tiles}</div>
    <div class="tunits">${UNITS.map(([u, l]) => `<button class="btn ${st.unit === u ? 'gold' : ''}" data-tu="${u}">${l}</button>`).join('')}</div>
    <div style="direction:ltr"><svg class="trend" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="حركة المحل">${grid}${guide}${lines}${xl}</svg></div>
    <div class="muted" style="font-size:.8rem;margin:2px 4px">${empty ? 'لا حركة في هذه الفترة.<br>' : ''}المس المبيان لقراءة أي فترة<br>المس اسم المنحنى في القائمة لإخفائه<br>* الفترة الحالية لم تنتهِ بعد (نقطة مفرغة غير موصولة، ولا تدخل في الاتجاه)</div>
    <div class="grp" style="margin:6px 0 2px">${esc(b.label)}${b.current ? ' · الفترة الحالية' : ''} <span class="muted" style="font-weight:400">(${esc(currency)})</span></div>
    ${read}
    ${b.estimated ? `<div class="muted" style="font-size:.78rem;margin-top:4px">صافي الربح يشمل ربحاً تقديرياً من بيع سريع غير مفصّل: ${money(b.estimated)}</div>` : ''}`;
}
