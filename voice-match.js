import { joinNumbers, numberOf } from './voice-cmd.js';
// Voice search: what the browser heard (Arabic OR Latin spelling, several guesses) -> the nearest products of the stock.
// The dictionary IS the stock: every name is reduced to a consonant skeleton shared by Arabic and Latin spelling
// (فيس, بيس, هيس, فيكس and "Vis" all become close skeletons), then compared with a forgiving distance.
// A correction made by the user is remembered (heard text -> product): next time the product comes first, by itself.

const MARKS = /[\u064B-\u065F\u0670\u0640]/g;
export const normText = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(MARKS, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

const AR = { ب: 'B', پ: 'B', ت: 'T', ث: 'S', ج: 'J', ح: 'H', خ: 'H', د: 'D', ذ: 'D', ر: 'R', ز: 'Z', س: 'S', ش: 'X', ص: 'S', ض: 'D', ط: 'T', ظ: 'Z',
  غ: 'G', ف: 'F', ڤ: 'F', ق: 'K', ك: 'K', گ: 'G', چ: 'X', ل: 'L', م: 'M', ن: 'N', ه: 'H' };        // vowels (ا و ي ى) and ع ء are dropped
const LAT = { b: 'B', p: 'B', d: 'D', f: 'F', g: 'G', h: 'H', j: 'J', k: 'K', l: 'L', m: 'M', n: 'N', q: 'K', r: 'R', s: 'S', t: 'T', v: 'F', z: 'Z' };
const DIGRAPH = { sh: 'X', ch: 'X', ph: 'F', th: 'T', kh: 'H', gh: 'G', dh: 'D' };

export function skeleton(word) {
  const w = normText(word).replace(/\s/g, ''); let out = '';
  for (let i = 0; i < w.length; i++) {
    const two = w.slice(i, i + 2); let c;
    if (DIGRAPH[two]) { c = DIGRAPH[two]; i++; }
    else if (AR[w[i]]) c = AR[w[i]];
    else if (w[i] === 'c') c = /[eiy]/.test(w[i + 1] || '') ? 'S' : 'K';
    else if (w[i] === 'x') c = 'KS';
    else c = LAT[w[i]] || '';
    if (c && out.slice(-c.length) !== c) out += c;
  }
  return out;
}

// substitution costs between consonants that sound alike (or that speech engines mix up)
const GROUPS = [['B', 'F', 'H'], ['S', 'Z', 'X'], ['K', 'G'], ['T', 'D'], ['J', 'X'], ['M', 'N']];
const near = (a, b) => GROUPS.some((g) => g.includes(a) && g.includes(b));
const sub = (a, b) => (a === b ? 0 : near(a, b) ? 0.4 : 1);
const gap = (c) => (c === 'H' ? 0.4 : 0.6);
function dist(a, b) {
  const m = a.length, n = b.length; let prev = [0];
  for (let j = 1; j <= n; j++) prev[j] = prev[j - 1] + gap(b[j - 1]);
  for (let i = 1; i <= m; i++) {
    const cur = [prev[0] + gap(a[i - 1])];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + gap(a[i - 1]), cur[j - 1] + gap(b[j - 1]), prev[j - 1] + sub(a[i - 1], b[j - 1]));
    prev = cur;
  }
  return prev[n];
}
const sim = (a, b) => (!a || !b ? 0 : Math.max(0, 1 - dist(a, b) / Math.max(a.length, b.length)));

// units, spoken or written, compare as exact tokens ("30 كيلو" = "30kg")
const UNITS = { kg: 'kg', kilo: 'kg', kilos: 'kg', كيلو: 'kg', كيلوغرام: 'kg', كغ: 'kg', كلغ: 'kg', g: 'g', gr: 'g', gramme: 'g', grammes: 'g', غرام: 'g', غ: 'g',
  l: 'l', lt: 'l', litre: 'l', litres: 'l', لتر: 'l', m: 'm', metre: 'm', metres: 'm', متر: 'm', mm: 'mm', ملم: 'mm', cm: 'cm', سم: 'cm' };
