// Spoken numbers and spoken commands (Darija, Arabic, French). Pure: no screen, no microphone.
import { normText } from './voice-match.js';
const words = (s) => Object.fromEntries(s.split(' ').map((x) => x.split(':')).map(([w, n]) => [w, Number(n)]));
const U = words('واحد:1 وحده:1 جوج:2 زوج:2 اثنين:2 اتنين:2 ثلاثه:3 تلاته:3 اربعه:4 ربعه:4 خمسه:5 سته:6 سبعه:7 ثمانيه:8 تمنيه:8 تسعه:9 un:1 une:1 deux:2 trois:3 quatre:4 cinq:5 six:6 sept:7 huit:8 neuf:9');
const T = words('عشره:10 احداش:11 طناش:12 تلطاش:13 ربعطاش:14 خمسطاش:15 سطاش:16 سبعطاش:17 تمنطاش:18 تسعطاش:19 عشرين:20 ثلاثين:30 تلاتين:30 اربعين:40 ربعين:40 خمسين:50 ستين:60 سبعين:70 ثمانين:80 تمانين:80 تسعين:90 dix:10 onze:11 douze:12 treize:13 quatorze:14 quinze:15 seize:16 vingt:20 vingts:20 trente:30 quarante:40 cinquante:50 soixante:60');
const H = words('ميه:100 مايه:100 مئه:100 ميتين:200 مئتين:200 تلتميه:300 ربعميه:400 خمسميه:500 cent:100 cents:100');
const BIG = words('الف:1000 الفين:2000 mille:1000');

function read(w, i) {                       // the longest number starting at word i: { v, n } (n = words used) or null
  let total = 0, part = 0, j = i, last = null;
  for (; j < w.length; j++) {
    let x = w[j], joined = false;
    if ((x === 'و' || x === 'et') && last) { x = w[j + 1] || ''; joined = true; }
    else if (x.startsWith('و') && last && x !== 'وحده' && x !== 'واحد') { x = x.slice(1); joined = true; }
    const kind = x in U ? 'u' : x in T ? 't' : x in H ? 'h' : x in BIG ? 'b' : null;
    const v = U[x] ?? T[x] ?? H[x] ?? BIG[x];
    const ok = !kind ? false : !last ? true
      : kind === 'b' ? last !== 'b'
      : kind === 'h' ? (x === 'cent' || x === 'cents' ? last === 'u' : joined && last === 'b')
      : last === 'b' || last === 'h' ? true
      : last === 'u' ? (kind === 't' && v >= 20 && joined) || (v === 20 && part % 100 === 4)   // خمسة وعشرين · quatre vingt
      : last === 't' ? (part % 100 >= 20 && (kind === 'u' || (part % 100 >= 60 && v < 20))) || (part % 100 === 10 && kind === 'u' && v >= 7) : false;
    if (!ok) break;
    if (kind === 'b') { total += v >= 2000 || !part ? v : part * v; part = 0; }
    else if (kind === 'h' && (x === 'cent' || x === 'cents') && part) part *= 100;
    else if (v === 20 && last === 'u' && part % 100 === 4) part += 76;
    else part += v;
    last = kind; if (joined && w[j] !== x && (w[j] === 'و' || w[j] === 'et')) j++;
  }
  return j > i ? { v: total + part, n: j - i } : null;
}

// compound numbers become digits anywhere; a single "عشرين" / "vingt" only at the start (it is then the quantity)
export function joinNumbers(text) {
  const raw = String(text ?? '').trim().split(/\s+/), w = raw.map(normText), out = [];
  for (let i = 0; i < raw.length;) {
    const r = read(w, i);
    if (r && (r.n > 1 || (i === 0 && !(w[0] in U) && raw.length > 1))) {
      let v = r.v, n = r.n; if (w[i + n] === 'ونص' || w[i + n] === 'ونصف') { v += 0.5; n++; }
      out.push(String(v)); i += n;
    } else out.push(raw[i++]);
  }
  return out.join(' ');
}
export function numberOf(text) {
  const w = normText(text).split(' '), r = read(w, 0);
  return r && r.n === w.length ? String(r.v) : null;
}

export function parseCommand(text, quantityOf) {
  const t = normText(text);
  if (/^(تراجع|الغي|annuler|annule)$/.test(t)) return { cmd: 'undo' };
  if (/^(احذف|امسح|حيد|supprime|supprimer)( (الاخير|اخر واحد|le dernier))?$/.test(t)) return { cmd: 'delete' };
  const m = t.match(/^(الكميه|كميه|quantite|quantité) (.+)$/);
  const q = m && quantityOf(String(text).trim().split(/\s+/).slice(1).join(' '));
  return q ? { cmd: 'qty', qty: q } : null;
}

// history = the voice/manual additions of this screen: { line, prev } (prev = quantity before, null = new line)
export function runCommand(c, cart, history) {
  const alive = () => { while (history.length && !cart.includes(history.at(-1).line)) history.pop(); return history.at(-1); };
  const drop = (l) => cart.splice(cart.indexOf(l), 1);
  if (c.cmd === 'undo') { const h = alive(); if (!h) return null; history.pop(); if (h.prev === null) drop(h.line); else h.line.qty = h.prev; return `تراجع: ${h.line.name}`; }
  const line = c.cmd === 'qty' ? alive()?.line ?? cart.filter((l) => l.kind === 'product').at(-1) : cart.filter((l) => l.kind === 'product').at(-1);
  if (!line) return null;
  if (c.cmd === 'delete') { drop(line); return `حُذف: ${line.name}`; }
  line.qty = c.qty; return `${line.name}: الكمية ${c.qty}`;
}
