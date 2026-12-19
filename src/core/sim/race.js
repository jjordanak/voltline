// Voltline — the race: createRace(config) → { step, snapshot, drainEvents, result } (01-gameplay.md §1, §15).
// One fixed 1/120 s tick in the order of §1.4. Everything a car does comes from its CarInput; the only
// randomness is the seeded race PRNG (traffic lanes and re-placements).

import {
  DT, TICK_HZ, COUNTDOWN_TIME, START_CU, DESLOT_TIME, EDGE_LO, EDGE_HI, OVER_SPAN, LOAD_LIGHT, SLICK_GRIP,
  PHI_EDGE, PHI_OVER, PHI_STAB, PHI_RISE, PHI_FALL, LAUNCH_HELD_MUL, LAUNCH_HELD_TIME, LAUNCH_PERFECT_WINDOW,
  LAUNCH_PERFECT_MUL, LAUNCH_PERFECT_TIME, LAUNCH_PERFECT_CU, GHOST_MIN, GHOST_MAX, RESLOT_CLEAR, RESLOT_WAIT_MAX,
  CAR_LEN, CONTACT_DD, FINISHED_TANGIBLE_TIME, FINISHED_SPEED, FINISHED_RHO, ELIMINATED_REMOVE_TIME,
  EDGE_CHARGE_RHO_MAX, MAX_RACE_TIME, BUMP_BLAME_TIME, NEAR_SAVE_LO, NEAR_SAVE_HI, RUSH_TRAFFIC,
  RUSH_TRAFFIC_2LANE, DRAFT_LEN, MARSHAL_V, MARSHAL_TICKS, MARSHAL_WAIT_GAP, MARSHAL_WAIT_V, MARSHAL_GO_V,
  MARSHAL_CLEAR_GAP, MARSHAL_CLEAR_T, FINISHED_GAP, FINISHED_GAP_T, FINISHED_LOOK,
} from '../constants.js';
import { wrap } from '../math.js';
import { mulberry32 } from '../prng.js';
import { compileTrack } from '../track/compile.js';
import { getTrack, resolveSlot } from '../track/layouts.js';
import { poseAt, zoneAt } from '../track/sample.js';
import { resolveStats, checkStats } from './stats.js';
import { stepLongitudinal, stepStability, scrubOf, gripState, limitSpeed, laneGap } from './physics.js';
import {
  createCar, GRID, RACING, DESLOTTED, FINISHED, ELIMINATED, LC_CHANGING, LC_ABORTING, tangible, onTrack,
} from './car.js';
import { laneInput, startLaneChanges, advanceLaneChange, sideRubs, resetLane } from './lanes.js';
import { computeDraft, resolveContacts } from './contact.js';
import { addCharge, boostInput, boostBufferTick, chargeTick } from './boost.js';
import { rankCars, progressTick } from './progress.js';
import { MODES, placeGrid, createEdge, edgeTick, elimTick, endCheck } from './modes.js';
import { createRush, trafficStarts, trafficInput, rushTick } from './traffic.js';
import { buildResult } from './result.js';
import { createSnapshot, fillSnapshot } from './snapshot.js';
import { emit } from './events.js';

const EPS = 1e-9;
const LAP_MODES = { RACE: true, DUEL: true, VERSUS: true, TA: true };

function resolveTrack(spec) {
  if (!spec) throw new Error('RaceConfig.track is missing');
  if (spec.N && spec.laneS && spec.kPhys) return spec;                       // an already compiled Track
  const variant = { reverse: !!spec.reverse, mirror: !!spec.mirror };
  if (spec.def) return compileTrack(spec.def, variant);
  if (spec.slot) {
    const r = resolveSlot(spec.slot);
    return getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror });
  }
  if (spec.id) return getTrack(spec.id, variant);
  throw new Error('RaceConfig.track needs an id, a slot, a def, or a compiled Track');
}

/**
 * After the flag a finished car keeps its distance to the nearest solid car ahead in its lane (R1-CORE-03): the
 * speed from which it could still stop FINISHED_GAP m (plus FINISHED_GAP_T s of its speed) behind that car if
 * it braked as hard; once inside that, a little below that car's speed so the gap re-opens.
 * @param {object} R race internals
 * @param {object} car a FINISHED car
 * @returns {number} speed cap, Infinity with nobody ahead
 */
