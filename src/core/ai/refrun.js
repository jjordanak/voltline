// Voltline — headless runs with AI drivers: one driver per non-human car of a race, flying laps, the sim-based
// pace solve of 03-competitive.md §1.6.2, and the REF bot's results for an event (02-progression.md §1.3).
// Used by the tools, the tests, the mode controller (driversForRace) and the Daily card (refRun).

import { DT } from '../constants.js';
import { clamp } from '../math.js';
import { resolveStats } from '../sim/stats.js';
import { createRace } from '../sim/race.js';
import { createDriver } from './driver.js';
import { paceFactor } from './pace.js';
import { getDriver, skillParams } from './roster.js';
import { PACE_TOL, PACE_ITER, RHO_STAR_MIN, RHO_STAR_MAX, SKILL_MIN, SKILL_MAX } from './constants.js';

/**
 * Create one driver per non-human car of a race from its RaceConfig: `driver: 'ai:<id>'` with the optional
 * `ai: { skill, assist }` block of the car (03 §1.2), `'ref'`, and the Overtake Rush traffic cars.
 * @param {object} race from createRace
 * @param {{ seed?: number, assist?: number, indicators?: boolean, traffic?: boolean, overrides?: object,
 *   human?: (carIndex: number, car: object) => object|null }} [opts]
 *   seed: default the race seed; assist: pack-assist strength for cars whose `ai.assist` is missing;
 *   traffic: false leaves the traffic cars to the sim's built-in driver; overrides: extra spec fields for every
 *   driver (noise, mistakes, boost, lanes …); human(i, car): return a driver spec to drive a 'human:*' car
 *   with an AI stand-in (tools), or null to leave its input empty
 * @returns {{ drivers: (object|null)[], inputs: (snapshot: object) => (object|null)[] }} `inputs` returns the
 *   array for race.step (reused; entries of undriven cars stay null)
 */
export function driversForRace(race, opts) {
  const o = opts || {};
  const cfg = race.config;
  const seed = o.seed === undefined ? (typeof cfg.seed === 'number' ? cfg.seed : 1) : o.seed;
  const n = race.carIds.length;
  const drivers = [];
  for (let i = 0; i < n; i++) {
    const car = i < cfg.cars.length ? cfg.cars[i] : null;
    const tag = car ? String(car.driver || 'ai') : 'traffic';
    const base = { track: race.track, stats: race.stats[i], carIndex: i, seed, indicators: o.indicators };
    let spec = null;
    if (tag === 'traffic') {
      if (o.traffic !== false) spec = Object.assign(base, { kind: 'traffic' });
    } else if (tag.indexOf('human') === 0) {
      const h = o.human ? o.human(i, car) : null;
      if (h) spec = Object.assign(base, h);
    } else if (tag === 'ref') {
      spec = Object.assign(base, { kind: 'ref' }, car.ai || {});
    } else {
      const ai = car.ai || {};
      const id = tag.indexOf('ai:') === 0 ? tag.slice(3) : tag;
      spec = Object.assign(base, {
        kind: 'ai', driverId: id, skill: typeof ai.skill === 'number' ? ai.skill : 0.75,
        assist: typeof ai.assist === 'number' ? ai.assist : (o.assist || 0),
      });
      if (ai.persona) spec.persona = ai.persona;
      if (typeof ai.rho === 'number') spec.rho = ai.rho;
    }
    if (spec && o.overrides) Object.assign(spec, o.overrides);
    drivers.push(spec ? createDriver(spec) : null);
  }
  const arr = new Array(n).fill(null);
  return {
    drivers,
    inputs(snapshot) {
      for (let i = 0; i < n; i++) arr[i] = drivers[i] ? drivers[i].update(snapshot, i) : null;
      return arr;
    },
  };
}

/**
 * Run a race to DONE with AI drivers on every non-human car.
 * @param {object} config RaceConfig
 * @param {{ maxTime?: number, onTick?: (race: object, snap: object, events: object[]) => void,
 *   drivers?: object }} [opts] maxTime: sim seconds after which the run is abandoned (default 1200);
 *   onTick is called after every step with the snapshot the drivers saw and the events of the step;
 *   drivers: options for driversForRace
 * @returns {{ race: object, drivers: (object|null)[], ticks: number, done: boolean }}
 */
export function runHeadless(config, opts) {
  const o = opts || {};
  const race = createRace(config);
  const set = driversForRace(race, o.drivers);
  const maxTicks = Math.ceil((o.maxTime || 1200) / DT);
  let ticks = 0;
  while (race.state !== 'DONE' && ticks < maxTicks) {
    const snap = race.snapshot();
    race.step(set.inputs(snap));
    ticks++;
    if (o.onTick) o.onTick(race, snap, race.drainEvents());
    else race.drainEvents();
  }
  return { race, drivers: set.drivers, ticks, done: race.state === 'DONE' };
}

