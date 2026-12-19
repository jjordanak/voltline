// Voltline — mode rules (01-gameplay.md §13): grid placement per mode, Elimination, Edge Run scoring, and the
// end-of-event rule. Overtake Rush traffic lives in traffic.js.

import {
  DT, GRID_FIRST, CAR_LEN, FINISH_TIMEOUT, FINISHED_TANGIBLE_TIME, EDGE_PTS, EDGE_CHAIN_HOT, EDGE_CHAIN_STEP,
  EDGE_CHAIN_MAX, EDGE_CHAIN_COLD, EDGE_LO, ELIM_PLAYER_OUT_TIME, GRID_SLOTS, CHECKPOINT_STEP,
} from '../constants.js';
import { cornerAt, lanePosAt } from '../track/sample.js';
import { limitSpeedRaw } from './physics.js';
import { bestLaneOf } from './profile.js';
import { makeStats } from './stats.js';
import { RACING, DESLOTTED, FINISHED, ELIMINATED, running } from './car.js';
import { edgeFactor } from './boost.js';
import { resetLane } from './lanes.js';
import { rankCars, finishCar, settleFinishers } from './progress.js';
import { emit } from './events.js';

/** The seven modes of 01 §15.2. */
export const MODES = Object.freeze(['RACE', 'TA', 'ELIM', 'DUEL', 'EDGE', 'RUSH', 'VERSUS']);

const SOLO = { TA: true, EDGE: true, RUSH: true };

/**
 * Start progress and lane of every configured car (01 §9.6, §13.6, §13.9). `lane` and `startS` in a car
 * config override the mode's rule.
 * @param {string} mode
 * @param {object[]} cars RaceConfig.cars
 * @param {object} track compiled Track
 * @returns {{ p: number, lane: number, slot: number }[]}
 */
export function placeGrid(mode, cars, track) {
  const lanes = track.lanes;
  const out = [];
  let rival = -1;
  if (mode === 'DUEL') {
    // The rival is the first non-human car; with no human (or no AI) in the pair it is the second car.
    let firstAi = -1;
    let anyHuman = false;
    for (let i = 0; i < cars.length; i++) {
      if (String(cars[i].driver || '').indexOf('human') === 0) anyHuman = true;
      else if (firstAi < 0) firstAi = i;
    }
    rival = anyHuman && firstAi >= 0 ? firstAi : (cars.length > 1 ? 1 : 0);
  }
  let humanSeen = 0;
  let aiSlot = 2;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    const human = String(c.driver || '').indexOf('human') === 0;
    let slot = Number.isInteger(c.gridSlot) ? c.gridSlot : (SOLO[mode] ? 0 : i);
    if (mode === 'VERSUS' && !human && !Number.isInteger(c.gridSlot)) slot = aiSlot++;
    if (slot < 0 || slot >= GRID_SLOTS) throw new Error(`car "${c.id}": gridSlot ${slot} is outside 0…${GRID_SLOTS - 1}`);
    let p = track.grid[slot].s;
    let lane = track.grid[slot].lane;
    if (mode === 'DUEL') {
      const best = bestLaneOf(track, makeStats());
      const mid = (lanes - 1) / 2;
      let other = best < mid ? best + 1 : (best > mid ? best - 1 : best + 1);
      if (other >= lanes) other = best - 1;
      p = -GRID_FIRST;
      lane = i === rival ? best : other;
    } else if (mode === 'VERSUS' && human) {
      p = -GRID_FIRST;
      lane = humanSeen === 0 ? 0 : lanes - 1;
      humanSeen++;
    }
    if (typeof c.lane === 'number') lane = c.lane;
    if (typeof c.startS === 'number') p = c.startS;
    if (!(Number.isInteger(lane) && lane >= 0 && lane < lanes)) throw new Error(`car "${c.id}": lane ${lane} does not exist`);
    out.push({ p, lane, slot });
  }
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const gap = out[i].p - out[j].p;
      if (out[i].lane === out[j].lane && gap < CAR_LEN && gap > -CAR_LEN) {
        throw new Error(`cars "${cars[i].id}" and "${cars[j].id}" start on top of each other (lane ${out[i].lane})`);
      }
    }
  }
  return out;
}

