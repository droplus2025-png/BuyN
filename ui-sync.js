// Sync screens: join as a secondary device (login screen) and the sync card of the main device (administration).
import { mount, $, esc, toast, openModal, confirmBox, fmtWhen } from './ui-core.js';
import { makeLinkCode } from './sync.js';

const WHY = { badcode: 'رمز الربط غير صحيح', revoked: 'تم فصل هذا الجهاز', network: 'لا يوجد اتصال بالإنترنت', taken: 'هذا الرمز مستعمل من جهاز رئيسي آخر',
  main_only: 'هذه العملية من الجهاز الرئيسي فقط', is_main: 'هذا الجهاز هو الرئيسي', weak: 'الرمز قصير', server: 'تعذّر الاتصال بالخادم' };
const why = (e) => (e?.kind === 'other_store' ? 'هذا الرمز يخص المتجر الآخر على هذا الجهاز' : WHY[e?.kind]) || e?.message || 'حدث خطأ';
export const NOTICE_KEY = 'buyn_notice';
const STATE = { off: 'غير مفعّلة', idle: 'متزامن ✓', syncing: 'جاري المزامنة…', offline: 'بدون اتصال (ستُرسل العمليات عند عودته)', badcode: 'رمز غير صحيح', error: 'خطأ' };

// ---- login screen -> "link this device to the main device"
export function renderLinkDevice(app) {
  const d = app.store.export();
  const has = d.invoices.length + d.products.length + d.customers.length + d.suppliers.length;
  mount(`<div class="screen"><div class="center">
    <img src="logo.png" alt=""><h2 style="margin:0;color:var(--gold)">ربط هذا الجهاز بالجهاز الرئيسي</h2>
    <div class="err" style="max-width:340px">⚠ سيتم مسح كل بيانات المتجر المفتوح الآن على هذا الجهاز (المنتجات، المخزون، الفواتير، الصندوق، الديون، الحسابات) واعتماد بيانات الجهاز الرئيسي بدلاً منها.</div>
    <div class="muted">أدخل رمز الربط الظاهر في الجهاز الرئيسي (الإدارة ← المزامنة)</div>
    <input id="code" class="inp" dir="ltr" placeholder="XXXX-XXXX-XXXX" autocomplete="off" style="text-align:center;max-width:300px">
    <div class="err" id="err"></div>
    <button class="btn gold big" id="go" style="min-width:200px">ربط ومسح بيانات هذا الجهاز</button>
    <button class="btn" id="back" style="min-width:200px">رجوع</button></div></div>`);
  $('#back').onclick = async () => app.go((await app.auth.hasOwner()) ? 'login' : 'setup');
  $('#go').onclick = async () => {
    const code = $('#code').value;
    if (!code.trim()) { $('#err').textContent = 'أدخل رمز الربط'; return; }
    const ok = await confirmBox('مسح بيانات هذا الجهاز', has ? `سيُحذف نهائياً: ${d.products.length} منتج و ${d.invoices.length} فاتورة وكل ما عليه. هل أنت متأكد؟` : 'سيُربط هذا الجهاز بالجهاز الرئيسي ويحمّل بياناته. متابعة؟', 'ربط ومسح', 'إلغاء');
    if (!ok) return;
    $('#go').disabled = true; $('#err').textContent = 'جاري التحقق من الرمز وتحميل البيانات…';
    try {
      await app.sync.linkSecondary(code);
      sessionStorage.setItem(NOTICE_KEY, 'تم ربط الجهاز واعتماد بيانات الجهاز الرئيسي');
      location.reload();
    } catch (e) {
      if (await app.sync.isAdopting()) { sessionStorage.setItem(NOTICE_KEY, 'سيكتمل تحميل البيانات تلقائياً عند توفر الاتصال'); return location.reload(); }
      $('#go').disabled = false; $('#err').textContent = `${why(e)} — لم يُمسح شيء من هذا الجهاز`;
    }
  };
}

// shown instead of the first-setup screen while a secondary device still has to finish downloading
export function renderAdopting(app) {
  mount(`<div class="screen"><div class="center"><img src="logo.png" alt=""><div class="muted">جاري تحميل بيانات الجهاز الرئيسي…<br>تأكد من الاتصال بالإنترنت</div></div></div>`);
  const t = setInterval(async () => { await app.sync.syncNow(); if (!(await app.sync.isAdopting())) { clearInterval(t); location.reload(); } }, 4000);
  app.sync.syncNow();
}