// Arabic spoken numbers inside a name ("طيرفون العشرة" = terfon 10): they compare as the digits
const NUMW = { عشره: 10, احداش: 11, طناش: 12, ثلطاش: 13, ثلتاش: 13, تلطاش: 13, ربعطاش: 14, خمسطاش: 15, سطاش: 16, سبعطاش: 17, تمنطاش: 18, تسعطاش: 19,
  عشرين: 20, ثلاثين: 30, تلاتين: 30, اربعين: 40, ربعين: 40, خمسين: 50, ستين: 60, سبعين: 70, ثمانين: 80, تمانين: 80, تسعين: 90, ميه: 100, مايه: 100, مئه: 100,
  اثنين: 2, جوج: 2, ثلاثه: 3, تلاته: 3, اربعه: 4, ربعه: 4, خمسه: 5, سته: 6, سبعه: 7, ثمانيه: 8, تمنيه: 8, تسعه: 9 };
// Arabic words: the article "ال" and the plural "ات" are dropped on BOTH sides (heard words and stock words), so فيسات = فيس, الجوبيتر = جوبيتر
const stem = (x) => {
  if (!/[\u0600-\u06FF]/.test(x)) return x;
  let w = x; if (w.length > 4 && w.startsWith('ال')) w = w.slice(2);
  if (NUMW[w]) return w;
  if (w.length > 3 && w.endsWith('ات')) w = w.slice(0, -2);
  return w;
};
const mk = (x0) => { const x = stem(x0); return /^\d+$/.test(x) ? { x, num: true, sk: '' } : NUMW[x] ? { x: String(NUMW[x]), num: true, sk: '' } : UNITS[x] ? { x: UNITS[x], unit: true, sk: '' } : { x, sk: skeleton(x) }; };
const tokens = (s) => normText(s).replace(/(\d)(\p{L})/gu, '$1 $2').replace(/(\p{L})(\d)/gu, '$1 $2').split(' ').filter((x) => x && x !== 'x' && x !== '×').map(mk);
function prepareName(name) {
  const t = tokens(name);
  return { text: normText(name), toks: t, full: skeleton(t.filter((x) => !x.num && !x.unit).map((x) => x.x).join('')) };
}
// a product is known by its name AND by its synonyms (p.aliases): the best of them counts
const prepare = (p) => [prepareName(p.name), ...(p.aliases || []).map(prepareName)];

// "5 فيس 6" -> quantity 5 + "فيس 6": a leading number (digits or spoken: خمسة، cinq…) is ALWAYS the quantity
const WORDS = { واحد: 1, وحده: 1, جوج: 2, اثنين: 2, اتنين: 2, زوج: 2, ثلاثه: 3, تلاته: 3, ثلاث: 3, اربعه: 4, ربعه: 4, خمسه: 5, سته: 6, سبعه: 7, ثمانيه: 8, تمنيه: 8, تسعه: 9, عشره: 10,
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };
const ARDIGITS = '٠١٢٣٤٥٦٧٨٩';
const FILLERS = new Set(['عطيني', 'اعطيني', 'عطني', 'بغيت', 'زيد', 'زيدني', 'donne', 'donnez', 'ajoute', 'ajouter', 'veux']);
const FRACTION = { نص: 0.5, نصف: 0.5, demi: 0.5, ربع: 0.25 };
// after the quantity: "كيلو" / "متر" / "لتر" are only units of the quantity, never part of the name
function cleanRest(rest) {
  const w = rest.trim().split(/\s+/).filter(Boolean);
  while (w.length > 1 && (FILLERS.has(normText(w[0])) || UNITS[normText(w[0])])) w.shift();
  return w.join(' ');
}
export function parseSpoken(spoken) { return parseWords(joinNumbers(spoken)); }
function parseWords(text) {
  const t = String(text ?? '').replace(/[٠-٩]/g, (c) => ARDIGITS.indexOf(c)).replace(/(\d)[,،٫](\d)/g, '$1.$2').trim();
  const m = t.match(/^(\d+(?:\.\d{1,3})?)(?:\s+|$)(.*)$/s);
  let qty = null, rest = t;
  if (m) { qty = m[1]; rest = m[2]; }
  else {
    const ws = normText(t).split(' '), first = ws[0];
    if (WORDS[first] && ws.length > 1) { qty = String(WORDS[first]); rest = t.trim().split(/\s+/).slice(1).join(' '); }
    else if (FRACTION[first] && ws.length > 2 && UNITS[ws[1]]) { qty = String(FRACTION[first]); rest = t.trim().split(/\s+/).slice(1).join(' '); }   // "نص كيلو سيما" = 0.5
  }
  if (qty !== null && !(Number(qty) > 0 && Number(qty) <= 9999)) qty = null;
  return { qty, rest: cleanRest(rest) };
}
function scoreAlt(heard, P) {
  const text = normText(heard); if (!text) return 0;
  if (text === P.text) return 1;
  let best = 0;
  if (text.length >= 2 && P.text.includes(text)) best = P.text.startsWith(text) ? 0.97 : 0.95;          // spelling already right
  const ht = tokens(heard).filter((t) => t.num || t.unit || t.sk);
  if (ht.length) {
    const exact = (h) => (P.toks.some((t) => t.x === h.x && !!t.num === !!h.num) ? 1 : 0);
    let sum = 0;
    for (const h of ht) {
      let b = 0;
      if (h.num || h.unit) b = exact(h); else for (const t of P.toks) if (!t.num && !t.unit) b = Math.max(b, sim(h.sk, t.sk));
      sum += b;
    }
    const extra = Math.max(0, P.toks.length - ht.length);
    best = Math.max(best, sum / ht.length - Math.min(0.12, extra * 0.04));                                // shorter exact names first
    const words = ht.filter((t) => !t.num && !t.unit), rest = ht.filter((t) => t.num || t.unit);
    if (words.length) {                                                                                   // whole phrase against the whole name
      const letters = sim(words.map((t) => t.sk).join(''), P.full) - Math.min(0.12, extra * 0.02);
      const restScore = rest.length ? rest.reduce((a, h) => a + exact(h), 0) / rest.length : 1;
      best = Math.max(best, rest.length ? 0.7 * letters + 0.3 * restScore : letters);
    }
  }
  return Math.min(best, 0.99);
}

