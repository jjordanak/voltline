// Voltline meta — committing results and rolling the day (02 §6.2.8, §6.5, §8.1, §12), plus the hook registry the
// other meta modules (missions, achievements, cosmetics, streak, daily, ranked, versus) plug into.
//
// Everything here is a pure function of (save, input): the input save is never mutated, a new save is returned.
// Nothing here writes to storage or bumps `rev`; the caller hands the returned save to `store.write` (save.js).
//
// HOOKS
//   registerHook(point, fn, { id, order })  — fn(ctx) may mutate ctx.save (a private draft) and must be synchronous.
//   Points, in the order they run:
//     commitResult:  'commit:stats'        after core lifetime stats, odometer and per-event bests
//                    'commit:rewards'      after core purse, stars, rival bundle, league mastery, medals, ghost pay
//                                          (Daily Challenge tier, ranked rating: rankedApply)
//                    'commit:missions'     mission progress and completions, streak tick
//                    'commit:achievements' after core car mastery; evaluate achievements against the updated save
//     purchases:     'purchase'            after buyUpgrade / buyCar / buyCosmetic succeeded (achievements)
//     rollDay:       'rollDay'             before the core prunes daily records and sets clock.day
//                                          (recommended order: 10 season settle + rankedSeasonReset, 20 mission draw)
//                    'rollDay:after'       after clock.day = today (achievements)
//   ctx (all points): { point, save, before, today, dated, em, extra, breakdown, notifications,
//                       pay(line, coins, detail), grant(cosmeticId, source), notify(note) }
//     commit points add { result, kind, context, event };  'purchase' adds { purchase };
//     rollDay points add { prevDay, monthChanged, daysSkipped }.
//   ctx.save is the draft being built (mutate it in place); ctx.before is the untouched input save.
//   ctx.result is the sanitised RaceResult (mode, medal and lapsUnder are meta's own); ctx.kind is 'career' | 'ta' |
//   'daily' | 'ghost' | 'ranked' | 'versus'; ctx.event is the eventConfig for career results, else null.
//   ctx.em is EM before this commit. ctx.extra is whatever the caller passed as opts.extra (for example the pending
//   ranked card, which lives outside the save).
//   ctx.pay credits the wallet and adds to the breakdown: for the list lines 'missions', 'achievements' and
//   'carMastery' it pushes { ...detail, coins }; for any other line it adds to breakdown[line] (a number).
//   A hook may also put its own summary on the breakdown (for example breakdown.ranked = { delta, ... }).
//   ctx.dated is false when the device clock is behind clock.day: pay no date-keyed reward then (02 §8.1).
//   Versus results run only 'commit:rewards' and 'commit:achievements'. A hook that throws aborts the operation.

import {
  clone, creditCoins, grantCosmetic, grantRivalBundles, pushToasts, isDayKey, dayDiff,
  newEventRecord, newTimeAttackRecord,
} from './save.js';
import {
  eventConfig, economyMultiplier, unlockIds, masteryLevel, isUnlocked, eventState, leagueStars, timeAttackPair,
} from './career.js';
import { carDef, CLASSES } from './data/cars.js';
import { LEAGUES, parseSlotKey, masteryCosmetics } from './data/career.js';
import {
  POSITION_PCT, DUEL_PCT, TIER_PCT, STYLE_BONUSES, EDGE_RIDER_SHARE, HARD_CHARGER_PASSES, STAR_VALUE,
  TUTORIAL_REWARD, medalCoins, masteryCoins, RANKED_PROMO, GHOST_LINK_BASE, GHOST_LINKS_PER_DAY, GHOST_LINK_MEMORY,
  COMMIT_MEMORY, freePlayPurse, rankedPurse, purseCoins, emCoins, MEDAL_NAMES,
} from './data/economy.js';
import { medalTimes, refLaps, medalForLap, lapWithin, tierForScore } from './data/ref.js';
import { evalStars } from './objectives.js';
import { carRating, tuneFor } from './stats.js';

// ---------------------------------------------------------------------------------------------------------------
// Hook registry

/** Every hook point, in running order. */
export const HOOK_POINTS = Object.freeze([
  'commit:stats', 'commit:rewards', 'commit:missions', 'commit:achievements', 'purchase', 'rollDay', 'rollDay:after',
]);

const hooks = new Map(HOOK_POINTS.map((p) => [p, []]));
let hookSeq = 0;

/**
 * Register a hook. Registering again with the same `id` replaces the earlier function (safe on module reload).
 * @param {string} point one of HOOK_POINTS
 * @param {(ctx:Object) => void} fn synchronous; may mutate `ctx.save`, call `ctx.pay`, `ctx.grant`, `ctx.notify`
 * @param {{id?:string, order?:number}} [opts] hooks run by ascending `order` (default 50), then registration order
 * @returns {() => void} call it to unregister
 */
export function registerHook(point, fn, opts = {}) {
  const list = hooks.get(point);
  if (!list) throw new Error(`registerHook: unknown hook point "${point}"`);
  if (typeof fn !== 'function') throw new Error('registerHook: fn must be a function');
  const id = opts.id || `hook${++hookSeq}`;
  const entry = { id, fn, order: Number.isFinite(opts.order) ? opts.order : 50, seq: ++hookSeq };
  const at = list.findIndex((h) => h.id === id);
  if (at >= 0) { entry.seq = list[at].seq; list[at] = entry; } else list.push(entry);
  list.sort((a, b) => a.order - b.order || a.seq - b.seq);
  return () => unregisterHook(point, id);
}