// ---- Edge Run (13.7) ---------------------------------------------------------------------------------------------

/**
 * Edge Run state: which corners are scorable for this car, the chain multiplier and the running score.
 * @param {object} R race internals
 * @param {object} car the scoring car
 * @returns {object}
 */
export function createEdge(R, car) {
  const track = R.track;
  const scorable = [];
  for (let k = 0; k < track.corners.length; k++) {
    const c = track.corners[k];
    // Limit speed at ρ = 0.85 on the centre line at the corner's largest |kPhys|.
    let best = -1;
    let kMax = 0;
    const i0 = Math.floor(c.s0 / track.ds);
    const i1 = Math.ceil(c.s1 / track.ds);
    for (let i = i0; i <= i1; i++) {
      const j = ((i % track.N) + track.N) % track.N;
      const a = track.kPhys[j] < 0 ? -track.kPhys[j] : track.kPhys[j];
      if (a > kMax) {
        kMax = a;
        best = j;
      }
    }
    let ok = false;
    if (best >= 0) {
      const v = limitSpeedRaw(car.stats, track.kPhys[best], 0, track.tanBank[best], track.kVert[best], track.trackGrip, EDGE_LO);
      ok = v < car.stats.vTop;
    }
    scorable.push(ok);
  }
  return { car: car.index, points: 0, M: 1, heat: 0, corner: -1, len: 1, scorable, hot: 0, cold: 0, corners: 0 };
}

function judge(R, car) {
  const e = R.edge;
  if (e.corner < 0 || !e.scorable[e.corner]) return;
  e.corners += 1;
  if (e.heat >= EDGE_CHAIN_HOT) {
    e.hot += 1;
    e.M += EDGE_CHAIN_STEP;
    if (e.M > EDGE_CHAIN_MAX) e.M = EDGE_CHAIN_MAX;
  } else if (e.heat < EDGE_CHAIN_COLD) {
    e.cold += 1;
    e.M = 1;
  }
  emit(R, { type: 'edgeCorner', car: car.id, ci: car.index, corner: R.track.corners[e.corner].id, index: e.corner, heat: e.heat, M: e.M });
}

/**
 * Tick step 8 for Edge Run: points and the corner-by-corner chain multiplier.
 * @param {object} R race internals
 * @returns {void}
 */
export function edgeTick(R) {
  const e = R.edge;
  const car = R.cars[e.car];
  if (car.mode !== RACING) return;
  const es = edgeFactor(car);
  const w = es * es * car.dist;
  if (w > 0) e.points += EDGE_PTS * w * e.M;
  const ci = cornerAt(R.track, car.s);
  if (ci !== e.corner) {
    judge(R, car);
    e.corner = ci;
    e.heat = 0;
    if (ci >= 0) {
      const c = R.track.corners[ci];
      const len = lanePosAt(R.track, car.lane, c.s1) - lanePosAt(R.track, car.lane, c.s0);
      e.len = len > 1 ? len : 1;
    }
  }
  if (ci >= 0 && e.scorable[ci] && w > 0) e.heat += w / e.len;
}

// ---- Elimination (13.5) -----------------------------------------------------------------------------------------

/**
 * Take a car out of an Elimination event.
 * @param {object} R race internals
 * @param {object} car
 * @param {number} pos classified position
 * @returns {void}
 */
