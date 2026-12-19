// Voltline — what an AI driver sees of the other cars (03-competitive.md §1.1 rule 2, §1.2, §1.7). Only
// p, s, lane, d, v, mode, ghost, lc.state, lc.to and boosting are ever read from another car, they are stored
// in a ring of the last 48 decision ticks, and the driver reads the entry that is its perception delay old,
// advanced to now at the speed (and braking) it saw.

import { CAR_LEN, CONTACT_DD, DT, FINISHED_TANGIBLE_TIME, TICK_HZ } from '../constants.js';
import { laneGap } from '../sim/physics.js';
import { AI_RING, AI_DECISION_TICKS } from './constants.js';

const F_TANGIBLE = 1;
const F_CHANGING = 2;
const F_BOOSTING = 4;
const F_ARMED = 8;
const F_ONTRACK = 16;
/** Seconds after its re-slot from which a ghost car counts as solid for following and lane choice. */
const GHOST_SOLID_AFTER = 0.5;

/**
 * Create the perception ring of one driver.
 * @param {object} track compiled Track
 * @param {number} nCars cars in the race
 * @param {number} self own car index
 * @param {boolean} seesArmed whether this driver may read armed lane requests (indicator drawn and `reads` trait)
 * @returns {{ push: (snap: object) => void, read: (j: number, delay: number, out: object) => object,
 *   lanes: (j: number, delay: number, out: object) => object, count: () => number,
 *   gapTo: (me: object, o: object) => number }}
 */
