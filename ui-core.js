// Small UI helpers: DOM, toast, top-aligned modal, Arabic error messages, header.
import { money as M } from './index.js';
import { validPhone } from './phone.js';
import { printText } from './print.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function mount(html) { const app = $('#work') || $('#app'); app.innerHTML = html; return app; }

export function toast(msg, bad = false, ms = 2200) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

const ERR = {
  BAD_CODE: 'كلمة المرور غير صحيحة', BAD_CURRENT_CODE: 'كلمة المرور الحالية غير صحيحة', WEAK_CODE: 'كلمة المرور قصيرة (4 أحرف على الأقل)', CODE_TAKEN: 'كلمة المرور مستعملة',
  PERMISSION_DENIED: 'غير مسموح لحسابك', BELOW_COST: 'بيع بأقل من التكلفة', CUSTOMER_REQUIRED: 'الاسم والهاتف إلزاميان عند الدين',
  HOLD_FULL: 'يوجد 3 فواتير معلّقة: استدعِ إحداها أو احذفها أولاً', HOLD_EMPTY: 'السلة فارغة', LOGIN_LOCKED: 'محاولات خاطئة كثيرة، انتظر دقيقة ثم أعد المحاولة', NAME_REQUIRED: 'الاسم مطلوب', TRADE_REQUIRED: 'الحرفة مطلوبة', DUPLICATE_PHONE: 'هذا الرقم موجود في القائمة', NOT_FOUND: 'غير موجود', PHONE_REQUIRED: 'رقم الهاتف مطلوب (6 أرقام على الأقل)', OVERPAYMENT: 'المبلغ أكبر من المستحق',
  UNKNOWN_PRODUCT: 'منتج غير معروف', EMPTY_CART: 'السلة فارغة', PRODUCT_EXISTS: 'هذا المنتج موجود', SKU_TAKEN: 'هذا الرقم مستعمل',
  BAD_NUMBER: 'رقم غير صالح', TOO_MANY_DECIMALS: 'عدد الخانات العشرية أكثر من المسموح', RETURN_EXCEEDS: 'الكمية أكبر من المباعة',
  STOCK_INSUFFICIENT: 'المخزون لا يكفي', NOT_SETUP: 'لم يتم إنشاء حساب المالك بعد', ALREADY_SETUP: 'حساب المالك موجود',
  CHECK_FAILED: 'خطأ في توازن الأرقام، لم تُحفظ العملية',
  BAD_BACKUP: 'ملف النسخة الاحتياطية غير صالح', BACKUP_CORRUPT: 'الملف تالف أو معدَّل يدوياً، ورُفض حمايةً للبيانات',
  DETAIL_TOTAL_MISMATCH: 'يجب توزيع المبلغ كاملاً على المنتجات', ALREADY_DETAILED: 'تمت إضافة تفاصيل هذه الفاتورة من قبل', HAS_RETURNS: 'لا يمكن تفصيل فاتورة تم إرجاعها',
  MAIN_DEVICE_ONLY: 'هذه العملية من الجهاز الرئيسي فقط',
  BAD_UNIT: 'وحدة الزمن غير معروفة', BAD_VOICE_LANG: 'لغة الميكروفون غير معروفة', BAD_TIMEZONE: 'المنطقة الزمنية غير معروفة', BAD_COUNTRY_CODE: 'مفتاح الدولة: أرقام فقط', BAD_CATEGORY: 'الصنف رقم واحد من 0 إلى 9', BAD_SKU: 'الكود = رقم الصنف + رقم المنتج (1، 2، 3…)',
  BAD_PARENT: 'هذه الفاتورة لا تقبل هذه العملية', CANNOT_ALLOCATE: 'تعذّر توزيع المبلغ على هذه الكميات', INVOICE_NOT_FOUND: 'الفاتورة غير موجودة',
};
export const errText = (e) => ERR[e?.code] || e?.message || 'حدث خطأ';

