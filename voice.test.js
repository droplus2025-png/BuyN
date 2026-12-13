import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth } from './index.js';
import { matchVoice, skeleton, normText } from './voice-match.js';

const STOCK = [
  { id: 'a', sku: '11', name: 'Vis' }, { id: 'b', sku: '12', name: 'Bis' }, { id: 'c', sku: '13', name: 'Vis 6x40' },
  { id: 'd', sku: '14', name: 'Vis 8x60' }, { id: 'e', sku: '21', name: 'Silicone' }, { id: 'f', sku: '22', name: 'Peinture blanche' }, { id: 'g', sku: '23', name: 'Clou' },
];
const top = (heard, learned) => matchVoice(Array.isArray(heard) ? heard : [heard], STOCK, learned);

test('voice: Arabic and Latin spellings meet in the same skeleton', () => {
  assert.equal(skeleton('فيس'), skeleton('Vis'));
  assert.equal(skeleton('سيليكون'), skeleton('Silicone'));
  assert.equal(normText('  فَيْس  '), 'فيس');
});

test('voice: the guesses of the example (فيس بيس هيس فيكس) all lead to Vis', () => {
  for (const h of ['فيس', 'هيس', 'فيكس']) assert.ok(top(h).items.slice(0, 3).some((x) => x.product.name === 'Vis'), h);
  assert.equal(top('بيس').items[0].product.name, 'Bis');
});

test('voice: a clear name is chosen at once; an ambiguous one is not', () => {
  const clear = top('سيليكون');
  assert.equal(clear.items[0].product.name, 'Silicone');
  assert.equal(clear.confident, true);
  assert.equal(top('هيس').confident, false);          // Vis and Bis equally close -> the user chooses
});

test('voice: a spoken size picks the right variant', () => {
  assert.equal(top('فيس 6').items[0].product.name, 'Vis 6x40');
  assert.equal(top('فيس 8').items[0].product.name, 'Vis 8x60');
});

test('voice: the several guesses of the browser help each other', () => {
  const r = top([{ t: 'هيس', c: 0.5 }, { t: 'فيس', c: 0.7 }, { t: 'vis', c: 0.6 }]);
  assert.equal(r.items[0].product.name, 'Vis');
});

test('voice: a remembered correction comes first and is chosen at once', () => {
  const r = top('هيس', { هيس: { 11: 2 } });
  assert.equal(r.items[0].product.name, 'Vis');
  assert.equal(r.confident, true);
});

test('voice: nothing close -> no result; empty input -> no result', () => {
  assert.equal(top('كمبيوتر').items.length, 0);
  assert.equal(matchVoice([], STOCK).items.length, 0);
});

