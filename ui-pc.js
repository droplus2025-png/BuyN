import { parseCommand, runCommand } from './voice-cmd.js';
import { spokenQty } from './voice-match.js';
import { signal } from './voice-ui.js';
import { switchHtml, bindSwitch } from './ui-stores.js';
import { scoped } from './stores.js';
// PC screen (touch all-in-one, no keyboard): the HOME screen is the sale screen.
//   top bar : logo + shop name (right) · 123⇄abc · system keyboard · notice · date (left)
//   right   : fixed menu · centre : display + 3 modes + keypad · left : panel that follows the mode
// Modes: calc (ordinary calculator) · quick (14+3×5+8 = lines, then pay) · inv (type a code, tap a result).
// The category digit is never shown: a code is just a number to the seller.
import { bindMic, voiceSupported } from './voice-ui.js';
import { $, esc, toast, errText, openModal, confirmBox, showStrip, money, price4, qtyStr, priceShort, payWindow, afterSale, holdCart, heldLabel, pickHeld } from './ui-core.js';
import { openExternal } from './ui-external.js';
import { money as M } from './index.js';
import { beep } from './beep.js';
import { parseExpr, termsToLines, evaluateArithmetic } from './calc.js';

const MENU = [['home', 'الرئيسية'], ['invoices', 'فواتير'], ['purchase', 'شراء'], ['expenses', 'مصاريف'], ['debts', 'ديون'],
  ['returns', 'مرتجعات'], ['stock', 'المخزون'], ['cash', 'الصندوق'], ['craftsmen', 'الحرفيين'], ['admin', 'الاعدادات و التقارير'], ['logout', 'خروج']];
const GO = { invoices: ['invoices'], purchase: ['purchase'], expenses: ['expenses'], debts: ['debtshub'],
  returns: ['returnshub'], stock: ['stock'], cash: ['cash'], craftsmen: ['craftsmen'], admin: ['admin'] };
const LETTERS = { latin: ['abcde', 'fghijkl', 'mnopqrs', 'tvwxyz'], ar: ['ضصثقفغعهخح', 'شسيبلاتنمك', 'ئءؤرلاىةوز', 'ظطذدجچ'] };
// digit keys + frequent keys double size: x + = and pay take two cells
const NUM = [['1', 1, 1], ['2', 2, 1], ['3', 3, 1], ['⌫', 4, 1, 1, 1, 'fn'], ['C', 5, 1, 1, 1, 'fn'], ['4', 1, 2], ['5', 2, 2], ['6', 3, 2], ['×', 4, 2, 1, 2, 'op big'], ['+', 5, 2, 1, 2, 'op big'],
  ['7', 1, 3], ['8', 2, 3], ['9', 3, 3], ['.', 1, 4], ['0', 2, 4], ['%', 3, 4, 1, 1, 'op'], ['−', 4, 4, 1, 1, 'op'], ['÷', 5, 4, 1, 1, 'op']];


export const menuOf = (n, p = {}) => ({ home: 'home', sale: 'home', calc: 'home', soon: 'home', invoices: 'invoices', purchase: 'purchase', expenses: 'expenses', cash: 'cash', stock: 'stock', craftsmen: 'craftsmen', admin: 'admin' }[n]
  || (n === 'debts' || n === 'debtshub' ? 'debts' : n === 'return' || n === 'returnshub' ? 'returns' : 'home'));

