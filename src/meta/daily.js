// Voltline meta — the Daily Challenge (02 §8.3) and the monthly ranked seasons (02 §8.5).
//
// DAILY CHALLENGE
//   `dailySpec(dayKey)` is the event of a local date, identical on every device: PRNG mulberry32(fnv1a(
//   "voltline-daily-" + dayKey)), draws in this order: 1 trackSeed (u32), 2 class, 3 car, then (ours, after 02's
//   three, so it cannot shift them) 4 raceSeed. The mode follows the weekday. Venue and grip conditions belong to
//   dailyx.js (03 §6.1, its own seed stream): it calls `registerDailyConditions(fn)` and the spec carries
//   `conditions: fn(dayKey)` (null until then).
//   Tier targets need the REF bot's numbers for the loaner on the day's track, which only the device can compute
//   (headless sim). The session passes them to commitResult as `opts.extra.dailyRef = { parLap, parTime,
//   edgeScore, rushCount }` (or as `result.dailyRef`); `dailyTargets` turns them into bronze / silver / gold.
//   Hook `daily.tier` ('commit:rewards', order 40) keeps `daily.records[day]`, pays each tier once per date and
//   marks the commit as a streak day. It leaves `ctx.breakdown.daily` for dailyx.js (points, first try) and the UI.
//   `dailyAttemptStart` counts an attempt when the player presses Start (03 §6.3).
//
// SEASONS
//   Hook `daily.season` ('rollDay', order 10) pays the closing season at the first roll in a new month; hook
//   `daily.seasonStart` ('rollDay:after', order 900) resets the rating and opens the new season; hook
//   `daily.seasonCount` ('commit:rewards', order 900) keeps `ranked.season.races` / `.peakTier` for ranked results.
//   The rating reset is ranked.js's (`registerSeasonReset`); until it registers, 03 §3.6's rule is applied here.

import { registerHook } from './commit.js';
import { registerRepair, clone, isDayKey, dayDiff, fnv1a } from './save.js';
import { mulberry32 } from '../core/prng.js';
import { isUnlocked, economyMultiplier } from './career.js';
import { carsOfClass } from './data/cars.js';
import { SLOTS, CAREER_REVERSE_SLOTS } from './data/career.js';
import { emCoins, SEASON_REWARD } from './data/economy.js';
import { scoreThresholds, tierForScore, lapLimit, lapWithin } from './data/ref.js';
import { effectiveStatsFor, NEUTRAL_TUNE } from './stats.js';
import {
  DAILY_SEED_PREFIX, DAILY_CLASS_WEIGHTS, DAILY_MODE_BY_WEEKDAY, DAILY_WEEKDAYS, DAILY_LEVEL, DAILY_LEAD_SKILL,
  DAILY_SKILL_STEP, DAILY_FIELD, DAILY_LENGTH, DAILY_TA_FACTORS, DAILY_RUSH_TIER_FACTORS, DAILY_TIER_BASE,
  DAILY_MEDAL_NAMES, DAILY_GENERATOR_TIER, SEASON_MIN_RACES, SEASON_PAINTS, SEASON_MONTH_NAMES, SEASON_TIER_NAMES,
} from './data/missions.js';
import { cosmeticDef } from './data/cosmetics.js';
import { qualifyStreak } from './streak.js';

