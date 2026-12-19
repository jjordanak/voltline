// Voltline meta — reference values (02 §1.3): per-event `ref` blocks, REF laps per (slot, class) and the medal
// and score thresholds derived from them.
//
// Two sources, merged entry by entry:
//   1. src/meta/data/ref.generated.js — written by the REF-bot tool from the real sim. Preferred when present.
//   2. The estimates below — derived from the slot reference laps (01 §11) with a power law over PR. They exist so
//      that the whole meta game works before the tool has run; they are not measurements.
//
// Shape expected from ref.generated.js: see the comment in that file.

import * as generatedModule from './ref.generated.js';
import { CLASSES, CLASS_IDS } from './cars.js';
import { EVENTS, SLOTS, parseSlotKey } from './career.js';
import { MEDAL_FACTORS, EDGE_TIER_FACTORS, RUSH_TIER_FACTORS } from './economy.js';
import { effectiveStatsFor, ratingRaw } from '../stats.js';

// ---------------------------------------------------------------------------------------------------------------
// Estimation model (documented guesses; every one is replaced by a generated value when available)

/** lap ∝ PR^-PACE_EXP. Fitted to 01's Lamp Loop laps for the Nib at L0 / L3 / L6 (18.71 / 17.78 / 16.92 s). */
export const PACE_EXP = 0.44;
/** Standing-start loss added to laps x parLap (02 §2.4: nominal seconds = laps x lap + 3). */
export const START_LOSS_S = 3;
/** Share of a REF run spent in the edge band (02's worked example: 31.0 s of 103.4 s). */
export const EDGE_SHARE = 0.30;
/** REF Edge Run points per second for a stock Nib (01 §13.7: about 4,550 base points per 60 s, x3.5 with the chain). */
export const EDGE_PTS_PER_S = 265;
/** Seconds per REF pass in Overtake Rush for a stock Nib (01 §13.8 traffic spacing and pace levels). */
export const RUSH_S_PER_PASS = 5.3;

function round3(x) { return Math.round(x * 1000) / 1000; }
function round2(x) { return Math.round(x * 100) / 100; }

/**
 * A lap-time threshold rounded UP to the next 0.01 s, with a guard so that float noise on an exact hundredth
 * (17.52 × 1.00 = 17.519999…) does not move it. Used through `lapLimit` for every medal and Daily TA time.
 * @param {number} x seconds
 * @returns {number} seconds, a multiple of 0.01, never below x
 */
export function ceilLap2(x) {
  return Math.ceil(x * 100 - 1e-9) / 100;
}

/**
 * REF laps are stored rounded to the nearest 0.001 s (src/core/ai refLap, tools/ref-laps.mjs); the REF's real lap can
 * sit up to this much above the stored value (the 2026-12-21 Daily's REF lap 18.96036807 s is stored as 18.960).
 */
export const REF_LAP_ROUNDING_S = 0.0005;

/**
 * The time threshold "factor × REF lap" (02 §1.3 / §8.3: Gold = 1.00 × PL): the REF lap is taken at the top of its
 * 0.001 s rounding interval, then the product is rounded UP to the next 0.01 s. So a lap equal to factor × the REF's
 * real lap is under the threshold by a plain `lap <= limit`, the compare that the sim's own medal
 * (src/core/sim/result.js), the HUD medal banner (src/ui/hud/timing.js `medalOf`) and the results lap badges use with
 * these same tables. R1-META-02 (final round): a REF lap of 18.96036807 s stored as 18.960 gave a gold time of 18.96,
 * which meta passed in whole milliseconds while every display said silver; now the gold time is 18.97 everywhere.
 * @param {number} factor share of the REF lap (MEDAL_FACTORS, DAILY_TA_FACTORS)
 * @param {number} refLap stored REF lap, seconds
 * @returns {number} seconds, a multiple of 0.01
 */
export function lapLimit(factor, refLap) {
  return ceilLap2(factor * (refLap + REF_LAP_ROUNDING_S));
}

