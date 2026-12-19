// Voltline meta — save storage (02 §11.4): slot codec with FNV-1a checksum, export / import text, two alternating
// slots through an injected storage adapter, backup, reset. No DOM: pass `window.localStorage` (or anything with
// getItem / setItem / removeItem and either keys() or length + key(i)) to `createStore`; Node tests pass
// `memoryStorage()`. Split from save.js to keep both files under the 900-line limit (SPEC §3).

import {
  APP_VERSION, SAVE_KEYS, GHOST_PREFIX, GHOST_RX_PREFIX, GHOST_DAILY_KEY, MIGRATIONS, fnv1aHex, dayKeyOf,
  defaultSave, normaliseSave, countStars, rewindCalendar,
} from './save.js';

function isPlain(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function utf8Bytes(str) {
  return new TextEncoder().encode(str);
}

function utf8String(bytes) {
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function base64urlEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    s += B64[b0 >> 2] + B64[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) s += B64[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) s += B64[b2 & 63];
  }
  return s;
}

function base64urlDecode(text) {
  const out = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const v = B64.indexOf(text[i]);
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Slot codec and export text

/**
 * Serialise a save into slot text: {"rev":n,"sum":"<fnv1a hex of JSON.stringify(save)>","save":{...}}.
 * @param {Object} save
 * @returns {string}
 */
export function encodeSlot(save) {
  const json = JSON.stringify(save);
  return `{"rev":${save.rev},"sum":"${fnv1aHex(json)}","save":${json}}`;
}

/**
 * Parse and verify slot text.
 * @param {string|null} text
 * @returns {{ok:boolean, rev?:number, save?:Object, reason?:string}} `save` is the raw stored document
 */
export function decodeSlot(text) {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, reason: 'empty' };
  let slot;
  try { slot = JSON.parse(text); } catch (e) { return { ok: false, reason: 'parse' }; }
  if (!isPlain(slot) || !isPlain(slot.save) || typeof slot.sum !== 'string') return { ok: false, reason: 'shape' };
  if (fnv1aHex(JSON.stringify(slot.save)) !== slot.sum) return { ok: false, reason: 'checksum' };
  const rev = Number.isInteger(slot.rev) ? slot.rev : (Number.isInteger(slot.save.rev) ? slot.save.rev : 0);
  return { ok: true, rev, save: slot.save };
}

/**
 * Export text for sharing or backup: `VL1.<base64url(JSON)>.<sum>` (02 §11.4).
 * @param {Object} save
 * @returns {string}
 */
export function exportSave(save) {
  const json = JSON.stringify(save);
  return `VL1.${base64urlEncode(utf8Bytes(json))}.${fnv1aHex(json)}`;
}

/**
 * Parse export text and verify its checksum. Does not migrate or repair.
 * @param {string} text
 * @returns {{ok:boolean, raw?:Object, reason?:'format'|'checksum'|'parse'}}
 */
export function parseExport(text) {
  // base64url and the hex checksum never contain whitespace, so any (line breaks a mail or chat app inserted when it
  // wrapped the text, indentation, a trailing newline) is dropped before the parts are read (R1-META-06).
  const parts = String(text || '').replace(/\s+/g, '').split('.');
  if (parts.length !== 3 || parts[0] !== 'VL1' || !/^[0-9a-f]{8}$/.test(parts[2])) return { ok: false, reason: 'format' };
  const bytes = base64urlDecode(parts[1]);
  if (!bytes) return { ok: false, reason: 'format' };
  const json = utf8String(bytes);
  if (fnv1aHex(json) !== parts[2]) return { ok: false, reason: 'checksum' };
  let raw;
  try { raw = JSON.parse(json); } catch (e) { return { ok: false, reason: 'parse' }; }
  if (!isPlain(raw)) return { ok: false, reason: 'parse' };
  return { ok: true, raw };
}

// ---------------------------------------------------------------------------------------------------------------
// Storage

/**
 * In-memory storage adapter with the localStorage surface, for Node tests and private-mode fallbacks.
 * @param {Object<string, string>} [initial] starting contents
 * @param {{quotaBytes?:number|null}} [opts] total UTF-16 length allowed; setItem throws beyond it
 * @returns {{getItem:Function, setItem:Function, removeItem:Function, key:Function, keys:Function,
 *   dump:Function, length:number, quotaBytes:number|null, writes:number}}
 */
export function memoryStorage(initial = {}, opts = {}) {
  const map = new Map(Object.entries(initial));
  const api = {
    quotaBytes: opts.quotaBytes === undefined ? null : opts.quotaBytes,
    writes: 0,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      const text = String(v);
      if (api.quotaBytes !== null) {
        let total = k.length + text.length;
        for (const [kk, vv] of map) if (kk !== k) total += kk.length + vv.length;
        if (total > api.quotaBytes) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
      }
      map.set(k, text);
      api.writes++;
    },
    removeItem: (k) => { map.delete(k); },
    key: (i) => { const ks = [...map.keys()]; return i >= 0 && i < ks.length ? ks[i] : null; },
    keys: () => [...map.keys()],
    dump: () => Object.fromEntries(map),
    get length() { return map.size; },
  };
  return api;
}

