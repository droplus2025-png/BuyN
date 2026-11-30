import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth, EngineError } from './index.js';

async function world() {
  let t = Date.UTC(2026, 10, 30, 10, 0, 0);
  const now = () => new Date((t += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  return { store, auth, ownerS, owner };
}
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof EngineError && e.code === code, `expected ${code}`);

test('a deleted product can be restored, keeps its number, and the number is never reused', async () => {
  const { owner } = await world();
  const p = await owner.products.create({ name: 'Vis', cat: '1' });
  await owner.products.remove(p.id);
  assert.equal((await owner.products.deleted()).length, 1);
  const q = await owner.products.create({ name: 'Autre', cat: '1' });
  assert.notEqual(q.sku, p.sku);
  const back = await owner.products.restore(p.id);
  assert.equal(back.sku, p.sku);
  assert.equal(back.deleted_at, null);
  assert.equal((await owner.products.deleted()).length, 0);
});

test('restore is refused when the name was taken meanwhile', async () => {
  const { owner } = await world();
  const p = await owner.products.create({ name: 'Vis', cat: '1' });
  await owner.products.remove(p.id);
  await owner.products.create({ name: 'Vis', cat: '1' });
  await rejects(owner.products.restore(p.id), 'PRODUCT_EXISTS');
});

test('a product cannot be renamed to an empty name; import refuses a bad category', async () => {
  const { owner } = await world();
  const p = await owner.products.create({ name: 'Vis', cat: '1' });
  await rejects(owner.products.update(p.id, { name: '   ' }), 'NAME_REQUIRED');
  const r = await owner.products.import([{ name: 'Clou', cat: 'ab' }]);
  assert.equal(r.created, 0);
  assert.equal(r.skipped[0].reason, 'bad_category');
});

test('settings: a wrong time zone or country code is refused (it would stop every sale)', async () => {
  const { owner } = await world();
  await rejects(owner.settings.set('timezone', 'Mars/Base'), 'BAD_TIMEZONE');
  await rejects(owner.settings.set('wa_country_code', '+21x'), 'BAD_COUNTRY_CODE');
  await owner.settings.set('timezone', 'Africa/Casablanca');
});

test('an employee needs a name', async () => {
  const { auth, ownerS } = await world();
  await rejects(auth.addEmployee(ownerS, { name: '  ', code: '5678' }), 'NAME_REQUIRED');
});

test('rollback without snapshot: a failed operation leaves nothing behind (insert, update, reset)', async () => {
  const { store, owner } = await world();
  const p = await owner.products.create({ name: 'Vis', cat: '1', purchasePrice: '2', salePrice: '3', qty: '5' });
  const before = JSON.stringify(store.export());
  await assert.rejects(store.transaction(async (tx) => {
    await tx.insert('customers', { id: 'c1', name: 'x', phone_norm: '1' });
    await tx.update('products', p.id, { name: 'Changed', qty: 99 });
    throw new Error('boom');
  }));
  assert.equal(JSON.stringify(store.export()), before);
  await assert.rejects(store.transaction(async (tx) => {
    await tx.deleteAll('stock_movements');
    throw new Error('boom');
  }, { allowReset: true }));
  assert.equal(JSON.stringify(store.export()), before);
});

test('a faulty commit listener never undoes a saved operation', async () => {
  const { store, owner } = await world();
  store.onCommit(() => { throw new Error('listener'); });
  const p = await owner.products.create({ name: 'Clou', cat: '2' });
  assert.ok(await owner.products.byName('Clou'));
  assert.equal(p.name, 'Clou');
});

test('invoice numbers stay unique and sequential within a day', async () => {
  const { owner } = await world();
  const p = await owner.products.create({ name: 'Vis', cat: '1', purchasePrice: '1', salePrice: '2', qty: '50' });
  const nos = [];
  for (let i = 0; i < 3; i++) nos.push((await owner.sale({ lines: [{ productId: p.id, qty: 1 }] })).invoice.invoice_no);
  assert.equal(new Set(nos).size, 3);
  assert.deepEqual(nos.map((n) => n.length), [8, 8, 8]);
  assert.equal(Number(nos[2].slice(5)) - Number(nos[0].slice(5)), 2);
});