/**
 * Boost-free clean flying lap of one driver alone on the track (1.6.2): noise, mistakes and boost off, lane
 * changes on, from the grid; the last lap is the flying lap.
 * @param {object} track compiled Track
 * @param {object} stats CarStats or EffectiveStats
 * @param {object} driverSpec createDriver spec without track / stats (kind, driverId, skill, rho, persona …)
 * @param {{ laps?: number, lanes?: boolean, lane?: number }} [opts] laps: default 2; lanes: false holds the
 *   start lane; lane: start lane
 * @returns {{ lap: number, lapTimes: number[], deslots: number, minStab: number, maxRho: number, rho: number,
 *   throttleChanges: number, minChangeGap: number, changesPerSecond: number, edgeTime: number }}
 */
export function flyingLap(track, stats, driverSpec, opts) {
  const o = opts || {};
  const laps = o.laps && o.laps >= 1 ? Math.round(o.laps) : 2;
  const st = resolveStats(stats);
  const car = { id: 'fl', driver: 'ai:flying', stats: st, gridSlot: 0 };
  if (typeof o.lane === 'number') car.lane = o.lane;
  const race = createRace({ mode: 'RACE', track, laps, seed: 1, cars: [car], rules: { countdown: 0 } });
  const spec = Object.assign({ kind: 'ai', noise: false, boost: false, seed: 1 }, driverSpec,
    { track: race.track, stats: st, carIndex: 0 });
  if (o.lanes === false) spec.lanes = false;
  const driver = createDriver(spec);
  const inputs = [null];
  const R = race.internal;
  const c = R.cars[0];
  let chg0 = 0;
  let tick0 = 0;
  const maxTicks = Math.ceil(600 / DT);
  for (let k = 0; k < maxTicks && race.state !== 'DONE'; k++) {
    inputs[0] = driver.update(race.snapshot(), 0);
    const before = c.lapsDone;
    race.step(inputs);
    if (before === laps - 2 && c.lapsDone === laps - 1) {
      chg0 = driver.stats().throttleChanges;
      tick0 = race.tick;
    }
  }
  const ds = driver.stats();
  const lapTimes = c.lapTimes.slice();
  const flyTicks = race.tick - tick0;
  return {
    lap: lapTimes.length === laps ? lapTimes[laps - 1] : 0,
    lapTimes,
    deslots: c.deslots,
    minStab: c.minStab,
    maxRho: c.maxRho,
    rho: driver.rho,
    throttleChanges: ds.throttleChanges,
    minChangeGap: ds.minChangeGap,
    changesPerSecond: flyTicks > 0 ? (ds.throttleChanges - chg0) / (flyTicks * DT) : 0,
    edgeTime: c.edgeTime,
  };
}

/**
 * The pace solve of the design (1.6.2) on the real sim: at most five flying-lap evaluations to bring the
 * driver's lap within 0.4 % of Tref / (0.86 + 0.14·skill). The game uses the model form (pace.js); this one is
 * for tools, tests and anything that wants the exact value.
 * @param {object} track compiled Track
 * @param {object} stats CarStats or EffectiveStats
 * @param {object} persona personality (beta is what matters); or a roster id
 * @param {number} skill
 * @param {{ tRef?: number }} [opts] tRef: the REF settings' flying lap if already known
 * @returns {{ rho: number, lap: number, target: number, error: number, evaluations: number, tRef: number }}
 */
export function paceSolveSim(track, stats, persona, skill, opts) {
  const o = opts || {};
  const st = resolveStats(stats);
  const per = typeof persona === 'string' ? (getDriver(persona) || {}).persona : persona;
  const sk = clamp(skill, SKILL_MIN, SKILL_MAX);
  const tRef = o.tRef || flyingLap(track, st, { kind: 'ref' }).lap;
  const target = tRef / paceFactor(sk);
  let lo = RHO_STAR_MIN;
  let hi = RHO_STAR_MAX;
  let x = clamp(skillParams(sk).rho0, lo, hi);
  let best = x;
  let bestErr = Infinity;
  let bestLap = 0;
  let evaluations = 0;
  for (let it = 0; it < PACE_ITER; it++) {
    const T = flyingLap(track, st, { kind: 'ai', persona: per, skill: sk, rho: x }).lap;
    evaluations++;
    const e = T / target - 1;
    const ae = e < 0 ? -e : e;
    if (ae < bestErr) {
      bestErr = ae;
      best = x;
      bestLap = T;
    }
    if (ae <= PACE_TOL) break;
    if (e > 0) lo = x; else hi = x;
    const q = T / target;
    let x2 = x * q * q * q;                                   // lap time varies as ρ*^(−1/3)
    if (!(x2 > lo && x2 < hi)) x2 = 0.5 * (lo + hi);
    if (hi - lo < 0.004) break;
    x = x2;
  }
  return { rho: best, lap: bestLap, target, error: bestErr, evaluations, tRef };
}