// The blue top bar and the blue right menu stay on screen for EVERY screen on the computer; only #work changes.
export function ensureShell(app, active) {
  document.body.classList.add('pcmode');
  if (!$('.pc')) {
    const d = new Date().toLocaleDateString('ar-MA-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#app').innerHTML = `<div class="pc"><div class="pc-top"><div class="brand"><img src="logo.png" alt=""><b></b></div>
      <button class="tb salebtn" id="kbm">123⇄abc</button><button class="tb salebtn" id="sysk" title="لوحة مفاتيح النظام">⌨</button><div class="note" id="note"></div><div class="date">${esc(d)}</div></div>
      <div class="pc-body"><nav class="pc-menu">${MENU.filter(([id]) => id !== 'admin' || app.session?.role === 'owner').map(([id, t]) => `<button data-id="${id}">${t}</button>`).join('')}</nav><div id="work"></div></div></div>`;
    document.querySelectorAll('.pc-menu button').forEach((b) => b.addEventListener('click', () => (b.dataset.id === 'home' ? app.go('home') : b.dataset.id === 'logout' ? app.logout() : app.go(...GO[b.dataset.id]))));
  }
  $('.brand b').textContent = app.cfg?.store_name || '';
  document.querySelector('.pc-top [data-switch]')?.remove();
  document.querySelector('.pc-top .date').insertAdjacentHTML('beforebegin', switchHtml(app));
  bindSwitch();
  document.querySelectorAll('.pc-menu button').forEach((b) => b.classList.toggle('on', b.dataset.id === active));
  document.querySelectorAll('.salebtn').forEach((b) => { b.style.visibility = active === 'home' ? 'visible' : 'hidden'; });
  if (active !== 'home') { $('#note').textContent = ''; $('#note').className = 'note'; }
  return $('#work');
}

function evalCalc(src) { return evaluateArithmetic(src); }