function finishedFollow(R, car) {
  const track = R.track;
  const cars = R.cars;
  let best = FINISHED_LOOK + CAR_LEN;
  let ahead = null;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || !onTrack(c) || (c.mode === RACING && c.ghost)) continue;
    let dd = c.d - car.d;
    if (dd < 0) dd = -dd;
    if (dd >= CONTACT_DD) continue;
    const g = laneGap(track, car.s, c.s, 0.5 * (c.d + car.d));
    if (g > 0 && g < best) {
      best = g;
      ahead = c;
    }
  }
  if (ahead === null) return Infinity;
  const room = best - CAR_LEN - FINISHED_GAP - FINISHED_GAP_T * car.v;
  const va = ahead.v;
  if (room <= 0) return va > 1 ? va - 1 : 0;
  return Math.sqrt(va * va + 2 * car.stats.brake * room);
}

/** Whether any other car on the track overlaps `car` (same lane by offset, less than a car length apart). */
function overlapping(R, car) {
  const cars = R.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || !onTrack(c)) continue;
    let dd = c.d - car.d;
    if (dd < 0) dd = -dd;
    if (dd >= CONTACT_DD) continue;
    let g = laneGap(R.track, car.s, c.s, 0.5 * (c.d + car.d));
    if (g < 0) g = -g;
    if (g < CAR_LEN - 0.05) return true;
  }
  return false;
}

function finishedThrottle(R, car) {
  if (car.rho >= FINISHED_RHO) return false;
  let target = car.finT < FINISHED_TANGIBLE_TIME ? car.cruiseV : FINISHED_SPEED;
  const lim = limitSpeed(R.track, car.stats, car.s + 0.5 * car.v + 5, car.lane, FINISHED_RHO);
  if (lim < target) target = lim;
  const follow = finishedFollow(R, car);
  if (follow < target) target = follow;
  return car.v < target;
}

function deslot(R, car) {
  const track = R.track;
  const stats = car.stats;
  const blamed = R.time - car.hitTime <= BUMP_BLAME_TIME && car.hitBy >= 0;
  const other = blamed ? R.cars[car.hitBy] : null;
  let side;
  if (car.kPhys !== 0) {
    side = car.kPhys > 0 ? -1 : 1;
  } else {
    const dd = other ? car.d - other.d : 0;
    side = dd > 0 ? 1 : (dd < 0 ? -1 : (car.index % 2 === 0 ? 1 : -1));
  }
  const pose = poseAt(track, car.s, car.d, R.pose);
  const vFrac = car.v / stats.vTop;
  emit(R, {
    type: 'deslot', car: car.id, ci: car.index,
    pos: { x: pose.x, y: pose.y, z: pose.z }, v: car.v, vFrac,
    tangent: { x: pose.tx, y: pose.ty, z: pose.grade }, normal: { x: pose.nx, y: pose.ny },
    side, cause: blamed ? 'bump' : 'grip', by: other ? other.id : null,
    s: car.s, d: car.d, lane: car.lane, heading: pose.heading, phi: car.phi,
  });
  car.deslots += 1;
  if (vFrac > car.maxDeslotSpeedFrac) car.maxDeslotSpeedFrac = vFrac;
  car.lowStab = false;
  car.lapClean = false;
  if (car.boostT > 0) {
    car.boostT = 0;
    emit(R, { type: 'boostEnd', car: car.id, ci: car.index });
  }
  car.boostReq = -1;
  if (car.inEdge) emit(R, { type: 'edgeExit', car: car.id, ci: car.index });
  if (car.draft > 0) emit(R, { type: 'draftExit', car: car.id, ci: car.index });
  if (car.onStrip) emit(R, { type: 'stripExit', car: car.id, ci: car.index });
  if (car.light) emit(R, { type: 'light', car: car.id, ci: car.index, on: false });
  car.inEdge = false;
  car.inOver = false;
  car.onStrip = false;
  car.onSlick = false;
  car.light = false;
  car.draft = 0;
  car.draftTarget = -1;
  car.edgeChain = 0;
  car.mode = DESLOTTED;
  car.ghost = false;
  car.marshal = false;
  car.marshalT = 0;
  car.deslotT = 0;
  // Re-slot point: this station; the target lane if a change was at least half done (car.lane already is).
  car.d = track.offsets[car.lane];
  resetLane(car);
  car.S = 0;
  car.v = 0;
  car.a = 0;
  car.motor = 0;
  car.brakeLvl = 0;
  car.rho = 0;
  car.edge = 0;
  car.over = 0;
  car.load = 1;
  if (R.edge && R.edge.car === car.index) R.edge.M = 1;
}

