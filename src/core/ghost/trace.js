// Voltline — ghost trace geometry (03-competitive.md §5.2, §5.6): sampling constants, distance along a lane,
// the station walk of a decoded trace, the distance curve between samples and the lane timeline.
// Shared by the recorder, the codec's validation and the player. Pure functions; obeys 01 §1.2.
//
// A TRACE (what the recorder produces, the codec stores and the player replays):
//   { hz5, dt, q, n, P, brake, events, startLane, lanes }
//   dt       seconds between samples: 0.1 (10 Hz), or 0.2 when the lap is longer than 100 s (hz5)
//   q        metres per quantum: 0.01, or 0.04 with hz5
//   n        number of samples N = floor(T / dt) + 2; the last two bracket the finish line
//   P        Int32Array(n): distance driven since the line in quanta, P[0] = 0, never decreasing.
//            "Distance driven" is measured along the car's own lane (the lane table of 01 §9.7), so station is
//            recovered from it exactly; it differs from the sum of v·DT by a few centimetres per lap.
//   brake    Uint8Array(n): 1 where the throttle was released for more than half of [k, k + 1)
//   events   [{ k, frac, code }] in time order: at sample k + frac / 256. Codes: 0x00–0x03 lane change starts
//            toward lane (code & 3); 0x10 boost fired; 0x20 deslot (re-slot follows DESLOT_TIME later, same place)

import { DESLOT_TIME, LC_LEN } from '../constants.js';

/** Sample period and quantum of the normal trace. */
export const GHOST_DT = 0.1;
export const GHOST_Q = 0.01;
/** Sample period and quantum of a slow trace (lap longer than GHOST_HZ5_ABOVE seconds). */
export const GHOST_DT5 = 0.2;
export const GHOST_Q5 = 0.04;
export const GHOST_HZ5_ABOVE = 100;
/** Sample count limits of the format. */
export const GHOST_MIN_SAMPLES = 3;
export const GHOST_MAX_SAMPLES = 1200;

/** Event codes of the trace. */
export const EV_LANE = 0x00;
export const EV_BOOST = 0x10;
export const EV_DESLOT = 0x20;

/**
 * Whether an event code is a lane-change start.
 * @param {number} code
 * @returns {boolean}
 */
export function isLaneEvent(code) {
  return code >= 0 && code <= 3;
}

/**
 * Sampling of a lap of `T` seconds (5.2): 10 Hz and 1 cm, or 5 Hz and 4 cm above 100 s.
 * @param {number} T lap time, seconds
 * @returns {{ hz5: boolean, dt: number, q: number, n: number }} n = floor(T / dt) + 2
 */
export function samplingFor(T) {
  const hz5 = T > GHOST_HZ5_ABOVE;
  const dt = hz5 ? GHOST_DT5 : GHOST_DT;
  // T / dt in exact arithmetic: divide by the period's reciprocal (10 or 5), which is an integer.
  const n = Math.floor(T * (hz5 ? 5 : 10) + 1e-9) + 2;
  return { hz5, dt, q: hz5 ? GHOST_Q5 : GHOST_Q, n };
}

// ---- distance along a lane ---------------------------------------------------------------------------------------

/**
 * Metres along lane `lane` from the line to progress `p` (01 §9.7's `laneS`, extended to any number of laps).
 * @param {object} track compiled Track
 * @param {number} lane lane index
 * @param {number} p progress in metres of centreline station (may be negative or beyond one lap)
 * @returns {number}
 */
export function laneDistAt(track, lane, p) {
  const T = track.laneS[lane];
  const N = track.N;
  const laps = Math.floor(p / track.L);
  const u = (p - laps * track.L) / track.ds;
  let i = Math.floor(u);
  if (i >= N) i = N - 1; else if (i < 0) i = 0;
  return laps * T[N] + T[i] + (T[i + 1] - T[i]) * (u - i);
}

