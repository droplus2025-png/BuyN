import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth, EngineError } from './index.js';
import { buildBackup, verifyBackup } from './backup.js';

async function world() {
  let t = Date.UTC(2026, 10, 28, 12, 0, 0);
  const now = () => new Date((t += 1000));
  const store = createMemoryStore();
  const auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  await auth.addEmployee(ownerS, { name: 'Emp', code: '5678' });
  const emp = createEngine({ store, session: await auth.login('5678'), now });
  return { store, owner, emp };
}
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof EngineError && e.code === code, `expected ${code}`);

test('craftsmen: add, required fields, one active entry per phone, everyone can use the list', async () => {
  const { owner, emp } = await world();
  const a = await emp.craftsmen.add({ name: ' محمد  السباك ', trade: 'سباك', phone: '0661-000-111', district: 'حي السلام' });
  assert.equal(a.name, 'محمد السباك');
  assert.equal(a.phone_norm, '212661000111');
  await rejects(owner.craftsmen.add({ name: '', trade: 'سباك', phone: '0661000222' }), 'NAME_REQUIRED');
  await rejects(owner.craftsmen.add({ name: 'x', trade: ' ', phone: '0661000222' }), 'TRADE_REQUIRED');
  await rejects(owner.craftsmen.add({ name: 'x', trade: 'x', phone: '12' }), 'PHONE_REQUIRED');
  await rejects(owner.craftsmen.add({ name: 'آخر', trade: 'كهربائي', phone: '+212 661 000 111' }), 'DUPLICATE_PHONE');
  const b = await owner.craftsmen.add({ name: 'علي', trade: 'كهربائي', phone: '0661000222' });
  assert.equal(b.district, null);                                                  // district is optional
  assert.deepEqual((await owner.craftsmen.list()).map((r) => r.name).sort(), ['علي', 'محمد السباك']);
});

test('craftsmen: update, hide and restore (never really deleted), trade suggestions', async () => {
  const { owner } = await world();
  const a = await owner.craftsmen.add({ name: 'أحمد', trade: 'سباك', phone: '0661000001' });
  const b = await owner.craftsmen.add({ name: 'بلال', trade: 'سباك', phone: '0661000002' });
  await owner.craftsmen.add({ name: 'جمال', trade: 'نجار', phone: '0661000003' });
  assert.deepEqual(await owner.craftsmen.trades(), ['سباك', 'نجار']);             // most used first
  await owner.craftsmen.update(a.id, { name: 'أحمد الكبير', trade: 'سباك', phone: '0661000001', district: 'المسيرة' });
  await rejects(owner.craftsmen.update(a.id, { name: 'أحمد', trade: 'سباك', phone: '0661000002' }), 'DUPLICATE_PHONE');
  await owner.craftsmen.remove(b.id);
  assert.equal((await owner.craftsmen.list()).length, 2);
  assert.deepEqual((await owner.craftsmen.list({ deleted: true })).map((r) => r.name), ['بلال']);
  await owner.craftsmen.add({ name: 'جديد', trade: 'سباك', phone: '0661000002' });   // the hidden one no longer blocks its phone
  await rejects(owner.craftsmen.restore(b.id), 'DUPLICATE_PHONE');
  await rejects(owner.craftsmen.remove('nope'), 'NOT_FOUND');
});

test('craftsmen: kept by the resets, saved in the backup and restored from it', async () => {
  const { store, owner } = await world();
  await owner.craftsmen.add({ name: 'أحمد', trade: 'سباك', phone: '0661000001' });
  await owner.admin.resetOperations();
  await owner.admin.resetStock();
  assert.equal((await owner.craftsmen.list()).length, 1);
  const file = buildBackup(store);
  assert.equal((await verifyBackup(file)).counts.craftsmen, 1);
  await owner.craftsmen.add({ name: 'بعد النسخة', trade: 'نجار', phone: '0661000009' });
  await owner.admin.restoreBackup(file);
  assert.deepEqual((await owner.craftsmen.list()).map((r) => r.name), ['أحمد']);
  const old = { ...file, state: { ...file.state } }; delete old.state.craftsmen;       // a backup made before this version
  assert.equal((await verifyBackup(old)).ok, true);
});