function nearCar(R, car, reach) {
  const cars = R.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || !tangible(c)) continue;
    let dd = c.d - car.d;
    if (dd < 0) dd = -dd;
    if (dd >= CONTACT_DD) continue;
    let g = laneGap(R.track, car.s, c.s, 0.5 * (c.d + car.d));
    if (g < 0) g = -g;
    if (g < reach) return c;
  }
  return null;
}

function reslotTick(R, car) {
  car.deslotT += DT;
  if (car.deslotT < R.rules.deslotTime - EPS) return;
  // Wait (at most 1 s more) while a tangible car's centre is within 6 m of the re-slot point.
  if (car.deslotT < R.rules.deslotTime + RESLOT_WAIT_MAX - EPS && nearCar(R, car, RESLOT_CLEAR)) return;
  car.mode = RACING;
  car.ghost = true;
  car.ghostT = 0;
  car.v = 0;
  car.S = car.stats.stabMax;
  car.phi = 0;
  car.motor = 0;
  car.brakeLvl = 0;
  car.tRel = 0;
  car.d = R.track.offsets[car.lane];
  car.pPrev = car.p;
  emit(R, { type: 'reslot', car: car.id, ci: car.index });
}

function ghostTick(R, car) {
  car.ghostT += DT;
  if (car.ghostT < GHOST_MIN - EPS) return;
  const c = nearCar(R, car, CAR_LEN + 1);
  if (c) {
    if (car.ghostT < GHOST_MAX - EPS) return;
    // Hard cap: the car further back is moved to CAR_LEN + 1 behind the other.
    const g = laneGap(R.track, car.s, c.s, 0.5 * (c.d + car.d));
    const back = g >= 0 ? car : c;
    const dist = g >= 0 ? g : -g;
    back.p -= (CAR_LEN + 1 - dist) / (1 - back.d * back.kGeom);
    back.s = wrap(back.p, R.track.L);
  }
  car.ghost = false;
  emit(R, { type: 'ghostEnd', car: car.id, ci: car.index });
}

/**
 * Whether a launched, tangible, slotted car is waiting right behind `car` in its lane (the marshal rule).
 * @param {object} R race internals
 * @param {object} car the car that may be in the way
 * @returns {boolean}
 */
function waitingBehind(R, car) {
  const cars = R.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || c.mode !== RACING || c.ghost || !c.launched || c.v >= MARSHAL_WAIT_V) continue;
    let dd = c.d - car.d;
    if (dd < 0) dd = -dd;
    if (dd >= CONTACT_DD) continue;
    const g = laneGap(R.track, c.s, car.s, 0.5 * (c.d + car.d));
    if (g > 0 && g - CAR_LEN < MARSHAL_WAIT_GAP) return true;
  }
  return false;
}

/**
 * Marshal (01 §14.2 #4 "traffic never traps a car for good", R1-CORE-02): a car standing on the track for
 * MARSHAL_TICKS ticks while somebody waits behind it in its lane becomes a ghost (lane changes stay inside the
 * zones; the ghost is what lets the queue through).
 */
function marshalTick(R, car) {
  if (car.v < MARSHAL_V && waitingBehind(R, car)) {
    car.marshalT += 1;
    if (car.marshalT >= MARSHAL_TICKS) {
      car.marshalT = 0;
      car.marshal = true;
      car.ghost = true;
      car.ghostT = 0;
      emit(R, { type: 'marshal', car: car.id, ci: car.index });
    }
  } else {
    car.marshalT = 0;
  }
}

