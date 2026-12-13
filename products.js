// Products: SKU never reused, price history, stock only through movements.
import { fail } from './errors.js';
import { parseScaled, parsePrice, parseQty, fmtPrice, fmtQty } from './money.js';
import { audit, applyMovement } from './post.js';
import { DICTIONARY } from './dictionary-data.js';
import { matchVoice, normText, parseSpoken, splitSynonyms } from './voice-match.js';

const nameKey = (s) => String(s).trim().toLowerCase();
// sale price: max 2 decimals (like the database column)
const parseSalePrice = (v, label) => parseScaled(v, 2, label) * 100;

// Product code = ONE category digit (0-9) + product number (1, 2, 3 ... no leading zero, no product 0). Stored as text.
const CODE_RE = /^[0-9][1-9][0-9]*$/;
export const catOf = (code) => String(code)[0];
const numOf = (code) => Number(String(code).slice(1));
const skuCmp = (a, b) => (catOf(a) - catOf(b)) || (numOf(a) - numOf(b));
async function nextSku(tx, cat = '0') {
  const used = new Set((await tx.all('sku_registry')).map(r => r.sku));
  let n = 1; while (used.has(`${cat}${n}`)) n++;
  return `${cat}${n}`;
}
async function reserveSku(ctx, tx, sku, productId) {
  const r = await tx.get('sku_registry', sku);
  if (r && r.product_id !== productId) fail('SKU_TAKEN', `SKU ${sku} already belongs to another product`, { sku });
  if (!r) await tx.insert('sku_registry', { sku, product_id: productId });
}
async function assertNameFree(tx, name, exceptId) {
  const dup = (await tx.find('products', p => !p.deleted_at && nameKey(p.name) === nameKey(name) && p.id !== exceptId))[0];
  if (dup) fail('PRODUCT_EXISTS', 'هذا المنتج موجود', { sku: dup.sku, name: dup.name });
}

// An external (on-order) item that a customer brings back is now goods in the shop: it gets a product (or reuses the one with
// the same name) so that its quantity enters the stock and its cost enters the value of the shop. Used by returns.js only.
// `edit` (optional, chosen by the user when confirming the return): { name, cat, purchasePrice, salePrice }.
// A product with the same name already in the stock is reused (its quantity grows; the other edits are not applied to it).
// Returns { id, cost }: the cost of the returned pieces, used for the weighted cost of the stock.
export async function productForReturnedExternal(ctx, tx, line, edit = {}) {
  const name = String(edit.name ?? line.name ?? '').trim();
  if (!name) fail('NAME_REQUIRED', 'Product name is required');
  const cost = edit.purchasePrice != null && edit.purchasePrice !== '' ? parsePrice(edit.purchasePrice, 'purchase price') : line.unit_cost;
  const found = (await tx.find('products', p => !p.deleted_at && nameKey(p.name) === nameKey(name)))[0];
  if (found) return { id: found.id, cost };
  const cat = String(edit.cat ?? '0');
  if (!/^\d$/.test(cat)) fail('BAD_CATEGORY', 'Category must be one digit');
  const sku = await nextSku(tx, cat), t = ctx.now().toISOString();
  const sale = edit.salePrice != null && edit.salePrice !== '' ? parseSalePrice(edit.salePrice, 'sale price') : Math.round(line.unit_price / 100) * 100;
  const p = await tx.insert('products', { id: ctx.ids(), sku, cat: catOf(sku), num: numOf(sku), name,
    purchase_price: cost, sale_price: sale,
    qty: 0, deleted_at: null, origin_device: ctx.deviceId ?? null, created_at: t, updated_at: t });
  await reserveSku(ctx, tx, sku, p.id);
  await audit(ctx, tx, 'insert', 'products', p.id, null, p);
  return { id: p.id, cost };
}

// Synonyms of a product (what the sellers really say: جبص = جبس = كبس = platre): one settings row per product, key syn:<product id>.
// It travels with the normal synchronisation and with the backup; a deleted product keeps its row (restore brings it back).
const SYN = 'syn:';
async function synMap(tx) {
  const m = new Map();
  for (const r of await tx.find('settings', (x) => String(x.key).startsWith(SYN))) m.set(String(r.key).slice(SYN.length), r.value?.w || []);
  return m;
}
async function writeSyn(ctx, tx, id, list) {
  const cur = await tx.get('settings', SYN + id), row = { value: { w: list }, updated_at: ctx.now().toISOString() };
  if (cur) await tx.update('settings', SYN + id, row); else await tx.insert('settings', { key: SYN + id, ...row });
}