/**
 * Whether a lap is at or under a time threshold: a plain `lap <= limit`, exactly as src/core/sim/result.js, the HUD
 * and the results screen compare, so meta's authoritative medal (02 §1.5) and Daily tier always match what the race
 * showed. (R1-META-02 first compared in whole milliseconds, which made meta say gold where every display said
 * silver; the half-millisecond margin now lives in the thresholds, `lapLimit`.)
 * @param {number} lap seconds (0 or less = no lap)
 * @param {number} limit seconds
 * @returns {boolean}
 */
export function lapWithin(lap, limit) {
  return lap > 0 && limit > 0 && lap <= limit;
}
function round1(x) { return Math.round(x * 10) / 10; }

function refRating(classId, level) {
  return ratingRaw(effectiveStatsFor(CLASSES[classId].refCar, level));
}

/**
 * Estimated REF lap for a class reference car at a uniform level on a slot (same value for the reverse variant).
 * @param {string} slotKey
 * @param {string} classId
 * @param {number} level 0..6
 * @returns {number} seconds, rounded to 0.001
 */
export function estimateLap(slotKey, classId, level) {
  const p = parseSlotKey(slotKey);
  if (!p || !CLASSES[classId]) return NaN;
  const base = refRating(p.def.classId, 0);
  return round3(p.def.baseLap * Math.pow(refRating(classId, level) / base, -PACE_EXP));
}

/**
 * Estimated `ref` block for an event row.
 * @param {Object} event row from data/career.js
 * @returns {{level:number, parTime:number, parLap:number, edgeTime:number, edgeScore:number|null, rushCount:number|null}}
 */