/**
 * Inverse of `laneDistAt`: the progress at which lane `lane` has covered `x` metres since the line.
 * @param {object} track compiled Track
 * @param {number} lane lane index
 * @param {number} x metres along the lane
 * @returns {number} progress, metres of centreline station
 */
export function progressAtLaneDist(track, lane, x) {
  const T = track.laneS[lane];
  const N = track.N;
  const len = T[N];
  const laps = Math.floor(x / len);
  let r = x - laps * len;
  if (r < 0) r = 0;
  let lo = 0;
  let hi = N;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (T[mid] <= r) lo = mid; else hi = mid;
  }
  const span = T[lo + 1] - T[lo];
  const f = span > 0 ? (r - T[lo]) / span : 0;
  return laps * track.L + (lo + (f > 1 ? 1 : f)) * track.ds;
}

// ---- the distance curve ------------------------------------------------------------------------------------------

/**
 * Prepare a trace for evaluation between samples: Catmull-Rom tangents (end tangents by reflection, limited so
 * that distance never decreases between samples) and the intervals in which a deslot stops the car. In such an interval the car drives on at its speed until the event
 * and then stands still, instead of the smooth curve (which would round the stop off over 0.3 s).
 * @param {object} trace
 * @returns {{ n: number, P: Int32Array, m: Float64Array, stopAt: Float64Array }} m: tangents in quanta per
 *   sample; stopAt[k]: fraction of interval k at which a deslot stops the car, or −1
 */
export function buildCurve(trace) {
  const n = trace.n;
  const P = trace.P;
  const m = new Float64Array(n);
  const stopAt = new Float64Array(n).fill(-1);
  if (n >= 2) {
    m[0] = P[1] - P[0];
    m[n - 1] = P[n - 1] - P[n - 2];
    for (let k = 1; k < n - 1; k++) {
      // Catmull-Rom, limited to three times the smaller neighbouring step: the curve then never runs backwards
      // (a car pulling away from rest would otherwise dip a few millimetres behind its standing point).
      const a = P[k] - P[k - 1];
      const b = P[k + 1] - P[k];
      const lim = 3 * (a < b ? a : b);
      const t = 0.5 * (a + b);
      m[k] = t < lim ? t : (lim > 0 ? lim : 0);
    }
  }
  const events = trace.events || [];
  for (let e = 0; e < events.length; e++) {
    const ev = events[e];
    if (ev.code !== EV_DESLOT) continue;
    const k = ev.k;
    if (k < 0 || k >= n - 1) continue;
    stopAt[k] = ev.frac / 256;
    m[k] = k >= 1 ? P[k] - P[k - 1] : P[1] - P[0];
    m[k + 1] = 0;
  }
  return { n, P, m, stopAt };
}

/**
 * Distance driven (in quanta, fractional) at sample time `x` (x = t / dt). Beyond the last sample the car
 * carries on at its final speed; before the first it is extrapolated backwards.
 * @param {{ n: number, P: Int32Array, m: Float64Array, stopAt: Float64Array }} curve from buildCurve
 * @param {number} x time in sample periods
 * @returns {number}
 */
export function curveAt(curve, x) {
  const n = curve.n;
  const P = curve.P;
  const m = curve.m;
  if (x <= 0) return P[0] + m[0] * x;
  if (x >= n - 1) return P[n - 1] + m[n - 1] * (x - (n - 1));
  const k = Math.floor(x);
  const u = x - k;
  const stop = curve.stopAt[k];
  if (stop >= 0) return u < stop ? P[k] + ((P[k + 1] - P[k]) * u) / stop : P[k + 1];
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * P[k] + (u3 - 2 * u2 + u) * m[k] + (3 * u2 - 2 * u3) * P[k + 1] + (u3 - u2) * m[k + 1];
}

/**
 * Speed (quanta per sample period) at sample time `x`: the derivative of `curveAt`.
 * @param {{ n: number, P: Int32Array, m: Float64Array, stopAt: Float64Array }} curve
 * @param {number} x time in sample periods
 * @returns {number}
 */
