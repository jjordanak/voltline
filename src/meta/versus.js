// Voltline meta — local versus, two players on one device (03-competitive.md §7): the setup and its options, the
// RaceConfig of every race of a series (even cars, Power and start-delay handicaps, lanes swapped every race, AI
// fillers), the best-of series state and the one commit per series. No DOM. No coins (02 §6.2.5).
//
// For the mode controller:
//   options = versusOptions(save)                          what the setup screen may offer, and the last setup
//   series  = versusSeriesStart(save, setup)               normalises the setup, score 0 : 0
//   config  = versusNext(series)                           RaceConfig of the next race (cars[0] = player 1)
//   series  = versusSeries(series, race.results())         after every race; `series.done`, `series.winner`
//   out     = versusCommit(series)                         once per completed series:
//             commitResult(save, out.result, { today, extra: out.extra })   → versus.matches, p1Wins / p2Wins, last
// The start delay is not a sim rule: the input layer holds that player's throttle released until GO + delay
// (`config.meta.versus.startDelay[i]`, seconds). Handicap badges read `config.meta.versus.handicap`.

import { registerHook } from './commit.js';
import { registerSaveDefaults, registerRepair, clone, fnv1a } from './save.js';
import { isUnlocked, leagueUnlocked } from './career.js';
import { carDef, carsOfClass, CLASS_IDS, CLASSES } from './data/cars.js';
import { SLOTS, parseSlotKey, slotTrack } from './data/career.js';
import { refLaps } from './data/ref.js';
import { effectiveStatsFor, NEUTRAL_TUNE } from './stats.js';
import { buildField, SKILL_TIERS } from '../core/ai/index.js';

export const VERSUS_LEVELS = Object.freeze([0, 3, 6]);
export const VERSUS_SERIES = Object.freeze([1, 3, 5, 7]);
export const VERSUS_FILLERS = Object.freeze([0, 2, 4]);
/** Power handicap steps in percent (7.3): h = 1.00 / 0.95 / 0.90 / 0.85. */
export const VERSUS_POWER_STEPS = Object.freeze([0, -5, -10, -15]);
export const VERSUS_DELAYS = Object.freeze([0, 1, 2, 3]);
export const VERSUS_LAPS = Object.freeze({ min: 2, max: 6, nominalS: 75 });
/** Drain multiplier of the Grip assist handicap (stretch; the sim's per-car `stabDrainScale` makes it free). */
export const VERSUS_GRIP_ASSIST = 0.6;
export const VERSUS_FILLER_STEP = 0.03;
/** Ids of the two human cars, player 1 first. */
export const VERSUS_HUMANS = Object.freeze(['p1', 'p2']);

/**
 * The default setup (7.2): T1, auto laps, class C, even cars at level 3, no fillers, best of 3, no handicap.
 * @returns {Object}
 */
export function versusDefaults() {
  return {
    slotKey: 'T1', laps: 'auto', classId: 'C', carRule: 'even', cars: [CLASSES.C.refCar, CLASSES.C.refCar], level: 3,
    fillers: 0, fillerTier: 'club', series: 3,
    handicap: [{ power: 0, delay: 0, gripAssist: false }, { power: 0, delay: 0, gripAssist: false }],
    autoBalance: false,
  };
}

function oneOf(list, value, dflt) {
  return list.indexOf(value) >= 0 ? value : dflt;
}

function slotOpen(save, slot) {
  // At least T1 and T2 (Versus opens before Time Attack does), then whatever Time Attack offers.
  return slot.slot === 'T1' || slot.slot === 'T2' || leagueUnlocked(save, slot.league);
}

/**
 * What the setup screen may offer for this save (7.2).
 * @param {Object} save
 * @returns {{unlocked:boolean, tracks:Array<{slotKey:string, name:string, lanes:number, venue:string}>,
 *   classes:string[], carsByClass:Object<string, string[]>, levels:number[], laps:Array<string|number>,
 *   fillers:number[], fillerTiers:Array<{id:string, label:string, skill:number}>, series:number[],
 *   powerSteps:number[], delays:number[], last:Object}} every car of a licensed class is offered, owned or not;
 *   `last` is the remembered setup made valid for this save (the defaults if there is none)
 */
