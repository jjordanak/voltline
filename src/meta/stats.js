// Voltline meta — EffectiveStats and performance rating (02 §1.6, §3.3, §4.2, §5; gear top speed per SPEC §1).
// Pure functions. All outputs are dimensionless multipliers where 1.00 = a stock Nib with neutral tuning.

import { carDef } from './data/cars.js';
import { UPGRADE_TRACKS, MAX_LEVEL, TUNE_MIN, TUNE_MAX, GEAR_COEF, MAGNET_COEF } from './data/upgrades.js';

/** Neutral tuning. */
export const NEUTRAL_TUNE = Object.freeze({ gear: 0, magnet: 0 });

function clampLevel(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_LEVEL, Math.max(0, n));
}

function clampTune(x) {
  const n = Math.round(Number(x));
  if (!Number.isFinite(n)) return 0;
  return Math.min(TUNE_MAX, Math.max(TUNE_MIN, n));
}

/**
 * Normalise upgrade levels to an object with the six track keys.
 * @param {number|number[]|Object<string, number>} levels a uniform level, six levels in UPGRADE_TRACKS order
 *   (motor, tires, magnet, brakes, cap, chassis), or an object keyed by track
 * @returns {{motor:number, tires:number, magnet:number, brakes:number, cap:number, chassis:number}}
 */
export function normaliseLevels(levels) {
  const out = {};
  if (Array.isArray(levels)) {
    UPGRADE_TRACKS.forEach((t, i) => { out[t] = clampLevel(levels[i]); });
  } else if (levels && typeof levels === 'object') {
    for (const t of UPGRADE_TRACKS) out[t] = clampLevel(levels[t]);
  } else {
    for (const t of UPGRADE_TRACKS) out[t] = clampLevel(levels);
  }
  return out;
}

/**
 * Normalise a tuning object to integer steps -4 .. +4.
 * @param {{gear?:number, magnet?:number}|null|undefined} tune
 * @returns {{gear:number, magnet:number}}
 */
export function normaliseTune(tune) {
  return { gear: clampTune(tune && tune.gear), magnet: clampTune(tune && tune.magnet) };
}

/**
 * EffectiveStats for any car at given upgrade levels and tuning (AI cars, loaners, previews).
 * @param {string} carId roster id
 * @param {number|number[]|Object<string, number>} [levels] uniform level 0..6, or six explicit levels (array in
 *   UPGRADE_TRACKS order or object keyed by track). Default 0
 * @param {{gear?:number, magnet?:number}} [tune] tuning steps; default neutral
 * @returns {{motor:number, topSpeed:number, grip:number, stability:number, stabilityRecovery:number,
 *   braking:number, boostCap:number, boostCharge:number, mass:number, contactMass:number}}
 */
export function effectiveStatsFor(carId, levels = 0, tune = NEUTRAL_TUNE) {
  const def = carDef(carId);
  if (!def) throw new Error(`effectiveStatsFor: unknown car "${carId}"`);
  const base = def.base;
  const L = normaliseLevels(levels);
  const t = normaliseTune(tune);
  const gearAccel = 1 + GEAR_COEF.accel * t.gear;
  const gearTop = 1 + GEAR_COEF.top * t.gear;
  const magGrip = 1 + MAGNET_COEF.grip * t.magnet;
  const magTop = 1 + MAGNET_COEF.top * t.magnet;
  const magAccel = 1 + MAGNET_COEF.accel * t.magnet;
  const magCharge = 1 + MAGNET_COEF.charge * t.magnet;
  return {
    motor: base.motor * (1 + 0.035 * L.motor) * gearAccel * magAccel,
    topSpeed: base.topSpeed * (1 + 0.010 * L.motor + 0.010 * L.chassis) * gearTop * magTop,
    grip: base.grip * (1 + 0.025 * L.tires) * magGrip,
    stability: base.stability * (1 + 0.060 * L.magnet),
    stabilityRecovery: 1 + 0.050 * L.magnet,
    braking: base.braking * (1 + 0.050 * L.brakes),
    boostCap: base.boost * (1 + 0.060 * L.cap),
    boostCharge: (1 + 0.040 * L.cap) * magCharge,
    mass: base.mass * (1 - 0.025 * L.chassis),
    contactMass: base.mass,
  };
}

/**
 * Unrounded performance rating (02 §3.3).
 * @param {Object} stats EffectiveStats, normally computed with neutral tuning
 * @returns {number}
 */
export function ratingRaw(stats) {
  return 200
    * Math.pow(stats.motor / stats.mass, 0.22)
    * Math.pow(stats.topSpeed, 0.24)
    * Math.pow(stats.grip, 0.30)
    * Math.pow(stats.braking, 0.10)
    * Math.pow(stats.stability, 0.08)
    * Math.pow(stats.boostCap * stats.boostCharge, 0.06);
}

/**
 * Performance rating: one display number for the garage and event cards. Never changes rewards or matchmaking.
 * Pass stats computed with neutral tuning (tuning does not change PR; see `ratingFor` and `carRating`).
 * @param {Object} stats EffectiveStats
 * @returns {number} integer PR
 */
export function performanceRating(stats) {
  return Math.round(ratingRaw(stats));
}

