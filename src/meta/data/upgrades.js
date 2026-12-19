// Voltline meta — upgrade tracks, price lists and tuning coefficients (02 §4, §5; gear top speed per SPEC §1).

/** The six upgrade tracks, in the order used everywhere (save keys, explicit level arrays). */
export const UPGRADE_TRACKS = ['motor', 'tires', 'magnet', 'brakes', 'cap', 'chassis'];

/** Highest level of every track. */
export const MAX_LEVEL = 6;

/**
 * Effect per level, as fractions added inside the stat's bracket (02 §4.1, §4.2).
 * `mass` is negative: each Chassis level removes 2.5 % of the mass used for acceleration.
 */
export const UPGRADE_INFO = {
  motor: { name: 'Motor', effects: { motor: 0.035, topSpeed: 0.010 },
    feel: 'Faster out of corners, slightly higher top end' },
  tires: { name: 'Tires', effects: { grip: 0.025 },
    feel: 'Later lift, higher corner speed, the edge moves up' },
  magnet: { name: 'Magnet / Guide', effects: { stability: 0.060, stabilityRecovery: 0.050 },
    feel: 'More time over the limit before a deslot' },
  brakes: { name: 'Brakes', effects: { braking: 0.050 },
    feel: 'Shorter braking distances' },
  cap: { name: 'Boost Capacitor', effects: { boostCap: 0.060, boostCharge: 0.040 },
    feel: 'Longer boosts, available more often' },
  chassis: { name: 'Chassis', effects: { mass: -0.025, topSpeed: 0.010 },
    feel: 'Lighter and cleaner through the air' },
};

/** Flavour names of the levels, in pairs (index = level - 1). */
export const LEVEL_NAMES = ['Street', 'Street', 'Sport', 'Sport', 'Race', 'Race'];

/** Cost base per level (index = level - 1). Sum 1,800. */
export const LEVEL_BASE = [50, 90, 160, 280, 470, 750];
/** Track weights. */
export const TRACK_WEIGHT = { motor: 1.30, tires: 1.20, magnet: 0.90, brakes: 0.80, cap: 0.90, chassis: 1.10 };
/** Class multipliers. */
export const CLASS_MULT = { C: 1.0, B: 2.4, A: 5.0, S: 12.0 };

const TRACK_WEIGHT_X100 = { motor: 130, tires: 120, magnet: 90, brakes: 80, cap: 90, chassis: 110 };
const CLASS_MULT_X10 = { C: 10, B: 24, A: 50, S: 120 };

/**
 * The shipped price lists (02 §4.3). Cars of one class share a list. Index = level - 1.
 * These literals are what the game charges; a test proves they equal `upgradeCostFormula`.
 */
export const PRICE_LIST = {
  C: {
    motor: [70, 120, 210, 360, 610, 980],
    tires: [60, 110, 190, 340, 560, 900],
    magnet: [50, 80, 140, 250, 420, 680],
    brakes: [40, 70, 130, 220, 380, 600],
    cap: [50, 80, 140, 250, 420, 680],
    chassis: [60, 100, 180, 310, 520, 830],
  },
  B: {
    motor: [160, 280, 500, 870, 1470, 2340],
    tires: [140, 260, 460, 810, 1350, 2160],
    magnet: [110, 190, 350, 600, 1020, 1620],
    brakes: [100, 170, 310, 540, 900, 1440],
    cap: [110, 190, 350, 600, 1020, 1620],
    chassis: [130, 240, 420, 740, 1240, 1980],
  },
  A: {
    motor: [330, 590, 1040, 1820, 3060, 4880],
    tires: [300, 540, 960, 1680, 2820, 4500],
    magnet: [230, 410, 720, 1260, 2120, 3380],
    brakes: [200, 360, 640, 1120, 1880, 3000],
    cap: [230, 410, 720, 1260, 2120, 3380],
    chassis: [280, 500, 880, 1540, 2590, 4130],
  },
  S: {
    motor: [780, 1400, 2500, 4370, 7330, 11700],
    tires: [720, 1300, 2300, 4030, 6770, 10800],
    magnet: [540, 970, 1730, 3020, 5080, 8100],
    brakes: [480, 860, 1540, 2690, 4510, 7200],
    cap: [540, 970, 1730, 3020, 5080, 8100],
    chassis: [660, 1190, 2110, 3700, 6200, 9900],
  },
};

/**
 * cost = round10(LEVEL_BASE[level] x TRACK_WEIGHT[track] x CLASS_MULT[class]), in integer arithmetic so that
 * halves round up identically everywhere (02 §15.3 check 4).
 * @param {string} track one of UPGRADE_TRACKS
 * @param {number} level the level being bought, 1..6
 * @param {string} classId 'C' | 'B' | 'A' | 'S'
 * @returns {number}
 */
export function upgradeCostFormula(track, level, classId) {
  const n = LEVEL_BASE[level - 1] * TRACK_WEIGHT_X100[track] * CLASS_MULT_X10[classId]; // x1000
  return Math.max(10, Math.floor((n + 5000) / 10000) * 10);
}

/**
 * Price of buying `level` of `track` for a car of `classId` (the shipped literal).
 * @param {string} track
 * @param {number} level 1..6
 * @param {string} classId
 * @returns {number} coins, or NaN for an unknown track, level or class
 */
export function upgradeCost(track, level, classId) {
  const list = PRICE_LIST[classId] && PRICE_LIST[classId][track];
  if (!list || !Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return NaN;
  return list[level - 1];
}

/**
 * Coins needed to take a car of `classId` from the given levels to uniform level `target`.
 * @param {string} classId
 * @param {number} target 0..6
 * @param {Object<string, number>} [levels] current levels per track (default all 0)
 * @returns {number}
 */
export function costToUniform(classId, target, levels = {}) {
  let sum = 0;
  for (const track of UPGRADE_TRACKS) {
    for (let l = (levels[track] || 0) + 1; l <= target; l++) sum += upgradeCost(track, l, classId);
  }
  return sum;
}

// ---------------------------------------------------------------------------------------------------------------
// Tuning (02 §5). Two sliders, integer steps -4 .. +4, default 0.

export const TUNE_MIN = -4;
export const TUNE_MAX = 4;

/**
 * Gear ratio: negative = short gearing (punch), positive = tall gearing (top end).
 * gearAccel = 1 - 0.040 g; gearTop = 1 + 0.010 g (SPEC §1 ruling: 01 §15.8 replaces 02's 0.025).
 */
export const GEAR_COEF = { accel: -0.040, top: 0.010 };

/**
 * Magnet strength: negative = weak (free rolling), positive = strong (planted, draggy).
 * magGrip = 1 + 0.015 m; magTop = 1 - 0.015 m; magAccel = 1 - 0.010 m; magCharge = 1 - 0.030 m.
 */
export const MAGNET_COEF = { grip: 0.015, top: -0.015, accel: -0.010, charge: -0.030 };

/** Feature id (see unlock schedule) that unlocks each slider. */
export const TUNE_UNLOCK = { gear: 'tuning.gear', magnet: 'tuning.magnet' };
