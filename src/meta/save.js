// Voltline meta — the save document (02 §11): schema, defaults, deep merge, migration, repair, and the small
// mutation helpers (wallet, grants, toasts) every meta module uses. Storage lives in store.js.
// Everything here is pure: no DOM, no storage access.
//
// THE SAVE OBJECT AS BUILT (schema 1). `defaultSave()` below is the authoritative list of keys; it follows the
// example of 02 §11.2 key for key, with one addition (`tutorial.skippable`). Map-like members and their entries:
//   career.events[eventId]        newEventRecord():      { stars (bit mask 0..7), plays, bestPos, bestTime, bestLap,
//                                                          bestScore, failStreak }      only for events finished once
//   garage.cars[carId]            newCarRecord():        { acquired, up {motor,tires,magnet,brakes,cap,chassis},
//                                                          tune { def {gear,magnet}, byTrack {T1..T11: {gear,magnet}} },
//                                                          odoM, masteryPaid, events, wins, look {paint,paint2,finish,livery} }
//   timeAttack["<slotKey>:<class>"] newTimeAttackRecord(): { bestLap, medal, medalPaid, carId, sessions, day }
//                                                          slotKey is T1..T11, or T2R etc. for reverse variants
//   daily.records[dayKey], achievements.paid[id], missions.*, streak.*, ranked.*, versus.*, ghostLinks.*:
//     present with the defaults of 02 §11.2; their logic belongs to the modules that own them, which add keys with
//     registerSaveDefaults and invariants with registerRepair.
//   ghostLinks.paid (r1 review, R1-META-03): hashes of links whose win was paid. `beaten` lists every link beaten
//     (paid or not); payment is decided from `paid` alone. Saves written before the key existed get it seeded
//     from `beaten` by `softUpgrade` (inside schema 1), so nothing already paid can pay twice.
// `rev` and `updatedAt` are changed only by store.write; no function in src/meta bumps them.
// Never stored, always derived (career.js): total stars, unlocks, EM, PR, mastery level, completion.

import { CAR_IDS, carDef, STARTER_CAR, CLASS_IDS } from './data/cars.js';
import { UPGRADE_TRACKS, MAX_LEVEL, TUNE_MIN, TUNE_MAX } from './data/upgrades.js';
import { RIVALS, parseSlotKey, eventDef, masteryCosmetics } from './data/career.js';
import { COIN_MAX, COMMIT_MEMORY, GHOST_LINK_MEMORY } from './data/economy.js';
import { safeName } from '../core/ghost/index.js';

/** Version of the save structure this build reads and writes. */
export const SCHEMA = 1;
/** Written to `appVersion` on every write (diagnostics only). */
export const APP_VERSION = '1.0.0';

/** localStorage keys owned by the save system (02 §11.1). `settings` is never touched here. */
export const SAVE_KEYS = Object.freeze({
  a: 'voltline.save.a', b: 'voltline.save.b', backup: 'voltline.save.backup', settings: 'voltline.settings',
});
export const GHOST_PREFIX = 'voltline.ghost.';
export const GHOST_RX_PREFIX = 'voltline.ghost.rx.';
export const GHOST_DAILY_KEY = 'voltline.ghost.daily';

/** Notifications kept in `ui.toasts` until the UI clears them. */
export const TOAST_MEMORY = 40;

// ---------------------------------------------------------------------------------------------------------------
// Small utilities

/**
 * Deep copy of JSON data.
 * @template T
 * @param {T} x
 * @returns {T}
 */
export function clone(x) {
  return x === undefined ? x : JSON.parse(JSON.stringify(x));
}

