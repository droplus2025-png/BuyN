import test from 'node:test';
import assert from 'node:assert/strict';
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
globalThis.localStorage = mem(); globalThis.sessionStorage = mem();
const s = await import('./stores.js');

test('shop 1 keeps the old names, shop 2 has its own', () => {
  assert.equal(s.dbName(''), 'buyn-db'); assert.equal(s.scoped('buyn_link_code', ''), 'buyn_link_code');
  assert.equal(s.dbName('s2'), 'buyn-db-s2'); assert.equal(s.scoped('buyn_link_code', 's2'), 'buyn_link_code:s2');
});
test('second shop appears only after it is added', () => {
  assert.equal(s.listStores().length, 1); s.addSecondStore(); assert.equal(s.listStores().length, 2);
});
test('a link code of the other shop is refused', () => {
  localStorage.setItem('buyn_link_code:s2', 'AAAA-BBBB-CCCC');
  assert.ok(s.codeUsedByOtherStore('AAAA-BBBB-CCCC')); assert.ok(!s.codeUsedByOtherStore('DDDD-EEEE-FFFF'));
});
