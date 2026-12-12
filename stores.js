// Two independent shops on one device. Each shop has its OWN database, link code, sync and suggestions.
// Shop 1 keeps the old names (no suffix): the data that already exists is never moved or copied.
const IDS = ['', 's2'];
const PICK = 'buyn_store', NAMES = 'buyn_store_names', HAS2 = 'buyn_store_2';
const read = (s, k) => { try { return globalThis[s]?.getItem(k) ?? null; } catch { return null; } };
const write = (s, k, v) => { try { globalThis[s]?.setItem(k, v); } catch { /* private mode */ } };
const names = () => { try { return JSON.parse(read('localStorage', NAMES)) || {}; } catch { return {}; } };

// fixed for the whole life of the page: another tab changing shop never redirects this one
const picked = read('sessionStorage', PICK) ?? read('localStorage', PICK) ?? '';
export const STORE_ID = IDS.includes(picked) ? picked : '';
export const scoped = (key, id = STORE_ID) => (id ? `${key}:${id}` : key);
export const dbName = (id = STORE_ID) => (id ? `buyn-db-${id}` : 'buyn-db');
export const listStores = () => IDS.filter((id) => !id || read('localStorage', HAS2))
  .map((id, i) => ({ id, name: names()[id] || `المتجر ${i + 1}`, current: id === STORE_ID }));
export const addSecondStore = () => write('localStorage', HAS2, '1');
export function selectStore(id) { if (IDS.includes(id)) { write('sessionStorage', PICK, id); write('localStorage', PICK, id); } }
export function rememberName(name) { if (name && name !== 'اسم المحل') write('localStorage', NAMES, JSON.stringify({ ...names(), [STORE_ID]: name })); }
export const codeUsedByOtherStore = (code) => IDS.some((id) => id !== STORE_ID && read('localStorage', scoped('buyn_link_code', id)) === code);
// the list was lost but the second database is still on the device: show it again
export async function recoverStores() {
  try { if ((await indexedDB.databases()).some((d) => d.name === dbName('s2'))) addSecondStore(); } catch { /* not supported */ }
}
