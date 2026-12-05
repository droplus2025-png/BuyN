import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth } from './index.js';
import { createSync } from './sync.js';

const CODE = 'ABCD-EFGH-JKLM';
const err = (kind) => Object.assign(new Error(kind), { kind });
// ---- a fake server that behaves like sync_schema.sql (main device, epoch, revoked devices)
const APPEND = new Set(['invoice_lines', 'stock_movements', 'cash_ledger', 'debt_ledger', 'invoice_settlements', 'price_history', 'audit_log', 'sku_registry']);
function fakeServer() {
  let g = null; const rows = new Map(); let seq = 0; const devs = new Map();
  const guard = (c, dev, epoch, needMain = false) => {
    if (!g || c !== g.code) throw err('badcode');
    if (dev !== g.main) {
      if (!devs.has(dev) || devs.get(dev).revoked) throw err('revoked');
      if (needMain) throw err('main_only');
      if (epoch !== g.epoch) throw err('epoch');
    } else if (epoch != null && epoch !== g.epoch) throw err('epoch');
  };
  return {
    rows, devs, get epoch() { return g?.epoch; },
    transport: {
      async create(c, dev) { if (g && g.main !== dev) throw err('taken'); g ||= { code: c, main: dev, epoch: 1 }; return { epoch: g.epoch }; },
      async join(c, dev, name) { if (!g || c !== g.code) throw err('badcode'); devs.set(dev, { revoked: false, name }); return { epoch: g.epoch }; },
      async push(c, dev, epoch, list) {
        guard(c, dev, epoch);
        for (const r of list) {
          const k = `${r.t}|${r.k}`, cur = rows.get(k);
          if (!cur) rows.set(k, { ...r, dev, seq: ++seq });
          else if (!APPEND.has(r.t) && Date.parse(cur.u) <= Date.parse(r.u)) rows.set(k, { ...r, dev, seq: ++seq });
        }
        return { ok: true };
      },
      async pull(c, dev, epoch, since, limit, all = false) {
        guard(c, dev, epoch);
        const out = [...rows.values()].filter((r) => r.seq > since && (all || r.dev !== dev)).sort((a, b) => a.seq - b.seq).slice(0, limit);
        return { rows: out.map((r) => ({ t: r.t, k: r.k, d: r.d, u: r.u, s: r.seq })), last: out.length ? out[out.length - 1].seq : since, epoch: g.epoch };
      },
      async devices(c, dev) { guard(c, dev, null, true); return [...devs].map(([id, v]) => ({ id, ...v })); },
      async revoke(c, dev, target) { guard(c, dev, null, true); devs.get(target).revoked = true; return { ok: true }; },
      async newEpoch(c, dev) { guard(c, dev, null, true); rows.clear(); g.epoch++; return { epoch: g.epoch }; },
      async dissolve(c, dev) { guard(c, dev, null, true); g = null; rows.clear(); return { ok: true }; },
    },
  };
}
// ---- a fake disk with the same outbox rules as idb-persist.js
function memPersist() {
  const ob = new Map(), m = new Map();
  const pkOf = (t, r) => (t === 'settings' ? r.key : t === 'sku_registry' ? r.sku : r.id);
  return {
    persist: async (ch, { remote = false } = {}) => { for (const c of ch) { if (c.op === 'wipe') ob.clear(); else if (c.op === 'put' && !remote) ob.set(`${c.table}|${pkOf(c.table, c.row)}`, { k: `ob|${c.table}|${pkOf(c.table, c.row)}`, table: c.table, pk: pkOf(c.table, c.row), u: new Date().toISOString() }); } },
    meta: {
      async outbox(n = 200) { return [...ob.values()].slice(0, n); }, async outboxMap() { return new Map([...ob.values()].map((e) => [`${e.table}|${e.pk}`, e.u])); },
      async outboxCount() { return ob.size; }, async ack(es) { for (const e of es) if (ob.get(`${e.table}|${e.pk}`)?.u === e.u) ob.delete(`${e.table}|${e.pk}`); },
      async drop(ks) { ks.forEach((k) => ob.delete(k)); }, async markAll(items) { for (const i of items) ob.set(`${i.table}|${i.pk}`, { ...i, k: '' }); },
      async clearAll() { ob.clear(); m.clear(); },
      async get(k, d = null) { return m.has(k) ? m.get(k) : d; }, async set(k, v) { m.set(k, v); },
    },
    ob,
  };
}
let clock = Date.UTC(2026, 10, 16, 9, 0, 0);
const tick = (s = 1) => (clock += s * 1000);
function device(id) {
  const disk = memPersist();
  const now = () => new Date(tick());
  const d = { id, disk, now, code: '', detached: [] };
  // like app.js: clearing tables or restoring a backup on the main device tells the sync
  d.store = createMemoryStore(undefined, { persist: async (ch, o) => { await disk.persist(ch, o); if (!o?.remote && ch.some((c) => c.op === 'wipe' || c.op === 'clear')) d.sync?.noteBigChange(); } });
  d.auth = createAuth({ store: d.store, now });
  return d;
}
function attach(d, server) {
  d.sync = createSync({ store: d.store, meta: d.disk.meta, transport: server.transport, deviceId: d.id, now: d.now,
    codeStore: { get: () => d.code, set: (c) => { d.code = c; }, clear: () => { d.code = ''; } }, onDetached: (w) => { d.detached.push(w); } });
  return d.sync;
}
async function owner(d) {
  const s = await d.auth.setupOwner({ name: 'O', code: '1234' });
  d.eng = createEngine({ store: d.store, session: s, deviceId: d.id, now: d.now });
  await d.eng.settings.init();
  return d.eng;
}
const sum = (rows, f) => rows.reduce((a, r) => a + f(r), 0);

