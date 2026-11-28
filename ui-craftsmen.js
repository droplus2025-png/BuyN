// Craftsmen list: name, trade, phone, district (optional), WhatsApp button. Add / edit / hide / restore.
import { mount, $, esc, header, toast, errText, openModal, confirmBox } from './ui-core.js';

export async function renderCraftsmen(app) {
  const eng = app.engine;
  let showDeleted = false;
  mount(`<div class="screen">${header('قائمة الحرفيين')}<div class="body col">
    <input id="q" class="inp" placeholder="🔍 بحث بالاسم أو الحرفة أو الحي أو الهاتف" autocomplete="off">
    <div class="chips"><button class="chip on" data-d="0">الحرفيون</button><button class="chip" data-d="1">المحذوفون</button></div>
    <button class="btn gold" id="add">+ إضافة حرفي</button>
    <div id="list" style="flex:1;overflow:auto;min-height:0;display:flex;flex-direction:column;gap:8px"></div></div></div>`);
  $('#hdrBack').onclick = () => app.go('home');

  async function load() {
    const q = $('#q').value.trim().toLowerCase(), digits = q.replace(/\D/g, '').replace(/^0+/, '');
    const rows = (await eng.craftsmen.list({ deleted: showDeleted })).filter((r) => !q
      || [r.name, r.trade, r.district || ''].some((x) => x.toLowerCase().includes(q)) || (digits.length >= 3 && r.phone_norm.includes(digits)));
    $('#list').innerHTML = rows.length ? rows.map((r) => `
      <div class="card" data-id="${r.id}" style="display:flex;flex-direction:column;gap:6px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b style="font-size:1.1rem">${esc(r.name)}</b><span class="pill">${esc(r.trade)}</span></div>
        <div class="muted" style="font-size:.9rem"><span dir="ltr">${esc(r.phone)}</span>${r.district ? ' · ' + esc(r.district) : ''}</div>
        <div class="row">${showDeleted ? '<button class="btn teal act" data-a="restore" style="flex:1">استرجاع</button>'
          : `<a class="btn teal act" href="https://wa.me/${r.phone_norm}" target="_blank" rel="noopener" style="flex:2;text-align:center;text-decoration:none">واتساب</a>
             <button class="btn act" data-a="edit" style="flex:1">تعديل</button><button class="btn act" data-a="del" style="flex:1">حذف</button>`}</div>
      </div>`).join('') : `<div class="muted" style="padding:14px">${showDeleted ? 'لا يوجد محذوفون' : 'لا يوجد حرفيون بعد'}</div>`;
    $('#list').querySelectorAll('button[data-a]').forEach((b) => b.addEventListener('click', () => act(b.dataset.a, rows.find((r) => r.id === b.closest('.card').dataset.id))));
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

  $('#add').onclick = () => form();
  let timer; $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 150); });
  document.querySelectorAll('.chip[data-d]').forEach((c) => c.addEventListener('click', () => {
    showDeleted = c.dataset.d === '1';
    document.querySelectorAll('.chip[data-d]').forEach((x) => x.classList.toggle('on', x === c));
    $('#add').style.display = showDeleted ? 'none' : '';
    load();
  }));
  load();
}