/**
 * PR of a roster car at given levels (neutral tuning).
 * @param {string} carId
 * @param {number|number[]|Object<string, number>} [levels]
 * @returns {number}
 */
export function ratingFor(carId, levels = 0) {
  return performanceRating(effectiveStatsFor(carId, levels, NEUTRAL_TUNE));
}

function featureOn(save, slider) {
  // Local copy of the two unlock rules (02 §1.7) so that stats.js does not depend on career.js:
  // gear after rival 1, magnet after rival 3. A locked slider is treated as 0 whatever is stored.
  const ev = save && save.career && save.career.events;
  const rivalEvent = slider === 'gear' ? 'L1B' : 'L3B';
  return !!(ev && ev[rivalEvent] && (ev[rivalEvent].stars & 1));
}

/**
 * The tuning in force for an owned car on a track slot: `tune.byTrack[slot]`, else `tune.def`, with any slider
 * that is still locked forced to 0. Reverse variants share their slot's setup.
 * @param {Object} save
 * @param {string} carId
 * @param {string|null} [trackSlot] 'T1'..'T11' (a trailing 'R' is ignored); null = the default setup
 * @returns {{gear:number, magnet:number}}
 */
export function tuneFor(save, carId, trackSlot = null) {
  const car = save && save.garage && save.garage.cars ? save.garage.cars[carId] : null;
  if (!car || !car.tune) return { gear: 0, magnet: 0 };
  const slot = trackSlot ? String(trackSlot).replace(/R$/, '') : null;
  const stored = (slot && car.tune.byTrack && car.tune.byTrack[slot]) || car.tune.def || NEUTRAL_TUNE;
  const t = normaliseTune(stored);
  return { gear: featureOn(save, 'gear') ? t.gear : 0, magnet: featureOn(save, 'magnet') ? t.magnet : 0 };
}

/**
 * EffectiveStats of the player's car for an event on `trackSlot`: owned upgrade levels plus the saved tuning.
 * A car that is not owned (a loaner) is returned stock with neutral tuning.
 * @param {Object} save
 * @param {string} carId
 * @param {string|null} [trackSlot]
 * @param {{neutral?:boolean}} [opts] `neutral: true` ignores tuning (Daily Challenge, PR display)
 * @returns {Object} EffectiveStats
 */
export function effectiveStats(save, carId, trackSlot = null, opts = {}) {
  const car = save && save.garage && save.garage.cars ? save.garage.cars[carId] : null;
  if (!car) return effectiveStatsFor(carId, 0, NEUTRAL_TUNE);
  const tune = opts.neutral ? NEUTRAL_TUNE : tuneFor(save, carId, trackSlot);
  return effectiveStatsFor(carId, car.up, tune);
}

/**
 * PR of an owned car (neutral tuning). Stock PR if the car is not owned.
 * @param {Object} save
 * @param {string} carId
 * @returns {number}
 */
export function carRating(save, carId) {
  return performanceRating(effectiveStats(save, carId, null, { neutral: true }));
}

/**
 * Rounded mean of a car's six upgrade levels (a display summary and the quick-race AI level; ranked races no longer
 * use it: the AI copies the exact six levels, see `levelArray` and DECISIONS 2026-12-13 R2-META-01).
 * @param {number|number[]|Object<string, number>} levels
 * @returns {number} integer 0..6
 */
export function meanLevel(levels) {
  const L = normaliseLevels(levels);
  let sum = 0;
  for (const t of UPGRADE_TRACKS) sum += L[t];
  return Math.round(sum / UPGRADE_TRACKS.length);
}

/**
 * Six whole upgrade levels in UPGRADE_TRACKS order (motor, tires, magnet, brakes, cap, chassis), each 0..6.
 * @param {number|number[]|Object<string, number>} levels
 * @returns {number[]}
 */
export function levelArray(levels) {
  const L = normaliseLevels(levels);
  return UPGRADE_TRACKS.map((t) => Math.round(L[t]));
}

/**
 * Share of a REF lap's upgrade gain that each track buys (R2-META-01). Measured with tools/ref-laps' REF bot over
 * T1–T11 × the four class reference cars, each track alone at level 6 against stock (2026-12-13): the REF bot never
 * runs out of stability, so the magnet buys no lap time, and Motor + Tires at 6 lap like a uniform level 4.
 */
export const LAP_LEVEL_WEIGHTS = Object.freeze({ motor: 0.24, tires: 0.42, magnet: 0, brakes: 0.06, cap: 0.06, chassis: 0.22 });

/**
 * The uniform level whose REF lap a build matches: the lap-weighted mean of its six levels (`LAP_LEVEL_WEIGHTS`),
 * to 0.01. Used to read the stored PL0 / PL3 / PL6 laps for a non-uniform car (the ranked lap count and purse).
 * @param {number|number[]|Object<string, number>} levels
 * @returns {number} 0..6
 */
export function lapLevel(levels) {
  const L = normaliseLevels(levels);
  let sum = 0;
  let w = 0;
  for (const t of UPGRADE_TRACKS) { sum += LAP_LEVEL_WEIGHTS[t] * L[t]; w += LAP_LEVEL_WEIGHTS[t]; }
  return Math.round((sum / w) * 100) / 100;
}
