// Voltline — Overtake Rush traffic (01-gameplay.md §13.8): the traffic cars' pace levels, their start
// positions, recycling, and a built-in lane-holding driver that is used for any traffic car the host does not
// supply a CarInput for (the AI module's `traffic` driver replaces it by passing inputs).

import {
  CAR_LEN, CONTACT_DD, RUSH_LEVEL_PASSES, RUSH_FV_BASE, RUSH_FV_STEP, RUSH_FV_MAX, RUSH_RHO_BASE, RUSH_RHO_STEP,
  RUSH_RHO_MAX, RUSH_RECYCLE_BEHIND, RUSH_RECYCLE_AHEAD, RUSH_RECYCLE_STEP, RUSH_RECYCLE_STEPS, RUSH_RECYCLE_TIME,
  RUSH_RECYCLE_TAU, DT,
  RUSH_START_FIRST, RUSH_START_GAP, RUSH_LANE_LEVEL, RUSH_LANE_CHANCE, RUSH_SPAWN_STRAIGHT, RUSH_SPAWN_CLEAR,
  RUSH_FREE_LANE, RUSH_PROFILE_RHO, RUSH_WALL_HOLD, RUSH_WALL_K, RUSH_WALL_FLOOR, RUSH_WALL_LOOK,
} from '../constants.js';
import { wrap } from '../math.js';
import { laneGap } from './physics.js';
import { referenceProfile, tableAt, REF_LOOK_T, REF_LOOK_M } from './profile.js';
import { RACING, LC_CHANGING, LC_ABORTING, tangible, onTrack } from './car.js';
import { resetLane, nearTrafficBits } from './lanes.js';
import { clearPairs } from './progress.js';
import { emit } from './events.js';

/**
 * Traffic pace for a rush count (01 §13.8): level k = floor(count / 4).
 * @param {number} count overtakes so far
 * @returns {{ level: number, fv: number, rhoT: number }}
 */
export function rushPace(count) {
  const level = Math.floor(count / RUSH_LEVEL_PASSES);
  const fv = RUSH_FV_BASE + RUSH_FV_STEP * level;
  const rhoT = RUSH_RHO_BASE + RUSH_RHO_STEP * level;
  return { level, fv: fv < RUSH_FV_MAX ? fv : RUSH_FV_MAX, rhoT: rhoT < RUSH_RHO_MAX ? rhoT : RUSH_RHO_MAX };
}

/**
 * Start stations and lanes of the traffic cars: +60, +110, … m, neighbours in different lanes (race PRNG).
 * @param {object} track
 * @param {number} count number of traffic cars
 * @param {object} rng race PRNG
 * @returns {{ p: number, lane: number }[]}
 */
export function trafficStarts(track, count, rng) {
  const out = [];
  let prev = -1;
  for (let k = 0; k < count; k++) {
    let lane;
    if (prev < 0) lane = rng.int(track.lanes);
    else lane = (prev + 1 + rng.int(track.lanes - 1)) % track.lanes;
    prev = lane;
    out.push({ p: RUSH_START_FIRST + RUSH_START_GAP * k, lane });
  }
  return out;
}

/**
 * Create the rush state: per-lane traffic profiles at ρ 0.80 and the level-0 pace.
 * @param {object} R race internals (track set)
 * @param {object} stats CarStats of the traffic cars
 * @returns {object} rush state
 */
export function createRush(R, stats) {
  const profiles = [];
  for (let l = 0; l < R.track.lanes; l++) profiles.push(referenceProfile(R.track, stats, l, { rho: RUSH_PROFILE_RHO }).vT);
  const pace = rushPace(0);
  return {
    count: 0, passed: 0, level: pace.level, fv: pace.fv, rhoT: pace.rhoT,
    f: Math.sqrt(pace.rhoT / RUSH_PROFILE_RHO), profiles, stats, player: 0, vAvg: 0,
    wall: { gap: new Float64Array(8), bits: new Int32Array(8), vel: new Float64Array(8), used: new Uint8Array(8) },
  };
}

