// Craftsmen directory (plumbers, electricians...): name, trade, phone, district (optional).
// Saved on the device like customers, NEVER touched by the resets, included in the backup file.
// A deleted craftsman is only hidden (deleted_at) and can be restored. One active entry per phone number.
import { fail } from './errors.js';
import { normPhone } from './phone.js';
import { getSetting, audit } from './post.js';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function craftsmenApi(ctx) {
  const { store } = ctx;

  async function check(tx, input, selfId = null) {
    const cc = await getSetting(tx, 'wa_country_code', '212');
    const name = clean(input.name), trade = clean(input.trade), district = clean(input.district), norm = normPhone(input.phone, cc);
    if (!name) fail('NAME_REQUIRED', 'craftsman name is required');
    if (!trade) fail('TRADE_REQUIRED', 'craftsman trade is required');
    if (!norm || norm.length < 6) fail('PHONE_REQUIRED', 'craftsman phone is required (6 digits minimum)');
    const dup = (await tx.find('craftsmen', (r) => r.phone_norm === norm && !r.deleted_at && r.id !== selfId))[0];
    if (dup) fail('DUPLICATE_PHONE', 'this phone number is already in the list', { name: dup.name });
    return { name, trade, district: district || null, phone: clean(input.phone), phone_norm: norm };
  }

  return {
    // deleted: false -> the active list, true -> the hidden ones (to restore)
    list: ({ deleted = false } = {}) => store.transaction(async (tx) =>
      (await tx.find('craftsmen', (r) => deleted ? !!r.deleted_at : !r.deleted_at)).sort((a, b) => a.name.localeCompare(b.name, 'ar'))),
    // trades already used, most frequent first (suggestions while typing)
    trades: () => store.transaction(async (tx) => {
      const n = new Map();
      for (const r of await tx.find('craftsmen', (x) => !x.deleted_at)) n.set(r.trade, (n.get(r.trade) || 0) + 1);
      return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ar')).map(([t]) => t);
    }),
    add: (input) => store.transaction(async (tx) => {
      const f = await check(tx, input), t = ctx.now().toISOString();
      const row = await tx.insert('craftsmen', { id: ctx.ids(), ...f, deleted_at: null, origin_device: ctx.deviceId ?? null, created_at: t, updated_at: t });
      await audit(ctx, tx, 'insert', 'craftsmen', row.id, null, row);
      return row;
    }),
    update: (id, input) => store.transaction(async (tx) => {
      const old = await tx.get('craftsmen', id);
      if (!old) fail('NOT_FOUND', 'craftsman not found');
      const row = await tx.update('craftsmen', id, { ...(await check(tx, input, id)), updated_at: ctx.now().toISOString() });
      await audit(ctx, tx, 'update', 'craftsmen', id, old, row);
      return row;
    }),
    remove: (id) => store.transaction(async (tx) => {
      const old = await tx.get('craftsmen', id);
      if (!old) fail('NOT_FOUND', 'craftsman not found');
      const t = ctx.now().toISOString();
      const row = await tx.update('craftsmen', id, { deleted_at: t, updated_at: t });
      await audit(ctx, tx, 'delete', 'craftsmen', id, old, row);
      return row;
    }),
    restore: (id) => store.transaction(async (tx) => {
      const old = await tx.get('craftsmen', id);
      if (!old) fail('NOT_FOUND', 'craftsman not found');
      if ((await tx.find('craftsmen', (r) => r.phone_norm === old.phone_norm && !r.deleted_at && r.id !== id)).length) fail('DUPLICATE_PHONE', 'this phone number is already in the list');
      const row = await tx.update('craftsmen', id, { deleted_at: null, updated_at: ctx.now().toISOString() });
      await audit(ctx, tx, 'restore', 'craftsmen', id, old, row);
      return row;
    }),
  };
}