test('sync: two devices sell offline, everything converges (stock, cash, invoice numbers)', async () => {
  const srv = fakeServer();
  const A = device('A'), B = device('B');
  const a = await owner(A);
  const p = await a.products.create({ name: 'Vis', purchasePrice: '1', salePrice: '2', qty: '100' });
  const sA = attach(A, srv);
  // main device links: everything it has goes up
  await sA.linkMain(CODE);
  assert.equal(await A.disk.meta.outboxCount(), 0);

  // new device joins and downloads the shop (owner + settings + product + stock)
  const sB = attach(B, srv);
  await sB.linkSecondary(CODE);
  assert.equal(await B.auth.hasOwner(), true);
  const b = createEngine({ store: B.store, session: await B.auth.login('1234'), deviceId: 'B', now: B.now });
  assert.equal((await b.products.list?.() ?? B.store.export().products).length, 1);

  // both sell the same product, offline, same day
  const sale = (eng, qty) => eng.sale({ lines: [{ productId: p.id, qty, price: '2' }], paid: String(qty * 2) });
  await sale(a, '3'); await sale(a, '2'); await sale(b, '5'); await sale(b, '1');
  await sA.syncNow(); await sB.syncNow(); await sA.syncNow();

  const sa = A.store.export(), sb = B.store.export();
  assert.equal(sa.invoices.length, 4); assert.equal(sb.invoices.length, 4);
  assert.equal(sa.products[0].qty, 100000 - 11000);                    // 100 - 3 - 2 - 5 - 1 = 89 (qty in thousandths)
  assert.equal(sb.products[0].qty, sa.products[0].qty);
  assert.equal(sum(sa.cash_ledger, (r) => r.amount), sum(sb.cash_ledger, (r) => r.amount));
  const nosA = sa.invoices.map((i) => i.invoice_no).sort(), nosB = sb.invoices.map((i) => i.invoice_no).sort();
  assert.deepEqual(nosA, nosB);
  assert.equal(new Set(nosA).size, 4);                                  // no duplicate number survives
  assert.ok(nosA.every((n) => /^\d{8}$/.test(n)));                    // every invoice number remains exactly 8 digits
  assert.equal(new Set(nosA).size, nosA.length);                         // offline collision gets the next free daily sequence
  assert.equal(sa.stock_movements.length, sb.stock_movements.length);
});

test('sync: same SKU created on two devices offline -> the later product gets a new number', async () => {
  const srv = fakeServer();
  const A = device('A'), B = device('B');
  const a = await owner(A);
  await attach(A, srv).linkMain(CODE);
  await attach(B, srv).linkSecondary(CODE);
  const b = createEngine({ store: B.store, session: await B.auth.login('1234'), deviceId: 'B', now: B.now });
  const p1 = await a.products.create({ name: 'Clou' });
  const p2 = await b.products.create({ name: 'Marteau' });
  assert.equal(p1.sku, p2.sku);
  await A.sync.syncNow(); await B.sync.syncNow(); await A.sync.syncNow(); await B.sync.syncNow();
  for (const d of [A, B]) {
    const skus = d.store.export().products.map((p) => p.sku).sort();
    assert.deepEqual(skus, ['01', '02']);
  }
  assert.deepEqual(A.store.export().products.map((p) => [p.name, p.sku]).sort(), B.store.export().products.map((p) => [p.name, p.sku]).sort());
});