/**
 * Run-time free lane (01 §13.8's "keeps at least one lane free", held for the whole run): the speed cap of a
 * traffic car so that no set of traffic cars claiming every lane spans less than RUSH_WALL_GAP m. Walking the
 * traffic cars ahead nearest first, the first one whose lanes complete the cover is the front of the shortest
 * such set this car is the rear of; this car holds RUSH_WALL_HOLD m behind it (the rule is RUSH_WALL_GAP),
 * matching its speed there.
 * Shared by the sim's built-in traffic driver and the AI's traffic driver (src/core/ai/traffic.js).
 * @param {number} lanes lane count of the track
 * @param {number} mask bitmask of the lanes this car claims (its lane, and its target while changing)
 * @param {number} n number of candidates in the arrays (other tangible traffic cars ahead, gap > 0)
 * @param {Float64Array} gap centre-to-centre lane distance ahead of each candidate, metres (> 0)
 * @param {Int32Array} bits bitmask of the lanes each candidate claims
 * @param {Float64Array} vel speed of each candidate, m/s
 * @param {Uint8Array} used scratch, at least n long (overwritten)
 * @returns {number} the speed cap, or Infinity when no candidate completes a cover within RUSH_WALL_LOOK m
 */
export function wallCap(lanes, mask, n, gap, bits, vel, used) {
  const full = (1 << lanes) - 1;
  for (let k = 0; k < n; k++) used[k] = 0;
  let m = mask;
  for (let step = 0; step < n; step++) {
    let best = -1;
    let bg = RUSH_WALL_LOOK;
    for (let k = 0; k < n; k++) {
      if (used[k] === 0 && gap[k] < bg) {
        bg = gap[k];
        best = k;
      }
    }
    if (best < 0) return Infinity;
    used[best] = 1;
    m |= bits[best];
    if (m === full) {
      const v = vel[best];
      const cap = v + RUSH_WALL_K * (bg - RUSH_WALL_HOLD);
      const floor = RUSH_WALL_FLOOR * v;
      return cap > floor ? cap : floor;
    }
  }
  return Infinity;
}

/**
 * Speed along the centreline of a car at lateral offset `d` doing `v` m/s in its own lane: the measure of
 * `laneGap(…, 0)`, which is what wallCap's gaps are. In a corner a car on the outside covers less centreline than its
 * speed says (and one on the inside more), so wallCap must be given these speeds and its cap turned back into the
 * rear car's own lane (final round, R3-SE-01: comparing true speeds against centreline gaps let the rear car close
 * on a slower inside car and the wall shrank to 29 m).
 * @param {object} track compiled Track
 * @param {number} s station of the car (centreline arc length)
 * @param {number} d its lateral offset
 * @param {number} v its speed
 * @returns {number} m/s of centreline
 */
export function centreSpeed(track, s, d, v) {
  return v / laneScale(track, s, d);
}

/**
 * Metres of lane at offset `d` per metre of centreline at station `s` (1 − d·κ, never below 0.1).
 * @param {object} track compiled Track
 * @param {number} s station
 * @param {number} d lateral offset
 * @returns {number}
 */
export function laneScale(track, s, d) {
  let i = Math.floor(s / track.ds);
  if (i >= track.N) i = track.N - 1;
  else if (i < 0) i = 0;
  const m = 1 - d * track.kGeom[i];
  return m > 0.1 ? m : 0.1;
}

/**
 * Whether a set of lanes claimed by traffic within ±RUSH_WALL_GAP m of a car, together with `mask`, covers every
 * lane (a traffic lane change into `mask` would close the last free lane there).
 * @param {number} lanes lane count
 * @param {number} mask lanes the car would claim
 * @param {number} near bitmask of the lanes claimed by other traffic cars within ±RUSH_WALL_GAP m
 * @returns {boolean}
 */