// alts: [{ t: 'فيس', c: 0.8 }, ...]  products: stock rows  learned: { heardText: { sku: count } }
// A remembered correction is also a synonym: what was heard BEFORE and is only *spelled* differently now (هيس / هيص / هِيس)
// still leads to the same product. Prepared once per learned dictionary (sku -> [{ n, P }]).
const LEARN_CACHE = new WeakMap();
function learnedBySku(learned) {
  let m = LEARN_CACHE.get(learned); if (m) return m;
  m = new Map();
  for (const [key, bySku] of Object.entries(learned)) {
    const P = prepareName(key);
    for (const [sku, n] of Object.entries(bySku || {})) { if (!m.has(sku)) m.set(sku, []); m.get(sku).push({ n, P }); }
  }
  LEARN_CACHE.set(learned, m); return m;
}
// auto-add thresholds, calibrated on a simulation of mis-heard names (30 products): 0.93/0.12 added 40% by itself, 0.85/0.07 adds ~64% with <1% wrong (and ↩ undo covers those).
// Field check: the owner's voice statistics (undo rate) say if it must be tightened.
const AUTO_SCORE = 0.85, AUTO_GAP = 0.07;
const NEAR_LEARNED = 0.85;                                                                              // how close a new hearing must be to a remembered one

export function matchVoice(alts, products, learned = {}, limit = 5) {
  const list = (alts || []).map((a) => (typeof a === 'string' ? { t: a, c: 0.8 } : { t: a.t, c: a.c ?? 0.8 })).filter((a) => normText(a.t));
  if (!list.length) return { items: [], confident: false, heard: '' };
  const keys = list.map((a) => normText(a.t));
  const out = [];
  for (const p of products) {
    const Ps = prepare(p), Ls = learnedBySku(learned).get(p.sku) || []; let best = 0, agree = 0, learnedHit = 0, nearHit = 0, exact = false;
    list.forEach((a, i) => {
      let s = 0;
      for (const P of Ps) { const v = scoreAlt(a.t, P); if (v === 1) exact = true; s = Math.max(s, v); }
      s *= 0.9 + 0.1 * Math.min(1, Math.max(0, a.c));
      if (s > best) best = s;
      if (s >= 0.75) agree++;
      const n = learned[keys[i]]?.[p.sku]; if (n) learnedHit = Math.max(learnedHit, n);
      else for (const L of Ls) if (scoreAlt(a.t, L.P) >= NEAR_LEARNED) nearHit = Math.max(nearHit, L.n);   // a close spelling of a remembered one
    });
    let score = Math.min(0.99, best + Math.min(0.06, Math.max(0, agree - 1) * 0.03));
    if (exact) score = Math.max(score, 0.995);                                                           // the heard words ARE the name or a synonym
    if (learnedHit) score = 1 + Math.min(learnedHit, 20) / 100;                                           // remembered correction: first
    else if (nearHit) score = Math.max(score, 0.985 + Math.min(nearHit, 10) / 1000);                      // close to a remembered one: right after
    if (score >= 0.6) out.push({ product: p, score, learned: !!(learnedHit || nearHit), exact });
  }
  out.sort((a, b) => b.score - a.score || a.product.name.length - b.product.name.length);
  const items = out.slice(0, limit), [a, b] = items;
  const confident = !!a && (a.learned ? !b || !b.learned || a.score - b.score >= 0.03
    : a.exact ? !b || !b.exact : a.score >= AUTO_SCORE && (!b || a.score - b.score >= AUTO_GAP));
  return { items, confident, heard: keys[0] };
}

