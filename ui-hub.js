// Computer only: the two merged menu entries.
//   « ديون »     : customers' debts (right) | suppliers' dues (left)
//   « مرتجعات » : return from a customer (right) | return to a supplier (left)
// A tap on a person / an invoice of one side opens the usual screen (list | details) for that side only: the other side disappears.
// The heading of a side opens the usual screen without any selection (search, « الكل (مسدَّدة) », previous debt...).
import { mount, $, esc, header, money, fmtWhen } from './ui-core.js';

function hub(app, { title, note, sides }) {
  mount(`<div class="screen">${header(title)}<div class="body">${sides.map((s, i) => `
    <div class="pcx-${i ? 'b' : 'a'} hub-side" id="hub${i}"><button class="hub-head" type="button"><span>${esc(s.title)}</span><b class="hub-sum"></b></button>
      <input class="inp hub-q" placeholder="🔍 ${esc(s.ph)}" autocomplete="off"><div class="hub-list"></div></div>`).join('')}</div></div>`);
  $('#hdrBack').onclick = () => app.go('home');
  const nt = $('#note'); if (nt) nt.textContent = note;
  sides.forEach((s, i) => {
    const root = $(`#hub${i}`), q = root.querySelector('.hub-q'), list = root.querySelector('.hub-list'), sum = root.querySelector('.hub-sum');
    let rows = [];
    async function paint() {
      const r = await s.fetch(q.value.trim());
      rows = r.rows; sum.textContent = r.sum ?? '';
      list.innerHTML = rows.length ? rows.map((x, j) => `<button class="res" type="button" data-j="${j}" style="grid-template-columns:1fr auto">${s.row(x)}</button>`).join('') : `<div class="muted" style="padding:14px">${esc(s.empty)}</div>`;
    }
    list.addEventListener('click', (e) => { const b = e.target.closest('.res'); if (b) s.pick(rows[+b.dataset.j]); });
    root.querySelector('.hub-head').addEventListener('click', () => s.open());
    let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(paint, 150); });
    paint();
  });
}

export function renderDebtsHub(app) {
  const eng = app.engine;
  const side = (mode) => {
    const cust = mode === 'customer';
    return {
      title: cust ? 'ديون الزبناء' : 'مستحقات الموردين', ph: 'بحث بالاسم أو الهاتف', empty: cust ? 'لا ديون — كل شيء مسدَّد ✓' : 'لا مستحقات — كل شيء مسدَّد ✓',
      async fetch(text) {
        const all = await (cust ? eng.reports.customers() : eng.reports.suppliers());
        const q = text.toLowerCase(), digits = text.replace(/\D/g, '');
        const rows = all.filter((p) => p.balance > 0 && (!q || p.name.toLowerCase().includes(q) || (digits.length >= 3 && p.phone_norm.includes(digits.replace(/^0+/, '')))))
          .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
        return { rows, sum: money(all.reduce((a, p) => a + Math.max(p.balance, 0), 0)) };
      },
      row: (p) => `<span><b>${esc(p.name)}</b><br><span class="muted" dir="ltr" style="font-size:.85rem">${esc(p.phone)}${p.last_movement ? ' · ' + fmtWhen(p.last_movement) : ''}</span></span>
        <span class="p" style="font-size:1.25rem;color:var(--amber)">${money(p.balance)}</span>`,
      pick: (p) => app.go('debts', { mode, open: p.id }),
      open: () => app.go('debts', { mode }),
    };
  };
  hub(app, { title: 'ديون', note: 'اختر زبوناً أو مورداً لعرض فواتيره', sides: [side('customer'), side('supplier')] });
}

export function renderReturnsHub(app) {
  const eng = app.engine;
  const when = (iso) => new Date(iso).toLocaleString('ar-MA-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const side = (mode) => {
    const cust = mode === 'customer', types = cust ? ['sale', 'quick_sale'] : ['purchase'];
    return {
      title: cust ? 'إرجاع من زبون' : 'إرجاع للمورد', ph: `رقم الفاتورة أو اسم / هاتف ${cust ? 'الزبون' : 'المورد'}`, empty: 'لا فواتير مطابقة',
      async fetch(text) { return { rows: (await eng.reports.searchInvoices({ text, types })).slice(0, 80) }; },
      row: (i) => `<span><b style="color:var(--gold)">${esc(i.invoice_no)}</b> · ${esc(i.party_name || (cust ? 'بدون اسم' : ''))}<br><span class="muted" style="font-size:.8rem">${when(i.created_at)}${i.is_modified ? ' · معدلة' : ''}</span></span>
        <span class="p">${money(i.total)}</span>`,
      pick: (i) => app.go('return', { mode, invoice: i.id }),
      open: () => app.go('return', { mode }),
    };
  };
  hub(app, { title: 'مرتجعات', note: 'اختر الفاتورة المراد إرجاع منتجاتها', sides: [side('customer'), side('supplier')] });
}
