// The browser must not save or offer anything for our fields: no "save password?", no saved passwords / addresses / cards
// bar above the keyboard. Every input gets the attributes browsers and password managers respect, and the access codes are
// plain text fields drawn as dots (class "secret": a type="password" field is what makes the browser offer to save it).
const seen = new WeakSet();
let n = 0;
function harden(el) {
  if (seen.has(el)) return;
  seen.add(el);
  el.setAttribute('autocomplete', 'off');
  el.setAttribute('autocorrect', 'off');
  el.setAttribute('autocapitalize', 'off');
  el.setAttribute('spellcheck', 'false');
  el.setAttribute('data-lpignore', 'true');            // LastPass
  el.setAttribute('data-1p-ignore', 'true');           // 1Password
  el.setAttribute('data-bwignore', 'true');            // Bitwarden
  el.setAttribute('data-form-type', 'other');
  el.setAttribute('name', `f${Date.now().toString(36)}${++n}`);   // no name like "phone" / "address" / "card" for the browser to recognise
  if (el.classList.contains('secret') && el.type === 'password') el.type = 'text';
}
function scan(root) {
  if (root.matches?.('input,textarea')) harden(root);
  root.querySelectorAll?.('input,textarea').forEach(harden);
}
if (typeof document !== 'undefined') {
  new MutationObserver((muts) => { for (const m of muts) m.addedNodes.forEach((x) => x.nodeType === 1 && scan(x)); }).observe(document.documentElement, { childList: true, subtree: true });
  scan(document.documentElement);
}
