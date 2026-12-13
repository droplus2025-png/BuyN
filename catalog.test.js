import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from './memory-store.js';
import { shareCatalog } from './catalog.js';

const p = (id, sku, name, extra = {}) => ({ id, sku, cat: sku[0], num: Number(sku.slice(1)), name, purchase_price: 500, sale_price: 900, qty: 7000, deleted_at: null, ...extra });
const all = (s, t) => s.transaction((tx) => tx.all(t));

test('a product of one shop appears in the other with 0 prices and 0 quantity', async () => {
  const store = createMemoryStore();
  const r = await shareCatalog({ products: [p('a', '11', 'sima')], settings: [{ key: 'syn:a', value: { w: ['سيما'] } }] }, store);
  const [x] = await all(store, 'products');
  assert.equal(r.added, 1); assert.deepEqual([x.sku, x.purchase_price, x.sale_price, x.qty], ['11', 0, 0, 0]);
  assert.equal((await all(store, 'settings')).length, 1);
  assert.equal((await shareCatalog({ products: [p('a', '11', 'sima')] }, store)).added, 0);
});
test('rename is shared, prices and quantity stay, deletion is not shared', async () => {
  const store = createMemoryStore({ products: [p('a', '11', 'sima', { qty: 3000 })] });
  await shareCatalog({ products: [p('a', '11', 'sima blanc', { cat_at: '2026-12-12', sale_price: 1 })] }, store);
  await shareCatalog({ products: [p('a', '11', 'sima blanc', { deleted_at: '2026-12-13' })] }, store);
  const [x] = await all(store, 'products');
  assert.deepEqual([x.name, x.sale_price, x.qty, x.deleted_at], ['sima blanc', 900, 3000, null]);
});
test('a code number already used by another product is reported, never overwritten', async () => {
  const store = createMemoryStore({ products: [p('b', '11', 'platre')] });
  const r = await shareCatalog({ products: [p('a', '11', 'sima')] }, store);
  assert.deepEqual(r.conflicts, ['sima']); assert.equal((await all(store, 'products')).length, 1);
});

test('sharing both ways settles: the second round writes nothing to disk', async () => {
  let writes = 0;
  const persist = async () => { writes++; };
  const a = createMemoryStore({ products: [p('a', '11', 'sima', { cat_at: '2026-12-01' })], settings: [{ key: 'categories', value: { 1: 'ciment' }, updated_at: '2026-12-01' }] }, { persist });
  const b = createMemoryStore({ products: [p('b', '12', 'platre')] }, { persist });
  const round = async () => { await shareCatalog(a.export(), b); await shareCatalog(b.export(), a); };
  await round(); const after = writes; await round();
  assert.equal(writes, after); assert.equal((await all(a, 'products')).length, 2);
});
