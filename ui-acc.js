// Administration screen: every block is a plain button; its details open right under it (one at a time).
import { esc } from './ui-core.js';

export function accordion(root, app) {
  for (const card of [...root.children]) {
    if (!card.classList?.contains('card') || card.id === 'trend') continue;
    const head = card.querySelector(':scope > .grp');
    const title = card.id === 'syncCard' ? 'المزامنة' : (head?.textContent || '').trim() || 'تفاصيل';
    const wrap = document.createElement('div');
    wrap.className = 'acc'; wrap.dataset.k = title;
    if (card.style.gridColumn) wrap.style.gridColumn = card.style.gridColumn;
    const btn = document.createElement('button');
    btn.className = 'accb'; btn.dataset.acc = title;
    btn.innerHTML = `<span>${esc(title)}</span><b class="accv" dir="ltr">${esc(card.dataset.val || '')}</b><i>▾</i>`;
    card.before(wrap); wrap.append(btn, card);               // the block is MOVED, so its buttons keep working
    card.classList.add('accbody');
    const open = app.adminOpen === title;
    card.hidden = !open; wrap.classList.toggle('open', open);
  }
}

export function toggleAcc(root, btn, app) {
  const k = btn.dataset.acc, was = app.adminOpen === k;
  app.adminOpen = was ? null : k;
  root.querySelectorAll('.acc').forEach((w) => { const o = w.dataset.k === app.adminOpen; w.classList.toggle('open', o); w.querySelector('.accbody').hidden = !o; });
  if (!was) btn.scrollIntoView({ block: 'start', behavior: 'smooth' });
}