function isPlain(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

// TextEncoder / TextDecoder are globals in every browser and in Node 18 (not DOM APIs).
function utf8Bytes(str) {
  return new TextEncoder().encode(str);
}

/**
 * 32-bit FNV-1a hash of a string's UTF-8 bytes.
 * @param {string} str
 * @returns {number} unsigned 32-bit integer
 */
export function fnv1a(str) {
  let h = 0x811c9dc5;
  const bytes = utf8Bytes(String(str));
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * FNV-1a as 8 lower-case hex digits (the `sum` of a save slot).
 * @param {string} str
 * @returns {string}
 */
export function fnv1aHex(str) {
  return fnv1a(str).toString(16).padStart(8, '0');
}

/**
 * Whether a value is a `YYYY-MM-DD` day key.
 * @param {*} s
 * @returns {boolean}
 */
export function isDayKey(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/**
 * Day key of a Date in the device's local calendar (02 §8.1).
 * @param {Date} date
 * @returns {string} YYYY-MM-DD
 */
export function dayKeyOf(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/**
 * Whole days from day key `a` to day key `b` (positive when b is later).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function dayDiff(a, b) {
  const t = (k) => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)));
  return Math.round((t(b) - t(a)) / 86400000);
}

// ---------------------------------------------------------------------------------------------------------------
// Cosmetic ownership. The catalog belongs to the cosmetics module; until it registers itself the core knows only
// the free items of 02 §7.2 and the id namespaces.  SHIM(cosmetics)

/** Items every player owns implicitly (02 §7.2 "free"). */
export const FREE_COSMETICS = Object.freeze([
  'paint.volt_yellow', 'paint.signal_red', 'paint.cobalt', 'paint.bone_white', 'paint.graphite', 'paint.leaf_green',
  'finish.gloss', 'livery.solid', 'livery.centre_stripe',
  'rail.cyan', 'rail.white', 'rail.magenta', 'spark.white_gold', 'spark.blue', 'title.rookie',
]);

/** Profile-wide defaults. */
export const DEFAULT_EQUIPPED = Object.freeze({ rail: 'rail.cyan', spark: 'spark.white_gold', trail: null });
export const DEFAULT_TITLE = 'title.rookie';

/** Equip slot -> id namespace. Per-car slots: paint, paint2, finish, livery. Profile slots: rail, spark, trail, title. */
export const COSMETIC_SLOTS = Object.freeze({
  paint: 'paint', paint2: 'paint', finish: 'finish', livery: 'livery', rail: 'rail', spark: 'spark', trail: 'trail',
  title: 'title',
});

let cosmeticCatalog = null;

/**
 * Let the cosmetics module plug in its catalog so that repair and equip can reject ids that do not exist.
 * @param {{has:(id:string)=>boolean, isFree?:(id:string)=>boolean}|null} catalog null restores the built-in rules
 * @returns {void}
 */
export function registerCosmeticCatalog(catalog) {
  cosmeticCatalog = catalog;
}

/**
 * Whether an id looks like a cosmetic id that exists (catalog if registered, namespace check otherwise).
 * @param {string} id
 * @returns {boolean}
 */
export function cosmeticKnown(id) {
  if (typeof id !== 'string') return false;
  if (cosmeticCatalog && typeof cosmeticCatalog.has === 'function') return !!cosmeticCatalog.has(id);
  return /^(paint|finish|livery|rail|spark|title|trail)\.[a-z0-9_]+(\.[a-z0-9_]+)?$/.test(id);
}

/**
 * Whether a cosmetic is free (implicitly owned).
 * @param {string} id
 * @returns {boolean}
 */
export function cosmeticFree(id) {
  if (cosmeticCatalog && typeof cosmeticCatalog.isFree === 'function') return !!cosmeticCatalog.isFree(id);
  return FREE_COSMETICS.includes(id);
}

/**
 * Whether the player may equip a cosmetic: free or owned, and for per-car liveries only on their own car.
 * @param {Object} save
 * @param {string} id
 * @param {string|null} [carId] car the item would go on (per-car slots)
 * @returns {boolean}
 */
export function cosmeticUsable(save, id, carId = null) {
  if (!cosmeticKnown(id)) return false;
  const m = /^livery\.(works|master)\.([a-z0-9_]+)$/.exec(id);
  if (m && carId !== null && m[2] !== carId) return false;
  return cosmeticFree(id) || save.cosmetics.owned.includes(id);
}

// ---------------------------------------------------------------------------------------------------------------
// Defaults

/**
 * A new, stock garage record for a car (02 §3.4: arrives stock with its default paint).
 * @param {string} carId
 * @param {string|null} [today] day key for `acquired`
 * @returns {Object}
 */
export function newCarRecord(carId, today = null) {
  const def = carDef(carId);
  const up = {};
  for (const t of UPGRADE_TRACKS) up[t] = 0;
  return {
    acquired: today,
    up,
    tune: { def: { gear: 0, magnet: 0 }, byTrack: {} },
    odoM: 0, masteryPaid: 0, events: 0, wins: 0,
    look: def ? { ...def.look } : { paint: 'paint.volt_yellow', paint2: 'paint.graphite', finish: 'finish.gloss', livery: 'livery.solid' },
  };
}

/** Default per-event career record (exists only for events finished at least once). */
export function newEventRecord() {
  return { stars: 0, plays: 0, bestPos: 0, bestTime: 0, bestLap: 0, bestScore: 0, failStreak: 0 };
}

/** Default Time Attack record for a "<slotKey>:<class>" pair. */
export function newTimeAttackRecord() {
  return { bestLap: 0, medal: 0, medalPaid: 0, carId: null, sessions: 0, day: null };
}

const defaultHooks = [];
const repairHooks = [];

/**
 * Extension point: add default keys to the save (additive keys of other modules, 02 §11.4). The function receives
 * the default save and mutates it. Run for every `defaultSave()` and therefore for every load (deep merge).
 * @param {(defaults:Object) => void} fn
 * @returns {void}
 */
export function registerSaveDefaults(fn) {
  if (typeof fn === 'function' && !defaultHooks.includes(fn)) defaultHooks.push(fn);
}

/**
 * Extension point: add a repair pass for keys owned by another module. Runs after the core repair.
 * @param {(save:Object, fixes:string[]) => void} fn mutates the save, pushes a line per fix
 * @returns {void}
 */
export function registerRepair(fn) {
  if (typeof fn === 'function' && !repairHooks.includes(fn)) repairHooks.push(fn);
}

/**
 * A fresh save (schema 1) with every key that can exist (02 §11.2).
 * @param {{now?:string|null, today?:string|null, seed?:number}} [opts] ISO time, local day key and uint32 seed
 * @returns {Object}
 */
export function defaultSave(opts = {}) {
  const now = typeof opts.now === 'string' ? opts.now : null;
  const today = isDayKey(opts.today) ? opts.today : null;
  const save = {
    schema: SCHEMA,
    rev: 0,
    appVersion: APP_VERSION,
    createdAt: now,
    updatedAt: now,
    seed: (Number(opts.seed) >>> 0) || 0,
    profile: { name: 'Player', title: DEFAULT_TITLE },
    wallet: { coins: 0, earned: 0, spent: 0 },
    clock: { day: null },
    career: { events: {}, rivalRewards: 0, masteryPaid: [false, false, false, false, false, false] },
    garage: {
      current: STARTER_CAR,
      lastByClass: { C: STARTER_CAR, B: null, A: null, S: null },
      cars: { [STARTER_CAR]: newCarRecord(STARTER_CAR, today) },
    },
    cosmetics: { owned: [], equipped: { ...DEFAULT_EQUIPPED } },
    timeAttack: {},
    missions: { day: null, em: 1, slots: [], rerolled: false, bonusPaid: false, prevTpls: [], scratch: {} },
    streak: { current: 0, best: 0, lastDay: null, shields: 1, cycles: 0 },
    daily: { records: {}, completedTotal: 0, goldTotal: 0 },
    ranked: {
      rating: 1000, peak: 1000, tier: 0, peakTier: 0, promoPaid: 0, races: 0, wins: 0, seasonsPlayed: 0,
      season: { id: null, races: 0, peakTier: 0 },
    },
    ghostLinks: { beaten: [], paid: [], created: [], paidDay: null, paidCount: 0 },
    versus: { matches: 0, p1Wins: 0, p2Wins: 0 },
    stats: {
      events: 0, playTimeS: 0, distanceM: 0,
      wins: 0, podiums: 0, underdogWins: 0, elimWins: 0,
      overtakes: 0, boostOvertakes: 0, draftOvertakes: 0, rushPasses: 0,
      edgeTime: 0, bestEdgeChain: 0,
      deslots: 0, nearSaves: 0, airMail: 0,
      cleanEvents: 0, cleanStreak: 0, bestCleanStreak: 0,
      boostsFired: 0, noBoostWins: 0, draftTime: 0,
      comebackWins: 0, photoFinishes: 0, lightsToFlag: 0, noContactWins: 0,
      pbImproved: 0, ghostLinksBeaten: 0, ghostLinksCreated: 0,
      upgradesBought: 0, tunedTracks: [], missionsCompleted: 0,
    },
    achievements: { paid: {} },
    tutorial: { step: 0, done: false, tipsSeen: [], skippable: false },
    ui: { seen: [], toasts: [] },
    commits: [],
  };
  for (const fn of defaultHooks) fn(save);
  return save;
}

// ---------------------------------------------------------------------------------------------------------------
// Merge, migrate, repair

/**
 * Deep-merge a stored value over defaults (02 §11.4): missing keys get defaults, wrong-typed values are replaced
 * by defaults, unknown keys are preserved.
 * @param {*} value stored value
 * @param {*} def default value
 * @returns {*}
 */
export function mergeDefaults(value, def) {
  if (isPlain(def)) {
    // Default keys first (canonical order), then whatever else the stored object carries.
    const src = isPlain(value) ? value : {};
    const out = {};
    for (const k of Object.keys(def)) out[k] = mergeDefaults(src[k], def[k]);
    for (const k of Object.keys(src)) if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = src[k];
    return out;
  }
  if (Array.isArray(def)) return Array.isArray(value) ? value : clone(def);
  if (value === undefined) return def;
  if (def === null) return (value === null || typeof value === 'string' || typeof value === 'number') ? value : null;
  if (typeof def === 'number') return (typeof value === 'number' && Number.isFinite(value)) ? value : def;
  if (typeof value !== typeof def) return def;
  return value;
}

/**
 * Breaking-change migrations: MIGRATIONS[n] turns a schema-n save into schema n + 1 (02 §11.4).
 * Schema 1 is the launch schema, so the table is empty; the mechanism is tested with an injected table.
 * @type {Object<number, (save:Object) => Object>}
 */
export const MIGRATIONS = {};

/**
 * Run migrations in sequence up to `target`.
 * @param {Object} save a parsed save with an integer `schema` (not mutated)
 * @param {Object<number, Function>} [migrations]
 * @param {number} [target]
 * @returns {{ok:boolean, save:Object|null, reason?:string}}
 */
export function migrateSave(save, migrations = MIGRATIONS, target = SCHEMA) {
  let cur = clone(save);
  let guard = 0;
  while (cur.schema < target) {
    const fn = migrations[cur.schema];
    if (typeof fn !== 'function') return { ok: false, save: null, reason: `no migration from schema ${cur.schema}` };
    const from = cur.schema;
    cur = fn(cur);
    if (!isPlain(cur) || !(cur.schema > from) || ++guard > 100) return { ok: false, save: null, reason: 'bad migration' };
  }
  return { ok: true, save: cur };
}

/**
 * Additive keys inside schema 1 whose default must be derived from older data (a plain default from `defaultSave`
 * would be wrong). Runs on the migrated document before the defaults are merged in. Mutates and returns it.
 *  - `ghostLinks.paid` (R1-META-03): seeded from `ghostLinks.beaten`, because before the key existed a link went into
 *    `beaten` exactly when it was won, paid or not; treating all of them as paid means nothing pays twice.
 * @param {Object} save a migrated save document (mutated)
 * @returns {Object}
 */
export function softUpgrade(save) {
  const gl = save && save.ghostLinks;
  if (isPlain(gl) && !Array.isArray(gl.paid)) gl.paid = Array.isArray(gl.beaten) ? gl.beaten.slice() : [];
  return save;
}

function int(x, lo, hi, dflt = lo) {
  const n = Math.floor(Number(x));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

function nonNeg(x) {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0;
}

function uniqueStrings(list, limit = Infinity) {
  const out = [];
  if (Array.isArray(list)) for (const x of list) if (typeof x === 'string' && x && !out.includes(x)) out.push(x);
  return out.length > limit ? out.slice(out.length - limit) : out;
}

function repairTune(t, fixes, where) {
  const g = int(t && t.gear, TUNE_MIN, TUNE_MAX, 0);
  const m = int(t && t.magnet, TUNE_MIN, TUNE_MAX, 0);
  if (!t || t.gear !== g || t.magnet !== m) fixes.push(`${where}: tuning clamped`);
  return { ...(isPlain(t) ? t : {}), gear: g, magnet: m };
}

/**
 * Grant every rival reward bundle that is due (02 §2.5, §11.3): rival N's bundle is granted when star 1 of L<N>B
 * is set and `rivalRewards < N`. Items of bundles already counted are re-granted if missing (repair).
 * Mutates the draft. Coins are credited to the wallet.
 * @param {Object} draft save being mutated
 * @param {string|null} [today] day key for the prize car's `acquired`
 * @returns {Array<{rival:number, id:string, coins:number, car:string|null, cosmetics:string[]}>} bundles newly granted
 */
export function grantRivalBundles(draft, today = null) {
  const granted = [];
  const beaten = (n) => {
    const rec = draft.career.events[RIVALS[n - 1].eventId];
    return !!(rec && (rec.stars & 1));
  };
  // Items of bundles already counted must exist.
  for (let n = 1; n <= draft.career.rivalRewards && n <= RIVALS.length; n++) {
    const r = RIVALS[n - 1].reward;
    if (r.prizeCar) grantCar(draft, r.prizeCar, today);
    for (const id of r.cosmetics) grantCosmetic(draft, id);
  }
  let n = draft.career.rivalRewards + 1;
  while (n <= RIVALS.length && beaten(n)) {
    const rival = RIVALS[n - 1];
    const r = rival.reward;
    const coins = creditCoins(draft, r.coins);
    const car = r.prizeCar && grantCar(draft, r.prizeCar, today) ? r.prizeCar : null;
    const cosmetics = r.cosmetics.filter((id) => grantCosmetic(draft, id));
    draft.career.rivalRewards = n;
    granted.push({ rival: n, id: rival.id, coins, car, cosmetics });
    n++;
  }
  return granted;
}

/** Longest profile name in UTF-16 units (02 §11.2; the name field and setProfileName use the same limit). */
export const PROFILE_NAME_MAX = 12;

/**
 * A profile name as it may be stored (R2-META-05): the ghost codec's `safeName` (no control, zero-width or bidi
 * characters, no unpaired surrogates), trimmed and cut to PROFILE_NAME_MAX units without splitting a pair.
 * @param {*} name
 * @returns {string} possibly empty (the caller decides between refusing and 'Player')
 */
export function cleanProfileName(name) {
  let t = safeName(typeof name === 'string' ? name : '').trim();
  if (t.length > PROFILE_NAME_MAX) t = safeName(t.slice(0, PROFILE_NAME_MAX)).trim();
  return t;
}

/** How far a save's calendar may run ahead of the device before an import moves it back (time zones). */
export const CLOCK_AHEAD_DAYS = 1;

function shiftDay(key, days) {
  const t = Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10))) + days * 86400000;
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/**
 * Move an imported save's calendar back to this device's (R2-META-05). A save exported on a device with a wrong
 * date, or from a `?debug=1&today=` sandbox, can carry a `clock.day` far ahead; on this device rollDay would treat
 * every day until then as a clock-back day (no missions, no Daily rewards, no streak). When `clock.day` is more than
 * CLOCK_AHEAD_DAYS after `today`, the save is shifted so that it continues from today: `clock.day` → the day before
 * today (the next rollDay draws today's missions), a `streak.lastDay` after that moves back by the same number of
 * days (the streak keeps its gaps), `missions.day` after today → null, Daily records dated after today are dropped
 * (their totals stay), a ranked season id after this month → this month, `ghostLinks.paidDay` after today → null,
 * cars acquired after today → today. Only imports use it: on this device a calendar ahead of the date is the
 * clock-back rule of 02 §8.1, which store.load keeps. Mutates the draft.
 * @param {Object} save a normalised save (draft)
 * @param {string} today device day key
 * @returns {{from:string, to:string, days:number, fixes:string[]}|null} null when the calendar was not ahead
 */
export function rewindCalendar(save, today) {
  if (!isDayKey(today) || !isDayKey(save.clock.day) || dayDiff(today, save.clock.day) <= CLOCK_AHEAD_DAYS) return null;
  const from = save.clock.day;
  const to = shiftDay(today, -1);
  const days = dayDiff(to, from);
  const fixes = [`clock.day ${from} → ${to}`];
  save.clock.day = to;
  const st = save.streak;
  if (st && isDayKey(st.lastDay) && st.lastDay > to) {
    st.lastDay = shiftDay(st.lastDay, -days);
    if (st.lastDay > to) st.lastDay = to;
    fixes.push(`streak.lastDay → ${st.lastDay}`);
  }
  if (save.missions && isDayKey(save.missions.day) && save.missions.day > today) {
    save.missions.day = null;
    fixes.push('missions.day reset');
  }
  if (save.daily && isPlain(save.daily.records)) {
    for (const k of Object.keys(save.daily.records)) {
      if (isDayKey(k) && k > today) { delete save.daily.records[k]; fixes.push(`daily.records.${k} dropped`); }
    }
  }
  const month = today.slice(0, 7);
  const season = save.ranked && save.ranked.season;
  if (season && typeof season.id === 'string' && /^\d{4}-\d{2}$/.test(season.id) && season.id > month) {
    season.id = month;
    fixes.push(`ranked.season.id → ${month}`);
  }
  const gl = save.ghostLinks;
  if (gl && isDayKey(gl.paidDay) && gl.paidDay > today) { gl.paidDay = null; gl.paidCount = 0; fixes.push('ghostLinks.paidDay reset'); }
  for (const id of Object.keys(save.garage.cars)) {
    const car = save.garage.cars[id];
    if (car && isDayKey(car.acquired) && car.acquired > today) car.acquired = today;
  }
  return { from, to, days, fixes };
}

/**
 * Enforce the invariants of 02 §11.4 on a merged save. Mutates and returns it. Idempotent; a valid save is
 * left exactly as it is.
 * @param {Object} save merged save (all default keys present)
 * @param {{today?:string|null}} [opts]
 * @returns {{save:Object, fixes:string[]}} the list says what was changed (diagnostics)
 */
export function repairSave(save, opts = {}) {
  const fixes = [];
  const today = isDayKey(opts.today) ? opts.today : null;

  save.schema = SCHEMA;
  save.rev = int(save.rev, 0, Number.MAX_SAFE_INTEGER, 0);
  save.seed = (Number(save.seed) >>> 0) || 0;
  if (typeof save.profile.name !== 'string' || cleanProfileName(save.profile.name).length === 0) {
    save.profile.name = 'Player';
    fixes.push('profile.name reset');
  } else if (cleanProfileName(save.profile.name) !== save.profile.name) {
    save.profile.name = cleanProfileName(save.profile.name);
    fixes.push('profile.name cleaned');
  }
  if (save.clock.day !== null && !isDayKey(save.clock.day)) { save.clock.day = null; fixes.push('clock.day reset'); }

  // Wallet: integers in range; on mismatch trust `coins`.
  const w = save.wallet;
  const coins = int(w.coins, 0, COIN_MAX, 0);
  if (coins !== w.coins) fixes.push('wallet.coins clamped');
  w.coins = coins;
  w.spent = int(w.spent, 0, Number.MAX_SAFE_INTEGER, 0);
  w.earned = int(w.earned, 0, Number.MAX_SAFE_INTEGER, 0);
  if (w.earned - w.spent !== w.coins) { w.earned = w.coins + w.spent; fixes.push('wallet totals reconciled'); }

  // Career events.
  for (const id of Object.keys(save.career.events)) {
    if (!eventDef(id) || !isPlain(save.career.events[id])) {
      delete save.career.events[id];
      fixes.push(`career.events.${id} dropped`);
      continue;
    }
    const rec = mergeDefaults(save.career.events[id], newEventRecord());
    rec.stars = int(rec.stars, 0, 7, 0);
    rec.plays = int(rec.plays, 0, Number.MAX_SAFE_INTEGER, 0);
    rec.bestPos = int(rec.bestPos, 0, 8, 0);
    rec.bestTime = nonNeg(rec.bestTime);
    rec.bestLap = nonNeg(rec.bestLap);
    rec.bestScore = nonNeg(rec.bestScore);
    rec.failStreak = int(rec.failStreak, 0, Number.MAX_SAFE_INTEGER, 0);
    if (rec.stars > 0 && rec.plays === 0) rec.plays = 1;
    save.career.events[id] = rec;
  }
  save.career.rivalRewards = int(save.career.rivalRewards, 0, RIVALS.length, 0);
  const mp = Array.isArray(save.career.masteryPaid) ? save.career.masteryPaid : [];
  save.career.masteryPaid = [0, 1, 2, 3, 4, 5].map((i) => mp[i] === true);

  // Garage.
  const cars = save.garage.cars;
  for (const id of Object.keys(cars)) {
    if (!CAR_IDS.includes(id) || !isPlain(cars[id])) { delete cars[id]; fixes.push(`garage.cars.${id} dropped`); }
  }
  if (!cars[STARTER_CAR]) { cars[STARTER_CAR] = newCarRecord(STARTER_CAR, today); fixes.push('starter car restored'); }
  // Cosmetics list first: car looks are checked against it.
  const ownedBefore = Array.isArray(save.cosmetics.owned) ? save.cosmetics.owned.length : -1;
  save.cosmetics.owned = uniqueStrings(save.cosmetics.owned).filter((id) => cosmeticKnown(id));
  if (save.cosmetics.owned.length !== ownedBefore) fixes.push('cosmetics.owned cleaned');

  // Rival bundles: re-grant anything missing (may add cars, cosmetics and coins).
  const bundles = grantRivalBundles(save, today);
  for (const b of bundles) fixes.push(`rival ${b.rival} reward bundle granted`);

  for (const id of Object.keys(cars)) {
    const def = newCarRecord(id, null);
    const rec = mergeDefaults(cars[id], def);
    for (const t of UPGRADE_TRACKS) {
      const l = int(rec.up[t], 0, MAX_LEVEL, 0);
      if (l !== rec.up[t]) fixes.push(`garage.cars.${id}.up.${t} clamped`);
      rec.up[t] = l;
    }
    rec.tune.def = repairTune(rec.tune.def, fixes, `garage.cars.${id}.tune.def`);
    if (!isPlain(rec.tune.byTrack)) rec.tune.byTrack = {};
    for (const slot of Object.keys(rec.tune.byTrack)) {
      const p = parseSlotKey(slot);
      if (!p || p.reverse) { delete rec.tune.byTrack[slot]; fixes.push(`garage.cars.${id}.tune.byTrack.${slot} dropped`); continue; }
      rec.tune.byTrack[slot] = repairTune(rec.tune.byTrack[slot], fixes, `garage.cars.${id}.tune.byTrack.${slot}`);
    }
    rec.odoM = nonNeg(rec.odoM);
    rec.masteryPaid = int(rec.masteryPaid, 0, 5, 0);
    rec.events = int(rec.events, 0, Number.MAX_SAFE_INTEGER, 0);
    rec.wins = int(rec.wins, 0, Number.MAX_SAFE_INTEGER, 0);
    // Mastery cosmetics already paid for must be owned (they are grants, not purchases).
    const mc = masteryCosmetics(id);
    if (rec.masteryPaid >= 2) grantCosmetic(save, mc.works);
    if (rec.masteryPaid >= 5) { grantCosmetic(save, mc.master); grantCosmetic(save, mc.title); }
    for (const slot of ['paint', 'paint2', 'finish', 'livery']) {
      const item = rec.look[slot];
      const okKind = typeof item === 'string' && item.startsWith(`${COSMETIC_SLOTS[slot]}.`);
      if (!okKind || !cosmeticUsable(save, item, id)) {
        rec.look[slot] = def.look[slot];
        fixes.push(`garage.cars.${id}.look.${slot} reset`);
      }
    }
    cars[id] = rec;
  }
  if (!cars[save.garage.current]) { save.garage.current = STARTER_CAR; fixes.push('garage.current reset'); }
  for (const cls of CLASS_IDS) {
    const id = save.garage.lastByClass[cls];
    const ok = id === null || (cars[id] && carDef(id).classId === cls);
    if (!ok) { save.garage.lastByClass[cls] = null; fixes.push(`garage.lastByClass.${cls} reset`); }
  }
  if (!save.garage.lastByClass.C) save.garage.lastByClass.C = STARTER_CAR;

  // Profile-wide cosmetics.
  const eq = save.cosmetics.equipped;
  for (const slot of ['rail', 'spark', 'trail']) {
    const item = eq[slot];
    if (item === null && slot === 'trail') continue;
    const okKind = typeof item === 'string' && item.startsWith(`${COSMETIC_SLOTS[slot]}.`);
    if (!okKind || !cosmeticUsable(save, item)) { eq[slot] = DEFAULT_EQUIPPED[slot]; fixes.push(`cosmetics.equipped.${slot} reset`); }
  }
  const title = save.profile.title;
  if (typeof title !== 'string' || !title.startsWith('title.') || !cosmeticUsable(save, title)) {
    save.profile.title = DEFAULT_TITLE;
    fixes.push('profile.title reset');
  }

  // Time Attack records.
  for (const key of Object.keys(save.timeAttack)) {
    const m = /^(T\d{1,2}R?):([CBAS])$/.exec(key);
    if (!m || !parseSlotKey(m[1]) || !isPlain(save.timeAttack[key])) {
      delete save.timeAttack[key];
      fixes.push(`timeAttack.${key} dropped`);
      continue;
    }
    const rec = mergeDefaults(save.timeAttack[key], newTimeAttackRecord());
    rec.bestLap = nonNeg(rec.bestLap);
    rec.medal = int(rec.medal, 0, 4, 0);
    rec.medalPaid = int(rec.medalPaid, 0, 4, 0);
    rec.sessions = int(rec.sessions, 0, Number.MAX_SAFE_INTEGER, 0);
    if (rec.carId !== null && !CAR_IDS.includes(rec.carId)) rec.carId = null;
    save.timeAttack[key] = rec;
  }

  // Lifetime stats: non-negative numbers; tunedTracks is a set of slot ids.
  for (const k of Object.keys(save.stats)) {
    if (k === 'tunedTracks') continue;
    if (typeof save.stats[k] === 'number') save.stats[k] = nonNeg(save.stats[k]);
  }
  save.stats.tunedTracks = uniqueStrings(save.stats.tunedTracks).filter((s) => { const p = parseSlotKey(s); return !!p && !p.reverse; });

  // Lists with a memory limit.
  save.commits = uniqueStrings(save.commits, COMMIT_MEMORY);
  save.ghostLinks.beaten = uniqueStrings(save.ghostLinks.beaten, GHOST_LINK_MEMORY);
  save.ghostLinks.paid = uniqueStrings(save.ghostLinks.paid, GHOST_LINK_MEMORY);
  save.ghostLinks.created = uniqueStrings(save.ghostLinks.created, GHOST_LINK_MEMORY);
  save.ghostLinks.paidCount = int(save.ghostLinks.paidCount, 0, 99, 0);
  save.ui.seen = uniqueStrings(save.ui.seen);
  if (!Array.isArray(save.ui.toasts)) save.ui.toasts = [];
  if (save.ui.toasts.length > TOAST_MEMORY) save.ui.toasts = save.ui.toasts.slice(-TOAST_MEMORY);
  save.tutorial.tipsSeen = uniqueStrings(save.tutorial.tipsSeen);
  save.tutorial.step = int(save.tutorial.step, 0, 99, 0);
  if (!isPlain(save.achievements.paid)) save.achievements.paid = {};
  save.versus.matches = int(save.versus.matches, 0, Number.MAX_SAFE_INTEGER, 0);

  for (const fn of repairHooks) fn(save, fixes);
  return { save, fixes };
}

/**
 * Turn any parsed JSON into a valid current-schema save: migrate, deep-merge over defaults, repair.
 * @param {*} raw parsed save document
 * @param {{today?:string|null, migrations?:Object}} [opts]
 * @returns {{status:'ok'|'newer'|'invalid', save:Object|null, fixes:string[], reason?:string}}
 *   `newer`: written by a newer app; never modified (02 §11.4)
 */
export function normaliseSave(raw, opts = {}) {
  if (!isPlain(raw) || !Number.isInteger(raw.schema) || raw.schema < 1) {
    return { status: 'invalid', save: null, fixes: [], reason: 'not a save document' };
  }
  if (raw.schema > SCHEMA) return { status: 'newer', save: null, fixes: [], reason: `schema ${raw.schema}` };
  const mig = migrateSave(raw, opts.migrations || MIGRATIONS, SCHEMA);
  if (!mig.ok) return { status: 'invalid', save: null, fixes: [], reason: mig.reason };
  softUpgrade(mig.save);
  const merged = mergeDefaults(mig.save, defaultSave({}));
  const { save, fixes } = repairSave(merged, opts);
  return { status: 'ok', save, fixes };
}

// ---------------------------------------------------------------------------------------------------------------
// Wallet and grant helpers (mutate a draft save; used by commit.js, shop.js and the other meta modules)

/**
 * Add coins to the wallet (clamped to COIN_MAX). `earned` grows by what was actually credited.
 * @param {Object} draft
 * @param {number} coins
 * @returns {number} coins credited
 */
export function creditCoins(draft, coins) {
  const n = Math.floor(Number(coins));
  if (!Number.isFinite(n) || n <= 0) return 0;
  const add = Math.min(n, COIN_MAX - draft.wallet.coins);
  if (add <= 0) return 0;
  draft.wallet.coins += add;
  draft.wallet.earned += add;
  return add;
}

/**
 * Take coins from the wallet. Refused, never partially applied, if `coins < price` (02 §6.5).
 * @param {Object} draft
 * @param {number} price
 * @returns {boolean} true if the price was paid
 */
export function debitCoins(draft, price) {
  const n = Math.floor(Number(price));
  if (!Number.isFinite(n) || n < 0 || draft.wallet.coins < n) return false;
  draft.wallet.coins -= n;
  draft.wallet.spent += n;
  return true;
}

/**
 * Add a non-free cosmetic (or title) to `cosmetics.owned`.
 * @param {Object} draft
 * @param {string} id
 * @returns {boolean} true if it was newly granted
 */
export function grantCosmetic(draft, id) {
  if (typeof id !== 'string' || !id || cosmeticFree(id) || draft.cosmetics.owned.includes(id)) return false;
  draft.cosmetics.owned.push(id);
  return true;
}

/**
 * Add a stock car to the garage.
 * @param {Object} draft
 * @param {string} carId
 * @param {string|null} [today]
 * @returns {boolean} true if it was newly added
 */
export function grantCar(draft, carId, today = null) {
  const def = carDef(carId);
  if (!def || draft.garage.cars[carId]) return false;
  draft.garage.cars[carId] = newCarRecord(carId, today);
  if (!draft.garage.lastByClass[def.classId]) draft.garage.lastByClass[def.classId] = carId;
  return true;
}

/**
 * Append notifications to `ui.toasts` (they survive a reload until the UI clears them).
 * @param {Object} draft
 * @param {Object[]} notes
 * @returns {void}
 */
export function pushToasts(draft, notes) {
  if (!Array.isArray(notes) || notes.length === 0) return;
  draft.ui.toasts = draft.ui.toasts.concat(clone(notes)).slice(-TOAST_MEMORY);
}

/**
 * Total career stars in a save (also in career.js; duplicated here so import previews need no career logic).
 * @param {Object} save
 * @returns {number}
 */
export function countStars(save) {
  let n = 0;
  for (const rec of Object.values(save.career.events)) {
    const m = rec.stars & 7;
    n += (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1);
  }
  return n;
}
