import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth, EngineError } from './index.js';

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
  return { store, owner, emp, auth, ownerS, now };
}
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof EngineError && e.code === code, `expected ${code}`);
const cart = (n = 1) => Array.from({ length: n }, (_, i) => ({ kind: 'ext', name: `item ${i}`, qty: '2', price: '10', cost: '5' }));

test('held sales: 3 at most, recall gives the cart back once, discard frees a place, everything is in the audit log', async () => {
  const { store, owner, emp } = await world();
  const a = await owner.held.hold({ lines: cart(2), total: 2000 });
  const b = await emp.held.hold({ lines: cart(1), total: 2000 });
  await owner.held.hold({ lines: cart(3), total: 6000 });
  await rejects(owner.held.hold({ lines: cart(1) }), 'HOLD_FULL');
  assert.equal(await emp.held.count(), 3);                                          // shared by everybody who sells
  assert.deepEqual((await owner.held.list()).map((r) => r.items), [2, 1, 3]);       // oldest first
  const lines = await emp.held.recall(a.id);
  assert.equal(lines.length, 2); assert.equal(lines[0].name, 'item 0');
  await rejects(owner.held.recall(a.id), 'NOT_FOUND');                              // a held sale is taken only once
  assert.equal(await owner.held.count(), 2);
  await owner.held.hold({ lines: cart(1) });                                        // the freed place is usable again
  await owner.held.discard(b.id);
  assert.equal(await owner.held.count(), 2);
  const acts = store.export().audit_log.map((r) => r.action).filter((x) => x.startsWith('held_'));
  assert.deepEqual(acts, ['held_hold', 'held_hold', 'held_hold', 'held_recall', 'held_hold', 'held_discard']);
  assert.ok(store.export().held_sales.filter((r) => r.status !== 'held').every((r) => r.lines.length === 0));   // closed ones are emptied
});

test('held sales: bad carts are refused, a held cart moves no stock and no money, the resets clear them', async () => {
  const { store, owner } = await world();
  await rejects(owner.held.hold({ lines: [] }), 'HOLD_EMPTY');
  await rejects(owner.held.hold({ lines: [{ kind: 'product', name: 'x' }] }), 'HOLD_BAD_LINE');
  const before = JSON.stringify([store.export().stock_movements, store.export().cash_ledger, store.export().invoices]);
  await owner.held.hold({ lines: cart(2), total: 4000 });
  assert.equal(JSON.stringify([store.export().stock_movements, store.export().cash_ledger, store.export().invoices]), before);
  await owner.admin.resetOperations();
  assert.equal(await owner.held.count(), 0);
  await owner.held.hold({ lines: cart(1) });
  await owner.admin.resetStock();
  assert.equal(await owner.held.count(), 0);
});