export function wallClosed(lanes, mask, near) {
  return (mask | near) === (1 << lanes) - 1;
}

function claimBits(c) {
  const st = c.lc.state;
  return (1 << c.lane) | ((st === LC_CHANGING || st === LC_ABORTING) ? (1 << c.lc.to) : 0);
}

/** Speed cap of the run-time free lane for a traffic car of the sim (true state), in its own lane's m/s. */
function wallCapOf(R, car) {
  const track = R.track;
  const cars = R.cars;
  const W = R.rush.wall;
  let n = 0;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || !c.traffic || !tangible(c)) continue;
    const g = laneGap(track, car.s, c.s, 0);
    if (g <= 0 || g >= RUSH_WALL_LOOK) continue;
    W.gap[n] = g;
    W.bits[n] = claimBits(c);
    W.vel[n] = centreSpeed(track, c.s, c.d, c.v);
    n++;
  }
  if (n === 0) return Infinity;
  const cap = wallCap(track.lanes, claimBits(car), n, W.gap, W.bits, W.vel, W.used);
  return cap === Infinity ? cap : cap * laneScale(track, car.s, car.d);
}

function targetSpeed(R, car, s) {
  const rush = R.rush;
  let v = tableAt(R.track, rush.profiles[car.lane], s);
  const st = car.lc.state;
  if (st === LC_CHANGING || st === LC_ABORTING) {
    const other = tableAt(R.track, rush.profiles[car.lane === car.lc.to ? car.lc.from : car.lc.to], s);
    if (other < v) v = other;
  }
  v *= rush.f;
  const cap = rush.fv * car.stats.vTop;
  return v < cap ? v : cap;
}

/**
 * Built-in traffic driver: holds its lane, follows the scaled limit profile capped at f_v·vTop, lifts behind a
 * slower car, keeps the run-time free lane (wallCap), never boosts; from level 3 it may arm one lane change when
 * it enters a zone, unless that change would close the last free lane within ±RUSH_WALL_GAP m.
 * @param {object} R race internals
 * @param {object} car a traffic car
 * @param {{ throttle: boolean, lane: number, boost: boolean }} out CarInput to fill
 * @returns {object} out
 */
export function trafficInput(R, car, out) {
  const track = R.track;
  out.boost = false;
  out.lane = 0;
  let target = targetSpeed(R, car, car.s + REF_LOOK_T * car.v + REF_LOOK_M);
  if (car.mode === RACING && !car.ghost) {
    const cap = wallCapOf(R, car);
    if (cap < target) target = cap;
  }
  let throttle = car.v < target;
  if (throttle && car.mode === RACING) {
    const cars = R.cars;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c === car || !tangible(c)) continue;
      let dd = c.d - car.d;
      if (dd < 0) dd = -dd;
      if (dd >= CONTACT_DD) continue;
      const g = laneGap(track, car.s, c.s, 0.5 * (c.d + car.d));
      if (g > 0 && g - CAR_LEN < 4 + 0.35 * car.v && car.v > c.v - 0.5) {
        throttle = false;
        break;
      }
    }
  }
  out.throttle = throttle;
  if (car.zoneEnter && R.rush.level >= RUSH_LANE_LEVEL && car.mode === RACING && R.rng.chance(RUSH_LANE_CHANCE)) {
    let dir = R.rng.chance(0.5) ? 1 : -1;
    const t = car.lane + dir;
    if (t < 0 || t >= track.lanes) dir = -dir;
    if (!wallClosed(track.lanes, (1 << car.lane) | (1 << (car.lane + dir)), nearTrafficBits(R, car))) out.lane = dir;
  }
  return out;
}

function straightAround(track, s) {
  const i0 = Math.floor((s - RUSH_SPAWN_STRAIGHT) / track.ds);
  const i1 = Math.ceil((s + RUSH_SPAWN_STRAIGHT) / track.ds);
  for (let i = i0; i <= i1; i++) {
    const k = ((i % track.N) + track.N) % track.N;
    if (track.kGeom[k] !== 0) return false;
  }
  return true;
}

