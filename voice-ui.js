// Microphone button. Uses the browser's speech recognition (Chrome / Edge on Windows and Android; needs internet).
//  - single mode: one tap, one phrase, then it stops.
//  - open mode (getOpen() true): one tap starts a listening session; every phrase (a short pause ends it) is handed over
//    as ONE product; the session restarts by itself when the browser stops it; a second tap ends it.
import { toast } from './ui-core.js';

export const voiceSupported = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);
const MSG = {
  'not-allowed': 'اسمح للمتصفح باستعمال الميكروفون', 'service-not-allowed': 'اسمح للمتصفح باستعمال الميكروفون',
  network: 'البحث الصوتي يحتاج إنترنت', 'no-speech': 'لم أسمع شيئاً', 'audio-capture': 'لا يوجد ميكروفون',
};
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network']);
// short vibration + tone: one high = done, two low = not understood
let audio;
export function signal(ok) {
  try {
    navigator.vibrate?.(ok ? 40 : [70, 50, 70]);
    audio ||= new AudioContext();
    for (const at of ok ? [0] : [0, 0.16]) { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = ok ? 880 : 240; g.gain.value = 0.08; o.connect(g).connect(audio.destination); o.start(audio.currentTime + at); o.stop(audio.currentTime + at + 0.1); }
  } catch { /* no sound on this device */ }
}
// the words appear while they are being said
function live(text) {
  let el = document.getElementById('heardLive');
  if (!text) return el?.remove();
  if (!el) { el = document.createElement('div'); el.id = 'heardLive'; el.style.cssText = 'position:fixed;inset-inline:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:99;background:#0b1630;color:#fff;border:1px solid #d9a93a;border-radius:12px;padding:8px;text-align:center;pointer-events:none'; document.body.append(el); }
  el.textContent = `🎤 ${text}`;
}
const IDLE_MS = 90000;                                          // an open microphone that hears nothing for 90 s switches itself off

export function bindMic(btn, onAlts, getLang = () => 'ar-MA', getOpen = () => false) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!btn) return;
  if (!SR) { btn.remove(); return; }
  let rec = null, active = false, open = false, last = 0;
  const off = () => { live(''); active = false; rec = null; btn.classList.remove('on'); };
  function start() {
    if (!active) return;
    if (!btn.isConnected) return off();                        // the screen was left: stop listening
    const r = new SR();
    r.lang = getLang() || 'ar-MA'; r.maxAlternatives = 5; r.interimResults = true; r.continuous = open;
    let heard = false, t0 = performance.now(), failed = false;
    r.onstart = () => btn.classList.add('on');
    r.onresult = (e) => {
      for (let k = e.resultIndex; k < e.results.length; k++) {
        const res = e.results[k];
        if (!res.isFinal) { heard = true; last = performance.now(); live(res[0].transcript); continue; }
        live('');
        const alts = []; for (let i = 0; i < res.length; i++) alts.push({ t: res[i].transcript, c: res[i].confidence || 0.8 });
        heard = true; last = performance.now(); onAlts(alts, t0); t0 = performance.now();
      }
    };
    r.onerror = (e) => {
      if (e.error === 'aborted') return;
      if (FATAL.has(e.error) || !open) { failed = true; if (e.error !== 'no-speech' || !open) toast(MSG[e.error] || 'تعذّر البحث الصوتي', true, 2500); }
      if (FATAL.has(e.error) || !open) active = false;
    };
    r.onend = () => {
      if (active && open && !failed) {                         // the browser ends a session after some silence: listen again
        if (performance.now() - last > IDLE_MS) { off(); return toast('أُغلق الميكروفون لعدم وجود كلام', false, 2000); }
        rec = null; return setTimeout(start, 150);
      }
      const hadSpeech = heard; off();
      if (!hadSpeech && !failed && !open) toast(MSG['no-speech'], true, 1500);
    };
    rec = r;
    try { r.start(); } catch { off(); }
  }
  btn.addEventListener('click', () => {
    if (active) { active = false; try { rec?.stop(); } catch { /* already stopped */ } btn.classList.remove('on'); return; }   // second tap = stop
    open = !!getOpen(); active = true; last = performance.now(); start();
  });
}