function eliminate(R, car, pos) {
  if (car.mode === DESLOTTED) car.removed = true;
  car.mode = ELIMINATED;
  car.ghost = false;
  car.elimPos = pos;
  car.elimTime = R.time + DT;
  car.totalTime = car.elimTime;
  car.elimT = 0;
  car.boostReq = -1;
  if (car.boostT > 0) {
    car.boostT = 0;
    emit(R, { type: 'boostEnd', car: car.id, ci: car.index });
  }
  if (car.lc.state === 'ARMED') resetLane(car);
  if (car.human) R.elim.humanOutT = car.elimTime;
  emit(R, { type: 'eliminated', car: car.id, ci: car.index, pos });
}

/**
 * Tick step 8 for Elimination: when all but one of the cars still alive have completed lap k, the remaining
 * one is out, wherever it is. The last car alive wins.
 * @param {object} R race internals
 * @returns {void}
 */
export function elimTick(R) {
  const e = R.elim;
  const cars = R.cars;
  for (let guard = 0; guard < cars.length && e.winner < 0; guard++) {
    const k = e.lap;
    let alive = 0;
    let crossed = 0;
    let notCrossed = null;
    let latest = null;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.mode === ELIMINATED) continue;
      alive++;
      if (c.lapsDone >= k) {
        crossed++;
        if (!latest || c.lapStartT > latest.lapStartT || (c.lapStartT === latest.lapStartT && c.index > latest.index)) latest = c;
      } else {
        notCrossed = c;
      }
    }
    e.alive = alive;
    if (alive <= 1 || crossed < alive - 1) return;
    const victim = crossed === alive ? latest : notCrossed;
    eliminate(R, victim, alive);
    e.alive = alive - 1;
    e.lap = k + 1;
    if (alive - 1 === 1) {
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (c.mode === ELIMINATED) continue;
        e.winner = c.index;
        c.totalTime = c.lapStartT;
        finishCar(R, c, c.lapStartT);
      }
      settleFinishers(R);
    }
  }
}

// ---- end of the event (13.1) -------------------------------------------------------------------------------------

/**
 * When `lead` (a car that has finished) passed progress `p`: its 50 m checkpoint times (01 §13.1), linear in
 * between, with its line crossing closing the table.
 * @param {object} R race internals
 * @param {object} lead finished car
 * @param {number} p progress short of the line
 * @returns {number} seconds since GO, or −1 when its table does not cover `p`
 */
export function passingTime(R, lead, p) {
  const pLine = R.finishLaps * R.track.L;
  if (!(p >= 0) || p >= pLine) return -1;
  const k = Math.floor(p / CHECKPOINT_STEP);
  if (k > lead.cpLast) return -1;
  const p0 = k * CHECKPOINT_STEP;
  const t0 = lead.cpTimes[k];
  let p1 = p0 + CHECKPOINT_STEP;
  let t1;
  if (k + 1 <= lead.cpLast && p1 <= pLine) {
    t1 = lead.cpTimes[k + 1];
  } else {
    p1 = pLine;
    t1 = lead.finishTime;
  }
  if (!(p1 > p0)) return t0;
  return t0 + ((t1 - t0) * (p - p0)) / (p1 - p0);
}

/**
 * Time of a car cut off by the end of the event, from the road (R2-CORE-01, 01 §13.1 "all time margins are
 * differences of passing times at the same checkpoint or at the line"): the leader's line time plus the gap the
 * car has to the leader where it stands, i.e. the time since the leader passed that spot. This is the gap the HUD
 * shows at that moment, and it never decreases down the order by progress.
 * @param {object} R race internals
 * @param {object} lead the classified leader (finished)
 * @param {object} car the car cut off
 * @param {number} tEnd end time of the tick
 * @returns {number} total time, or −1 when the leader's checkpoints do not cover the car's progress
 */
function roadTime(R, lead, car, tEnd) {
  const t = passingTime(R, lead, car.p);
  if (t < 0) return -1;
  return lead.finishTime + (tEnd - t);
}