// modal in the top half of the screen. buttons: [{label, cls, onClick(close)}]; onClick returning false keeps it open
export function openModal({ title, html = '', buttons = [], tall = false, onOpen }) {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="sheet ${tall ? 'tall' : ''}">${title ? `<h3>${esc(title)}</h3>` : ''}<div class="mbody">${html}</div>
    <div class="row mbtns">${buttons.map((b, i) => (b.row2 ? '' : `<button class="btn ${b.cls || ''}" data-i="${i}" style="flex:1">${esc(b.label)}</button>`)).join('')}</div>
    ${buttons.some((b) => b.row2) ? `<div class="row mbtns2">${buttons.map((b, i) => (b.row2 ? `<button class="btn ${b.cls || ''}" data-i="${i}" style="flex:1">${esc(b.label)}</button>` : '')).join('')}</div>` : ''}</div>`;
  document.body.appendChild(m);
  const close = () => m.remove();
  m.querySelectorAll('.mbtns button, .mbtns2 button').forEach((btn) => btn.addEventListener('click', async () => {
    const r = await buttons[Number(btn.dataset.i)].onClick?.(close, m);
    if (r !== false) close();
  }));
  // Enter: next visible field; on the last one = the gold (confirm) button. The keyboard key is labelled accordingly.
  const fields = () => [...m.querySelectorAll('input:not([type=hidden]):not([disabled]),textarea')].filter((el) => el.offsetParent !== null);
  m.addEventListener('focusin', (e) => { const f = fields(); if (e.target.tagName === 'INPUT') e.target.enterKeyHint = f[f.length - 1] === e.target ? 'done' : 'next'; });
  m.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    const f = fields(), i = f.indexOf(e.target);
    e.preventDefault();
    if (i >= 0 && i < f.length - 1) f[i + 1].focus(); else m.querySelector('.mbtns .gold')?.click();
  });
  onOpen?.(m, close);
  return { el: m, close };
}
// Non-blocking result strip laid OVER the header (no layout shift, nothing to tap to continue): auto-hides.
export function showStrip({ html, actions = [], ms = 12000, warn = false }) {
  document.querySelector('.strip')?.remove();
  const hdr = document.querySelector('.hdr');
  if (!hdr) { toast(html.replace(/<[^>]+>/g, ' '), warn, 3500); return null; }
  const s = document.createElement('div');
  s.className = 'strip' + (warn ? ' warn' : '');
  s.innerHTML = `<div class="sm">${html}</div>${actions.map((a, i) => `<button class="btn ${a.cls || ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}<button class="btn sx">✕</button>`;
  hdr.appendChild(s);
  const t = setTimeout(() => s.remove(), ms);
  s.querySelector('.sx').onclick = () => { clearTimeout(t); s.remove(); };
  actions.forEach((a, i) => { s.querySelector(`[data-i="${i}"]`).onclick = () => { a.onClick?.(s); if (a.close !== false) { clearTimeout(t); s.remove(); } }; });
  return s;
}
export const confirmBox = (title, text, yes = 'متابعة', no = 'رجوع') => new Promise((res) => openModal({
  title, html: `<div>${esc(text)}</div>`,
  buttons: [{ label: no, onClick: () => res(false) }, { label: yes, cls: 'gold', onClick: () => res(true) }],
}));

// computer: the title of a screen lives in the top bar (a gold plate hanging from it) so that the screen starts right under the bar
export function setPcTitle(t) {
  const el = document.getElementById('ptitle');
  if (!el || !document.body.classList.contains('pcmode')) return false;
  el.textContent = t || ''; el.classList.toggle('on', !!t); return true;
}
export const pcTitle = (t) => { setPcTitle(t); return ''; };      // for the two-pane screens that have no header() of their own
// header: back (right) | title (center) | logo (left). On the computer the strip is hidden by CSS and its title goes to the top bar.
export function header(title, backLabel = 'رجوع') {
  setPcTitle(title);
  return `<div class="hdr"><button class="back" id="hdrBack">→ ${esc(backLabel)}</button><div class="title">${esc(title)}</div><img class="logo" src="logo.png" alt=""></div>`;
}
export const money = (cents) => {
  const neg = cents < 0, a = Math.abs(cents);
  const s = `${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`.replace(/\.00$/, '');
  return (neg ? '-' : '') + s;
};
export const price4 = (p) => (p / 10000).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
export const qtyStr = (q) => (q / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');

export const TYPE_AR = { sale: 'بيع', quick_sale: 'بيع سريع', quick_detail: 'تفصيل', purchase: 'شراء', deposit: 'إيداع', withdrawal: 'سحب',
  expense: 'مصروف', return_customer: 'إرجاع من زبون', return_supplier: 'إرجاع للمورد', collect: 'قبض دين', pay_supplier: 'دفع للمورد',
  opening_debt_customer: 'دين سابق', opening_debt_supplier: 'مستحق سابق', cash_adjustment: 'تسوية الصندوق' };
// time only (HH:MM): the date is already inside the invoice number (a mm jj ooo)
export const fmtTime = (iso, tz) => { try { return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz || undefined }); } catch { return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); } };
export const fmtWhen = (iso) => new Date(iso).toLocaleString('ar-MA-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Suggestions of KNOWN customers / suppliers while typing a name or a phone: tap one to fill both fields.
// Nobody is ever forgotten (even when everything is paid), so the program completes names and phones by itself.
export function partySuggest(app, kind, nameEl, phoneEl, box) {
  let parties = null;
  const load = async () => (parties ||= await (kind === 'customer' ? app.engine.reports.customers() : app.engine.reports.suppliers()));
  const strip0 = (s) => s.replace(/^0+/, '');
  async function render() {
    const list = await load();
    const qn = nameEl.value.trim().toLowerCase(), qp = strip0(phoneEl.value.replace(/\D/g, ''));
    const byPhone = document.activeElement === phoneEl;
    if (byPhone ? qp.length < 2 : qn.length < 1) { box.innerHTML = ''; return; }
    const hits = list.filter((p) => (byPhone ? p.phone_norm.includes(qp) : p.name.toLowerCase().includes(qn))
      && !(p.name === nameEl.value.trim() && p.phone === phoneEl.value.trim())).slice(0, 5);
    box.innerHTML = hits.length ? `<div class="results" style="max-height:none">${hits.map((p, i) => `
      <button class="res sg" data-i="${i}" style="grid-template-columns:1fr auto;padding:9px 12px"><span><b>${esc(p.name)}</b> <span class="muted" dir="ltr">${esc(p.phone)}</span></span>
      ${p.balance > 0 ? `<span class="pill amber">${kind === 'customer' ? 'دين' : 'مستحق'} ${money(p.balance)}</span>` : '<span class="pill">معروف</span>'}</button>`).join('')}</div>` : '';
    box.querySelectorAll('.sg').forEach((b) => b.addEventListener('click', () => {
      const p = hits[Number(b.dataset.i)];
      nameEl.value = p.name; phoneEl.value = p.phone; box.innerHTML = '';
      nameEl.dispatchEvent(new Event('input')); phoneEl.dispatchEvent(new Event('input'));
    }));
  }
  for (const el of [nameEl, phoneEl]) { el.addEventListener('input', render); el.addEventListener('focus', render); }
  nameEl.setAttribute('autocomplete', 'off'); phoneEl.setAttribute('autocomplete', 'off');
}

// compact display of a price in a narrow column (full precision stays in the edit window)
export const priceShort = (p4) => { const v = p4 / 10000; const s = v >= 1000 ? String(Math.round(v)) : v.toFixed(2).replace(/\.?0+$/, ''); return s || '0'; };


// ---------------------------------------------------------------- THE pay window (every sale screen, phone and computer)
//   [ due | paid ]  /  [ remaining ]  /  [ name | phone ]  /  [ confirm + print | confirm + send ]  /  [ confirm ]
// Paid is pre-filled with the total and selected: typing replaces it at once (speed). Name + phone are mandatory only for
// a credit sale, for sending and for printing. canDebt=false (quick sale): the amount cannot be lower than the due amount.
// Resolves { paid, change, debt, customer|null, act: 'ok'|'print'|'send' } or null (cancelled).
export function payWindow(app, { total, canDebt = true, name = '', phone = '' }) {
  const cc = app.cfg?.wa_country_code || '212';
  return new Promise((resolve) => {
    const act = (kind) => (close, m) => {
      const err = m.querySelector('#pwerr'); err.textContent = '';
      let p;
      try { p = M.parseMoney(m.querySelector('#pwpaid').value.trim().replace(',', '.') || 0); } catch { err.textContent = 'مبلغ غير صحيح'; return false; }
      const debt = Math.max(0, total - p);
      const n = m.querySelector('#pwn').value.trim(), ph = m.querySelector('#pwp').value.trim();
      if (debt && !canDebt) { err.textContent = 'المبلغ أقل من الواجب دفعه (البيع السريع لا يقبل الدين)'; return false; }
      const need = debt > 0 || kind !== 'ok';
      if (need && !n) { err.textContent = debt ? 'الاسم والهاتف إلزاميان عند الدين' : 'الاسم والهاتف إلزاميان للإرسال والطباعة'; m.querySelector('#pwn').focus(); return false; }
      if (need && !validPhone(ph, cc)) { err.textContent = 'أدخل رقم هاتف صحيح'; m.querySelector('#pwp').focus(); return false; }
      if (!need && (n || ph) && !(n && validPhone(ph, cc))) { err.textContent = 'أدخل الاسم والهاتف معاً، أو امسحهما'; return false; }
      resolve({ paid: m.querySelector('#pwpaid').value.trim().replace(',', '.') || '0', change: Math.max(0, p - total), debt,
        customer: n && ph ? { name: n, phone: ph } : null, act: kind });
    };
    openModal({
      title: 'الدفع',
      html: `<div class="pw">
        <div class="pw-r"><div class="pw-c"><span class="l">الواجب دفعه</span><b>${money(total)}</b></div>
          <label class="pw-c"><span class="l">المدفوع</span><input id="pwpaid" class="pw-in" inputmode="decimal" autocomplete="off" value="${money(total)}"></label></div>
        <div class="pw-c pw-rem" id="pwrem"><span class="l" id="pwrl">الباقي</span><b id="pwr">0</b></div>
        <div class="s-cust pw-cust"><input id="pwn" class="s-in" placeholder="اسم" autocomplete="off" value="${esc(name)}"><input id="pwp" class="s-in" inputmode="tel" placeholder="هاتف" autocomplete="off" value="${esc(phone)}"><div id="pwsg" class="s-sg"></div></div>
        <div class="err" id="pwerr"></div>
        <button class="pw-cancel" id="pwx">إلغاء</button></div>`,
      buttons: [{ label: 'تأكيد و طباعة', onClick: act('print') }, { label: 'تأكيد و ارسال', onClick: act('send') }, { label: 'تأكيد', cls: 'gold', row2: true, onClick: act('ok') }],
      onOpen: (m, close) => {
        m.querySelectorAll('.mbtns button, .mbtns2 button').forEach((b) => { b.dataset.dbl = '1'; });     // confirming = double bip
        const paid = m.querySelector('#pwpaid');
        const upd = () => {
          let p = 0; try { p = M.parseMoney(paid.value.trim().replace(',', '.') || 0); } catch { /* typing */ }
          const d = p - total, box = m.querySelector('#pwrem');
          box.classList.toggle('debt', d < 0);
          m.querySelector('#pwrl').textContent = d < 0 ? 'الباقي · دين' : 'الباقي';
          m.querySelector('#pwr').textContent = money(Math.abs(d));
        };
        partySuggest(app, 'customer', m.querySelector('#pwn'), m.querySelector('#pwp'), m.querySelector('#pwsg'));
        paid.addEventListener('input', upd);
        paid.addEventListener('focus', () => setTimeout(() => paid.select(), 0));                          // the suggestion is replaced by the first digit typed
        m.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === paid) { e.preventDefault(); e.stopPropagation(); m.querySelector('.mbtns2 button').click(); } }, true);
        m.querySelector('#pwx').onclick = () => { resolve(null); close(); };
        upd(); paid.focus(); paid.select();
      },
    });
  });
}