/** A marshal ghost turns solid once it moves and nobody overlaps it or comes up behind it too fast to stop. */
function marshalEndTick(R, car) {
  car.ghostT += DT;
  if (car.v < MARSHAL_GO_V || nearCar(R, car, CAR_LEN + 1)) return;
  const cars = R.cars;
  for (let i = 0; i < cars.length; i++) {
    const c = cars[i];
    if (c === car || !tangible(c)) continue;
    let dd = c.d - car.d;
    if (dd < 0) dd = -dd;
    if (dd >= CONTACT_DD) continue;
    const g = laneGap(R.track, c.s, car.s, 0.5 * (c.d + car.d));
    if (g <= 0) continue;
    const closing = c.v - car.v;
    if (g - CAR_LEN < MARSHAL_CLEAR_GAP + MARSHAL_CLEAR_T * (closing > 0 ? closing : 0)) return;
  }
  car.marshal = false;
  car.ghost = false;
  emit(R, { type: 'ghostEnd', car: car.id, ci: car.index });
}

function slideTick(car) {
  const sMax = car.stats.stabMax;
  const lack = car.S < sMax ? 1 - (car.S > 0 ? car.S : 0) / sMax : 0;
  const target = PHI_EDGE * car.edge + PHI_OVER * car.over + (car.rho > EDGE_LO ? PHI_STAB * lack : 0);
  const phi = car.phi;
  const sgn = car.kPhys > 0 ? 1 : (car.kPhys < 0 ? -1 : (phi >= 0 ? 1 : -1));
  const ts = target * sgn;
  const mag = phi < 0 ? -phi : phi;
  let rate;
  if (phi === 0 || ts === 0 || (phi > 0) === (ts > 0)) rate = target > mag ? PHI_RISE : PHI_FALL;
  else rate = PHI_RISE;                                    // swinging through zero into the next corner
  let k = rate * DT;
  if (k > 1) k = 1;
  car.phi = phi + (ts - phi) * k;
  if (car.phi < 1e-6 && car.phi > -1e-6) car.phi = 0;
}

