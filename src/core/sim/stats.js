// Voltline — the stat adapter of 01-gameplay.md §2.1 / §2.2: EffectiveStats (multipliers from meta) → CarStats
// (absolute physical values the sim works with), plus the values derived once at race start.

import {
  BASE_ACCEL, BASE_VTOP, BASE_GRIP, BASE_BRAKE, BASE_STAB, BASE_STAB_REC, BASE_BOOST_DUR,
  BOOST_POW, BOOST_TOP, AERO, DRAG_ROLL, MAG_DRAG, MOTOR_RAMP, MOTOR_RAMP_REF, MOTOR_RAMP_LO, MOTOR_RAMP_HI,
} from '../constants.js';
import { clamp } from '../math.js';

/**
 * Range of every CarStats value the sim is specified to accept (01 §2.1). Informational: `checkStats` only
 * enforces positivity and the motor validity rule, `statsOutOfRange` reports values outside this table.
 * @type {Object<string, number[]>}
 */
export const STAT_RANGE = Object.freeze({
  accel: Object.freeze([18, 85]),
  vTop: Object.freeze([38, 95]),
  grip: Object.freeze([20, 48]),
  brake: Object.freeze([22, 55]),
  stabMax: Object.freeze([0.8, 1.7]),
  stabRec: Object.freeze([0.4, 0.8]),
  boostDur: Object.freeze([1.0, 2.5]),
  chargeMul: Object.freeze([0.8, 1.5]),
  mass: Object.freeze([0.8, 1.3]),
});

const BASE_KEYS = ['accel', 'vTop', 'grip', 'brake', 'stabMax', 'stabRec', 'boostDur', 'chargeMul', 'mass'];

/**
 * Fill the derived values of 01 §2.2 on a CarStats object (in place).
 * @param {object} s CarStats with accel, vTop, grip, brake, stabMax, stabRec, boostDur, chargeMul, mass
 * @returns {object} the same object with c0, vFree, vTopB, vFreeB, motorRamp set
 */
export function deriveStats(s) {
  s.c0 = DRAG_ROLL + MAG_DRAG * s.accel;
  s.vFree = s.vTop / (1 - (s.c0 + AERO * s.vTop * s.vTop) / s.accel);
  s.vTopB = BOOST_TOP * s.vTop;
  s.vFreeB = s.vTopB / (1 - (s.c0 + AERO * s.vTopB * s.vTopB) / (s.accel * BOOST_POW));
  s.motorRamp = MOTOR_RAMP * clamp(s.accel / MOTOR_RAMP_REF, MOTOR_RAMP_LO, MOTOR_RAMP_HI);
  return s;
}

/**
 * The adapter of 01 §2.1: dimensionless EffectiveStats (1.00 = a stock Nib, 02 §1.6) → absolute CarStats,
 * including the derived values of §2.2. Missing multipliers count as 1.
 * @param {{ motor?: number, topSpeed?: number, grip?: number, stability?: number, stabilityRecovery?: number,
 *   braking?: number, boostCap?: number, boostCharge?: number, mass?: number, contactMass?: number }} e
 * @returns {{ accel: number, vTop: number, grip: number, brake: number, stabMax: number, stabRec: number,
 *   boostDur: number, chargeMul: number, mass: number, c0: number, vFree: number, vTopB: number, vFreeB: number,
 *   motorRamp: number }}
 */
export function statsFromEffective(e) {
  const m = (x) => (typeof x === 'number' ? x : 1);
  const eff = e || {};
  return deriveStats({
    accel: (BASE_ACCEL * m(eff.motor)) / m(eff.mass),
    vTop: BASE_VTOP * m(eff.topSpeed),
    grip: BASE_GRIP * m(eff.grip),
    brake: BASE_BRAKE * m(eff.braking),
    stabMax: BASE_STAB * m(eff.stability),
    stabRec: BASE_STAB_REC * m(eff.stabilityRecovery),
    boostDur: BASE_BOOST_DUR * m(eff.boostCap),
    chargeMul: m(eff.boostCharge),
    mass: m(eff.contactMass),
  });
}

/**
 * Absolute CarStats from nine absolute values (tools, tests, AI specs). Unspecified values take the baseline.
 * @param {object} [abs] any of accel, vTop, grip, brake, stabMax, stabRec, boostDur, chargeMul, mass
 * @returns {object} CarStats with derived values
 */
export function makeStats(abs) {
  const a = abs || {};
  const pick = (k, def) => (typeof a[k] === 'number' ? a[k] : def);
  return deriveStats({
    accel: pick('accel', BASE_ACCEL),
    vTop: pick('vTop', BASE_VTOP),
    grip: pick('grip', BASE_GRIP),
    brake: pick('brake', BASE_BRAKE),
    stabMax: pick('stabMax', BASE_STAB),
    stabRec: pick('stabRec', BASE_STAB_REC),
    boostDur: pick('boostDur', BASE_BOOST_DUR),
    chargeMul: pick('chargeMul', 1),
    mass: pick('mass', 1),
  });
}

/**
 * Accept either shape: an EffectiveStats (multipliers; recognised by the absence of `accel`) or a CarStats
 * (absolute; recognised by `accel`). Always returns a fresh CarStats with derived values.
 * @param {object} x EffectiveStats or CarStats
 * @returns {object} CarStats
 */
export function resolveStats(x) {
  if (x && typeof x.accel === 'number') return makeStats(x);
  return statsFromEffective(x);
}

/**
 * Names of the stats that fall outside the accepted range of 01 §2.1.
 * @param {object} stats CarStats
 * @returns {string[]}
 */
export function statsOutOfRange(stats) {
  const out = [];
  for (const k of BASE_KEYS) {
    const r = STAT_RANGE[k];
    if (!(stats[k] >= r[0] - 1e-9 && stats[k] <= r[1] + 1e-9)) out.push(k);
  }
  return out;
}

/**
 * Assert what the motor model needs (01 §2.1): every value finite and positive, and
 * DRAG_ROLL + 0.06·accel + AERO·vTop² ≤ 0.6·accel. Throws an Error naming the car otherwise.
 * @param {object} stats CarStats
 * @param {string} [who] label for the message
 * @returns {object} stats
 */
export function checkStats(stats, who) {
  for (const k of BASE_KEYS) {
    const v = stats[k];
    if (!(typeof v === 'number' && v > 0 && v < 1e6)) throw new Error(`car stats${who ? ' of ' + who : ''}: bad ${k} (${v})`);
  }
  const lhs = DRAG_ROLL + MAG_DRAG * stats.accel + AERO * stats.vTop * stats.vTop;
  if (lhs > 0.6 * stats.accel + 1e-9) {
    throw new Error(`car stats${who ? ' of ' + who : ''}: drag at top speed (${lhs.toFixed(2)}) exceeds 0.6·accel ` +
      `(${(0.6 * stats.accel).toFixed(2)}); accel ${stats.accel}, vTop ${stats.vTop} (01 §2.1 validity rule)`);
  }
  return stats;
}
