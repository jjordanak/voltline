// Voltline — the human-shaped errors of an AI driver (03-competitive.md §1.7, §1.8): per-corner judgement
// noise, brake-point timing noise and the mistake draw, all made once per lap from the driver's own generator in
// a fixed order (corners in index order, eleven draws per corner whatever the outcome).

import { clamp } from '../math.js';
import { CORNER_F_MIN, CORNER_F_MAX, EB_MAX, MISTAKE_CAP } from './constants.js';
import { MISTAKE_PROFILES } from './roster.js';

/** Mistake type codes stored per corner (0 = none); the order is MISTAKE_TYPES of roster.js plus one. */
export const MK_NONE = 0;
export const MK_OVERCOOK = 1;
export const MK_LATE_BRAKE = 2;
export const MK_EARLY_LIFT = 3;
export const MK_SLOW_EXIT = 4;
export const MK_MISSED_LANE = 5;
export const MK_BOOST_MISFIRE = 6;

/**
 * Going in too fast (overcook, lateBrake, boostMisfire) has two outcomes, drawn with the mistake. A SLIDE is
 * entered at ρm in MK_SLIDE_RHO (a late braker also MK_SLIDE_EB seconds late), noticed after the perception
 * delay and caught; the rest of the corner is then taken with care. A LOST corner is entered at ρm in
 * MK_LOST_RHO (MK_LOST_EB late) and the driver reacts MK_LOST_DELAY seconds later than usual, which in a real
 * corner is too late. 03 §1.8 gives one range (1.05 … 1.30) and leaves the split to reaction time; in the real
 * sim that range is caught by every driver in nearly every corner (measured: 3–6 % deslots), so the split is
 * made explicit and its share is the knob for the deslot rates of 03 §1.8.
 */
export const MK_SLIDE_RHO = Object.freeze([1.05, 1.18]);
export const MK_LOST_RHO = Object.freeze([1.35, 1.60]);
export const MK_SLIDE_EB = Object.freeze([0.04, 0.10]);
export const MK_LOST_EB = Object.freeze([0.15, 0.30]);
export const MK_LOST_P = 0.55;
export const MK_LOST_P_BOOST = 0.65;
/** The share falls with skill: × (1 − MK_LOST_SKILL·u), u = 0 at skill 0.50 and 1 at 1.00 (quicker hands). */
export const MK_LOST_SKILL = 0.40;
export const MK_LOST_DELAY = 0.45;

/**
 * Approximately normal draw with standard deviation 1 from four uniforms (range ±3.46), no transcendentals.
 * @param {{ next: () => number }} rng
 * @returns {number}
 */
export function n4(rng) {
  return (rng.next() + rng.next() + rng.next() + rng.next() - 2) * 1.7320508;
}

/**
 * Draw the coming lap: for every corner its judgement factor, its brake-point error and whether (and how) the
 * driver gets it wrong.
 * @param {{ rng: object, sigmaC: number, sigmaB: number, consist: number, composure: number, mistake: number,
 *   personaK: number, profile: string|number[], lostK?: number, pressMul?: number, noise: boolean,
 *   mistakes: boolean }} cfg the driver's noise settings (`mistake` = chance per corner from skill; `profile` =
 *   a name of MISTAKE_PROFILES or six weights; `lostK` = multiplier on the share of lost corners; `pressMul` =
 *   a rival's extra mistake multiplier under pressure)
 * @param {{ cornerF: Float64Array, eb: Float64Array, kind: Uint8Array, param: Float64Array, aux: Float64Array,
 *   lost: Uint8Array }} lap arrays of one entry per corner, overwritten (param: ρm, corner factor or seconds by
 *   kind; aux: seconds late for a late braker; lost: 1 = the corner is lost, not just a slide)
 * @param {boolean} pressure whether the driver is under pressure at the line
 * @param {number} rattleK mistake multiplier while rattled or angry (1 otherwise)
 * @returns {object} lap
 */
export function drawLap(cfg, lap, pressure, rattleK) {
  const n = lap.cornerF.length;
  if (!cfg.noise) {
    for (let c = 0; c < n; c++) {
      lap.cornerF[c] = 1;
      lap.eb[c] = 0;
      lap.kind[c] = MK_NONE;
      lap.param[c] = 0;
      lap.aux[c] = 0;
      lap.lost[c] = 0;
    }
    return lap;
  }
  const rng = cfg.rng;
  const conK = 1.5 - cfg.consist;
  const pressK = pressure ? 1 + 0.8 * (0.5 - cfg.composure) : 1;
  const pressMul = pressure && cfg.pressMul ? cfg.pressMul : 1;
  let mEff = cfg.mistake * (1.6 - 1.2 * cfg.consist) * pressK * pressMul * rattleK * cfg.personaK;
  if (mEff > MISTAKE_CAP) mEff = MISTAKE_CAP;
  const lostK = cfg.lostK === undefined ? 1 : cfg.lostK;
  const weights = Array.isArray(cfg.profile) ? cfg.profile : (MISTAKE_PROFILES[cfg.profile] || MISTAKE_PROFILES.allround);
  for (let c = 0; c < n; c++) {
    lap.cornerF[c] = clamp(1 + cfg.sigmaC * conK * pressK * n4(rng), CORNER_F_MIN, CORNER_F_MAX);
    lap.eb[c] = clamp(cfg.sigmaB * conK * pressK * n4(rng), -EB_MAX, EB_MAX);
    const u = rng.next();
    const pick = rng.next() * 100;
    const x = rng.next();
    let kind = MK_NONE;
    let param = 0;
    let aux = 0;
    let lost = 0;
    if (cfg.mistakes && u < mEff) {
      let acc = 0;
      kind = MK_BOOST_MISFIRE;
      for (let k = 0; k < weights.length; k++) {
        acc += weights[k];
        if (pick < acc) {
          kind = k + 1;
          break;
        }
      }
      if (kind === MK_OVERCOOK || kind === MK_LATE_BRAKE || kind === MK_BOOST_MISFIRE) {
        // Two outcomes of going in too fast: a slide that is caught, or a corner that is lost.
        const pLost = (kind === MK_BOOST_MISFIRE ? MK_LOST_P_BOOST : MK_LOST_P) * lostK;
        if (x < pLost) {
          const t = x / pLost;
          lost = 1;
          param = MK_LOST_RHO[0] + (MK_LOST_RHO[1] - MK_LOST_RHO[0]) * t;                 // ρm
          if (kind === MK_LATE_BRAKE) aux = MK_LOST_EB[0] + (MK_LOST_EB[1] - MK_LOST_EB[0]) * t;   // seconds late
        } else {
          const t = (x - pLost) / (1 - pLost);
          param = MK_SLIDE_RHO[0] + (MK_SLIDE_RHO[1] - MK_SLIDE_RHO[0]) * t;
          if (kind === MK_LATE_BRAKE) aux = MK_SLIDE_EB[0] + (MK_SLIDE_EB[1] - MK_SLIDE_EB[0]) * t;
        }
        if (kind === MK_BOOST_MISFIRE && param < 1.10) param = 1.10;
      } else if (kind === MK_EARLY_LIFT) param = 0.88 + 0.06 * x;   // corner factor
      else if (kind === MK_SLOW_EXIT) param = 0.25 + 0.35 * x;      // seconds of hesitation
    }
    lap.aux[c] = aux;
    lap.lost[c] = lost;
    lap.kind[c] = kind;
    lap.param[c] = param;
  }
  return lap;
}