export function versusOptions(save) {
  const classes = CLASS_IDS.filter((c) => isUnlocked(save, `licence.${c}`));
  const carsByClass = {};
  for (const c of classes) carsByClass[c] = carsOfClass(c).map((car) => car.id);
  const laps = ['auto'];
  for (let n = VERSUS_LAPS.min; n <= VERSUS_LAPS.max; n++) laps.push(n);
  return {
    unlocked: isUnlocked(save, 'versus'),
    tracks: SLOTS.filter((s) => slotOpen(save, s)).map((s) => ({ slotKey: s.slot, name: s.name, lanes: s.lanes, venue: s.venue })),
    classes, carsByClass, levels: VERSUS_LEVELS.slice(), laps, fillers: VERSUS_FILLERS.slice(),
    fillerTiers: SKILL_TIERS.map((t) => ({ id: t.id, label: t.label, skill: t.skill })), series: VERSUS_SERIES.slice(),
    powerSteps: VERSUS_POWER_STEPS.slice(), delays: VERSUS_DELAYS.slice(),
    last: normaliseVersusSetup(save, save.versus && save.versus.last),
  };
}

/**
 * Make any object a valid setup for this save: unknown or locked choices fall back to the defaults, Mirror copies
 * player 1's car, fillers are limited to 2 on a two-lane track (03 §12).
 * @param {Object|null} save null: every track and class is allowed (tools, tests)
 * @param {Object|null} [setup]
 * @returns {Object} setup (see `versusDefaults`)
 */
export function normaliseVersusSetup(save, setup) {
  const d = versusDefaults();
  const s = setup && typeof setup === 'object' ? setup : {};
  const p = parseSlotKey(s.slotKey);
  const slotKey = p && (!save || slotOpen(save, p.def)) ? p.slotKey : d.slotKey;
  const lanes = parseSlotKey(slotKey).def.lanes;
  const classOk = CLASS_IDS.indexOf(s.classId) >= 0 && (!save || isUnlocked(save, `licence.${s.classId}`));
  const classId = classOk ? s.classId : d.classId;
  const models = carsOfClass(classId).map((c) => c.id);
  const carRule = s.carRule === 'mirror' ? 'mirror' : 'even';
  const picks = Array.isArray(s.cars) ? s.cars : [];
  const car1 = models.indexOf(picks[0]) >= 0 ? picks[0] : CLASSES[classId].refCar;
  const car2 = carRule === 'mirror' ? car1 : (models.indexOf(picks[1]) >= 0 ? picks[1] : car1);
  const lapsNum = Math.round(Number(s.laps));
  const laps = s.laps === 'auto' || !(lapsNum >= VERSUS_LAPS.min && lapsNum <= VERSUS_LAPS.max) ? 'auto' : lapsNum;
  let fillers = oneOf(VERSUS_FILLERS, Number(s.fillers), d.fillers);
  if (lanes <= 2 && fillers > 2) fillers = 2;
  const hc = Array.isArray(s.handicap) ? s.handicap : [];
  const one = (h) => ({
    power: oneOf(VERSUS_POWER_STEPS, Number(h && h.power), 0),
    delay: oneOf(VERSUS_DELAYS, Number(h && h.delay), 0),
    gripAssist: !!(h && h.gripAssist),
  });
  return {
    slotKey, laps, classId, carRule, cars: [car1, car2], level: oneOf(VERSUS_LEVELS, Number(s.level), d.level),
    fillers, fillerTier: SKILL_TIERS.some((t) => t.id === s.fillerTier) ? s.fillerTier : d.fillerTier,
    series: oneOf(VERSUS_SERIES, Number(s.series), d.series), handicap: [one(hc[0]), one(hc[1])],
    autoBalance: s.autoBalance === true,
  };
}

/**
 * EffectiveStats with the Power handicap applied (7.3): motor × h and topSpeed × (0.5 + 0.5 h).
 * @param {Object} stats EffectiveStats
 * @param {number} powerPct 0, −5, −10 or −15
 * @returns {Object} a new EffectiveStats
 */