// ---- synonyms of a product, typed / dictated / pasted:  "جبص - جبس - كبس"  or  "مسمار 5/6/7/8/9/10"
// separators: - , ، ; ؛ | and new lines.  "A 5/6/7" becomes A 5, A 6, A 7 (a pair like 1/2 or 3/4 stays a fraction).
const isFraction = (a, b) => a < b && [2, 4, 8, 16].includes(b);
function expandNumbers(s) {
  const m = s.match(/\d+°?(?:\s*\/\s*\d+°?)+/);
  if (!m) return [s];
  const nums = m[0].match(/\d+/g);
  if (nums.length === 2 && isFraction(Number(nums[0]), Number(nums[1]))) return [s];
  const head = s.slice(0, m.index).trim(), tail = s.slice(m.index + m[0].length).trim();
  return nums.map((n) => [head, n, tail].filter(Boolean).join(' '));
}
export function splitSynonyms(input, { max = 40 } = {}) {
  const raw = Array.isArray(input) ? input.join('\n') : String(input ?? '');
  const seen = new Set(), out = [];
  for (const part of raw.split(/[\n\r;,،؛|]+|\s*-\s*/)) {
    for (const w of expandNumbers(part.trim().replace(/\s+/g, ' '))) {
      const k = normText(w);
      if (k.length < 2 || w.length > 40 || seen.has(k)) continue;
      seen.add(k); out.push(w);
    }
  }
  return out.slice(0, max);
}

// a phrase that is ONLY a quantity ("خمسة", "12", "2,5 كيلو", "نص"), else null
export function spokenQty(text) {
  const t = String(text ?? '').replace(/[٠-٩]/g, (c) => ARDIGITS.indexOf(c)).replace(/(\d)[,،٫](\d)/g, '$1.$2');
  const w = t.trim().split(/\s+/).filter((x) => x && !UNITS[normText(x)]);
  if (w.length > 1) return numberOf(w.join(' '));
  if (w.length !== 1) return null;
  if (/^\d+(\.\d{1,3})?$/.test(w[0])) return Number(w[0]) > 0 && Number(w[0]) <= 9999 ? w[0] : null;
  const k = normText(w[0]), v = WORDS[k] ?? NUMW[k] ?? FRACTION[k];
  return v ? String(v) : null;
}

// Arabic letters -> an approximate Latin spelling (Maghreb style). Only a proposal: the user corrects it.
const LATIN = { ا: 'a', أ: 'a', إ: 'i', آ: 'a', ب: 'b', ت: 't', ث: 't', ج: 'j', ح: 'h', خ: 'kh', د: 'd', ذ: 'd', ر: 'r', ز: 'z', س: 's', ش: 'ch', ص: 's', ض: 'd', ط: 't', ظ: 'd', ع: 'a', غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', ة: 'a', و: 'o', ي: 'i', ى: 'a', ء: '', ئ: 'i', ؤ: 'o', پ: 'p', ڤ: 'v', گ: 'g' };
export const toLatin = (text) => String(text ?? '').replace(/[٠-٩]/g, (c) => ARDIGITS.indexOf(c)).replace(/[\u064B-\u065F\u0640]/g, '')
  .replace(/[\u0600-\u06FF]/g, (c) => LATIN[c] ?? '').replace(/\s+/g, ' ').trim();
export const hasArabic = (s) => /[\u0600-\u06FF]/.test(String(s ?? ''));