test('voice engine: search the stock, learn a correction, never learn for a deleted product', async () => {
  let t = Date.UTC(2026, 10, 30, 10, 0, 0);
  const now = () => new Date((t += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const eng = createEngine({ store, session: ownerS, now });
  await eng.settings.init();
  const vis = await eng.products.create({ name: 'Vis', cat: '1' });
  await eng.products.create({ name: 'Bis', cat: '1' });
  const before = await eng.products.voice([{ t: 'هيس', c: 0.7 }]);
  assert.equal(before.confident, false);
  await eng.products.voiceLearn([{ t: 'هيس', c: 0.7 }], vis.id);
  const after = await eng.products.voice([{ t: 'هيس', c: 0.7 }]);
  assert.equal(after.items[0].product.id, vis.id);
  assert.equal(after.confident, true);
  await eng.products.remove(vis.id);
  await eng.products.voiceLearn(['شي', 'فيس'], vis.id);                 // deleted: ignored
  const gone = await eng.products.voice(['هيس']);
  assert.ok(!gone.items.some((x) => x.product.id === vis.id));
});

test('voice engine: the switch is a setting, and an employee can use voice search', async () => {
  let t = Date.UTC(2026, 10, 30, 10, 0, 0);
  const now = () => new Date((t += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  assert.equal((await owner.settings.get()).voice_search, true);
  await owner.settings.set('voice_search', false);
  assert.equal((await owner.settings.get()).voice_search, false);
  await auth.addEmployee(ownerS, { name: 'Emp', code: '5678' });
  const emp = createEngine({ store, session: await auth.login('5678'), now });
  await owner.products.create({ name: 'Clou', cat: '2' });
  assert.equal((await emp.products.voice(['كلو'])).items[0].product.name, 'Clou');
});

test('voice language is a setting limited to Darija or French', async () => {
  let n = Date.UTC(2026, 10, 30, 10, 0, 0);
  const now = () => new Date((n += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  assert.equal((await owner.settings.get()).voice_lang, 'ar-MA');
  await owner.settings.set('voice_lang', 'fr-FR');
  assert.equal((await owner.settings.get()).voice_lang, 'fr-FR');
  await assert.rejects(owner.settings.set('voice_lang', 'en-US'), (e) => e.code === 'BAD_VOICE_LANG');
});

import { parseSpoken } from './voice-match.js';
test('voice quantity: the leading number is ALWAYS the quantity', () => {
  assert.deepEqual(parseSpoken('5 فيس 6'), { qty: '5', rest: 'فيس 6' });
  assert.deepEqual(parseSpoken('2 اطلس 30 كيلو'), { qty: '2', rest: 'اطلس 30 كيلو' });
  assert.deepEqual(parseSpoken('٥ فيس'), { qty: '5', rest: 'فيس' });
  assert.deepEqual(parseSpoken('2,5 سيليكون'), { qty: '2.5', rest: 'سيليكون' });
  assert.deepEqual(parseSpoken('خمسة فيس'), { qty: '5', rest: 'فيس' });
  assert.deepEqual(parseSpoken('جوج سيليكون'), { qty: '2', rest: 'سيليكون' });
  assert.deepEqual(parseSpoken('trois clou'), { qty: '3', rest: 'clou' });
  assert.deepEqual(parseSpoken('فيس 6'), { qty: null, rest: 'فيس 6' });      // the number is not first: part of the name
  assert.deepEqual(parseSpoken('خمسة'), { qty: null, rest: 'خمسة' });        // a number alone is not a quantity
  assert.equal(parseSpoken('0 فيس').qty, null);
});

test('voice quantity: engine returns quantity and product (size inside the name stays in the name)', async () => {
  let n = Date.UTC(2026, 10, 30, 10, 0, 0);
  const now = () => new Date((n += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const eng = createEngine({ store, session: ownerS, now });
  await eng.settings.init();
  for (const name of ['Vis 6x40', 'Vis 8x60', 'Atlas 30kg', 'Atlas 50kg', 'Silicone']) await eng.products.create({ name, cat: '1' });
  const a = await eng.products.voice([{ t: '5 فيس 6', c: 0.8 }]);
  assert.equal(a.qty, '5');
  assert.equal(a.items[0].product.name, 'Vis 6x40');
  const b = await eng.products.voice([{ t: '2 اطلس 30 كيلو', c: 0.8 }]);
  assert.equal(b.qty, '2');
  assert.equal(b.items[0].product.name, 'Atlas 30kg');
  assert.equal(b.confident, true);
  const c = await eng.products.voice([{ t: 'خمسة سيليكون', c: 0.8 }]);
  assert.equal(c.qty, '5');
  assert.equal(c.items[0].product.name, 'Silicone');
  const d = await eng.products.voice([{ t: 'سيليكون', c: 0.8 }]);
  assert.equal(d.qty, null);
});

test('voice counters: one attempt = one outcome; success and speed are computed honestly', async () => {
  let n = Date.UTC(2026, 10, 30, 10, 0, 0);
  const now = () => new Date((n += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  const st = (kind, extra = {}) => owner.products.voiceStat({ lang: 'ar-MA', kind, ...extra });
  await st('auto', { ms: 2000 }); await st('auto', { ms: 3000 }); await st('undo');          // 2 auto, 1 wrong
  await st('listed'); await st('pick', { rank: 2, ms: 5000 });                               // listed, chosen at rank 2
  await st('listed'); await st('pick', { rank: 5, ms: 7000 });                               // listed, chosen far down (not a top-3 hit)
  await st('listed');                                                                        // listed, abandoned
  await st('none');
  await st('pickU', { rank: 1, ms: 9000 });                                                  // recovered after an undo: not a new attempt
  const [r] = await owner.products.voiceStats();
  assert.equal(r.tries, 6);                                // 2 auto + 3 listed + 1 none
  assert.equal(r.top3, (1 + 1) / 6);                       // (2 auto - 1 undo) + rank-2 pick
  assert.equal(r.undoRate, 0.5);
  assert.equal(r.noneRate, 1 / 6);
  assert.equal(r.avgSec, (2 + 3 + 5 + 7) / 4);             // auto and pick only
  assert.equal(r.listed - r.picked, 1);                    // 3 listed - 2 picked (the pick after an undo is separate)
});

test('voice counters: per language, owner-only reading, reset, never synchronised', async () => {
  let n = Date.UTC(2026, 10, 30, 10, 0, 0);
  const now = () => new Date((n += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  await auth.addEmployee(ownerS, { name: 'Emp', code: '5678' });
  const emp = createEngine({ store, session: await auth.login('5678'), now });
  await emp.products.voiceStat({ lang: 'fr-FR', kind: 'auto', ms: 1500 });                  // an employee records...
  await emp.products.voiceStat({ lang: 'xx', kind: 'bogus' });                              // ...garbage is ignored
  await assert.rejects(emp.products.voiceStats(), (e) => e.code === 'PERMISSION_DENIED');   // ...but only the owner reads
  const rows = await owner.products.voiceStats();
  assert.deepEqual(rows.map((x) => x.lang), ['fr-FR']);
  await owner.products.voiceStatsReset();
  assert.deepEqual(await owner.products.voiceStats(), []);
  const { isLocalOnly } = await import('./local-keys.js');
  assert.equal(isLocalOnly('settings', 'voice_stats'), true);
  assert.equal(isLocalOnly('settings', 'login_guard'), true);
  assert.equal(isLocalOnly('settings', 'store_name'), false);
  assert.equal(isLocalOnly('products', 'voice_stats'), false);
});

test('voice: a new spelling close to a remembered correction still leads to the same product', () => {
  const learned = { هيس: { 11: 3 } };
  const r = top('هيص', learned);                                   // never heard before, but a near twin of a remembered one
  assert.equal(r.items[0].product.name, 'Vis');
  assert.equal(r.confident, true);
  assert.notEqual(top('بيس', learned).items[0].product.name, 'Vis');  // a different sound is NOT captured by the memory
});

test('purchase: quantity-only phrases and Latin names', async () => {
  const { spokenQty, toLatin, hasArabic } = await import('./voice-match.js');
  assert.equal(spokenQty('خمسة'), '5'); assert.equal(spokenQty('عشرين'), '20'); assert.equal(spokenQty('٢,٥ كيلو'), '2.5');
  assert.equal(spokenQty('سيما'), null); assert.equal(spokenQty('5 فيس'), null);
  assert.equal(toLatin('سيما ٢'), 'sima 2'); assert.ok(!hasArabic(toLatin('مقبض الباب')));
});