export function versusHandicapStats(stats, powerPct) {
  const h = 1 + Math.min(0, Math.max(-15, Number(powerPct) || 0)) / 100;
  return { ...stats, motor: stats.motor * h, topSpeed: stats.topSpeed * (0.5 + 0.5 * h) };
}

/**
 * Laps of a versus race (01 §13.9): `round(75 / PL)` clamped to 2..6, with PL the REF lap of the class reference
 * car at the match level on the track.
 * @param {string} slotKey
 * @param {string} classId
 * @param {number} level 0, 3 or 6
 * @param {number} [parLap] overrides the stored REF lap
 * @returns {number}
 */
export function versusAutoLaps(slotKey, classId, level, parLap) {
  let pl = Number(parLap) > 0 ? Number(parLap) : 0;
  if (!pl) {
    const laps = refLaps(slotKey, classId);
    if (laps) pl = level >= 6 ? laps.PL6 : (level >= 3 ? laps.PL3 : laps.PL0);
  }
  if (!pl) pl = parseSlotKey(slotKey).def.baseLap;
  return Math.min(VERSUS_LAPS.max, Math.max(VERSUS_LAPS.min, Math.round(VERSUS_LAPS.nominalS / pl)));
}

/**
 * The RaceConfig of one race of a versus series (7, 01 §13.9): mode VERSUS, the two humans side by side in the
 * outer lanes (swapped on every odd race), AI fillers on slots 2 and up, pack assist off.
 * @param {Object} setup a setup from `normaliseVersusSetup(save, …)` (it is normalised again here, without the
 *   save's unlock checks)
 * @param {number} [raceIndex] 0 for the first race of the series
 * @param {{seed?:number, power?:number[], parLap?:number, resultId?:string}} [opts] seed: the series seed (fillers
 *   stay the same for the whole series); power: the current Power steps of both players when auto-balance has
 *   moved them
 * @returns {Object} RaceConfig. `cars[0]` is player 1 (`id: 'p1'`, `driver: 'human:0'`), `cars[1]` player 2;
 *   `meta.versus = { raceIndex, laneSwap, lanes: [l1, l2], startDelay: [s1, s2], power: [p1, p2],
 *   handicap: [..], fillers: [{ id, name, skill, carId }] }`
 */
