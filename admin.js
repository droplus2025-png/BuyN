// Owner reset (for tests): wipes operations, KEEPS products and their stock and cost.
// Stock is restored through 'initial' movements. SKUs stay reserved. The audit log is kept.
import { applyMovement, audit } from './post.js';
import { buildBackup, verifyBackup } from './backup.js';
import { fail } from './errors.js';

export function adminApi(ctx) {
  const { store } = ctx;
  // a linked secondary device never resets or restores: only the main device does, and every other device then follows it
  const mainOnly = () => { if (!ctx.mainOnly()) fail('MAIN_DEVICE_ONLY', 'Only the main device can do this'); };
  return {
    // owner: the whole database as one file (the date of the last backup is remembered)
    async backup() {
      ctx.access.requireOwner();
      const file = buildBackup(store, { device_id: ctx.deviceId });
      await store.transaction(async (tx) => {
        const cur = await tx.get('settings', 'last_backup_at'), row = { value: file.exported_at, updated_at: ctx.now().toISOString() };
        if (cur) await tx.update('settings', 'last_backup_at', row); else await tx.insert('settings', { key: 'last_backup_at', ...row });
        await audit(ctx, tx, 'backup_export', 'database', null, null, { exported_at: file.exported_at });
      });
      return file;
    },
    async lastBackupAt() { return store.transaction(async (tx) => (await tx.get('settings', 'last_backup_at'))?.value ?? null); },
    verifyBackup: (file) => { ctx.access.requireOwner(); return verifyBackup(file); },
    // replaces EVERYTHING by the content of a verified backup. The caller must log in again afterwards.
    async restoreBackup(file) {
      ctx.access.requireOwner(); mainOnly();
      const v = await verifyBackup(file);
      if (!v.ok) fail('BACKUP_CORRUPT', 'The backup file does not add up and was refused', { problems: v.problems.slice(0, 5) });
      await store.replaceAll(file.state);
      await store.transaction((tx) => audit(ctx, tx, 'backup_restore', 'database', null, null, { exported_at: file.exported_at, ...v.counts }));
      return v.counts;
    },
    // owner: empties the stock of the shop: every quantity and every price goes to 0 and the movements / price history are erased.
    // The DICTIONARY survives untouched: the products (names, codes), their synonyms, the corrections learned by the voice search
    // and its counters are never deleted (a product at 0 / 0 / 0 is simply "not in the shop yet"; an Excel import fills it again).
    // Refused while invoices still point to products (reset the operations first).
    async resetStock() {
      ctx.access.requireOwner(); mainOnly();
      return store.transaction(async (tx) => {
        if ((await tx.all('invoice_lines')).some((l) => l.product_id)) fail('STOCK_HAS_HISTORY', 'توجد فواتير مرتبطة بالمنتجات: صفّر العمليات أولاً');
        const t = ctx.now().toISOString(); let n = 0;
        for (const t2 of ['stock_movements', 'price_history', 'held_sales']) await tx.deleteAll(t2);
        for (const p of await tx.all('products')) {
          if (!p.qty && !p.purchase_price && !p.sale_price) continue;
          await tx.update('products', p.id, { qty: 0, purchase_price: 0, sale_price: 0, updated_at: t });
          if (!p.deleted_at) n++;
        }
        await audit(ctx, tx, 'reset', 'stock', null, null, { products_reset: n });
        return { products_reset: n };
      }, { allowReset: true });
    },
    async resetOperations() {
      ctx.access.requireOwner(); mainOnly();
      return store.transaction(async (tx) => {
        const keep = (await tx.find('products', p => p.qty > 0 && !p.deleted_at)).map(p => ({ id: p.id, qty: p.qty, cost: p.purchase_price }));
        for (const t of ['invoice_settlements', 'debt_ledger', 'cash_ledger', 'stock_movements', 'price_history',
          'cash_sessions', 'invoice_lines', 'invoices', 'customers', 'suppliers', 'held_sales']) await tx.deleteAll(t);
        for (const p of await tx.all('products')) if (p.qty !== 0) await tx.update('products', p.id, { qty: 0 });
        for (const k of keep) await applyMovement(ctx, tx, { product_id: k.id, reason: 'initial', qty_delta: k.qty, unit_cost: k.cost });
        await audit(ctx, tx, 'reset', 'operations', null, null, { products_kept: keep.length });
        return { products_kept: keep.length };
      }, { allowReset: true });
    },
  };
}
