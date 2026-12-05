// Returns: find the original invoice (number, name or phone), choose quantities, confirm.
// The original stays frozen; the debt is reduced first, the rest goes through the till.
import { mount, $, esc, header, toast, errText, openModal, money, price4, qtyStr } from './ui-core.js';
import { money as M } from './index.js';

// External items brought back become goods in the stock: the user decides how they are filed (name, category, prices).
function askExternal(app, items) {
  const cats = app.cfg?.categories || {};
  return new Promise((resolve) => openModal({
    title: 'إدخال المنتج الخارجي إلى المخزون', tall: true,
    html: `<div class="muted" style="font-size:.85rem">هذه المنتجات ستدخل المخزون وقيمة المحل. عدّل ما تريد، أو اتركها كما هي. إن وُجد في المخزون منتج بنفس الاسم تُضاف الكمية إليه ولا تُطبَّق بقية التعديلات.</div>
      ${items.map((l, i) => `<div class="card" data-i="${i}">
        <div class="lbl">الاسم</div><input class="inp n" value="${esc(l.name)}">
        <div class="lbl">الصنف</div><select class="inp c">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option value="${n}">${n}${cats[n] ? ' · ' + esc(cats[n]) : ''}</option>`).join('')}</select>
        <div class="row"><div style="flex:1"><div class="lbl">سعر الشراء</div><input class="inp pa" inputmode="decimal" value="${M.fmtPrice(l.unit_cost)}"></div>
        <div style="flex:1"><div class="lbl">سعر البيع</div><input class="inp av" inputmode="decimal" value="${M.fmtPrice(Math.round(l.unit_price / 100) * 100)}"></div></div>
        <div class="muted" style="font-size:.8rem">الكمية الداخلة: ${qtyStr(l.qty)}</div></div>`).join('')}
      <div class="err" id="xerr"></div>`,
    buttons: [{ label: 'إلغاء', onClick: () => { resolve(null); } }, { label: 'تأكيد وإدخال للمخزون', cls: 'gold', onClick: (close, m) => {
      const out = {};
      for (const [i, l] of items.entries()) {
        const c = m.querySelector(`[data-i="${i}"]`), name = c.querySelector('.n').value.trim();
        if (!name) { m.querySelector('#xerr').textContent = 'اسم المنتج مطلوب'; return false; }
        try { M.parsePrice(c.querySelector('.pa').value, 'purchase price'); M.parseScaled(c.querySelector('.av').value, 2, 'sale price'); }
        catch (e) { m.querySelector('#xerr').textContent = errText(e); return false; }
        out[l.originLineId] = { name, cat: c.querySelector('.c').value, purchasePrice: c.querySelector('.pa').value, salePrice: c.querySelector('.av').value };
      }
      resolve(out);
    } }],
  }));
}

export async function renderReturn(app, { mode = 'customer', invoice = null } = {}) {
  const eng = app.engine, cust = mode === 'customer';
  const pc = document.body.classList.contains('pcmode');      // computer: invoice list | return form side by side
  let shown = null;
  const types = cust ? ['sale', 'quick_sale'] : ['purchase'];
  mount(`<div class="screen">${header(cust ? 'إرجاع من زبون' : 'إرجاع للمورد')}<div class="${pc ? 'body split' : 'body col'}">
    ${pc ? '<div class="split-list pcx-a">' : ''}<input id="q" class="inp" placeholder="🔍 رقم الفاتورة أو اسم / هاتف ${cust ? 'الزبون' : 'المورد'}" autocomplete="off">
    <div id="main" style="flex:1;overflow:auto;min-height:0;display:flex;flex-direction:column;gap:8px"></div>${pc ? '</div><div id="pane" class="split-pane pcx-b"><div id="pbody"></div>' : ''}
    <div id="foot"></div>${pc ? '</div>' : ''}</div></div>`);
  const out = () => (pc ? $('#pbody') : $('#main'));
  // computer: the program points to the next step (notice in the top bar + pulsing target)
  function nextStep(text, target) {
    if (!pc) return;
    document.querySelectorAll('.next').forEach((x) => x.classList.remove('next'));
    const note = $('#note'); if (note) note.textContent = text;
    if (target) document.querySelector(target)?.classList.add('next');
  }
  let back = () => app.go('home');
  $('#hdrBack').onclick = () => back();

  const when = (iso) => new Date(iso).toLocaleString('ar-MA-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  async function list() {
    back = () => app.go('home'); if (!pc) { $('#foot').innerHTML = ''; $('#q').style.display = ''; }
    const rows = await eng.reports.searchInvoices({ text: $('#q').value, types });
    $('#main').innerHTML = rows.length ? `<div class="results" style="max-height:none">${rows.map((i) => `
      <button class="res ${i.id === shown ? 'sel' : ''}" data-id="${i.id}" style="grid-template-columns:auto 1fr auto"><span class="sku">${i.invoice_no}</span>
      <span>${esc(i.party_name || (cust ? 'بدون اسم' : ''))}<br><span class="muted" style="font-size:.8rem">${when(i.created_at)}${i.is_modified ? ' · معدلة' : ''}</span></span>
      <span class="p">${money(i.total)}</span></button>`).join('')}</div>` : '<div class="muted" style="padding:14px">لا فواتير مطابقة</div>';
    document.querySelectorAll('#main .res').forEach((b) => b.addEventListener('click', () => open(b.dataset.id)));
    if (!shown) nextStep(rows.length ? 'اختر الفاتورة المراد إرجاع منتجاتها' : `اكتب رقم الفاتورة أو اسم ${cust ? 'الزبون' : 'المورد'}`, rows.length ? '#main .res' : '#q');
  }
  let t; $('#q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(list, 150); });   // the pending search must never override an opened invoice

  async function open(id) {
    clearTimeout(t);
    const d = await eng.reports.invoice(id);
    if (!d) return toast('الفاتورة غير موجودة', true);
    shown = id;
    if (pc) document.querySelectorAll('#main .res').forEach((r) => r.classList.toggle('sel', r.dataset.id === id));
    else { $('#q').style.display = 'none'; back = list; }
    const ret = {};                                          // lineId -> text typed by the user
    const avail = (l) => l.qty - l.returned;
    const lineVal = (l) => { try { return M.lineCents(M.parseQty(ret[l.id] || 0), l.unit_price); } catch { return 0; } };
    out().innerHTML = `<div class="card"><b style="color:var(--gold)">${d.invoice.invoice_no}</b> · ${esc(d.party?.name || '')}
      <span class="muted"> · الإجمالي ${money(d.invoice.total)}${d.remaining ? ` · المتبقي ${money(d.remaining)}` : ''}</span></div>
      ${d.lines.map((l) => `<div class="line" style="grid-template-columns:1fr 60px 78px" data-id="${l.id}">
        <div class="nm">${esc(l.name)}<br><span class="muted" style="font-size:.78rem">${price4(l.unit_price)} × ${qtyStr(l.qty)}${l.returned ? ` · أُرجع ${qtyStr(l.returned)}` : ''}</span></div>
        <button class="btn all" ${avail(l) <= 0 ? 'disabled' : ''} style="padding:8px 4px">الكل</button>
        <input class="inp r" inputmode="decimal" placeholder="0" ${avail(l) <= 0 ? 'disabled' : ''}></div>`).join('')}`;
    const foot = () => {
      const total = d.lines.reduce((a, l) => a + lineVal(l), 0);
      const credit = Math.min(total, d.remaining), cash = total - credit;
      $('#foot').innerHTML = `<div class="card">
        <div class="kv"><span>قيمة المرتجع</span><b>${money(total)}</b></div>
        ${credit ? `<div class="kv"><span>يُخفَّض من ${cust ? 'دين الزبون' : 'دين المورد'}</span><b>${money(credit)}</b></div>` : ''}
        ${cash ? `<div class="kv"><span>${cust ? 'يُرجع نقداً للزبون' : 'يُسترد نقداً من المورد'}</span><b>${money(cash)}</b></div>` : ''}
        <div class="err" id="rerr"></div><button class="btn teal big" id="go" style="width:100%;font-size:1.2rem" ${total <= 0 ? 'disabled' : ''}>تأكيد الإرجاع</button></div>`;
      $('#go').onclick = confirm;
      nextStep(total > 0 ? 'اضغط تأكيد الإرجاع' : 'اكتب الكمية المرتجعة، أو اضغط «الكل»', total > 0 ? '#go' : '.all:not([disabled])');
    };
    out().querySelectorAll('.line').forEach((row) => {
      const l = d.lines.find((x) => x.id === row.dataset.id), inp = row.querySelector('.r');
      inp.addEventListener('focus', () => inp.select());
      inp.addEventListener('input', () => { ret[l.id] = inp.value; foot(); });
      row.querySelector('.all').addEventListener('click', () => { inp.value = qtyStr(avail(l)); ret[l.id] = inp.value; foot(); });
    });
    async function confirm() {
      const lines = [];
      for (const l of d.lines) {
        if (!ret[l.id]) continue;
        let q; try { q = M.parseQty(ret[l.id]); } catch (e) { $('#rerr').textContent = errText(e); return; }
        if (q <= 0) continue;
        if (q > avail(l)) { $('#rerr').textContent = `${l.name}: المتاح للإرجاع ${qtyStr(avail(l))} فقط`; return; }
        lines.push({ originLineId: l.id, qty: ret[l.id] });
      }
      if (!lines.length) return;
      let externalProducts;
      const ext = cust ? lines.map((x) => ({ ...d.lines.find((l) => l.id === x.originLineId), originLineId: x.originLineId, qty: M.parseQty(x.qty) })).filter((l) => l.kind === 'external') : [];
      if (ext.length) { externalProducts = await askExternal(app, ext); if (!externalProducts) return; }      // cancelled: nothing is posted
      $('#go').disabled = true;
      try {
        const r = await (cust ? eng.customerReturn : eng.supplierReturn)({ invoice: d.invoice.id, lines, externalProducts });
        const msg = await eng.share.invoiceMessage(r.invoice.invoice_no).catch(() => null);
        done(r, msg); await open(id);
      } catch (e) {
        $('#rerr').textContent = e.code === 'STOCK_INSUFFICIENT' ? `المخزون لا يكفي (المتوفر ${qtyStr(e.details.available)})` : errText(e);
        $('#go').disabled = false;
      }
    }
    foot();
  }
  function done(r, msg) {
    openModal({
      title: `✔ تم الإرجاع · ${r.invoice.invoice_no}`,
      html: `<div class="kv"><span>قيمة المرتجع</span><b>${money(r.invoice.total)}</b></div>
        ${r.debt_reduced ? `<div class="kv"><span>خُفِّض من الدين</span><b>${money(r.debt_reduced)}</b></div>` : ''}
        ${r.refunded ? `<div class="kv"><span>${cust ? 'أُرجع نقداً' : 'استُرد نقداً'}</span><b>${money(r.refunded)}</b></div>` : ''}`,
      buttons: [{ label: 'تم' }, ...(msg?.link ? [{ label: 'واتساب', cls: 'gold', onClick: () => { window.open(msg.link, '_blank'); eng.share.markSent(msg.invoice_id).catch(() => {}); } }] : [])],
    });
  }
  await list();
  if (invoice) open(invoice);                                // coming from the « مرتجعات » screen: this invoice is already chosen
}
