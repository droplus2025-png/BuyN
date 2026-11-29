// Backup file: the WHOLE database as one JSON file (export), and a verified restore (import).
// A file is checked (format, owner present, every invoice / stock / debt figure re-verified)
// BEFORE it replaces anything, so a damaged or edited file can never corrupt the program.
import { createMemoryStore, TABLES } from './memory-store.js';
import { integrityProblems } from './queries.js';
import { fail } from './errors.js';

const BACKUP_FORMAT = 'pos-backup';
const BACKUP_VERSION = 1;

export function buildBackup(store, meta = {}) {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exported_at: new Date().toISOString(), ...meta, state: store.export() };
}

export async function verifyBackup(file) {
  if (!file || file.format !== BACKUP_FORMAT) fail('BAD_BACKUP', 'This is not a backup file of the program');
  if (!Number.isInteger(file.version) || file.version < 1 || file.version > BACKUP_VERSION) fail('BAD_BACKUP', 'Unsupported backup version');
  const st = file.state;
  if (!st || typeof st !== 'object') fail('BAD_BACKUP', 'The backup has no data');
  // Some tables were introduced in later releases (for example craftsmen);
  // keep older backups restorable while validating every table that is present.
  for (const t of TABLES) if (st[t] !== undefined && !Array.isArray(st[t])) fail('BAD_BACKUP', `Table ${t} is damaged`);
  for (const t of ['app_users', 'settings', 'products', 'invoices', 'invoice_lines', 'stock_movements', 'cash_ledger', 'debt_ledger', 'invoice_settlements']) {
    if (!Array.isArray(st[t])) fail('BAD_BACKUP', `Required table ${t} is missing or damaged`);
  }
  if (!(st.app_users || []).some((u) => u.role === 'owner')) fail('BAD_BACKUP', 'The backup has no owner account');
  const problems = await createMemoryStore(st).transaction((tx) => integrityProblems(tx));
  const count = (t) => (st[t] || []).length;
  return { ok: problems.length === 0, problems, counts: { products: count('products'), invoices: count('invoices'), customers: count('customers'), suppliers: count('suppliers'), craftsmen: count('craftsmen') },
    exported_at: file.exported_at };
}
