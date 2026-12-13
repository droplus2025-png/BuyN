// The shops of this device. Only the OWNER, on the MAIN device, moves between them.
import { confirmBox, esc } from './ui-core.js';
import { listStores, selectStore, addSecondStore } from './stores.js';

const open = (id) => { selectStore(id); location.reload(); };
const other = () => listStores().find((s) => !s.current);
export const canSwitch = (app) => !!other() && app.session?.role === 'owner' && !(app.sync?.role === 'secondary' && app.otherRole !== 'main');
export const switchHtml = (app) => (canSwitch(app) ? `<button class="btn" data-switch>⇄ ${esc(other().name)}</button>` : '');
export function bindSwitch() {
  document.querySelectorAll('[data-switch]').forEach((b) => { b.onclick = async () => {
    const s = other();
    if (await confirmBox('تبديل المتجر', `ستخرج من هذا المتجر وتدخل «${s.name}» بكلمة مروره.`, 'تبديل', 'إلغاء')) open(s.id);
  }; });
}
// new shop without an owner yet: the way back
export const backHtml = () => (other() ? '<button class="btn" id="backStore" style="min-width:200px">رجوع إلى المتجر الآخر</button>' : '');
export const bindBack = () => { const b = document.getElementById('backStore'); if (b) b.onclick = () => open(other().id); };

export async function createSecondStore() {
  if (!(await confirmBox('إضافة متجر ثان', 'متجر يشارك الأول أسماء المنتجات وأصنافها وأرقامها، وله أسعاره ومخزونه وفواتيره وصندوقه وديونه وحساباته ومزامنته. متجرك الحالي لا يتغير.', 'إضافة', 'إلغاء'))) return;
  addSecondStore(); open('s2');
}