function runTick(R, inputs) {
  const track = R.track;
  const cars = R.cars;
  const n = cars.length;
  const L = track.L;
  const ds = track.ds;
  const N = track.N;
  const rules = R.rules;
  const env = R.env;
  const grip = R.grip;
  const isGo = R.tick === R.goTick;

  // ---- 1. inputs -----------------------------------------------------------------------------------------------
  for (let i = 0; i < n; i++) {
    const car = cars[i];
    car.pPrev = car.p;
    car.zoneEnter = false;
    if (car.mode === RACING) {
      const zi = zoneAt(track, car.s);
      if (zi !== car.zoneIdx) {
        car.zoneIdx = zi;
        if (zi >= 0) {
          car.lc.changes = 0;
          car.zoneEnter = true;
        }
      }
    }
    let throttle = false;
    let lane = 0;
    let boost = false;
    const inp = inputs ? inputs[i] : null;
    if (car.mode === FINISHED) {
      throttle = !car.removed && finishedThrottle(R, car);
    } else if (car.mode === ELIMINATED) {
      throttle = false;
    } else if (inp) {
      throttle = inp.throttle === true;
      lane = inp.lane > 0 ? 1 : (inp.lane < 0 ? -1 : 0);
      boost = inp.boost === true;
    } else if (car.traffic) {
      const t = trafficInput(R, car, R.autoInput);
      throttle = t.throttle;
      lane = t.lane;
    }
    car.throttle = throttle;
    if (car.mode !== RACING) continue;
    if (throttle) car.launched = true;
    if (car.launch === 'NONE' && throttle) {
      if (isGo) {
        car.launch = 'HELD';
        car.launchMul = LAUNCH_HELD_MUL;
        car.launchT = LAUNCH_HELD_TIME;
      } else if (R.time <= LAUNCH_PERFECT_WINDOW + EPS) {
        car.launch = 'PERFECT';
        car.launchMul = LAUNCH_PERFECT_MUL;
        car.launchT = LAUNCH_PERFECT_TIME;
        addCharge(R, car, LAUNCH_PERFECT_CU * car.stats.chargeMul);
      } else {
        car.launch = 'NORMAL';
      }
      emit(R, { type: 'launch', car: car.id, ci: car.index, kind: car.launch });
    }
    boostBufferTick(R, car);
    if (boost) boostInput(R, car);
    if (lane !== 0) laneInput(R, car, lane);
  }
  startLaneChanges(R);

  // ---- 2. environment -------------------------------------------------------------------------------------------
  for (let i = 0; i < n; i++) {
    const car = cars[i];
    if (!onTrack(car)) continue;
    const u = car.s / ds;
    let idx = Math.floor(u);
    if (idx >= N) idx = N - 1;
    const f = u - idx;
    const j = idx + 1 === N ? 0 : idx + 1;
    const kPhys = track.kPhys[idx] + (track.kPhys[j] - track.kPhys[idx]) * f;
    const tanBank = track.tanBank[idx] + (track.tanBank[j] - track.tanBank[idx]) * f;
    const kVert = track.kVert[idx] + (track.kVert[j] - track.kVert[idx]) * f;
    car.kGeom = track.kGeom[idx];
    car.kPhys = kPhys;
    car.grade = track.grade[idx] + (track.grade[j] - track.grade[idx]) * f;
    const slick = track.surf[car.lane][idx] < 1;
    gripState(car.stats, car.v, kPhys, car.d, tanBank, kVert, track.trackGrip * (slick ? SLICK_GRIP : 1), grip);
    const rho = grip.rho;
    car.rho = rho;
    car.load = grip.load;
    car.aMax = grip.aMax;
    let e = (rho - EDGE_LO) / (EDGE_HI - EDGE_LO);
    car.edge = e < 0 ? 0 : (e > 1 ? 1 : e);
    e = (rho - EDGE_HI) / OVER_SPAN;
    car.over = e < 0 ? 0 : (e > 1 ? 1 : e);
    if (car.mode !== RACING) continue;
    const strip = track.strip[car.lane][idx] === 1;
    if (strip !== car.onStrip) {
      car.onStrip = strip;
      emit(R, { type: strip ? 'stripEnter' : 'stripExit', car: car.id, ci: car.index });
    }
    if (slick !== car.onSlick) {
      car.onSlick = slick;
      if (slick) emit(R, { type: 'slickEnter', car: car.id, ci: car.index });
    }
    const light = grip.load < LOAD_LIGHT;
    if (light !== car.light) {
      car.light = light;
      emit(R, { type: 'light', car: car.id, ci: car.index, on: light });
    }
  }
  computeDraft(R);

  // ---- 3. longitudinal -------------------------------------------------------------------------------------------
  for (let i = 0; i < n; i++) {
    const car = cars[i];
    if (!onTrack(car)) continue;
    env.draft = car.draft;
    env.grade = car.grade;
    const mag = car.phi < 0 ? -car.phi : car.phi;
    env.scrub = scrubOf(mag);
    const bursting = car.boostT > 0;
    car.bursting = bursting;
    stepLongitudinal(car.stats, car, car.throttle, env, DT);
    if (!car.launched) {
      // Standing on the grid after GO: the brake does not build before the first throttle application, so a
      // NORMAL or PERFECT launch starts from the same state as the standing-start numbers of 01 §2.8.
      if (car.v > 0) {
        car.launched = true;
      } else {
        car.tRel = 0;
        car.brakeLvl = 0;
      }
    }
    if (bursting && car.boostT === 0) emit(R, { type: 'boostEnd', car: car.id, ci: car.index });
    const dist = car.v * DT;
    car.dist = dist;
    car.p += dist / (1 - car.d * car.kGeom);
    car.s = wrap(car.p, L);
    advanceLaneChange(R, car);
  }

  // ---- 4. stability, slide, charge --------------------------------------------------------------------------------
  for (let i = 0; i < n; i++) {
    const car = cars[i];
    if (!onTrack(car)) continue;
    if (car.mode === RACING) {
      const stats = car.stats;
      const rho = car.rho;
      car.S = stepStability(stats, car.S, rho, car.load, car.drainScale, DT);
      slideTick(car);
      chargeTick(R, car, car.bursting);
      // telemetry and events
      const inEdge = rho >= EDGE_LO;
      if (inEdge !== car.inEdge) {
        car.inEdge = inEdge;
        emit(R, { type: inEdge ? 'edgeEnter' : 'edgeExit', car: car.id, ci: car.index });
      }
      const inOver = rho > EDGE_HI;
      if (inOver !== car.inOver) {
        car.inOver = inOver;
        if (inOver) emit(R, { type: 'overLimit', car: car.id, ci: car.index, rho });
      }
      if (inEdge && rho <= EDGE_CHARGE_RHO_MAX) {
        car.edgeTime += DT;
        car.edgeChain += DT;
        if (car.edgeChain > car.longestEdgeChain) car.longestEdgeChain = car.edgeChain;
      } else {
        car.edgeChain = 0;
      }
      const sf = car.S / stats.stabMax;
      if (sf <= NEAR_SAVE_LO) {
        car.lowStab = true;
      } else if (car.lowStab && sf >= NEAR_SAVE_HI) {
        car.lowStab = false;
        car.nearSaves += 1;
      }
      if (sf < car.minStab) car.minStab = sf;
      if (rho > car.maxRho) car.maxRho = rho;
      if (car.draft > 0) car.draftTime += DT;
      car.distanceM += car.dist;
      if (car.crossedLine) {
        const st = car.lc.state;
        car.laneTime[st === LC_CHANGING || st === LC_ABORTING ? car.lc.to : car.lane] += DT;
      }
    } else {
      slideTick(car);
    }
  }

  // ---- 5. contacts ---------------------------------------------------------------------------------------------------
  resolveContacts(R);
  sideRubs(R);

  // ---- 6. deslot / re-slot ---------------------------------------------------------------------------------------------
  for (let i = 0; i < n; i++) {
    const car = cars[i];
    if (car.mode === RACING) {
      if (car.S <= 0) deslot(R, car);
      else if (car.marshal) marshalEndTick(R, car);
      else if (car.ghost) ghostTick(R, car);
      else if (R.state === 'RUNNING' || R.state === 'FINISHING') marshalTick(R, car);
    } else if (car.mode === DESLOTTED) {
      reslotTick(R, car);
    } else if (car.mode === FINISHED) {
      car.finT += DT;
      if (car.S < 0.05) car.S = 0.05;                        // a finished car never deslots
      // Drawn as a ghost only while another car actually overlaps it (a racing car driving through it after
      // its tangible second; R1-CORE-03). Finished cars keep their distance to each other (finishedFollow).
      car.ghost = !car.removed && overlapping(R, car);
    } else if (car.mode === ELIMINATED && !car.removed) {
      car.elimT += DT;
      if (car.S < 0.05) car.S = 0.05;
      if (car.elimT >= ELIMINATED_REMOVE_TIME - EPS) {
        car.removed = true;
        car.v = 0;
        car.a = 0;
        car.motor = 0;
        car.rho = 0;
        car.edge = 0;
        car.over = 0;
        car.phi = 0;
      }
    }
  }

  if (R.state === 'DONE') return;

  // ---- 7. progress ---------------------------------------------------------------------------------------------------------
  progressTick(R);

  // ---- 8. mode rules ----------------------------------------------------------------------------------------------------------
  if (R.edge) edgeTick(R);
  if (R.rush) rushTick(R);
  if (R.elim) elimTick(R);
  endCheck(R);
}

