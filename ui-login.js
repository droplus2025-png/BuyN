import { mount, $, toast, errText } from './ui-core.js';

export function renderLogin(app) {
  mount(`<div class="screen"><div class="center">
    <img src="logo.png" alt="">
    <div class="lbl">كلمة المرور</div>
    <input id="code" class="inp secret" type="text" autocomplete="off" inputmode="text" style="text-align:center;max-width:300px" autofocus>
    <div class="err" id="err"></div>
    <button class="btn gold big" id="go" style="min-width:200px">دخول</button>
    ${app.sync?.configured && !app.sync.role ? '<button class="btn" id="linkDev" style="min-width:200px">ربط بجهاز رئيسي</button>' : ''}
  </div></div>`);
  $('#linkDev')?.addEventListener('click', () => app.go('linkdevice'));
  const submit = async () => {
    try { await app.startSession(await app.auth.login($('#code').value)); }
    catch (e) { $('#err').textContent = errText(e); $('#code').select(); }
  };
  $('#go').onclick = submit;
  $('#code').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}

// first launch (the owner creates his password), or { replace: true }: a device of the test versions, whose owner must
// replace the fixed internal code by his own password
export function renderSetup(app, { replace = false } = {}) {
  mount(`<div class="screen"><div class="center">
    <img src="logo.png" alt=""><h2 style="margin:0;color:var(--gold)">${replace ? 'كلمة مرور المالك' : 'الإعداد الأول'}</h2>
    <div class="muted">${replace ? 'اختر كلمة مرور المالك الآن، ولن يدخل البرنامج أحد بدونها' : 'أنشئ كلمة مرور المالك'} (4 أحرف على الأقل). احتفظ بها: لا توجد طريقة لاسترجاعها.</div>
    ${replace ? '' : '<input id="name" class="inp" placeholder="اسمك" style="max-width:300px">'}
    <input id="c1" class="inp secret" type="text" placeholder="كلمة المرور" style="max-width:300px">
    <input id="c2" class="inp secret" type="text" placeholder="أعد كلمة المرور" style="max-width:300px">
    <div class="err" id="err"></div>
    <button class="btn gold big" id="go" style="min-width:200px">${replace ? 'حفظ' : 'إنشاء'}</button>
    ${!replace && app.sync?.configured && !app.sync.role ? '<button class="btn" id="linkDev" style="min-width:200px">هذا جهاز ثانوي: ربط بجهاز رئيسي</button>' : ''}
  </div></div>`);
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
