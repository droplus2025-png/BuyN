// Store chart (owner): sales, purchases, returns, expenses and net profit over the last 7 days / weeks / months.
// Plain SVG, no library: light, works offline. Time runs left -> right, dirhams go up.
import { esc, money } from './ui-core.js';

const SERIES = [
  { k: 'sales', name: 'المبيعات', color: '#4da3ff' },
  { k: 'purchases', name: 'المشتريات', color: '#ff9f43' },
  { k: 'returns', name: 'المرتجعات', color: '#ff5c7a' },
  { k: 'expenses', name: 'المصاريف', color: '#b388ff' },
  { k: 'net', name: 'صافي الربح', color: '#2ee59d' },
];
const UNITS = [['day', 'أيام'], ['week', 'أسابيع'], ['month', 'أشهر']];
const W = 360, H = 210, PL = 46, PR = 10, PT = 12, PB = 26;
const grouped = (cents) => (cents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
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

export function trendHtml(data, st, storeValueCents, currency = 'DH') {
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

  const lines = vis.map((s) => {
    const pts = bs.map((b, i) => [X(i), Y(b[s.k] / 100)]), w = s.k === 'net' ? 3 : 2;
    const solid = pts.slice(0, n - 1).map((p) => p.map((c) => c.toFixed(1)).join(',')).join(' ');
    const lastSeg = n > 1 ? `<line x1="${pts[n - 2][0].toFixed(1)}" y1="${pts[n - 2][1].toFixed(1)}" x2="${pts[n - 1][0].toFixed(1)}" y2="${pts[n - 1][1].toFixed(1)}" stroke="${s.color}" stroke-width="${w}" stroke-dasharray="4 3"/>` : '';   // the current period is not finished: dashed
    const dots = pts.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === sel ? 4.2 : 2.8}" fill="${bs[i].current ? '#00175f' : s.color}" stroke="${s.color}" stroke-width="1.6"/>`).join('');
    return `<g>${n > 2 ? `<polyline points="${solid}" fill="none" stroke="${s.color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>` : ''}${lastSeg}${dots}</g>`;
  }).join('');

  const b = bs[sel], empty = SERIES.every((s) => bs.every((x) => !x[s.k]));
  const read = SERIES.map((s) => `<div class="kv" style="${hidden.has(s.k) ? 'opacity:.45' : ''}"><span><i class="tdot" style="background:${s.color}"></i>${s.name}</span><b dir="ltr" style="${s.k === 'net' ? `font-size:1.1rem;color:${b.net < 0 ? 'var(--red)' : 'var(--ok)'}` : ''}">${s.k === 'expenses' && b.expenses ? '−' : ''}${money(b[s.k])}</b></div>`).join('');
  return `
    <div class="thead">
      <div class="grp" style="margin:0">حركة المحل</div>
      <button class="tv" data-tv="1" title="تفاصيل قيمة المحل"><span>قيمة المحل</span><b>${grouped(storeValueCents)}</b><small>${esc(currency)}</small></button>
    </div>
    <div class="tunits">${UNITS.map(([u, l]) => `<button class="btn ${st.unit === u ? 'gold' : ''}" data-tu="${u}">${l}</button>`).join('')}</div>
    <div class="tchips">${SERIES.map((s) => `<button class="tchip ${hidden.has(s.k) ? 'off' : ''}" data-ts="${s.k}"><i class="tdot" style="background:${s.color}"></i>${s.name}</button>`).join('')}</div>
    <div style="direction:ltr"><svg class="trend" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="حركة المحل">${grid}${guide}${lines}${xl}</svg></div>
    <div class="muted" style="font-size:.8rem;margin:2px 4px">${empty ? 'لا حركة في هذه الفترة.<br>' : ''}المس المبيان لقراءة أي فترة<br>* الفترة الحالية لم تنتهِ بعد (الخط المتقطع)</div>
    <div class="grp" style="margin:6px 0 2px">${esc(b.label)}${b.current ? ' · الفترة الحالية' : ''} <span class="muted" style="font-weight:400">(${esc(currency)})</span></div>
    ${read}
    ${b.estimated ? `<div class="muted" style="font-size:.78rem;margin-top:4px">صافي الربح يشمل ربحاً تقديرياً من بيع سريع غير مفصّل: ${money(b.estimated)}</div>` : ''}`;
}
