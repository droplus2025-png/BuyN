// Stock screen: products grouped by category, LTR table (code | product | purchase | sale | quantity).
// The owner taps a row to edit quantity, prices, number and name. A row with 0 in number / purchase / sale / quantity is RED.
import { catOf } from './products.js';
import { openProductForm } from './ui-productform.js';
import { bindMic, voiceSupported } from './voice-ui.js';
import { mount, $, esc, header, toast, errText, openModal, confirmBox, price4, qtyStr, priceShort } from './ui-core.js';

export async function renderStock(app) {
  const eng = app.engine, can = app.session.permissions;
  const editable = can.manage_stock || can.edit_purchase_price || can.edit_sale_price;
  const pc = document.body.classList.contains('pcmode');                                   // computer: right = title, search, buttons / left = the table
  const micBtn = app.cfg?.voice_search !== false && voiceSupported() ? '<button type="button" class="s-mic mic-in" id="qmic" title="بحث صوتي">🎤</button>' : '';
  const searchBox = `<div class="sbox"><input id="q" class="inp" placeholder="🔍 بحث: اسم المنتج أو رقمه" autocomplete="off">${micBtn}</div>`;
  const top = `${searchBox}
    <div class="row">
      ${can.add_product ? '<button class="btn gold" id="add" style="flex:1">+ إضافة</button>' : ''}
      ${can.manage_stock ? '<button class="btn" id="paste" style="flex:1">لصق من Excel</button><button class="btn" id="csv" style="flex:1">⬇ تصدير CSV</button><button class="btn" id="pastesyn" style="flex:1">📖 لصق القاموس</button><button class="btn" id="clean" style="flex:1">🧹 غير الموجودة</button>' : ''}
    </div>
    <div class="muted" id="count"></div>`;
  const trashBtn = can.manage_stock ? '<button class="btn" id="trash">المنتجات المحذوفة</button>' : '';
  mount(pc ? `<div class="screen">${header('المنتجات')}<div class="body pcs"><div class="pcs-side pcx-a">${top}${trashBtn}</div>
      <div class="pcs-main pcx-b"><div id="list"></div></div></div></div>`
    : `<div class="screen">${header('المنتجات')}<div class="body">${top}<div id="list" style="overflow:auto;flex:1;min-height:0"></div>${trashBtn}</div></div>`);
  const back = $('#hdrBack'); if (back) back.onclick = () => app.go('home');

  const isBad = (p) => !p.sku || !p.purchase_price || !p.sale_price || !p.qty || p.qty < 0;      // 0 in any of the four cells (or negative stock)
  // ---- products grouped by category (first digit of the code); a group can be folded; table is left-to-right
  const catName = (d) => (app.cfg.categories || {})[d] || '';
  const folded = (app.stockFolded ||= new Set());
  let syn = {};                                                                            // { productId: [synonyms] }
  let voiceIds = null;                                                                     // after a voice search: only these products are shown
  async function load() {
    const all = await eng.products.search(voiceIds ? '' : $('#q').value.trim(), 1500);
    const rows = voiceIds ? all.filter((p) => voiceIds.has(p.id)) : all;
    syn = await eng.products.allSynonyms().catch(() => ({}));
    const hidden = app.cfg?.hide_empty ? await eng.products.emptyCount().catch(() => 0) : 0;
    const bad = rows.filter(isBad).length;
    $('#count').innerHTML = `${rows.length} منتج${rows.length === 1500 ? ' (أول 1500)' : ''}${bad ? ` · <span style="color:var(--red)">${bad} سطر بقيمة صفر</span>` : ''}${hidden ? ` · <span class="muted">${hidden} مخفي</span>` : ''}${editable ? ' · المس سطراً لتعديله' : ' · المس سطراً لإضافة مرادفات'}`;
    const groups = new Map(); rows.forEach((p) => { const d = catOf(p.sku); if (!groups.has(d)) groups.set(d, []); groups.get(d).push(p); });
    const head = `<div class="trow h" style="direction:ltr"><div>الكود</div><div>المنتج</div><div class="num">شراء</div><div class="num">بيع</div><div class="num">الكمية</div></div>`;
    const line = (p) => `<div class="trow ${isBad(p) ? 'bad' : ''}" data-id="${p.id}" style="direction:ltr;cursor:pointer">
        <div class="c0" style="font-weight:800">${p.sku}</div><div class="n" dir="auto">${esc(p.name)}${syn[p.id]?.length > 1 ? ` <span class="muted" style="font-size:.7rem">🎤${syn[p.id].length - 1}</span>` : ''}</div>
        <div class="num ${!p.purchase_price ? 'z' : ''}">${priceShort(p.purchase_price)}</div><div class="num ${!p.sale_price ? 'z' : ''}">${priceShort(p.sale_price)}</div>
        <div class="num ${p.qty <= 0 ? 'z' : ''}">${qtyStr(p.qty) || 0}</div></div>`;
    $('#list').innerHTML = [...groups].map(([d, ps]) => {
      const nb = ps.filter(isBad).length, open = !folded.has(d);
      return `<div class="cat-h" data-d="${d}" style="direction:ltr"><span>${open ? '▾' : '▸'}</span><b>${d}</b><span class="cn">${esc(catName(d) || 'بدون اسم')}</span><span class="cc">${ps.length}${nb ? ` · <i style="color:var(--red)">${nb}</i>` : ''}</span></div>${open ? head + ps.map(line).join('') : ''}`;
    }).join('') || '<div class="muted">لا منتجات بعد</div>';
    document.querySelectorAll('#list .cat-h').forEach((h) => h.addEventListener('click', () => { const d = h.dataset.d; folded.has(d) ? folded.delete(d) : folded.add(d); load(); }));
    document.querySelectorAll('#list .trow:not(.h)').forEach((r) => r.addEventListener('click', () => { const p = rows.find((x) => x.id === r.dataset.id); return editable ? edit(p) : synOnly(p); }));
    nextStep(rows, bad);
  }
  // ---- the program points to the next step (notice in the top bar + pulsing target)
  function nextStep(rows, bad) {
    document.querySelectorAll('.next').forEach((x) => x.classList.remove('next'));
    const searching = !!$('#q').value.trim();
    let text = 'المس سطراً لتعديله', target = null;
    if (!rows.length && !searching) { text = 'ابدأ بإضافة أول منتج'; target = '#add'; }
    else if (!rows.length) text = 'لا نتيجة لهذا البحث';
    else if (bad && editable) { text = `${bad} أسطر بقيمة صفر — أكمل الأسعار والكمية`; target = '#list .trow.bad'; }
    const note = $('#note'); if (note) note.textContent = text;
    const el = target && document.querySelector(target); if (el) el.classList.add('next');
  }
  let t; $('#q').addEventListener('input', () => { voiceIds = null; clearTimeout(t); t = setTimeout(load, 120); });
  // microphone inside the search box: the products that sound like what was said
  bindMic($('#qmic'), async (alts) => {
    let r; try { r = await eng.products.voice(alts, 8); } catch { r = { items: [] }; }
    const heard = (alts[0]?.t || '').trim();
    if (!r.items.length) return toast(`لا نتيجة لـ «${heard}»`, true, 2200);
    voiceIds = new Set(r.items.map((x) => x.product.id)); $('#q').value = `🎤 ${r.alts?.[0]?.t || heard}`; load();
  }, () => app.cfg?.voice_lang, () => false);

  // ---- edit one product (owner): name, number, prices, quantity. Every change is journaled.
  function edit(p) {
    openModal({
      title: `تعديل المنتج · ${p.sku}`, tall: true,
      html: `<div class="lbl">اسم المنتج</div><input id="n" class="inp" value="${esc(p.name)}">
        <div class="row"><div style="flex:1"><div class="lbl">الصنف (رقم المنتج يقترحه البرنامج)</div><input id="s" class="inp" inputmode="numeric" maxlength="1" dir="ltr" value="${catOf(p.sku)}" ${can.manage_stock ? '' : 'disabled'}><div class="muted" id="cpv" dir="ltr" style="font-size:.85rem;margin-top:2px">${p.sku}</div></div>
          <div style="flex:1"><div class="lbl">الكمية</div><input id="q" class="inp" inputmode="decimal" value="${qtyStr(p.qty) || 0}" ${can.manage_stock ? '' : 'disabled'}></div></div>
        <div class="row"><div style="flex:1"><div class="lbl">سعر الشراء</div><input id="pa" class="inp" inputmode="decimal" value="${price4(p.purchase_price) || 0}" ${can.edit_purchase_price ? '' : 'disabled'}></div>
          <div style="flex:1"><div class="lbl">سعر البيع</div><input id="pv" class="inp" inputmode="decimal" value="${price4(p.sale_price) || 0}" ${can.edit_sale_price ? '' : 'disabled'}></div></div>
        ${synBlock(syn[p.id])}
        <div class="err" id="err"></div>`,
      buttons: [{ label: 'إلغاء' },
        ...(can.manage_stock ? [{ label: 'حذف', cls: 'red', onClick: async (close, m) => {
          if (!(await confirmBox('حذف المنتج', `حذف «${p.name}»؟ يبقى رقمه محجوزاً ولا يُعطى لمنتج آخر.`, 'حذف', 'إلغاء'))) return false;
          try { await eng.products.remove(p.id); toast('تم الحذف'); load(); } catch (e) { m.querySelector('#err').textContent = errText(e); return false; }
        } }] : []),
        { label: 'حفظ', cls: 'gold', onClick: async (close, m) => {
          const v = (id) => m.querySelector(id).value.trim();
          try {
            const patch = {};
            if (v('#n') !== p.name) patch.name = v('#n');
            if (can.manage_stock && v('#s') !== catOf(p.sku)) {                          // only the category is asked: the number is the smallest free one of that category
              if (!/^[0-9]$/.test(v('#s'))) throw Object.assign(new Error('BAD_CATEGORY'), { code: 'BAD_CATEGORY' });
              patch.sku = await eng.products.nextCode(v('#s'));
            }
            if (can.edit_purchase_price && v('#pa') !== (price4(p.purchase_price) || '0')) patch.purchasePrice = v('#pa');
            if (can.edit_sale_price && v('#pv') !== (price4(p.sale_price) || '0')) patch.salePrice = v('#pv');
            if (Object.keys(patch).length) await eng.products.update(p.id, patch);
            if (can.manage_stock && v('#q') !== (qtyStr(p.qty) || '0')) await eng.products.setQty(p.id, v('#q'));
            if (v('#syn') !== (syn[p.id] || []).join(' - ')) await eng.products.setSynonyms(p.id, v('#syn'));
            toast('تم الحفظ'); load();
          } catch (e) { m.querySelector('#err').textContent = errText(e) + (e.details?.sku ? ` (رقم ${e.details.sku})` : ''); return false; }
        } }],
      onOpen: (m) => {
        m.querySelectorAll('input').forEach((i) => i.addEventListener('focus', () => i.select())); bindSynMic(m);
        const s = m.querySelector('#s'), pv = m.querySelector('#cpv');                // the code that the category will give, shown while typing
        s.addEventListener('input', async () => {
          const c = s.value.trim();
          if (!/^[0-9]$/.test(c)) { pv.textContent = ''; return; }
          pv.textContent = c === catOf(p.sku) ? p.sku : await eng.products.nextCode(c).catch(() => '');
        });
      },
    });
  }

  // ---- synonyms: what the sellers really say (جبص = جبس = كبس). Typed or dictated; separated by - or a new line; "مسمار 5/6/7" = three words.
  const synBlock = (list = []) => `<div class="lbl">المرادفات (الأول هو اسم المنتج، ثم ما ينطقه البائع)</div>
    <textarea id="syn" class="inp" rows="3" dir="auto" placeholder="جبص - جبس - كبس">${esc(list.join(' - '))}</textarea>
    ${app.cfg?.voice_search !== false && voiceSupported() ? '<div class="row" style="align-items:center;gap:8px"><button type="button" class="s-mic" id="synmic">🎤</button><span class="muted" style="font-size:.8rem">اضغط وانطق كلمة، فتُضاف إلى القائمة</span></div>' : ''}`;
  function bindSynMic(m) {
    const ta = m.querySelector('#syn');
    bindMic(m.querySelector('#synmic'), (alts) => { const w = (alts[0]?.t || '').trim(); if (w) { ta.value = ta.value.trim() ? `${ta.value.trim()} - ${w}` : w; } }, () => app.cfg?.voice_lang, () => false);
  }
  // an employee (no right to edit the product) can still teach the program new words
  function synOnly(p) {
    openModal({ title: `مرادفات · ${p.name}`, tall: true, html: `${synBlock(syn[p.id])}<div class="err" id="err"></div>`,
      buttons: [{ label: 'إلغاء' }, { label: 'حفظ', cls: 'gold', onClick: async (close, m) => {
        try { await eng.products.setSynonyms(p.id, m.querySelector('#syn').value); toast('تم الحفظ'); load(); }
        catch (e) { m.querySelector('#err').textContent = errText(e); return false; }
      } }],
      onOpen: (m) => bindSynMic(m) });
  }

  // ---- products that do not exist in this shop (quantity 0 and both prices 0): hide them, or delete them (the codes stay reserved)
  $('#clean')?.addEventListener('click', async () => {
    const n = await eng.products.emptyCount();
    openModal({
      title: 'المنتجات غير الموجودة في محلك', tall: true,
      html: `<div class="muted" style="font-size:.9rem">هي المنتجات التي كميتها وسعراها صفر (مثل منتجات القاموس التي لا تبيعها).<br>عددها الآن: <b>${n}</b></div>
        <label class="sw"><span>إخفاؤها (من المخزون والبيع والبحث الصوتي)</span><input type="checkbox" id="hideE" ${app.cfg?.hide_empty ? 'checked' : ''}></label>
        <div class="muted" style="font-size:.8rem">الإخفاء لا يحذف شيئاً، وأي منتج تضع له سعراً أو كمية يظهر من جديد. أطفئه عندما تريد إكمال الجرد.</div>
        <div class="err" id="err"></div>`,
      buttons: [{ label: 'إغلاق' }, ...(n ? [{ label: `حذف ${n} منتج`, cls: 'red', onClick: async (close, m) => {
        if (!(await confirmBox('حذف المنتجات غير الموجودة', `حذف ${n} منتج كميتها وسعراها صفر؟ تبقى أرقامها محجوزة، ويمكن استرجاعها من «المنتجات المحذوفة».`, 'حذف', 'إلغاء'))) return false;
        try { const r = await eng.products.removeEmpty(); toast(`حُذف ${r.removed} منتج`); load(); }
        catch (e) { m.querySelector('#err').textContent = errText(e); return false; }
      } }] : [])],
      onOpen: (m) => m.querySelector('#hideE').addEventListener('change', async (e) => {
        try { await eng.settings.set('hide_empty', e.target.checked); app.cfg.hide_empty = e.target.checked; load(); }
        catch (er) { e.target.checked = !e.target.checked; m.querySelector('#err').textContent = errText(er); }
      }),
    });
  });

  // paste the dictionary table (2 columns from Excel: product name <- synonyms). Words are added, nothing is erased.
  $('#pastesyn')?.addEventListener('click', () => openModal({
    title: 'لصق القاموس', tall: true,
    html: `<div class="muted" style="font-size:.85rem">الصق عمودين من Excel: الاسم (كما في المخزون) ← المرادفات.<br>الفاصل بين المرادفات: - أو فاصلة. و«مسمار 5/6/7» تصبح ثلاث كلمات.</div>
      <textarea id="ta" class="inp" rows="9" dir="auto" placeholder="الصق هنا…"></textarea><div class="muted" id="cnt" style="font-size:.8rem"></div><div class="err" id="err"></div>`,
    buttons: [{ label: 'إلغاء' }, { label: 'استيراد', cls: 'gold', onClick: async (close, m) => {
      const rows = [];
      for (const line of m.querySelector('#ta').value.split('\n')) {
        const c = line.replace(/\r/g, '').split(/\t|;/).map((x) => x.trim());
        if (!c[0] || !c[1] || c[1] === 'المرادفات') continue;                                  // empty synonyms / header line
        rows.push({ name: c[0], synonyms: c.slice(1).join(' - ') });
      }
      if (!rows.length) { m.querySelector('#err').textContent = 'الصق جدول الاسم والمرادفات أولاً'; return false; }
      try {
        const r = await eng.products.importSynonyms(rows);
        toast(`حُدّث ${r.products} منتج · أُضيفت ${r.words} كلمة`, false, 3500); load();
        if (r.missing.length) { m.querySelector('#err').textContent = `غير موجودة في المخزون (${r.missing.length}): ${r.missing.slice(0, 6).join('، ')}${r.missing.length > 6 ? '…' : ''}`; return false; }
      } catch (e) { m.querySelector('#err').textContent = errText(e); return false; }
    } }],
    onOpen: (m) => { const ta = m.querySelector('#ta'), cnt = m.querySelector('#cnt'); ta.addEventListener('input', () => { const n = ta.value.split('\n').filter((l) => l.trim()).length; cnt.textContent = n ? `${n} سطر` : ''; }); ta.focus(); },
  }));

  // deleted products are never lost: their number stays reserved and they can be brought back
  $('#trash')?.addEventListener('click', async () => {
    const rows = await eng.products.deleted();
    const { el } = openModal({ title: 'المنتجات المحذوفة', tall: true,
      html: rows.length ? rows.map((p) => `<div class="row" style="direction:ltr;align-items:center;gap:8px;margin:4px 0"><b>${p.sku}</b><span dir="auto" style="flex:1">${esc(p.name)}</span><button class="btn gold" data-id="${p.id}">استعادة</button></div>`).join('') + '<div class="err" id="err"></div>' : '<div class="muted">لا منتجات محذوفة</div>',
      buttons: [{ label: 'إغلاق' }] });
    el.querySelectorAll('button[data-id]').forEach((b) => b.addEventListener('click', async () => {
      try { await eng.products.restore(b.dataset.id); b.closest('.row').remove(); toast('تمت الاستعادة'); load(); }
      catch (e) { const er = el.querySelector('#err'); if (er) er.textContent = errText(e); }
    }));
  });
  $('#add')?.addEventListener('click', () => openProductForm(app, { onDone: load }));

  // Paste from Excel. ONE column (names only) is enough: the category is chosen here, prices and quantity are 0.
  // Several columns still work: code ; name ; purchase price ; sale price ; quantity (a missing code takes the chosen category).
  $('#paste')?.addEventListener('click', () => openModal({
    title: 'لصق من Excel', tall: true,
    html: `<div class="muted" style="font-size:.85rem">الصق عمود أسماء المنتجات فقط من Excel. سعر الشراء وسعر البيع والكمية = 0 تلقائياً، وتُعدَّل لاحقاً.<br>الأسطر الفارغة تُتجاهل، والمكرر يبقى مرة واحدة.</div>
      <div class="lbl">الصنف (إلزامي)</div>
      <select id="cat" class="inp"><option value="">— اختر الصنف —</option>${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option value="${n}">${n}${(app.cfg?.categories || {})[n] ? ' · ' + esc(app.cfg.categories[n]) : ''}</option>`).join('')}</select>
      <textarea id="ta" class="inp" rows="7" dir="auto" placeholder="الصق هنا…"></textarea>
      <div class="muted" id="cnt" style="font-size:.8rem"></div><div class="err" id="err"></div>
      <div class="muted" style="font-size:.78rem">متقدم: يمكن لصق 5 أعمدة (الرقم ← المنتج ← الشراء ← البيع ← الكمية)، وملف التصدير يُعاد استيراده كما هو.</div>`,
    buttons: [{ label: 'إلغاء' }, { label: 'استيراد', cls: 'gold', onClick: async (close, m) => {
      const cat = m.querySelector('#cat').value, rows = [];
      for (const line of m.querySelector('#ta').value.split('\n')) {
        const c = line.replace(/\r/g, '').split(/\t|;/).map((x) => x.trim());
        while (c.length > 1 && !c[c.length - 1]) c.pop();                                                                    // trailing empty cells
        if (!c[0] && !c[1]) continue;
        if (c.length === 1) { rows.push({ name: c[0], cat, purchasePrice: '0', salePrice: '0', qty: '0' }); continue; }       // names only
        if (!c[1]) continue;
        if (c[0] && !/^\d+$/.test(c[0])) continue;                                                                           // header line
        rows.push({ sku: c[0] || undefined, name: c[1], cat, purchasePrice: c[2] || '0', salePrice: c[3] || '0', qty: c[4] || '0' });
      }
      if (!rows.length) { m.querySelector('#err').textContent = 'الصق أسماء المنتجات أولاً'; return false; }
      if (!cat && rows.some((r) => !r.sku)) { m.querySelector('#err').textContent = 'اختر الصنف أولاً'; return false; }
      try { const r = await eng.products.import(rows); toast(`أُضيف ${r.created}${r.filled ? ` · عُبّئ ${r.filled}` : ''} · تُجوهل ${r.skipped.length}`, false, 3500); load(); }
      catch (e) { m.querySelector('#err').textContent = errText(e); return false; }
    } }],
    onOpen: (m) => {
      const ta = m.querySelector('#ta'), cnt = m.querySelector('#cnt');
      ta.addEventListener('input', () => { const n = ta.value.split('\n').filter((l) => l.trim()).length; cnt.textContent = n ? `${n} سطر` : ''; });
      ta.focus();
    },
  }));

  // ---- CSV for Excel (UTF-8 with BOM so Arabic names display correctly)
  $('#csv')?.addEventListener('click', async () => {
    try {
      const csv = await eng.products.exportCsv();
      const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `stock-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('تم تصدير المخزون');
    } catch (e) { toast(errText(e), true); }
  });
  load();
}
