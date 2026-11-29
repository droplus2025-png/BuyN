import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth, EngineError } from './index.js';
import { sha256 } from './seal.js';

function setup() {
  let t = Date.UTC(2026, 10, 28, 12, 0, 0);
  const clock = { now: () => new Date(t), tick: (ms) => { t += ms; } };
  const now = () => { t += 1000; return new Date(t); };
  const store = createMemoryStore();
  return { store, auth: createAuth({ store, now }), now, clock };
}
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof EngineError && e.code === code, `expected ${code}`);

test('audit log: every sensitive action is sealed in a hash chain; editing, deleting or inserting an entry is detected', async () => {
  const { store, auth, now } = setup();
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  await owner.settings.set('store_name', 'Test');
  await auth.addEmployee(ownerS, { name: 'Emp', code: '5678' });
  await auth.login('5678');
  await rejects(auth.login('0000'), 'BAD_CODE');
  const actions = store.export().audit_log.map((r) => r.action);
  for (const a of ['account_created', 'update', 'login', 'login_failed']) assert.ok(actions.includes(a), a);
  assert.deepEqual(await owner.reports.integrityCheck(), []);
  const log = JSON.stringify(store.export().audit_log);
  assert.ok(!log.includes('1234') && !log.includes('5678'));                       // a code is never written to the log

  const fresh = () => createMemoryStore(JSON.parse(JSON.stringify(store.export())));
  const problems = async (st) => st.transaction((tx) => import('./queries.js').then((q) => q.integrityProblems(tx)));
  let st = fresh(); st.export().audit_log; const s1 = st.export(); s1.audit_log[2].new_data = { forged: true };                // 1) an entry edited
  assert.ok((await problems(createMemoryStore(s1))).some((p) => p.check === 'audit_chain' && p.detail === 'entry was modified'));
  const s2 = fresh().export(); s2.audit_log.splice(1, 1);                                                                    // 2) an entry removed from the middle
  assert.ok((await problems(createMemoryStore(s2))).some((p) => p.check === 'audit_chain'));
  const s3 = fresh().export(); s3.audit_log.pop();                                                                           // 3) the last entries cut off
  assert.ok((await problems(createMemoryStore(s3))).some((p) => p.detail === 'last entries are missing'));
  const s4 = fresh().export(); s4.audit_log.push({ ...s4.audit_log[0], id: 'x', seq: 99, action: 'forged' });                // 4) an entry added
  assert.ok((await problems(createMemoryStore(s4))).some((p) => p.check === 'audit_chain'));
});

test('login: slow salted hash, old SHA-256 accounts still log in and are upgraded, 5 wrong codes lock for a minute', async () => {
  const { store, auth, now, clock } = setup();
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const hash = () => store.export().app_users.find((u) => u.role === 'owner').code_hash;
  assert.ok(hash().startsWith('p1$') && !hash().includes('1234'));
  // an account made by an older version: a single SHA-256 of salt + code
  const salt = store.export().settings.find((s) => s.key === 'code_salt').value;
  const legacy = await sha256(salt + '1234');
  await store.transaction(async (tx) => { await tx.update('app_users', ownerS.userId, { code_hash: legacy }); });
  assert.equal((await auth.login('1234')).role, 'owner');
  assert.ok(hash().startsWith('p1$'));                                              // upgraded at that login
  for (let i = 0; i < 5; i++) await rejects(auth.login('bad'), 'BAD_CODE');
  await rejects(auth.login('1234'), 'LOGIN_LOCKED');                                // even the right code waits
  clock.tick(61000);
  const real = createAuth({ store, now: clock.now });
  assert.equal((await real.login('1234')).role, 'owner');
  await rejects(auth.addEmployee(await real.login('1234'), { name: 'X', code: '1234' }), 'CODE_TAKEN');
});

test('the fixed code of the test versions is detected without writing anything, so it can be replaced by the owner', async () => {
  const { store, auth } = setup();
  assert.equal(await auth.codeMatches('buyN-open'), false);                        // no account yet
  const S = await auth.setupOwner({ name: 'Owner', code: 'buyN-open' });
  const logBefore = store.export().audit_log.length;
  assert.equal(await auth.codeMatches('buyN-open'), true);
  assert.equal(await auth.codeMatches('other'), false);
  assert.equal(store.export().audit_log.length, logBefore);                         // a check is not a login: nothing logged, no lockout counted
  await auth.changeCode(S, S.userId, 'my-own-password');
  assert.equal(await auth.codeMatches('buyN-open'), false);
  assert.equal((await auth.login('my-own-password')).role, 'owner');
  await rejects(auth.login('buyN-open'), 'BAD_CODE');
});

test('every employee has his own password; the password decides the role; an employee cannot manage accounts', async () => {
  const { store, auth, now } = setup();
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  await auth.addEmployee(ownerS, { name: 'Sara', code: 'sara-pass' });
  await auth.addEmployee(ownerS, { name: 'Omar', code: 'omar-pass' });
  const sara = await auth.login('sara-pass'), omar = await auth.login('omar-pass');
  assert.deepEqual([sara.role, omar.role, sara.name, omar.name], ['employee', 'employee', 'Sara', 'Omar']);
  assert.notEqual(sara.userId, omar.userId);
  await rejects(auth.addEmployee(await auth.login('sara-pass'), { name: 'X', code: 'xxxx' }), 'PERMISSION_DENIED');
  await rejects(auth.addEmployee(ownerS, { name: 'Dup', code: 'omar-pass' }), 'CODE_TAKEN');
  const e = createEngine({ store, session: sara, now });
  await rejects(e.admin.backup(), 'PERMISSION_DENIED');
  await auth.setEmployeeActive(ownerS, sara.userId, false);
  await rejects(auth.login('sara-pass'), 'BAD_CODE');                               // a disabled account cannot enter
  const who = store.export().audit_log.filter((r) => r.action === 'login').map((r) => r.user_id);
  assert.ok(who.includes(sara.userId) && who.includes(omar.userId));                // the log says WHO signed in
});

test('financial postings are included in the sealed audit trail', async () => {
  const { store, auth, now } = setup();
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const owner = createEngine({ store, session: ownerS, now });
  await owner.settings.init();
  await owner.quickSale('12');
  const posted = store.export().audit_log.filter((r) => r.action === 'invoice_posted');
  assert.equal(posted.length, 1);
  assert.equal(posted[0].entity, 'invoices');
  assert.equal(posted[0].new_data.total, 1200);
  assert.deepEqual(await owner.reports.integrityCheck(), []);
});

test('invoice reads are denied cleanly when employee has no invoice-related permission', async () => {
  const { store, auth, now } = setup();
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  await auth.addEmployee(ownerS, { name: 'Cashier', code: '5678' });
  const empId = store.export().app_users.find((u) => u.role === 'employee').id;
  for (const key of ['view_invoices', 'sell', 'quick_sale', 'purchase', 'return_customer', 'return_supplier', 'collect_debt', 'pay_supplier']) {
    await auth.setUserPermission(ownerS, empId, key, false);
  }
  const emp = createEngine({ store, session: await auth.login('5678'), now });
  await rejects(emp.reports.invoices(), 'PERMISSION_DENIED');
  assert.throws(() => emp.reports.customers(), (e) => e.code === 'PERMISSION_DENIED');
});
