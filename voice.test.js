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
