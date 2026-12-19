// Voltline meta — the ranked ladder (03-competitive.md §3): rating maths, K schedule, tiers and divisions with the
// demotion buffer, the rated drivers, the deterministic race card, apply / forfeit / no contest, the monthly
// soft reset and the standings. No DOM; pure functions of the save (nothing here writes storage or bumps `rev`).
//
// SPLIT WITH THE CORE (docs/status/meta-core.md): commitResult pays the ranked purse (from `result.nominalS`, at
// the tier the save had before the commit) and the promotion coins (whenever `ranked.peakTier > promoPaid`). This
// module only moves rating, tier, peakTier and the ladder's own counters. Never pay coins here.
//
// FLOW (3.4), for the mode controller:
//   card = rankedCard(save, today, carId)                 the next race; same save → same card, no reroll
//   localStorage[RANKED_PENDING_KEY] = JSON(rankedPending(card))          when Start is pressed
//   … set `go: true` on that key at GO …
//   commitResult(save, { context: 'ranked', nominalS: card.nominalS, … }, { today, extra: { ranked: pending } })
//       with `pending.ahead` = ids of the opponents that finished ahead of the player (or `pending.order` = every
//       car id in finishing order). The hook `ranked.apply` calls the same code as `rankedApply` and leaves its
//       summary in `breakdown.ranked`. Without `extra.ranked` the hook rebuilds the card from the save.
//   pause menu "Forfeit": rankedForfeit(save, pending)     (no result, no coins); then delete the key
//   on boot with a key: rankedResume(save, pending, today)  → 'discard' | 'no_contest' | 'forfeit'
//
// DURING PLACEMENT (ranked races 1–5) the stored tier stays 0 and is revealed by the fifth race, so the purse
// multiplier and the promotion coins cannot give the tier away early (3.2, 3.5).

import { registerHook } from './commit.js';
import { registerSaveDefaults, registerRepair, clone, fnv1a, isDayKey } from './save.js';
import { registerSeasonReset, seasonIdOf } from './daily.js';
import { isUnlocked, leagueUnlocked } from './career.js';
import { carDef, CLASSES } from './data/cars.js';
import { SLOTS, slotTrack } from './data/career.js';
import { refLaps } from './data/ref.js';
import { effectiveStats, effectiveStatsFor, levelArray, lapLevel, NEUTRAL_TUNE } from './stats.js';
import { mulberry32 } from '../core/prng.js';
import { generateTrackDef, compileTrack, statsFromEffective } from '../core/index.js';
import { ROSTER, RIVAL_IDS, getDriver, refLap } from '../core/ai/index.js';

// ---------------------------------------------------------------------------------------------------------------
// Constants (03 §10)

export const RANKED_START = 1000;
export const RANKED_FLOOR = 600;
/** K by phase: placement (races 1–5), settling (6–20), established, and the first two races of a new season. */
export const RANKED_K = Object.freeze({ placement: 80, settling: 40, established: 24, seeding: 48 });
export const RANKED_PLACEMENT_RACES = 5;
export const RANKED_SETTLING_RACES = 20;
export const RANKED_SEED_RACES = 2;
/** Rating at which tiers 1..5 begin. */
export const RANKED_TIER_FLOORS = Object.freeze([1100, 1250, 1400, 1550, 1700]);
export const RANKED_TIER_BUFFER = 30;
export const RANKED_TIER_NAMES = Object.freeze(['Spark', 'Current', 'Surge', 'Arc', 'Storm', 'Volt']);
/** Division names by index 0..2 (lowest first). */
export const RANKED_DIVISION_NAMES = Object.freeze(['III', 'II', 'I']);
/** AI skill at the floor of each tier (3.2), for display. */
export const RANKED_TIER_SKILL = Object.freeze([0.45, 0.66, 0.76, 0.85, 0.94, 1.04]);
/** Generator complexity by player tier (3.4). */
export const RANKED_GENERATOR_TIER = Object.freeze([2, 4, 5, 6, 8, 10]);
/** The five venues a generated ranked track can use. */
export const RANKED_VENUES = Object.freeze(['workshop', 'arcade', 'rooftop', 'canyon', 'icecave']);
export const RANKED_RESET_ANCHOR = 1100;
export const RANKED_RESET_KEEP = 0.75;
/** localStorage key of the pending race (3.4); never part of the save. */
export const RANKED_PENDING_KEY = 'voltline.ranked.pending';
/** Tracks remembered in `ranked.recent` (a layout is not repeated while it is in there). */
export const RANKED_RECENT = 2;
export const RANKED_NEMESIS_MIN = 3;
/** Id of the player's row in standings and finishing orders. */
export const RANKED_PLAYER_ID = 'player';

const U32 = 4294967296;

