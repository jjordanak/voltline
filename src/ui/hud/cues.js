// Voltline HUD — the corner sign and the brake cue. Pure (no DOM).
//
// The sign shows the corner the driver has to deal with next: its direction, its severity 1–5 from the track
// data (01 §9.7) and the distance to turn-in. The brake cue is not a guess from the severity: it comes from the
// reference driver's braking curves (01 §15.7) for THIS car in THIS lane, read a little further ahead than the
// reference driver reads them so that a human has time to react. Two curves, matching the colours of the grip
// model (01 §3.1):
//   READY (amber)  the car is faster than the curve of a tidy driver (ρ* 0.92): "a lift is due about now".
//                  Riding the edge through a corner sits in this state, which is fine: amber is the edge.
//   LIFT  (red)    the car is faster than the curve at the limit itself (ρ* 1.00): "lift now or go over".
// A driver who lifts at READY is planted; one who waits for LIFT rides the edge; one who ignores LIFT drains
// stability. The cue can be switched off (hud.show({ settings: { brakeCue: false } })).

import { referenceProfile, tableAt, makeStats, REF_LOOK_T, REF_LOOK_M } from '../../core/index.js';

/** Load ratio the LIFT curve aims at: the limit itself. */
export const CUE_RHO_LIFT = 1.0;
/** Load ratio the READY curve aims at: a tidy driver, just inside the edge band. */
export const CUE_RHO_READY = 0.92;

/** Extra look-ahead of the cue over the reference driver's own, seconds (human reaction). */
export const CUE_LEAD_T = 0.14;
/** The READY curve is read this much further ahead again, seconds. */
export const CUE_READY_T = 0.25;
/** Over the limit with less stability than this (0..1) also shows LIFT, wherever the curve is. */
export const CUE_STAB_LIFT = 0.8;
/** Hysteresis of the cue states, m/s. */
export const CUE_HYST = 0.3;
/** A hazard is announced when it starts within this distance, metres. */
export const HAZARD_AHEAD_M = 140;
/** The sign switches to the following corner once the car is this far past the apex of the current one, metres. */
export const SIGN_PAST_APEX_M = 2;

/** Brake cue states. */
export const BRAKE_NONE = 0;
export const BRAKE_READY = 1;
export const BRAKE_LIFT = 2;

function forward(L, from, to) {
  let d = to - from;
  d -= Math.floor(d / L) * L;
  return d;
}

/**
 * Create the cue computer for one car.
 * @param {object} track compiled Track
 * @param {object} [stats] CarStats of the car (race.stats[i]); a stock car if omitted
 * @param {{ rho?: number, rhoReady?: number }} [opts] rho: load ratio of the LIFT curve (default 1.0);
 *   rhoReady: load ratio of the READY curve (default 0.92)
 * @returns {{ update: (car: object) => object, state: object, brakePoint: (car: object, lift?: boolean) => number }}
 *   update(car): takes the snapshot car and returns the reused state object
 *   `{ severity (0 = no corner on this track), dir (+1 left, −1 right), dist (metres to turn-in, 0 inside),
 *      inside (boolean), corner (index), brake (0 none | 1 ready | 2 lift), margin (m/s under the curve),
 *      hazard ('' | 'crest' | 'slick' | 'pinch'), hazardLane (0-based lane or −1), hazardDist }`;
 *   brakePoint(car, lift): station where a car holding its present speed meets the READY curve (or the LIFT
 *   curve with `lift` true); −1 if none within 400 m. For the renderer's brake marker and the shakedown coach
 */
