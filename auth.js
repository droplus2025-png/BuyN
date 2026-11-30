// Access code -> role (automatic). Simple, local, works offline.
// The code is never stored: only SHA-256(salt + code). Owner manages employees and permissions.
import { fail } from './errors.js';
import { createAccess, isPermissionKey, CATALOG } from './permissions.js';
import { sha256 } from './seal.js';
import { audit } from './post.js';

// Codes are never stored: only a slow salted hash (PBKDF2-SHA256, 'p1$' prefix). Accounts made by older versions
// (a single SHA-256, no prefix) still log in and are upgraded to the new hash at their next login.
const ITERATIONS = 150000;
const enc = new TextEncoder();
async function slowHash(salt, code) {
  const key = await globalThis.crypto.subtle.importKey('raw', enc.encode(String(code)), 'PBKDF2', false, ['deriveBits']);
  const bits = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: ITERATIONS }, key, 256);
  return 'p1$' + [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const MAX_FAILS = 5, LOCK_MS = 60000;                       // 5 wrong codes in a row -> login locked for one minute
const getSalt = async (tx, ctx, create) => {
  let s = await tx.get('settings', 'code_salt');
  if (!s && create) s = await tx.insert('settings', { key: 'code_salt', value: ctx.ids(), updated_at: ctx.now().toISOString() });
  if (!s) fail('NOT_SETUP', 'The program has no owner yet');
  return s.value;
};
const checkCode = (code) => { if (!/^.{4,}$/.test(String(code ?? ''))) fail('WEAK_CODE', 'The access code needs at least 4 characters'); };

export function createAuth({ store, now = () => new Date(), ids = () => globalThis.crypto.randomUUID(), deviceId = null }) {
  const ctx = { now, ids, deviceId };

  async function loadDefaults(tx) {
    const s = await tx.get('settings', 'permission_defaults');
    return s?.value || {};
  }
  async function sessionOf(tx, user) {
    const defaults = await loadDefaults(tx);
    const access = createAccess({ role: user.role, perms: user.perms || {}, defaults });
    return { userId: user.id, name: user.name, role: user.role, access, permissions: access.all() };
  }
  async function uniqueHash(tx, code, salt, exceptId) {
    const h = await slowHash(salt, code), legacy = await sha256(salt + code);
    const dup = (await tx.find('app_users', u => (u.code_hash === h || u.code_hash === legacy) && u.id !== exceptId))[0];
    if (dup) fail('CODE_TAKEN', 'This access code is already used');
    return h;
  }
  const who = (session) => ({ ...ctx, userId: session.userId, deviceId });

  return {
    // true if some account still has exactly this code (used once at start to retire the test-version code); writes nothing
    async codeMatches(code) {
      const salt = (await store.transaction((tx) => tx.get('settings', 'code_salt')))?.value;
      if (!salt) return false;
      const fresh = await slowHash(salt, code), legacy = await sha256(salt + code);
      return store.transaction(async (tx) => (await tx.find('app_users', u => u.active && (u.code_hash === fresh || u.code_hash === legacy))).length > 0);
    },
    async hasOwner() { return store.transaction(async (tx) => (await tx.find('app_users', u => u.role === 'owner')).length > 0); },
    // first launch: the first account is the owner
    async setupOwner({ name, code }) {
      checkCode(code);
      return store.transaction(async (tx) => {
        if ((await tx.find('app_users', u => u.role === 'owner')).length) fail('ALREADY_SETUP', 'An owner already exists');
        const salt = await getSalt(tx, ctx, true);
        const user = await tx.insert('app_users', { id: ids(), name: name || 'المالك', role: 'owner',
          code_hash: await uniqueHash(tx, code, salt), active: true, perms: {}, created_at: now().toISOString(), updated_at: now().toISOString() });
        await audit({ ...ctx, userId: user.id }, tx, 'account_created', 'app_users', user.id, null, { role: 'owner', name: user.name });
        return sessionOf(tx, user);
      });
    },
    // the code identifies the role: no "I am the owner" choice
    async login(code) {
      const c = String(code ?? '');
      const salt = await store.transaction(async (tx) => {
        const s = await getSalt(tx, ctx, false), g = (await tx.get('settings', 'login_guard'))?.value;
        if (g?.until && g.until > now().getTime()) fail('LOGIN_LOCKED', 'Too many wrong codes: wait a moment', { seconds: Math.ceil((g.until - now().getTime()) / 1000) });
        return s;
      });
      const fresh = await slowHash(salt, c), legacy = await sha256(salt + c);          // computed outside the transaction (slow on purpose)
      const r = await store.transaction(async (tx) => {
        const users = await tx.find('app_users', u => u.active);
        let user = users.find(u => u.code_hash === fresh);
        if (!user && (user = users.find(u => u.code_hash === legacy))) await tx.update('app_users', user.id, { code_hash: fresh, updated_at: now().toISOString() });
        const gRow = await tx.get('settings', 'login_guard'), t = now().toISOString();
        const put = async (value) => (gRow ? tx.update('settings', 'login_guard', { value, updated_at: t }) : tx.insert('settings', { key: 'login_guard', value, updated_at: t }));
        if (!user) {                                                                       // the failure is recorded (not rolled back)
          const fails = (gRow?.value?.fails || 0) + 1, locked = fails >= MAX_FAILS;
          await put({ fails: locked ? 0 : fails, until: locked ? now().getTime() + LOCK_MS : 0 });
          await audit({ ...ctx, userId: null }, tx, 'login_failed', 'app_users', null, null, { fails, locked });
          return { bad: true };
        }
        if (gRow?.value?.fails) await put({ fails: 0, until: 0 });
        await audit({ ...ctx, userId: user.id }, tx, 'login', 'app_users', user.id, null, { role: user.role });
        return { session: await sessionOf(tx, user) };
      });
      if (r.bad) fail('BAD_CODE', 'Wrong access code');
      return r.session;
    },
    async addEmployee(session, { name, code }) {
      session.access.requireOwner(); checkCode(code);
      if (!String(name ?? '').trim()) fail('NAME_REQUIRED', 'Employee name is required');
      name = String(name).trim();
      return store.transaction(async (tx) => {
        const salt = await getSalt(tx, ctx, false);
        const user = await tx.insert('app_users', { id: ids(), name, role: 'employee',
          code_hash: await uniqueHash(tx, code, salt), active: true, perms: {}, created_at: now().toISOString(), updated_at: now().toISOString() });
        await audit(who(session), tx, 'account_created', 'app_users', user.id, null, { role: 'employee', name: user.name });
        return { id: user.id, name: user.name };
      });
    },
    async changeCode(session, userId, newCode) {
      session.access.requireOwner(); checkCode(newCode);
      return store.transaction(async (tx) => {
        const salt = await getSalt(tx, ctx, false);
        await tx.update('app_users', userId, { code_hash: await uniqueHash(tx, newCode, salt, userId), updated_at: now().toISOString() });
        await audit(who(session), tx, 'code_changed', 'app_users', userId);                // the code itself is never written anywhere
      });
    },
    // owner or employee: changes the code of the logged-in account only, and only after the current code is given
    async changeOwnCode(session, currentCode, newCode) {
      checkCode(newCode);
      return store.transaction(async (tx) => {
        const salt = await getSalt(tx, ctx, false), me = await tx.get('app_users', session.userId);
        if (!me || !me.active) fail('NOT_FOUND', 'Account not found');
        const cur = String(currentCode ?? '');
        if (me.code_hash !== await slowHash(salt, cur) && me.code_hash !== await sha256(salt + cur)) fail('BAD_CURRENT_CODE', 'The current code is wrong');
        await tx.update('app_users', me.id, { code_hash: await uniqueHash(tx, newCode, salt, me.id), updated_at: now().toISOString() });
        await audit(who(session), tx, 'code_changed', 'app_users', me.id);                  // the code itself is never written anywhere
      });
    },
    async setEmployeeActive(session, userId, active) {
      session.access.requireOwner();
      return store.transaction(async (tx) => {
        const u = await tx.get('app_users', userId);
        if (!u || u.role !== 'employee') fail('NOT_EMPLOYEE', 'Not an employee account');
        await tx.update('app_users', userId, { active: !!active, updated_at: now().toISOString() });
        await audit(who(session), tx, active ? 'account_enabled' : 'account_disabled', 'app_users', userId);
      });
    },

    // ----- Settings screen: permissions chosen by the owner
    async setUserPermission(session, userId, key, allowed) {
      session.access.requireOwner();
      if (!isPermissionKey(key)) fail('UNKNOWN_PERMISSION', `Unknown permission ${key}`);
      return store.transaction(async (tx) => {
        const u = await tx.get('app_users', userId);
        if (!u || u.role !== 'employee') fail('NOT_EMPLOYEE', 'Not an employee account');
        await tx.update('app_users', userId, { perms: { ...u.perms, [key]: !!allowed }, updated_at: now().toISOString() });
        await audit(who(session), tx, 'permission_set', 'app_users', userId, { [key]: u.perms?.[key] ?? null }, { [key]: !!allowed });
      });
    },
    async resetUserPermissions(session, userId, key = null) {
      session.access.requireOwner();
      return store.transaction(async (tx) => {
        const u = await tx.get('app_users', userId);
        if (!u || u.role !== 'employee') fail('NOT_EMPLOYEE', 'Not an employee account');
        const perms = { ...u.perms };
        if (key) delete perms[key]; else for (const k of Object.keys(perms)) delete perms[k];
        await tx.update('app_users', userId, { perms, updated_at: now().toISOString() });
        await audit(who(session), tx, 'permission_reset', 'app_users', userId, u.perms || {}, perms);
      });
    },
    async setDefaultPermission(session, key, allowed) {
      session.access.requireOwner();
      if (!isPermissionKey(key)) fail('UNKNOWN_PERMISSION', `Unknown permission ${key}`);
      return store.transaction(async (tx) => {
        const cur = await tx.get('settings', 'permission_defaults');
        const value = { ...(cur?.value || {}), [key]: !!allowed };
        if (cur) await tx.update('settings', 'permission_defaults', { value, updated_at: now().toISOString() });
        else await tx.insert('settings', { key: 'permission_defaults', value, updated_at: now().toISOString() });
        await audit(who(session), tx, 'permission_default_set', 'settings', key, { [key]: cur?.value?.[key] ?? null }, { [key]: !!allowed });
      });
    },
    async listEmployees(session) {
      session.access.requireOwner();
      return store.transaction(async (tx) => (await tx.find('app_users', u => u.role === 'employee')).map(u => ({ id: u.id, name: u.name, active: u.active })));
    },
    // rows for the Settings screen: one per employee x permission
    async listPermissions(session) {
      session.access.requireOwner();
      return store.transaction(async (tx) => {
        const defaults = await loadDefaults(tx);
        const users = await tx.find('app_users', u => u.role === 'employee');
        return users.flatMap(u => CATALOG.map(p => {
          const custom = typeof u.perms?.[p.key] === 'boolean';
          const dflt = p.key in defaults ? defaults[p.key] : p.default_employee;
          return { user_id: u.id, user_name: u.name, key: p.key, grp: p.grp, label_ar: p.label_ar, sort: p.sort,
            enforced_by_db: p.enforced_by_db, allowed: custom ? u.perms[p.key] : dflt, customized: custom };
        }));
      });
    },
  };
}