// The NAME of a product is always its FIRST synonym. It is derived, never stored twice: a renamed product shows its new name first by itself.
const named = (p, words = []) => [p.name, ...words.filter((w) => normText(w) !== normText(p.name))];
// The synonyms box starts with the name: take it off before splitting (a name may contain - , / that would be cut). Only a WHOLE leading name goes.
function stripName(input, p) {
  if (Array.isArray(input)) return input.filter((w, i) => !(i === 0 && normText(w) === normText(p.name)));
  const s = String(input ?? '').trim(), n = p.name.trim();
  return s.toLowerCase().startsWith(n.toLowerCase()) && /^\s*(?:[-,،;؛|\n\r]|$)/.test(s.slice(n.length)) ? s.slice(n.length) : s;
}

const isEmpty = (p) => !p.deleted_at && !Number(p.qty) && !Number(p.purchase_price) && !Number(p.sale_price);   // does not exist in the shop (yet)
async function hidingEmpty(tx) { return (await tx.get('settings', 'hide_empty'))?.value === true; }
const entryName = (e, lang) => (lang === 'ar' && e.ar ? e.ar : e.fr);

export function productsApi(ctx) {
  const { store } = ctx;
  return {
    async create({ name, purchasePrice = 0, salePrice = 0, sku, qty = 0, cat = '0' }) {
      ctx.access.require('add_product');
      const q = parseQty(qty, 'qty');
      if (q > 0) ctx.access.require('manage_stock');          // initial stock = owner job by default
      return store.transaction(async (tx) => {
        if (!name || !String(name).trim()) fail('NAME_REQUIRED', 'Product name is required');
        await assertNameFree(tx, name);
        if (!/^[0-9]$/.test(String(cat))) fail('BAD_CATEGORY', 'Category is one digit 0-9');
        const wanted = sku == null ? await nextSku(tx, String(cat)) : String(sku);
        if (!CODE_RE.test(wanted)) fail('BAD_SKU', 'Code = category digit + product number (1, 2, 3...)');
        if ((await tx.find('products', p => p.sku === wanted))[0]) fail('SKU_TAKEN', `SKU ${wanted} is used`, { sku: wanted });
        const t = ctx.now().toISOString();
        const p = await tx.insert('products', { id: ctx.ids(), sku: wanted, cat: catOf(wanted), num: numOf(wanted), name: String(name).trim(),
          purchase_price: parsePrice(purchasePrice, 'purchase price'), sale_price: parseSalePrice(salePrice, 'sale price'),
          qty: 0, deleted_at: null, origin_device: ctx.deviceId ?? null, created_at: t, updated_at: t });
        await reserveSku(ctx, tx, wanted, p.id);
        await audit(ctx, tx, 'insert', 'products', p.id, null, p);
        if (q > 0) await applyMovement(ctx, tx, { product_id: p.id, reason: 'initial', qty_delta: q, unit_cost: p.purchase_price });
        return tx.get('products', p.id);
      });
    },

    // smallest free code of a category (numbers of deleted products stay reserved); `taken` = codes already planned elsewhere
    async nextCode(cat = '0', taken = []) {
      if (!/^[0-9]$/.test(String(cat))) fail('BAD_CATEGORY', 'Category is one digit 0-9');
      const skip = new Set(taken.map(String));
      return store.transaction(async (tx) => {
        const used = new Set((await tx.all('sku_registry')).map((r) => r.sku));
        let n = 1; while (used.has(`${cat}${n}`) || skip.has(`${cat}${n}`)) n++;
        return `${cat}${n}`;
      });
    },
    // the product with this name (same spelling rules as the "name is free" check), or null
    async byName(name) { return store.transaction(async (tx) => (await tx.find('products', (p) => !p.deleted_at && nameKey(p.name) === nameKey(name)))[0] || null); },

    // prices and name: every change is journaled; SKU change / delete need manage_stock
    async update(id, { name, purchasePrice, salePrice, sku }) {
      return store.transaction(async (tx) => {
        const p = await tx.get('products', id);
        if (!p || p.deleted_at) fail('UNKNOWN_PRODUCT', 'Unknown product');
        const patch = {};
        if (name !== undefined) { if (!String(name).trim()) fail('NAME_REQUIRED', 'Product name is required'); await assertNameFree(tx, name, id); patch.name = String(name).trim(); }
        if (purchasePrice !== undefined) { ctx.access.require('edit_purchase_price'); patch.purchase_price = parsePrice(purchasePrice, 'purchase price'); }
        if (salePrice !== undefined) { ctx.access.require('edit_sale_price'); patch.sale_price = parseSalePrice(salePrice, 'sale price'); }
        if (sku !== undefined && String(sku) !== p.sku) {
          ctx.access.require('manage_stock');
          const n = String(sku);
          if (!CODE_RE.test(n)) fail('BAD_SKU', 'Code = category digit + product number (1, 2, 3...)');
          if ((await tx.find('products', x => x.sku === n && x.id !== id))[0]) fail('SKU_TAKEN', `SKU ${n} is used`, { sku: n });
          await reserveSku(ctx, tx, n, id);
          patch.sku = n; patch.cat = catOf(n); patch.num = numOf(n);
        }
        if (!Object.keys(patch).length) return p;
        patch.updated_at = ctx.now().toISOString();
        if (patch.name !== undefined || patch.sku !== undefined) patch.cat_at = ctx.now().toISOString();
        const u = await tx.update('products', id, patch);
        if ((patch.purchase_price ?? p.purchase_price) !== p.purchase_price || (patch.sale_price ?? p.sale_price) !== p.sale_price) {
          await tx.insert('price_history', { id: ctx.ids(), product_id: id, old_purchase_price: p.purchase_price,
            new_purchase_price: u.purchase_price, old_sale_price: p.sale_price, new_sale_price: u.sale_price,
            changed_by: ctx.userId ?? null, changed_at: ctx.now().toISOString() });
        }
        await audit(ctx, tx, 'update', 'products', id, p, u);
        if (patch.name && normText(patch.name) !== normText(p.name)) {            // renamed: the old name stays a synonym (the new one is first by itself)
          const have = ((await synMap(tx)).get(id) || []).filter((w) => normText(w) !== normText(patch.name));
          if (!have.some((w) => normText(w) === normText(p.name))) have.push(p.name);
          await writeSyn(ctx, tx, id, have.slice(0, 40));
        }
        return u;
      });
    },

    async remove(id) {                                         // soft delete: the SKU stays reserved
      ctx.access.require('manage_stock');
      return store.transaction(async (tx) => {
        const p = await tx.get('products', id);
        if (!p || p.deleted_at) fail('UNKNOWN_PRODUCT', 'Unknown product');
        const u = await tx.update('products', id, { deleted_at: ctx.now().toISOString(), updated_at: ctx.now().toISOString() });
        await audit(ctx, tx, 'update', 'products', id, p, u);
      });
    },

    // ---- synonyms (the dictionary of the shop). Anybody who can see the stock can add words; the owner can paste a whole table.
    async synonyms(id) {
      ctx.access.require('view_stock');
      return store.transaction(async (tx) => { const p = await tx.get('products', id); return p ? named(p, (await synMap(tx)).get(id) || []) : []; });
    },
    async allSynonyms() {                                                  // { productId: [name, ...words] } for every live product (stock screen)
      ctx.access.require('view_stock');
      return store.transaction(async (tx) => {
        const syn = await synMap(tx);
        return Object.fromEntries((await tx.find('products', (p) => !p.deleted_at)).map((p) => [p.id, named(p, syn.get(p.id) || [])]));
      });
    },
    async setSynonyms(id, input) {                                          // replaces the list of this product (its name stays first by itself)
      ctx.access.require('view_stock');
      return store.transaction(async (tx) => {
        const p = await tx.get('products', id);
        if (!p || p.deleted_at) fail('UNKNOWN_PRODUCT', 'Unknown product');
        const list = splitSynonyms(stripName(input, p));
        await writeSyn(ctx, tx, id, list.filter((w) => normText(w) !== normText(p.name)));
        return named(p, (await synMap(tx)).get(id) || []);
      });
    },
    // paste of the dictionary table: rows = [{ name, synonyms }] (name = product name in the stock). Words are ADDED, nothing is erased.
    async importSynonyms(rows) {
      ctx.access.require('manage_stock');
      return store.transaction(async (tx) => {
        const all = await tx.find('products', (p) => !p.deleted_at), syn = await synMap(tx);
        const report = { products: 0, words: 0, missing: [] };
        for (const r of rows || []) {
          const name = String(r.name ?? '').trim(); if (!name) continue;
          const words = splitSynonyms(r.synonyms); if (!words.length) continue;
          const p = all.find((x) => nameKey(x.name) === nameKey(name));
          if (!p) { report.missing.push(name); continue; }
          const have = syn.get(p.id) || [], keys = new Set([normText(p.name), ...have.map(normText)]);
          const add = words.filter((w) => !keys.has(normText(w)));
          if (!add.length) continue;
          const merged = [...have, ...add].slice(0, 40);
          await writeSyn(ctx, tx, p.id, merged); syn.set(p.id, merged);
          report.products++; report.words += add.length;
        }
        await audit(ctx, tx, 'import', 'synonyms', null, null, { products: report.products, words: report.words });
        return report;
      });
    },

    // ---- the dictionary of the program fills the stock of the shop (nothing of it is ever shown as a dictionary).
    // Entries not yet applied (v > applied version) become products: quantity 0, prices 0, name in the chosen language, the other name
    // and the synonyms kept as words for the voice search. Fixed id + fixed code: two devices of one shop produce the SAME rows.
    // Nothing the shop changed is touched: a name already in the stock, a code already used or a product already seeded (even deleted) is skipped.
    async seedDictionary() {
      if (!ctx.access.all().manage_stock) return { added: 0, version: null };
      return store.transaction(async (tx) => {
        const applied = Number((await tx.get('settings', 'dict_version'))?.value) || 0;
        if (DICTIONARY.version <= applied) return { added: 0, version: applied };
        const lang = (await tx.get('settings', 'name_lang'))?.value === 'ar' ? 'ar' : 'fr', t = ctx.now().toISOString();
        const live = await tx.find('products', (p) => !p.deleted_at), names = new Set(live.map((p) => nameKey(p.name)));
        let added = 0;
        for (const e of DICTIONARY.entries) {
          if (e.v <= applied) continue;
          const id = `dict-${e.sku}`;
          if (await tx.get('products', id)) continue;
          const name = entryName(e, lang), other = lang === 'ar' ? e.fr : e.ar;
          if (!CODE_RE.test(e.sku) || names.has(nameKey(name)) || (await tx.get('sku_registry', e.sku))) continue;
          const p = await tx.insert('products', { id, sku: e.sku, cat: catOf(e.sku), num: numOf(e.sku), name, dict_sku: e.sku,
            purchase_price: 0, sale_price: 0, qty: 0, deleted_at: null, origin_device: ctx.deviceId ?? null, created_at: t, updated_at: t });
          await reserveSku(ctx, tx, e.sku, id); names.add(nameKey(name)); added++;
          const words = splitSynonyms([other || '', e.syn || ''].join('\n')).filter((w) => normText(w) !== normText(name));
          if (words.length) await writeSyn(ctx, tx, id, words);
        }
        const cur = await tx.get('settings', 'dict_version'), row = { value: DICTIONARY.version, updated_at: t };
        if (cur) await tx.update('settings', 'dict_version', row); else await tx.insert('settings', { key: 'dict_version', ...row });
        return { added, version: DICTIONARY.version };
      });
    },
    // French <-> Arabic names of the products that came from the dictionary and that the shop did not rename. The old name stays a synonym.
    async setNameLanguage(lang) {
      ctx.access.requireOwner();
      if (lang !== 'fr' && lang !== 'ar') fail('BAD_LANGUAGE', 'fr or ar');
      return store.transaction(async (tx) => {
        const t = ctx.now().toISOString(), cur = await tx.get('settings', 'name_lang');
        if (cur) await tx.update('settings', 'name_lang', { value: lang, updated_at: t }); else await tx.insert('settings', { key: 'name_lang', value: lang, updated_at: t });
        const live = await tx.find('products', (p) => !p.deleted_at), used = new Set(live.map((p) => nameKey(p.name))), syn = await synMap(tx);
        let renamed = 0;
        for (const p of live) {
          const e = p.dict_sku && DICTIONARY.entries.find((x) => x.sku === p.dict_sku); if (!e) continue;
          const want = entryName(e, lang);
          if (nameKey(p.name) === nameKey(want)) continue;
          if (![e.fr, e.ar].some((n) => n && nameKey(n) === nameKey(p.name))) continue;                  // renamed by the shop: not touched
          if (used.has(nameKey(want))) continue;
          const u = await tx.update('products', p.id, { name: want, cat_at: t, updated_at: t });
          used.delete(nameKey(p.name)); used.add(nameKey(want)); renamed++;
          await audit(ctx, tx, 'update', 'products', p.id, p, u);
          const words = splitSynonyms([...(syn.get(p.id) || []), p.name].join('\n')).filter((w) => normText(w) !== normText(want));
          await writeSyn(ctx, tx, p.id, words);
        }
        return { renamed };
      });
    },
    // products that do not exist in the shop: quantity 0 and both prices 0 (hide them with the setting hide_empty, or delete them here)
    async emptyCount() {
      ctx.access.require('view_stock');
      return store.transaction(async (tx) => (await tx.find('products', isEmpty)).length);
    },
    async removeEmpty() {                                                  // soft delete, the codes stay reserved, history is untouched
      ctx.access.require('manage_stock');
      return store.transaction(async (tx) => {
        const t = ctx.now().toISOString(), list = await tx.find('products', isEmpty);
        for (const p of list) { const u = await tx.update('products', p.id, { deleted_at: t, updated_at: t }); await audit(ctx, tx, 'update', 'products', p.id, p, u); }
        return { removed: list.length };
      });
    },

    // ---- voice search: what was heard (several guesses) -> nearest products; a correction is remembered (settings.voice_dict)
    async voice(alts, limit = 5) {
      ctx.access.require('view_stock');
      return store.transaction(async (tx) => {
        const syn = await synMap(tx);
        const hide = await hidingEmpty(tx);
        const all = (await tx.find('products', (p) => !p.deleted_at && !(hide && isEmpty(p)))).map((p) => ({ ...p, aliases: syn.get(p.id) || [] }));
        const learned = (await tx.get('settings', 'voice_dict'))?.value || {};
        // the leading number is the quantity; the rest is the product
        let qty = null, qc = -1; const cleaned = [];
        for (const a of alts || []) {
          const t = typeof a === 'string' ? a : a?.t, c = typeof a === 'string' ? 0.8 : a?.c ?? 0.8, sp = parseSpoken(t);
          if (sp.qty && c > qc) { qty = sp.qty; qc = c; }
          if (sp.rest) cleaned.push({ t: sp.rest, c });
        }
        return { ...matchVoice(cleaned, all, learned, limit), qty, alts: cleaned };
      });
    },
    async voiceLearn(heard, productId) {
      ctx.access.require('view_stock');
      const keys = [...new Set((Array.isArray(heard) ? heard : [heard]).map((h) => normText(typeof h === 'string' ? h : h?.t)).filter((k) => k.length >= 2))].slice(0, 3);
      if (!keys.length) return;
      return store.transaction(async (tx) => {
        const p = await tx.get('products', productId);
        if (!p || p.deleted_at) return;
        const cur = await tx.get('settings', 'voice_dict');
        const d = { ...(cur?.value || {}) };
        for (const k of keys) {
          if (k === normText(p.name)) continue;                          // already the exact name: nothing to learn
          d[k] = { ...(d[k] || {}), [p.sku]: ((d[k] || {})[p.sku] || 0) + 1 };
        }
        const names = Object.keys(d);
        for (const k of names.slice(0, Math.max(0, names.length - 600))) delete d[k];       // the dictionary stays small (oldest forgotten)
        const row = { value: d, updated_at: ctx.now().toISOString() };
        if (cur) await tx.update('settings', 'voice_dict', row); else await tx.insert('settings', { key: 'voice_dict', ...row });
      });
    },

    // ---- voice-search counters (this device only). One attempt = ONE primary outcome: auto | listed | none.
    //      Secondary: undo (the auto choice was wrong), pick (a listed guess was chosen, with its rank), pickU (chosen after an undo).
    async voiceStat(ev) {
      ctx.access.require('view_stock');
      const lang = ev?.lang === 'fr-FR' ? 'fr-FR' : 'ar-MA', kind = ev?.kind;
      if (!['auto', 'undo', 'listed', 'pick', 'pickU', 'none'].includes(kind)) return;
      return store.transaction(async (tx) => {
        const cur = await tx.get('settings', 'voice_stats');
        const all = { ...(cur?.value || {}) }, byDay = { ...(all[lang] || {}) };
        const day = ctx.now().toISOString().slice(0, 10), d = { ...(byDay[day] || {}) };
        d[kind] = (d[kind] || 0) + 1;
        if (kind === 'pick') { const k = `r${Math.min(4, Math.max(1, Number(ev.rank) || 4))}`; d[k] = (d[k] || 0) + 1; }
        if ((kind === 'auto' || kind === 'pick') && Number(ev.ms) > 0 && Number(ev.ms) < 120000) { d.ms = (d.ms || 0) + Math.round(ev.ms); d.msn = (d.msn || 0) + 1; }
        byDay[day] = d;
        for (const k of Object.keys(byDay).sort().slice(0, Math.max(0, Object.keys(byDay).length - 60))) delete byDay[k];   // 60 days kept
        all[lang] = byDay;
        const row = { value: all, updated_at: ctx.now().toISOString() };
        if (cur) await tx.update('settings', 'voice_stats', row); else await tx.insert('settings', { key: 'voice_stats', ...row });
      });
    },
    async voiceStats() {
      ctx.access.requireOwner();
      return store.transaction(async (tx) => {
        const all = (await tx.get('settings', 'voice_stats'))?.value || {}, out = [];
        for (const lang of ['ar-MA', 'fr-FR']) {
          const t = {};
          for (const d of Object.values(all[lang] || {})) for (const [k, v] of Object.entries(d)) t[k] = (t[k] || 0) + v;
          const g = (k) => t[k] || 0, tries = g('auto') + g('listed') + g('none');
          if (!tries) continue;
          const hits3 = Math.max(0, g('auto') - g('undo')) + g('r1') + g('r2') + g('r3');
          out.push({ lang, tries, auto: g('auto'), undo: g('undo'), listed: g('listed'), picked: g('pick'), recovered: g('pickU'), none: g('none'),
            top3: hits3 / tries, autoRate: g('auto') / tries, undoRate: g('auto') ? g('undo') / g('auto') : 0, noneRate: g('none') / tries,
            avgSec: g('msn') ? g('ms') / g('msn') / 1000 : null });
        }
        return out;
      });
    },
    async voiceStatsReset() {
      ctx.access.requireOwner();
      return store.transaction(async (tx) => { if (await tx.get('settings', 'voice_stats')) await tx.update('settings', 'voice_stats', { value: {}, updated_at: ctx.now().toISOString() }); });
    },

    // deleted products (kept forever: their number is never reused) and their restoration
    async deleted() {
      ctx.access.require('manage_stock');
      return store.transaction(async (tx) => (await tx.find('products', (p) => !!p.deleted_at)).sort((a, b) => skuCmp(a.sku, b.sku)));
    },
    async restore(id) {
      ctx.access.require('manage_stock');
      return store.transaction(async (tx) => {
        const p = await tx.get('products', id);
        if (!p || !p.deleted_at) fail('UNKNOWN_PRODUCT', 'Unknown or not deleted product');
        await assertNameFree(tx, p.name, id);                  // the name may have been taken by a new product meanwhile
        const u = await tx.update('products', id, { deleted_at: null, updated_at: ctx.now().toISOString() });
        await audit(ctx, tx, 'restore', 'products', id, p, u);
        return u;
      });
    },

    // manual correction of the quantity (damage, inventory count): journaled movement
    async adjustStock(id, delta, reason = 'adjustment') {
      ctx.access.require('manage_stock');
      if (!['adjustment', 'damage'].includes(reason)) fail('BAD_REASON', 'Reason must be adjustment or damage');
      const d = Number(delta) < 0 ? -parseQty(String(delta).replace('-', '')) : parseQty(delta);
      if (d === 0) fail('BAD_NUMBER', 'Nothing to adjust');
      return store.transaction(async (tx) => applyMovement(ctx, tx, { product_id: id, reason, qty_delta: d }));
    },

    // the owner corrects a quantity (inventory count): journaled as an adjustment movement
    async setQty(id, newQty) {
      ctx.access.require('manage_stock');
      const target = parseQty(newQty, 'qty');
      return store.transaction(async (tx) => {
        const p = await tx.get('products', id);
        if (!p || p.deleted_at) fail('UNKNOWN_PRODUCT', 'Unknown product');
        if (target === p.qty) return p;
        await applyMovement(ctx, tx, { product_id: id, reason: 'adjustment', qty_delta: target - p.qty });
        return tx.get('products', id);
      });
    },

    // CSV for Excel: Sku;Produit;PA;AV;Qte  (same order the paste/import expects)
    async exportCsv() {
      ctx.access.require('manage_stock');
      const cell = (v) => { const s = String(v); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      return store.transaction(async (tx) => {
        const rows = (await tx.find('products', (p) => !p.deleted_at)).sort((a, b) => skuCmp(a.sku, b.sku));
        return ['Sku;Produit;PA;AV;Qte', ...rows.map((p) => [p.sku, cell(p.name), fmtPrice(p.purchase_price), fmtPrice(p.sale_price), fmtQty(p.qty)].join(';'))].join('\r\n');
      });
    },

    // import rows (CSV / paste): blank lines ignored, same name or SKU twice -> one line kept,
    // empty prices/qty -> 0, existing products are reported, never duplicated
    async import(rows) {
      ctx.access.require('manage_stock');
      return store.transaction(async (tx) => {
        const seenNames = new Set(), seenSkus = new Set();
        const report = { created: 0, filled: 0, skipped: [] };
        for (const r of rows) {
          const name = String(r.name ?? '').trim();
          if (!name) continue;
          const sku = r.sku === undefined || r.sku === '' || r.sku === null ? null : String(r.sku).trim();
          if (sku && !CODE_RE.test(sku)) { report.skipped.push({ name, reason: 'bad_code' }); continue; }
          if (seenNames.has(nameKey(name)) || (sku && seenSkus.has(sku))) { report.skipped.push({ name, reason: 'duplicate_in_file' }); continue; }
          seenNames.add(nameKey(name)); if (sku) seenSkus.add(sku);
          const same = (await tx.find('products', p => !p.deleted_at && nameKey(p.name) === nameKey(name)))[0];
          if (same) {                                                  // a product at 0 / 0 / 0 (not in the shop yet, or after a stock reset) is FILLED: its code and its synonyms stay
            const cost = parsePrice(r.purchasePrice ?? 0, 'purchase price'), sale = parseSalePrice(r.salePrice ?? 0, 'sale price'), q = parseQty(r.qty ?? 0, 'qty');
            if (!isEmpty(same) || (!cost && !sale && !q)) { report.skipped.push({ name, reason: 'exists' }); continue; }
            await tx.update('products', same.id, { purchase_price: cost, sale_price: sale, updated_at: ctx.now().toISOString() });
            if (q > 0) await applyMovement(ctx, tx, { product_id: same.id, reason: 'import', qty_delta: q, unit_cost: cost });
            report.filled++; continue;
          }
          if (sku && (await tx.find('products', p => p.sku === sku))[0]) { report.skipped.push({ name, reason: 'sku_taken' }); continue; }
          const cat = String(r.cat ?? '0');
          if (!sku && !/^[0-9]$/.test(cat)) { report.skipped.push({ name, reason: 'bad_category' }); continue; }
          const wanted = sku || await nextSku(tx, cat);
          const t = ctx.now().toISOString();
          const cost = parsePrice(r.purchasePrice ?? 0, 'purchase price');
          const p = await tx.insert('products', { id: ctx.ids(), sku: wanted, cat: catOf(wanted), num: numOf(wanted), name, purchase_price: cost,
            sale_price: parseSalePrice(r.salePrice ?? 0, 'sale price'), qty: 0, deleted_at: null,
            origin_device: ctx.deviceId ?? null, created_at: t, updated_at: t });
          await reserveSku(ctx, tx, wanted, p.id);
          const q = parseQty(r.qty ?? 0, 'qty');
          if (q > 0) await applyMovement(ctx, tx, { product_id: p.id, reason: 'import', qty_delta: q, unit_cost: cost });
          report.created++;
        }
        await audit(ctx, tx, 'import', 'products', null, null, { created: report.created, filled: report.filled, skipped: report.skipped.length });
        return report;
      });
    },

    // search: digits = SKU only, letters = name only
    async search(text, limit = 30) {
      ctx.access.require('view_stock');
      const q = String(text ?? '').trim().toLowerCase();
      return store.transaction(async (tx) => {
        const hide = await hidingEmpty(tx);
        const all = (await tx.find('products', p => !p.deleted_at && !(hide && isEmpty(p))));
        const syn = !q || /^\d+$/.test(q) ? null : await synMap(tx);
        const hit = !q ? all : /^\d+$/.test(q) ? all.filter(p => p.sku.startsWith(q)) : all.filter(p => p.name.toLowerCase().includes(q) || (syn.get(p.id) || []).some((w) => w.toLowerCase().includes(q)));
        return hit.sort((a, b) => skuCmp(a.sku, b.sku)).slice(0, limit);
      });
    },
  };
}
