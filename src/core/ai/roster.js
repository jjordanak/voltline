// Voltline — the 24 named drivers (03-competitive.md §1.17), their mistake profiles, the rival signatures of
// section 2 and the skill tables of 1.6.1. Data and small pure functions only.

import { clamp } from '../math.js';
import { SKILL_MIN, SKILL_MAX } from './constants.js';

/** Mistake types in the fixed order used by the weight tables. */
export const MISTAKE_TYPES = Object.freeze(['overcook', 'lateBrake', 'earlyLift', 'slowExit', 'missedLane', 'boostMisfire']);

/** Mistake profiles (weights, sum 100) in MISTAKE_TYPES order. */
export const MISTAKE_PROFILES = Object.freeze({
  steady: Object.freeze([10, 10, 45, 30, 5, 0]),
  charger: Object.freeze([20, 40, 5, 20, 10, 5]),
  blocker: Object.freeze([15, 15, 20, 35, 10, 5]),
  wild: Object.freeze([35, 20, 0, 10, 10, 25]),
  drafter: Object.freeze([20, 20, 15, 20, 20, 5]),
  allround: Object.freeze([20, 20, 20, 20, 10, 10]),
});

const CARS_STEADY = { C: 'thimble', B: 'skitter', A: 'cathode', S: 'arclight' };