test('sync: a wrong link code is refused; a newer local edit is not overwritten by an older remote one', async () => {
  const srv = fakeServer();
  const A = device('A'); await owner(A);
  await attach(A, srv).linkMain(CODE);
  const B = device('B'); await assert.rejects(attach(B, srv).linkSecondary('WRONG-CODE-0000'), (e) => e.kind === 'badcode');
  await attach(B, srv).linkSecondary(CODE);
  const b = createEngine({ store: B.store, session: await B.auth.login('1234'), deviceId: 'B', now: B.now });
  await b.settings.set('store_name', 'B name');            // older edit, sent first
  await B.sync.syncNow();
  await A.eng.settings.set('store_name', 'A name');         // newer edit on A, not sent yet
  await A.sync.syncNow();                                   // pull must not overwrite it, push must win
  await B.sync.syncNow();
  assert.equal((await A.eng.settings.get()).store_name, 'A name');
  assert.equal((await b.settings.get()).store_name, 'A name');
});

// =============================================================== the main-device rules
const sell = (eng, p, qty) => eng.sale({ lines: [{ productId: p.id, qty, price: '2' }], paid: String(qty * 2) });
async function shop() {                                   // a main device A with one product and one sale, a synced secondary B
  const srv = fakeServer(), A = device('A'), B = device('B');
  const a = await owner(A);
  const p = await a.products.create({ name: 'Vis', purchasePrice: '1', salePrice: '2', qty: '100' });
  await sell(a, p, '4');
  await attach(A, srv).linkMain(CODE);
  await attach(B, srv).linkSecondary(CODE);
  return { srv, A, B, a, p };
}

test('link: a secondary device that already has its own data loses ALL of it and takes the main device data', async () => {
  const srv = fakeServer(), A = device('A'), B = device('B');
  const a = await owner(A);
  const p = await a.products.create({ name: 'Vis', purchasePrice: '1', salePrice: '2', qty: '100' });
  await sell(a, p, '4');
  await attach(A, srv).linkMain(CODE);
  // B has its own life: another owner, other products, sales, stock, an unsent outbox
  const b0 = await owner(B);
  const q = await b0.products.create({ name: 'Marteau', purchasePrice: '5', salePrice: '9', qty: '50' });
  await b0.sale({ lines: [{ productId: q.id, qty: '7', price: '9' }], paid: '63' });
  assert.ok(await B.disk.meta.outboxCount() > 0);
  await attach(B, srv).linkSecondary(CODE);
  const sa = A.store.export(), sb = B.store.export();
  assert.deepEqual(sb.products.map((x) => x.name), ['Vis']);                   // the old product is gone
  assert.equal(sb.invoices.length, sa.invoices.length);                        // only the main device's operations
  assert.equal(sb.products[0].qty, sa.products[0].qty);
  assert.equal(sb.cash_ledger.reduce((n, r) => n + r.amount, 0), sa.cash_ledger.reduce((n, r) => n + r.amount, 0));
  assert.equal(await B.disk.meta.outboxCount(), 0);                            // nothing of B's old data is queued
  assert.ok(![...srv.rows.values()].some((r) => r.dev === 'B'));               // and nothing of it ever reached the server
  assert.ok(sb.app_users.every((u) => sa.app_users.some((x) => x.id === u.id)));
});

test('link: a wrong code is refused BEFORE anything is erased', async () => {
  const srv = fakeServer(), A = device('A'), B = device('B');
  await owner(A); await attach(A, srv).linkMain(CODE);
  const b0 = await owner(B); await b0.products.create({ name: 'Mine', qty: '3' });
  await assert.rejects(attach(B, srv).linkSecondary('NOPE-NOPE-NOPE'), (e) => e.kind === 'badcode');
  assert.equal(B.store.export().products.length, 1);
  assert.equal(await B.disk.meta.get('linked', false), false);
});

test('disconnect: the main device disconnects a device -> at its next contact ALL its data and operations are wiped', async () => {
  const { srv, A, B, a, p } = await shop();
  const b = createEngine({ store: B.store, session: await B.auth.login('1234'), deviceId: 'B', now: B.now });
  await sell(b, p, '2');                                       // B works and has an unsent sale when it is disconnected
  assert.ok(await B.disk.meta.outboxCount() > 0);
  await A.sync.revokeDevice('B');
  await B.sync.syncNow();
  const sb = B.store.export();
  assert.ok(Object.values(sb).every((rows) => rows.length === 0));            // every table is empty
  assert.equal(await B.disk.meta.outboxCount(), 0);
  assert.equal(await B.disk.meta.get('linked', false), false);
  assert.equal(B.code, '');
  assert.deepEqual(B.detached, ['revoked']);
  assert.equal(A.store.export().invoices.length, 1);                           // the unsent sale never reached the main device
});

test('disconnect: only the main device may disconnect, reset or dissolve', async () => {
  const { A, B } = await shop();
  await assert.rejects(B.sync.revokeDevice('A'), (e) => e.kind === 'main_only');
  await assert.rejects(B.sync.dissolve(), (e) => e.kind === 'main_only');
  assert.equal(await B.disk.meta.get('linked', false), true);
  assert.ok(A.store.export().products.length === 1);
});