export function estimateEventRef(event) {
  const level = event.ai.level;
  const parLap = estimateLap(event.slotKey, event.classId, level);
  const speed = Math.pow(refRating(event.classId, level) / 200, PACE_EXP);
  let parTime;
  if (event.mode === 'EDGE' || event.mode === 'RUSH') parTime = event.durationS;
  else if (event.mode === 'TA') parTime = round2(event.laps * parLap);
  else parTime = round2(event.laps * parLap + START_LOSS_S);
  return {
    level,
    parTime,
    parLap,
    edgeTime: round1(EDGE_SHARE * parTime),
    edgeScore: event.mode === 'EDGE' ? Math.round(EDGE_PTS_PER_S * event.durationS * speed / 10) * 10 : null,
    rushCount: event.mode === 'RUSH' ? Math.round(event.durationS / RUSH_S_PER_PASS * speed) : null,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Thresholds

/**
 * Time Attack medal times from REF laps (02 §1.3, 03 §4.1), each `lapLimit(factor, REF lap)`: rounded up to 0.01 s
 * from the top of the REF lap's millisecond, so a lap equal to factor × the REF's real lap earns the medal.
 * @param {{PL0:number, PL3:number, PL6:number}} laps
 * @returns {{bronze:number, silver:number, gold:number, volt:number}}
 */
export function medalTimesFromLaps(laps) {
  return {
    bronze: lapLimit(MEDAL_FACTORS.bronze, laps.PL0),
    silver: lapLimit(MEDAL_FACTORS.silver, laps.PL0),
    gold: lapLimit(MEDAL_FACTORS.gold, laps.PL3),
    volt: lapLimit(MEDAL_FACTORS.volt, laps.PL6),
  };
}

/**
 * Score thresholds of an EDGE or RUSH event from its ref block (02 §1.3). Edge scores round to 10 points; rush
 * counts round to an integer and are forced strictly increasing.
 * @param {string} mode 'EDGE' | 'RUSH' (anything else returns null)
 * @param {{edgeScore?:number|null, rushCount?:number|null}|null} ref
 * @returns {{bronze:number, silver:number, gold:number}|null} null when the mode has none or the ref value is missing
 */
export function scoreThresholds(mode, ref) {
  if (!ref) return null;
  if (mode === 'EDGE') {
    if (!(ref.edgeScore > 0)) return null;
    const t = (f) => Math.max(10, Math.round(f * ref.edgeScore / 10) * 10);
    return { bronze: t(EDGE_TIER_FACTORS.bronze), silver: t(EDGE_TIER_FACTORS.silver), gold: t(EDGE_TIER_FACTORS.gold) };
  }
  if (mode === 'RUSH') {
    if (!(ref.rushCount > 0)) return null;
    const bronze = Math.max(1, Math.round(RUSH_TIER_FACTORS.bronze * ref.rushCount));
    const silver = Math.max(bronze + 1, Math.round(RUSH_TIER_FACTORS.silver * ref.rushCount));
    const gold = Math.max(silver + 1, Math.round(RUSH_TIER_FACTORS.gold * ref.rushCount));
    return { bronze, silver, gold };
  }
  return null;
}

/**
 * Medal index for a lap time against a medal table (lower is better), by the plain compare of `lapWithin`.
 * @param {number} lap seconds (0 or less = no lap)
 * @param {{bronze:number, silver:number, gold:number, volt:number}|null} medals
 * @returns {number} 0 none, 1 bronze, 2 silver, 3 gold, 4 volt
 */
export function medalForLap(lap, medals) {
  if (!medals || !(lap > 0)) return 0;
  if (lapWithin(lap, medals.volt)) return 4;
  if (lapWithin(lap, medals.gold)) return 3;
  if (lapWithin(lap, medals.silver)) return 2;
  if (lapWithin(lap, medals.bronze)) return 1;
  return 0;
}

/**
 * Tier index (0..3) for a score against bronze / silver / gold thresholds (higher is better).
 * @param {number} score
 * @param {{bronze:number, silver:number, gold:number}|null} thresholds
 * @returns {number}
 */
export function tierForScore(score, thresholds) {
  if (!thresholds || !(score > 0)) return 0;
  if (score >= thresholds.gold) return 3;
  if (score >= thresholds.silver) return 2;
  if (score >= thresholds.bronze) return 1;
  return 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Tables: estimates overlaid with generated values

function pos(x) { return typeof x === 'number' && Number.isFinite(x) && x > 0; }

/**
 * Build the reference tables from an optional generated object. Exported so tests and tools can check a
 * candidate file without installing it.
 * @param {Object|null} generated the REF_GENERATED object, or null for estimates only
 * @returns {{events:Object, laps:Object, info:{source:string, simVersion:number|null, generatedAt:string|null,
 *   generatedEvents:number, generatedLaps:number}, problems:string[]}}
 */
export function buildRefTables(generated) {
  const problems = [];
  const gen = generated && typeof generated === 'object' ? generated : null;
  const genEvents = (gen && gen.events && typeof gen.events === 'object') ? gen.events : {};
  const genLaps = (gen && gen.laps && typeof gen.laps === 'object') ? gen.laps : {};
  const events = {};
  let nEvents = 0;
  for (const e of EVENTS) {
    const est = estimateEventRef(e);
    const g = genEvents[e.id];
    let ok = !!g && typeof g === 'object' && pos(g.parTime) && pos(g.parLap) && pos(g.edgeTime);
    if (ok && e.mode === 'EDGE' && !pos(g.edgeScore)) ok = false;
    if (ok && e.mode === 'RUSH' && !pos(g.rushCount)) ok = false;
    if (g && !ok) problems.push(`events.${e.id}: incomplete or invalid, using the estimate`);
    if (ok && g.level !== undefined && g.level !== e.ai.level) {
      problems.push(`events.${e.id}: generated at level ${g.level}, event uses ${e.ai.level}; using the estimate`);
      ok = false;
    }
    if (ok) {
      nEvents++;
      events[e.id] = { level: e.ai.level, parTime: g.parTime, parLap: g.parLap, edgeTime: g.edgeTime,
        edgeScore: e.mode === 'EDGE' ? g.edgeScore : null, rushCount: e.mode === 'RUSH' ? g.rushCount : null,
        source: 'generated' };
    } else {
      events[e.id] = { ...est, source: 'estimate' };
    }
  }
  for (const id of Object.keys(genEvents)) if (!events[id]) problems.push(`events.${id}: unknown event id`);

  const laps = {};
  let nLaps = 0;
  const slotKeys = [];
  for (const s of SLOTS) slotKeys.push(s.slot, `${s.slot}R`);
  for (const slotKey of slotKeys) {
    for (const classId of CLASS_IDS) {
      const key = `${slotKey}:${classId}`;
      const g = genLaps[key];
      const ok = !!g && typeof g === 'object' && pos(g.PL0) && pos(g.PL3) && pos(g.PL6);
      if (g && !ok) problems.push(`laps.${key}: incomplete or invalid, using the estimate`);
      if (ok) {
        nLaps++;
        laps[key] = { PL0: g.PL0, PL3: g.PL3, PL6: g.PL6, source: 'generated' };
        const m = medalTimesFromLaps(g);
        if (!(m.bronze > m.silver && m.silver >= 1.005 * m.gold && m.gold >= 1.005 * m.volt)) {
          problems.push(`laps.${key}: medal times are not well separated (03 §4.1 step 4)`);
        }
      } else {
        laps[key] = { PL0: estimateLap(slotKey, classId, 0), PL3: estimateLap(slotKey, classId, 3),
          PL6: estimateLap(slotKey, classId, 6), source: 'estimate' };
      }
    }
  }
  for (const key of Object.keys(genLaps)) if (!laps[key]) problems.push(`laps.${key}: unknown slot or class`);

  const total = EVENTS.length + slotKeys.length * CLASS_IDS.length;
  const got = nEvents + nLaps;
  const info = {
    source: got === 0 ? 'estimate' : (got === total ? 'generated' : 'mixed'),
    simVersion: gen && Number.isFinite(gen.simVersion) ? gen.simVersion : null,
    generatedAt: gen && typeof gen.generatedAt === 'string' ? gen.generatedAt : null,
    generatedEvents: nEvents,
    generatedLaps: nLaps,
  };
  return { events, laps, info, problems };
}

const GENERATED = generatedModule.REF_GENERATED !== undefined ? generatedModule.REF_GENERATED
  : (generatedModule.default !== undefined ? generatedModule.default : null);
const TABLES = buildRefTables(GENERATED);

/** Where the shipped reference values come from: `source` is 'estimate', 'generated' or 'mixed'. */
export const REF_INFO = TABLES.info;

/**
 * Problems found in ref.generated.js (entries that were ignored). Empty when the file is the stub or is clean.
 * @returns {string[]}
 */
export function refProblems() {
  return TABLES.problems.slice();
}

/**
 * The `ref` block of a career event (02 §1.3), with a `source` field ('generated' | 'estimate').
 * @param {string} eventId
 * @returns {{level:number, parTime:number, parLap:number, edgeTime:number, edgeScore:number|null,
 *   rushCount:number|null, source:string}|null}
 */
export function eventRef(eventId) {
  const r = TABLES.events[eventId];
  return r ? { ...r } : null;
}

/**
 * REF flying laps at uniform levels 0, 3 and 6 for a (slot, class) pair.
 * @param {string} slotKey 'T1'..'T11', optionally with 'R'
 * @param {string} classId
 * @returns {{PL0:number, PL3:number, PL6:number, source:string}|null}
 */
export function refLaps(slotKey, classId) {
  const r = TABLES.laps[`${slotKey}:${classId}`];
  return r ? { ...r } : null;
}

/**
 * Time Attack medal times for a (slot, class) pair.
 * @param {string} slotKey
 * @param {string} classId
 * @returns {{bronze:number, silver:number, gold:number, volt:number}|null}
 */
export function medalTimes(slotKey, classId) {
  const laps = TABLES.laps[`${slotKey}:${classId}`];
  return laps ? medalTimesFromLaps(laps) : null;
}
