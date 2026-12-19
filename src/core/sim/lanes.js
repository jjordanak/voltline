// Voltline — lane changes (01-gameplay.md §5): arming, the IDLE / ARMED / CHANGING / ABORTING state machine,
// the fixed-length quintic switch curve, the target-clear rule and side rubs.

import {
  LC_LEN, LC_MARGIN, LC_MAX_PER_ZONE, LC_MIN_V, CAR_LEN, SIDE_RUB_DD, SIDE_RUB_STAB, SIDE_RUB_SPEED, RUSH_WALL_GAP,
} from '../constants.js';
import { quintic } from '../math.js';
import { laneGap } from './physics.js';
import { RACING, LC_IDLE, LC_ARMED, LC_CHANGING, LC_ABORTING, tangible, claims } from './car.js';
import { emit } from './events.js';

/**
 * Put a car's lane-change state back to IDLE in its logical lane (deslot, re-slot, re-placement).
 * @param {object} car
 * @returns {void}
 */
export function resetLane(car) {
  const lc = car.lc;
  lc.state = LC_IDLE;
  lc.dir = 0;
  lc.count = 0;
  lc.from = car.lane;
  lc.to = car.lane;
  lc.u = 0;
  lc.slope = 0;
  lc.queued = 0;
  lc.blockedZone = -1;
}

/**
 * A lane request (CarInput.lane = ±1) arrives: arm, extend, reduce, cancel or queue it (01 §5.2, §5.3).
 * @param {object} R race internals
 * @param {object} car
 * @param {number} dir −1 (left, lower index) or +1 (right)
 * @returns {void}
 */
export function laneInput(R, car, dir) {
  const lc = car.lc;
  const lanes = R.track.lanes;
  if (lc.state === LC_CHANGING || lc.state === LC_ABORTING) {
    lc.queued = dir;
    return;
  }
  if (lc.state === LC_IDLE) {
    const t = car.lane + dir;
    if (t < 0 || t >= lanes) {
      emit(R, { type: 'laneDenied', car: car.id, ci: car.index, reason: 'edge' });
      return;
    }
    lc.state = LC_ARMED;
    lc.dir = dir;
    lc.count = 1;
    lc.from = car.lane;
    lc.to = t;
    lc.blockedZone = -1;
    emit(R, { type: 'laneArmed', car: car.id, ci: car.index, dir, count: 1 });
    return;
  }
  // ARMED
  if (dir === lc.dir) {
    if (lc.count >= 2) return;
    const t2 = car.lane + 2 * dir;
    if (t2 < 0 || t2 >= lanes) {
      emit(R, { type: 'laneDenied', car: car.id, ci: car.index, reason: 'edge' });
      return;
    }
    lc.count = 2;
    emit(R, { type: 'laneArmed', car: car.id, ci: car.index, dir, count: 2 });
  } else {
    lc.count -= 1;
    if (lc.count <= 0) {
      resetLane(car);
      emit(R, { type: 'laneCancel', car: car.id, ci: car.index });
    } else {
      emit(R, { type: 'laneArmed', car: car.id, ci: car.index, dir: lc.dir, count: lc.count });
    }
  }
}

/**
 * The clear test of 01 §5.5 for `car` moving into `target`.
 * @param {object} R race internals
 * @param {object} car
 * @param {number} target lane index
 * @returns {boolean} true when no tangible car that claims the target lane is inside the blocking interval
 */
export function targetClear(R, car, target) {
  const track = R.track;
  const cars = R.cars;
  const v = car.v;
  const T = LC_LEN / (v > LC_MIN_V ? v : LC_MIN_V);
  const dT = track.offsets[target];
  const reach = CAR_LEN + LC_MARGIN;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || !tangible(c) || !claims(c, target)) continue;
    const g = laneGap(track, car.s, c.s, dT);
    const dv = c.v - v;
    const lo = -(reach + (dv > 0 ? dv * T : 0));
    const hi = reach + (dv < 0 ? -dv * T : 0);
    if (g > lo && g < hi) return false;
  }
  return true;
}

/**
 * Lanes claimed by the other tangible traffic cars of an Overtake Rush within ±RUSH_WALL_GAP m of `car` (its logical
 * lane, and its target while changing): the cars that, with a change of `car`, could close the last free lane.
 * @param {object} R race internals
 * @param {object} car a traffic car
 * @returns {number} lane bitmask
 */
export function nearTrafficBits(R, car) {
  const cars = R.cars;
  let near = 0;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || !c.traffic || !tangible(c)) continue;
    let g = laneGap(R.track, car.s, c.s, 0);
    if (g < 0) g = -g;
    if (g >= RUSH_WALL_GAP) continue;
    near |= 1 << c.lane;
    if (c.lc.state === LC_CHANGING || c.lc.state === LC_ABORTING) near |= 1 << c.lc.to;
  }
  return near;
}

