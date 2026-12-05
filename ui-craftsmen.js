// Craftsmen list: search + add on the first row, one line per craftsman (name · trade · district · WhatsApp), details on tap (phone, edit, delete). Deleted ones: button at the bottom.
// One button per trade in use: a tap shows only that trade (computer: in the right-hand surface, under the buttons; phone: the list itself is filtered).
import { mount, $, esc, header, toast, errText, openModal, confirmBox } from './ui-core.js';

export async function renderCraftsmen(app) {
  const eng = app.engine;
  let showDeleted = false, trade = '';                                                      // trade = the selected trade button ('' = none)
  // first row: search + add. One line per craftsman (name · trade · district · WhatsApp); a tap opens the details.
  // The list of deleted craftsmen is reached from the button at the bottom.
  const pc = document.body.classList.contains('pcmode');                                   // computer: right = title, search, buttons / left = the list
  const top = '<div class="cr-top"><input id="q" class="inp" placeholder="🔍 بحث" autocomplete="off" aria-label="بحث بالاسم أو الحرفة أو الحي أو الهاتف"><button class="btn gold" id="add">+ إضافة</button></div>';
  const del = '<button class="btn" id="toggleDel">🗑 الحرفيون المحذوفون</button>';
  const tradeBtns = '<div class="chips cr-trades" id="trades"></div>';
  mount(pc ? `<div class="screen">${header('قائمة الحرفيين')}<div class="body pcs"><div class="pcs-side pcx-a">${top}${del}${tradeBtns}<div id="tlist" class="cr-list" hidden></div></div>
      <div class="pcs-main pcx-b"><div id="list" class="cr-list"></div></div></div></div>`
    : `<div class="screen">${header('قائمة الحرفيين')}<div class="body col">${top}${tradeBtns}<div id="list" class="cr-list"></div>${del}</div></div>`);
  const back = $('#hdrBack'); if (back) back.onclick = () => app.go('home');

  async function load() {
    const q = $('#q').value.trim().toLowerCase(), digits = q.replace(/\D/g, '').replace(/^0+/, '');
    const rows = (await eng.craftsmen.list({ deleted: showDeleted })).filter((r) => !q
      || [r.name, r.trade, r.district || ''].some((x) => x.toLowerCase().includes(q)) || (digits.length >= 3 && r.phone_norm.includes(digits)));
    const trades = showDeleted ? [] : await eng.craftsmen.trades();
    if (!trades.includes(trade)) trade = '';
    $('#trades').innerHTML = trades.map((t) => `<button type="button" class="chip ${t === trade ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
    const mine = trade ? rows.filter((r) => r.trade === trade) : rows;
    paint($('#list'), pc ? rows : mine);                                                      // computer: the full list stays on the left
    if (pc) { $('#tlist').hidden = !trade; if (trade) paint($('#tlist'), mine); }              //           and the chosen trade is shown on the right
  }
  function paint(box, rows) {
    box.innerHTML = rows.length ? rows.map((r) => `
      <div class="card cr" data-id="${r.id}">
        <div class="cr-line" role="button" tabindex="0" aria-expanded="false">
          <span class="cr-name">${esc(r.name)}</span><span class="cr-trade">${esc(r.trade)}</span>
          <span class="cr-dist">${r.district ? esc(r.district) : '—'}</span>
          ${showDeleted ? '' : `<a class="cr-wa" href="https://wa.me/${r.phone_norm}" target="_blank" rel="noopener">واتساب</a>`}
        </div>
        <div class="cr-more">
          <div class="cr-phone"><span class="lbl">الهاتف</span><b dir="ltr">${esc(r.phone)}</b></div>
          <div class="row">${showDeleted ? '<button class="btn gold act" data-a="restore" style="flex:1">استرجاع</button>'
            : '<button class="btn act" data-a="edit" style="flex:1">تعديل</button><button class="btn red act" data-a="del" style="flex:1">حذف</button>'}</div>
        </div>
      </div>`).join('') : `<div class="muted" style="padding:14px">${showDeleted ? 'لا يوجد محذوفون' : 'لا يوجد حرفيون بعد'}</div>`;
    box.querySelectorAll('.cr').forEach((card) => {
      const line = card.querySelector('.cr-line');
      const toggle = () => {
        const open = !card.classList.contains('open');
        box.querySelectorAll('.cr.open').forEach((x) => { x.classList.remove('open'); x.querySelector('.cr-line').setAttribute('aria-expanded', 'false'); });
        card.classList.toggle('open', open); line.setAttribute('aria-expanded', String(open));
      };
      line.addEventListener('click', (e) => { if (!e.target.closest('.cr-wa')) toggle(); });          // the WhatsApp link only opens WhatsApp
      line.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
      card.querySelectorAll('button[data-a]').forEach((b) => b.addEventListener('click', () => act(b.dataset.a, rows.find((r) => r.id === card.dataset.id))));
    });
  }
  async function act(a, r) {
    try {
      if (a === 'edit') return form(r);
      if (a === 'del') { if (await confirmBox('حذف حرفي', `${r.name} — يمكن استرجاعه لاحقاً من «المحذوفون»`, 'حذف')) { await eng.craftsmen.remove(r.id); toast('تم الحذف'); } }
      else { await eng.craftsmen.restore(r.id); toast('تم الاسترجاع'); }
      load();
    } catch (e) { toast(errText(e), true, 3500); }
  }

  async function form(row = null) {
    const trades = await eng.craftsmen.trades();
    openModal({
      title: row ? 'تعديل حرفي' : 'إضافة حرفي',
      html: `<div style="display:flex;flex-direction:column;gap:8px">
        <input id="fn" class="inp" placeholder="الاسم" autocomplete="off" value="${esc(row?.name || '')}">
        <input id="ft" class="inp" placeholder="الحرفة (سباك، كهربائي...)" autocomplete="off" value="${esc(row?.trade || '')}">
        <div id="fts" class="chips" style="flex-wrap:wrap"></div>
        <input id="fp" class="inp" inputmode="tel" placeholder="الهاتف" autocomplete="off" value="${esc(row?.phone || '')}">
        <input id="fd" class="inp" placeholder="الحي (اختياري)" autocomplete="off" value="${esc(row?.district || '')}">
        <div class="err" id="ferr"></div></div>`,
      buttons: [{ label: 'إلغاء' }, { label: 'حفظ', cls: 'gold', onClick: async (close, m) => {
        const v = (id) => m.querySelector(id).value;
        try {
          const input = { name: v('#fn'), trade: v('#ft'), phone: v('#fp'), district: v('#fd') };
          if (row) await eng.craftsmen.update(row.id, input); else await eng.craftsmen.add(input);
          toast('تم الحفظ'); load();
        } catch (e) { m.querySelector('#ferr').textContent = errText(e); return false; }
      } }],
      onOpen: (m) => {
        const t = m.querySelector('#ft'), box = m.querySelector('#fts');
        const sug = () => {                                            // the trades already used: tap to fill (typing stays free)
          const q = t.value.trim().toLowerCase();
          const hits = trades.filter((x) => x.toLowerCase().includes(q) && x !== t.value.trim()).slice(0, 6);
          box.innerHTML = hits.map((x, i) => `<button type="button" class="chip" data-i="${i}">${esc(x)}</button>`).join('');
          box.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => { t.value = hits[Number(b.dataset.i)]; sug(); m.querySelector('#fp').focus(); }));
        };
        t.addEventListener('input', sug); sug(); m.querySelector('#fn').focus();
      },
    });
  }

  $('#trades').addEventListener('click', (e) => { const b = e.target.closest('.chip'); if (!b) return; trade = trade === b.dataset.t ? '' : b.dataset.t; load(); });
  $('#add').onclick = () => form();
  let timer; $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 150); });
  $('#toggleDel').onclick = () => {
    showDeleted = !showDeleted;
    $('#toggleDel').textContent = showDeleted ? '← الحرفيون' : '🗑 الحرفيون المحذوفون';
    $('#add').style.display = showDeleted ? 'none' : '';
    load();
  };
  load();
}
