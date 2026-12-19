// Voltline — progress bookkeeping (01-gameplay.md §13.1, §13.2): line crossings with interpolated times,
// sectors, 50 m checkpoints and gaps, ranking, position events and overtake detection.

import {
  DT, CHECKPOINT_STEP, OVERTAKE_HYST, OVERTAKE_DRAFT_WINDOW, BONUS_CLEAN_LAP, BONUS_OVERTAKE,
  BONUS_OVERTAKE_COOLDOWN, CELL_CU, SECTORS,
} from '../constants.js';
import { RACING, DESLOTTED, FINISHED, ELIMINATED } from './car.js';
import { addCharge } from './boost.js';
import { resetLane } from './lanes.js';
import { emit } from './events.js';

function rankClass(c) {
  if (c.mode === ELIMINATED) return 2;
  if (c.finishOrder >= 0) return 0;
  return 1;
}

function ahead(a, b) {
  const ca = rankClass(a);
  const cb = rankClass(b);
  if (ca !== cb) return ca < cb;
  if (ca === 0) return a.finishOrder < b.finishOrder;
  if (ca === 2) return a.elimPos !== b.elimPos ? a.elimPos < b.elimPos : a.index < b.index;
  if (a.p !== b.p) return a.p > b.p;
  return a.index < b.index;
}

/**
 * Recompute the ranking (finishers by finish order, then running cars by progress, then eliminated cars by
 * their classification) and emit `position` for every car whose rank changed (not in Overtake Rush, where the
 * rank among recycled traffic means nothing).
 * @param {object} R race internals
 * @param {boolean} [quiet] true to skip the events (initial grid order)
 * @returns {void}
 */
export function rankCars(R, quiet) {
  const order = R.order;
  const cars = R.cars;
  const n = order.length;
  for (let i = 1; i < n; i++) {
    const ci = order[i];
    let j = i - 1;
    while (j >= 0 && ahead(cars[ci], cars[order[j]])) {
      order[j + 1] = order[j];
      j--;
    }
    order[j + 1] = ci;
  }
  for (let k = 0; k < n; k++) {
    const c = cars[order[k]];
    if (c.pos !== k + 1) {
      if (!quiet && !R.rush) emit(R, { type: 'position', car: c.id, ci: c.index, from: c.pos, to: k + 1 });
      c.pos = k + 1;
    }
  }
}

/**
 * Mark a car as finished at interpolated time `t`. The finish order and the `finish` event are settled by
 * `progressTick` after every crossing of the tick is known.
 * @param {object} R race internals
 * @param {object} car
 * @param {number} t finish time, seconds since GO
 * @returns {void}
 */
export function finishCar(R, car, t) {
  if (car.mode === FINISHED) return;
  if (car.mode === DESLOTTED) car.removed = false;
  car.mode = FINISHED;
  car.ghost = false;
  car.marshal = false;
  car.finished = true;
  car.finishTime = t;
  car.finT = 0;
  car.cruiseV = car.v;
  car.boostReq = -1;
  if (car.lc.state === 'ARMED') resetLane(car);
  R.tickFinishers.push(car);
}

function onLap(R, car, t) {
  const lapTime = t - car.lapStartT;
  car.lapStartT = t;
  car.lapsDone += 1;
  const outLap = R.mode === 'TA' && car.lapsDone === 1;
  const clean = car.lapClean;
  let best = false;
  if (!outLap) {
    car.lapTimes.push(lapTime);
    car.lastLap = lapTime;
    if (car.bestLap === 0 || lapTime < car.bestLap) {
      car.bestLap = lapTime;
      best = true;
    }
    if (clean) car.cleanLaps += 1;
    R.lapCrossers.push(car);
  }
  if (clean) addCharge(R, car, BONUS_CLEAN_LAP * car.stats.chargeMul);
  car.lapClean = true;
  emit(R, {
    type: 'lap', car: car.id, ci: car.index, lap: R.mode === 'TA' ? car.lapsDone - 1 : car.lapsDone, time: lapTime,
    clean, best, outLap, at: t,
  });
  const total = R.finishLaps;
  if (total > 0 && car.lapsDone >= total) {
    if (R.mode === 'TA') {
      // Time Attack: the out-lap is excluded from every time (01 §13.4).
      let sum = 0;
      for (let i = 0; i < car.lapTimes.length; i++) sum += car.lapTimes[i];
      car.totalTime = sum;
    } else {
      car.totalTime = t;
    }
    finishCar(R, car, t);
    return;
  }
  // Time Attack: every timed lap starts with exactly one cell (01 §13.4).
  if (R.mode === 'TA') car.cu = CELL_CU;
  if (R.lapsTotal > 0 && car.lapsDone === R.lapsTotal - 1) emit(R, { type: 'finalLap', car: car.id, ci: car.index });
}

