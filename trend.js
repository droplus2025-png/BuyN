// Time buckets for the store chart: the last N days / weeks (Monday to Sunday) / months, in the shop's calendar.
// Pure functions: dates are handled as 'YYYY-MM-DD' strings so the time zone is applied only once (when an invoice is dated).
const DAY = 864e5;
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو', 'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر'];
const ms = (k) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const key = (t) => new Date(t).toISOString().slice(0, 10);
const monday = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;

// the bucket a calendar day belongs to = the first day of that bucket
export function bucketKey(unit, dayKey) {
  const t = ms(dayKey);
  if (unit === 'week') return key(monday(t));
  if (unit === 'month') return `${dayKey.slice(0, 7)}-01`;
  return dayKey;
}

// oldest -> newest; the last one is the current period (not finished yet)
export function buckets(unit, count, todayKey) {
  const t = ms(todayKey), out = [];
  for (let i = count - 1; i >= 0; i--) {
    let from, to;
    if (unit === 'week') { const s = monday(t) - 7 * i * DAY; from = key(s); to = key(s + 6 * DAY); }
    else if (unit === 'month') { const [y, m] = todayKey.split('-').map(Number); const s = Date.UTC(y, m - 1 - i, 1); from = key(s); to = key(new Date(s).setUTCMonth(new Date(s).getUTCMonth() + 1) - DAY); }
    else { from = to = key(t - i * DAY); }
    const [, m, d] = from.split('-').map(Number);
    out.push({ key: from, from, to, current: i === 0, label: unit === 'month' ? MONTHS[m - 1] : `${d}/${m}` });
  }
  return out;
}

// Is the line going up? Average of the LAST finished periods against the FIRST ones (the current period is unfinished: it is ignored,
// otherwise every line would seem to fall at the end of the day). values: oldest -> newest, in cents.
export function direction(values, current) {
  const done = values.filter((_, i) => !current[i]), h = Math.floor(done.length / 2);
  if (h < 1) return { dir: 'none', h: 0, pct: null };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const early = mean(done.slice(0, h)), late = mean(done.slice(-h)), scale = Math.max(Math.abs(early), Math.abs(late));
  if (scale === 0) return { dir: 'flat', h, pct: 0 };
  const rel = (late - early) / scale;
  return { dir: rel > 0.03 ? 'up' : rel < -0.03 ? 'down' : 'flat', h, pct: early > 0 ? Math.round(((late - early) / early) * 100) : null };
}
