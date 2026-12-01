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

const tokens = (s) => normText(s).split(' ').filter(Boolean);
function prepare(p) {
  const t = tokens(p.name);
  return { text: normText(p.name), toks: t.map((x) => ({ x, num: /^\d+$/.test(x), sk: skeleton(x) })), full: skeleton(p.name) };
}
function scoreAlt(heard, P) {
  const text = normText(heard); if (!text) return 0;
  if (text === P.text) return 1;
  let best = 0;
  if (text.length >= 2 && P.text.includes(text)) best = P.text.startsWith(text) ? 0.97 : 0.95;          // spelling already right
  const ht = tokens(heard).map((x) => ({ x, num: /^\d+$/.test(x), sk: skeleton(x) })).filter((t) => t.num || t.sk);
  if (ht.length) {
    const numHit = (h) => P.toks.reduce((b, t) => Math.max(b, t.x === h.x ? 1 : /^\d/.test(t.x) && t.x.startsWith(h.x) ? 0.85 : 0), 0);   // "6" fits "6x40"
    let sum = 0;
    for (const h of ht) {
      let b = 0;
      if (h.num) b = numHit(h); else for (const t of P.toks) if (!t.num) b = Math.max(b, sim(h.sk, t.sk));
      sum += b;
    }
    const extra = Math.max(0, P.toks.length - ht.length);
    best = Math.max(best, sum / ht.length - Math.min(0.12, extra * 0.04));                                // shorter exact names first
    const words = ht.filter((t) => !t.num), nums = ht.filter((t) => t.num);
    if (words.length) {                                                                                   // whole phrase against the whole name
      const letters = sim(words.map((t) => t.sk).join(''), P.full) - Math.min(0.12, extra * 0.02);
      const numScore = nums.length ? nums.reduce((a, h) => a + numHit(h), 0) / nums.length : 1;
      best = Math.max(best, nums.length ? 0.7 * letters + 0.3 * numScore : letters);
    }
  }
  return Math.min(best, 0.99);
}

// alts: [{ t: 'فيس', c: 0.8 }, ...]  products: stock rows  learned: { heardText: { sku: count } }
export function matchVoice(alts, products, learned = {}, limit = 5) {
  const list = (alts || []).map((a) => (typeof a === 'string' ? { t: a, c: 0.8 } : { t: a.t, c: a.c ?? 0.8 })).filter((a) => normText(a.t));
  if (!list.length) return { items: [], confident: false, heard: '' };
  const keys = list.map((a) => normText(a.t));
  const out = [];
  for (const p of products) {
    const P = prepare(p); let best = 0, agree = 0, learnedHit = 0;
    list.forEach((a, i) => {
      const s = scoreAlt(a.t, P) * (0.9 + 0.1 * Math.min(1, Math.max(0, a.c)));
      if (s > best) best = s;
      if (s >= 0.75) agree++;
      const n = learned[keys[i]]?.[p.sku]; if (n) learnedHit = Math.max(learnedHit, n);
    });
    let score = Math.min(0.99, best + Math.min(0.06, Math.max(0, agree - 1) * 0.03));
    if (learnedHit) score = 1 + Math.min(learnedHit, 20) / 100;                                           // remembered correction: first
    if (score >= 0.6) out.push({ product: p, score, learned: !!learnedHit });
  }
  out.sort((a, b) => b.score - a.score || a.product.name.length - b.product.name.length);
  const items = out.slice(0, limit), [a, b] = items;
  const confident = !!a && (a.learned ? !b || !b.learned || a.score - b.score >= 0.03 : a.score >= 0.93 && (!b || a.score - b.score >= 0.12));
  return { items, confident, heard: keys[0] };
}