function whole(x, lo, hi, dflt) {
  const n = Math.round(Number(x));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

// ---------------------------------------------------------------------------------------------------------------
// Rating maths (3.1)

/**
 * Expected score against one opponent: 1 / (1 + 10^((Rj − R) / 400)).
 * @param {number} R the player's rating
 * @param {number} Rj the opponent's rating
 * @returns {number} 0..1
 */
export function expectedScore(R, Rj) {
  return 1 / (1 + Math.pow(10, (Rj - R) / 400));
}

/**
 * Rating change for one race.
 * @param {number} R the player's rating
 * @param {number[]} opponents their ratings (N = 5; 3 on a two-lane track)
 * @param {number} S opponents the player finished ahead of, 0..N
 * @param {number} K
 * @returns {number} integer in −K..+K; a win is at least +1, last place at most −1
 */
export function ratingDelta(R, opponents, S, K) {
  const N = opponents.length;
  if (N === 0) return 0;
  let E = 0;
  for (const r of opponents) E += expectedScore(R, r);
  let d = Math.round((K * (S - E)) / (N / 2));
  if (d > K) d = K;
  if (d < -K) d = -K;
  if (S >= N && d < 1) d = 1;
  if (S <= 0 && d > -1) d = -1;
  return d === 0 ? 0 : d;                                    // no negative zero
}

/**
 * The rating change for every finishing position, P1 first (the table on the race card).
 * @param {number} R
 * @param {number[]} opponents
 * @param {number} K
 * @returns {number[]} N + 1 entries
 */
export function deltaByPosition(R, opponents, K) {
  const N = opponents.length;
  const out = [];
  for (let pos = 1; pos <= N + 1; pos++) out.push(ratingDelta(R, opponents, N - (pos - 1), K));
  return out;
}

/**
 * K for the player's next ranked race (3.1): 80 for races 1–5 ever, 40 for 6–20, then 24; 48 for the first two
 * races of a new season where that is more.
 * @param {{races?:number, seedRaces?:number}} ranked `save.ranked`
 * @returns {number}
 */
export function rankedK(ranked) {
  const n = whole(ranked && ranked.races, 0, Number.MAX_SAFE_INTEGER, 0) + 1;
  const k = n <= RANKED_PLACEMENT_RACES ? RANKED_K.placement : (n <= RANKED_SETTLING_RACES ? RANKED_K.settling : RANKED_K.established);
  return ranked && ranked.seedRaces > 0 && k < RANKED_K.seeding ? RANKED_K.seeding : k;
}

// ---------------------------------------------------------------------------------------------------------------
// Tiers and divisions (3.2)

/**
 * Tier of a rating. With `currentTier` the demotion buffer applies: promotion when R reaches the next floor,
 * demotion only when R is more than 30 below the floor of the stored tier.
 * @param {number} R
 * @param {number} [currentTier] the stored tier; omit for the plain thresholds
 * @returns {number} 0..5
 */
export function tierOf(R, currentTier) {
  let plain = 0;
  for (const floor of RANKED_TIER_FLOORS) if (R >= floor) plain++;
  if (currentTier === undefined || currentTier === null) return plain;
  let tier = whole(currentTier, 0, 5, 0);
  if (plain > tier) return plain;
  while (tier > 0 && R < RANKED_TIER_FLOORS[tier - 1] - RANKED_TIER_BUFFER) tier--;
  return tier;
}

/**
 * Division inside a tier: 0 = III, 1 = II, 2 = I. Divisions have no buffer; a rating inside the demotion buffer
 * of the stored tier shows that tier's division III.
 * @param {number} R
 * @param {number} [tier] the stored tier (default: the plain tier of R)
 * @returns {number|null} 0..2, or null in Volt (which shows the rating and the standings rank instead)
 */
export function divisionOf(R, tier) {
  const t = tier === undefined || tier === null ? tierOf(R) : whole(tier, 0, 5, 0);
  if (t >= 5) return null;
  const base = t === 0 ? 1000 : RANKED_TIER_FLOORS[t - 1] + 50;      // start of division II
  if (R < base) return 0;
  return R < base + 50 ? 1 : 2;
}

/**
 * The rung of the ladder (15 divisions plus Volt) and the distance to the next one.
 * @param {number} R
 * @param {number} [tier] the stored tier
 * @returns {{rung:number, tier:number, division:(number|null), label:string, next:({rating:number, toGo:number,
 *   label:string}|null)}} rung 0 (Spark III) .. 15 (Volt); `next` is null in Volt
 */
export function rungOf(R, tier) {
  const t = tier === undefined || tier === null ? tierOf(R) : whole(tier, 0, 5, 0);
  const div = divisionOf(R, t);
  const label = div === null ? RANKED_TIER_NAMES[t] : `${RANKED_TIER_NAMES[t]} ${RANKED_DIVISION_NAMES[div]}`;
  if (div === null) return { rung: 15, tier: t, division: null, label, next: null };
  const floorOfTier = t === 0 ? 950 : RANKED_TIER_FLOORS[t - 1];
  const nextRating = div === 2 ? RANKED_TIER_FLOORS[t] : floorOfTier + 50 * (div + 1);
  const nextLabel = div === 2
    ? (t + 1 >= 5 ? RANKED_TIER_NAMES[5] : `${RANKED_TIER_NAMES[t + 1]} ${RANKED_DIVISION_NAMES[0]}`)
    : `${RANKED_TIER_NAMES[t]} ${RANKED_DIVISION_NAMES[div + 1]}`;
  return {
    rung: t * 3 + div, tier: t, division: div, label,
    next: { rating: nextRating, toGo: Math.max(0, nextRating - R), label: nextLabel },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Rated drivers (3.3). Stateless: nothing about AI ratings is saved.

/**
 * Today's rating of a roster driver: base + season form (±40; rivals ±20) + day form (±12).
 * @param {string} driverId
 * @param {string} dayKey YYYY-MM-DD (use `clock.day`)
 * @returns {number} integer; 0 for an unknown driver
 */
export function driverRating(driverId, dayKey) {
  const d = getDriver(driverId);
  if (!d) return 0;
  const seasonId = seasonIdOf(dayKey);
  const rival = RIVAL_IDS.indexOf(d.id) >= 0;
  const formSeason = rival ? (fnv1a(`form:${seasonId}:${d.id}`) % 41) - 20 : (fnv1a(`form:${seasonId}:${d.id}`) % 81) - 40;
  const formDay = (fnv1a(`day:${dayKey}:${d.id}`) % 25) - 12;
  return d.rating + formSeason + formDay;
}

/**
 * AI skill of a rating: 16 rating points per 0.01 skill, 1000 = 0.60, clamped to 0.45..1.10.
 * @param {number} rating
 * @returns {number}
 */
export function skillOfRating(rating) {
  const s = 0.60 + (rating - 1000) / 1600;
  return Math.min(1.10, Math.max(0.45, Math.round(s * 10000) / 10000));
}

/**
 * The 24 rated drivers as they stand on a day, best first.
 * @param {string} dayKey
 * @returns {Array<{id:string, name:string, rating:number, skill:number, base:number, isRival:boolean, hue:number}>}
 */
export function ratedDrivers(dayKey) {
  const out = ROSTER.map((d, order) => {
    const rating = driverRating(d.id, dayKey);
    return { id: d.id, name: d.name, rating, skill: skillOfRating(rating), base: d.rating, isRival: RIVAL_IDS.indexOf(d.id) >= 0,
      hue: d.hue, order };
  });
  out.sort((a, b) => b.rating - a.rating || a.order - b.order);
  return out.map(({ order, ...row }) => row);
}

// ---------------------------------------------------------------------------------------------------------------
// The race card (3.4)

const parCache = new Map();
const PAR_CACHE_MAX = 24;
const trackCache = new Map();
const TRACK_CACHE_MAX = 6;

function rememberIn(map, max, key, value) {
  if (map.size >= max) map.delete(map.keys().next().value);
  map.set(key, value);
  return value;
}

function lerpLap(laps, level) {
  if (level <= 3) return laps.PL0 + ((laps.PL3 - laps.PL0) * level) / 3;
  return laps.PL3 + ((laps.PL6 - laps.PL3) * (level - 3)) / 3;
}

function generatedTrack(seed, tier, vTopRef, venue) {
  const key = `${seed}:${tier}:${Math.round(vTopRef * 100)}:${venue}`;
  if (trackCache.has(key)) return trackCache.get(key);
  const def = generateTrackDef({ seed, tier, vTopRef });
  def.venue = venue;
  def.trackGrip = 1;
  return rememberIn(trackCache, TRACK_CACHE_MAX, key, compileTrack(def));
}

/**
 * Head-to-head record and nemesis of the running season (3.7).
 * @param {Object} save
 * @returns {{id:string, name:string, ahead:number, behind:number}|null} the driver who has finished ahead of the
 *   player most often (at least 3 times) while the player's balance against them is negative
 */
export function nemesisOf(save) {
  const h2h = save.ranked.h2h || {};
  let best = null;
  for (const d of ROSTER) {
    const rec = h2h[d.id];
    if (!Array.isArray(rec)) continue;
    const ahead = whole(rec[0], 0, Number.MAX_SAFE_INTEGER, 0);
    const behind = whole(rec[1], 0, Number.MAX_SAFE_INTEGER, 0);
    if (behind < RANKED_NEMESIS_MIN || behind <= ahead) continue;
    if (!best || behind > best.behind) best = { id: d.id, name: d.name, ahead, behind };
  }
  return best;
}

/**
 * The player's next ranked race (3.4). A pure function of the save, the date and the car: no reroll, and coming
 * back to the card shows the same race. Changing the car changes the opponents' cars and, on a generated
 * track, its length; never the seed, the drivers or the layout.
 *
 * @param {Object} save
 * @param {string} today device day key (the day form of the AI ratings; default `clock.day`)
 * @param {string} [carId] an owned car (default `garage.current`)
 * @param {{parLap?:number, format?:boolean}} [opts] parLap: REF flying lap of the class reference car at the AI
 *   levels on this track, if the caller already has it; otherwise a shipped layout reads the stored REF laps at the
 *   build's lap-equivalent level (`lapLevel`) and a
 *   generated track is driven once headless (40–350 ms on a desktop, cached). format: false skips that (laps and
 *   nominalS are then placeholders)
 * @returns {{ok:false, reason:'locked'|'invalid_car'|'no_track'} | {ok:true, n:number, seed:number,
 *   raceSeed:number, rating:number, K:number, placement:{done:boolean, race:number, of:number},
 *   carId:string, classId:string, aiLevels:number[], aiLevel:number,
 *   track:{kind:'layout'|'generated', key:string, name:(string|null), slotKey:(string|null), id:(string|null),
 *     reverse:boolean, mirror:boolean, venue:string, lanes:number, spec:Object,
 *     gen:({seed:number, tier:number, vTopRef:number, venue:string, trackGrip:number}|null)},
 *   parLap:number, laps:number, nominalS:number, fieldSize:number,
 *   opponents:Array<{id:string, name:string, r:number, skill:number, carId:string, levels:number[], tier:number,
 *     division:(number|null), isRival:boolean, nemesis:boolean, hue:number, e:number, gridSlot:number}>,
 *     (`e`: the player's expected score against that driver, 0..1)
 *   grid:string[], playerGrid:number, deltaByPos:number[], expected:number}}
 *   `track.spec` is what `RaceConfig.track` takes ({ id, reverse, mirror } or { def }); `grid` lists car ids by
 *   slot (pole first, RANKED_PLAYER_ID for the player); `playerGrid` is 1-based; `opponents` are best first.
 *   `aiLevels`: the six levels (UPGRADE_TRACKS order) every AI car drives, a copy of the player's car (R2-META-01);
 *   `aiLevel`: the uniform level whose REF lap that build matches (`lapLevel`, to 0.01), for the lap count only
 */
export function rankedCard(save, today, carId, opts = {}) {
  if (!isUnlocked(save, 'ranked')) return { ok: false, reason: 'locked' };
  const car = carDef(carId || save.garage.current);
  if (!car || !save.garage.cars[car.id]) return { ok: false, reason: 'invalid_car' };
  const rk = save.ranked;
  const day = isDayKey(today) ? today : (save.clock.day || '2026-01-01');
  const R = whole(rk.rating, RANKED_FLOOR, 99999, RANKED_START);
  const n = whole(rk.races, 0, Number.MAX_SAFE_INTEGER, 0);
  const seed = fnv1a(`ranked:${save.seed}:${n}`);
  const rng = mulberry32(seed);
  const classId = car.classId;
  // R2-META-01: every AI car copies the player's six levels exactly (not their mean), so the build cannot buy rating.
  const aiLevels = levelArray(save.garage.cars[car.id].up);
  const aiLevel = lapLevel(aiLevels);
  const refCar = CLASSES[classId].refCar;
  const refStats = effectiveStatsFor(refCar, aiLevels, NEUTRAL_TUNE);
  const tier = whole(rk.tier, 0, 5, 0);

  // 1. Track.
  let track = null;
  let compiled = null;
  if (rng.next() < 0.5) {
    const trackSeed = Math.floor(rng.next() * U32) >>> 0;
    const venue = RANKED_VENUES[rng.int(RANKED_VENUES.length)];
    const vTopRef = Math.round(statsFromEffective(refStats).vTop * 100) / 100;
    const genTier = RANKED_GENERATOR_TIER[tier];
    try {
      compiled = generatedTrack(trackSeed, genTier, vTopRef, venue);
      const hex = trackSeed.toString(16).padStart(8, '0');
      track = {
        kind: 'generated', key: `gen:${hex}`, name: null, slotKey: null, id: null, reverse: false, mirror: false,
        venue, lanes: compiled.lanes, spec: { def: compiled.def },
        gen: { seed: trackSeed, tier: genTier, vTopRef, venue, trackGrip: 1 },
      };
    } catch (e) {
      track = null;                                         // 03 §12: fall back to a layout with the same rng
    }
  }
  if (!track) {
    const recent = Array.isArray(rk.recent) ? rk.recent : [];
    const all = [];
    for (const s of SLOTS) {
      if (!leagueUnlocked(save, s.league)) continue;
      all.push(s.slot, `${s.slot}R`);
    }
    if (all.length === 0) return { ok: false, reason: 'no_track' };
    const fresh = all.filter((k) => recent.indexOf(k) < 0);
    const pool = fresh.length ? fresh : all;
    const slotKey = pool[rng.int(pool.length)];
    const t = slotTrack(slotKey);
    const def = SLOTS.find((s) => s.slot === slotKey.replace(/R$/, ''));
    track = {
      kind: 'layout', key: slotKey, name: def.name, slotKey, id: t.id, reverse: t.reverse, mirror: t.mirror,
      venue: t.venue, lanes: t.lanes, spec: { id: t.id, reverse: t.reverse, mirror: t.mirror }, gen: null,
    };
  }

  // 2. Field: the nearest 9 (7 on two lanes), shuffled, the first 5 (3), then the balance rule.
  const N = track.lanes <= 2 ? 3 : 5;
  const rated = ROSTER.map((d, order) => ({ d, order, r: driverRating(d.id, day) }));
  const near = rated.slice().sort((a, b) => Math.abs(a.r - R) - Math.abs(b.r - R) || a.order - b.order).slice(0, N + 4);
  const shuffled = rng.shuffle(near.slice());
  const chosen = shuffled.slice(0, N);
  const rest = shuffled.slice(N);
  const allAbove = chosen.every((c) => c.r > R);
  const allBelow = chosen.every((c) => c.r < R);
  if (allAbove || allBelow) {
    const other = rest.filter((c) => (allAbove ? c.r < R : c.r > R))
      .sort((a, b) => Math.abs(a.r - R) - Math.abs(b.r - R) || a.order - b.order)[0];
    if (other) {
      let far = 0;
      for (let i = 1; i < chosen.length; i++) {
        const di = Math.abs(chosen[i].r - R);
        const df = Math.abs(chosen[far].r - R);
        if (di > df || (di === df && chosen[i].order > chosen[far].order)) far = i;
      }
      chosen[far] = other;
    }
  }
  const raceSeed = Math.floor(rng.next() * U32) >>> 0;

  // 4. Format. (`format: false` is the commit hook's rebuild: it needs the field, not the lap count.)
  let parLap = Number(opts.parLap) > 0 ? Number(opts.parLap) : (opts.format === false ? 30 : 0);
  if (!parLap && track.kind === 'layout') {
    const laps = refLaps(track.slotKey, classId);
    if (laps) parLap = Math.round(lerpLap(laps, aiLevel) * 1000) / 1000;
  }
  if (!parLap) {
    const key = `${track.key}:${track.gen ? track.gen.tier : 0}:${refCar}:${aiLevels.join('')}:${track.venue}`;
    if (parCache.has(key)) parLap = parCache.get(key);
    else {
      if (!compiled) return { ok: false, reason: 'no_track' };
      parLap = rememberIn(parCache, PAR_CACHE_MAX, key, refLap(compiled, refStats, { laps: 1 }).lap);
    }
  }
  const laps = Math.min(8, Math.max(3, Math.round(90 / parLap)));
  const nominalS = Math.round(laps * parLap + 3);

  // 3, 5. Cars and grid: lowest rated on pole, the player placed by rating (ties: the AI ahead).
  const K = rankedK(rk);
  const nemesis = nemesisOf(save);
  const byGrid = chosen.slice().sort((a, b) => a.r - b.r || a.order - b.order);
  const grid = [];
  let playerGrid = 0;
  for (const c of byGrid) {
    if (!playerGrid && c.r > R) { grid.push(RANKED_PLAYER_ID); playerGrid = grid.length; }
    grid.push(c.d.id);
  }
  if (!playerGrid) { grid.push(RANKED_PLAYER_ID); playerGrid = grid.length; }
  const opponents = chosen.slice().sort((a, b) => b.r - a.r || a.order - b.order).map((c) => {
    const t = tierOf(c.r);
    return {
      id: c.d.id, name: c.d.name, r: c.r, skill: skillOfRating(c.r), carId: c.d.cars[classId] || refCar,
      levels: aiLevels.slice(),
      tier: t, division: divisionOf(c.r, t), isRival: RIVAL_IDS.indexOf(c.d.id) >= 0, nemesis: !!nemesis && nemesis.id === c.d.id,
      hue: c.d.hue, e: expectedScore(R, c.r), gridSlot: grid.indexOf(c.d.id),
    };
  });
  const ratings = opponents.map((o) => o.r);
  let expected = 0;
  for (const r of ratings) expected += expectedScore(R, r);
  return {
    ok: true, n, seed, raceSeed, rating: R, K,
    placement: { done: n >= RANKED_PLACEMENT_RACES, race: Math.min(n + 1, RANKED_PLACEMENT_RACES), of: RANKED_PLACEMENT_RACES },
    carId: car.id, classId, aiLevels, aiLevel, track, parLap, laps, nominalS, fieldSize: N + 1,
    opponents, grid, playerGrid, deltaByPos: deltaByPosition(R, ratings, K), expected,
  };
}

/**
 * What goes into localStorage["voltline.ranked.pending"] when Start is pressed (3.4): at most 300 bytes.
 * @param {Object} card from `rankedCard`
 * @returns {{n:number, R:number, K:number, opp:Array<{id:string, r:number}>, go:boolean, track:string}}
 */
export function rankedPending(card) {
  return {
    n: card.n, R: card.rating, K: card.K, opp: card.opponents.map((o) => ({ id: o.id, r: o.r })), go: false,
    track: card.track.key,
  };
}

/**
 * The RaceConfig of a ranked race (01 §15.2): RACE, the card's track, laps and grid, the player in the chosen car
 * with their own upgrades and tuning, the opponents in their car of that class with the player's six upgrade
 * levels (`card.aiLevels`) and neutral tuning, pack assist off.
 * @param {Object} save
 * @param {Object} card from `rankedCard`
 * @param {{resultId?:string}} [opts]
 * @returns {Object} RaceConfig; `cars[0]` is the player (`id: 'player'`, `driver: 'human:0'`)
 */
export function rankedRaceConfig(save, card, opts = {}) {
  const baseSlot = card.track.slotKey ? card.track.slotKey.replace(/R$/, '') : null;
  const cars = [{
    id: RANKED_PLAYER_ID, driver: 'human:0', carId: card.carId, stats: effectiveStats(save, card.carId, baseSlot),
    gridSlot: card.playerGrid - 1,
  }];
  for (const o of card.opponents) {
    cars.push({
      id: o.id, driver: `ai:${o.id}`, carId: o.carId, stats: effectiveStatsFor(o.carId, o.levels, NEUTRAL_TUNE),
      gridSlot: o.gridSlot, ai: { skill: o.skill, assist: 0 },
    });
  }
  return {
    mode: 'RACE', track: card.track.spec, seed: card.raceSeed, laps: card.laps, duration: 0, cars,
    rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 },
    meta: { resultId: opts.resultId || null, context: 'ranked', trackSlot: card.track.slotKey, classId: card.classId,
      nominalS: card.nominalS, venue: card.track.venue },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Apply, forfeit, no contest (3.4)

function validPending(p) {
  return !!p && typeof p === 'object' && Array.isArray(p.opp) && p.opp.length > 0
    && p.opp.every((o) => o && typeof o.id === 'string' && Number.isFinite(o.r));
}

/** Which opponents finished ahead of the player, from whatever the caller knows. */
function aheadSet(pending, result, S, exactOut) {
  const ids = pending.opp.map((o) => o.id);
  const strip = (id) => (typeof id === 'string' && id.indexOf('ai:') === 0 ? id.slice(3) : id);
  const order = Array.isArray(pending.order) ? pending.order : (result && Array.isArray(result.order) ? result.order : null);
  if (Array.isArray(pending.ahead)) {
    exactOut.exact = true;
    return new Set(pending.ahead.map(strip).filter((id) => ids.indexOf(id) >= 0));
  }
  if (order) {
    const list = order.map(strip);
    const me = list.findIndex((id) => ids.indexOf(id) < 0);
    if (me >= 0) {
      exactOut.exact = true;
      return new Set(list.slice(0, me).filter((id) => ids.indexOf(id) >= 0));
    }
  }
  // Only the position is known: assume the higher-rated opponents are the ones ahead.
  exactOut.exact = false;
  const sorted = pending.opp.slice().sort((a, b) => b.r - a.r);
  return new Set(sorted.slice(0, Math.max(0, ids.length - S)).map((o) => o.id));
}

/** Shared by rankedApply, rankedForfeit and the commit hook: mutates `rk` (a draft's `ranked`). */
function applyTo(save, rk, pending, result, forfeit, today, countSeason) {
  const opp = pending.opp;
  const N = opp.length;
  const R0 = whole(rk.rating, RANKED_FLOOR, 99999, RANKED_START);
  const K = Number(pending.K) > 0 ? Number(pending.K) : rankedK(rk);
  const exact = { exact: true };
  let S;
  let ahead;
  if (forfeit) {
    S = 0;
    ahead = new Set(opp.map((o) => o.id));
  } else {
    const pos = whole(result && result.position, 1, N + 1, N + 1);
    ahead = aheadSet(pending, result, N - (pos - 1), exact);
    S = N - ahead.size;
  }
  const ratings = opp.map((o) => o.r);
  let E = 0;
  const pairs = opp.map((o) => {
    const e = expectedScore(R0, o.r);
    E += e;
    const d = getDriver(o.id);
    return { id: o.id, name: d ? d.name : o.id, r: o.r, e, won: !ahead.has(o.id) };
  });
  const delta = ratingDelta(R0, ratings, S, K);
  const R1 = Math.max(RANKED_FLOOR, R0 + delta);
  const racesBefore = whole(rk.races, 0, Number.MAX_SAFE_INTEGER, 0);
  const tierBefore = whole(rk.tier, 0, 5, 0);
  const divBefore = divisionOf(R0, tierBefore);
  const nemesis = nemesisOf(save);

  rk.rating = R1;
  rk.races = racesBefore + 1;
  if (!forfeit && S === N) rk.wins = whole(rk.wins, 0, Number.MAX_SAFE_INTEGER, 0) + 1;
  rk.peak = Math.max(whole(rk.peak, 0, 99999, RANKED_START), R1);
  const placed = rk.races >= RANKED_PLACEMENT_RACES;
  const revealed = placed && racesBefore < RANKED_PLACEMENT_RACES;
  // The tier is revealed by the fifth race; until then it stays 0. Afterwards the demotion buffer applies.
  rk.tier = !placed ? 0 : (revealed ? tierOf(R1) : tierOf(R1, tierBefore));
  rk.peakTier = Math.max(whole(rk.peakTier, 0, 5, 0), rk.tier);
  if (rk.seedRaces > 0) rk.seedRaces -= 1;
  rk.streak = delta > 0 ? whole(rk.streak, 0, Number.MAX_SAFE_INTEGER, 0) + 1 : 0;
  if (!rk.h2h || typeof rk.h2h !== 'object' || Array.isArray(rk.h2h)) rk.h2h = {};
  let scalp = null;
  for (const p of pairs) {
    const rec = Array.isArray(rk.h2h[p.id]) ? rk.h2h[p.id] : [0, 0];
    rk.h2h[p.id] = [whole(rec[0], 0, 1e9, 0) + (p.won ? 1 : 0), whole(rec[1], 0, 1e9, 0) + (p.won ? 0 : 1)];
    if (p.won && (!scalp || p.r > scalp.r)) scalp = { id: p.id, r: p.r };
  }
  const best = rk.bestScalp && typeof rk.bestScalp === 'object' ? rk.bestScalp : { id: null, r: 0 };
  const newScalp = !!scalp && (best.id === null || scalp.r > best.r);
  if (newScalp) rk.bestScalp = scalp;
  if (typeof pending.track === 'string' && pending.track) {
    const recent = (Array.isArray(rk.recent) ? rk.recent : []).filter((k) => k !== pending.track);
    recent.push(pending.track);
    rk.recent = recent.slice(-RANKED_RECENT);
  }
  // Season counters: a finished race counts for the season (a forfeit does not earn season rewards). Inside
  // commitResult the hook `daily.seasonCount` adds the race, so it is not added here as well.
  if (!rk.season || typeof rk.season !== 'object') rk.season = { id: null, races: 0, peakTier: 0 };
  if (!forfeit && countSeason) rk.season.races = whole(rk.season.races, 0, Number.MAX_SAFE_INTEGER, 0) + 1;
  if (rk.season.id === null && isDayKey(today)) rk.season.id = seasonIdOf(today);
  if (!(rk.season.peakTier >= rk.tier)) rk.season.peakTier = rk.tier;

  const divAfter = divisionOf(R1, rk.tier);
  return {
    forfeit, delta, E, S, N, K, position: N + 1 - S, ratingBefore: R0, ratingAfter: R1, pairs, pairsExact: exact.exact,
    tierBefore, tierAfter: rk.tier, divBefore, divAfter,
    promoted: rk.tier > tierBefore, demoted: rk.tier < tierBefore,
    placement: { done: placed, race: Math.min(rk.races, RANKED_PLACEMENT_RACES), of: RANKED_PLACEMENT_RACES, revealed },
    win: !forfeit && S === N, streak: rk.streak, peak: rk.peak, peakTier: rk.peakTier,
    rung: rungOf(R1, rk.tier), nemesisBeaten: !!nemesis && pairs.some((p) => p.id === nemesis.id && p.won),
    bestScalp: newScalp ? scalp : null, races: rk.races,
  };
}

/**
 * Apply a finished ranked race to the ladder (3.4). Pure. The commit hook does exactly this inside
 * `commitResult`; call this directly only in tools and tests.
 * @param {Object} save
 * @param {{position:number, order?:string[]}} result the player's RaceResult (`position` 1..N + 1)
 * @param {{K?:number, opp:Array<{id:string, r:number}>, track?:string, ahead?:string[], order?:string[]}} pending
 *   the pending object written at Start, plus who finished ahead of the player if known
 * @param {{today?:string}} [opts]
 * @returns {{ok:boolean, reason?:string, save:Object, summary:(Object|null)}} summary: { delta, E, S, N, K,
 *   position, ratingBefore, ratingAfter, pairs: [{ id, name, r, e, won }], pairsExact, tierBefore, tierAfter,
 *   divBefore, divAfter, promoted, demoted, placement, win, streak, peak, peakTier, rung, nemesisBeaten,
 *   bestScalp, races, forfeit }
 */
export function rankedApply(save, result, pending, opts = {}) {
  if (!validPending(pending)) return { ok: false, reason: 'bad_pending', save, summary: null };
  const draft = clone(save);
  const summary = applyTo(save, draft.ranked, pending, result, false, opts.today || save.clock.day, true);
  return { ok: true, save: draft, summary };
}

/**
 * Forfeit the pending race (pause menu, or a second interrupted race on one day): last place, races + 1, no
 * result, no coins.
 * @param {Object} save
 * @param {Object} pending as written at Start
 * @param {{today?:string}} [opts]
 * @returns {{ok:boolean, reason?:string, save:Object, summary:(Object|null)}} the same summary with `S = 0`
 */
export function rankedForfeit(save, pending, opts = {}) {
  if (!validPending(pending)) return { ok: false, reason: 'bad_pending', save, summary: null };
  const draft = clone(save);
  const summary = applyTo(save, draft.ranked, pending, null, true, opts.today || save.clock.day, false);
  return { ok: true, save: draft, summary };
}

/**
 * What to do with a pending key found at boot (3.4). The caller deletes the key in every case.
 *   go false → nothing happened;  go true, first time on this calendar day → "no contest" (races unchanged, the
 *   same card returns, `ranked.noContestDay` is set);  any further time that day → forfeit.
 * @param {Object} save
 * @param {Object|null} pending parsed value of the key
 * @param {string} today device day key
 * @returns {{action:'none'|'discard'|'no_contest'|'forfeit', save:Object, summary:(Object|null)}}
 */
export function rankedResume(save, pending, today) {
  if (!pending || typeof pending !== 'object') return { action: 'none', save, summary: null };
  if (pending.go !== true || !validPending(pending)) return { action: 'discard', save, summary: null };
  // A key from an earlier race (the result was committed but the key survived) is stale.
  if (Number.isFinite(pending.n) && pending.n !== save.ranked.races) return { action: 'discard', save, summary: null };
  if (save.ranked.noContestDay !== today) {
    const draft = clone(save);
    draft.ranked.noContestDay = today;
    return { action: 'no_contest', save: draft, summary: null };
  }
  const out = rankedForfeit(save, pending, { today });
  return { action: 'forfeit', save: out.save, summary: out.summary };
}

registerHook('commit:rewards', (ctx) => {
  if (ctx.kind !== 'ranked') return;
  let pending = ctx.extra && (ctx.extra.ranked || ctx.extra.pending);
  let rebuilt = false;
  if (!validPending(pending)) {
    // The card is a function of the save as it was before this commit: rebuild it.
    const card = rankedCard(ctx.before, ctx.today, ctx.result.carId, { format: false });
    if (!card.ok) { ctx.breakdown.ranked = { skipped: card.reason }; return; }
    pending = rankedPending(card);
    rebuilt = true;
  }
  const summary = applyTo(ctx.before, ctx.save.ranked, pending, ctx.result, false, ctx.today, false);
  summary.rebuilt = rebuilt;
  ctx.breakdown.ranked = summary;
  if (summary.placement.revealed) ctx.notify({ type: 'rankedPlaced', rating: summary.ratingAfter, tier: summary.tierAfter });
  else if (summary.demoted) ctx.notify({ type: 'rankedDemoted', tier: summary.tierAfter });
}, { id: 'ranked.apply', order: 50 });

// ---------------------------------------------------------------------------------------------------------------
// Seasons (3.6)

/**
 * The monthly soft reset: R stays below 1100, otherwise 1100 + round(0.75 × (R − 1100)); the tier follows the
 * plain thresholds (no buffer); the next two races are seeding races; head-to-head and the best scalp start
 * again. `peak` and `peakTier` are lifetime values and stay. Pure.
 * @param {Object} save
 * @returns {Object} new save
 */
export function rankedSeasonReset(save) {
  const draft = clone(save);
  resetRanked(draft.ranked);
  return draft;
}

function resetRanked(rk) {
  const R = whole(rk.rating, RANKED_FLOOR, 99999, RANKED_START);
  rk.rating = R < RANKED_RESET_ANCHOR ? R : RANKED_RESET_ANCHOR + Math.round(RANKED_RESET_KEEP * (R - RANKED_RESET_ANCHOR));
  rk.tier = tierOf(rk.rating);
  rk.seedRaces = RANKED_SEED_RACES;
  rk.h2h = {};
  rk.bestScalp = { id: null, r: 0 };
  return rk;
}

// 02 §8.5 step 2: daily.js calls this once at the first roll in a new month (never reset in a hook as well).
registerSeasonReset((draft) => { resetRanked(draft.ranked); });

// ---------------------------------------------------------------------------------------------------------------
// Standings and the ranked screen (3.7)

/**
 * The 24 drivers and the player, best first (ties: the AI ahead).
 * @param {Object} save
 * @param {string} today device day key
 * @returns {Array<{rank:number, id:string, name:string, isPlayer:boolean, rating:number, tier:number,
 *   tierName:string, division:(number|null), isRival:boolean, h2h:number[], nemesis:boolean, next:boolean,
 *   toGo:number, hue:(number|null)}>} 25 rows. `h2h` = [times the player finished ahead, times the driver did]
 *   this season; `next` marks the row directly above the player (the next target) and `toGo` the points to it
 */
export function standings(save, today) {
  const day = isDayKey(today) ? today : (save.clock.day || '2026-01-01');
  const rk = save.ranked;
  const R = whole(rk.rating, RANKED_FLOOR, 99999, RANKED_START);
  const nemesis = nemesisOf(save);
  const rows = ratedDrivers(day).map((d) => {
    const rec = rk.h2h && Array.isArray(rk.h2h[d.id]) ? rk.h2h[d.id] : [0, 0];
    const t = tierOf(d.rating);
    return {
      rank: 0, id: d.id, name: d.name, isPlayer: false, rating: d.rating, tier: t, tierName: RANKED_TIER_NAMES[t],
      division: divisionOf(d.rating, t), isRival: d.isRival, h2h: [rec[0] || 0, rec[1] || 0],
      nemesis: !!nemesis && nemesis.id === d.id, next: false, toGo: 0, hue: d.hue,
    };
  });
  const tier = whole(rk.tier, 0, 5, 0);
  const me = {
    rank: 0, id: RANKED_PLAYER_ID, name: save.profile.name, isPlayer: true, rating: R, tier, tierName: RANKED_TIER_NAMES[tier],
    division: divisionOf(R, tier), isRival: false, h2h: [0, 0], nemesis: false, next: false, toGo: 0, hue: null,
  };
  let at = rows.findIndex((r) => r.rating < R);
  if (at < 0) at = rows.length;
  rows.splice(at, 0, me);
  rows.forEach((r, i) => { r.rank = i + 1; });
  if (at > 0) {
    rows[at - 1].next = true;
    rows[at - 1].toGo = rows[at - 1].rating - R + 1;
  }
  return rows;
}

/**
 * Everything the ranked screen shows about the player. Pure.
 * @param {Object} save
 * @param {string} today device day key
 * @returns {{unlocked:boolean, rating:number, tier:(number|null), tierName:(string|null), division:(number|null),
 *   label:string, rung:(Object|null), placement:{done:boolean, race:number, of:number}, K:number, peak:number,
 *   peakTier:number, races:number, wins:number, streak:number, showStreak:boolean, seedRaces:number,
 *   rank:number, nextTarget:({id:string, name:string, toGo:number}|null), nemesis:(Object|null),
 *   bestScalp:({id:string, name:string, r:number}|null), noContestUsed:boolean}} while placement is running `tier`,
 *   `tierName`, `division` and `rung` are null and `label` reads "Placement 3 / 5"
 */
export function rankedView(save, today) {
  const rk = save.ranked;
  const R = whole(rk.rating, RANKED_FLOOR, 99999, RANKED_START);
  const races = whole(rk.races, 0, Number.MAX_SAFE_INTEGER, 0);
  const done = races >= RANKED_PLACEMENT_RACES;
  const tier = whole(rk.tier, 0, 5, 0);
  const rung = done ? rungOf(R, tier) : null;
  const table = standings(save, today);
  const me = table.find((r) => r.isPlayer);
  const above = table.find((r) => r.next) || null;
  const scalp = rk.bestScalp && rk.bestScalp.id ? getDriver(rk.bestScalp.id) : null;
  return {
    unlocked: isUnlocked(save, 'ranked'), rating: R,
    tier: done ? tier : null, tierName: done ? RANKED_TIER_NAMES[tier] : null, division: done ? divisionOf(R, tier) : null,
    label: done ? rung.label : `Placement ${Math.min(races + 1, RANKED_PLACEMENT_RACES)} / ${RANKED_PLACEMENT_RACES}`,
    rung, placement: { done, race: Math.min(races + 1, RANKED_PLACEMENT_RACES), of: RANKED_PLACEMENT_RACES },
    K: rankedK(rk), peak: whole(rk.peak, 0, 99999, RANKED_START), peakTier: whole(rk.peakTier, 0, 5, 0), races,
    wins: whole(rk.wins, 0, Number.MAX_SAFE_INTEGER, 0), streak: whole(rk.streak, 0, Number.MAX_SAFE_INTEGER, 0),
    showStreak: rk.streak >= 3, seedRaces: whole(rk.seedRaces, 0, RANKED_SEED_RACES, 0), rank: me.rank,
    nextTarget: above ? { id: above.id, name: above.name, toGo: above.toGo } : null,
    nemesis: nemesisOf(save),
    bestScalp: scalp ? { id: scalp.id, name: scalp.name, r: rk.bestScalp.r } : null,
    noContestUsed: isDayKey(today) && rk.noContestDay === today,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Save keys (3.9, additive) and their repair

registerSaveDefaults((d) => {
  d.ranked.recent = [];
  d.ranked.h2h = {};
  d.ranked.seedRaces = 0;
  d.ranked.noContestDay = null;
  d.ranked.streak = 0;
  d.ranked.bestScalp = { id: null, r: 0 };
});

registerRepair((save, fixes) => {
  const rk = save.ranked;
  const num = (key, lo, hi, dflt) => {
    const v = whole(rk[key], lo, hi, dflt);
    if (v !== rk[key]) { rk[key] = v; fixes.push(`ranked.${key} repaired`); }
  };
  num('rating', RANKED_FLOOR, 99999, RANKED_START);
  num('peak', 0, 99999, RANKED_START);
  num('races', 0, Number.MAX_SAFE_INTEGER, 0);
  num('wins', 0, Number.MAX_SAFE_INTEGER, 0);
  num('tier', 0, 5, 0);
  num('peakTier', 0, 5, 0);
  num('promoPaid', 0, 5, 0);
  num('seedRaces', 0, RANKED_SEED_RACES, 0);
  num('streak', 0, Number.MAX_SAFE_INTEGER, 0);
  if (rk.noContestDay !== null && !isDayKey(rk.noContestDay)) { rk.noContestDay = null; fixes.push('ranked.noContestDay reset'); }
  if (!Array.isArray(rk.recent)) { rk.recent = []; fixes.push('ranked.recent reset'); }
  if (rk.recent.some((k) => typeof k !== 'string' || k.length > 16)) {
    rk.recent = rk.recent.filter((k) => typeof k === 'string' && k.length <= 16);
    fixes.push('ranked.recent repaired');
  }
  if (rk.recent.length > RANKED_RECENT) { rk.recent = rk.recent.slice(-RANKED_RECENT); fixes.push('ranked.recent trimmed'); }
  if (!rk.h2h || typeof rk.h2h !== 'object' || Array.isArray(rk.h2h)) { rk.h2h = {}; fixes.push('ranked.h2h reset'); }
  for (const id of Object.keys(rk.h2h)) {
    const rec = rk.h2h[id];
    const ok = !!getDriver(id) && Array.isArray(rec) && rec.length === 2
      && rec.every((x) => Number.isInteger(x) && x >= 0);
    if (!ok) { delete rk.h2h[id]; fixes.push(`ranked.h2h.${id} dropped`); }
  }
  const bs = rk.bestScalp;
  const scalpOk = !!bs && typeof bs === 'object' && ((bs.id === null && bs.r === 0) || (!!getDriver(bs.id) && Number.isFinite(bs.r)));
  if (!scalpOk) { rk.bestScalp = { id: null, r: 0 }; fixes.push('ranked.bestScalp reset'); }
});