export function createCornerCue(track, stats, opts = {}) {
  const st = stats || makeStats({});
  const rho = opts.rho === undefined ? CUE_RHO_LIFT : opts.rho;
  const rhoReady = opts.rhoReady === undefined ? CUE_RHO_READY : opts.rhoReady;
  const L = track.L;
  const corners = track.corners || [];
  const hazards = track.hazards || [];
  const liftCurves = [];
  const readyCurves = [];
  for (let l = 0; l < track.lanes; l++) {
    liftCurves.push(referenceProfile(track, st, l, { rho }).vT);
    readyCurves.push(referenceProfile(track, st, l, { rho: rhoReady < rho ? rhoReady : rho }).vT);
  }
  const state = {
    severity: 0, dir: 0, dist: 0, inside: false, corner: -1, brake: BRAKE_NONE, margin: 0,
    hazard: '', hazardLane: -1, hazardDist: 0,
  };

  // Lowest value of a braking curve between the car and the look-ahead station (sampled every 4 m or less).
  // Looking at the far point alone would miss a car that re-accelerates over the limit inside a tight corner.
  function curve(profiles, car, s0, s1) {
    const lc = car.lc;
    let other = -1;
    if (lc && (lc.state === 'CHANGING' || lc.state === 'ABORTING')) {
      other = car.lane === lc.to ? lc.from : lc.to;
      if (other < 0 || other >= profiles.length) other = -1;
    }
    const n = Math.max(1, Math.ceil((s1 - s0) / 4));
    let v = Infinity;
    for (let k = 0; k <= n; k++) {
      const s = s0 + ((s1 - s0) * k) / n;
      let w = tableAt(track, profiles[car.lane], s);
      if (w < v) v = w;
      if (other >= 0) {
        w = tableAt(track, profiles[other], s);
        if (w < v) v = w;
      }
    }
    return v;
  }

  function update(car) {
    const s = car.s;
    // The corner to show: the one the car is in until it is past the apex, then the next one ahead.
    let best = -1;
    let bestD = Infinity;
    let inside = false;
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      const dIn = forward(L, c.s0, s);                    // metres past turn-in
      const len = c.s1 - c.s0;
      if (dIn <= len && dIn < forward(L, c.s0, c.sApex) + SIGN_PAST_APEX_M) {
        best = i;
        bestD = 0;
        inside = true;
        break;
      }
      const d = forward(L, s, c.s0);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      const c = corners[best];
      state.corner = best;
      state.severity = c.severity;
      state.dir = c.dir;
      state.dist = bestD;
      state.inside = inside;
    } else {
      state.corner = -1;
      state.severity = 0;
      state.dir = 0;
      state.dist = 0;
      state.inside = false;
    }

    // Brake cue from the braking curve.
    const v = car.v;
    const racing = car.mode === 'RACING';
    const look = s + (REF_LOOK_T + CUE_LEAD_T) * v + REF_LOOK_M;
    const margin = curve(liftCurves, car, s, look) - v;
    state.margin = margin;
    // Hysteresis of ±CUE_HYST m/s so that a car sitting exactly on a curve does not make the sign flicker.
    const was = state.brake;
    if (!racing || v < 5) {
      state.brake = BRAKE_NONE;
    } else if (margin <= (was === BRAKE_LIFT ? CUE_HYST : -CUE_HYST) || (car.rho > 1.0 && car.stab < CUE_STAB_LIFT)) {
      // Faster than the limit curve allows, or already over the limit with the buffer running down.
      state.brake = BRAKE_LIFT;
    } else {
      const ready = curve(readyCurves, car, s, look + CUE_READY_T * v) - v;
      state.brake = ready <= (was !== BRAKE_NONE ? CUE_HYST : -CUE_HYST) ? BRAKE_READY : BRAKE_NONE;
    }

    // Nearest hazard ahead (crests, slick in any lane, pinch).
    let hz = '';
    let hzLane = -1;
    let hzD = Infinity;
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      if (h.type === 'slick' && h.inPinch) continue;       // announced by its pinch
      const d = forward(L, s, h.s0);
      const within = forward(L, h.s0, s) <= h.s1 - h.s0;
      const dist = within ? 0 : d;
      if (dist <= HAZARD_AHEAD_M && dist < hzD) {
        hzD = dist;
        hz = h.type;
        hzLane = typeof h.lane === 'number' ? h.lane : -1;
      }
    }
    state.hazard = hz;
    state.hazardLane = hzLane;
    state.hazardDist = hz ? hzD : 0;
    return state;
  }

  function brakePoint(car, lift) {
    const v = car.v;
    if (!(v > 5)) return -1;
    const prof = (lift ? liftCurves : readyCurves)[car.lane];
    const ds = track.ds;
    const i0 = Math.floor(car.s / ds);
    const n = Math.min(track.N, Math.ceil(400 / ds));
    for (let k = 1; k <= n; k++) {
      const i = (i0 + k) % track.N;
      if (prof[i] < v) {
        const s = (i0 + k) * ds - (REF_LOOK_T * v + REF_LOOK_M);
        return s - Math.floor(s / L) * L;
      }
    }
    return -1;
  }

  return { update, state, brakePoint };
}
