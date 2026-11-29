// Invoice number: 8 digits = last year digit + month + day + 3-digit daily sequence.
// Offline collisions are resolved by taking the next free 8-digit sequence.
export function dayParts(date, timeZone = 'Africa/Casablanca') {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const o = Object.fromEntries(f.formatToParts(date).map(p => [p.type, p.value]));
  return { year: o.year, month: o.month, day: o.day, hour: o.hour, minute: o.minute, key: `${o.year}-${o.month}-${o.day}` };
}
// next order number of the day, looking at the numbers already used (suffixes ignored)
export function nextInvoiceNo(existingNos, date, tz) {
  const d = dayParts(date, tz);
  const prefix = `${d.year.slice(-1)}${d.month}${d.day}`;
  let max = 0;
  for (const no of existingNos) {
    const base = String(no).split('-')[0];
    if (base.length === 8 && base.startsWith(prefix)) max = Math.max(max, Number(base.slice(5)));
  }
  if (max >= 999) throw new RangeError('Daily invoice limit reached (999)');
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}
export function uniqueInvoiceNo(existingNos, base) {
  const set = new Set(existingNos.map(String));
  if (!/^\d{8}$/.test(String(base))) throw new TypeError('Invoice number must contain exactly 8 digits');
  if (!set.has(String(base))) return String(base);
  const prefix = String(base).slice(0, 5);
  let seq = Number(String(base).slice(5));
  while (seq < 999) {
    const candidate = `${prefix}${String(++seq).padStart(3, '0')}`;
    if (!set.has(candidate)) return candidate;
  }
  throw new RangeError('Daily invoice limit reached (999)');
}
