// Computer only: the two merged menu entries.
//   « ديون »     : customers' debts (right) | suppliers' dues (left)
//   « مرتجعات » : return from a customer (right) | return to a supplier (left)
// No title plate here: the two gold boxes at the top ARE the titles (name of the side + its total).
// One line per invoice: number · NAME (the clear part) · date · amount. A tap opens the usual screen (list | details) for that side only:
// the other side disappears. A gold box opens the usual screen without any selection (search, « الكل (مسدَّدة) », previous debt...).
import { mount, $, esc, money } from './ui-core.js';

const when = (iso) => new Date(iso).toLocaleString('ar-MA-u-nu-latn', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const line = ({ no, name, at, amt, extra = '' }) => `<span class="hub-no">${esc(no)}</span><span class="hub-name">${esc(name)}</span><span class="hub-at">${at ? when(at) : ''}${extra}</span><span class="hub-amt">${money(amt)}</span>`;

function hub(app, { note, sides }) {
  mount(`<div class="screen">${'' /* no header: the gold boxes are the titles */}<div class="body">${sides.map((s, i) => `
    <div class="pcx-${i ? 'b' : 'a'} hub-side" id="hub${i}"><button class="hub-head" type="button"><span class="hub-t">${esc(s.title)}</span><b class="hub-sum"></b></button>
      <div class="hub-body"><input class="inp hub-q" placeholder="🔍 ${esc(s.ph)}" autocomplete="off"><div class="hub-list"></div></div></div>`).join('')}</div></div>`);
  const nt = $('#note'); if (nt) nt.textContent = note;
  sides.forEach((s, i) => {
    const root = $(`#hub${i}`), q = root.querySelector('.hub-q'), list = root.querySelector('.hub-list'), sum = root.querySelector('.hub-sum');
    let rows = [];
    async function paint() {
      const r = await s.fetch(q.value.trim());
      rows = r.rows; sum.textContent = r.sum ?? '';
      list.innerHTML = rows.length ? rows.map((x, j) => `<button class="res hub-row" type="button" data-j="${j}">${s.row(x)}</button>`).join('') : `<div class="muted" style="padding:14px">${esc(s.empty)}</div>`;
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
    let cache = null;                                           // the statements are read once per visit, typing in the search only filters
    const all = async () => cache ||= (async () => {
      const parties = await (cust ? eng.reports.customers() : eng.reports.suppliers());
      const owing = parties.filter((p) => p.balance > 0);
      const lines = (await Promise.all(owing.map(async (p) => (await eng.reports.partyStatement(cust ? { customer_id: p.id } : { supplier_id: p.id }))
        .filter((i) => i.remaining > 0).map((i) => ({ ...i, party: p }))))).flat().sort((a, b) => a.created_at.localeCompare(b.created_at));   // the oldest first: it is paid first
      return { lines, sum: money(parties.reduce((a, p) => a + Math.max(p.balance, 0), 0)) };
    })();
    return {
      title: cust ? 'ديون الزبناء' : 'مستحقات الموردين', ph: 'بحث بالاسم أو الهاتف أو رقم الفاتورة', empty: cust ? 'لا ديون — كل شيء مسدَّد ✓' : 'لا مستحقات — كل شيء مسدَّد ✓',
      async fetch(text) {
        const { lines, sum } = await all(), q = text.toLowerCase(), digits = text.replace(/\D/g, '');
        return { sum, rows: lines.filter((i) => !q || i.party.name.toLowerCase().includes(q) || i.invoice_no.includes(q) || (digits.length >= 3 && i.party.phone_norm.includes(digits.replace(/^0+/, '')))) };
      },
      row: (i) => line({ no: i.invoice_no, name: i.party.name, at: i.created_at, amt: i.remaining }),
      pick: (i) => app.go('debts', { mode, open: i.party.id }),
      open: () => app.go('debts', { mode }),
    };
  };
  hub(app, { note: 'اختر فاتورة لعرض تفاصيل صاحبها', sides: [side('customer'), side('supplier')] });
}

export function renderReturnsHub(app) {
  const eng = app.engine;
  const side = (mode) => {
    const cust = mode === 'customer', types = cust ? ['sale', 'quick_sale'] : ['purchase'];
    return {
      title: cust ? 'إرجاع من زبون' : 'إرجاع للمورد', ph: `رقم الفاتورة أو اسم / هاتف ${cust ? 'الزبون' : 'المورد'}`, empty: 'لا فواتير مطابقة',
      async fetch(text) { const rows = await eng.reports.searchInvoices({ text, types, limit: 80 }); return { rows, sum: `${rows.length} فاتورة` }; },
      row: (i) => line({ no: i.invoice_no, name: i.party_name || (cust ? 'بدون اسم' : 'بدون مورد'), at: i.created_at, amt: i.total, extra: i.is_modified ? ' · معدلة' : '' }),
      pick: (i) => app.go('return', { mode, invoice: i.id }),
      open: () => app.go('return', { mode }),
    };
  };
  hub(app, { note: 'اختر الفاتورة المراد إرجاع منتجاتها', sides: [side('customer'), side('supplier')] });
}
