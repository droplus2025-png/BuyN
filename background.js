// The shop that is NOT on screen stays alive: it synchronises in the background and the shared catalogue
// travels both ways at once. Safe because the whole app runs in ONE window (see holdSingleWindow).
import { createMemoryStore } from './memory-store.js';
import { openPersist } from './idb-persist.js';
import { createSync } from './sync.js';
import { shareCatalog } from './catalog.js';
import { listStores, dbName, scoped } from './stores.js';

// two windows would each keep their own copy of the data in memory and overwrite each other
export async function holdSingleWindow() {
  if (!navigator.locks) return true;                       // old browser: as before
  return new Promise((resolve) => {
    try {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 2500);   // (AbortSignal.timeout does not exist in older Chrome)
      navigator.locks.request('buyn-app', { signal: ctl.signal }, () => { clearTimeout(timer); resolve(true); return new Promise(() => {}); })
        .catch((e) => resolve(e?.name !== 'AbortError'));  // only "another window holds it" blocks; any other failure never stops the app
    } catch { resolve(true); }
  });
}

// only a change that was really written to disk, in the catalogue tables, starts a new sharing (reading never does)
export const touchesCatalogue = (changes) => changes.some((c) => c.op === 'wipe' || c.table === 'products' || c.table === 'settings');

export async function startOtherStore(app, { transport, deviceId, onConflicts, onStatus }) {
  const other = listStores().find((s) => !s.current);
  if (!other || !navigator.locks) return;
  const persist = await openPersist(dbName(other.id));
  const state = await persist.load();
  let share = () => {};
  const store = createMemoryStore(Object.keys(state).length ? state : undefined, { persist: async (changes, opts) => {
    await persist.persist(changes, opts);
    if (touchesCatalogue(changes)) share();
  } });
  const key = scoped('buyn_link_code', other.id);
  const codeStore = { get: () => localStorage.getItem(key) || '', set: (c) => localStorage.setItem(key, c), clear: () => localStorage.removeItem(key) };
  const sync = createSync({ store, meta: persist.meta, transport, deviceId, codeStore, deviceName: `جهاز ${deviceId.slice(0, 4)}` });
  let timer, seen = 0, queue = Promise.resolve();
  share = () => { clearTimeout(timer); timer = setTimeout(() => { queue = queue.then(async () => {
    let n = 0;                                             // a linked secondary receives the catalogue from its main device
    if (app.sync.role !== 'secondary') n += (await shareCatalog(store.export(), app.store)).conflicts.length;
    if (sync.role !== 'secondary') n += (await shareCatalog(app.store.export(), store)).conflicts.length;
    if (n > seen) onConflicts(n);
    seen = n;
  }).catch((e) => console.error(e)); }, 1500); };
  app.catalogueChanged = share;
  sync.onStatus((st) => onStatus(other, st));
  await sync.start();
  share();
}
