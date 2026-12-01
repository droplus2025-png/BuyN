// Settings rows that belong to ONE device: they are never sent to the other devices (no outbox, ignored when received).
const LOCAL = new Set(['login_guard', 'voice_stats']);   // wrong-code counter, voice-search counters
export const isLocalOnly = (table, key) => table === 'settings' && LOCAL.has(key);