export function curveSpeedAt(curve, x) {
  const n = curve.n;
  const P = curve.P;
  const m = curve.m;
  if (x <= 0) return m[0];
  if (x >= n - 1) return m[n - 1];
  const k = Math.floor(x);
  const u = x - k;
  const stop = curve.stopAt[k];
  if (stop >= 0) return u < stop && stop > 0 ? (P[k + 1] - P[k]) / stop : 0;
  const u2 = u * u;
  return (6 * u2 - 6 * u) * (P[k] - P[k + 1]) + (3 * u2 - 4 * u + 1) * m[k] + (3 * u2 - 2 * u) * m[k + 1];
}

// ---- lanes and stations ------------------------------------------------------------------------------------------

/**
 * The lane used to turn distance into station in every sample interval (5.6). Lane changes happen only on
 * straights, where all lanes advance alike, so a change that starts in interval k counts from interval k + 1.
 * A deslot before a change is half done puts the car back in the lane it came from (01 §3.5); a second lane
 * event that arrives while the previous change is still running (a double change) starts from its target.
 * @param {object} trace
 * @param {object} [curve] from buildCurve (built here if omitted)
 * @returns {Uint8Array} n − 1 entries (one per interval)
 */
export function intervalLanes(trace, curve) {
  const n = trace.n;
  const out = new Uint8Array(n > 1 ? n - 1 : 0);
  const events = trace.events || [];
  let lane = trace.startLane;
  let e = 0;
  let from = lane;                 // origin of the change in progress
  let changeX = -1;                // sample time at which it started
  let changeP = 0;                 // distance at which it started, quanta
  const cv = curve || buildCurve(trace);
  const lenQ = LC_LEN / trace.q;
  for (let k = 0; k < n - 1; k++) {
    out[k] = lane;
    while (e < events.length && events[e].k === k) {
      const ev = events[e++];
      const x = ev.k + ev.frac / 256;
      if (isLaneEvent(ev.code)) {
        from = lane;
        lane = ev.code & 3;
        changeX = x;
        changeP = curveAt(cv, x);
      } else if (ev.code === EV_DESLOT && changeX >= 0) {
        if (curveAt(cv, x) - changeP < 0.5 * lenQ) lane = from;
        changeX = -1;
      }
    }
  }
  return out;
}

/**
 * Walk the lap once and return the progress (metres of centreline station since the line) of every sample:
 * s[k + 1] = invLaneS(lane, laneS(lane, s[k]) + (P[k + 1] − P[k]) · q)  (5.6).
 * @param {object} track compiled Track
 * @param {object} trace
 * @param {Uint8Array} [lanes] from intervalLanes
 * @returns {Float64Array} n entries, s[0] = 0
 */
export function walkStations(track, trace, lanes) {
  const n = trace.n;
  const P = trace.P;
  const q = trace.q;
  const ln = lanes || intervalLanes(trace);
  const s = new Float64Array(n);
  for (let k = 0; k < n - 1; k++) {
    const d = P[k + 1] - P[k];
    s[k + 1] = d === 0 ? s[k] : progressAtLaneDist(track, ln[k], laneDistAt(track, ln[k], s[k]) + d * q);
  }
  return s;
}

/**
 * Everything the player and the validation need from a trace on its track: stations of the samples, the lane
 * of every interval and the distance curve.
 * @param {object} track compiled Track
 * @param {object} trace
 * @returns {{ curve: object, lanes: Uint8Array, s: Float64Array, base: Float64Array }} base[k]: lane distance
 *   of sample k in the lane of interval k, metres
 */
export function walkTrace(track, trace) {
  const curve = buildCurve(trace);
  const lanes = intervalLanes(trace, curve);
  const s = walkStations(track, trace, lanes);
  const base = new Float64Array(trace.n);
  for (let k = 0; k < trace.n - 1; k++) base[k] = laneDistAt(track, lanes[k], s[k]);
  if (trace.n >= 2) base[trace.n - 1] = laneDistAt(track, lanes[trace.n - 2], s[trace.n - 1]);
  return { curve, lanes, s, base };
}