/**
 * Tick step 1, lane part: every armed racing car inside a start window tries to begin its change. Cars are
 * evaluated in descending progress so the car ahead claims a contested lane first (01 §5.5).
 * In Overtake Rush a traffic car's change is also judged here, when it would start, against 01 §13.8's free lane:
 * one that would leave traffic claiming every lane within ±RUSH_WALL_GAP m counts as blocked (final round,
 * R3-SE-01: the drivers judge it when they arm, from what they see, and two re-placed or neighbouring cars could
 * still close the wall together).
 * @param {object} R race internals
 * @returns {void}
 */
export function startLaneChanges(R) {
  const track = R.track;
  const order = R.order;
  for (let k = 0; k < order.length; k++) {
    const car = R.cars[order[k]];
    const lc = car.lc;
    if (lc.state !== LC_ARMED || car.mode !== RACING) continue;
    const zi = car.zoneIdx;
    const inWindow = zi >= 0 && car.s <= track.zones[zi].s1 - LC_LEN;
    if (inWindow) {
      if (lc.changes >= LC_MAX_PER_ZONE) continue;
      const target = car.lane + lc.dir;
      const wall = car.traffic && R.rush &&
        ((1 << car.lane) | (1 << target) | nearTrafficBits(R, car)) === (1 << track.lanes) - 1;
      if (!wall && targetClear(R, car, target)) {
        lc.state = LC_CHANGING;
        lc.from = car.lane;
        lc.to = target;
        lc.p0 = car.p;
        lc.u = 0;
        lc.slope = 0;
        lc.count -= 1;
        lc.changes += 1;
        lc.blockedZone = -1;
        emit(R, { type: 'laneStart', car: car.id, ci: car.index, from: lc.from, to: lc.to });
      } else {
        lc.blockedZone = zi;
      }
    } else if (lc.blockedZone >= 0) {
      // Blocked for the whole window it was armed in: drop the request instead of firing it a corner late.
      resetLane(car);
      emit(R, { type: 'laneDenied', car: car.id, ci: car.index, reason: 'blocked' });
    }
  }
}

/**
 * Tick step 3, lane part: move a changing car along the switch curve (01 §5.4) and finish the change.
 * @param {object} R race internals
 * @param {object} car
 * @returns {void}
 */
export function advanceLaneChange(R, car) {
  const lc = car.lc;
  if (lc.state !== LC_CHANGING && lc.state !== LC_ABORTING) return;
  const offs = R.track.offsets;
  const u = (car.p - lc.p0) / LC_LEN;
  if (u < 1) {
    const dF = offs[lc.from];
    const dT = offs[lc.to];
    lc.u = u < 0 ? 0 : u;
    car.d = dF + (dT - dF) * quintic(lc.u);
    const w = lc.u * (1 - lc.u);
    lc.slope = ((dT - dF) * 30 * w * w) / LC_LEN;
    if (lc.u >= 0.5) car.lane = lc.to;
    return;
  }
  const aborted = lc.state === LC_ABORTING;
  car.lane = lc.to;
  car.d = offs[lc.to];
  if (!aborted) car.laneChanges += 1;
  emit(R, { type: 'laneEnd', car: car.id, ci: car.index, lane: car.lane, aborted });
  const queued = lc.queued;
  const more = !aborted && lc.count > 0;
  const dir = lc.dir;
  const count = lc.count;
  resetLane(car);
  if (more) {
    lc.state = LC_ARMED;
    lc.dir = dir;
    lc.count = count;
    lc.to = car.lane + dir;
  }
  if (queued !== 0) laneInput(R, car, queued);
}

/**
 * Tick step 5, lane part: side rubs (01 §5.5). A car less than half-way through a change aborts back to its
 * origin lane when a tangible car that claims the target lane is alongside it.
 * @param {object} R race internals
 * @returns {void}
 */
export function sideRubs(R) {
  const track = R.track;
  const cars = R.cars;
  for (let i = 0; i < cars.length; i++) {
    const car = cars[i];
    const lc = car.lc;
    if (lc.state !== LC_CHANGING || lc.u >= 0.5 || car.mode !== RACING || car.ghost) continue;
    for (let j = 0; j < cars.length; j++) {
      const c = cars[j];
      if (c === car || !tangible(c) || !claims(c, lc.to)) continue;
      let dd = car.d - c.d;
      if (dd < 0) dd = -dd;
      if (dd >= SIDE_RUB_DD) continue;
      let g = laneGap(track, car.s, c.s, 0.5 * (car.d + c.d));
      if (g < 0) g = -g;
      if (g >= CAR_LEN) continue;
      const u = 1 - lc.u;
      const from = lc.from;
      lc.from = lc.to;
      lc.to = from;
      lc.u = u;
      lc.p0 = car.p - u * LC_LEN;
      lc.state = LC_ABORTING;
      lc.count = 0;
      car.lane = lc.to;
      car.S -= SIDE_RUB_STAB;
      car.v *= SIDE_RUB_SPEED;
      car.lapClean = false;
      car.hitBy = c.index;
      car.hitTime = R.time;
      emit(R, { type: 'sideRub', car: car.id, ci: car.index, other: c.id });
      break;
    }
  }
}
