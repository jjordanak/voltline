// Voltline — the pace solve (03-competitive.md §1.6.2, in the form SPEC §2 allows): find the target ratio ρ* at
// which this driver, car and track meet 02's contract  lap = PL / (0.86 + 0.14·skill).
//
// Instead of headless flying laps per driver, the solve works on the lap-time model the lane planner already
// has (the `vFly` profiles along the racing line): the model's errors against the real sim are the same for
// the REF settings and for the driver, so the ratio of two model laps tracks the ratio of two real laps.
// PACE_CAL below is the small measured correction; tests/core/ai.test.mjs holds the contract to 2 % on the real
// sim and tools/sim-race.mjs --pace prints the table. The sim-based solve of the design lives in refrun.js.

import { clamp } from '../math.js';
import { trackBrain, lanePlan } from './trackbrain.js';
import { buildProfiles } from './profile.js';
import {
  PACE_A, PACE_B, PACE_MODEL_STEPS, REF_RHO_STAR, RHO_STAR_MIN, RHO_STAR_MAX, SKILL_MIN, SKILL_MAX,
} from './constants.js';

/**
 * Measured correction of the model: a real lap responds a little differently to ρ* than the model lap (the
 * pulse ripple and the ramps do not scale with speed). The target lap ratio handed to the model is
 * 1 + PACE_CAL·(ratio − 1).
 */
export const PACE_CAL = 1.0;

const cache = new Map();
const CACHE_MAX = 400;

function statsKey(s) {
  return `${s.accel}|${s.vTop}|${s.grip}|${s.brake}|${s.chargeMul}`;
}

/**
 * Model flying lap along the racing line for a target ratio and brake confidence.
 * @param {object} track compiled Track
 * @param {object} stats CarStats
 * @param {number} rho target ratio ρ*
 * @param {number} beta brake confidence
 * @param {number} [vCapFrac] top-speed cap as a share of vTop
 * @returns {number} seconds
 */
export function modelLap(track, stats, rho, beta, vCapFrac) {
  const prof = buildProfiles(track, stats, rho, beta, { vCapFrac });
  return lanePlan(trackBrain(track), prof, stats).lapTime;
}

/**
 * Pace factor of the contract: a clean lap at `skill` takes PL / paceFactor(skill).
 * @param {number} skill
 * @returns {number}
 */
export function paceFactor(skill) {
  return PACE_A + PACE_B * skill;
}

/**
 * The pace solve: the ρ* (and, on a layout with no limiting corner, the top-speed cap) at which the driver's
 * boost-free clean lap is Tref / (0.86 + 0.14·skill), Tref being the REF settings' lap in the same car.
 * @param {object} track compiled Track
 * @param {object} stats CarStats (resolved)
 * @param {{ beta?: number }} persona only the brake confidence matters here (default 1)
 * @param {number} skill 0.45 … 1.10
 * @returns {{ rho: number, vCapFrac: number, tRef: number, tTarget: number, tModel: number, atBound: boolean }}
 *   tRef / tTarget / tModel are model seconds, not measured laps
 */
export function paceSolve(track, stats, persona, skill) {
  const beta = persona && typeof persona.beta === 'number' ? persona.beta : 1;
  const sk = clamp(skill, SKILL_MIN, SKILL_MAX);
  const key = `${track.key || track.id}|${track.L}|${statsKey(stats)}|${beta}|${Math.round(sk * 2000)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const tRef = modelLap(track, stats, REF_RHO_STAR, 1);
  const ratio = 1 + PACE_CAL * (1 / paceFactor(sk) - 1);
  const tTarget = tRef * ratio;
  let lo = RHO_STAR_MIN;
  let hi = RHO_STAR_MAX;
  let rho = 0;
  let vCapFrac = 1;
  let tModel = 0;
  let atBound = false;
  const tHi = modelLap(track, stats, hi, beta);
  const tLo = modelLap(track, stats, lo, beta);
  if (tHi >= tTarget) {
    // Even the highest ratio is not quick enough: stay at the bound (03 §13 test 5 accepts this).
    rho = hi;
    tModel = tHi;
    atBound = true;
  } else if (tLo <= tTarget) {
    // No corner limits this car here: cap the straight-line speed instead (1.6.2, last paragraph).
    rho = lo;
    let a = 0.80;
    let b = 1.0;
    tModel = tLo;
    if (modelLap(track, stats, lo, beta, a) <= tTarget) {
      vCapFrac = a;
      atBound = true;
    } else {
      for (let it = 0; it < PACE_MODEL_STEPS; it++) {
        const m = 0.5 * (a + b);
        const t = modelLap(track, stats, lo, beta, m);
        if (t > tTarget) a = m; else b = m;
        tModel = t;
      }
      vCapFrac = 0.5 * (a + b);
    }
  } else {
    // Lap time falls as ρ* rises: bisection (the model costs about a tenth of a millisecond per call).
    for (let it = 0; it < PACE_MODEL_STEPS; it++) {
      const m = 0.5 * (lo + hi);
      const t = modelLap(track, stats, m, beta);
      if (t > tTarget) lo = m; else hi = m;
      tModel = t;
    }
    rho = 0.5 * (lo + hi);
  }
  const out = Object.freeze({ rho, vCapFrac, tRef, tTarget, tModel, atBound });
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, out);
  return out;
}

/** Forget every cached solve (tests). */
export function clearPaceCache() {
  cache.clear();
}
