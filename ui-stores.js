// Choosing between the shops of this device (login and first-setup screens).
import { $, confirmBox, esc } from './ui-core.js';
import { listStores, selectStore, addSecondStore } from './stores.js';

export const storeBar = () => {
  const l = listStores();
  return l.length < 2 ? '' : `<div style="display:flex;gap:8px;width:100%;max-width:300px">${l.map((s) =>
    `<button class="btn ${s.current ? 'gold' : ''}" data-store="${s.id}" aria-pressed="${s.current}" style="flex:1">${esc(s.name)}</button>`).join('')}</div>`;
};
const open = (id) => { selectStore(id); location.reload(); };
export function bindStoreBar() {
  document.querySelectorAll('[data-store]').forEach((b) => { b.onclick = () => { if (b.getAttribute('aria-pressed') !== 'true') open(b.dataset.store); }; });
}
export async function createSecondStore() {
  if (!(await confirmBox('إضافة متجر ثان', 'متجر مستقل تماماً: مخزونه وفواتيره وصندوقه وديونه وحساباته ومزامنته. متجرك الحالي لا يتغير.', 'إضافة', 'إلغاء'))) return;
  addSecondStore(); open('s2');
}