export function createPerception(track, nCars, self, seesArmed) {
  const size = AI_RING * nCars;
  const P = new Float64Array(size);
  const S = new Float64Array(size);
  const V = new Float64Array(size);
  const Dd = new Float64Array(size);
  const LANE = new Int8Array(size);
  const TO = new Int8Array(size);
  const FLAGS = new Uint8Array(size);
  const finSeen = new Float64Array(nCars).fill(-1);
  const ghostSeen = new Float64Array(nCars).fill(-1);
  // A ghost that did not come back from a deslot is a stalled car the marshal ghosted (R1-CORE-02): it stays
  // passable for as long as it is a ghost (anyone can see that it never left the track).
  const sawDeslot = new Uint8Array(nCars);
  const stillGhost = new Uint8Array(nCars);
  const stepT = AI_DECISION_TICKS * DT;
  let head = -1;
  let filled = 0;

  /**
   * Record the other cars as they are now (call once per decision tick).
   * @param {object} snap race snapshot
   * @returns {void}
   */
  function push(snap) {
    head = (head + 1) % AI_RING;
    if (filled < AI_RING) filled++;
    const base = head * nCars;
    const cars = snap.cars;
    const me = self < cars.length ? cars[self] : null;
    const meSolid = me !== null && me.mode === 'RACING' && !me.ghost;
    for (let j = 0; j < nCars; j++) {
      const k = base + j;
      if (j === self || j >= cars.length) {
        FLAGS[k] = 0;
        continue;
      }
      const c = cars[j];
      const mode = c.mode;
      let flags = 0;
      if (mode === 'RACING') {
        flags |= F_ONTRACK;
        // A re-slotted car is a ghost for GHOST_MIN seconds; from GHOST_SOLID_AFTER on it is treated as
        // the solid car it is about to become (anyone can see how long it has been back).
        if (!c.ghost) {
          flags |= F_TANGIBLE;
          ghostSeen[j] = -1;
          sawDeslot[j] = 0;
          stillGhost[j] = 0;
        } else {
          if (ghostSeen[j] < 0) {
            ghostSeen[j] = snap.time;
            stillGhost[j] = sawDeslot[j] ? 0 : 1;
          }
          // ... except while I am in it or right on it: the sim keeps a ghost a ghost while a solid car is within
          // CAR_LEN + 1 m of it (up to GHOST_MAX), so braking for it there only stops me inside it (final round: a
          // car re-slotted at a standstill in front of a lane change held the changing car at u 0.17 for 4 s).
          if (stillGhost[j] === 0 && snap.time - ghostSeen[j] >= GHOST_SOLID_AFTER && !(meSolid && onTopOf(me, c))) {
            flags |= F_TANGIBLE;
          }
        }
      } else if (mode === 'DESLOTTED') {
        sawDeslot[j] = 1;
      } else if (mode === 'FINISHED') {
        // A finished car stays tangible for one second (01 §13.1); after that it is only scenery.
        if (finSeen[j] < 0) finSeen[j] = snap.time;
        if (snap.time - finSeen[j] < FINISHED_TANGIBLE_TIME) flags |= F_TANGIBLE | F_ONTRACK;
      }
      P[k] = c.p;
      S[k] = c.s;
      V[k] = c.v;
      Dd[k] = c.d;
      LANE[k] = c.lane;
      TO[k] = -1;
      if (flags & F_ONTRACK) {
        const st = c.lc.state;
        if (st === 'CHANGING' || st === 'ABORTING') {
          flags |= F_CHANGING;
          TO[k] = c.lc.to;
        } else if (seesArmed && st === 'ARMED') {
          flags |= F_ARMED;
          TO[k] = c.lc.to;
        }
        if (c.boosting) flags |= F_BOOSTING;
      }
      FLAGS[k] = flags;
    }
  }

  /** Is car `c` within the sim's ghost-hold reach of `me` (laterally inside contact distance, centres < CAR_LEN + 1)? */
  function onTopOf(me, c) {
    let dd = c.d - me.d;
    if (dd < 0) dd = -dd;
    if (dd >= CONTACT_DD) return false;
    let g = laneGap(track, me.s, c.s, 0.5 * (c.d + me.d));
    if (g < 0) g = -g;
    return g < CAR_LEN + 1;
  }

  /**
   * The view of car `j` that is `delay` decision ticks old, advanced to now.
   * @param {number} j car index
   * @param {number} delay decision ticks (clamped to what the ring holds)
   * @param {{ p: number, s: number, v: number, a: number, d: number, lane: number, to: number, tangible: boolean,
   *   onTrack: boolean, changing: boolean, armed: boolean, boosting: boolean }} out filled and returned
   * @returns {object} out
   */
  function read(j, delay, out) {
    let dl = delay;
    if (dl > filled - 1) dl = filled - 1;
    if (dl < 0) dl = 0;
    const e = (head - dl + AI_RING) % AI_RING;
    const k = e * nCars + j;
    const flags = FLAGS[k];
    out.tangible = (flags & F_TANGIBLE) !== 0;
    out.onTrack = (flags & F_ONTRACK) !== 0;
    out.changing = (flags & F_CHANGING) !== 0;
    out.armed = (flags & F_ARMED) !== 0;
    out.boosting = (flags & F_BOOSTING) !== 0;
    out.lane = LANE[k];
    out.to = TO[k];
    out.d = Dd[k];
    const v = V[k];
    // Acceleration from the entry before it (two decision ticks apart when the ring allows).
    let a = 0;
    if (dl + 2 <= filled - 1) {
      const k2 = ((e - 2 + AI_RING) % AI_RING) * nCars + j;
      if (FLAGS[k2] & F_ONTRACK) a = (v - V[k2]) / (2 * stepT);
    }
    const t = dl * stepT;
    let vNow = v;
    let adv = v * t;
    if (a < 0) {
      // It was slowing: keep slowing it (a driver sees the car ahead brake), never below a stop.
      const tStop = v / -a;
      const tt = t < tStop ? t : tStop;
      vNow = v + a * tt;
      adv = v * tt + 0.5 * a * tt * tt;
    }
    const i = Math.floor(S[k] / track.ds) % track.N;
    const ds = adv / (1 - Dd[k] * track.kGeom[i]);
    out.v = vNow;
    out.a = a;
    out.p = P[k] + ds;
    let s = S[k] + ds;
    if (s >= track.L) s -= track.L;
    out.s = s;
    return out;
  }

  /**
   * Which lane a car is in or moving to, from the entry `delay` decision ticks old. A car pulling out is seen
   * sooner than a change of its speed is judged, so the caller passes a shorter delay here than to `read`.
   * @param {number} j car index
   * @param {number} delay decision ticks
   * @param {{ lane: number, to: number, changing: boolean }} out filled and returned
   * @returns {object} out
   */
  function lanes(j, delay, out) {
    let dl = delay;
    if (dl > filled - 1) dl = filled - 1;
    if (dl < 0) dl = 0;
    const k = ((head - dl + AI_RING) % AI_RING) * nCars + j;
    out.lane = LANE[k];
    out.to = TO[k];
    out.changing = (FLAGS[k] & F_CHANGING) !== 0;
    return out;
  }

  /**
   * Signed centre-to-centre distance from my car to a perceived car along the line between the two (positive =
   * it is ahead), the same measure the sim uses for contact.
   * @param {object} me own snapshot car
   * @param {object} o a view from `read`
   * @returns {number} metres
   */
  function gapTo(me, o) {
    return laneGap(track, me.s, o.s, 0.5 * (me.d + o.d));
  }

  return { push, read, lanes, count: () => filled, gapTo };
}

/** Decision ticks for a delay in seconds (at least one). */
export function delayTicks(seconds) {
  const n = Math.round((seconds * TICK_HZ) / AI_DECISION_TICKS);
  return n < 1 ? 1 : n;
}

/** A fresh view object for `read`. */
export function makeView() {
  return { p: 0, s: 0, v: 0, a: 0, d: 0, lane: 0, to: -1, tangible: false, onTrack: false, changing: false,
    armed: false, boosting: false };
}
