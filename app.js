// Boot, router, session. Screens live in ui-*.js
import { createMemoryStore, createAuth, createEngine } from './index.js';
import { openPersist } from './idb-persist.js';
import { createSync, supabaseTransport } from './sync.js';
import { SUPABASE } from './sync-config.js';
import { renderLinkDevice, renderAdopting, NOTICE_KEY } from './ui-sync.js';
import { APP_VERSION } from './version.js';
import './viewport.js';
import { holdSingleWindow, startOtherStore, touchesCatalogue } from './background.js';
import { shareCatalog } from './catalog.js';
import { STORE_ID, dbName, listStores, recoverStores, rememberName, selectStore } from './stores.js';
import './inputs.js';
import { toast } from './ui-core.js';
import { renderLogin, renderSetup } from './ui-login.js';
import { renderHome, renderSoon } from './ui-home.js';
import { renderPc, ensureShell, menuOf } from './ui-pc.js';
import { renderSale } from './ui-sale.js';
import { renderCalc } from './ui-calc.js';
import { renderPurchase } from './ui-purchase.js';
import { renderReturn } from './ui-returns.js';
import { renderInvoices } from './ui-invoices.js';
import { renderDebts } from './ui-debts.js';
import { renderDebtsHub, renderReturnsHub } from './ui-hub.js';
import { renderExpenses } from './ui-expenses.js';
import { renderCash } from './ui-cash.js';
import { renderStock } from './ui-stock.js';
import { renderAdmin } from './ui-admin.js';
import { renderCraftsmen } from './ui-craftsmen.js';

const SCREENS = { login: renderLogin, setup: renderSetup, linkdevice: renderLinkDevice, adopting: renderAdopting, home: renderHome, soon: renderSoon, sale: renderSale, calc: renderCalc, purchase: renderPurchase, return: renderReturn, invoices: renderInvoices, debts: renderDebts, debtshub: renderDebtsHub, returnshub: renderReturnsHub, expenses: renderExpenses, cash: renderCash, stock: renderStock, craftsmen: renderCraftsmen, admin: renderAdmin };
export const app = { screen: null, updatePending: false };

// a pressed button changes colour at once (touch screens: :active is too short to see)
document.addEventListener('pointerdown', (e) => { const b = e.target.closest('button'); if (!b || b.disabled) return; b.classList.add('pressed'); setTimeout(() => b.classList.remove('pressed'), 280); }, true);

const deviceId = localStorage.getItem('buyn_device_id') || (() => { const id = crypto.randomUUID(); localStorage.setItem('buyn_device_id', id); return id; })();

app.go = async (name, params = {}) => {
  if (name === 'admin' && app.sync?.role === 'secondary') { toast('الإعدادات والإدارة من الجهاز الرئيسي فقط', true, 3000); name = 'home'; }      // linked devices never reach administration
  app.screen = name;
  const wide = !!app.session && name !== 'login' && name !== 'setup' && matchMedia('(min-width:900px)').matches;
  if (!wide) document.body.classList.remove('pcmode');
  else { if (name === 'sale' || name === 'calc') name = 'home'; ensureShell(app, menuOf(name, params)); }       // computer: shell always there
  if (name === 'home' && wide) { try { return await renderPc(app); } catch (e) { console.error(e); toast(e.message || 'خطأ', true, 4000); return; } }
  if (name === 'home' && app.updatePending) return applyUpdate();
  try { await SCREENS[name](app, params); }
  catch (e) { console.error(e); toast(e.message || 'خطأ', true, 4000); }
};

app.startSession = async (session) => {
  app.session = session;
  app.engine = createEngine({ store: app.store, session, deviceId, mainOnly: () => app.sync?.role !== 'secondary' });
  await app.engine.settings.init();
  await shareWithOtherStore().catch((e) => { console.error(e); toast('تعذّرت مشاركة قائمة المنتجات بين المتجرين', true, 4000); });
  await app.engine.products.seedDictionary().catch(() => {});                      // a new shop gets the products of the dictionary (owner only, once per dictionary version)
  app.cfg = await app.engine.settings.get();
  rememberName(app.cfg.store_name);
  app.go('home');
};
// shared catalogue of the two shops. A linked secondary device never does it: its main device does, then synchronises.
async function shareWithOtherStore() {
  const other = listStores().find((s) => !s.current);
  if (!other || app.sync?.role === 'secondary') return;
  const r = await shareCatalog(await (await openPersist(dbName(other.id))).load(), app.store);
  if (r.conflicts.length) toast(`${r.conflicts.length} منتج لم يُنسخ لأن رقمه أو اسمه مستعمل لمنتج آخر: ${r.conflicts.slice(0, 3).join('، ')}`, true, 6000);
}
app.refreshCfg = async () => { app.cfg = await app.engine.settings.get(); rememberName(app.cfg.store_name); };
app.logout = () => {
  app.session = null; app.engine = null; app.cfg = null;
  document.body.classList.remove('pcmode'); document.getElementById('app').innerHTML = '';          // the computer shell is rebuilt for the next account
  app.go('login');
  // Exit = end the session, then close the app. The session is cleared FIRST: if the platform refuses to close the window
  // (a browser tab, iOS), the login screen that stays protects the data exactly as before.
  if (listStores().length > 1) return;          // two shops: stay on the screen where the shop is chosen
  try { window.close(); } catch { /* closing not allowed here */ }
};