// id, name, tag, rating, pools, profile, cars C/B/A/S, aggr, defend, consist, composure, beta, dive, draft, boost,
// startShift, hue, traits
const ROWS = [
  ['dot', 'Dot Marlowe', 'retired clockmaker, never in a hurry', 780, [1], 'steady', CARS_STEADY,
    0.15, 0.10, 0.70, 0.40, 0.88, 0.0, 0.3, 'saver', 0.04, 45, []],
  ['benny', 'Benny Quill', 'sends it into every corner, comes out of about half', 830, [1], 'wild',
    { C: 'ratchet', B: 'anvil', A: 'glint', S: 'nullpoint' },
    0.80, 0.20, 0.20, 0.30, 0.98, 0.6, 0.5, 'wild', -0.02, 5, ['hothead']],
  ['ines', 'Ines Calloway', 'lives in your slipstream', 880, [1], 'drafter',
    { C: 'nib', B: 'filament', A: 'glint', S: 'arclight' },
    0.45, 0.30, 0.55, 0.55, 0.93, 0.2, 0.9, 'standard', 0, 190, []],
  ['tomas', 'Tomas Brink', 'parks on the inside line', 930, [1, 2], 'blocker',
    { C: 'ratchet', B: 'anvil', A: 'cathode', S: 'nullpoint' },
    0.40, 0.80, 0.60, 0.60, 0.92, 0.1, 0.3, 'standard', 0, 25, []],
  ['wren', 'Wren Abara', 'brakes when she sees the apex', 980, [1, 2], 'charger',
    { C: 'nib', B: 'skitter', A: 'glint', S: 'arclight' },
    0.70, 0.35, 0.50, 0.50, 1.00, 0.8, 0.4, 'early', -0.03, 150, []],
  ['hollis', 'Hollis Pike', 'has not surprised anyone in years', 1030, [1, 2], 'steady',
    { C: 'thimble', B: 'filament', A: 'cathode', S: 'arclight' },
    0.30, 0.40, 0.85, 0.75, 0.90, 0.1, 0.5, 'saver', 0.01, 215, []],
  ['pip', 'Pip Tamsin', 'the Tinkerer', 1080, [1, 6], 'steady', CARS_STEADY,
    0.20, 0.10, 0.90, 0.65, 0.88, 0.0, 0.4, 'saver', -0.02, 40, []],
  ['mika', 'Mika Sorrel', 'good at everything, best at nothing', 1120, [2, 3], 'allround',
    { C: 'nib', B: 'filament', A: 'glint', S: 'nullpoint' },
    0.50, 0.50, 0.65, 0.60, 0.95, 0.4, 0.6, 'standard', 0, 280, []],
  ['dario', 'Dario Fenn', 'thinks lifting is a rumour', 1165, [2, 3], 'wild',
    { C: 'ratchet', B: 'anvil', A: 'glint', S: 'nullpoint' },
    0.85, 0.40, 0.35, 0.35, 0.99, 0.7, 0.5, 'early', -0.04, 340, ['hothead']],
  ['roxy', 'Roxy Halide', 'the Arcade Kid', 1210, [2, 6], 'wild',
    { C: 'ratchet', B: 'anvil', A: 'glint', S: 'nullpoint' },
    0.90, 0.30, 0.30, 0.20, 0.97, 0.5, 0.6, 'wild', -0.03, 315, ['pusher', 'hothead']],
  ['lux', 'Lux Okonjo', 'only ever leads the last straight', 1250, [2, 3], 'drafter', CARS_STEADY,
    0.55, 0.35, 0.70, 0.70, 0.94, 0.3, 1.0, 'standard', 0, 170, []],
  ['arvid', 'Arvid Stroud', 'makes his car very wide', 1295, [3, 4], 'blocker',
    { C: 'nib', B: 'anvil', A: 'cathode', S: 'nullpoint' },
    0.45, 0.85, 0.70, 0.65, 0.92, 0.2, 0.3, 'standard', 0.01, 100, []],
  ['jun', 'Jun Okabe', 'the Night Owl', 1340, [3, 6], 'charger',
    { C: 'nib', B: 'filament', A: 'glint', S: 'arclight' },
    0.75, 0.45, 0.70, 0.70, 1.00, 1.0, 0.5, 'standard', -0.02, 265, []],
  ['nell', 'Nell Castellan', 'tidy to a fault', 1380, [3, 4], 'steady', CARS_STEADY,
    0.35, 0.30, 0.90, 0.80, 0.90, 0.1, 0.6, 'saver', 0, 200, []],
  ['kofi', 'Kofi Lanz', 'leans on people', 1415, [3, 4], 'charger',
    { C: 'ratchet', B: 'filament', A: 'glint', S: 'nullpoint' },
    0.80, 0.50, 0.60, 0.55, 1.00, 0.9, 0.4, 'early', -0.03, 20, ['pusher']],
  ['sable', 'Sable Reyes', 'the Wall', 1450, [4, 6], 'blocker',
    { C: 'ratchet', B: 'anvil', A: 'cathode', S: 'nullpoint' },
    0.50, 1.00, 0.80, 0.85, 0.93, 0.3, 0.3, 'standard', 0, 15, ['reads']],
  ['yara', 'Yara Voss', 'waits, then goes', 1490, [4, 5], 'drafter',
    { C: 'nib', B: 'skitter', A: 'glint', S: 'arclight' },
    0.65, 0.45, 0.75, 0.75, 0.96, 0.4, 1.0, 'standard', -0.01, 130, []],
  ['emeric', 'Emeric Dunn', 'the textbook', 1530, [4, 5], 'allround',
    { C: 'thimble', B: 'filament', A: 'cathode', S: 'nullpoint' },
    0.55, 0.60, 0.80, 0.70, 0.95, 0.5, 0.6, 'standard', 0, 230, []],
  ['sunniva', 'Sunniva Rask', 'cold hands, perfect laps', 1570, [4, 5], 'steady', CARS_STEADY,
    0.40, 0.40, 0.95, 0.90, 0.91, 0.2, 0.5, 'saver', 0, 180, []],
  ['teo', 'Teo Marchetti', 'fastest car control in the paddock, least patience', 1610, [5, 6], 'wild',
    { C: 'ratchet', B: 'anvil', A: 'glint', S: 'nullpoint' },
    0.90, 0.55, 0.55, 0.45, 0.99, 0.8, 0.6, 'wild', -0.04, 355, ['hothead']],
  ['freya', 'Freya Isdal', 'the Metronome', 1650, [5, 6], 'steady', CARS_STEADY,
    0.30, 0.00, 1.00, 1.00, 0.94, 0.0, 0.4, 'saver', -0.01, 195, []],
  ['priya', 'Priya Kestrel', 'the latest brakes outside the Rooftop', 1695, [5, 6], 'charger',
    { C: 'nib', B: 'filament', A: 'glint', S: 'arclight' },
    0.80, 0.60, 0.80, 0.80, 1.00, 0.9, 0.6, 'standard', -0.03, 300, []],
  ['ansel', 'Ansel Rook', 'the last door before the Champion', 1740, [5, 6], 'blocker',
    { C: 'ratchet', B: 'anvil', A: 'cathode', S: 'nullpoint' },
    0.60, 0.90, 0.85, 0.85, 0.94, 0.4, 0.5, 'standard', 0, 240, []],
  ['cas', 'Cas Halloran', 'the Champion', 1800, [6], 'allround',
    { C: 'nib', B: 'filament', A: 'glint', S: 'nullpoint' },
    0.75, 0.70, 0.90, 0.95, 0.97, 0.6, 0.8, 'standard', -0.03, 50, ['reads']],
];

