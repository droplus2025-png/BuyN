// Microphone button: one tap to speak, results come back as a list of guesses (several alternatives of what was heard).
// Uses the browser's speech recognition (Chrome / Edge on Windows and Android; needs internet).
import { toast } from './ui-core.js';

export const voiceSupported = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);
const MSG = {
  'not-allowed': 'اسمح للمتصفح باستعمال الميكروفون', 'service-not-allowed': 'اسمح للمتصفح باستعمال الميكروفون',
  network: 'البحث الصوتي يحتاج إنترنت', 'no-speech': 'لم أسمع شيئاً', 'audio-capture': 'لا يوجد ميكروفون',
};

export function bindMic(btn, onAlts, getLang = () => 'ar-MA') {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!btn) return;
  if (!SR) { btn.remove(); return; }
  let rec = null;
  btn.addEventListener('click', () => {
    if (rec) { rec.stop(); return; }                         // second tap = stop and use what was heard so far
    const r = new SR();
    r.lang = getLang() || 'ar-MA'; r.maxAlternatives = 5; r.interimResults = false; r.continuous = false;
    let heard = false; const t0 = performance.now();     // click time: the counters measure the whole gesture
    r.onstart = () => btn.classList.add('on');
    r.onresult = (e) => {
      heard = true;
      const res = e.results[0], alts = [];
      for (let i = 0; i < res.length; i++) alts.push({ t: res[i].transcript, c: res[i].confidence || 0.8 });
      onAlts(alts, t0);
    };
    r.onerror = (e) => { if (e.error !== 'aborted') toast(MSG[e.error] || 'تعذّر البحث الصوتي', true, 2500); heard = true; };
    r.onend = () => { btn.classList.remove('on'); rec = null; if (!heard) toast(MSG['no-speech'], true, 1500); };
    rec = r;
    try { r.start(); } catch { rec = null; btn.classList.remove('on'); }
  });
}
