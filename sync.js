// Background synchronisation. Offline-first: the program never waits for the network.
//   push : rows waiting in the outbox -> server        pull : what other devices did -> merged here
// Runs by itself: when the connection comes back, when the app becomes visible, every 30 s, 2 s after a local change.
//
// Device rules (the server enforces them too, see sync_schema.sql):
//   * the device that creates the link code is the MAIN device (the owner's). Every other device is secondary.
//   * a secondary device that joins is WIPED first (operations, stock, accounts, everything) and takes the main device's data.
//   * a secondary device that is disconnected (or whose link is dissolved) WIPES itself at its next contact with the server.
//   * when the main device resets or restores its data, every secondary wipes itself and downloads the main data again.
//   * only the main device can disconnect a device, reset the shop or dissolve the link.
import { isLocalOnly } from './local-keys.js';
import { scoped, codeUsedByOtherStore } from './stores.js';
class SyncError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }   // network | badcode | revoked | epoch | taken | main_only | server
}
const KINDS = [['BAD_LINK_CODE', 'badcode'], ['DEVICE_REVOKED', 'revoked'], ['EPOCH_CHANGED', 'epoch'], ['CODE_TAKEN', 'taken'], ['MAIN_ONLY', 'main_only'], ['WEAK_CODE', 'weak'], ['IS_MAIN', 'is_main']];