function near(track, sA, sB, dist) {
  let ds = sA - sB;
  if (ds < 0) ds = -ds;
  if (ds > 0.5 * track.L) ds = track.L - ds;
  return ds < dist;
}

function place(R, car, player) {
  const track = R.track;
  const cars = R.cars;
  let ahead = RUSH_RECYCLE_TIME * R.rush.vAvg;
  if (ahead < RUSH_RECYCLE_AHEAD) ahead = RUSH_RECYCLE_AHEAD;
  const base = player.p + ahead + RUSH_RECYCLE_STEP * R.rng.int(RUSH_RECYCLE_STEPS);
  const cand = R.scratchLanes;
  for (let off = 0; off < track.L; off += 1) {
    const pp = base + off;
    const s = wrap(pp, track.L);
    if (!straightAround(track, s)) continue;
    let m = 0;
    for (let lane = 0; lane < track.lanes; lane++) {
      let ok = true;
      let freeLanes = 0;
      for (let other = 0; other < track.lanes && ok; other++) {
        let trafficHere = other === lane;
        for (let i = 0; i < cars.length; i++) {
          const c = cars[i];
          if (c === car || !onTrack(c)) continue;
          const inLane = c.lane === other || ((c.lc.state === LC_CHANGING || c.lc.state === LC_ABORTING) && c.lc.to === other);
          if (!inLane) continue;
          if (other === lane && near(track, c.s, s, RUSH_SPAWN_CLEAR)) ok = false;
          if (c.traffic && near(track, c.s, s, RUSH_FREE_LANE)) trafficHere = true;
        }
        if (!trafficHere) freeLanes++;
      }
      if (ok && freeLanes > 0) cand[m++] = lane;
    }
    if (m === 0) continue;
    const lane = cand[R.rng.int(m)];
    car.p = pp;
    car.pPrev = pp;
    car.s = s;
    car.lane = lane;
    car.d = track.offsets[lane];
    resetLane(car);
    car.lc.changes = 0;
    car.zoneIdx = -1;
    car.mode = RACING;
    car.ghost = false;
    car.removed = false;
    car.S = car.stats.stabMax;
    car.phi = 0;
    car.motor = 1;
    car.brakeLvl = 0;
    car.tRel = 0;
    car.boostT = 0;
    car.draft = 0;
    car.draftTarget = -1;
    car.lowStab = false;
    car.v = targetSpeed(R, car, s + REF_LOOK_M);
    car.warp += 1;
    car.rushCounted = false;
    clearPairs(R, car);
    emit(R, { type: 'trafficSpawn', car: car.id, ci: car.index, s, lane });
    return;
  }
}

/**
 * Tick step 8 for Overtake Rush: count the passes of this tick, raise the pace level, and recycle every
 * traffic car that has fallen more than 50 m behind the player (01 §13.8).
 * @param {object} R race internals
 * @returns {void}
 */
export function rushTick(R) {
  const rush = R.rush;
  while (rush.count < rush.passed) {
    rush.count += 1;
    const pace = rushPace(rush.count);
    rush.level = pace.level;
    rush.fv = pace.fv;
    rush.rhoT = pace.rhoT;
    rush.f = Math.sqrt(pace.rhoT / RUSH_PROFILE_RHO);
    emit(R, { type: 'rushPass', count: rush.count, level: rush.level });
  }
  const player = R.cars[rush.player];
  // The player's speed, averaged over RUSH_RECYCLE_TAU s (a deslot or a hairpin does not pull the next car close).
  rush.vAvg += (player.v - rush.vAvg) * (DT / RUSH_RECYCLE_TAU);
  for (let i = 0; i < R.cars.length; i++) {
    const car = R.cars[i];
    if (!car.traffic) continue;
    if (car.p < player.p - RUSH_RECYCLE_BEHIND) place(R, car, player);
  }
}