/**
 * Create a race (01 §15.2). `config`:
 *   mode      'RACE' | 'TA' | 'ELIM' | 'DUEL' | 'EDGE' | 'RUSH' | 'VERSUS'
 *   track     { id, reverse?, mirror? } | { slot: 'T6R' } | { def: TrackDef, reverse?, mirror? } | a compiled Track
 *   seed      race PRNG seed
 *   laps      RACE / DUEL / VERSUS; TA = timed laps (an out-lap is added); ELIM ignores it (field − 1 laps)
 *   duration  EDGE / RUSH, seconds
 *   cars      [{ id, driver: 'human:0' | 'ai:<id>' | 'ref', stats: EffectiveStats | CarStats, gridSlot?, lane?,
 *               startS?, carId?, stabDrainScale? }]   (1–6; RUSH adds its traffic cars after them, ids 'traffic0'…)
 *   traffic   { stats, count } (RUSH)
 *   rules     { stabDrainScale = 1, deslotTime = 1.8, startCu = 25, countdown = 3, launch = true, maxTime = 1800,
 *               draftLen = 1 (multiplier on the 28 m draft length) }
 *   medals    { bronze, silver, gold, volt } (TA; seconds)       meta { resultId, context, trackSlot, classId }
 * @param {object} config RaceConfig
 * @returns {{ step: (inputs?: object[]) => void, snapshot: () => object, drainEvents: () => object[],
 *   result: (car: string|number) => object|null, results: () => object[], carIndex: (id: string) => number,
 *   track: object, mode: string, config: object, carIds: string[], stats: object[], state: string, tick: number,
 *   time: number, internal: object }}
 */
