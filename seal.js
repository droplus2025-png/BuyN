// Tamper-evidence for the audit log: every entry carries the hash of the previous one (a chain, one chain per device).
// Editing, deleting, inserting or re-ordering an entry breaks the chain and the integrity check reports it.
// Also the SHA-256 helper used by the access codes.
const enc = new TextEncoder();
export async function sha256(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// JSON with sorted keys (undefined dropped), so the same data always gives the same text
export function stable(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}
export const GENESIS = 'GENESIS';
export const entryHash = (e) => sha256(`${e.prev_hash}|${e.seq}|${e.dev}|${stable({ at: e.at, user_id: e.user_id, action: e.action, entity: e.entity, entity_id: e.entity_id, old_data: e.old_data, new_data: e.new_data })}`);
export const headKey = (dev) => `audit_head:${dev}`;

// the chain check (called by the whole-database integrity check, so a backup file with an edited log is refused too)
export async function auditProblems(tx) {
  const problems = [], rows = await tx.all('audit_log');
  const heads = new Map((await tx.find('settings', (s) => String(s.key).startsWith('audit_head:'))).map((s) => [s.key, s.value]));
  const devs = new Set(rows.filter((r) => r.hash).map((r) => r.dev));
  for (const k of heads.keys()) devs.add(k.slice('audit_head:'.length));
  for (const dev of devs) {
    const chain = rows.filter((r) => r.hash && r.dev === dev).sort((a, b) => a.seq - b.seq);
    let prev = GENESIS;
    for (const [i, r] of chain.entries()) {
      if (r.seq !== i + 1) { problems.push({ check: 'audit_chain', ref: `#${r.seq}`, detail: `missing or duplicated entry before #${r.seq}` }); break; }
      if (r.prev_hash !== prev) { problems.push({ check: 'audit_chain', ref: `#${r.seq}`, detail: 'chain broken' }); break; }
      if (r.hash !== await entryHash(r)) { problems.push({ check: 'audit_chain', ref: `#${r.seq}`, detail: 'entry was modified' }); break; }
      prev = r.hash;
    }
    const head = heads.get(`audit_head:${dev}`), last = chain[chain.length - 1];
    if (head && (!last || last.hash !== head.hash || last.seq !== head.seq)) problems.push({ check: 'audit_chain', ref: dev, detail: 'last entries are missing' });
    const first = chain[0];
    if (first) for (const r of rows) if (!r.hash && r.at > first.at) problems.push({ check: 'audit_chain', ref: r.id, detail: 'entry without seal after the chain started' });
  }
  return problems;
}
