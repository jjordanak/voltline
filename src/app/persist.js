// Voltline app — persistence: the save (two checksummed slots through src/meta/store.js), the storage-stale check
// (another tab wrote a newer save: 02 §11.4), the settings object (`voltline.settings`) and small keyed values
// (`voltline.ranked.pending`, cached pace ghosts, cached Daily REF blocks). Every localStorage key starts with
// `voltline.` (SPEC §3). When storage is blocked (private mode, a sandboxed frame) everything runs from memory.
//
// Rule kept here (02 §11.4, 03 §9.5): nothing is written to storage while an event is running. `hold(true)` at
// GO makes `write` keep the save in memory; `hold(false)` (pause, finish, quit, tab hidden) flushes it.

/**
 * A storage adapter that never throws: window.localStorage when it works, else an in-memory map.
 * @param {object} meta src/meta namespace (for `memoryStorage`)
 * @returns {{ storage: object, persistent: boolean }}
 */
export function openStorage(meta) {
  try {
    const ls = globalThis.localStorage;
    if (ls) {
      const probe = 'voltline.probe';
      ls.setItem(probe, '1');
      ls.removeItem(probe);
      return { storage: ls, persistent: true };
    }
  } catch (e) { /* blocked: fall through to memory */ }
  return { storage: meta.memoryStorage(), persistent: false };
}

/**
 * An in-memory copy of every `voltline.` key of a storage (a test-date session: `?debug=1&today=…`). The game sees
 * the player's progress and settings, and nothing written during the session reaches the real storage.
 * @param {object} meta src/meta namespace (for `memoryStorage`)
 * @param {object} [source] storage to copy (default: localStorage when it can be read)
 * @returns {object} a memoryStorage
 */
export function sandboxStorage(meta, source) {
  const seed = {};
  try {
    const src = source || globalThis.localStorage;
    if (src) {
      const n = typeof src.length === 'number' ? src.length : 0;
      for (let i = 0; i < n; i++) {
        const k = src.key(i);
        if (typeof k === 'string' && k.indexOf('voltline.') === 0) seed[k] = src.getItem(k);
      }
    }
  } catch (e) { /* blocked storage: an empty sandbox */ }
  return meta.memoryStorage(seed);
}

/**
 * Create the persistence layer.
 * @param {object} o
 * @param {object} o.meta src/meta namespace
 * @param {object} [o.storage] storage adapter (default: openStorage)
 * @param {boolean} [o.persistent] false: `o.storage` is a throw-away copy (`persistent` reads false, so the app hands
 *   the same storage to the UI's own keys, and `o.memoryNotice` is reported at load)
 * @param {string} [o.memoryNotice] notice for a storage that is not persistent (default 'memory_only')
 * @param {() => string} [o.today] local day key (default: the device date)
 * @param {(what: string, detail?: object) => void} [o.onNotice] 'stale' | 'quota' | 'save_lost' | 'slot_recovered' |
 *   'restored_backup' | 'newer_schema' | 'memory_only' (or `o.memoryNotice`)
 * @returns {object} see the returned object's JSDoc
 */