function crossings(R, car) {
  const L = R.track.L;
  const moved = car.p - car.pPrev;
  if (!car.crossedLine && car.p >= 0) car.crossedLine = true;
  // Checkpoints every 50 m.
  if (car.p >= 0) {
    const k = Math.floor(car.p / CHECKPOINT_STEP);
    if (k > car.cpLast) {
      let f = moved > 0 ? (k * CHECKPOINT_STEP - car.pPrev) / moved : 1;
      if (f < 0) f = 0; else if (f > 1) f = 1;
      if (k >= car.cpTimes.length) {
        const grown = new Float64Array(car.cpTimes.length * 2 > k + 1 ? car.cpTimes.length * 2 : k + 64);
        grown.set(car.cpTimes);
        car.cpTimes = grown;
      }
      car.cpTimes[k] = R.time + DT * f;
      car.cpLast = k;
      R.cpCrossers.push(car);
    }
  }
  // Sectors and the line.
  for (let guard = 0; guard < 4 && car.mode === RACING; guard++) {
    const boundary = car.sector === SECTORS - 1
      ? (car.lapsDone + 1) * L
      : car.lapsDone * L + ((car.sector + 1) * L) / SECTORS;
    if (car.p < boundary) break;
    let f = moved > 0 ? (boundary - car.pPrev) / moved : 1;
    if (f < 0) f = 0; else if (f > 1) f = 1;
    const t = R.time + DT * f;
    const st = t - car.sectorStartT;
    const idx = car.sector;
    const pb = car.bestSectors[idx] === 0 || st < car.bestSectors[idx];
    if (pb) car.bestSectors[idx] = st;
    car.sectorStartT = t;
    emit(R, { type: 'sector', car: car.id, ci: car.index, index: idx, time: st, best: pb, at: t });
    if (idx === SECTORS - 1) {
      car.sector = 0;
      onLap(R, car, t);
    } else {
      car.sector = idx + 1;
    }
  }
}

function pass(R, A, B) {
  // A moved from at least 2 m behind B to at least 2 m ahead of it.
  if (A.mode !== RACING) return;
  if (B.mode !== RACING || B.ghost) return;      // a position gained, not an overtake
  const n = R.cars.length;
  const boost = A.bursting;
  const draft = R.time - A.lastDraftTime <= OVERTAKE_DRAFT_WINDOW;
  A.overtakes += 1;
  if (boost) A.boostOvertakes += 1;
  if (draft) A.draftOvertakes += 1;
  B.timesPassed += 1;
  emit(R, { type: 'overtake', by: A.id, of: B.id, boost, draft });
  const key = A.index * n + B.index;
  if (R.time >= R.bonusAt[key]) {
    R.bonusAt[key] = R.time + BONUS_OVERTAKE_COOLDOWN;
    addCharge(R, A, BONUS_OVERTAKE * A.stats.chargeMul);
  }
  if (R.rush && !A.traffic && B.traffic && !B.rushCounted) {
    B.rushCounted = true;                                   // a traffic car counts once per placement (13.8)
    R.rush.passed += 1;
  }
}

