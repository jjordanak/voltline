// Voltline — the reference driver run (01-gameplay.md §15.7): the physics-side definition of a good,
// repeatable lap and the regression oracle for physics changes. It drives the real race (one car, no
// countdown, NORMAL launch) with the reference throttle rule; no lane changes, no boost.

import { DT, EDGE_PTS, EDGE_CHARGE, EDGE_LO, EDGE_CHARGE_RHO_MAX, REF_RHO } from '../constants.js';
import { resolveStats } from './stats.js';
import { referenceProfile, referenceThrottle } from './profile.js';
import { edgeFactor } from './boost.js';
import { createRace } from './race.js';

/**
 * A view of a track with its slick patches and charge strips switched off (the "features ignored" laps of
 * 01 §10). The tables are shared with the original; only `surf` and `strip` are replaced.
 * @param {object} track compiled Track
 * @returns {object} Track
 */
export function withoutFeatures(track) {
  const t = Object.assign({}, track);
  t.surf = track.surf.map((a) => new Float32Array(a.length).fill(1));
  t.strip = track.strip.map((a) => new Uint8Array(a.length));
  return t;
}

function runLane(track, stats, lane, o) {
  const laps = o.laps;
  const prof = referenceProfile(track, stats, lane, { rho: o.rho, brakeFactor: o.brakeFactor, features: true });
  const race = createRace({
    mode: 'RACE', track, laps, seed: 1,
    cars: [{ id: 'ref', driver: 'ref', stats, lane, startS: o.startS }],
    rules: Object.assign({ countdown: 0, launch: false, startCu: 0 }, o.rules || {}),
  });
  const R = race.internal;
  const car = R.cars[0];
  const input = { throttle: false, lane: 0, boost: false };
  const inputs = [input];
  let edgeTime = 0;
  let edgePoints = 0;
  let edgeCu = 0;
  let minStab = 1;
  let maxRho = 0;
  const maxTicks = Math.ceil((o.maxTime || 900) / DT);
  for (let k = 0; k < maxTicks && race.state !== 'DONE'; k++) {
    input.throttle = referenceThrottle(track, prof, car.s, car.v);
    if (o.onTick) o.onTick(race, car, input);
    const lapBefore = car.lapsDone;
    race.step(inputs);
    if (car.mode === 'RACING') {
      const sf = car.S / stats.stabMax;
      if (sf < minStab) minStab = sf;
      if (car.rho > maxRho) maxRho = car.rho;
      if (lapBefore === laps - 1) {
        const es = edgeFactor(car);
        if (car.rho >= EDGE_LO && car.rho <= EDGE_CHARGE_RHO_MAX) edgeTime += DT;
        edgePoints += EDGE_PTS * es * es * car.dist;
        edgeCu += EDGE_CHARGE * es * es * DT * stats.chargeMul;
      }
    }
  }
  const lapTimes = car.lapTimes.slice();
  const done = race.state === 'DONE' && lapTimes.length === laps;
  return {
    lane,
    completed: done,
    lapTimes,
    standing: lapTimes.length > 0 ? lapTimes[0] : 0,
    flying: done ? lapTimes[laps - 1] : 0,
    deslots: car.deslots,
    minStab,
    maxRho,
    edgeTime,
    edgePoints,
    edgeCu,
    totalTime: car.totalTime,
  };
}

/**
 * Run the reference driver (01 §15.7) in every lane (or the lanes asked for) and report its laps.
 * @param {object} track compiled Track
 * @param {object} stats CarStats or EffectiveStats
 * @param {{ rho?: number, laps?: number, lane?: number, lanes?: number[], features?: boolean, startS?: number,
 *   brakeFactor?: number, rules?: object, maxTime?: number,
 *   onTick?: (race: object, car: object, input: object) => void }} [opts]
 *   rho: target ratio (0.96); laps: 3 (lap 1 standing, the last one flying); features: false ignores slick
 *   patches and strips; startS: start progress (0 = on the line); onTick: hook called before every step with
 *   the race, the car's internal state and the CarInput about to be applied (tests force a deslot with it)
 * @returns {{ rho: number, laps: number, lanes: { lane: number, completed: boolean, lapTimes: number[],
 *   standing: number, flying: number, deslots: number, minStab: number, maxRho: number, edgeTime: number,
 *   edgePoints: number, edgeCu: number, totalTime: number }[], bestLane: number, bestLap: number,
 *   lap: number[] }} `lap[lane]` = flying lap (0 where the lane was not run or not completed); edge values
 *   are those of the flying lap (seconds in the 0.85–1.15 band, base points at M = 1, cu earned from the edge)
 */
export function referenceRun(track, stats, opts) {
  const o = opts || {};
  const st = resolveStats(stats);
  const laps = o.laps && o.laps >= 1 ? Math.round(o.laps) : 3;
  const tr = o.features === false ? withoutFeatures(track) : track;
  let lanes = o.lanes;
  if (!lanes) {
    lanes = [];
    if (typeof o.lane === 'number') lanes.push(o.lane);
    else for (let l = 0; l < track.lanes; l++) lanes.push(l);
  }
  const cfg = {
    rho: o.rho === undefined ? REF_RHO : o.rho, laps, startS: o.startS === undefined ? 0 : o.startS,
    brakeFactor: o.brakeFactor, rules: o.rules, maxTime: o.maxTime, onTick: o.onTick,
  };
  const out = { rho: cfg.rho, laps, lanes: [], bestLane: -1, bestLap: 0, lap: [] };
  for (let l = 0; l < track.lanes; l++) out.lap.push(0);
  for (let k = 0; k < lanes.length; k++) {
    const r = runLane(tr, st, lanes[k], cfg);
    out.lanes.push(r);
    out.lap[r.lane] = r.flying;
    if (r.completed && r.deslots === 0 && (out.bestLane < 0 || r.flying < out.bestLap - 1e-9)) {
      out.bestLane = r.lane;
      out.bestLap = r.flying;
    }
  }
  if (out.bestLane < 0) {
    // Every lane deslotted or failed: fall back to the quickest completed lane.
    for (let k = 0; k < out.lanes.length; k++) {
      const r = out.lanes[k];
      if (r.completed && (out.bestLane < 0 || r.flying < out.bestLap)) {
        out.bestLane = r.lane;
        out.bestLap = r.flying;
      }
    }
  }
  return out;
}

/**
 * Store a reference run in `track.par` (the one field of a shared Track the reference tool may fill):
 * `par.lap[key]` = flying lap per lane, and `par.bestLane` when `setBest` is true.
 * @param {object} track compiled Track
 * @param {string} key label of the car the run was made with, e.g. "C" or "nib:L0"
 * @param {object} run result of referenceRun
 * @param {boolean} [setBest] default true
 * @returns {object} track.par
 */
export function fillPar(track, key, run, setBest) {
  if (!track.par) track.par = { bestLane: 0, lap: {} };
  track.par.lap[key] = run.lap.slice();
  if (setBest !== false && run.bestLane >= 0) track.par.bestLane = run.bestLane;
  return track.par;
}
