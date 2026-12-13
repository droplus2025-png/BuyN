import { parseCommand } from './voice-cmd.js';
import { signal } from './voice-ui.js';
// Purchase screen: supplier, product lines (existing or new), partial payment -> supplier debt.
import { mount, $, esc, header, toast, errText, openModal, confirmBox, showStrip, money, price4, partySuggest } from './ui-core.js';
import { money as M } from './index.js';
import { bindMic, voiceSupported } from './voice-ui.js';
import { spokenQty, toLatin, hasArabic } from './voice-match.js';
import { codeBoxHtml, codePicker, lastCat, rememberCat, suggestSale, rememberMargin, CODE_OK } from './ui-productform.js';

export async function renderPurchase(app) {
  const eng = app.engine, can = app.session.permissions;
  const pc = document.body.classList.contains('pcmode');
  let lines = [];          // {sel, name, sku, code (new products), qty, cost, sale}
  let pvTouched = false;
  let sel = null;          // selected product, or {isNew:true, name}
  const createdNew = new Map();   // new products already created by a previous (failed) attempt: reuse them, never create twice

  mount(`<div class="screen">${header('شراء')}<div class="body"><div class="twocol"><div class="c1 pcx-a">
        <div class="card" style="display:flex;flex-direction:column;gap:8px">
      <div class="sbox"><input id="pk" class="inp" placeholder="🔍 رقم المنتج أو اسمه" autocomplete="off">${app.cfg?.voice_search !== false && voiceSupported() ? '<button class="s-mic mic-in" id="mic" title="صوت: اسم المنتج، ثم الكمية">🎤</button>' : ''}</div>
      <div id="sug"></div><div id="picked" class="muted"></div>
      <div id="newbox" style="display:none"><div class="lbl">اسم المنتج الجديد (بالحروف اللاتينية)</div><input id="nn" class="inp" dir="ltr" autocomplete="off">${codeBoxHtml()}</div>
      <div class="row"><input id="qt" class="inp" inputmode="decimal" placeholder="الكمية"><input id="pa" class="inp" inputmode="decimal" placeholder="سعر الشراء"><input id="pv" class="inp" inputmode="decimal" placeholder="سعر البيع"></div>
      <button class="btn gold" id="addl">إضافة</button></div></div><div class="c2 pcx-b">
    <div id="list" style="flex:1;overflow:auto;min-height:0"></div>
    <div class="payrow"><button class="btn teal" id="pay" disabled>تأكيد</button><div class="totalbox"><div class="l">الإجمالي</div><div class="v" id="tot">0</div></div></div>
  </div></div></div></div>`);
  if (document.body.classList.contains('pcmode')) $('.c1').append($('.payrow'));   // computer: confirm + total sit under the form, on the right (pc.css pushes them to the bottom)
  $('#hdrBack').onclick = async () => { if (lines.length && !(await confirmBox('قائمة الشراء غير فارغة', 'الخروج دون حفظ؟', 'خروج', 'بقاء'))) return; app.go('home'); };

  const safe = (fn, d = 0) => { try { return fn(); } catch { return d; } };
  const lineTotal = (l) => safe(() => M.lineCents(M.parseQty(l.qty), M.parsePrice(l.cost)));
  const total = () => lines.reduce((a, l) => a + lineTotal(l), 0);
  function drawList() {
    $('#tot').textContent = money(total()); $('#pay').disabled = !lines.length;
    $('#list').innerHTML = lines.map((l, i) => `<div class="line" style="grid-template-columns:1fr 54px 64px 64px 30px" data-i="${i}">
      <div class="nm">${l.sel.isNew ? `<span style="color:var(--lime)">جديد ${esc(l.code || '')} · </span>` : `<span class="muted">${l.sku} · </span>`}${esc(l.name)}</div>
      <div>${esc(l.qty)}</div><div>${esc(l.cost)}</div><div class="muted">${esc(l.sale || '—')}</div><button class="x">✖</button></div>`).join('');
    nextStep();
    document.querySelectorAll('#list .x').forEach((b) => b.addEventListener('click', () => { lines.splice(Number(b.closest('.line').dataset.i), 1); drawList(); }));
  }

  // computer: the program points to the next step (notice in the top bar + pulsing target)
  function nextStep() {
    if (!pc) return;
    document.querySelectorAll('.next').forEach((x) => x.classList.remove('next'));
    let text, target;
    if (!sel) [text, target] = lines.length ? ['أضف منتجاً آخر، أو اضغط تأكيد للدفع', '#pay'] : ['ابحث عن المنتج برقمه أو باسمه', '#pk'];
    else if (!$('#qt').value) [text, target] = ['اكتب الكمية المشتراة', '#qt'];
    else if (!$('#pa').value && !$('#pa').disabled) [text, target] = ['اكتب سعر الشراء', '#pa'];
    else [text, target] = ['اضغط إضافة', '#addl'];
    const note = $('#note'); if (note) note.textContent = text;
    $(target)?.classList.add('next');
  }
  // product search / selection
  function lockFields() {
    $('#pa').disabled = !!(sel && !sel.isNew && !can.edit_purchase_price);
    $('#pv').disabled = !!(sel && !sel.isNew && !can.edit_sale_price);
  }
  function pick(p) {
    sel = p; $('#sug').innerHTML = ''; $('#pk').value = '';
    $('#picked').innerHTML = p.isNew ? '✔ <b style="color:var(--lime)">منتج جديد</b>' : `✔ <b style="color:var(--gold)">${p.sku}</b> · ${esc(p.name)} <span class="muted">(المخزون ${M.fmtQty(p.qty)})</span>`;
    $('#pa').value = p.isNew ? '' : price4(p.purchase_price); $('#pv').value = p.isNew ? '' : price4(p.sale_price); $('#qt').value = '1';
    $('#newbox').style.display = p.isNew ? '' : 'none'; pvTouched = false;
    if (p.isNew) { cp.setCat(lastCat()); $('#nn').value = toLatin(p.name); }
    lockFields(); $('#qt').focus(); nextStep();
  }
  let results = [];
  async function suggest() {
    const q = $('#pk').value.trim();
    if (!q) { $('#sug').innerHTML = ''; results = []; return; }
    results = await eng.products.search(q, 6);
    showResults(q);
  }
  function showResults(q, heard) {
    const exact = results.some((p) => p.name.toLowerCase() === q.toLowerCase());
    $('#sug').innerHTML = `${heard ? `<div class="muted">🎤 «${esc(heard[0].t)}»: المس المنتج الصحيح</div>` : ''}<div class="results">${results.map((p) => `<button class="res" data-id="${p.id}"><span class="sku">${p.sku}</span><span>${esc(p.name)}</span><span class="muted">${price4(p.purchase_price)}</span><span class="p">${price4(p.sale_price)}</span></button>`).join('')}
      ${!/^\d+$/.test(q) && can.add_product && !exact ? `<button class="res" data-new="1" style="grid-template-columns:1fr;color:var(--lime)">＋ منتج جديد: ${esc(toLatin(q))}</button>` : ''}</div>`;
    document.querySelectorAll('#sug .res').forEach((el) => el.addEventListener('click', () => {
      if (el.dataset.new) return pick({ isNew: true, name: q });
      const p = results.find((x) => x.id === el.dataset.id), qty = heard?.qty;
      if (heard) eng.products.voiceLearn(heard, p.id).catch(() => {});
      pick(p); if (qty) { $('#qt').value = qty; nextStep(); }
    }));
  }

  // ---- voice. A number alone = the quantity of the chosen product (or a product code when none is chosen); else a product name.
  async function onVoice(alts) {
    const said = (alts[0]?.t || '').trim(), n = spokenQty(said);
    const c = parseCommand(said, spokenQty);
    if (c?.cmd === 'qty' && sel) { $('#qt').value = c.qty; signal(true); return nextStep(); }
    if (c) return toast('في الشراء: قل الكمية فقط، والحذف باللمس', true, 2000);
    if (sel && n) { $('#qt').value = n; signal(true); return nextStep(); }
    clearTimeout(t); sel = null; $('#picked').textContent = ''; $('#newbox').style.display = 'none'; lockFields();
    if (n) { $('#pk').value = n; await suggest(); const p = results.find((x) => x.sku === n); if (p) { pick(p); $('#qt').blur(); } return; }
    const r = await eng.products.voice(alts, 6).catch(() => null);
    if (!r) return toast('تعذّر البحث الصوتي', true);
    const found = r.items.map((x) => x.product), qty = Number(r.qty) > 0 ? String(r.qty) : null;
    if (r.confident && found.length) { pick(found[0]); if (qty) $('#qt').value = qty; $('#qt').blur(); return nextStep(); }
    // not found (or not sure): a Latin spelling given by the recognizer is preferred for a new product
    const name = (r.alts.find((a) => !hasArabic(a.t)) || r.alts[0])?.t || said;
    if (!found.length) {
      if (!can.add_product) return toast(`لا نتيجة لـ «${said}»`, true, 2500);
      pick({ isNew: true, name }); if (qty) $('#qt').value = qty; $('#qt').blur(); return nextStep();
    }
    results = found; $('#pk').value = '';
    showResults(name, Object.assign([...r.alts], { qty }));
  }
  bindMic($('#mic'), onVoice, () => app.cfg?.voice_lang);
  let t; $('#pk').addEventListener('input', () => { sel = null; $('#picked').textContent = ''; clearTimeout(t); t = setTimeout(suggest, 120); });
  $('#pk').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    await suggest();
    const q = $('#pk').value.trim();
    const sameName = results.find((p) => p.name.toLowerCase() === q.toLowerCase());
    const exact = /^\d+$/.test(q) ? results.find((p) => p.sku === q) : sameName || (results.length === 1 ? results[0] : null);
    if (sameName) toast('هذا المنتج موجود — ستُضاف الكمية إلى مخزونه');
    if (exact) pick(exact);
  });
  [['qt', 'pa'], ['pa', 'pv']].forEach(([a, b]) => $(`#${a}`).addEventListener('keydown', (e) => { if (e.key === 'Enter') { const n = $(`#${b}`); (n.disabled ? $('#addl') : n).focus(); if (n.disabled) $('#addl').click(); } }));
  $('#pv').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#addl').click(); });
  [$('#qt'), $('#pa'), $('#pv')].forEach((i) => i.addEventListener('focus', () => i.select()));

  $('#addl').onclick = async () => {
    if (!sel) { toast('اختر منتجاً أو أنشئ منتجاً جديداً', true); return; }
    if (sel.isNew) {
      const name = $('#nn').value.trim().replace(/\s+/g, ' ');
      if (!name || hasArabic(name)) { toast('اكتب اسم المنتج الجديد بالحروف اللاتينية', true); $('#nn').focus(); return; }
      const same = (await eng.products.search(name, 6)).find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (same) { const q = $('#qt').value; pick(same); $('#qt').value = q; toast('هذا المنتج موجود: راجع الكمية والسعر ثم اضغط إضافة', false, 3000); return; }
      sel = { isNew: true, name };
    }
    try {
      if (M.parseQty($('#qt').value || '0') <= 0) throw Object.assign(new Error(), { code: 'BAD_NUMBER' });
      M.parsePrice($('#pa').value || '0'); if ($('#pv').value) M.parseScaled($('#pv').value, 2);
    } catch (e) { toast(errText(e), true); return; }
    const code = sel.isNew ? cp.code : sel.sku;
    if (sel.isNew && !CODE_OK.test(code)) { toast('الرقم: خانة الصنف ثم رقم المنتج (مثل 823)', true); return; }
    if (sel.isNew && lines.some((l) => l.sel.isNew && l.code === code)) { toast('هذا الرقم مستعمل في القائمة', true); return; }
    const twin = lines.find((l) => (sel.isNew ? l.sel.isNew && l.name.toLowerCase() === sel.name.toLowerCase() : !l.sel.isNew && l.sel.id === sel.id));
    if (twin) { twin.qty = String(Number(String(twin.qty).replace(',', '.')) + Number(String($('#qt').value).replace(',', '.'))); toast('هذا المنتج موجود في القائمة — أُضيفت الكمية'); }   // never twice: add the quantity
    else {
      lines.push({ sel, name: sel.name, sku: sel.sku, code, qty: $('#qt').value, cost: $('#pa').value || '0', sale: $('#pv').value });
      if (sel.isNew) { rememberCat(code[0]); rememberMargin(code[0], $('#pa').value, $('#pv').value); }
    }
    sel = null; $('#picked').textContent = ''; ['qt', 'pa', 'pv'].forEach((id) => { $(`#${id}`).value = ''; $(`#${id}`).disabled = false; });
    $('#newbox').style.display = 'none';
    drawList(); $('#pk').focus();
  };

  // ---- confirm & pay
  $('#pay').onclick = () => {
    const T = total();
    openModal({
      title: `الدفع للمورد · ${money(T)}`,
      html: `<div class="lbl">المبلغ المدفوع الآن</div><input id="paid" class="inp" inputmode="decimal" value="${money(T)}"><div id="info" class="muted"></div>
        <input id="sn" class="inp" placeholder="اسم المورد" autocomplete="off"><input id="sp" class="inp" inputmode="tel" placeholder="هاتف المورد" autocomplete="off"><div id="ssg"></div><div class="err" id="perr"></div>`,
      buttons: [{ label: 'إلغاء' }, { label: 'تأكيد', cls: 'gold', onClick: (close, m) => confirmPurchase(m) }],
      onOpen: (m) => {
        const paid = m.querySelector('#paid'), info = m.querySelector('#info');
        const sn = m.querySelector('#sn');
        const upd = () => { const p = safe(() => M.parseMoney(paid.value || 0), 0); info.textContent = p > T ? '⚠ المبلغ أكبر من الفاتورة' : p < T ? `دين للمورد: ${money(T - p)} — اسم المورد مطلوب` : ''; sn.placeholder = p < T ? 'اسم المورد (مطلوب)' : 'اسم المورد (اختياري)'; };
        partySuggest(app, 'supplier', sn, m.querySelector('#sp'), m.querySelector('#ssg'));      // known suppliers are suggested while typing
        paid.addEventListener('input', upd); paid.addEventListener('focus', () => paid.select());
        upd(); paid.focus(); paid.select();
      },
    });
  };
  async function confirmPurchase(m) {
    const err = m.querySelector('#perr');
    try {
      const sn = m.querySelector('#sn').value.trim();
      if (safe(() => M.parseMoney(m.querySelector('#paid').value || 0), 0) < total() && !sn) { m.querySelector('#sn').focus(); throw Object.assign(new Error(), { code: 'SUPPLIER_REQUIRED' }); }   // a debt needs a name; checked BEFORE any new product is created
      // new products are created first (smallest free SKU); then ONE atomic purchase
      if (safe(() => M.parseMoney(m.querySelector('#paid').value || 0), 0) > total()) throw Object.assign(new Error(), { code: 'OVERPAYMENT' });
      const created = createdNew;
      for (const l of lines) if (l.sel.isNew && !created.has(l.name.toLowerCase())) {
        created.set(l.name.toLowerCase(), (await eng.products.create({ name: l.name, purchasePrice: l.cost, salePrice: l.sale || '0', sku: l.code })).id);
      }
      const input = { supplier: { name: sn, phone: m.querySelector('#sp').value }, paid: m.querySelector('#paid').value,
        lines: lines.map((l) => {
          const o = { productId: l.sel.isNew ? created.get(l.name.toLowerCase()) : l.sel.id, qty: l.qty, price: l.cost };
          if (!l.sel.isNew && l.sale && safe(() => M.parseScaled(l.sale, 2) * 100) !== l.sel.sale_price) o.salePrice = l.sale;   // only a real change
          return o;
        }) };
      const r = await eng.purchase(input);
      const msg = await eng.share.invoiceMessage(r.invoice.invoice_no).catch(() => null);
      lines = []; createdNew.clear(); drawList(); m.remove(); done(r, msg);
      return false;
    } catch (e) { err.textContent = e.code === 'SUPPLIER_REQUIRED' ? 'اكتب اسم المورد (مطلوب لأن جزءاً من المبلغ دَين)' : errText(e); return false; }
  }
  function done(r, msg) {
    const neg = r.warnings.some((w) => w.type === 'CASH_NEGATIVE');
    showStrip({ warn: neg, ms: 15000,
      html: `✔ ${esc(r.invoice.invoice_no)} · <b>${money(r.invoice.total)}</b>${r.invoice.credit_amount ? ` · دين للمورد ${money(r.invoice.credit_amount)}` : ''}${neg ? '<br>⚠ رصيد الصندوق سالب' : ''}`,
      actions: msg?.link ? [{ label: 'واتساب', cls: 'gold', onClick: () => { window.open(msg.link, '_blank'); eng.share.markSent(msg.invoice_id).catch(() => {}); } }] : [] });
  }
  const cp = codePicker(app, $('#newbox'), { taken: () => lines.filter((l) => l.sel.isNew).map((l) => l.code) });
  $('#pa').addEventListener('input', () => { if (sel?.isNew && !pvTouched) $('#pv').value = suggestSale(cp.cat, $('#pa').value); });
  $('#pv').addEventListener('input', () => { pvTouched = !!$('#pv').value; });
  ['pk', 'qt', 'pa'].forEach((id) => $(`#${id}`).addEventListener('input', nextStep));
  drawList();
}
