// The two shops of a device share ONE catalogue: product names, categories, code numbers and words.
// Prices and quantity belong to each shop. When a shop is opened it takes what is new from the other one.
// Never copied: prices, quantities, deletions. The rows are written through the store, so they are synchronised as usual.
import { normText } from './voice-match.js';
const SHARED = ['name', 'sku', 'cat', 'num'];
const DEFAULT_CAT = { 0: 'عام' };
const key = (s) => normText(s);

export async function shareCatalog(source, store, now = () => new Date()) {
  const report = { added: 0, changed: 0, conflicts: [] };
  const rows = (t) => source[t] || [];
  await store.transaction(async (tx) => {
    const products = await tx.all('products'), byId = new Map(products.map((p) => [p.id, p]));
    const names = new Map(products.filter((p) => !p.deleted_at).map((p) => [key(p.name), p]));
    const skus = new Map([...(await tx.all('sku_registry')).map((r) => [r.sku, r.product_id]), ...products.map((p) => [p.sku, p.id])]);
    const same = new Map();                                     // id in the other shop -> id here
    const reserve = async (sku, id) => { if (!(await tx.get('sku_registry', sku))) await tx.insert('sku_registry', { sku, product_id: id }); skus.set(sku, id); };
    const taken = (p, id) => (skus.has(p.sku) && skus.get(p.sku) !== id) || (names.has(key(p.name)) && names.get(key(p.name)).id !== id);
    for (const p of rows('products')) {
      const mine = byId.get(p.id);
      if (mine) {
        same.set(p.id, p.id);
        if (p.deleted_at || mine.deleted_at || !p.cat_at || p.cat_at <= (mine.cat_at || '') || SHARED.every((k) => p[k] === mine[k])) continue;
        if (taken(p, p.id)) { report.conflicts.push(p.name); continue; }
        const patch = Object.fromEntries(SHARED.map((k) => [k, p[k]]));
        names.delete(key(mine.name)); await reserve(p.sku, p.id);
        names.set(key(p.name), await tx.update('products', p.id, { ...patch, cat_at: p.cat_at, updated_at: now().toISOString() }));
        report.changed++;
        continue;
      }
      if (p.deleted_at) continue;
      const twin = names.get(key(p.name));
      if (twin && twin.sku === p.sku) { same.set(p.id, twin.id); continue; }
      if (taken(p, p.id)) { report.conflicts.push(p.name); continue; }
      const t = now().toISOString();
      const row = await tx.insert('products', { id: p.id, ...Object.fromEntries(SHARED.map((k) => [k, p[k]])), ...(p.dict_sku ? { dict_sku: p.dict_sku } : {}),
        ...(p.cat_at ? { cat_at: p.cat_at } : {}), purchase_price: 0, sale_price: 0, qty: 0, deleted_at: null, origin_device: p.origin_device ?? null, created_at: t, updated_at: t });
      await reserve(p.sku, p.id); byId.set(p.id, row); names.set(key(p.name), row); same.set(p.id, p.id); report.added++;
    }
    const put = async (k, value) => {
      const row = { value, updated_at: now().toISOString() };
      if (await tx.get('settings', k)) await tx.update('settings', k, row); else await tx.insert('settings', { key: k, ...row });
    };
    for (const s of rows('settings')) {
      const mine = await tx.get('settings', s.key);
      if (String(s.key).startsWith('syn:')) {                  // words: added, never erased
        const id = same.get(s.key.slice(4)); if (!id) continue;
        const cur = (await tx.get('settings', `syn:${id}`))?.value?.w || [], have = new Set(cur.map(key));
        const more = (s.value?.w || []).filter((w) => !have.has(key(w)));
        if (more.length) await put(`syn:${id}`, { w: [...cur, ...more] });
      } else if (s.key === 'voice_dict') {
        const d = structuredClone(mine?.value || {}); let dirty = false;
        for (const [word, hits] of Object.entries(s.value || {})) for (const [sku, n] of Object.entries(hits)) if (n > (d[word]?.[sku] || 0)) { d[word] = { ...d[word], [sku]: n }; dirty = true; }
        if (dirty) await put('voice_dict', d);
      } else if (s.key === 'categories') {
        const d = { ...(mine?.value || {}) }; let dirty = false;
        for (const [n, v] of Object.entries(s.value || {})) {
          if (!v || v === d[n] || v === DEFAULT_CAT[n]) continue;
          if (!d[n] || d[n] === DEFAULT_CAT[n] || s.updated_at > mine.updated_at) { d[n] = v; dirty = true; }
        }
        if (dirty) await put('categories', d);
      }
    }
  });
  return report;
}