/**
 * Remove a hook by id.
 * @param {string} point
 * @param {string} id
 * @returns {boolean} true if a hook was removed
 */
export function unregisterHook(point, id) {
  const list = hooks.get(point);
  if (!list) return false;
  const at = list.findIndex((h) => h.id === id);
  if (at < 0) return false;
  list.splice(at, 1);
  return true;
}

/**
 * Ids of the hooks registered at a point, in running order (diagnostics and tests).
 * @param {string} point
 * @returns {string[]}
 */
export function listHooks(point) {
  return (hooks.get(point) || []).map((h) => h.id);
}

/**
 * Run the hooks of a point. Exported for shop.js and for modules that add their own purchase functions.
 * @param {string} point
 * @param {Object} ctx
 * @returns {void}
 */
export function runHooks(point, ctx) {
  const list = hooks.get(point);
  if (!list) return;
  ctx.point = point;
  for (const h of list.slice()) h.fn(ctx);
}

// ---------------------------------------------------------------------------------------------------------------
// Breakdown and ledger

const LIST_LINES = ['missions', 'achievements', 'carMastery'];

/**
 * An empty RewardBreakdown (02 §6.2.8) with every line present.
 * @param {Object} [extra] fields to add (resultId, context ...)
 * @returns {Object}
 */
export function newBreakdown(extra = {}) {
  return {
    ...extra,
    purse: 0, payoutFraction: 0, bonuses: [], purseCoins: 0,
    newStars: [], starCoins: 0,
    rivalBonus: 0, leagueMastery: 0, medalCoins: 0, dailyTierCoins: 0, streakCoins: 0,
    ghostCoins: 0, rankedPromoCoins: 0,
    missions: [], achievements: [], carMastery: [],
    total: 0,
    unlocks: [],
  };
}

/**
 * The pay / grant / notify helpers bound to a draft save, a breakdown and a notification list.
 * Exported so that purchase functions of other modules can build the same context (see shop.js).
 * @param {Object} draft save being mutated
 * @param {Object} breakdown from `newBreakdown`
 * @param {Object[]} notifications
 * @returns {{pay:Function, grant:Function, notify:Function}}
 */