export async function renderPc(app) {
  const eng = app.engine, cur = String(app.cfg?.currency || '').toLowerCase();
  const work = ensureShell(app, 'home');
  const S = (app.pc ||= { mode: localStorage.getItem(scoped('buyn_mode')) || 'calc', expr: '', lines: [], cart: [], query: '', kb: 'num' });
  let { mode, expr, lines, cart, query, kb } = S, rows = [], typing = false, busy = false, pending = 0, voiceHeard = [], voiceQty = 1, voiceT0 = 0, voiceFromUndo = false;
  const vq = [];   // open microphone: phrases the program was NOT sure about, waiting for the seller
  const stat = (kind, extra = {}) => eng.products.voiceStat({ lang: app.cfg?.voice_lang || 'ar-MA', kind, ...extra }).catch(() => {});   // counters never slow or break a sale
  work.innerHTML = `<div class="pc-sale"><main class="pc-center"><div class="sbox"><input id="disp" class="disp" dir="ltr" readonly inputmode="none" autocomplete="off">${app.cfg?.voice_search !== false && voiceSupported() ? '<button id="micpc" class="micpc mic-in" title="بحث صوتي">🎤</button>' : ''}</div>
        <div class="modes"><button data-m="inv">بيع بالفاتورة</button><button data-m="quick">بيع سريع</button><button data-m="calc">آلة حاسبة</button></div>
        <div class="keys" id="keys" dir="ltr"></div></main><aside class="pc-left" id="left"></aside></div>`;
  const disp = $('#disp'), keys = $('#keys'), left = $('#left');
  const safe = (fn, dflt = 0) => { try { return fn(); } catch { return dflt; } };
  const lineTotal = (l) => safe(() => M.lineCents(M.parseQty(l.qty || 0), M.parsePrice(l.price || 0)));
  const sum = (a) => a.reduce((s, l) => s + lineTotal(l), 0);
  const total = () => (mode === 'quick' ? sum(lines) : sum(cart));
  const text = () => (mode === 'inv' ? query : expr);

  function paintKeys() {
    if (kb !== 'num' && mode === 'inv') {
      const rowsK = LETTERS[kb === 'ar' ? 'ar' : 'latin'];
      keys.className = 'keys abc';
      keys.innerHTML = rowsK.map((r) => `<div class="kr" ${kb === 'ar' ? 'dir="rtl"' : ''}>${[...r].map((c) => `<button data-k="${c}">${c}</button>`).join('')}</div>`).join('')
        + `<div class="kr"><button data-k=" " class="wide">مسافة</button><button data-k="⌫" class="fn">⌫</button><button data-k="C" class="fn">C</button></div>`;
      return;
    }
    keys.className = 'keys num';
    const cell = ([k, c, r, cs = 1, rs = 1, cls = ''], off) => `<button data-k="${k}" class="${cls}" ${off ? 'disabled' : ''} style="grid-column:${c}/span ${cs};grid-row:${r}/span ${rs}">${k}</button>`;
    const inv = mode === 'inv';
    const ops = new Set(['+', '−', '÷', '%']);
    const eq = mode === 'inv' ? 'إضافة' : '=';
    keys.innerHTML = NUM.map((k) => cell(k, inv && (ops.has(k[0]) || (k[0] === '.')))).join('')
      + `<button data-k="=" class="eq" style="grid-column:1/span ${mode === 'calc' ? 5 : 3};grid-row:5">${eq}</button>`
      + (mode === 'calc' ? '' : `<button data-k="pay" class="pay" style="grid-column:4/span 2;grid-row:5">دفع</button>`);
  }
  function paintLeft() {
    if (mode === 'calc') { left.innerHTML = ''; return; }
    if (mode === 'quick') {
      const T = total();
      left.innerHTML = `<div class="info"><div><span>الاجمالي</span><b>${money(T)}</b></div><div><span>الباقي</span><b>0</b></div></div>
        <div class="tbl"><div class="th"><span>منتج</span><span>سعر</span><span>كمية</span></div>${lines.map((l, i) => `<button class="tr" data-i="${i}"><span>${esc(l.name)}</span><span>${esc(l.price)}</span><span>${esc(l.qty)}</span></button>`).join('') || '<div class="muted">اكتب مثل 3+56×7+8 ثم =</div>'}</div>`;
      return;
    }
    const vbar = voiceHeard.length ? `<div class="muted s-heard">🎤 ${voiceQty > 1 ? esc(voiceQty) + ' × ' : ''}«${esc(voiceHeard[0].t)}»${vq.length > 1 ? ` · (+${vq.length - 1} بالانتظار)` : ''} <button class="btn" id="vskip" style="padding:2px 10px">تخطّي</button></div>`
      : vq.length ? `<button class="btn" id="pendgo" style="width:100%;margin:4px 0">🎤 ${vq.length} بالانتظار — اضغط للمراجعة</button>` : '';
    const list = query ? `${vbar}<div class="res-list">${rows.map((p) => `<button class="res ${p.sku === query ? 'exact' : ''}" data-id="${p.id}"><span><b>${p.sku}</b>- ${esc(p.name)}</span><span>${priceShort(p.sale_price)}${esc(cur)}</span><span>A${priceShort(p.purchase_price)} Q${qtyStr(p.qty) || 0}</span></button>`).join('') || '<div class="muted">لا نتائج</div>'}</div>`
      : `${vbar}<div class="tbl"><div class="th"><span>منتج</span><span>سعر</span><span>كمية</span></div>${cart.map((l, i) => `<button class="tr" data-i="${i}"><span>${l.sku ? `<b>${l.sku}</b>- ` : '＋ '}${esc(l.name)}</span><span>${esc(l.price)}</span><span>${esc(l.qty)}</span></button>`).join('')}</div>`;
    left.innerHTML = `<div class="info"><div><span>الاجمالي</span><b>${money(total())}</b></div></div><div class="holdrow"><button id="holdb" ${cart.length ? '' : 'disabled'}>⏸ تعليق</button><button id="recallb">⏯ المعلّقة</button></div><button class="ext" id="ext">منتج خارج المخزون +</button>${list}`;
    heldLabel(app).then((h) => { const b = $('#recallb'); if (b) { b.textContent = h.text; b.disabled = !h.n; } });
  }

  // ---- the program knows the next step: the key to press next pulses, and the notice says why
  function hint() {
    if (mode === 'calc') return expr ? ['اضغط = لإظهار النتيجة', '='] : ['اكتب العملية الحسابية', null];
    if (mode === 'quick') {
      if (expr) return ['اضغط = لتحويل العملية إلى أسطر', '='];
      if (lines.length) return ['راجع الأسطر ثم اضغط دفع', 'pay'];
      return [pending ? `⏳ ${pending} فواتير سريعة بانتظار التفاصيل — المس هنا` : 'اكتب مثل 3+56×7+8 ثم =', null];
    }
    if (query) {
      if (rows.length === 1) return ['اضغط إضافة، أو المس المنتج', '='];
      if (rows.length > 1) return ['اختر المنتج من القائمة', '.res'];
      return ['لا نتيجة — جرّب اسم المنتج بالحروف، أو منتج خارج المخزون', kb === 'num' ? '#kbm' : '#ext'];
    }
    return cart.length ? ['أضف منتجاً آخر بكتابة كوده، أو اضغط دفع', 'pay'] : ['اكتب كود المنتج، أو abc لاسمه', null];
  }
  function applyHint() {
    document.querySelectorAll('.next').forEach((x) => x.classList.remove('next'));
    const [text, target] = hint(), note = $('#note');
    note.textContent = text; note.className = `note ${mode === 'quick' && pending && !expr && !lines.length ? 'link' : ''}`;
    const el = target && (target[0] === '.' || target[0] === '#' ? document.querySelector(target) : keys.querySelector(`[data-k="${target}"]`));
    if (el && !el.disabled) el.classList.add('next');
  }
  const refreshPending = () => eng.reports.pendingQuickSales().then((r) => { pending = r.count; applyHint(); }).catch(() => {});
  $('#note').onclick = () => { if ($('#note').classList.contains('link')) app.go('invoices', { filter: 'pending' }); };
  function paint() {
    Object.assign(S, { mode, expr, lines, cart, query, kb }); try { localStorage.setItem(scoped('buyn_mode'), mode); } catch { /* private mode */ }
    if (!typing) { disp.value = text() || '0'; disp.scrollLeft = disp.scrollWidth; }
    disp.classList.toggle('empty', !text());
    document.querySelectorAll('.modes button[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
    const mic = $('#micpc'); if (mic) mic.style.visibility = mode === 'inv' ? 'visible' : 'hidden';
    $('#kbm').classList.toggle('on', kb !== 'num'); $('#kbm').disabled = mode !== 'inv';
    paintKeys(); paintLeft(); applyHint();
  }
  async function load() { if (mode === 'inv' && query && !voiceHeard.length) rows = await eng.products.search(query, 40).catch(() => []); paintLeft(); applyHint(); }

  // ---- keys
  function press(k) {
    voiceHeard = [];                                              // typing again = normal search
    if (k === 'pay') return pay();
    if (k === '⌫') { if (mode === 'inv') query = query.slice(0, -1); else expr = expr.slice(0, -1); }
    else if (k === 'C') { expr = ''; query = ''; if (mode === 'quick') lines = []; }
    else if (k === '=') return enter();
    else if (mode === 'inv') { if (k === '×') return setQty(); query += k; }
    else {
      const ch = k === '−' ? '−' : k, last = expr.slice(-1);
      if (/[×+−÷]/.test(ch)) { if (!expr) return; expr = /[×+−÷]/.test(last) ? expr.slice(0, -1) + ch : expr + ch; }
      else expr += ch;
    }
    paint(); load();
  }
  keys.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) { if (app.cfg?.sale_beep !== false) beep(b.dataset.k === 'pay'); press(b.dataset.k); } });
  function enter() {
    if (mode === 'calc') { const v = evalCalc(expr); if (v !== null) expr = String(v); return paint(); }
    if (mode === 'quick') {
      const r = parseExpr(expr.replace(/−/g, '-'));
      if (r.error) return toast('العملية غير صحيحة', true, 1500);
      lines.push(...termsToLines(r.terms, [], lines.length + 1)); expr = ''; return paint();
    }
    const hit = rows.find((p) => p.sku === query) || (rows.length === 1 ? rows[0] : null);
    if (hit) addProduct(hit); else toast('لا نتائج', true, 1200);
  }
  function addProduct(p, q) {
    if (q == null) q = voiceHeard.length ? voiceQty : 1;
    let next = false;
    if (voiceHeard.length) {
      next = true; vq.shift();
      eng.products.voiceLearn(voiceHeard, p.id).catch(() => {});                                               // a correction is remembered
      stat(voiceFromUndo ? 'pickU' : 'pick', { rank: rows.findIndex((r) => r.id === p.id) + 1, ms: performance.now() - voiceT0 }); voiceHeard = [];
    }
    const ex = cart.find((l) => l.productId === p.id);
    const history = (S.history ||= []); history.push({ line: ex, prev: ex ? ex.qty : null });
    if (ex) ex.qty = String(Math.round(((Number(ex.qty) || 0) + Number(q)) * 1000) / 1000); else cart.push({ kind: 'product', productId: p.id, sku: p.sku, name: p.name, qty: String(q), price: price4(p.sale_price) });
    history.at(-1).line ||= cart.at(-1);
    query = ''; rows = []; paint();
    if (next && vq.length) showPending();                                       // the next waiting phrase
  }
  function showPending() {
    const it = vq[0]; if (!it) { query = ''; rows = []; voiceHeard = []; return paint(); }
    rows = it.rows; query = it.query; voiceHeard = it.alts; voiceQty = it.qty; voiceT0 = it.t0; voiceFromUndo = !!it.undo; paint();
  }
  function setQty() {   // the key × in invoice mode: quantity of the last line
    const l = cart[cart.length - 1]; if (!l) return toast('أضف منتجاً أولاً', true, 1200);
    openModal({ title: `الكمية · ${l.name}`, html: `<input id="q" class="inp" inputmode="decimal" value="${esc(l.qty)}">`, buttons: [{ label: 'إلغاء' }, { label: 'حفظ', cls: 'gold', onClick: (c, m) => { l.qty = m.querySelector('#q').value.replace(',', '.') || l.qty; paint(); } }], onOpen: (m) => { const f = m.querySelector('#q'); f.focus(); f.select(); } });
  }
  keys.addEventListener('click', (e) => { const b = e.target.closest('.abc button'); if (b) { /* letters go through press() */ } });

  // ---- modes, keyboard, menu
  document.querySelectorAll('.modes button[data-m]').forEach((b) => b.addEventListener('click', async () => {
    const m = b.dataset.m; if (m === mode) return;
    if ((lines.length || cart.length) && !(await confirmBox('فاتورة غير مدفوعة', 'تغيير الوضع يمسحها؟', 'مسح', 'بقاء'))) return;
    mode = m; expr = ''; query = ''; lines = []; cart = []; rows = []; kb = 'num'; paint();
  }));
  // voice search: confident -> added at once (with undo); otherwise the guesses wait in a queue, one click picks.
  // Open microphone: every phrase is one product; the seller keeps talking and checks the screen lightly afterwards.
  bindMic($('#micpc'), async (alts, t0 = performance.now()) => {
    if (mode !== 'inv') return;
    const heard = (alts[0]?.t || '').trim();
    const hd = heard.replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)); if (/^\d+$/.test(hd)) { query = hd; voiceHeard = []; paint(); return load(); }
    const c = parseCommand(heard, spokenQty);
    if (c) { const done = runCommand(c, cart, (S.history ||= [])); signal(!!done); if (done) paint(); return toast(done || 'لا يوجد سطر', !done, 1800); }
    let r; try { r = await eng.products.voice(alts, 8); } catch { r = { items: [] }; }
    if (!r.items.length) { stat('none'); return toast(`لا نتيجة لـ «${heard}»`, true, 2200); }
    const item = { rows: r.items.map((x) => x.product), alts: r.alts, qty: Number(r.qty) || 1, t0, query: r.alts[0]?.t || heard };
    if (r.confident) {
      const p = item.rows[0], had = cart.find((l) => l.productId === p.id), prevQty = had?.qty, shown = voiceHeard.length;
      voiceHeard = [];                                                                          // a confident phrase is not a correction of the waiting one
      addProduct(p, item.qty); stat('auto', { ms: performance.now() - t0 });
      if (shown && vq.length) showPending();
      showStrip({ ms: 4500, html: `🎤 أُضيف: ${item.qty > 1 ? `${esc(item.qty)} × ` : ''}<b>${esc(p.name)}</b>`, actions: [{ label: '↩ تراجع', cls: 'gold', onClick: () => {
        if (had) had.qty = prevQty; else cart.splice(cart.findIndex((l) => l.productId === p.id), 1);
        stat('undo'); vq.unshift({ ...item, undo: true }); showPending();
      } }] });
      return;
    }
    stat('listed'); vq.push(item);
    if (voiceHeard.length) paint(); else showPending();
  }, () => app.cfg?.voice_lang, () => app.cfg?.voice_open !== false);
  $('#kbm').onclick = () => { kb = kb === 'num' ? (app.cfg?.letters_layout === 'ar' ? 'ar' : 'latin') : 'num'; paint(); };
  $('#sysk').onclick = () => { typing = !typing; disp.readOnly = !typing; disp.inputMode = typing ? 'text' : 'none'; if (typing) { disp.value = text(); disp.focus(); } else { disp.blur(); paint(); } };
  disp.addEventListener('input', () => { voiceHeard = []; if (mode === 'inv') query = disp.value.trim(); else expr = disp.value; paintLeft(); load(); });
  left.addEventListener('click', (e) => {
    if (e.target.closest('#pendgo')) return showPending();
    if (e.target.closest('#vskip')) { vq.shift(); return showPending(); }
    const r = e.target.closest('.res'); if (r) return addProduct(rows.find((p) => p.id === r.dataset.id));
    if (e.target.id === 'holdb') { if (cart.length) holdCart(app, cart, total()).then((ok) => { if (ok) { cart = []; query = ''; rows = []; paint(); } }); return; }
    if (e.target.id === 'recallb') {
      if (cart.length) return toast('علّق الفاتورة الحالية أو أفرغها أولاً', true, 3000);
      return pickHeld(app).then((lines) => { if (lines?.length) cart = lines; paint(); });
    }
    if (e.target.id === 'ext') return openExternal(app, (v) => { cart.push({ kind: 'ext', name: v.name, qty: v.qty, price: v.price, cost: v.cost }); paint(); });
    const t = e.target.closest('.tr'); if (!t) return; const i = Number(t.dataset.i);
    if (mode === 'quick') { const l = lines[i]; [l.price, l.qty] = [l.qty, l.price]; paint(); }                       // tap = swap price / quantity
    else openModal({ title: cart[i].name, html: `<div class="lbl">السعر</div><input id="p" class="inp" inputmode="decimal" value="${esc(cart[i].price)}"><div class="lbl">الكمية</div><input id="q" class="inp" inputmode="decimal" value="${esc(cart[i].qty)}">`,
      buttons: [{ label: 'حذف', cls: 'danger', onClick: () => { cart.splice(i, 1); paint(); } }, { label: 'حفظ', cls: 'gold', onClick: (c, m) => { cart[i].price = m.querySelector('#p').value.replace(',', '.'); cart[i].qty = m.querySelector('#q').value.replace(',', '.'); paint(); } }] });
  });

  // ---- pay: the same window as every sale screen (ui-core.js). Quick sale: paid in full (no debt).
  async function pay() {
    if (busy || total() <= 0) return;
    const w = await payWindow(app, { total: total() });
    if (!w) return;
    busy = true;
    try {
      if (mode === 'quick') {
        const r = await eng.calcSale({ lines, customer: w.customer, paid: w.paid });
        showStrip({ ms: 6000, html: `✔ ${esc(r.invoice.invoice_no)} · <b>${money(r.invoice.total)}</b>`, actions: [{ label: 'التفاصيل', cls: 'gold', onClick: () => { document.body.classList.remove('pcmode'); app.go('invoices', { open: r.invoice.id }); } }] });
        lines = []; refreshPending();
        afterSale(app, r, w.act);
      } else await payInvoice(w);
    } catch (e) { toast(errText(e), true, 3500); }
    busy = false; paint();
  }
  async function payInvoice(w, below = false) {
    const input = { paid: w.paid, allowBelowCost: below, lines: cart.map((l) => (l.kind === 'product' ? { productId: l.productId, qty: l.qty, price: l.price } : { external: { name: l.name, cost: l.cost, price: l.price, qty: l.qty } })) };
    if (w.customer) input.customer = w.customer;
    try {
      const r = await eng.sale(input);
      showStrip({ ms: 5000, html: `✔ ${esc(r.invoice.invoice_no)} · <b>${money(r.invoice.total)}</b>` }); cart = [];
      afterSale(app, r, w.act);
    } catch (e) {
      if (e.code === 'BELOW_COST' && await confirmBox('بيع بأقل من التكلفة', `${e.details.items.map((i) => i.name).join('، ')} — هل تريد المتابعة؟`)) return payInvoice(w, true);
      throw e;
    }
  }
  paint(); refreshPending();
}
