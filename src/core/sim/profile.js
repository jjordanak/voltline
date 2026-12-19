// Voltline — speed profiles of the reference driver (01-gameplay.md §15.7): the per-lane limit-speed table and
// the braking curve from a backward pass. No race state; used by referenceRun, the built-in traffic driver,
// the tools' scripted drivers, and available to the AI and the HUD.

import { AERO, G, REF_RHO, SLICK_GRIP } from '../constants.js';
import { wrap } from '../math.js';
import { limitSpeedRaw } from './physics.js';

/** Brake share the reference driver plans with (15.7 step 2). */
export const REF_BRAKE_FACTOR = 0.92;
/** Cap of the limit table as a multiple of vTop (15.7 step 1). */
export const REF_VCAP = 1.3;
/** Look-ahead of the reference throttle rule: s + REF_LOOK_T·v + REF_LOOK_M (15.7 step 3). */
export const REF_LOOK_T = 0.1;
export const REF_LOOK_M = 1.0;

/**
 * Limit-speed table for one lane at target ratio ρ*, one entry per track sample (station i·ds), capped.
 * @param {object} track compiled Track
 * @param {object} stats CarStats
 * @param {number} lane lane index
 * @param {number} [rho] target ratio (default 0.96)
 * @param {number} [cap] cap in m/s (default 1.3·vTop)
 * @param {boolean} [features] false to ignore slick patches (default true)
 * @returns {Float64Array} length N
 */
export function limitTable(track, stats, lane, rho, cap, features) {
  const N = track.N;
  const out = new Float64Array(N);
  const r = rho === undefined ? REF_RHO : rho;
  const c = cap === undefined ? REF_VCAP * stats.vTop : cap;
  const d = track.offsets[lane];
  const surf = track.surf[lane];
  const useSurf = features !== false;
  for (let i = 0; i < N; i++) {
    const mul = track.trackGrip * (useSurf && surf[i] < 1 ? SLICK_GRIP : 1);
    const v = limitSpeedRaw(stats, track.kPhys[i], d, track.tanBank[i], track.kVert[i], mul, r);
    out[i] = v < c ? v : c;
  }
  return out;
}

/**
 * The reference driver's tables for one lane (01 §15.7 steps 1 and 2): `vLim` and the braking curve `vT` from
 * three backward passes with dec = brakeFactor·brake + c0 + AERO·v².
 * @param {object} track compiled Track
 * @param {object} stats CarStats
 * @param {number} lane lane index
 * @param {{ rho?: number, brakeFactor?: number, cap?: number, features?: boolean }} [opts]
 * @returns {{ lane: number, rho: number, vLim: Float64Array, vT: Float64Array }}
 */
export function referenceProfile(track, stats, lane, opts) {
  const o = opts || {};
  const rho = o.rho === undefined ? REF_RHO : o.rho;
  const beta = o.brakeFactor === undefined ? REF_BRAKE_FACTOR : o.brakeFactor;
  const N = track.N;
  const d = track.offsets[lane];
  const vLim = limitTable(track, stats, lane, rho, o.cap, o.features);
  const vT = new Float64Array(vLim);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = N - 1; i >= 0; i--) {
      const next = vT[i + 1 === N ? 0 : i + 1];
      const dec = beta * stats.brake + stats.c0 + AERO * next * next;
      const len = track.ds * (1 - d * track.kGeom[i]);
      const v = Math.sqrt(next * next + 2 * dec * len);
      vT[i] = v < vLim[i] ? v : vLim[i];
    }
  }
  return { lane, rho, vLim, vT };
}

/**
 * Linear interpolation of a per-sample table at a station.
 * @param {object} track
 * @param {Float64Array} table length N
 * @param {number} s any station
 * @returns {number}
 */
export function tableAt(track, table, s) {
  const u = wrap(s, track.L) / track.ds;
  let i = Math.floor(u);
  if (i >= track.N) i = track.N - 1;
  const j = i + 1 === track.N ? 0 : i + 1;
  return table[i] + (table[j] - table[i]) * (u - i);
}

/**
 * The reference throttle rule (01 §15.7 step 3): hold the throttle while v is below the braking curve at the
 * look-ahead station s + 0.10·v + 1.0 m.
 * @param {object} track
 * @param {{ vT: Float64Array }} profile from referenceProfile
 * @param {number} s station of the car
 * @param {number} v speed of the car
 * @param {number} [factor] multiplier on the curve (scripted drivers of lower skill use < 1)
 * @returns {boolean} throttle
 */
export function referenceThrottle(track, profile, s, v, factor) {
  const target = tableAt(track, profile.vT, s + REF_LOOK_T * v + REF_LOOK_M);
  return v < (factor === undefined ? target : target * factor);
}

/**
 * Lap-time estimate for one lane without running a race: the reference braking curve, capped at vTop, with a
 * forward acceleration pass, integrated over the lane length. Within about 2 % of `referenceRun`'s flying lap;
 * used to pick the best lane where `track.par` has not been filled, and handy for quick lane comparisons.
 * @param {object} track compiled Track
 * @param {object} stats CarStats
 * @param {number} lane lane index
 * @param {{ rho?: number, brakeFactor?: number, features?: boolean }} [opts]
 * @returns {number} seconds
 */
export function estimateLap(track, stats, lane, opts) {
  const prof = referenceProfile(track, stats, lane, opts);
  const N = track.N;
  const d = track.offsets[lane];
  const v = new Float64Array(N);
  for (let i = 0; i < N; i++) v[i] = prof.vT[i] < stats.vTop ? prof.vT[i] : stats.vTop;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < N; i++) {
      const j = i + 1 === N ? 0 : i + 1;
      const g = track.grade[i];
      const a = stats.accel * (1 - v[i] / stats.vFree) - stats.c0 - AERO * v[i] * v[i] - (G * g) / Math.sqrt(1 + g * g);
      const len = track.ds * (1 - d * track.kGeom[i]);
      let v2 = v[i] * v[i] + 2 * a * len;
      if (v2 < 1) v2 = 1;
      const nv = Math.sqrt(v2);
      if (nv < v[j]) v[j] = nv;
    }
  }
  let t = 0;
  for (let i = 0; i < N; i++) {
    const j = i + 1 === N ? 0 : i + 1;
    t += (track.ds * (1 - d * track.kGeom[i])) / (0.5 * (v[i] + v[j]));
  }
  return t;
}

const bestLaneCache = new WeakMap();

/**
 * The lane with the lowest reference lap (ties to the lower index): `track.par.bestLane` once the reference
 * tool has filled `track.par.lap`, otherwise the lowest `estimateLap` for the baseline car (cached per track).
 * @param {object} track compiled Track
 * @param {object} baseline CarStats of the baseline car (a stock Nib)
 * @returns {number} lane index
 */
export function bestLaneOf(track, baseline) {
  const par = track.par;
  if (par && par.lap && Object.keys(par.lap).length > 0 && Number.isInteger(par.bestLane)) return par.bestLane;
  let best = bestLaneCache.get(track);
  if (best === undefined) {
    let bt = Infinity;
    best = 0;
    for (let l = 0; l < track.lanes; l++) {
      const t = estimateLap(track, baseline, l);
      if (t < bt - 1e-9) {
        bt = t;
        best = l;
      }
    }
    bestLaneCache.set(track, best);
  }
  return best;
}