export function makeLedger(draft, breakdown, notifications) {
  return {
    /**
     * Credit coins and record them on a breakdown line.
     * @param {string} line breakdown key
     * @param {number} coins
     * @param {Object} [detail] for list lines: the entry (coins is added to it)
     * @returns {number} coins actually credited
     */
    pay(line, coins, detail) {
      const got = creditCoins(draft, coins);
      if (LIST_LINES.includes(line)) breakdown[line].push({ ...(detail || {}), coins: got });
      else breakdown[line] = (Number(breakdown[line]) || 0) + got;
      breakdown.total += got;
      return got;
    },
    /**
     * Grant a cosmetic (no-op if owned or free) and queue a notification.
     * @param {string} id cosmetic id
     * @param {string} [source] why, e.g. 'rival', 'leagueMastery', 'achievement'
     * @returns {boolean} true if newly granted
     */
    grant(id, source) {
      const fresh = grantCosmetic(draft, id);
      if (fresh) notifications.push({ type: 'cosmetic', id, source: source || null });
      return fresh;
    },
    /**
     * Queue a notification for the UI.
     * @param {Object} note { type, ... }
     * @returns {void}
     */
    notify(note) {
      if (note && typeof note === 'object') notifications.push(note);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Result sanitising (02 §6.5)

const COUNT_FIELDS = [
  'deslots', 'nearSaves', 'overtakes', 'boostOvertakes', 'draftOvertakes', 'timesPassed', 'boostsFired',
  'laneChanges', 'hitsGiven', 'hitsTaken', 'cleanLaps', 'ledLaps', 'edgeScore',
];
const TIME_FIELDS = ['totalTime', 'bestLap', 'maxDeslotSpeedFrac', 'edgeTime', 'longestEdgeChain', 'draftTime', 'distanceM'];
const RACE_MODES = ['RACE', 'ELIM', 'DUEL'];
const SOLO_MODES = ['TA', 'EDGE', 'RUSH'];
const ALL_MODES = RACE_MODES.concat(SOLO_MODES);

// Upper bounds far beyond anything a real event produces: a sim bug must not be able to wreck a save.
const MAX_COUNT = 100000;
const MAX_SCORE = 10000000;
const MAX_TIME_S = 3600;
const MAX_DISTANCE_M = 500000;
const MAX_NOMINAL_S = 600;

function clean(x, max = Infinity) {
  return typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.min(x, max) : 0;
}

function cleanList(list) {
  return Array.isArray(list) ? list.slice(0, 64).map((x) => clean(x, MAX_TIME_S)) : [];
}

/**
 * Parse a RaceResult context string (02 §1.5).
 * @param {string} context
 * @returns {{kind:'career', eventId:string}|{kind:'ta', slotKey:string, classId:string}|{kind:'daily', day:string}
 *   |{kind:'ghost', hash:string}|{kind:'ranked'}|{kind:'versus'}|null}
 */
export function parseContext(context) {
  if (typeof context !== 'string') return null;
  if (context === 'ranked') return { kind: 'ranked' };
  if (context === 'versus') return { kind: 'versus' };
  let m = /^career:(L\d(?:E\d|B))$/.exec(context);
  if (m) return { kind: 'career', eventId: m[1] };
  m = /^ta:(T\d{1,2}R?):([CBAS])$/.exec(context);
  if (m) return parseSlotKey(m[1]) ? { kind: 'ta', slotKey: m[1], classId: m[2] } : null;
  m = /^daily:(\d{4}-\d{2}-\d{2})$/.exec(context);
  if (m) return { kind: 'daily', day: m[1] };
  m = /^ghost:([A-Za-z0-9_-]{1,64})$/.exec(context);
  if (m) return { kind: 'ghost', hash: m[1] };
  return null;
}

/**
 * Copy a RaceResult with bad numbers removed: negative or non-finite numeric fields become 0, counts become
 * integers, `position` outside 1..fieldSize becomes fieldSize, and `purseVoid` is set when fieldSize is outside
 * 1..8. `marginToNext` keeps its sign (negative = gap to the winner). Beyond 02 §6.5, absurdly large values are
 * capped (times at one hour, distance at 500 km, counts at 100,000) so a sim bug cannot wreck a save.
 * @param {Object} result
 * @returns {Object} sanitised copy with an added boolean `purseVoid`
 */
export function sanitiseResult(result) {
  const r = { ...result };
  for (const k of COUNT_FIELDS) r[k] = Math.floor(clean(result[k], k === 'edgeScore' ? MAX_SCORE : MAX_COUNT));
  for (const k of TIME_FIELDS) r[k] = clean(result[k], k === 'distanceM' ? MAX_DISTANCE_M : MAX_TIME_S);
  r.maxDeslotSpeedFrac = Math.min(r.maxDeslotSpeedFrac, 2);
  const margin = typeof result.marginToNext === 'number' && Number.isFinite(result.marginToNext) ? result.marginToNext : 0;
  r.marginToNext = Math.max(-MAX_TIME_S, Math.min(MAX_TIME_S, margin));
  const field = Math.floor(clean(result.fieldSize));
  r.purseVoid = field < 1 || field > 8;
  r.fieldSize = Math.min(8, Math.max(1, field));
  const pos = Math.floor(clean(result.position));
  r.position = pos >= 1 && pos <= r.fieldSize ? pos : r.fieldSize;
  const grid = Math.floor(clean(result.gridPos));
  r.gridPos = grid >= 1 && grid <= r.fieldSize ? grid : r.fieldSize;
  r.lapTimes = cleanList(result.lapTimes);
  r.laneTime = cleanList(result.laneTime);
  r.positionAtLapEnd = cleanList(result.positionAtLapEnd).map(Math.floor);
  if (r.positionAtLapEnd.length > 0) r.ledLaps = r.positionAtLapEnd.filter((p) => p === 1).length;
  if (r.bestLap === 0) {
    const laps = r.lapTimes.filter((t) => t > 0);
    if (laps.length) r.bestLap = Math.min(...laps);
  }
  r.medal = Math.min(4, Math.floor(clean(result.medal)));
  const lu = result.lapsUnder && typeof result.lapsUnder === 'object' ? result.lapsUnder : {};
  r.lapsUnder = { bronze: Math.floor(clean(lu.bronze)), silver: Math.floor(clean(lu.silver)),
    gold: Math.floor(clean(lu.gold)), volt: Math.floor(clean(lu.volt)) };
  r.fastestLapOfRace = result.fastestLapOfRace === true;
  r.finished = result.finished === true;
  return r;
}

/**
 * Meta's own medal and lapsUnder for a Time Attack run (02 §1.5: meta's values are authoritative).
 * @param {Object} r sanitised result (mutated)
 * @param {{bronze:number, silver:number, gold:number, volt:number}|null} medals
 * @returns {void}
 */
function applyMedals(r, medals) {
  const laps = r.lapTimes.filter((t) => t > 0);
  if (laps.length) r.bestLap = Math.min(...laps);
  else if (r.bestLap > 0) laps.push(r.bestLap);
  r.medal = medalForLap(r.bestLap, medals);
  r.lapsUnder = { bronze: 0, silver: 0, gold: 0, volt: 0 };
  if (medals) {
    for (const t of laps) {
      for (const name of ['bronze', 'silver', 'gold', 'volt']) if (lapWithin(t, medals[name])) r.lapsUnder[name]++;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// commitResult

function refuse(save, reason) {
  return { ok: false, reason, save, breakdown: null, notifications: [] };
}

function bump(obj, key, by = 1) {
  obj[key] = (Number(obj[key]) || 0) + by;
}

/**
 * Commit one finished RaceResult (02 §6.2.8): stats, purse and style bonuses, stars, rival bundle, league
 * mastery, medals, ghost-link pay, ranked promotion, car mastery, then the registered hooks' rewards.
 * Idempotent on `resultId` (the last 20 ids are remembered); an unfinished result commits nothing.
 * Never decreases coins, stars, medals, unlocks or any stat except `stats.cleanStreak`.
 *
 * Refusals (`ok: false`, save returned unchanged): 'bad_result' (no resultId), 'unfinished', 'duplicate',
 * 'bad_context', 'unknown_event', 'locked' (event, Time Attack pair or mode not unlocked), 'invalid_car' (career /
 * ta / ranked need an owned car; career and ta also need the right class). A hook that throws aborts the whole
 * commit: nothing is applied.
 *
 * Context notes: `ranked` results should carry `nominalS` (03 §3.4) for the purse, else round(totalTime) is used.
 * `ghost:<hash>` results carry `ghostBeaten`, `own`, `verified` (03 §5). `versus` commits `versus.matches + 1`
 * and nothing else: commit one result per match. `daily:<date>` gets no purse; its tiers belong to a hook.
 *
 * @param {Object} save
 * @param {Object} result RaceResult (02 §1.5)
 * @param {{today?:string, hooks?:boolean, extra?:Object}} [opts] `today`: device day key; the save is rolled to it
 *   first if it is later than clock.day. `hooks: false` runs the core only (tools, tests). `extra` is handed to
 *   the hooks as `ctx.extra`
 * @returns {{ok:boolean, reason?:string, save:Object, breakdown:Object|null, notifications:Object[],
 *   rolled?:Object|null}}
 */
export function commitResult(save, result, opts = {}) {
  if (!result || typeof result !== 'object' || typeof result.resultId !== 'string' || !result.resultId) {
    return refuse(save, 'bad_result');
  }
  if (result.finished !== true) return refuse(save, 'unfinished');
  if (save.commits.includes(result.resultId)) return refuse(save, 'duplicate');
  const context = parseContext(result.context);
  if (!context) return refuse(save, 'bad_context');
  const kind = context.kind;
  const hooksOn = opts.hooks !== false;

  // Roll the day first: a result belongs to the day on which it is committed (02 §6.5).
  let base = save;
  let rolled = null;
  const today = isDayKey(opts.today) ? opts.today : null;
  if (today && (save.clock.day === null || today > save.clock.day)) {
    rolled = rollDay(save, today, { hooks: hooksOn, extra: opts.extra });
    base = rolled.save;
  }
  const dated = today === null || today === base.clock.day;
  const dayKey = today || base.clock.day;

  const r = sanitiseResult(result);
  const event = kind === 'career' ? eventConfig(context.eventId) : null;
  const car = carDef(r.carId);
  const owned = !!(car && base.garage.cars[r.carId]);
  let mode = ALL_MODES.includes(r.mode) ? r.mode : 'RACE';
  let slotKey = null;
  let classId = car ? car.classId : null;
  let medals = null;

  if (kind === 'career') {
    if (!event) return refuse(save, 'unknown_event');
    if (eventState(base, event.id) === 'locked') return refuse(save, 'locked');
    if (!owned || car.classId !== event.classId) return refuse(save, 'invalid_car');
    mode = event.mode;
    slotKey = event.slotKey;
    classId = event.classId;
    medals = event.medals;
  } else if (kind === 'ta') {
    if (!owned || car.classId !== context.classId) return refuse(save, 'invalid_car');
    if (!timeAttackPair(base, context.slotKey, context.classId).available) return refuse(save, 'locked');
    mode = 'TA';
    slotKey = context.slotKey;
    classId = context.classId;
    medals = medalTimes(slotKey, classId);
  } else if (kind === 'ranked') {
    if (!isUnlocked(base, 'ranked')) return refuse(save, 'locked');
    if (!owned) return refuse(save, 'invalid_car');
    mode = 'RACE';
  } else if (kind === 'daily') {
    if (!isUnlocked(base, 'dailyChallenge')) return refuse(save, 'locked');
  } else if (kind === 'ghost') {
    if (!isUnlocked(base, 'ghostLinks')) return refuse(save, 'locked');
    mode = 'TA';
  } else if (kind === 'versus') {
    if (!isUnlocked(base, 'versus')) return refuse(save, 'locked');
  }
  r.mode = mode;
  if (mode === 'TA' && medals) applyMedals(r, medals);

  const draft = clone(base);
  const notifications = [];
  const breakdown = newBreakdown({ resultId: r.resultId, context: r.context });
  const ledger = makeLedger(draft, breakdown, notifications);
  const ctx = {
    point: null, save: draft, before: base, result: r, kind, context, event, today: dayKey, dated,
    em: economyMultiplier(base), extra: opts.extra || {}, breakdown, notifications, ...ledger,
  };
  const unlockedBefore = new Set(unlockIds(base));

  if (kind === 'versus') {
    // Versus results never feed any stat except versus.matches, and never pay (02 §6.2.5, §9).
    bump(draft.versus, 'matches');
    if (hooksOn) {
      runHooks('commit:rewards', ctx);
      runHooks('commit:achievements', ctx);
    }
    return finish(ctx, unlockedBefore, rolled);
  }

  // ---- 2. lifetime stats, odometer, per-event bests ----
  const st = draft.stats;
  const raceType = RACE_MODES.includes(mode) && r.fieldSize >= 2;
  const win = raceType && r.position === 1;
  bump(st, 'events');
  bump(st, 'playTimeS', r.totalTime);
  bump(st, 'distanceM', r.distanceM);
  bump(st, 'overtakes', r.overtakes);
  bump(st, 'boostOvertakes', r.boostOvertakes);
  bump(st, 'draftOvertakes', r.draftOvertakes);
  if (mode === 'RUSH') bump(st, 'rushPasses', r.overtakes);
  bump(st, 'edgeTime', r.edgeTime);
  st.bestEdgeChain = Math.max(st.bestEdgeChain, r.longestEdgeChain);
  bump(st, 'deslots', r.deslots);
  bump(st, 'nearSaves', r.nearSaves);
  if (r.deslots > 0 && r.maxDeslotSpeedFrac >= 0.95) st.airMail = 1;
  if (r.deslots === 0) {
    bump(st, 'cleanEvents');
    bump(st, 'cleanStreak');
    st.bestCleanStreak = Math.max(st.bestCleanStreak, st.cleanStreak);
  } else {
    st.cleanStreak = 0;
  }
  bump(st, 'boostsFired', r.boostsFired);
  bump(st, 'draftTime', r.draftTime);
  if (win) {
    bump(st, 'wins');
    if (mode === 'ELIM') bump(st, 'elimWins');
    if (r.boostsFired === 0) bump(st, 'noBoostWins');
    if (r.marginToNext > 0 && r.marginToNext < 0.20) bump(st, 'photoFinishes');
    if (r.fieldSize >= 4) {
      if (r.positionAtLapEnd.length > 0 && r.positionAtLapEnd[0] === r.fieldSize) bump(st, 'comebackWins');
      if (r.positionAtLapEnd.length >= 4 && r.positionAtLapEnd.every((p) => p === 1)) bump(st, 'lightsToFlag');
      if (r.hitsGiven === 0 && r.hitsTaken === 0) bump(st, 'noContactWins');
    }
    if (kind === 'career' && carRating(base, r.carId) <= event.recPR - 8) bump(st, 'underdogWins');
    // Setup Artist: tracks won on with non-neutral tuning (the Daily Challenge forces neutral).
    const slot = parseSlotKey(kind === 'career' ? event.trackSlot : r.trackSlot);
    if (slot && owned && kind !== 'daily') {
      const tune = tuneFor(base, r.carId, slot.slot);
      if ((tune.gear !== 0 || tune.magnet !== 0) && !st.tunedTracks.includes(slot.slot)) st.tunedTracks.push(slot.slot);
    }
  }
  if (raceType && r.fieldSize >= 4 && r.position <= 3) bump(st, 'podiums');

  if (owned) {
    const rec = draft.garage.cars[r.carId];
    rec.odoM += r.distanceM;
    bump(rec, 'events');
    if (win) bump(rec, 'wins');
    // Loaner runs (Daily Challenge, ghost links) do not change the car preselected for the class.
    if (kind !== 'daily' && kind !== 'ghost') draft.garage.lastByClass[car.classId] = r.carId;
  }

  // Per-event bests (career). Personal-best is judged against the record as it was before this run.
  let personalBest = false;
  let tier = 0;
  if (mode === 'TA') tier = r.medal;
  else if (mode === 'EDGE') tier = tierForScore(r.edgeScore, event ? event.thresholds : null);
  else if (mode === 'RUSH') tier = tierForScore(r.overtakes, event ? event.thresholds : null);
  if (kind === 'career') {
    const rec = draft.career.events[event.id] || (draft.career.events[event.id] = newEventRecord());
    const score = mode === 'EDGE' ? r.edgeScore : (mode === 'RUSH' ? r.overtakes : 0);
    if (rec.plays > 0) {
      if (mode === 'TA') personalBest = r.bestLap > 0 && rec.bestLap > 0 && r.bestLap < rec.bestLap;
      else if (mode === 'EDGE' || mode === 'RUSH') personalBest = score > rec.bestScore;
    }
    rec.plays += 1;
    if (rec.bestPos === 0 || r.position < rec.bestPos) rec.bestPos = r.position;
    const fullDistance = mode === 'RACE' || mode === 'DUEL' || mode === 'TA' || (mode === 'ELIM' && r.position === 1);
    if (fullDistance && r.totalTime > 0 && (rec.bestTime === 0 || r.totalTime < rec.bestTime)) rec.bestTime = r.totalTime;
    if (r.bestLap > 0 && (rec.bestLap === 0 || r.bestLap < rec.bestLap)) rec.bestLap = r.bestLap;
    if (score > rec.bestScore) rec.bestScore = score;
  }

  // Time Attack record of the (slot, class) pair: shared by career TA events and free play (02 §6.2.4).
  let taRec = null;
  if (kind === 'ta' || (kind === 'career' && mode === 'TA')) {
    const key = `${slotKey}:${classId}`;
    taRec = draft.timeAttack[key] || (draft.timeAttack[key] = newTimeAttackRecord());
    const hadBest = taRec.bestLap > 0;
    const faster = r.bestLap > 0 && (!hadBest || r.bestLap < taRec.bestLap);
    if (faster && hadBest) {
      bump(st, 'pbImproved');
      if (kind === 'ta') personalBest = true;
    }
    taRec.sessions += 1;
    if (faster) { taRec.bestLap = r.bestLap; taRec.carId = r.carId; taRec.day = dayKey; }
    if (r.medal > taRec.medal) taRec.medal = r.medal;
  }
  if (hooksOn) runHooks('commit:stats', ctx);

  // ---- 3. purse and style bonuses ----
  let purse = 0;
  if (kind === 'career') purse = event.purse;
  else if (kind === 'ta') purse = freePlayPurse(classId, refLaps(slotKey, classId).PL0);
  else if (kind === 'ranked') {
    const nominal = clean(result.nominalS) > 0 ? clean(result.nominalS) : r.totalTime;
    purse = rankedPurse(base.ranked.tier, Math.min(MAX_NOMINAL_S, Math.round(nominal)));
  }
  if (r.purseVoid) purse = 0;
  breakdown.purse = purse;
  breakdown.tier = tier;
  breakdown.position = r.position;
  breakdown.personalBest = personalBest;
  if (purse > 0) {
    let pct;
    if (mode === 'DUEL') pct = r.position === 1 ? DUEL_PCT.win : DUEL_PCT.loss;
    else if (SOLO_MODES.includes(mode)) pct = TIER_PCT[tier];
    else pct = POSITION_PCT[Math.min(r.position, POSITION_PCT.length) - 1];
    const met = {
      clean_run: r.deslots === 0,
      fastest_lap: r.fastestLapOfRace,
      edge_rider: r.totalTime > 0 && r.edgeTime >= EDGE_RIDER_SHARE * r.totalTime,
      hard_charger: r.overtakes >= HARD_CHARGER_PASSES,
      personal_best: personalBest,
    };
    let bonusPct = 0;
    for (const b of STYLE_BONUSES) {
      if (b.modes.includes(mode) && met[b.id]) { breakdown.bonuses.push({ id: b.id, pct: b.pct }); bonusPct += b.pct; }
    }
    breakdown.payoutFraction = pct / 100;
    ledger.pay('purseCoins', purseCoins(purse, pct, bonusPct));
  }

  // ---- 4. stars, rival bundle, league mastery, medals, ghost link, (hooks: daily tier, ranked) ----
  if (kind === 'career') {
    const rec = draft.career.events[event.id];
    const flags = evalStars(event, r);
    breakdown.stars = flags;
    flags.forEach((got, i) => {
      const bit = 1 << i;
      if (got && !(rec.stars & bit)) {
        rec.stars |= bit;
        breakdown.newStars.push(i + 1);
        const coins = ledger.pay('starCoins', STAR_VALUE[event.league - 1]);
        notifications.push({ type: 'star', eventId: event.id, star: i + 1, coins });
      }
    });
    rec.failStreak = flags[0] ? 0 : rec.failStreak + 1;
    breakdown.starMask = rec.stars;

    for (const b of grantRivalBundles(draft, dayKey)) {
      breakdown.rivalBonus += b.coins;
      breakdown.total += b.coins;
      notifications.push({ type: 'rival', rival: b.rival, id: b.id, coins: b.coins });
      if (b.car) notifications.push({ type: 'car', carId: b.car, source: 'rival' });
      for (const id of b.cosmetics) notifications.push({ type: 'cosmetic', id, source: 'rival' });
    }

    const league = LEAGUES[event.league - 1];
    if (leagueStars(draft, event.league) === 27 && draft.career.masteryPaid[event.league - 1] !== true) {
      draft.career.masteryPaid[event.league - 1] = true;
      const coins = ledger.pay('leagueMastery', league.masteryCoins);
      notifications.push({ type: 'leagueMastery', league: event.league, coins, paint: league.masteryPaint });
      ledger.grant(league.masteryPaint, 'leagueMastery');
    }
  }

  if (taRec) {
    // Medal coins: forward pairs only (the 44 pairs of 02 §6.2.4); skipped tiers are paid together.
    const pays = !parseSlotKey(slotKey).reverse;
    if (pays) {
      for (let t = taRec.medalPaid + 1; t <= taRec.medal; t++) {
        const coins = ledger.pay('medalCoins', medalCoins(classId, t));
        notifications.push({ type: 'medal', key: `${slotKey}:${classId}`, tier: t, name: MEDAL_NAMES[t], coins });
      }
      taRec.medalPaid = Math.max(taRec.medalPaid, taRec.medal);
    }
    breakdown.medal = r.medal;
  }

  if (kind === 'ghost') {
    // 02 §6.2.5: a link pays once, at most GHOST_LINKS_PER_DAY paid links a day. Payment is decided from `paid`,
    // not `beaten`: a link first beaten after the day's cap (or while the clock is not trusted) pays on a later win.
    const links = draft.ghostLinks;
    if (!Array.isArray(links.paid)) links.paid = links.beaten.slice();   // a save from before the key: see softUpgrade
    const own = result.own === true || links.created.includes(context.hash);
    if (result.ghostBeaten === true && !own) {
      if (!links.beaten.includes(context.hash)) {
        links.beaten.push(context.hash);
        if (links.beaten.length > GHOST_LINK_MEMORY) links.beaten = links.beaten.slice(-GHOST_LINK_MEMORY);
        bump(st, 'ghostLinksBeaten');
      }
      if (result.verified !== false && dated && !links.paid.includes(context.hash)) {
        if (links.paidDay !== dayKey) { links.paidDay = dayKey; links.paidCount = 0; }
        if (links.paidCount < GHOST_LINKS_PER_DAY) {
          links.paidCount += 1;
          links.paid.push(context.hash);
          if (links.paid.length > GHOST_LINK_MEMORY) links.paid = links.paid.slice(-GHOST_LINK_MEMORY);
          ledger.pay('ghostCoins', emCoins(GHOST_LINK_BASE, ctx.em));
        }
      }
    }
  }
  if (hooksOn) runHooks('commit:rewards', ctx);

  // Ranked promotion bonus: once per tier, whenever peakTier has moved past promoPaid (02 §6.2.6).
  const rk = draft.ranked;
  for (let t = rk.promoPaid + 1; t <= Math.min(5, rk.peakTier); t++) {
    const coins = ledger.pay('rankedPromoCoins', RANKED_PROMO[t]);
    notifications.push({ type: 'promotion', tier: t, coins });
    rk.promoPaid = t;
  }

  // ---- 5. missions, streak ----
  if (hooksOn) runHooks('commit:missions', ctx);

  // ---- 6. car mastery ----
  if (owned) payCarMastery(draft, r.carId, ledger, notifications);

  // ---- 7. achievements ----
  if (hooksOn) runHooks('commit:achievements', ctx);

  return finish(ctx, unlockedBefore, rolled);
}

/**
 * Pay every car mastery level the odometer has crossed (02 §3.5). Shared with anything else that moves odometers.
 * @param {Object} draft
 * @param {string} carId
 * @param {{pay:Function, grant:Function}} ledger
 * @param {Object[]} notifications
 * @returns {void}
 */
export function payCarMastery(draft, carId, ledger, notifications) {
  const rec = draft.garage.cars[carId];
  const def = carDef(carId);
  if (!rec || !def) return;
  const level = masteryLevel(rec.odoM);
  const mc = masteryCosmetics(carId);
  for (let l = rec.masteryPaid + 1; l <= level; l++) {
    const cosmetics = l === 2 ? [mc.works] : (l === 5 ? [mc.master, mc.title] : []);
    const coins = ledger.pay('carMastery', masteryCoins(def.classId, l), { carId, level: l, cosmetics });
    for (const id of cosmetics) ledger.grant(id, 'carMastery');
    notifications.push({ type: 'mastery', carId, level: l, coins, cosmetics });
    rec.masteryPaid = l;
  }
}

function finish(ctx, unlockedBefore, rolled) {
  const { save: draft, breakdown, notifications, result } = ctx;
  // ---- 8. record the id; report unlocks ----
  draft.commits.push(result.resultId);
  if (draft.commits.length > COMMIT_MEMORY) draft.commits = draft.commits.slice(-COMMIT_MEMORY);
  for (const id of unlockIds(draft)) {
    if (!unlockedBefore.has(id)) {
      breakdown.unlocks.push(id);
      notifications.push({ type: 'unlock', id });
    }
  }
  pushToasts(draft, notifications);
  return { ok: true, save: draft, breakdown, notifications, rolled };
}

// ---------------------------------------------------------------------------------------------------------------
// rollDay

/**
 * Roll the daily systems to `today` (02 §8.1). Runs at app start, when the app becomes visible and when the main
 * menu is shown; never during an event.
 *   today == clock.day: nothing happens (the same save object is returned).
 *   today <  clock.day: nothing rolls; `clockBack` is true and date-keyed rewards must not be paid.
 *   today >  clock.day (or first roll): 'rollDay' hooks (season, missions), prune Daily Challenge records older
 *     than 60 days, clock.day = today, 'rollDay:after' hooks.
 * @param {Object} save
 * @param {string} today local day key YYYY-MM-DD
 * @param {{hooks?:boolean, extra?:Object}} [opts]
 * @returns {{ok:boolean, save:Object, rolled:boolean, clockBack:boolean, notifications:Object[], breakdown:Object|null,
 *   reason?:string}}
 */
export function rollDay(save, today, opts = {}) {
  if (!isDayKey(today)) {
    return { ok: false, reason: 'bad_day', save, rolled: false, clockBack: false, notifications: [], breakdown: null };
  }
  const prev = save.clock.day;
  if (prev !== null && today <= prev) {
    return { ok: true, save, rolled: false, clockBack: today < prev, notifications: [], breakdown: null };
  }
  const hooksOn = opts.hooks !== false;
  const draft = clone(save);
  const notifications = [];
  const breakdown = newBreakdown({ context: 'rollDay' });
  const ctx = {
    point: null, save: draft, before: save, today, dated: true, em: economyMultiplier(save), extra: opts.extra || {},
    prevDay: prev, monthChanged: prev !== null && prev.slice(0, 7) !== today.slice(0, 7),
    daysSkipped: prev === null ? 0 : dayDiff(prev, today),
    breakdown, notifications, ...makeLedger(draft, breakdown, notifications),
  };
  if (hooksOn) runHooks('rollDay', ctx);
  for (const k of Object.keys(draft.daily.records)) {
    if (!isDayKey(k) || dayDiff(k, today) >= 60) delete draft.daily.records[k];
  }
  draft.clock.day = today;
  if (hooksOn) runHooks('rollDay:after', ctx);
  pushToasts(draft, notifications);
  return { ok: true, save: draft, rolled: true, clockBack: false, notifications, breakdown };
}

/**
 * Whether date-keyed rewards (missions, Daily Challenge tiers, streak ticks, paid ghost links) may be paid:
 * only while the device date equals clock.day (02 §8.1).
 * @param {Object} save
 * @param {string} today
 * @returns {boolean}
 */
export function datedRewardsAllowed(save, today) {
  return isDayKey(today) && save.clock.day === today;
}

// ---------------------------------------------------------------------------------------------------------------
// Tutorial and UI flags (02 §12), ghost link bookkeeping

/**
 * Finish the shakedown: pays 150 coins once and opens League 1.
 * @param {Object} save
 * @returns {{ok:boolean, reason?:'already_done', save:Object, coins:number, notifications:Object[]}}
 */
export function completeTutorial(save) {
  if (save.tutorial.done) return { ok: false, reason: 'already_done', save, coins: 0, notifications: [] };
  const before = new Set(unlockIds(save));
  const draft = clone(save);
  draft.tutorial.done = true;
  draft.tutorial.step = Math.max(draft.tutorial.step, 7);
  const coins = creditCoins(draft, TUTORIAL_REWARD);
  const notifications = [{ type: 'tutorial', coins }];
  for (const id of unlockIds(draft)) if (!before.has(id)) notifications.push({ type: 'unlock', id });
  pushToasts(draft, notifications);
  return { ok: true, save: draft, coins, notifications };
}

/**
 * Skip the shakedown. Allowed only on a save created by a reset or import after the shakedown had been completed
 * before (`tutorial.skippable`, 02 §12). Pays nothing.
 * @param {Object} save
 * @returns {{ok:boolean, reason?:'already_done'|'locked', save:Object}}
 */
export function skipTutorial(save) {
  if (save.tutorial.done) return { ok: false, reason: 'already_done', save };
  if (!save.tutorial.skippable) return { ok: false, reason: 'locked', save };
  const draft = clone(save);
  draft.tutorial.done = true;
  draft.tutorial.step = Math.max(draft.tutorial.step, 7);
  return { ok: true, save: draft };
}

/**
 * Record the furthest tutorial step reached (never decreases).
 * @param {Object} save
 * @param {number} step
 * @returns {Object} new save (the same object if nothing changed)
 */
export function setTutorialStep(save, step) {
  const n = Math.floor(Number(step));
  if (!Number.isFinite(n) || n <= save.tutorial.step) return save;
  const draft = clone(save);
  draft.tutorial.step = n;
  return draft;
}

/**
 * Mark a contextual tip as shown (boost, laneChange, draft, edge, deslot, elimination, tuning ...).
 * @param {Object} save
 * @param {string} tipId
 * @returns {{save:Object, first:boolean}} `first` is true the first time (show the tip then)
 */
export function markTipSeen(save, tipId) {
  if (typeof tipId !== 'string' || !tipId || save.tutorial.tipsSeen.includes(tipId)) return { save, first: false };
  const draft = clone(save);
  draft.tutorial.tipsSeen.push(tipId);
  return { save: draft, first: true };
}

/**
 * Dismiss a "new" badge (`ui.seen`), e.g. 'unlock.ranked', 'car.skitter', 'league.3'.
 * @param {Object} save
 * @param {string} id
 * @returns {Object} new save (the same object if already seen)
 */
export function markSeen(save, id) {
  if (typeof id !== 'string' || !id || save.ui.seen.includes(id)) return save;
  const draft = clone(save);
  draft.ui.seen.push(id);
  return draft;
}

/**
 * Empty `ui.toasts` after the UI has shown them.
 * @param {Object} save
 * @returns {Object} new save (the same object if there were none)
 */
export function clearToasts(save) {
  if (save.ui.toasts.length === 0) return save;
  const draft = clone(save);
  draft.ui.toasts = [];
  return draft;
}

/**
 * Remember a ghost challenge link created on this device (its wins never pay, 02 §6.2.5) and count it.
 * @param {Object} save
 * @param {string} hash stable link hash
 * @returns {Object} new save (the same object if the hash is already known)
 */
export function noteGhostLinkCreated(save, hash) {
  if (typeof hash !== 'string' || !hash || save.ghostLinks.created.includes(hash)) return save;
  const draft = clone(save);
  draft.ghostLinks.created.push(hash);
  if (draft.ghostLinks.created.length > GHOST_LINK_MEMORY) {
    draft.ghostLinks.created = draft.ghostLinks.created.slice(-GHOST_LINK_MEMORY);
  }
  bump(draft.stats, 'ghostLinksCreated');
  return draft;
}

/** Class reference car ids, re-exported for callers that build AI fields from a commit context. */
export const CLASS_REF_CARS = Object.freeze(Object.fromEntries(Object.entries(CLASSES).map(([k, v]) => [k, v.refCar])));