// ---- administration: the sync card (main device or not-yet-linked device)
export async function renderSyncCard(app, el) {
  const sync = app.sync;
  const draw = async () => {
    const s = sync.status, role = sync.role;
    let body;
    if (!sync.configured) body = `<div class="muted">المزامنة غير مفعّلة في هذه النسخة: ضع رابط مشروع Supabase والمفتاح العام في sync-config.js (انظر sync_schema.sql).</div>`;
    else if (!role) body = `<div class="muted" style="margin-bottom:6px">اجعل هذا الجهاز هو الرئيسي. الأجهزة الأخرى تُربط به برمز، فتُمسح بياناتها وتعتمد بيانات هذا الجهاز.</div><button class="btn gold" id="syMain" style="width:100%">تفعيل المزامنة (هذا الجهاز رئيسي)</button>`;
    else {
      let devs = [], err = '';
      if (role === 'main') { try { devs = (await sync.devices()).filter((x) => !x.revoked); } catch (e) { err = why(e); } }
      body = `<div class="kv"><span>الحالة</span><b>${STATE[s.state] || s.state}</b></div>
        <div class="kv"><span>دور هذا الجهاز</span><b>${role === 'main' ? 'رئيسي' : 'ثانوي'}</b></div>
        <div class="kv"><span>عمليات بانتظار الإرسال</span><b>${s.pending}</b></div>
        ${s.last ? `<div class="kv"><span>آخر مزامنة</span><b>${fmtWhen(s.last)}</b></div>` : ''}${err ? `<div class="err">${esc(err)}</div>` : ''}
        ${role === 'main' ? `<div class="row" style="margin-top:8px"><button class="btn" id="syNow" style="flex:1">مزامنة الآن</button><button class="btn gold" id="syCode" style="flex:1">رمز الربط</button></div>
          <div class="grp">الأجهزة المرتبطة</div>
          ${devs.length ? devs.map((x) => `<div class="sw"><span>${esc(x.name || 'جهاز')} <span class="muted" style="font-size:.78rem">${x.last_seen ? fmtWhen(x.last_seen) : ''}</span></span><button class="btn red" data-rv="${esc(x.id)}">فصل</button></div>`).join('') : '<div class="muted">لا توجد أجهزة مرتبطة بعد</div>'}
          <div class="muted" style="font-size:.78rem;margin:6px 0">عند فصل جهاز تُمسح كل بياناته وعملياته تلقائياً عند أول اتصال له بالإنترنت.</div>
          <button class="btn red" id="syOff" style="width:100%">إيقاف المزامنة نهائياً</button>` : ''}`;
    }
    el.innerHTML = `<div class="grp" style="margin-top:0">المزامنة بين الأجهزة</div>${body}`;
    $('#syMain', el)?.addEventListener('click', async () => {
      try { await sync.linkMain(makeLinkCode()); showCode(); toast('تم تفعيل المزامنة'); draw(); } catch (e) { toast(why(e), true, 3500); }
    });
    $('#syNow', el)?.addEventListener('click', async () => { await sync.syncNow(); draw(); });
    $('#syCode', el)?.addEventListener('click', showCode);
    el.querySelectorAll('[data-rv]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmBox('فصل الجهاز', 'ستُمسح كل بيانات هذا الجهاز وعملياته تلقائياً. متابعة؟', 'فصل ومسح', 'إلغاء'))) return;
      try { await sync.revokeDevice(b.dataset.rv); toast('تم فصل الجهاز'); draw(); } catch (e) { toast(why(e), true, 3500); }
    }));
    $('#syOff', el)?.addEventListener('click', async () => {
      if (!(await confirmBox('إيقاف المزامنة', 'ستُفصل كل الأجهزة الأخرى وتُمسح بياناتها، وتبقى بيانات هذا الجهاز. متابعة؟', 'إيقاف', 'إلغاء'))) return;
      try { await sync.dissolve(); toast('أُوقفت المزامنة'); draw(); } catch (e) { toast(why(e), true, 3500); }
    });
  };
  const showCode = () => openModal({ title: 'رمز الربط', html: `<div class="muted">أدخله في الجهاز الثانوي (شاشة الدخول ← ربط بجهاز رئيسي). لا تعطه إلا لمن تثق به.</div><div dir="ltr" style="font-size:1.6rem;text-align:center;margin:12px 0;color:var(--gold);user-select:all">${esc(sync.code())}</div>`,
    buttons: [{ label: 'نسخ', onClick: () => { navigator.clipboard?.writeText(sync.code()).then(() => toast('تم النسخ')).catch(() => {}); return false; } }, { label: 'إغلاق', cls: 'gold' }] });
  sync.onStatus(() => { if (el.isConnected) draw(); });
}