function overtakes(R) {
  const cars = R.cars;
  const n = cars.length;
  const behind = R.behind;
  for (let i = 0; i < n - 1; i++) {
    const a = cars[i];
    const ra = a.mode === RACING || a.mode === DESLOTTED;
    for (let j = i + 1; j < n; j++) {
      const b = cars[j];
      const ab = i * n + j;
      const ba = j * n + i;
      if (!ra || !(b.mode === RACING || b.mode === DESLOTTED)) {
        behind[ab] = 0;
        behind[ba] = 0;
        continue;
      }
      const diff = a.p - b.p;
      if (diff >= OVERTAKE_HYST) {
        if (behind[ab]) {
          behind[ab] = 0;
          pass(R, a, b);
        }
        behind[ba] = 1;
      } else if (diff <= -OVERTAKE_HYST) {
        if (behind[ba]) {
          behind[ba] = 0;
          pass(R, b, a);
        }
        behind[ab] = 1;
      }
    }
  }
}

/**
 * Forget the overtake history of one car (a traffic car that was re-placed, 01 §13.8).
 * @param {object} R race internals
 * @param {object} car
 * @returns {void}
 */
export function clearPairs(R, car) {
  const n = R.cars.length;
  for (let j = 0; j < n; j++) {
    R.behind[car.index * n + j] = 0;
    R.behind[j * n + car.index] = 0;
    R.bonusAt[car.index * n + j] = -1e9;
    R.bonusAt[j * n + car.index] = -1e9;
  }
}

/**
 * Tick step 7: line crossings, sector and checkpoint times, clean-lap bonus, finish order, ranking, position
 * events, gaps and overtakes.
 * @param {object} R race internals
 * @returns {void}
 */
export function progressTick(R) {
  const cars = R.cars;
  const n = cars.length;
  R.tickFinishers.length = 0;
  R.lapCrossers.length = 0;
  R.cpCrossers.length = 0;
  for (let i = 0; i < n; i++) {
    const car = cars[i];
    if (car.mode === RACING && !car.traffic) crossings(R, car);
  }
  settleFinishers(R);
  rankCars(R, false);
  for (let i = 0; i < R.lapCrossers.length; i++) R.lapCrossers[i].positionAtLapEnd.push(R.lapCrossers[i].pos);
  // Gaps at the checkpoint just passed: differences of passing times at the same checkpoint (13.1).
  if (!R.rush) {
    for (let i = 0; i < R.cpCrossers.length; i++) {
      const car = R.cpCrossers[i];
      const k = car.cpLast;
      if (car.pos <= 1) {
        car.gapAhead = 0;
        car.gapLeader = 0;
        continue;
      }
      const prev = cars[R.order[car.pos - 2]];
      const lead = cars[R.order[0]];
      if (prev.cpLast >= k) car.gapAhead = car.cpTimes[k] - prev.cpTimes[k];
      if (lead.cpLast >= k) car.gapLeader = car.cpTimes[k] - lead.cpTimes[k];
    }
  }
  overtakes(R);
}

/**
 * Give the cars that finished this tick their finish order (interpolated time, then car index), move the race
 * to FINISHING on the first finisher and emit `finish`.
 * @param {object} R race internals
 * @returns {void}
 */
export function settleFinishers(R) {
  const fin = R.tickFinishers;
  if (fin.length === 0) return;
  for (let i = 1; i < fin.length; i++) {
    const c = fin[i];
    let j = i - 1;
    while (j >= 0 && (fin[j].finishTime > c.finishTime || (fin[j].finishTime === c.finishTime && fin[j].index > c.index))) {
      fin[j + 1] = fin[j];
      j--;
    }
    fin[j + 1] = c;
  }
  for (let i = 0; i < fin.length; i++) {
    const c = fin[i];
    c.finishOrder = R.finishCount++;
    if (R.firstFinishTime < 0) {
      R.firstFinishTime = c.finishTime;
      if (R.state === 'RUNNING') R.state = 'FINISHING';
    }
  }
  rankCars(R, false);
  for (let i = 0; i < fin.length; i++) {
    const c = fin[i];
    emit(R, { type: 'finish', car: c.id, ci: c.index, pos: c.pos, time: c.totalTime });
  }
  fin.length = 0;
}