/**
 * Progress since the line at sample time `x`, converted exactly from the distance curve through the lane
 * table of the interval (more accurate than interpolating stations: station speed jumps at every corner entry
 * of an inside or outside lane, distance does not).
 * @param {object} track compiled Track
 * @param {object} trace
 * @param {{ curve: object, lanes: Uint8Array, s: Float64Array, base: Float64Array }} walk from walkTrace
 * @param {number} x time in sample periods
 * @returns {number} metres of centreline station since the line
 */
export function progressAt(track, trace, walk, x) {
  const n = trace.n;
  if (n < 2) return 0;
  let k = Math.floor(x);
  if (k < 0) k = 0; else if (k > n - 2) k = n - 2;
  const lane = walk.lanes[k];
  const d = (curveAt(walk.curve, x) - trace.P[k]) * trace.q;
  return progressAtLaneDist(track, lane, walk.base[k] + d);
}

/**
 * The sample time at which the trace reaches progress `target` (first crossing), by bisection inside the
 * interval that brackets it. Used for the lap time of a trace and for the live delta of 4.4.
 * @param {object} track compiled Track
 * @param {object} trace
 * @param {{ curve: object, lanes: Uint8Array, s: Float64Array, base: Float64Array }} walk
 * @param {number} target progress, metres since the line
 * @returns {number} time in sample periods (0 at or before the line; extrapolated past the last sample)
 */
export function sampleTimeAtProgress(track, trace, walk, target) {
  const n = trace.n;
  const s = walk.s;
  if (n < 2 || target <= s[0]) return 0;
  if (target >= s[n - 1]) {
    const v = (s[n - 1] - s[n - 2]);
    return v > 0 ? n - 1 + (target - s[n - 1]) / v : n - 1;
  }
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid] <= target) lo = mid; else hi = mid;
  }
  let a = lo;
  let b = lo + 1;
  for (let i = 0; i < 28; i++) {
    const mid = 0.5 * (a + b);
    if (progressAt(track, trace, walk, mid) < target) a = mid; else b = mid;
  }
  return 0.5 * (a + b);
}

/**
 * Trace consistency (5.5 check 6): distance never decreases; the car is at or before the line at sample N − 2
 * and at or past it at sample N − 1 (tolerance 2 quanta) after exactly one lap; the crossing time read from the
 * trace is within 30 ms of the stated lap time.
 * @param {object} track compiled Track
 * @param {object} trace needs `lapMs` besides the trace fields
 * @param {{ curve: object, lanes: Uint8Array, s: Float64Array, base: Float64Array }} [walk]
 * @returns {{ ok: boolean, why: string|null, lapTime: number }} lapTime: seconds, read from the trace
 */
export function checkTrace(track, trace, walk) {
  const n = trace.n;
  const P = trace.P;
  if (n < GHOST_MIN_SAMPLES) return { ok: false, why: 'too few samples', lapTime: 0 };
  for (let k = 1; k < n; k++) if (P[k] < P[k - 1]) return { ok: false, why: 'distance decreases', lapTime: 0 };
  const w = walk || walkTrace(track, trace);
  const L = track.L;
  const tol = 2 * trace.q;
  if (w.s[n - 2] > L + tol) return { ok: false, why: 'past the line before the last sample', lapTime: 0 };
  if (w.s[n - 1] < L - tol) return { ok: false, why: 'the lap is not complete', lapTime: 0 };
  const lapTime = sampleTimeAtProgress(track, trace, w, L) * trace.dt;
  const stated = trace.lapMs / 1000;
  const diff = lapTime - stated;
  if (diff > 0.03 || diff < -0.03) return { ok: false, why: 'lap time does not match the trace', lapTime };
  return { ok: true, why: null, lapTime };
}

/** Seconds a deslotted ghost stays off the track. */
export const GHOST_DESLOT_TIME = DESLOT_TIME;