export function versusConfig(setup, raceIndex = 0, opts = {}) {
  const s = normaliseVersusSetup(null, setup);
  const index = Math.max(0, Math.floor(Number(raceIndex) || 0));
  const t = slotTrack(s.slotKey);
  const lanes = t.lanes;
  const seriesSeed = (Number(opts.seed) >>> 0) || fnv1a(`versus:${s.slotKey}:${s.classId}:${s.cars.join(',')}`);
  const power = [0, 1].map((i) => oneOf(VERSUS_POWER_STEPS, Number(opts.power ? opts.power[i] : s.handicap[i].power), 0));
  const swap = index % 2 === 1;
  const laneOf = [swap ? lanes - 1 : 0, swap ? 0 : lanes - 1];
  const cars = [0, 1].map((i) => {
    const car = {
      id: VERSUS_HUMANS[i], driver: `human:${i}`, carId: s.cars[i],
      stats: versusHandicapStats(effectiveStatsFor(s.cars[i], s.level, NEUTRAL_TUNE), power[i]), lane: laneOf[i],
    };
    if (s.handicap[i].gripAssist) car.stabDrainScale = VERSUS_GRIP_ASSIST;
    return car;
  });
  const fillerCount = lanes <= 2 && s.fillers > 2 ? 2 : s.fillers;
  const fillers = [];
  if (fillerCount > 0) {
    const tier = SKILL_TIERS.find((x) => x.id === s.fillerTier) || SKILL_TIERS[1];
    const field = buildField({
      kind: 'versus', mode: 'VERSUS', classId: s.classId, fieldSize: 2 + fillerCount, humans: 2,
      seed: fnv1a(`versus-field:${seriesSeed}`), ai: { level: s.level, skill: tier.skill, skillStep: VERSUS_FILLER_STEP },
    });
    for (const f of field) {
      cars.push({
        id: f.driverId, driver: `ai:${f.driverId}`, carId: f.carId, stats: effectiveStatsFor(f.carId, s.level, NEUTRAL_TUNE),
        gridSlot: f.gridSlot, ai: { skill: f.skill, assist: 0 },
      });
      fillers.push({ id: f.driverId, name: f.name, skill: f.skill, carId: f.carId, hue: f.hue });
    }
  }
  const laps = s.laps === 'auto' ? versusAutoLaps(s.slotKey, s.classId, s.level, opts.parLap) : s.laps;
  return {
    mode: 'VERSUS', track: { id: t.id, reverse: t.reverse, mirror: t.mirror }, seed: fnv1a(`versus-race:${seriesSeed}:${index}`),
    laps, duration: 0, cars, rules: { stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 },
    meta: {
      resultId: opts.resultId || null, context: 'versus', trackSlot: s.slotKey, classId: s.classId, venue: t.venue,
      versus: {
        raceIndex: index, laneSwap: swap, lanes: laneOf, startDelay: [s.handicap[0].delay, s.handicap[1].delay], power,
        handicap: s.handicap.map((h, i) => ({ power: power[i], delay: h.delay, gripAssist: h.gripAssist })), fillers,
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Series (7.6)

/**
 * Start a series: first to 1, 2, 3 or 4 race wins for a single race, best of 3, 5 or 7.
 * @param {Object} save
 * @param {Object} [setup] default: the last setup of the save
 * @param {{seed?:number}} [opts] seed for the fillers and the race PRNGs (default: from the save seed and the
 *   number of matches played, so every series has other fillers)
 * @returns {{setup:Object, bestOf:number, target:number, raceIndex:number, score:number[], races:Object[],
 *   power:number[], done:boolean, winner:(number|null), seed:number}}
 */
export function versusSeriesStart(save, setup, opts = {}) {
  const s = normaliseVersusSetup(save, setup === undefined ? save.versus.last : setup);
  const seed = (Number(opts.seed) >>> 0) || fnv1a(`versus:${save.seed}:${save.versus.matches}`);
  return {
    setup: s, bestOf: s.series, target: (s.series + 1) / 2, raceIndex: 0, score: [0, 0], races: [],
    power: [s.handicap[0].power, s.handicap[1].power], done: false, winner: null, seed,
  };
}

function positionsOf(result) {
  if (Array.isArray(result)) {
    // race.results(): one RaceResult per car, or anything with ids and positions
    const pos = VERSUS_HUMANS.map((id) => {
      const r = result.find((x) => x && (x.id === id || x.car === id));
      return r ? Number(r.position) : NaN;
    });
    return pos;
  }
  if (result && Array.isArray(result.positions)) return [Number(result.positions[0]), Number(result.positions[1])];
  if (result && result.p1 && result.p2) return [Number(result.p1.position), Number(result.p2.position)];
  return [NaN, NaN];
}

/**
 * Record one finished race of a series (7.6). The race is won by the human who is classified ahead; fillers do
 * not matter. With auto-balance the winner moves one Power step down (to at most −15 %) and the loser one step
 * up (to at most 0) for the next race.
 * @param {Object} state from `versusSeriesStart` (not mutated)
 * @param {Object[]|{winner?:number, positions?:number[], p1?:Object, p2?:Object}} result `race.results()`, the two
 *   positions, or the winner (0 = player 1, 1 = player 2)
 * @returns {Object} the new state; unchanged if the series is over or the result names no winner
 */
export function versusSeries(state, result) {
  if (!state || state.done) return state;
  const pos = positionsOf(result);
  let winner = result && (result.winner === 0 || result.winner === 1) ? result.winner : null;
  if (winner === null && pos[0] > 0 && pos[1] > 0 && pos[0] !== pos[1]) winner = pos[0] < pos[1] ? 0 : 1;
  if (winner === null) return state;
  const next = clone(state);
  next.score[winner] += 1;
  next.races.push({
    index: state.raceIndex, winner, positions: pos[0] > 0 && pos[1] > 0 ? pos : null, laneSwap: state.raceIndex % 2 === 1,
    power: state.power.slice(),
  });
  next.raceIndex = state.raceIndex + 1;
  if (next.score[winner] >= next.target) {
    next.done = true;
    next.winner = winner;
  } else if (next.setup.autoBalance) {
    const loser = 1 - winner;
    next.power[winner] = Math.max(-15, next.power[winner] - 5);
    next.power[loser] = Math.min(0, next.power[loser] + 5);
  }
  return next;
}

/**
 * The RaceConfig of the next race of a series (lanes swapped on odd races, auto-balanced Power applied).
 * @param {Object} state
 * @param {{parLap?:number, resultId?:string}} [opts]
 * @returns {Object|null} RaceConfig, or null when the series is over
 */
export function versusNext(state, opts = {}) {
  if (!state || state.done) return null;
  return versusConfig(state.setup, state.raceIndex, { ...opts, seed: state.seed, power: state.power });
}

/**
 * A fresh series with the same setup (the "Rematch" button; auto-balance starts again).
 * @param {Object} save
 * @param {Object} state the finished series
 * @returns {Object} series state
 */
export function versusRematch(save, state) {
  return versusSeriesStart(save, state.setup, { seed: fnv1a(`versus-rematch:${state.seed}`) });
}

/**
 * What to hand to `commitResult` once a series is complete (7.6): `versus.matches + 1` (core), `p1Wins` or
 * `p2Wins + 1` and `versus.last` (this module's hook). One commit per series; a single race is a series of one.
 * @param {Object} state a finished series
 * @param {{resultId?:string}} [opts]
 * @returns {{result:Object, extra:Object}|null} null while the series is still running
 */
export function versusCommit(state, opts = {}) {
  if (!state || !state.done) return null;
  const s = state.setup;
  const t = slotTrack(s.slotKey);
  const resultId = opts.resultId || `versus_${state.seed.toString(16)}_${state.races.length}_${state.score.join('-')}`;
  return {
    result: {
      resultId, context: 'versus', mode: 'VERSUS', finished: true, trackId: t.id, trackSlot: s.slotKey, classId: s.classId,
      carId: s.cars[state.winner], fieldSize: 2 + s.fillers, gridPos: 1, position: 1,
    },
    extra: { versus: { winner: state.winner, score: state.score.slice(), races: state.races.length, setup: s } },
  };
}

registerHook('commit:rewards', (ctx) => {
  if (ctx.kind !== 'versus') return;
  const v = ctx.extra && ctx.extra.versus;
  const out = { winner: null, score: null };
  if (v && (v.winner === 0 || v.winner === 1)) {
    const key = v.winner === 0 ? 'p1Wins' : 'p2Wins';
    ctx.save.versus[key] = (Number(ctx.save.versus[key]) || 0) + 1;
    out.winner = v.winner;
    out.score = Array.isArray(v.score) ? v.score.slice(0, 2) : null;
  }
  if (v && v.setup && typeof v.setup === 'object') ctx.save.versus.last = normaliseVersusSetup(ctx.save, v.setup);
  ctx.breakdown.versus = out;
}, { id: 'versus.series', order: 50 });

// ---------------------------------------------------------------------------------------------------------------
// Save keys (7.2, additive)

registerSaveDefaults((d) => {
  // An empty object means "no setup remembered yet" (a null default would not survive the save's deep merge).
  d.versus.last = {};
});

registerRepair((save, fixes) => {
  const v = save.versus;
  for (const k of ['p1Wins', 'p2Wins']) {
    const n = Math.max(0, Math.floor(Number(v[k]) || 0));
    if (n !== v[k]) { v[k] = n; fixes.push(`versus.${k} repaired`); }
  }
  if (!v.last || typeof v.last !== 'object' || Array.isArray(v.last)) { v.last = {}; fixes.push('versus.last reset'); }
  else if (Object.keys(v.last).length > 0) {
    const fixed = normaliseVersusSetup(save, v.last);
    if (JSON.stringify(fixed) !== JSON.stringify(v.last)) { v.last = fixed; fixes.push('versus.last repaired'); }
  }
});