/**
 * REF flying lap in Time Attack conditions (03 §4.1 step 2): out-lap plus `laps` timed laps, the REF bot
 * boosting by its rule with the 25 cu it is given each lap; the best timed lap, rounded to 0.001 s.
 * @param {object} track compiled Track
 * @param {object} stats CarStats or EffectiveStats
 * @param {{ laps?: number, seed?: number }} [opts] laps: timed laps, default 4
 * @returns {{ lap: number, lapTimes: number[], deslots: number, minStab: number, maxRho: number }}
 */
export function refLap(track, stats, opts) {
  const o = opts || {};
  const laps = o.laps && o.laps >= 1 ? Math.round(o.laps) : 4;
  const run = runHeadless({
    mode: 'TA', track, laps, seed: o.seed === undefined ? 1 : o.seed,
    cars: [{ id: 'ref', driver: 'ref', stats: resolveStats(stats), gridSlot: 0 }], rules: { countdown: 0 },
  });
  const c = run.race.internal.cars[0];
  const res = run.race.result(0);
  return {
    lap: Math.round(res.bestLap * 1000) / 1000,
    lapTimes: res.lapTimes.slice(),
    deslots: c.deslots,
    minStab: c.minStab,
    maxRho: c.maxRho,
  };
}

/**
 * REF results for an event (02 §1.3): the REF bot alone on the track in the class reference car.
 *   RACE / ELIM / DUEL / VERSUS: a race of `laps` laps from a standing start → parTime, parLap, edgeTime
 *   TA: out-lap + `laps` timed laps → parTime (timed laps only), parLap, edgeTime
 *   EDGE: the Edge Run REF variant for `duration` seconds → edgeScore (parTime = duration)
 *   RUSH: the REF against the event's traffic for `duration` seconds → rushCount (parTime = duration)
 * @param {{ mode: string, track: object, laps?: number, duration?: number, stats: object, trafficStats?: object,
 *   trafficCount?: number, seed?: number, rules?: object }} config track: anything createRace accepts
 * @returns {{ parTime: number, parLap: number, edgeTime: number, edgeScore: number|null, rushCount: number|null,
 *   deslots: number, lapTimes: number[] }} times rounded to 0.001 s, edgeTime to 0.01 s
 */
export function refRun(config) {
  const mode = config.mode;
  const stats = resolveStats(config.stats);
  const seed = config.seed === undefined ? 1 : config.seed;
  const rules = Object.assign({ countdown: 0 }, config.rules || {});
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const car = { id: 'ref', driver: 'ref', stats, gridSlot: 0 };
  let cfg;
  if (mode === 'EDGE') {
    car.ai = { variant: 'edge' };
    cfg = { mode: 'EDGE', track: config.track, duration: config.duration, seed, cars: [car], rules };
  } else if (mode === 'RUSH') {
    cfg = {
      mode: 'RUSH', track: config.track, duration: config.duration, seed, cars: [car], rules,
      traffic: { stats: config.trafficStats || stats, count: config.trafficCount },
    };
  } else if (mode === 'TA') {
    cfg = { mode: 'TA', track: config.track, laps: config.laps, seed, cars: [car], rules };
  } else {
    cfg = { mode: 'RACE', track: config.track, laps: config.laps, seed, cars: [car], rules };
  }
  const run = runHeadless(cfg);
  const res = run.race.result(0);
  const c = run.race.internal.cars[0];
  let parLap = res.bestLap;
  if (!(parLap > 0) && c.bestLap > 0) parLap = c.bestLap;
  return {
    parTime: r3(mode === 'EDGE' || mode === 'RUSH' ? config.duration : res.totalTime),
    parLap: r3(parLap),
    edgeTime: Math.round(res.edgeTime * 100) / 100,
    edgeScore: mode === 'EDGE' ? res.edgeScore : null,
    rushCount: mode === 'RUSH' ? res.overtakes : null,
    deslots: res.deslots,
    lapTimes: res.lapTimes.slice(),
  };
}