const RACE_MODES = ['RACE', 'ELIM'];
const ALL_DAILY_MODES = ['TA', 'RACE', 'EDGE', 'RUSH', 'ELIM'];
const U32 = 4294967296;

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function whole(x, lo, hi, dflt) {
  const n = Math.floor(Number(x));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

function realDate(dayKey) {
  if (!isDayKey(dayKey)) return null;
  const y = Number(dayKey.slice(0, 4));
  const m = Number(dayKey.slice(5, 7));
  const d = Number(dayKey.slice(8, 10));
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date;
}

// ---------------------------------------------------------------------------------------------------------------
// dailySpec

let conditionsProvider = null;
const SPEC_CACHE = new Map();
const SPEC_CACHE_MAX = 96;

/**
 * Seam for dailyx.js (03 §6.1): the function that returns a date's venue and grip conditions. `dailySpec` puts
 * its result on the spec as `conditions`, untouched.
 * @param {((dayKey:string) => Object|null)|null} fn null removes it
 * @returns {void}
 */
export function registerDailyConditions(fn) {
  conditionsProvider = typeof fn === 'function' ? fn : null;
  SPEC_CACHE.clear();
}

/**
 * Weekday of a day key, Monday first.
 * @param {string} dayKey YYYY-MM-DD (a real calendar date)
 * @returns {number} 0 = Monday .. 6 = Sunday; -1 for an invalid date
 */
export function dailyWeekday(dayKey) {
  const date = realDate(dayKey);
  return date ? (date.getUTCDay() + 6) % 7 : -1;
}

/**
 * The Daily Challenge of a local date (02 §8.3): the same for everyone whose calendar shows that date.
 * The object is frozen and shared; do not mutate it.
 * @param {string} dayKey YYYY-MM-DD
 * @returns {Object|null} null for an invalid date. Fields:
 *   dayKey, context (`daily:<dayKey>`), weekday ('mon'..'sun'), weekdayIndex, mode (TA | RACE | EDGE | RUSH | ELIM),
 *   seed (stream seed), trackSeed (u32, draw 1), classId (draw 2), carId / carName (draw 3), raceSeed (u32, draw 4:
 *   seed for the race's own PRNG so the AI field behaves the same for everyone),
 *   track { kind: 'generated', seed, tier (generator difficulty for the class), fallbackSlotKey (shipped layout to
 *     use if the generator cannot be used; derived from trackSeed, no extra draw) },
 *   loaner { carId, level: 3, tune: neutral, tuningLocked: true, stats (EffectiveStats), look (default look) },
 *   ai { classId, level: 3, skill: 0.82, skillStep: 0.03, assists: false } (null in solo modes),
 *   field { size, sizeTwoLane, playerGrid: 'last' | 'solo' } (see `dailyEventShape`),
 *   length { type: 'laps' | 'timedLaps' | 'seconds', ... } (see `dailyEventShape`),
 *   tiers { metric, lowerIsBetter, ... } (the rule; numbers come from `dailyTargets`),
 *   rewardBase [100, 100, 150] (x EM: `dailyRewards`), rules { attempts: 'unlimited', purse: false, assists: false },
 *   conditions (from dailyx.js, or null)
 */
export function dailySpec(dayKey) {
  if (SPEC_CACHE.has(dayKey)) return SPEC_CACHE.get(dayKey);
  const weekdayIndex = dailyWeekday(dayKey);
  if (weekdayIndex < 0) return null;
  const seed = fnv1a(DAILY_SEED_PREFIX + dayKey);
  const rng = mulberry32(seed);
  const trackSeed = rng.int(U32);                                  // draw 1
  const classId = rng.weighted(DAILY_CLASS_WEIGHTS);               // draw 2
  const car = rng.pick(carsOfClass(classId));                      // draw 3
  const raceSeed = rng.int(U32);                                   // draw 4 (not in 02; after its three)
  const mode = DAILY_MODE_BY_WEEKDAY[weekdayIndex];
  const race = RACE_MODES.includes(mode);

  // Fallback layout (02 §8.3 draw 1, "if no generator ships"): one of the 11 slots, then forward or reverse.
  const slot = SLOTS[trackSeed % SLOTS.length].slot;
  const reversible = CAREER_REVERSE_SLOTS.includes(`${slot}R`);
  const fallbackSlotKey = reversible && ((trackSeed >>> 16) & 1) === 1 ? `${slot}R` : slot;

  let length;
  let tiers;
  if (mode === 'RACE') {
    length = { type: 'laps', laps: null, nominalS: DAILY_LENGTH.raceNominalS, minLaps: DAILY_LENGTH.raceMinLaps,
      maxLaps: DAILY_LENGTH.raceMaxLaps };
  } else if (mode === 'ELIM') {
    length = { type: 'laps', laps: null, rule: 'fieldSize - 1' };
  } else if (mode === 'TA') {
    length = { type: 'timedLaps', laps: DAILY_LENGTH.taLaps };
  } else {
    length = { type: 'seconds', seconds: mode === 'EDGE' ? DAILY_LENGTH.edgeS : DAILY_LENGTH.rushS };
  }
  if (race) tiers = { metric: 'position', lowerIsBetter: true, bronze: 4, bronzeSmallField: 3, silver: 2, gold: 1 };
  else if (mode === 'TA') tiers = { metric: 'lap', lowerIsBetter: true, factors: { ...DAILY_TA_FACTORS }, of: 'parLap' };
  else if (mode === 'EDGE') tiers = { metric: 'score', lowerIsBetter: false, of: 'edgeScore' };
  else tiers = { metric: 'passes', lowerIsBetter: false, factors: { ...DAILY_RUSH_TIER_FACTORS }, of: 'rushCount' };

  // Conditions are an extra: a provider that fails must not take the Daily Challenge down with it.
  let conditions = null;
  if (conditionsProvider) {
    try {
      const c = conditionsProvider(dayKey);
      conditions = c && typeof c === 'object' ? clone(c) : null;
    } catch (e) {
      conditions = null;
    }
  }
  const spec = deepFreeze({
    dayKey, context: `daily:${dayKey}`, weekday: DAILY_WEEKDAYS[weekdayIndex], weekdayIndex, mode,
    seed, trackSeed, classId, carId: car.id, carName: car.name, raceSeed,
    track: { kind: 'generated', seed: trackSeed, tier: DAILY_GENERATOR_TIER[classId], fallbackSlotKey },
    loaner: {
      carId: car.id, level: DAILY_LEVEL, tune: { ...NEUTRAL_TUNE }, tuningLocked: true,
      stats: effectiveStatsFor(car.id, DAILY_LEVEL, NEUTRAL_TUNE), look: { ...car.look },
    },
    ai: race ? { classId, level: DAILY_LEVEL, skill: DAILY_LEAD_SKILL, skillStep: DAILY_SKILL_STEP, assists: false } : null,
    field: race ? { size: DAILY_FIELD.size, sizeTwoLane: DAILY_FIELD.sizeTwoLane, playerGrid: 'last' }
      : { size: 1, sizeTwoLane: 1, playerGrid: 'solo' },
    length, tiers,
    rewardBase: DAILY_TIER_BASE.slice(),
    rules: { attempts: 'unlimited', purse: false, assists: false },
    conditions,
  });
  if (SPEC_CACHE.size >= SPEC_CACHE_MAX) SPEC_CACHE.delete(SPEC_CACHE.keys().next().value);
  SPEC_CACHE.set(dayKey, spec);
  return spec;
}

/**
 * The parts of the Daily that depend on the generated track: field size, grid slot, laps or seconds.
 * RACE: round(100 / PL) laps clamped to 2..8 (needs `parLap`); ELIM: fieldSize - 1 laps; TA: 3 timed laps after
 * the out-lap; EDGE 75 s; RUSH 80 s. Field 6, or 4 on a two-lane track; the player starts last.
 * @param {Object} spec from `dailySpec`
 * @param {{lanes?:number, parLap?:number}} [track] lane count of the day's track and the REF lap of the loaner
 * @returns {{mode:string, fieldSize:number, gridPos:number, laps:(number|null), seconds:(number|null),
 *   pending:boolean}} `pending` is true while a RACE day has no `parLap` yet (laps unknown)
 */
export function dailyEventShape(spec, track = {}) {
  const mode = spec.mode;
  const lanes = Number(track.lanes) > 0 ? Number(track.lanes) : 3;
  const race = RACE_MODES.includes(mode);
  const fieldSize = race ? (lanes <= 2 ? spec.field.sizeTwoLane : spec.field.size) : 1;
  let laps = null;
  let seconds = null;
  let pending = false;
  if (mode === 'RACE') {
    const pl = Number(track.parLap);
    if (pl > 0) {
      laps = Math.min(DAILY_LENGTH.raceMaxLaps, Math.max(DAILY_LENGTH.raceMinLaps, Math.round(DAILY_LENGTH.raceNominalS / pl)));
    } else pending = true;
  } else if (mode === 'ELIM') laps = fieldSize - 1;
  else if (mode === 'TA') laps = DAILY_LENGTH.taLaps;
  else seconds = mode === 'EDGE' ? DAILY_LENGTH.edgeS : DAILY_LENGTH.rushS;
  return { mode, fieldSize, gridPos: fieldSize, laps, seconds, pending };
}

/**
 * Bronze / silver / gold targets of a Daily (02 §8.3) from the REF block of the loaner on the day's track.
 * TA: DAILY_TA_FACTORS (1.08 / 1.05 / 1.03, R2-META-04) x parLap, by `lapLimit` (rounded up to 0.01 s from the top
 * of the REF lap's millisecond). RACE and ELIM: top 4 (top 3 in a field of 4 or fewer) / top 2 / win.
 * EDGE: 0.50 / 0.72 / 0.92 x ref.edgeScore (to 10 points). RUSH: DAILY_RUSH_TIER_FACTORS (0.80 / 0.90 / 1.00,
 * R2-META-04) x ref.rushCount (integers, strictly increasing).
 * @param {Object} spec from `dailySpec`
 * @param {{parLap?:number, edgeScore?:number, rushCount?:number}|null} ref
 * @param {{fieldSize?:number}} [opts] cars on the grid (RACE / ELIM)
 * @returns {{mode:string, metric:'lap'|'position'|'score'|'passes', lowerIsBetter:boolean, bronze:(number|null),
 *   silver:(number|null), gold:(number|null), pending:boolean}} `pending`: the ref value is missing
 */
export function dailyTargets(spec, ref, opts = {}) {
  const mode = spec.mode;
  const out = { mode, metric: spec.tiers.metric, lowerIsBetter: spec.tiers.lowerIsBetter, bronze: null, silver: null,
    gold: null, pending: false };
  if (RACE_MODES.includes(mode)) {
    const field = Number(opts.fieldSize) > 0 ? Number(opts.fieldSize) : spec.field.size;
    out.bronze = field <= 4 ? 3 : 4;
    out.silver = 2;
    out.gold = 1;
    return out;
  }
  if (mode === 'TA') {
    const pl = ref ? Number(ref.parLap) : 0;
    if (!(pl > 0)) { out.pending = true; return out; }
    // as the career medal times: from the top of the REF lap's millisecond, rounded up to 0.01 s (R1-META-02)
    out.bronze = lapLimit(DAILY_TA_FACTORS.bronze, pl);
    out.silver = lapLimit(DAILY_TA_FACTORS.silver, pl);
    out.gold = lapLimit(DAILY_TA_FACTORS.gold, pl);
    return out;
  }
  if (mode === 'RUSH') {
    const n = ref ? Number(ref.rushCount) : 0;
    if (!(n > 0)) { out.pending = true; return out; }
    out.bronze = Math.max(1, Math.round(DAILY_RUSH_TIER_FACTORS.bronze * n));
    out.silver = Math.max(out.bronze + 1, Math.round(DAILY_RUSH_TIER_FACTORS.silver * n));
    out.gold = Math.max(out.silver + 1, Math.round(DAILY_RUSH_TIER_FACTORS.gold * n));
    return out;
  }
  const t = scoreThresholds(mode, ref);
  if (!t) { out.pending = true; return out; }
  out.bronze = t.bronze;
  out.silver = t.silver;
  out.gold = t.gold;
  return out;
}

/**
 * Tier of a result value against Daily targets.
 * @param {Object} targets from `dailyTargets`
 * @param {number} value best lap (s), final position, Edge score or Rush passes
 * @returns {number} 0 none, 1 bronze, 2 silver, 3 gold (0 while the targets are pending)
 */
export function dailyTierOf(targets, value) {
  if (!targets || targets.pending || !(value > 0)) return 0;
  if (!targets.lowerIsBetter) return tierForScore(value, targets);
  // laps: the plain compare of the sim, the HUD and the results screen (R1-META-02); positions are integers
  if (lapWithin(value, targets.gold)) return 3;
  if (lapWithin(value, targets.silver)) return 2;
  if (lapWithin(value, targets.bronze)) return 1;
  return 0;
}

/**
 * The value of a result that a Daily is judged on (stored as `best`).
 * @param {string} mode
 * @param {Object} result sanitised RaceResult
 * @returns {number} TA best lap, RACE / ELIM position, EDGE score, RUSH passes
 */
export function dailyMetric(mode, result) {
  if (mode === 'TA') return Number(result.bestLap) || 0;
  if (mode === 'EDGE') return Number(result.edgeScore) || 0;
  if (mode === 'RUSH') return Number(result.overtakes) || 0;
  return Number(result.position) || 0;
}

/**
 * Tier rewards at an economy multiplier: bronze round10(100 EM), silver +round10(100 EM), gold +round10(150 EM).
 * @param {number} em
 * @returns {Array<{tier:number, name:string, coins:number}>} tiers 1..3
 */
export function dailyRewards(em) {
  return DAILY_TIER_BASE.map((base, i) => ({ tier: i + 1, name: DAILY_MEDAL_NAMES[i + 1], coins: emCoins(base, em) }));
}

/**
 * An empty record for `daily.records[dayKey]` (02 §11.3 plus `bestTime`, `finishes`, `open`).
 * `best`: lap seconds, position, score or passes depending on the mode; `bestTime`: total time of the best RACE /
 * ELIM result (tie-break); `attempts`: started attempts; `finishes`: finished attempts; `open`: an attempt was
 * started with `dailyAttemptStart` and has not been committed yet.
 * @param {string} mode
 * @returns {Object}
 */
export function newDailyRecord(mode) {
  return { mode, best: 0, bestTime: 0, tier: 0, paidTier: 0, attempts: 0, finishes: 0, open: false };
}

function touchRecord(draft, day, mode) {
  const records = draft.daily.records;
  const rec = { ...newDailyRecord(mode), ...(records[day] && typeof records[day] === 'object' ? records[day] : {}) };
  rec.mode = mode;
  records[day] = rec;
  return rec;
}

/**
 * Count a Daily Challenge attempt at the moment the player presses Start (03 §6.3), so that a restart or a quit
 * still counts. Write the returned save before creating the race. Pure.
 * @param {Object} save
 * @param {string} today device day key; must equal `clock.day` (roll the day first)
 * @returns {{ok:true, save:Object, attempt:number, record:Object}
 *   |{ok:false, reason:'invalid'|'locked'|'stale'|'clock_back'}}
 */
export function dailyAttemptStart(save, today) {
  const spec = dailySpec(today);
  if (!spec) return { ok: false, reason: 'invalid' };
  if (!isUnlocked(save, 'dailyChallenge')) return { ok: false, reason: 'locked' };
  if (save.clock.day !== today) return { ok: false, reason: save.clock.day !== null && today < save.clock.day ? 'clock_back' : 'stale' };
  const draft = clone(save);
  const rec = touchRecord(draft, today, spec.mode);
  rec.attempts += 1;
  rec.open = true;
  return { ok: true, save: draft, attempt: rec.attempts, record: { ...rec } };
}

function betterResult(mode, value, totalTime, tier, rec) {
  if (rec.finishes <= 1) return true; // first finished attempt (finishes was just incremented)
  if (tier !== rec.tier) return tier > rec.tier;
  if (mode === 'TA') return value > 0 && (!(rec.best > 0) || value < rec.best);
  if (RACE_MODES.includes(mode)) {
    if (value !== rec.best) return value < rec.best || !(rec.best > 0);
    return totalTime > 0 && (!(rec.bestTime > 0) || totalTime < rec.bestTime);
  }
  return value > rec.best;
}

registerHook('commit:rewards', (ctx) => {
  if (ctx.kind !== 'daily') return;
  const day = ctx.context.day;
  const r = ctx.result;
  const spec = dailySpec(day);
  const summary = {
    day, mode: spec ? spec.mode : r.mode, tier: 0, bestTier: 0, improved: false, newTiers: [], coins: 0, attempt: 0,
    firstFinish: false, metric: 0, targets: null, refMissing: false, skipped: null,
  };
  ctx.breakdown.daily = summary;
  if (!spec) { summary.skipped = 'bad_day'; return; }
  if (!ctx.dated || !isDayKey(ctx.today)) { summary.skipped = 'clock_back'; return; }
  // Today's challenge, or yesterday's finished after midnight. Anything else is not a live Daily: no record, no pay.
  const age = dayDiff(day, ctx.today);
  if (age < 0 || age > 1) { summary.skipped = 'stale'; return; }

  const mode = spec.mode;
  const ref = (ctx.extra && ctx.extra.dailyRef) || r.dailyRef || null;
  const targets = dailyTargets(spec, ref, { fieldSize: r.fieldSize });
  const value = dailyMetric(mode, r);
  let tier;
  if (targets.pending) {
    // No REF block reached us: fall back to the mode controller's own medal (02 §1.5), capped at gold.
    tier = Math.min(3, Math.floor(Number(r.medal) || 0));
    summary.refMissing = true;
  } else if (RACE_MODES.includes(mode) && r.fieldSize < 2) {
    tier = 0; // a "race" without opponents cannot place
  } else {
    tier = dailyTierOf(targets, value);
  }

  const draft = ctx.save;
  const rec = touchRecord(draft, day, mode);
  if (rec.open) rec.open = false; else rec.attempts += 1;
  rec.finishes += 1;
  const first = rec.finishes === 1;
  const improved = betterResult(mode, value, r.totalTime, tier, rec);
  if (improved) {
    rec.best = value;
    rec.bestTime = RACE_MODES.includes(mode) ? r.totalTime : 0;
  }
  if (tier > rec.tier) rec.tier = tier;
  for (let t = rec.paidTier + 1; t <= rec.tier; t++) {
    const coins = ctx.pay('dailyTierCoins', emCoins(DAILY_TIER_BASE[t - 1], ctx.em));
    summary.newTiers.push(t);
    summary.coins += coins;
    ctx.notify({ type: 'dailyTier', day, tier: t, name: DAILY_MEDAL_NAMES[t], coins });
    if (t === 3) draft.daily.goldTotal = (Number(draft.daily.goldTotal) || 0) + 1;
  }
  rec.paidTier = Math.max(rec.paidTier, rec.tier);
  if (first) draft.daily.completedTotal = (Number(draft.daily.completedTotal) || 0) + 1;
  // The first finished attempt of the day ticks the streak, whatever the result (the tick is once per day anyway).
  qualifyStreak(ctx, 'daily');

  summary.tier = tier;
  summary.bestTier = rec.tier;
  summary.improved = improved;
  summary.attempt = rec.attempts;
  summary.firstFinish = first;
  summary.metric = value;
  summary.targets = targets;
}, { id: 'daily.tier', order: 40 });

/**
 * The Daily Challenge card (02 §8.3). Pure; changes nothing.
 * @param {Object} save
 * @param {string} today device day key
 * @returns {{unlocked:boolean, day:string, spec:(Object|null), record:(Object|null), attempts:number,
 *   finished:boolean, tier:number, tierName:string, best:number, rewards:Array<{tier:number, name:string,
 *   coins:number, paid:boolean}>, coinsLeft:number, streakPending:boolean, clockBack:boolean, canStart:boolean,
 *   completedTotal:number, goldTotal:number}} `streakPending`: finishing it now would tick the streak;
 *   `clockBack`: the device date is behind `clock.day`, so nothing dated is paid
 */
export function dailyView(save, today) {
  const spec = dailySpec(today);
  const unlocked = isUnlocked(save, 'dailyChallenge');
  const rec = spec && save.daily.records[today] && typeof save.daily.records[today] === 'object'
    ? { ...newDailyRecord(spec.mode), ...save.daily.records[today] } : null;
  const clockBack = save.clock.day !== null && isDayKey(today) && today < save.clock.day;
  const paidTier = rec ? rec.paidTier : 0;
  const rewards = dailyRewards(economyMultiplier(save)).map((x) => ({ ...x, paid: x.tier <= paidTier }));
  return {
    unlocked, day: today, spec, record: rec,
    attempts: rec ? rec.attempts : 0, finished: !!rec && rec.finishes > 0,
    tier: rec ? rec.tier : 0, tierName: DAILY_MEDAL_NAMES[rec ? rec.tier : 0], best: rec ? rec.best : 0,
    rewards, coinsLeft: rewards.reduce((n, x) => n + (x.paid ? 0 : x.coins), 0),
    streakPending: unlocked && !clockBack && isUnlocked(save, 'streak') && save.streak.lastDay !== today,
    clockBack, canStart: unlocked && !!spec,
    completedTotal: save.daily.completedTotal, goldTotal: save.daily.goldTotal,
  };
}

/**
 * Stored Daily records, newest first, for a calendar view (the last 60 days are kept).
 * @param {Object} save
 * @returns {Array<Object>} `{ day, weekday, mode, best, bestTime, tier, tierName, paidTier, attempts, finishes }`
 *   plus whatever dailyx.js added to the record (points, first, conditions)
 */
export function dailyHistory(save) {
  return Object.keys(save.daily.records).filter((k) => isDayKey(k)).sort().reverse().map((day) => {
    const rec = save.daily.records[day] || {};
    const wd = dailyWeekday(day);
    const tier = whole(rec.tier, 0, 3, 0);
    return { ...newDailyRecord(rec.mode || null), ...rec, day, weekday: wd >= 0 ? DAILY_WEEKDAYS[wd] : null, tier,
      tierName: DAILY_MEDAL_NAMES[tier] };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Seasons (02 §8.5)

// SHIM(ranked): tier floors of 03 §3.2, used only by the built-in season reset below until ranked.js registers
// its own with `registerSeasonReset`.
const SEASON_TIER_FLOORS = [1100, 1250, 1400, 1550, 1700];
const SEASON_RESET_ANCHOR = 1100;
const SEASON_RESET_KEEP = 0.75;

let seasonReset = null;

/**
 * Seam for ranked.js: the season reset of the rating (02 §8.5 step 2, 03 §3.6). Called once at the first roll in
 * a new month, after the closing season was paid and before the new season starts.
 * @param {((draft:Object, info:{closing:Object, today:string}) => (Object|void))|null} fn mutates the draft save's
 *   `ranked`, or returns a save whose `ranked` replaces it (so the pure `rankedSeasonReset(save)` fits as is).
 *   null restores the built-in rule
 * @returns {void}
 */
export function registerSeasonReset(fn) {
  seasonReset = typeof fn === 'function' ? fn : null;
}

/**
 * The built-in season reset, 03 §3.6: R stays below 1100, otherwise R = 1100 + round(0.75 x (R - 1100)); the tier
 * follows the plain thresholds; `seedRaces = 2`, `h2h = {}`. Mutates the `ranked` object.  SHIM(ranked)
 * @param {Object} ranked `save.ranked`
 * @returns {Object} the same object
 */
export function defaultSeasonReset(ranked) {
  const r = Number(ranked.rating);
  if (Number.isFinite(r) && r >= SEASON_RESET_ANCHOR) {
    ranked.rating = SEASON_RESET_ANCHOR + Math.round(SEASON_RESET_KEEP * (r - SEASON_RESET_ANCHOR));
  }
  let tier = 0;
  for (const floor of SEASON_TIER_FLOORS) if (ranked.rating >= floor) tier++;
  ranked.tier = tier;
  ranked.seedRaces = 2;
  ranked.h2h = {};
  return ranked;
}

/**
 * Season id of a day key.
 * @param {string} dayKey YYYY-MM-DD
 * @returns {string} YYYY-MM
 */
export function seasonIdOf(dayKey) {
  return String(dayKey).slice(0, 7);
}

function validSeasonId(id) {
  return typeof id === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(id);
}

/**
 * The paint granted for settling a season of that month (the same month's paint returns every year).
 * @param {string} seasonId YYYY-MM
 * @returns {string|null} cosmetic id
 */
export function seasonPaint(seasonId) {
  return validSeasonId(seasonId) ? SEASON_PAINTS[Number(seasonId.slice(5, 7)) - 1] : null;
}

// Step 1 of 02 §8.5, at the first roll in a new month: pay the stored (closing) season. Read from `ctx.before`
// so that the order relative to ranked.js's own hooks does not matter. Skipped months settle nothing more.
registerHook('rollDay', (ctx) => {
  const now = seasonIdOf(ctx.today);
  const closing = ctx.before.ranked.season;
  if (!closing || !validSeasonId(closing.id) || closing.id >= now) return;
  const rk = ctx.save.ranked;
  const races = whole(closing.races, 0, Number.MAX_SAFE_INTEGER, 0);
  const peakTier = whole(closing.peakTier, 0, 5, 0);
  let coins = 0;
  let paint = null;
  let paintGranted = false;
  const counted = races >= SEASON_MIN_RACES;
  if (counted) {
    coins = ctx.pay('seasonCoins', SEASON_REWARD[peakTier]);
    paint = seasonPaint(closing.id);
    paintGranted = ctx.grant(paint, 'season');
    rk.seasonsPlayed = whole(rk.seasonsPlayed, 0, Number.MAX_SAFE_INTEGER, 0) + 1;
  }
  ctx.seasonClosing = {
    id: closing.id, races, peakTier, counted, coins, paint, paintGranted,
    ratingBefore: ctx.before.ranked.rating, tierBefore: ctx.before.ranked.tier,
  };
}, { id: 'daily.season', order: 10 });

// Steps 2 and 3: reset the rating (unless ranked.js already did in its own hook), then open the new season.
registerHook('rollDay:after', (ctx) => {
  const now = seasonIdOf(ctx.today);
  const closing = ctx.seasonClosing;
  if (!closing) {
    const s = ctx.save.ranked.season;
    if (!validSeasonId(s.id)) s.id = now; // first roll ever: the running season gets its id
    return;
  }
  if (seasonReset) {
    const out = seasonReset(ctx.save, { closing: { ...closing }, today: ctx.today });
    if (out && typeof out === 'object' && out !== ctx.save && out.ranked && typeof out.ranked === 'object') {
      ctx.save.ranked = clone(out.ranked);
    }
  } else if (ctx.save.ranked.rating === closing.ratingBefore) {
    defaultSeasonReset(ctx.save.ranked);
  }
  const rk = ctx.save.ranked;
  rk.season = { ...(rk.season && typeof rk.season === 'object' ? rk.season : {}), id: now, races: 0,
    peakTier: whole(rk.tier, 0, 5, 0) };
  const summary = {
    id: closing.id, races: closing.races, peakTier: closing.peakTier, tierName: SEASON_TIER_NAMES[closing.peakTier],
    counted: closing.counted, coins: closing.coins, paint: closing.paint, paintGranted: closing.paintGranted,
    ratingBefore: closing.ratingBefore, ratingAfter: rk.rating, tierAfter: rk.tier, next: now,
  };
  ctx.breakdown.season = summary;
  // A season in which no ranked race was driven closes silently (no toast for players who never play Ranked).
  if (closing.races > 0) ctx.notify({ type: 'season', ...summary });
}, { id: 'daily.seasonStart', order: 900 });

// A ranked result counts once for the running season, whoever adds it: if ranked.js already did, nothing is added.
registerHook('commit:rewards', (ctx) => {
  if (ctx.kind !== 'ranked') return;
  const rk = ctx.save.ranked;
  const s = rk.season;
  const b = ctx.before.ranked.season;
  if (!validSeasonId(s.id) && isDayKey(ctx.today)) s.id = seasonIdOf(ctx.today);
  const had = b && b.id === s.id ? whole(b.races, 0, Number.MAX_SAFE_INTEGER, 0) : 0;
  if (whole(s.races, 0, Number.MAX_SAFE_INTEGER, 0) <= had) s.races = had + 1;
  const tier = whole(rk.tier, 0, 5, 0);
  if (!(s.peakTier >= tier)) s.peakTier = tier;
}, { id: 'daily.seasonCount', order: 900 });

/**
 * The running ranked season (02 §8.5), for the ranked screen. Pure.
 * @param {Object} save
 * @param {string|null} [today] device day key (default `clock.day`)
 * @returns {{unlocked:boolean, id:(string|null), current:boolean, year:(number|null), month:(number|null),
 *   monthName:(string|null), races:number, minRaces:number, racesNeeded:number, qualifies:boolean, peakTier:number,
 *   tierName:string, reward:number, paint:{id:string, name:string, owned:boolean}|null, seasonsPlayed:number,
 *   daysLeft:(number|null)}} `current` is false when the stored season is not this month's (a roll is pending);
 *   `reward` is what the season pays at its peak tier so far, once it has 5 races; `daysLeft` counts the days
 *   after today until the month ends
 */
export function seasonView(save, today = null) {
  const rk = save.ranked;
  const s = rk.season || {};
  const day = isDayKey(today) ? today : save.clock.day;
  const id = validSeasonId(s.id) ? s.id : null;
  const races = whole(s.races, 0, Number.MAX_SAFE_INTEGER, 0);
  const peakTier = whole(s.peakTier, 0, 5, 0);
  const paintId = id ? seasonPaint(id) : null;
  const paintDef = paintId ? cosmeticDef(paintId) : null;
  let daysLeft = null;
  const date = realDate(day);
  if (date) {
    const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
    daysLeft = end.getUTCDate() - date.getUTCDate();
  }
  return {
    unlocked: isUnlocked(save, 'ranked'), id, current: id !== null && isDayKey(day) && id === seasonIdOf(day),
    year: id ? Number(id.slice(0, 4)) : null, month: id ? Number(id.slice(5, 7)) : null,
    monthName: id ? SEASON_MONTH_NAMES[Number(id.slice(5, 7)) - 1] : null,
    races, minRaces: SEASON_MIN_RACES, racesNeeded: Math.max(0, SEASON_MIN_RACES - races),
    qualifies: races >= SEASON_MIN_RACES, peakTier, tierName: SEASON_TIER_NAMES[peakTier],
    reward: SEASON_REWARD[peakTier],
    paint: paintId ? { id: paintId, name: paintDef ? paintDef.name : paintId, owned: save.cosmetics.owned.includes(paintId) } : null,
    seasonsPlayed: whole(rk.seasonsPlayed, 0, Number.MAX_SAFE_INTEGER, 0), daysLeft,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Repair (02 §11.4)

registerRepair((save, fixes) => {
  const d = save.daily;
  if (!d.records || typeof d.records !== 'object' || Array.isArray(d.records)) { d.records = {}; fixes.push('daily.records reset'); }
  for (const key of Object.keys(d.records)) {
    const rec = d.records[key];
    if (!realDate(key) || !rec || typeof rec !== 'object' || Array.isArray(rec)) {
      delete d.records[key];
      fixes.push(`daily.records.${key} dropped`);
      continue;
    }
    const before = JSON.stringify(rec);
    if (rec.mode !== undefined && rec.mode !== null && !ALL_DAILY_MODES.includes(rec.mode)) rec.mode = dailySpec(key).mode;
    for (const k of ['best', 'bestTime']) {
      if (rec[k] !== undefined && !(typeof rec[k] === 'number' && Number.isFinite(rec[k]) && rec[k] >= 0)) rec[k] = 0;
    }
    for (const k of ['tier', 'paidTier']) if (rec[k] !== undefined) rec[k] = whole(rec[k], 0, 3, 0);
    for (const k of ['attempts', 'finishes']) if (rec[k] !== undefined) rec[k] = whole(rec[k], 0, Number.MAX_SAFE_INTEGER, 0);
    if (rec.open !== undefined && typeof rec.open !== 'boolean') rec.open = false;
    if (JSON.stringify(rec) !== before) fixes.push(`daily.records.${key} repaired`);
    // Records written before `finishes` existed: a record with a result was finished at least once.
    if (rec.finishes === undefined) rec.finishes = (rec.tier > 0 || rec.best > 0 || rec.paidTier > 0) ? 1 : 0;
  }
  for (const k of ['completedTotal', 'goldTotal']) {
    const v = whole(d[k], 0, Number.MAX_SAFE_INTEGER, 0);
    if (v !== d[k]) { d[k] = v; fixes.push(`daily.${k} repaired`); }
  }
  const rk = save.ranked;
  const sp = whole(rk.seasonsPlayed, 0, Number.MAX_SAFE_INTEGER, 0);
  if (sp !== rk.seasonsPlayed) { rk.seasonsPlayed = sp; fixes.push('ranked.seasonsPlayed repaired'); }
  if (!rk.season || typeof rk.season !== 'object' || Array.isArray(rk.season)) {
    rk.season = { id: null, races: 0, peakTier: 0 };
    fixes.push('ranked.season reset');
  }
  const s = rk.season;
  const seasonBefore = JSON.stringify(s);
  if (s.id !== null && !validSeasonId(s.id)) s.id = null;
  s.races = whole(s.races, 0, Number.MAX_SAFE_INTEGER, 0);
  s.peakTier = whole(s.peakTier, 0, 5, 0);
  if (JSON.stringify(s) !== seasonBefore) fixes.push('ranked.season repaired');
});