export function createRace(config) {
  if (!config || MODES.indexOf(config.mode) < 0) throw new Error(`RaceConfig.mode must be one of ${MODES.join(', ')}`);
  const mode = config.mode;
  const track = resolveTrack(config.track);
  const cfgCars = Array.isArray(config.cars) ? config.cars : [];
  if (cfgCars.length < 1 || cfgCars.length > 6) throw new Error('RaceConfig.cars must list 1 to 6 cars');
  if ((mode === 'DUEL') && cfgCars.length !== 2) throw new Error('DUEL needs exactly 2 cars');
  if (mode === 'ELIM' && cfgCars.length < 2) throw new Error('ELIM needs at least 2 cars');
  const ru = config.rules || {};
  const num = (x, def) => (typeof x === 'number' && x === x ? x : def);
  const rules = {
    stabDrainScale: num(ru.stabDrainScale, 1),
    deslotTime: num(ru.deslotTime, DESLOT_TIME),
    startCu: num(ru.startCu, START_CU),
    countdown: num(ru.countdown, COUNTDOWN_TIME),
    launch: ru.launch !== false,
    maxTime: num(ru.maxTime, MAX_RACE_TIME),
    draftLen: num(ru.draftLen, 1),
  };
  const seed = num(config.seed, 1) >>> 0;
  const rng = mulberry32(seed);

  const R = {
    config, track, mode, rules, rng, seed,
    cars: [], order: [], scratch: [], scratchLanes: [],
    tick: 0, goTick: Math.round(rules.countdown * TICK_HZ), time: 0, state: 'GRID',
    events: [], spare: [],
    pairCool: null, pairPush: null, behind: null, bonusAt: null,
    tickFinishers: [], lapCrossers: [], cpCrossers: [],
    finishCount: 0, firstFinishTime: -1, endTime: 0,
    finishLaps: 0, lapsTotal: 0, duration: 0, maxTime: rules.maxTime, humans: 0,
    draftLen: DRAFT_LEN * (rules.draftLen > 0 ? rules.draftLen : 1),
    elim: null, edge: null, rush: null,
    env: { draft: 0, grade: 0, scrub: 0 }, grip: { load: 1, aMax: 0, rho: 0 }, pose: {},
    autoInput: { throttle: false, lane: 0, boost: false },
    resultCache: new Map(),
  };
  R.time = -R.goTick * DT;

  const laps = Math.round(num(config.laps, 0));
  if (LAP_MODES[mode]) {
    if (!(laps >= 1)) throw new Error(`${mode} needs laps ≥ 1`);
    R.finishLaps = mode === 'TA' ? laps + 1 : laps;
    R.lapsTotal = R.finishLaps;
  } else if (mode === 'ELIM') {
    R.lapsTotal = cfgCars.length - 1;
  } else {
    R.duration = num(config.duration, 0);
    if (!(R.duration > 0)) throw new Error(`${mode} needs a duration in seconds`);
  }

  // Cars.
  const seen = new Set();
  const places = placeGrid(mode, cfgCars, track);
  for (let i = 0; i < cfgCars.length; i++) {
    const c = cfgCars[i];
    const id = typeof c.id === 'string' && c.id ? c.id : `car${i}`;
    if (seen.has(id)) throw new Error(`duplicate car id "${id}"`);
    seen.add(id);
    const stats = checkStats(resolveStats(c.stats), id);
    const car = createCar(i, { id, driver: c.driver || 'ai', carId: c.carId, gridSlot: places[i].slot }, stats, track,
      places[i].p, places[i].lane, rules.startCu);
    if (!rules.launch) car.launch = 'NORMAL';
    car.drainScale = rules.stabDrainScale * num(c.stabDrainScale, 1);
    R.cars.push(car);
    if (car.human) R.humans++;
  }
  if (mode === 'RUSH') {
    const tr = config.traffic || {};
    const stats = checkStats(resolveStats(tr.stats || cfgCars[0].stats), 'traffic');
    const want = Math.round(num(tr.count, track.lanes === 2 ? RUSH_TRAFFIC_2LANE : RUSH_TRAFFIC));
    const count = want < 0 ? 0 : (want > 6 - R.cars.length ? 6 - R.cars.length : want);
    const starts = trafficStarts(track, count, rng);
    for (let k = 0; k < count; k++) {
      const idx = R.cars.length;
      const car = createCar(idx, { id: `traffic${k}`, driver: 'traffic', gridSlot: 0 }, stats, track, starts[k].p,
        starts[k].lane, 0);
      car.launch = 'NORMAL';
      car.drainScale = rules.stabDrainScale;
      R.cars.push(car);
    }
    R.rush = createRush(R, stats);
  }
  const n = R.cars.length;
  for (let i = 0; i < n; i++) {
    R.order.push(i);
    R.scratch.push(null);
  }
  for (let i = 0; i < track.lanes; i++) R.scratchLanes.push(0);
  R.pairCool = new Float64Array(n * n).fill(-1e9);
  R.pairPush = new Float64Array(n * n).fill(-1e9);
  R.bonusAt = new Float64Array(n * n).fill(-1e9);
  R.behind = new Uint8Array(n * n);
  if (mode === 'EDGE') R.edge = createEdge(R, R.cars[0]);
  if (mode === 'ELIM') R.elim = { alive: n, lap: 1, winner: -1, humanOutT: 0 };
  rankCars(R, true);

  const snaps = [createSnapshot(R), createSnapshot(R)];
  let snapIdx = 0;
  let snapTick = -1;
  const index = new Map();
  for (let i = 0; i < n; i++) index.set(R.cars[i].id, i);

  function step(inputs) {
    if (R.state === 'GRID') R.state = 'COUNTDOWN';
    if (R.state === 'COUNTDOWN') {
      if (R.tick < R.goTick) {
        const left = R.goTick - R.tick;
        if (left % TICK_HZ === 0) emit(R, { type: 'countdown', n: left / TICK_HZ });
        for (let i = 0; i < n; i++) {
          const car = R.cars[i];
          const inp = inputs ? inputs[i] : null;
          car.throttle = !!(inp && inp.throttle === true);
          if (inp && inp.lane) laneInput(R, car, inp.lane > 0 ? 1 : -1);
        }
        R.tick += 1;
        R.time = (R.tick - R.goTick) * DT;
        return;
      }
      R.state = 'RUNNING';
      emit(R, { type: 'go' });
      for (let i = 0; i < n; i++) {
        const car = R.cars[i];
        car.mode = RACING;
        car.lapStartT = 0;
        car.sectorStartT = 0;
        if (R.lapsTotal === 1 && !car.traffic) emit(R, { type: 'finalLap', car: car.id, ci: car.index });
      }
    }
    runTick(R, inputs);
    R.tick += 1;
    R.time = (R.tick - R.goTick) * DT;
  }

  function snapshot() {
    if (snapTick !== R.tick) {
      snapIdx = 1 - snapIdx;
      snapTick = R.tick;
      fillSnapshot(R, snaps[snapIdx]);
    }
    return snaps[snapIdx];
  }

  function drainEvents() {
    const out = R.events;
    R.spare.length = 0;
    R.events = R.spare;
    R.spare = out;
    return out;
  }

  function carIndex(id) {
    if (typeof id === 'number') return id >= 0 && id < n ? id : -1;
    const i = index.get(id);
    return i === undefined ? -1 : i;
  }

  function result(carId) {
    const i = carIndex(carId);
    if (i < 0) return null;
    if (R.state !== 'DONE') return buildResult(R, R.cars[i]);
    let r = R.resultCache.get(i);
    if (!r) {
      r = buildResult(R, R.cars[i]);
      R.resultCache.set(i, r);
    }
    return r;
  }

  function results() {
    const out = [];
    for (let i = 0; i < n; i++) if (!R.cars[i].traffic) out.push(result(i));
    return out;
  }

  return {
    step, snapshot, drainEvents, result, results, carIndex,
    track, mode, config,
    carIds: R.cars.map((c) => c.id),
    stats: R.cars.map((c) => c.stats),
    get state() { return R.state; },
    get tick() { return R.tick; },
    get time() { return R.time; },
    /** Internal state, for tests and tools only (not a stable interface). */
    internal: R,
  };
}

export { GRID, RACING, DESLOTTED, FINISHED, ELIMINATED };
