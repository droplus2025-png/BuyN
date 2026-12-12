import { mount, $, toast, errText, openModal } from './ui-core.js';
import { listStores } from './stores.js';
import { storeBar, bindStoreBar, createSecondStore } from './ui-stores.js';

export function renderLogin(app) {
  mount(`<div class="screen"><div class="center">
    <img src="logo.png" alt="">
    ${storeBar()}
    <div class="lbl">كلمة المرور</div>
    <input id="code" class="inp secret" type="text" autocomplete="off" inputmode="text" style="text-align:center;max-width:300px" autofocus>
    <div class="err" id="err"></div>
    <button class="btn gold big" id="go" style="min-width:200px">دخول</button>
    ${app.sync?.configured && !app.sync.role ? '<button class="btn" id="linkDev" style="min-width:200px">ربط بجهاز رئيسي</button>' : ''}
    ${app.sync?.role === 'secondary' && listStores().length < 2 ? '<button class="btn" id="addStore" style="min-width:200px">إضافة متجر ثان</button>' : ''}
  </div></div>`);
  bindStoreBar();
  $('#addStore')?.addEventListener('click', createSecondStore);
  $('#linkDev')?.addEventListener('click', () => app.go('linkdevice'));
  const submit = async () => {
    try { await app.startSession(await app.auth.login($('#code').value)); }
    catch (e) { $('#err').textContent = errText(e); $('#code').select(); }
  };
  $('#go').onclick = submit;
  $('#code').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}

// Change MY password (owner: Administration; employee: the settings button of the home screen).
export function openChangeCode(app) {
  openModal({
    title: 'تغيير كلمة المرور',
    html: `<div class="lbl">كلمة المرور الحالية</div><input id="cur" class="inp secret" type="text" autocomplete="off">
      <div class="lbl">كلمة المرور الجديدة (4 أحرف على الأقل)</div><input id="n1" class="inp secret" type="text" autocomplete="off">
      <div class="lbl">أعد كتابة الجديدة</div><input id="n2" class="inp secret" type="text" autocomplete="off"><div class="err" id="err"></div>`,
    buttons: [{ label: 'إلغاء' }, { label: 'حفظ', cls: 'gold', onClick: async (close, m) => {
      const v = (s) => m.querySelector(s).value, err = m.querySelector('#err');
      if (v('#n1') !== v('#n2')) { err.textContent = 'الكلمتان غير متطابقتين'; return false; }
      try { await app.auth.changeOwnCode(app.session, v('#cur'), v('#n1')); toast('تم تغيير كلمة المرور'); }
      catch (e) { err.textContent = errText(e); return false; }
    } }],
    onOpen: (m) => m.querySelector('#cur').focus(),
  });
}

// first launch (the owner creates his password), or { replace: true }: a device of the test versions, whose owner must
// replace the fixed internal code by his own password
export function renderSetup(app, { replace = false } = {}) {
  mount(`<div class="screen"><div class="center">
    <img src="logo.png" alt=""><h2 style="margin:0;color:var(--gold)">${replace ? 'كلمة مرور المالك' : 'الإعداد الأول'}</h2>
    ${storeBar()}
    <div class="muted">${replace ? 'اختر كلمة مرور المالك الآن، ولن يدخل البرنامج أحد بدونها' : 'أنشئ كلمة مرور المالك'} (4 أحرف على الأقل). احتفظ بها: لا توجد طريقة لاسترجاعها.</div>
    ${replace ? '' : '<input id="name" class="inp" placeholder="اسمك" style="max-width:300px">'}
    <input id="c1" class="inp secret" type="text" placeholder="كلمة المرور" style="max-width:300px">
    <input id="c2" class="inp secret" type="text" placeholder="أعد كلمة المرور" style="max-width:300px">
    <div class="err" id="err"></div>
    <button class="btn gold big" id="go" style="min-width:200px">${replace ? 'حفظ' : 'إنشاء'}</button>
    ${!replace && app.sync?.configured && !app.sync.role ? '<button class="btn" id="linkDev" style="min-width:200px">هذا جهاز ثانوي: ربط بجهاز رئيسي</button>' : ''}
  </div></div>`);
  bindStoreBar();
  $('#linkDev')?.addEventListener('click', () => app.go('linkdevice'));
  $('#go').onclick = async () => {
    if ($('#c1').value !== $('#c2').value) { $('#err').textContent = 'كلمتا المرور غير متطابقتين'; return; }
    try {
      if (replace) {
        const S = await app.auth.login('buyN-open');
        await app.auth.changeCode(S, S.userId, $('#c1').value);
        await app.startSession(await app.auth.login($('#c1').value));
      } else await app.startSession(await app.auth.setupOwner({ name: $('#name').value.trim() || 'المالك', code: $('#c1').value }));
      toast('مرحباً');
    } catch (e) { $('#err').textContent = errText(e); }
  };
}