function estimateFinish(R, car, tEnd) {
  if (R.finishLaps <= 0) return tEnd;
  const L = R.track.L;
  const remaining = R.finishLaps * L - car.p;
  if (remaining <= 0) return tEnd;
  let pace = 0;
  if (car.lastLap > 0) pace = L / car.lastLap;
  else if (car.p > 0 && tEnd > 0) pace = car.p / tEnd;
  if (!(pace > 1)) pace = 0.5 * car.stats.vTop;
  return tEnd + remaining / pace;
}

function conclude(R) {
  const tEnd = R.time + DT;
  settleFinishers(R);
  rankCars(R, false);
  // Cars still running are timed from the road behind the classified leader. 01 §13.1's pace estimate stays for
  // a human cut off by the timeout (and for any car the leader's table does not cover, or with no finisher).
  const first = R.cars[R.order[0]];
  const lead = R.finishLaps > 0 && R.mode !== 'TA' && first.finished && first.mode === FINISHED ? first : null;
  for (let k = 0; k < R.order.length; k++) {
    const c = R.cars[R.order[k]];
    if (!running(c)) continue;
    if (R.mode === 'TA') {
      c.totalTime = c.lapTimes.reduce((a, b) => a + b, 0);
    } else {
      const t = lead && !c.human ? roadTime(R, lead, c, tEnd) : -1;
      c.totalTime = t >= 0 ? t : estimateFinish(R, c, tEnd);
    }
    c.cutOff = true;
    if (c.mode === DESLOTTED) {
      c.v = 0;
      c.d = R.track.offsets[c.lane];
    }
    c.mode = FINISHED;
    c.ghost = false;
    c.finT = FINISHED_TANGIBLE_TIME;
    c.cruiseV = c.v;
    c.boostReq = -1;
    resetLaneIfArmed(c);
    c.finishOrder = R.finishCount++;
  }
  rankCars(R, false);
  // A car classified behind another never has the shorter time (R2-CORE-01): a cut-off time is raised to the
  // time of the car classified just ahead of it (eliminated cars keep their elimination times).
  if (R.finishLaps > 0 && R.mode !== 'TA') {
    let prev = -1;
    for (let k = 0; k < R.order.length; k++) {
      const c = R.cars[R.order[k]];
      if (c.mode === ELIMINATED) continue;
      if (c.cutOff && prev > c.totalTime) c.totalTime = prev;
      prev = c.totalTime;
    }
  }
  R.state = 'DONE';
  R.endTime = tEnd;
  emit(R, { type: 'raceEnd', at: tEnd });
}

function resetLaneIfArmed(c) {
  if (c.lc.state === 'ARMED') resetLane(c);
}

/**
 * Tick step 8, last part: end the event when the mode's rule says so (01 §13.1, §13.5, §13.7, §13.8), or at
 * the safety time limit.
 * @param {object} R race internals
 * @returns {void}
 */
export function endCheck(R) {
  if (R.state === 'DONE') return;
  const tEnd = R.time + DT;
  const cars = R.cars;
  let done = false;
  if (R.mode === 'EDGE' || R.mode === 'RUSH') {
    if (tEnd >= R.duration - 1e-9) {
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (c.traffic || c.mode === FINISHED) continue;
        c.totalTime = R.duration;
        finishCar(R, c, R.duration);
      }
      done = true;
    }
  } else if (R.mode === 'ELIM') {
    if (R.elim.winner >= 0) {
      done = true;
    } else if (R.humans > 0) {
      let out = true;
      for (let i = 0; i < cars.length; i++) if (cars[i].human && cars[i].mode !== ELIMINATED) out = false;
      if (out && tEnd >= R.elim.humanOutT + ELIM_PLAYER_OUT_TIME - 1e-9) done = true;
    }
  } else if (R.firstFinishTime >= 0) {
    let all = true;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (R.humans > 0 && !c.human) continue;
      if (!(c.finished || c.mode === ELIMINATED)) all = false;
    }
    if (all || tEnd >= R.firstFinishTime + FINISH_TIMEOUT - 1e-9) done = true;
  }
  if (!done && tEnd >= R.maxTime) done = true;
  if (done) conclude(R);
}