// ------------------------------------------------------------- updates (applied only on the home screen)
async function checkUpdate() {
  try {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    const v = (await r.json()).version;
    if (v && v !== APP_VERSION) { app.updatePending = true; if (app.screen === 'home' || app.screen === 'login') applyUpdate(); }
  } catch { /* offline: nothing to do */ }
}
function applyUpdate() { toast('تم تحديث البرنامج'); setTimeout(() => location.reload(), 600); }

const TEST_CODE = 'buyN-open';          // code used by the test versions (no sign-in): never accepted as a real password
const STATE = { idle: 'متزامن ✓', syncing: 'يُزامن…', offline: 'بدون إنترنت', error: 'خطأ في المزامنة', badcode: 'رمز الربط غير صحيح', off: 'غير مربوط بأجهزة' };
const otherText = () => (app.other ? `${app.other.name}: ${STATE[app.other.state] || ''}${app.other.pending ? ` (${app.other.pending} بانتظار الإرسال)` : ''}` : '');
app.otherText = otherText;
async function boot() {
  if (!(await holdSingleWindow())) {
    document.getElementById('app').innerHTML = '<div class="center"><div>البرنامج مفتوح في نافذة أخرى. أغلقها ثم أعد المحاولة.</div><button class="btn gold" id="retry">إعادة المحاولة</button></div>';
    document.getElementById('retry').onclick = () => location.reload();
    return;
  }
  const persist = await openPersist(dbName());
  const state = await persist.load();
  await recoverStores();
  // a secondary device stays on the shop it is linked to
  const other = listStores().find((s) => !s.current);
  app.otherRole = other ? await (await openPersist(dbName(other.id))).meta.get('role', null) : null;
  const myRole = await persist.meta.get('role', null);
  if (app.otherRole === 'secondary' && myRole !== 'secondary' && myRole !== 'main') { selectStore(other.id); location.reload(); return; }
  app.persist = persist;
  // every write goes to disk first; on the MAIN device, clearing tables or restoring a backup also tells the sync to replace the server copy
  const persistAndNote = async (changes, opts) => {
    await persist.persist(changes, opts);
    if (touchesCatalogue(changes)) app.catalogueChanged?.();
    if (!opts?.remote && changes.some((c) => c.op === 'wipe' || c.op === 'clear')) app.sync?.noteBigChange().catch(() => {});
  };
  app.store = createMemoryStore(Object.keys(state).length ? state : undefined, { persist: persistAndNote });
  app.sync = createSync({ store: app.store, meta: persist.meta, deviceId, deviceName: `جهاز ${deviceId.slice(0, 4)}`,
    transport: SUPABASE.url && SUPABASE.key ? supabaseTransport(SUPABASE) : null,
    onDetached: () => { sessionStorage.setItem(NOTICE_KEY, 'تم فصل هذا الجهاز ومُسحت كل بياناته'); location.reload(); } });
  await app.sync.start();
  startOtherStore(app, { deviceId, transport: SUPABASE.url && SUPABASE.key ? supabaseTransport(SUPABASE) : null,
    onConflicts: (n) => toast(`${n} منتج برقم أو اسم متعارض بين المتجرين لم يُنسخ`, true, 5000),
    onStatus: (other, st) => { app.other = { name: other.name, ...st }; const el = document.getElementById('otherStore'); if (el) el.textContent = otherText(); } }).catch((e) => console.error(e));
  const notice = sessionStorage.getItem(NOTICE_KEY); if (notice) { sessionStorage.removeItem(NOTICE_KEY); setTimeout(() => toast(notice, false, 4500), 400); }
  app.auth = createAuth({ store: app.store, deviceId });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  setInterval(checkUpdate, 60 * 60 * 1000);
  checkUpdate();
  // Sign-in: the owner's password and one password per employee (the password decides the role).
  // First launch: the owner creates his password. A device made by an earlier test version still has the fixed internal
  // code: the owner is asked to replace it before anything else.
  if (await app.sync.isAdopting()) return app.go('adopting');          // a linked device that has not finished downloading the main device's data
  if (!(await app.auth.hasOwner())) return app.go('setup');
  if (await app.auth.codeMatches(TEST_CODE)) return app.go('setup', { replace: true });
  app.go('login');
}
boot().catch((e) => { console.error(e); document.getElementById('app').innerHTML = `<div class="center"><div class="err">تعذّر تشغيل البرنامج: ${e.message}</div></div>`; });
window.__app = app;           // handy for debugging / tests