// ---------------------------------------------------------------- transport (Supabase REST: one RPC function per action)
export function supabaseTransport({ url, key, fetchFn = (...a) => fetch(...a) }) {
  async function call(fn, body) {
    let r;
    try {
      r = await fetchFn(`${url}/rest/v1/rpc/${fn}`, { method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { throw new SyncError('network', e.message || 'network'); }
    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      const hit = KINDS.find(([m]) => txt.includes(m));
      if (hit) throw new SyncError(hit[1], hit[0]);
      throw new SyncError(r.status >= 500 || r.status === 0 ? 'network' : 'server', `${r.status} ${txt.slice(0, 200)}`);
    }
    return r.json();
  }
  return {
    create: (code, device, name) => call('sync_create', { p_code: code, p_device: device, p_name: name }),
    join: (code, device, name) => call('sync_join', { p_code: code, p_device: device, p_name: name }),
    push: (code, device, epoch, rows) => call('sync_push', { p_code: code, p_device: device, p_epoch: epoch, p_rows: rows }),
    pull: (code, device, epoch, since, limit, all = false) => call('sync_pull', { p_code: code, p_device: device, p_epoch: epoch, p_since: since, p_limit: limit, p_all: all }),
    devices: (code, device) => call('sync_devices_list', { p_code: code, p_device: device }),
    revoke: (code, device, target) => call('sync_revoke', { p_code: code, p_device: device, p_target: target }),
    newEpoch: (code, device) => call('sync_new_epoch', { p_code: code, p_device: device }),
    dissolve: (code, device) => call('sync_dissolve', { p_code: code, p_device: device }),
  };
}

// ---------------------------------------------------------------- the link code lives on THIS device only
const LINK_KEY = scoped('buyn_link_code');
const linkCode = {
  get: () => { try { return localStorage.getItem(LINK_KEY) || ''; } catch { return ''; } },
  set: (c) => localStorage.setItem(LINK_KEY, String(c).trim()),
  clear: () => { try { localStorage.removeItem(LINK_KEY); } catch { /* nothing to clear */ } },
};

// a strong random code (no look-alike characters): XXXX-XXXX-XXXX
export function makeLinkCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = globalThis.crypto.getRandomValues(new Uint8Array(12));
  return [0, 4, 8].map((i) => [...b.slice(i, i + 4)].map((x) => A[x % A.length]).join('')).join('-');
}
const normCode = (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

const PULL_PAGE = 500;
const OVERLAP = 100;          // re-read the last rows each time: a row committed late on the server is never missed (merging twice is harmless)

export function createSync({ store, meta, transport, deviceId, codeStore = linkCode, deviceName = '', now = () => new Date(), intervalMs = 30000, onDetached = () => {} }) {
  let st = { state: 'off', pending: 0, last: null, error: null, role: null };
  const listeners = [];
  let running = null, again = false, timer = null, debounce = null, started = false;
  const set = (patch) => { st = { ...st, ...patch }; listeners.forEach((l) => l(st)); };
  const refreshPending = async () => { st.pending = await meta.outboxCount(); };
  const loadRole = async () => { const r = (await meta.get('linked', false)) ? await meta.get('role', null) : null; set({ role: r }); return r; };
  const needT = () => { if (!transport) throw new SyncError('server', 'SYNC_NOT_CONFIGURED'); return transport; };

  // everything this device holds goes into the outbox (main device: first link, and after a reset/restore)
  async function queueAll() {
    const all = store.export(), items = [], t0 = now().toISOString();
    for (const [table, rows] of Object.entries(all)) for (const row of rows) {
      if (isLocalOnly(table, row.key)) continue;
      items.push({ table, pk: table === 'settings' ? row.key : table === 'sku_registry' ? row.sku : row.id, u: row.updated_at || row.created_at || t0 });
    }
    await meta.markAll(items);
    await refreshPending();
  }

  // ---- secondary device: throw EVERYTHING away and take the main device's data
  async function downloadAll(code) {
    await meta.set('cursor', 0);
    for (let i = 0; i < 4000; i++) {
      const cursor = await meta.get('cursor', 0);
      const res = await transport.pull(code, deviceId, await meta.get('epoch', null), cursor, PULL_PAGE, true);
      const rows = res.rows || [];
      if (rows.length) await store.applyRemote(rows, new Map(), { deviceId, now });
      if (res.last > cursor) await meta.set('cursor', res.last);
      if (rows.length < PULL_PAGE) return;
    }
  }
  async function adopt(code) {
    await meta.set('adopting', true);               // if the app closes now, the next start finishes the job
    const mine = await store.transaction((tx) => tx.get('settings', 'voice_stats')).catch(() => null);   // the voice counters belong to THIS device only
    await store.replaceAll(mine ? { settings: [mine] } : {});   // memory + disk + outbox: nothing of the old data (and nothing unsent) survives
    await downloadAll(code);
    await meta.set('adopting', false);
  }
  // disconnected / dissolved: this device becomes an empty, unlinked device
  async function detach(why) {
    await store.replaceAll({});
    await meta.clearAll();
    codeStore.clear();
    set({ state: 'off', pending: 0, error: null, role: null, last: null });
    await onDetached(why);
  }

  // ---- main device: after a reset / restore the server copy is replaced by this device's data
  async function resetEpoch(code) {
    const r = await transport.newEpoch(code, deviceId);
    await meta.set('epoch', r.epoch);
    await meta.set('cursor', 0);
    await queueAll();
    await meta.set('epoch_dirty', false);
  }

  async function pushAll(code) {
    const epoch = await meta.get('epoch', null);
    for (let i = 0; i < 100; i++) {
      const ob = await meta.outbox(200);
      if (!ob.length) return;
      const rows = [];
      for (const e of ob) {
        const row = store.peek(e.table, e.pk);
        if (row) rows.push({ t: e.table, k: String(e.pk), d: row, u: e.u });
      }
      if (rows.length) await transport.push(code, deviceId, epoch, rows);
      await meta.ack(ob);
    }
  }
  async function pullAll(code) {
    let local = 0;
    for (let i = 0; i < 400; i++) {
      const cursor = await meta.get('cursor', 0);
      const res = await transport.pull(code, deviceId, await meta.get('epoch', null), Math.max(0, cursor - OVERLAP), PULL_PAGE, false);
      const rows = res.rows || [];
      if (rows.length) {
        const r = await store.applyRemote(rows, await meta.outboxMap(), { deviceId, now });
        if (r.settled.length) await meta.drop(r.settled);
        local += r.local;
      }
      if (res.last > cursor) await meta.set('cursor', res.last);
      if (rows.length < PULL_PAGE) break;
    }
    return local;
  }

  async function cycle(code) {
    const role = await meta.get('role', null);
    if (role === 'secondary' && await meta.get('adopting', false)) { await adopt(code); return; }     // an interrupted download is redone
    if (role === 'main' && await meta.get('epoch_dirty', false)) await resetEpoch(code);
    for (let round = 0; round < 5; round++) {
      await pushAll(code);
      const fixes = await pullAll(code);
      if (!fixes) break;                       // our own corrections (renamed duplicates) must go out too
    }
  }

  function syncNow() {
    if (running) { again = true; return running; }
    const code = codeStore.get();
    if (!transport || !code) { set({ state: 'off', pending: st.pending }); return Promise.resolve(st); }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { refreshPending().then(() => set({ state: 'offline' })); return Promise.resolve(st); }
    running = (async () => {
      set({ state: 'syncing', error: null });
      try {
        await cycle(code);
        await refreshPending();
        set({ state: 'idle', last: now().toISOString() });
      } catch (e) {
        const role = await meta.get('role', null).catch(() => null);
        if (role === 'secondary' && (e.kind === 'revoked' || e.kind === 'badcode')) await detach(e.kind);          // disconnected: wipe at once
        else if (role === 'secondary' && e.kind === 'epoch') {                                                    // main device reset its data
          try {
            const j = await transport.join(code, deviceId, deviceName);
            await meta.set('epoch', j.epoch);
            await adopt(code);
            await refreshPending(); set({ state: 'idle', last: now().toISOString() });
          } catch (e2) {
            if (e2.kind === 'revoked' || e2.kind === 'badcode') await detach(e2.kind);
            else set({ state: e2.kind === 'network' ? 'offline' : 'error', error: e2.kind === 'network' ? null : e2.message });
          }
        } else {
          await refreshPending().catch(() => {});
          if (e.kind === 'badcode') set({ state: 'badcode', error: 'رمز الربط غير صحيح' });
          else if (e.kind === 'network') set({ state: 'offline', error: null });
          else set({ state: 'error', error: e.message });
        }
      } finally {
        running = null;
        if (again) { again = false; setTimeout(syncNow, 1500); }
      }
      return st;
    })();
    return running;
  }

  function onLocalChange() {                   // 2 s after the last local change, if something waits to be sent
    clearTimeout(debounce);
    debounce = setTimeout(async () => {
      const n = await meta.outboxCount().catch(() => 0);
      if (st.pending !== n) set({ pending: n });
      if (n && codeStore.get()) syncNow();
    }, 2000);
  }
  const mainOnly = async () => { if ((await meta.get('role', null)) !== 'main') throw new SyncError('main_only', 'MAIN_ONLY'); return codeStore.get(); };

  return {
    get status() { return st; },
    get role() { return st.role; },
    get configured() { return !!transport; },
    onStatus(fn) { listeners.push(fn); fn(st); },
    syncNow,
    async start() {
      if (started) return; started = true;
      await loadRole();
      store.onCommit(onLocalChange);
      if (typeof window !== 'undefined') {
        window.addEventListener('online', syncNow);
        window.addEventListener('offline', () => set({ state: codeStore.get() ? 'offline' : 'off' }));
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
      }
      timer = setInterval(syncNow, intervalMs);
      await refreshPending();
      syncNow();
    },
    stop() { clearInterval(timer); clearTimeout(debounce); started = false; },
    // does this device still have to finish downloading the main device's data? (the app must not offer the first-setup screen then)
    async isAdopting() { return (await meta.get('role', null)) === 'secondary' && (await meta.get('adopting', false)); },

    // This device becomes the MAIN device. Everything it has goes up.
    async linkMain(code) {
      code = normCode(code);
      if (await meta.get('linked', false)) throw new SyncError('server', 'ALREADY_LINKED');
      if (codeUsedByOtherStore(code)) throw new SyncError('other_store', 'OTHER_STORE_CODE');
      const r = await needT().create(code, deviceId, deviceName);
      codeStore.set(code);
      await meta.set('linked', true); await meta.set('role', 'main'); await meta.set('epoch', r.epoch); await meta.set('cursor', 0); await meta.set('epoch_dirty', false);
      await loadRole();
      await queueAll();
      return syncNow();
    },
    // This device becomes a SECONDARY device. A wrong code is refused BEFORE anything is erased.
    // After the code is accepted, all of this device's data is erased and replaced by the main device's data.
    async linkSecondary(code) {
      code = normCode(code);
      if (await meta.get('linked', false)) throw new SyncError('server', 'ALREADY_LINKED');
      if (codeUsedByOtherStore(code)) throw new SyncError('other_store', 'OTHER_STORE_CODE');
      const j = await needT().join(code, deviceId, deviceName);
      codeStore.set(code);
      await meta.set('linked', true); await meta.set('role', 'secondary'); await meta.set('epoch', j.epoch);
      await loadRole();
      await adopt(code);
      await refreshPending();
      set({ state: 'idle', last: now().toISOString() });
      return st;
    },

    // ---- main device only
    code: () => codeStore.get(),
    async devices() { return needT().devices(await mainOnly(), deviceId); },
    async revokeDevice(id) { return needT().revoke(await mainOnly(), deviceId, id); },
    // main device: leave the link for good. Secondary devices wipe themselves at their next contact. This device keeps its data.
    async dissolve() {
      await needT().dissolve(await mainOnly(), deviceId);
      await meta.clearAll(); codeStore.clear();
      set({ state: 'off', pending: 0, error: null, role: null });
    },
    // called by the app when this device cleared tables or restored a backup (see app.js): the server copy must follow
    async noteBigChange() {
      if ((await meta.get('role', null)) !== 'main') return;
      await meta.set('epoch_dirty', true);
      syncNow();
    },
  };
}