function listKeys(storage) {
  if (typeof storage.keys === 'function') return Array.from(storage.keys());
  const out = [];
  if (typeof storage.length === 'number' && typeof storage.key === 'function') {
    for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (typeof k === 'string') out.push(k); }
  }
  return out;
}

/**
 * Two-slot checksummed save storage (02 §11.4).
 * @param {{getItem:Function, setItem:Function, removeItem:Function}} storage adapter (e.g. window.localStorage)
 * @param {{now?:() => string, today?:() => string, random?:() => number, migrations?:Object}} [opts]
 *   `now` returns an ISO UTC string, `today` the local day key, `random` a number in [0, 1)
 * @returns {{load:Function, write:Function, isStale:Function, exportText:Function, importPreview:Function,
 *   importApply:Function, reset:Function, startFresh:Function, fresh:Function}}
 */
export function createStore(storage, opts = {}) {
  const now = opts.now || (() => new Date().toISOString());
  const today = opts.today || (() => dayKeyOf(new Date()));
  const random = opts.random || Math.random;
  const migrations = opts.migrations || MIGRATIONS;

  function read(key) {
    let text;
    try { text = storage.getItem(key); } catch (e) { return { state: 'error', rev: -1 }; }
    if (text === null || text === undefined) return { state: 'empty', rev: -1 };
    const d = decodeSlot(text);
    if (!d.ok) return { state: 'corrupt', rev: -1, reason: d.reason, text };
    return { state: 'ok', rev: d.rev, raw: d.save, text };
  }

  function trySet(key, text) {
    try { storage.setItem(key, text); return true; } catch (e) { return false; }
  }

  function remove(key) {
    try { storage.removeItem(key); } catch (e) { /* nothing to do */ }
  }

  /**
   * A new save with a random seed. Not written until `write` is called.
   * @param {{skippable?:boolean}} [o]
   */
  function fresh(o = {}) {
    const save = defaultSave({ now: now(), today: today(), seed: Math.floor(random() * 4294967296) >>> 0 });
    if (o.skippable) save.tutorial.skippable = true;
    return save;
  }

  function topValid() {
    const a = read(SAVE_KEYS.a);
    const b = read(SAVE_KEYS.b);
    const list = [['a', a], ['b', b]].filter((x) => x[1].state === 'ok').sort((x, y) => y[1].rev - x[1].rev);
    return { a, b, list, topRev: list.length ? list[0][1].rev : -1 };
  }

  /**
   * Load the newest valid save. Falls back to the other slot, then the backup, then a fresh save.
   * @returns {{status:'ok'|'newer_schema', save:Object|null, source:'a'|'b'|'backup'|'fresh',
   *   notice:null|'slot_recovered'|'restored_backup'|'save_lost', corrupt:string[], fixes:string[], exportText?:string}}
   */
  function load() {
    const { a, b, list } = topValid();
    const corrupt = [['a', a], ['b', b]].filter((x) => x[1].state === 'corrupt').map((x) => x[0]);
    for (const [name, slot] of list) {
      const n = normaliseSave(slot.raw, { today: today(), migrations });
      if (n.status === 'ok') {
        n.save.rev = slot.rev;
        return { status: 'ok', save: n.save, source: name, notice: corrupt.length ? 'slot_recovered' : null,
          corrupt, fixes: n.fixes };
      }
      if (n.status === 'newer') {
        // Never modify a save from a newer app: park it in the backup key and let the UI offer export / fresh.
        trySet(SAVE_KEYS.backup, slot.text);
        return { status: 'newer_schema', save: null, source: name, notice: null, corrupt, fixes: [],
          exportText: exportSave(slot.raw) };
      }
      corrupt.push(name);
    }
    const bk = read(SAVE_KEYS.backup);
    if (bk.state === 'ok') {
      const n = normaliseSave(bk.raw, { today: today(), migrations });
      if (n.status === 'ok') {
        n.save.rev = bk.rev;
        return { status: 'ok', save: n.save, source: 'backup', notice: 'restored_backup', corrupt, fixes: n.fixes };
      }
    }
    const hadData = a.state !== 'empty' || b.state !== 'empty' || bk.state !== 'empty';
    return { status: 'ok', save: fresh(), source: 'fresh', notice: hadData ? 'save_lost' : null, corrupt, fixes: [] };
  }

  /**
   * Write a save: bump `rev`, stamp `updatedAt`, write to the slot that does not hold the newest valid save.
   * If another tab wrote a higher `rev` the mutation is discarded and the stored save is returned instead.
   * On a quota error received ghosts, then the daily ghost, are deleted and the write retried.
   * @param {Object} save the in-memory save after a committed mutation
   * @returns {{ok:boolean, save:Object, slot?:string, reason?:'stale'|'quota'|'newer_schema', freed?:string[]}}
   *   on `quota` the returned save is the bumped in-memory one: keep playing from memory and warn the player
   */
  function write(save) {
    const { a, b, topRev } = topValid();
    if (topRev > save.rev) {
      const l = load();
      return { ok: false, reason: l.status === 'ok' ? 'stale' : 'newer_schema', save: l.save };
    }
    const next = { ...save, rev: save.rev + 1, updatedAt: now(), appVersion: APP_VERSION };
    const target = (a.state === 'ok' && a.rev >= b.rev) ? 'b' : 'a';
    const text = encodeSlot(next);
    if (trySet(SAVE_KEYS[target], text)) return { ok: true, save: next, slot: target };
    const freed = [];
    for (const k of listKeys(storage)) if (k.startsWith(GHOST_RX_PREFIX)) { remove(k); freed.push(k); }
    if (freed.length && trySet(SAVE_KEYS[target], text)) return { ok: true, save: next, slot: target, freed };
    remove(GHOST_DAILY_KEY);
    freed.push(GHOST_DAILY_KEY);
    if (trySet(SAVE_KEYS[target], text)) return { ok: true, save: next, slot: target, freed };
    return { ok: false, reason: 'quota', save: next, freed };
  }

  function backupCurrent() {
    const { list } = topValid();
    if (list.length) trySet(SAVE_KEYS.backup, list[0][1].text);
    return list.length ? list[0][1] : null;
  }

  /**
   * Validate export text and describe the incoming save without changing anything.
   * A save whose calendar runs more than a day ahead of this device is moved back to continue from today
   * (`rewindCalendar`, R2-META-05) and the summary says so in `calendar`.
   * @param {string} text
   * @returns {{ok:boolean, save?:Object, summary?:{coins:number, stars:number, cars:number, rev:number,
   *   updatedAt:string|null, calendar:({from:string, to:string, days:number}|null)},
   *   reason?:'format'|'checksum'|'parse'|'schema_newer'|'invalid'}}
   */
  function importPreview(text) {
    const p = parseExport(text);
    if (!p.ok) return { ok: false, reason: p.reason };
    const day = today();
    const n = normaliseSave(p.raw, { today: day, migrations });
    if (n.status === 'newer') return { ok: false, reason: 'schema_newer' };
    if (n.status !== 'ok') return { ok: false, reason: 'invalid' };
    const s = n.save;
    const cal = rewindCalendar(s, day);
    return { ok: true, save: s, summary: { coins: s.wallet.coins, stars: countStars(s),
      cars: Object.keys(s.garage.cars).length, rev: s.rev, updatedAt: s.updatedAt,
      calendar: cal ? { from: cal.from, to: cal.to, days: cal.days } : null } };
  }

  /**
   * Replace the stored save with an imported one. The current save is kept in `voltline.save.backup`.
   * Once the imported save is written, the personal-best ghosts (`voltline.ghost.<slot>.<class>`) and the Daily
   * ghost are removed: they belong to the save that was replaced (R1-META-05). Received challenges
   * (`voltline.ghost.rx.*`) belong to the device and stay.
   * @param {string} text export text
   * @returns {{ok:boolean, save?:Object, reason?:string}}
   */
  function importApply(text) {
    const p = importPreview(text);
    if (!p.ok) return p;
    backupCurrent();
    const { topRev } = topValid();
    const out = write({ ...p.save, rev: Math.max(topRev, p.save.rev) });
    if (out.ok) clearGhosts(false);
    return out;
  }

  /** Remove stored ghosts: the save's own (PB and Daily) and, with `alsoReceived`, received challenges too. */
  function clearGhosts(alsoReceived) {
    for (const k of listKeys(storage)) {
      if (k.startsWith(GHOST_PREFIX) && (alsoReceived || !k.startsWith(GHOST_RX_PREFIX))) remove(k);
    }
  }

  function clearSlots(alsoGhosts) {
    remove(SAVE_KEYS.a);
    remove(SAVE_KEYS.b);
    if (alsoGhosts) clearGhosts(true);
  }

  /**
   * Reset progress: keep a backup, clear both slots and all ghosts, keep settings, start a fresh save.
   * A player who had finished the shakedown may skip it on the new save (02 §12).
   * @returns {{ok:boolean, save:Object, reason?:string}}
   */
  function reset() {
    const cur = backupCurrent();
    const hadTutorial = !!(cur && cur.raw && cur.raw.tutorial && cur.raw.tutorial.done);
    clearSlots(true);
    return write(fresh({ skippable: hadTutorial }));
  }

  /**
   * Start a fresh save without touching `voltline.save.backup` (used after `newer_schema`, 02 §11.4).
   * @returns {{ok:boolean, save:Object, reason?:string}}
   */
  function startFresh() {
    clearSlots(false);
    return write(fresh());
  }

  /**
   * Whether storage holds a newer save than the one in memory (another tab wrote). Call it on the `storage` event
   * and when the tab becomes visible, and `load()` again if it is true (02 §11.4).
   * @param {Object} save the in-memory save
   * @returns {boolean}
   */
  function isStale(save) {
    return topValid().topRev > save.rev;
  }

  return {
    load,
    write,
    isStale,
    fresh,
    exportText: exportSave,
    importPreview,
    importApply,
    reset,
    startFresh,
  };
}