export function createPersist(o) {
  const meta = o.meta;
  const opened = o.storage ? { storage: o.storage, persistent: o.persistent !== false } : openStorage(meta);
  const storage = opened.storage;
  const today = o.today || (() => meta.dayKeyOf(new Date()));
  const notice = (what, detail) => { if (o.onNotice) { try { o.onNotice(what, detail); } catch (e) { console.error(e); } } };
  const store = meta.createStore(storage, { today });
  let save = null;
  let readOnly = false;
  let held = false;
  let dirty = false;
  let quotaWarned = false;
  let loadInfo = null;

  function adopt(next) {
    save = next;
    return save;
  }

  /**
   * Load the newest valid save (or start a fresh one) and roll the daily systems to today.
   * @returns {{ save: object, source: string, notice: string|null, fresh: boolean }}
   */
  function load() {
    const l = store.load();
    loadInfo = l;
    if (l.status === 'newer_schema' || !l.save) {
      // A save from a newer app: never touch it. Play from a throw-away save in memory.
      readOnly = true;
      adopt(meta.defaultSave({ today: today(), now: new Date().toISOString(), seed: (Date.now() >>> 0) }));
      notice('newer_schema', { exportText: l.exportText });
      return { save, source: 'memory', notice: 'newer_schema', fresh: true };
    }
    adopt(l.save);
    if (l.notice) notice(l.notice, { corrupt: l.corrupt });
    if (!opened.persistent) notice(o.memoryNotice || 'memory_only');
    return { save, source: l.source, notice: l.notice, fresh: l.source === 'fresh' };
  }

  /**
   * Make `next` the current save and persist it (unless held or read-only).
   * @param {object} next
   * @returns {object} the save now in memory (the stored one if another tab had written a newer save)
   */
  function write(next) {
    if (!next) return save;
    if (readOnly) return adopt(next);
    if (held) {
      dirty = true;
      return adopt(next);
    }
    const out = store.write(next);
    dirty = false;
    if (out.ok) return adopt(out.save);
    if (out.reason === 'stale' && out.save) {
      adopt(out.save);
      notice('stale');
      return save;
    }
    if (out.reason === 'quota') {
      adopt(out.save || next);
      if (!quotaWarned) { quotaWarned = true; notice('quota'); }
      return save;
    }
    if (out.reason === 'newer_schema') {
      readOnly = true;
      notice('newer_schema');
    }
    return adopt(next);
  }

  /**
   * Hold or release storage writes (an event is running / it is not).
   * @param {boolean} on
   * @returns {void}
   */
  function hold(on) {
    held = !!on;
    if (!held && dirty) write(save);
  }

  /** Write a held save now (tab hidden, page closing). @returns {void} */
  function flush() {
    if (!dirty || readOnly) return;
    const was = held;
    held = false;
    write(save);
    held = was;
  }

  /**
   * The storage-stale check (02 §11.4): if another tab wrote a newer save, drop ours and load theirs.
   * Never during a held event (its commit would then be refused as stale, which is the right outcome).
   * @returns {boolean} true if the in-memory save was replaced
   */
  function refreshIfStale() {
    if (readOnly || !save) return false;
    let stale = false;
    try { stale = store.isStale(save); } catch (e) { stale = false; }
    if (!stale) return false;
    const l = store.load();
    if (l.status !== 'ok' || !l.save) return false;
    adopt(l.save);
    dirty = false;
    notice('stale');
    return true;
  }

  /**
   * Roll missions, streak, Daily and season to today (02 §8.1). No-op when the day has not changed.
   * @returns {{ rolled: boolean, notifications: object[] }}
   */
  function rollDay() {
    const out = meta.rollDay(save, today());
    if (!out.ok || out.save === save) return { rolled: false, notifications: [] };
    write(out.save);
    return { rolled: !!out.rolled, notifications: out.notifications || [] };
  }

  // ---- small keyed values ----
  const getItem = (key) => { try { return storage.getItem(key); } catch (e) { return null; } };
  const setItem = (key, value) => { try { storage.setItem(key, String(value)); return true; } catch (e) { return false; } };
  const removeItem = (key) => { try { storage.removeItem(key); } catch (e) { /* nothing to do */ } };
  const getJson = (key) => { try { const t = getItem(key); return t ? JSON.parse(t) : null; } catch (e) { return null; } };
  const setJson = (key, value) => { try { return setItem(key, JSON.stringify(value)); } catch (e) { return false; } };

  return {
    store,
    storage,
    persistent: opened.persistent,
    today,
    load,
    write,
    hold,
    flush,
    refreshIfStale,
    rollDay,
    /** @returns {object} the save in memory */
    get save() { return save; },
    /** @returns {boolean} true when the stored save belongs to a newer app and is left alone */
    get readOnly() { return readOnly; },
    /** @returns {object|null} what `store.load()` reported at boot */
    get loadInfo() { return loadInfo; },
    /** @returns {boolean} writes are being held for a running event */
    get held() { return held; },

    /**
     * Replace the stored save with an imported one (keeps a backup of the current one).
     * @param {string} text export text
     * @returns {{ ok: boolean, save?: object, reason?: string }}
     */
    importSave(text) {
      if (readOnly) return { ok: false, reason: 'invalid' };
      const out = store.importApply(text);
      if (out.ok) adopt(out.save);
      return out;
    },
    /** @param {string} text @returns {object} `store.importPreview(text)` */
    importPreview(text) { return store.importPreview(text); },
    /**
     * Reset progress (a backup is kept, ghosts are cleared, settings stay).
     * @returns {{ ok: boolean, save?: object, reason?: string }}
     */
    resetProgress() {
      if (readOnly) return { ok: false, reason: 'invalid' };
      const out = store.reset();
      if (out.ok) adopt(out.save);
      dirty = false;
      return out;
    },

    getItem, setItem, removeItem, getJson, setJson,

    /** @returns {object|null} the stored settings object (the UI merges its defaults) */
    getSettings() {
      const s = getJson(meta.SAVE_KEYS.settings);
      return s && typeof s === 'object' ? s : null;
    },
    /** @param {object} all the whole settings object @returns {boolean} */
    setSettings(all) { return setJson(meta.SAVE_KEYS.settings, all); },
  };
}