test('reset on the main device: the secondary device wipes itself and follows the main device exactly', async () => {
  const { srv, A, B, a, p } = await shop();
  const b = createEngine({ store: B.store, session: await B.auth.login('1234'), deviceId: 'B', now: B.now });
  await sell(b, p, '1'); await B.sync.syncNow(); await A.sync.syncNow();
  assert.equal(A.store.export().invoices.length, 2);
  const sell1 = await sell(b, p, '1');                          // B has an unsent sale while the main device resets
  await a.admin.resetOperations();                              // main: operations reset, products and stock kept
  await new Promise((r) => setTimeout(r, 10));
  await A.sync.syncNow(); await B.sync.syncNow();
  const sa = A.store.export(), sb = B.store.export();
  assert.equal(sa.invoices.length, 0); assert.equal(sb.invoices.length, 0);   // the old operations are gone on both
  assert.equal(sb.cash_ledger.length, 0);
  assert.equal(sb.products[0].qty, sa.products[0].qty);
  assert.equal(srv.epoch, 2);
  assert.equal(await B.disk.meta.get('linked', false), true);                  // B is still linked
  assert.equal(await B.disk.meta.outboxCount(), 0);
});

test('reset on the main device: the dictionary comes back from the main device and the voice counters of the secondary device survive its wipe', async () => {
  const { A, B, a, p } = await shop();
  const b = createEngine({ store: B.store, session: await B.auth.login('1234'), deviceId: 'B', now: B.now });
  await a.products.setSynonyms(p.id, `${(await a.products.synonyms(p.id))[0]} - كلمة`);
  await a.products.voiceLearn([{ t: 'تعلم' }], p.id);
  await A.sync.syncNow(); await B.sync.syncNow();
  await b.products.voiceStat({ kind: 'auto' });                                   // counters of B (never sent to the other device)
  const stats = JSON.stringify(await b.products.voiceStats());
  await a.admin.resetOperations();
  await new Promise((r) => setTimeout(r, 10));
  await A.sync.syncNow(); await B.sync.syncNow();
  assert.equal(JSON.stringify(await b.products.voiceStats()), stats);             // B was wiped and re-downloaded, yet its own counters are still there
  assert.deepEqual(await b.products.synonyms(p.id), await a.products.synonyms(p.id));
  assert.ok(B.store.export().settings.find((r) => r.key === 'voice_dict'));       // learned words follow the main device
});

test('restoring a backup on the main device is followed by the secondary device too', async () => {
  const { A, B, a } = await shop();
  const file = await a.admin.backup();
  const p2 = (await a.products.search('', 10))[0];
  await a.sale({ lines: [{ productId: p2.id, qty: '1', price: '2' }], paid: '2' });
  await A.sync.syncNow(); await B.sync.syncNow();
  assert.equal(B.store.export().invoices.length, 2);
  await a.admin.restoreBackup(file);
  await new Promise((r) => setTimeout(r, 10));
  await A.sync.syncNow(); await B.sync.syncNow();
  assert.equal(A.store.export().invoices.length, 1); assert.equal(B.store.export().invoices.length, 1);
});

test('dissolve: the secondary device is wiped, the main device keeps its data', async () => {
  const { A, B } = await shop();
  await A.sync.dissolve();
  await B.sync.syncNow();
  assert.ok(Object.values(B.store.export()).every((rows) => rows.length === 0));
  assert.deepEqual(B.detached, ['badcode']);
  assert.equal(A.store.export().invoices.length, 1);
  assert.equal(await A.disk.meta.get('linked', false), false);
});

test('an interrupted download is finished at the next sync (the device never shows the first-setup screen)', async () => {
  const srv = fakeServer(), A = device('A'), B = device('B');
  const a = await owner(A); await a.products.create({ name: 'Vis', qty: '5' });
  await attach(A, srv).linkMain(CODE);
  const real = srv.transport.pull; let fail = true;
  srv.transport.pull = async (...x) => { if (fail) throw err('network'); return real(...x); };
  await assert.rejects(attach(B, srv).linkSecondary(CODE), (e) => e.kind === 'network');
  assert.equal(await B.sync.isAdopting(), true);
  fail = false; await B.sync.syncNow();
  assert.equal(await B.sync.isAdopting(), false);
  assert.equal(B.store.export().products.length, 1);
});

test('a linked secondary device cannot reset or restore (engine guard)', async () => {
  const { B } = await shop();
  const b = createEngine({ store: B.store, session: await B.auth.login('1234'), deviceId: 'B', now: B.now, mainOnly: () => false });
  await assert.rejects(b.admin.resetOperations(), (e) => e.code === 'MAIN_DEVICE_ONLY');
  await assert.rejects(b.admin.resetStock(), (e) => e.code === 'MAIN_DEVICE_ONLY');
});