// after the sale is posted: print the invoice or open WhatsApp (the window is the same for every screen)
export async function afterSale(app, r, act) {
  if (act !== 'print' && act !== 'send') return;
  try {
    const msg = await app.engine.share.invoiceMessage(r.invoice.invoice_no);
    if (act === 'print') return printText(msg.text);
    if (!msg.link) return toast('لا يوجد هاتف للزبون', true, 3000);
    const sent = () => app.engine.share.markSent(msg.invoice_id).catch(() => {});
    if (window.open(msg.link, '_blank')) sent();
    else showStrip({ ms: 20000, html: 'اضغط لفتح واتساب', actions: [{ label: 'واتساب', cls: 'gold', onClick: () => { window.open(msg.link, '_blank'); sent(); } }] });
  } catch (e) { toast(errText(e), true, 3500); }
}


// ---------------------------------------------------------------- held invoices ("تعليق فاتورة", 3 at most)
export async function holdCart(app, cart, totalCents) {
  try { await app.engine.held.hold({ lines: cart, total: totalCents }); toast('⏸ تم تعليق الفاتورة'); return true; }
  catch (e) { toast(errText(e), true, 3500); return false; }
}
// the label of the recall button: how many are waiting
export async function heldLabel(app) {
  const n = await app.engine.held.count().catch(() => 0);
  return { n, text: n ? `⏯ المعلّقة (${n})` : '⏯ المعلّقة' };
}
// a list of the held invoices (time, items, total): recall one (resolves its lines) or delete it. Resolves null when closed.
export function pickHeld(app) {
  const eng = app.engine;
  return new Promise((resolve) => {
    let picked = false;
    openModal({
      title: 'الفواتير المعلّقة',
      html: '<div id="hl" style="display:flex;flex-direction:column;gap:8px"></div>',
      buttons: [{ label: 'إغلاق', onClick: () => { if (!picked) resolve(null); } }],
      onOpen: (m, close) => {
        const draw = async () => {
          const rows = await eng.held.list();
          if (!rows.length) { m.querySelector('#hl').innerHTML = '<div class="muted">لا توجد فواتير معلّقة</div>'; return; }
          m.querySelector('#hl').innerHTML = rows.map((r) => `<div class="card" data-id="${r.id}" style="display:flex;flex-direction:column;gap:6px">
            <div style="display:flex;justify-content:space-between"><b>${new Date(r.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} · ${r.items} أصناف</b><b style="color:var(--gold)" dir="ltr">${money(r.total)}</b></div>
            <div class="muted" style="font-size:.85rem">${esc(r.lines.slice(0, 3).map((l) => l.name).join('، '))}${r.lines.length > 3 ? '…' : ''}</div>
            <div class="row"><button class="btn gold" data-a="recall" style="flex:2">استدعاء</button><button class="btn red" data-a="del" style="flex:1">حذف</button></div></div>`).join('');
          m.querySelectorAll('button[data-a]').forEach((b) => b.addEventListener('click', async () => {
            const id = b.closest('.card').dataset.id;
            try {
              if (b.dataset.a === 'del') { if (await confirmBox('حذف فاتورة معلّقة', 'ستُحذف هذه الفاتورة المعلّقة نهائياً', 'حذف', 'إلغاء')) { await eng.held.discard(id); draw(); } return; }
              const lines = await eng.held.recall(id), keep = [], gone = [];
              for (const l of lines) {                                           // a product deleted meanwhile cannot be sold: it is dropped and said
                if (l.kind !== 'product') { keep.push(l); continue; }
                const found = (await eng.products.search(String(l.sku || l.name), 5).catch(() => [])).some((p) => p.id === l.productId && !p.deleted_at);
                (found ? keep : gone).push(l);
              }
              picked = true; resolve(keep); close();
              if (gone.length) toast(`حُذفت من الفاتورة (المنتج لم يعد موجوداً): ${gone.map((l) => l.name).join('، ')}`, true, 5000);
            } catch (e) { toast(errText(e), true, 3500); }
          }));
        };
        draw();
      },
    });
  });
}