/**
 * Rival signatures (03 §2): fixed overrides that are active wherever the driver appears.
 *   gMin            fixed following gap, metres
 *   laneEps         lane indecision override
 *   personaK        mistake-rate multiplier
 *   sigmaC / sigmaB multipliers on the judgement and brake-point noise
 *   govFloor        governor floor
 *   noDefendWithin  never defends against a car closer than this (leaves the door open)
 *   bump            may bump on straights (1.9)
 *   pressMul        extra mistake multiplier while under pressure (on top of 1.7's composure factor); Roxy's
 *                   "pressure makes her worse" tell (03 §2: 0.6–1.4 self-inflicted deslots per duel when
 *                   followed closely; measured 0.1–0.3 without it, R1-CORE-04)
 *   diveBoost       fires a cell regardless of reserve when within 12 m at the last zone before a hairpin
 *   coverInside     the defensive move is always "cover the inside"
 *   exitDelay       throttle comes this late after the apex of a severity ≥ 4 corner, seconds
 *   mirror          the one move per zone is always used and mirrors the attacker (no draw)
 *   attackLoss      changes lane to attack only when the traffic loss exceeds this, seconds
 *   adaptiveCover   pre-covers the lane the attacker used most at this zone
 *   reserveCell     keeps one cell until the final lap unless defending
 */
const SIGNATURES = {
  pip: { league: 1, signature: 'Measure twice', gMin: 3.0, laneEps: 0, noDefendWithin: 12 },
  roxy: { league: 2, signature: 'Button masher', personaK: 1.6, bump: true, pressMul: 2.5 },
  jun: { league: 3, signature: 'Inside dive', sigmaB: 0.5, diveBoost: true, coverInside: true, exitDelay: 0.12 },
  sable: { league: 4, signature: 'Mirror', mirror: true, blockBudget: 3 },
  freya: { league: 5, signature: 'Clockwork', sigmaC: 0.4, sigmaB: 0.4, personaK: 0.2, govFloor: 0.60, attackLoss: 0.25 },
  cas: { league: 6, signature: 'Reads you', personaK: 0.5, adaptiveCover: true, reserveCell: true, blockBudget: 2 },
};

function buildDriver(row) {
  const [id, name, tag, rating, pools, profile, cars, aggr, defend, consist, composure, beta, dive, draft, boost,
    startShift, hue, traits] = row;
  const sig = SIGNATURES[id] || null;
  const blockBudget = sig && sig.blockBudget ? sig.blockBudget : (defend >= 0.7 ? 2 : 1);
  return Object.freeze({
    id, name, tag, rating,
    pools: Object.freeze(pools.slice()),
    cars: Object.freeze({ ...cars }),
    hue,
    persona: Object.freeze({
      aggr, defend, consist, composure, beta, dive, draft, boost, startShift, profile,
      traits: Object.freeze(traits.slice()), blockBudget,
    }),
    rival: sig ? Object.freeze({ ...sig }) : null,
  });
}

/** The 24 drivers in rating order (lowest first). */
export const ROSTER = Object.freeze(ROWS.map(buildDriver));

const BY_ID = Object.freeze(Object.fromEntries(ROSTER.map((d) => [d.id, d])));

/** Ids of the six rivals in league order. */
export const RIVAL_IDS = Object.freeze(['pip', 'roxy', 'jun', 'sable', 'freya', 'cas']);

