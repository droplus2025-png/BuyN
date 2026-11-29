// Held sales ("تعليق فاتورة"): park the cart of an invoice sale, serve someone else, recall it later. 3 at most, shared by
// everyone who sells on this device. A held cart is NOT an operation (no stock, no cash, no debt move) - but hold / recall /
// discard are written in the audit log. Rows are never deleted (the store forbids it): a recalled or discarded one is emptied.
import { fail } from './errors.js';
import { audit } from './post.js';

export const MAX_HELD = 3;
const str = (v) => typeof v === 'string' || typeof v === 'number';

function cleanLines(lines) {
  if (!Array.isArray(lines) || !lines.length) fail('HOLD_EMPTY', 'nothing to hold');
  return lines.map((l) => {
    if (!l || !str(l.name) || !str(l.qty) || !str(l.price) || (l.kind !== 'product' && l.kind !== 'ext')) fail('HOLD_BAD_LINE', 'invalid line');
    return l.kind === 'product'
      ? { kind: 'product', productId: String(l.productId), sku: l.sku ?? null, name: String(l.name), qty: String(l.qty), price: String(l.price) }
      : { kind: 'ext', name: String(l.name), qty: String(l.qty), price: String(l.price), cost: String(l.cost ?? '0') };
  });
}

export function heldApi(ctx) {
  const { store } = ctx;
  const active = (tx) => tx.find('held_sales', (r) => r.status === 'held');

  async function release(id, status, action) {
    return store.transaction(async (tx) => {
      ctx.access.require('sell');
      const row = await tx.get('held_sales', id);
      if (!row || row.status !== 'held') fail('NOT_FOUND', 'held sale not found');
      await tx.update('held_sales', id, { status, lines: [], updated_at: ctx.now().toISOString() });
      await audit(ctx, tx, action, 'held_sales', id, null, { items: row.items, total: row.total });
      return row.lines;
    });
  }

  return {
    // the held sales, oldest first (what the person sees: time, number of items, total, first names)
    list: () => store.transaction(async (tx) => (await active(tx)).sort((a, b) => a.created_at.localeCompare(b.created_at))),
    count: () => store.transaction(async (tx) => (await active(tx)).length),
    // total = the cart total in cents, for display only (it is recomputed when the sale is really made)
    hold: ({ lines, total = 0 }) => store.transaction(async (tx) => {
      ctx.access.require('sell');
      const clean = cleanLines(lines);
      if ((await active(tx)).length >= MAX_HELD) fail('HOLD_FULL', `at most ${MAX_HELD} held sales`);
      const t = ctx.now().toISOString();
      const row = await tx.insert('held_sales', { id: ctx.ids(), status: 'held', user_id: ctx.userId ?? null, lines: clean, items: clean.length,
        total: Number.isInteger(total) && total >= 0 ? total : 0, created_at: t, updated_at: t });
      await audit(ctx, tx, 'held_hold', 'held_sales', row.id, null, { items: row.items, total: row.total });
      return row;
    }),
    recall: (id) => release(id, 'recalled', 'held_recall'),          // returns the lines; the held sale is closed
    discard: (id) => release(id, 'discarded', 'held_discard'),
  };
}
