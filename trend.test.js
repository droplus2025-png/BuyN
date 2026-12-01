import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth } from './index.js';
import { buckets, bucketKey, MONTHS } from './trend.js';

test('buckets: 7 days, weeks start on MONDAY, months; the last one is the current period', () => {
  const d = buckets('day', 7, '2026-12-01');                       // Tuesday
  assert.equal(d.length, 7);
  assert.equal(d[0].from, '2026-11-25'); assert.equal(d[6].from, '2026-12-01');
  assert.equal(d[6].current, true); assert.equal(d[5].current, false);
  assert.equal(d[6].label, '1/12');
  const w = buckets('week', 7, '2026-12-01');
  assert.equal(w[6].from, '2026-11-30'); assert.equal(w[6].to, '2026-12-06');   // Monday 30 Nov .. Sunday 6 Dec
  assert.equal(w[5].from, '2026-11-23');
  const m = buckets('month', 7, '2026-12-01');
  assert.equal(m[6].from, '2026-12-01'); assert.equal(m[6].to, '2026-12-31');
  assert.equal(m[0].from, '2026-06-01'); assert.equal(m[0].to, '2026-06-30');
  assert.equal(m[5].label, MONTHS[10]);
  const y = buckets('month', 3, '2026-01-15');                      // crossing the year
  assert.deepEqual(y.map((x) => x.from), ['2025-11-01', '2025-12-01', '2026-01-01']);
  assert.equal(y[1].to, '2025-12-31');
});

test('bucketKey: a day falls in its Monday / its month', () => {
  assert.equal(bucketKey('week', '2026-12-06'), '2026-11-30');      // Sunday -> the Monday before
  assert.equal(bucketKey('week', '2026-11-30'), '2026-11-30');
  assert.equal(bucketKey('month', '2026-12-17'), '2026-12-01');
  assert.equal(bucketKey('day', '2026-12-17'), '2026-12-17');
});

async function shop() {
  let t = Date.UTC(2026, 10, 25, 12, 0, 0);                         // 25 Nov 2026, noon
  const clock = { set(y, m, d, h = 12) { t = Date.UTC(y, m - 1, d, h, 0, 0); } };
  const now = () => new Date((t += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  await auth.addEmployee(ownerS, { name: 'Emp', code: '5678' });
  const emp = createEngine({ store, session: await auth.login('5678'), now });
  return { owner, emp, clock };
}

test('trend: sales, purchases, returns (customers only), expenses and net profit per day', async () => {
  const { owner, clock } = await shop();
  const p = await owner.products.create({ name: 'Vis', cat: '1', purchasePrice: '2', salePrice: '5', qty: '100' });
  clock.set(2026, 11, 28);
  const s1 = await owner.sale({ lines: [{ productId: p.id, qty: '4' }] });             // sells 20, cost 8, profit 12
  await owner.sale({ lines: [{ productId: p.id, qty: '2' }], paid: '0', customer: { name: 'Ali', phone: '0611223344' } });   // 10 on credit still counts as a sale, profit 6
  clock.set(2026, 11, 29);
  await owner.purchase({ lines: [{ productId: p.id, qty: '10', price: '2' }] });       // 20 of stock: NOT a cost
  await owner.expense('5', 'Transport');
  const line = (await owner.reports.invoice(s1.invoice.id)).lines[0];
  await owner.customerReturn({ invoice: s1.invoice.id, lines: [{ originLineId: line.id, qty: '1' }] });   // 5 back, profit -3
  clock.set(2026, 12, 1);
  const r = await owner.reports.trend({ unit: 'day', count: 7 });
  const by = Object.fromEntries(r.buckets.map((b) => [b.key, b]));
  assert.equal(by['2026-11-28'].sales, 3000);                 // cents: 20 + 10
  assert.equal(by['2026-11-28'].net, 1800);                   // 12 + 6
  assert.equal(by['2026-11-29'].purchases, 2000);
  assert.equal(by['2026-11-29'].expenses, 500);
  assert.equal(by['2026-11-29'].returns, 500);
  assert.equal(by['2026-11-29'].net, -300 - 500);             // return profit -3, expense -5
  assert.equal(by['2026-12-01'].current, true);
  assert.equal(by['2026-12-01'].sales, 0);
  const w = await owner.reports.trend({ unit: 'week', count: 7 });
  const wk = w.buckets.find((b) => b.key === '2026-11-23');   // Monday 23 Nov .. Sunday 29 Nov holds the 28th and the 29th
  assert.equal(wk.sales, 3000); assert.equal(wk.net, 1800 - 800);
  const m = await owner.reports.trend({ unit: 'month', count: 3 });
  assert.equal(m.buckets[2].sales, 0);                        // December so far: nothing; November: everything
  assert.equal(m.buckets[1].sales, 3000);
  assert.equal(m.buckets[2].key, '2026-12-01');
});

test('trend: a quick sale not yet detailed is flagged as an ESTIMATE; owner only; bad unit refused', async () => {
  const { owner, emp, clock } = await shop();
  clock.set(2026, 12, 1);
  await owner.quickSale('100');
  const r = await owner.reports.trend({ unit: 'day', count: 7 });
  const today = r.buckets[6];
  assert.equal(today.sales, 10000);
  assert.ok(today.estimated > 0 && today.estimated === today.net);
  await assert.rejects(emp.reports.trend({ unit: 'day' }), (e) => e.code === 'PERMISSION_DENIED');
  await assert.rejects(owner.reports.trend({ unit: 'year' }), (e) => e.code === 'BAD_UNIT');
});

import { direction } from './trend.js';
test('direction: up / down / flat from the finished periods only (the current one is ignored)', () => {
  const cur = [false, false, false, false, false, false, true];
  assert.deepEqual(direction([100, 110, 120, 140, 150, 160, 5], cur), { dir: 'up', h: 3, pct: 36 });     // the unfinished last value (5) must not make it "fall"
  assert.equal(direction([160, 150, 140, 120, 110, 100, 900], cur).dir, 'down');
  assert.equal(direction([100, 101, 99, 100, 101, 100, 0], cur).dir, 'flat');
  assert.equal(direction([0, 0, 0, 0, 0, 0, 0], cur).dir, 'flat');
  assert.equal(direction([-50, -30, -10, 20, 40, 60, 0], cur).pct, null);                              // from a loss: no misleading percentage
  assert.equal(direction([-50, -30, -10, 20, 40, 60, 0], cur).dir, 'up');
  assert.equal(direction([100], [true]).dir, 'none');                                                   // not enough finished periods
});