/**
 * A roster driver by id (accepts 'ai:jun' as well as 'jun').
 * @param {string} id
 * @returns {object|null} frozen driver record of 03 §1.17
 */
export function getDriver(id) {
  if (typeof id !== 'string') return null;
  const key = id.indexOf('ai:') === 0 ? id.slice(3) : id;
  return Object.prototype.hasOwnProperty.call(BY_ID, key) ? BY_ID[key] : null;
}

/**
 * Drivers whose pools contain a career league, in rating order (lowest first).
 * @param {number} league 1..6
 * @returns {object[]}
 */
export function leaguePool(league) {
  return ROSTER.filter((d) => d.pools.indexOf(league) >= 0);
}

/** A neutral personality: the acceptance tests of 03 §13 and scripted "human" stand-ins use it. */
export const NEUTRAL_PERSONA = Object.freeze({
  aggr: 0.5, defend: 0.5, consist: 0.5, composure: 0.5, beta: 0.95, dive: 0.3, draft: 0.5, boost: 'standard',
  startShift: 0, profile: 'allround', traits: Object.freeze([]), blockBudget: 1,
});

/** The REF bot's fixed personality (03 §1.6.3). */
export const REF_PERSONA = Object.freeze({
  aggr: 0.8, defend: 0, consist: 1, composure: 1, beta: 1.0, dive: 0, draft: 0.5, boost: 'early',
  startShift: 0, profile: 'steady', traits: Object.freeze([]), blockBudget: 0,
});

/** The traffic driver's personality (03 §1.13.4): follows at aggression 0, nothing else. */
export const TRAFFIC_PERSONA = Object.freeze({
  aggr: 0, defend: 0, consist: 1, composure: 1, beta: 0.92, dive: 0, draft: 0, boost: 'saver',
  startShift: 0, profile: 'steady', traits: Object.freeze([]), blockBudget: 0,
});

// ---- 1.6.1 what skill sets -----------------------------------------------------------------------------------------

const M_TABLE = [[0.45, 0.060], [0.50, 0.050], [0.60, 0.038], [0.70, 0.028], [0.80, 0.020], [0.90, 0.014],
  [1.00, 0.010], [1.10, 0.007]];

/**
 * Mistake chance per corner for a skill (table of 1.6.1, linear between rows).
 * @param {number} skill
 * @returns {number} probability per corner
 */
export function mistakeChance(skill) {
  const s = clamp(skill, SKILL_MIN, SKILL_MAX);
  for (let i = 1; i < M_TABLE.length; i++) {
    if (s <= M_TABLE[i][0]) {
      const a = M_TABLE[i - 1];
      const b = M_TABLE[i];
      return a[1] + ((b[1] - a[1]) * (s - a[0])) / (b[0] - a[0]);
    }
  }
  return M_TABLE[M_TABLE.length - 1][1];
}

/**
 * Everything skill sets apart from the target ratio (1.6.1).
 * @param {number} skill 0.45 … 1.10
 * @returns {{ skill: number, u: number, rho0: number, sigmaC: number, sigmaB: number, tauP: number,
 *   startMean: number, laneEps: number, mistake: number }} rho0 is the initial guess 1.02·(0.86 + 0.14·skill)³
 */
export function skillParams(skill) {
  const s = clamp(skill, SKILL_MIN, SKILL_MAX);
  const u = clamp((s - 0.5) / 0.5, 0, 1.2);
  const k = 0.86 + 0.14 * s;
  const sc = 0.030 - 0.022 * u;
  const sb = 0.060 - 0.045 * u;
  const tp = 0.34 - 0.20 * u;
  const le = 0.25 - 0.20 * u;
  return {
    skill: s,
    u,
    rho0: 1.02 * k * k * k,
    sigmaC: sc > 0.006 ? sc : 0.006,
    sigmaB: sb > 0.010 ? sb : 0.010,
    tauP: tp > 0.12 ? tp : 0.12,
    startMean: 0.30 - 0.16 * u,
    laneEps: le > 0.03 ? le : 0.03,
    mistake: mistakeChance(s),
  };
}
