// Voltline — per-driver, per-lane speed profiles (03-competitive.md §1.4): the corner limit `vLim` at the
// driver's target ratio, the braking curve `vBrake` (highest speed from which the coming corners can still be
// made) and the expected flying-lap speed `vFly` (time estimates only).

import { AERO, G } from '../constants.js';
import { limitTable } from '../sim/profile.js';
import { AI_VCAP, AI_BRAKE_FLOOR, AI_AHEAD_M } from './constants.js';

const dlCache = new WeakMap();

/**
 * Lane metres per metre of station for every lane and sample: dl[lane][i] = 1 − offset·kGeom[i]. Cached per track.
 * @param {object} track compiled Track
 * @returns {Float64Array[]} one array of length N per lane
 */
export function laneScale(track) {
  let dl = dlCache.get(track);
  if (!dl) {
    dl = [];
    for (let l = 0; l < track.lanes; l++) {
      const a = new Float64Array(track.N);
      const d = track.offsets[l];
      for (let i = 0; i < track.N; i++) a[i] = 1 - d * track.kGeom[i];
      dl.push(a);
    }
    dlCache.set(track, dl);
  }
  return dl;
}

const slopeCache = new WeakMap();

/**
 * Gravity term per sample: G·grade / sqrt(1 + grade²), the same expression the longitudinal step uses.
 * @param {object} track compiled Track
 * @returns {Float64Array} length N, m/s² (positive uphill)
 */
export function slopeTable(track) {
  let g = slopeCache.get(track);
  if (!g) {
    g = new Float64Array(track.N);
    for (let i = 0; i < track.N; i++) {
      const gr = track.grade[i];
      g[i] = (G * gr) / Math.sqrt(1 + gr * gr);
    }
    slopeCache.set(track, g);
  }
  return g;
}

/**
 * Build the three profiles of 1.4 for every lane.
 * @param {object} track compiled Track
 * @param {object} stats CarStats (resolved)
 * @param {number} rho target ratio ρ*
 * @param {number} beta brake confidence β (multiplies `brake` in the plan)
 * @param {{ vCapFrac?: number, lanes?: number[] }} [opts] vCapFrac: clamp the profiles at this share of vTop
 *   (1.6.2, layouts with no limiting corner); lanes: build only these lanes (the others are null)
 * @returns {{ rho: number, beta: number, vCap: number, vLim: Float64Array[], vBrake: Float64Array[],
 *   vFly: Float64Array[], vAhead: Float64Array[], dl: Float64Array[] }} vAhead[lane][i] = lowest vBrake within
 *   the next AI_AHEAD_M metres
 */
export function buildProfiles(track, stats, rho, beta, opts) {
  const o = opts || {};
  const N = track.N;
  const ds = track.ds;
  const dl = laneScale(track);
  const slope = slopeTable(track);
  const frac = o.vCapFrac !== undefined && o.vCapFrac < 1 ? o.vCapFrac : 1;
  const cap = frac < 1 ? frac * stats.vTop : AI_VCAP * stats.vTop;
  const vTop = frac < 1 ? frac * stats.vTop : stats.vTop;
  const out = { rho, beta, vCap: cap, vLim: [], vBrake: [], vFly: [], vAhead: [], dl };
  const bk = beta * stats.brake + stats.c0;
  for (let l = 0; l < track.lanes; l++) {
    if (o.lanes && o.lanes.indexOf(l) < 0) {
      out.vLim.push(null);
      out.vBrake.push(null);
      out.vFly.push(null);
      out.vAhead.push(null);
      continue;
    }
    const dll = dl[l];
    const vLim = limitTable(track, stats, l, rho, cap, true);
    const vBrake = new Float64Array(vLim);
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (let i = N - 1; i >= 0; i--) {
        const next = vBrake[i + 1 === N ? 0 : i + 1];
        let aB = bk + AERO * next * next + slope[i];
        if (aB < AI_BRAKE_FLOOR) aB = AI_BRAKE_FLOOR;
        const v = Math.sqrt(next * next + 2 * aB * dll[i] * ds);
        const lim = vLim[i];
        const nv = v < lim ? v : lim;
        if (nv !== vBrake[i]) {
          vBrake[i] = nv;
          changed = true;
        }
      }
      if (!changed) break;
    }
    const vFly = new Float64Array(N);
    for (let i = 0; i < N; i++) vFly[i] = vBrake[i] < vTop ? vBrake[i] : vTop;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < N; i++) {
        const j = i + 1 === N ? 0 : i + 1;
        const v = vFly[i];
        const aD = stats.accel * (1 - v / stats.vFree) - stats.c0 - AERO * v * v - slope[i];
        let v2 = v * v + 2 * aD * dll[i] * ds;
        if (v2 < 1) v2 = 1;
        const nv = Math.sqrt(v2);
        if (nv < vFly[j]) vFly[j] = nv;
      }
    }
    // Lowest point of the braking curve within the next AI_AHEAD_M metres: the speed a car at sample i will
    // have to come down to soon (the forward model's guess of where a braking lead car stops braking).
    const vAhead = new Float64Array(N);
    const W = Math.ceil(AI_AHEAD_M / ds);
    {
      // Sliding-window minimum, walking backwards twice round the loop with a monotonic queue.
      const q = new Int32Array(2 * N + 2);
      let head = 0;
      let tail = 0;
      for (let t = 2 * N - 1; t >= 0; t--) {
        const val = vBrake[t % N];
        while (tail > head && vBrake[q[tail - 1] % N] >= val) tail--;
        q[tail++] = t;
        while (q[head] > t + W) head++;
        if (t < N) vAhead[t] = vBrake[q[head] % N];
      }
    }
    out.vLim.push(vLim);
    out.vBrake.push(vBrake);
    out.vFly.push(vFly);
    out.vAhead.push(vAhead);
  }
  return out;
}

/**
 * Flying-lap time of one lane from its `vFly` profile: Σ lane metres / mean speed of each sample.
 * @param {object} track compiled Track
 * @param {{ vFly: Float64Array[], dl: Float64Array[] }} prof from buildProfiles
 * @param {number} lane
 * @returns {number} seconds
 */
export function laneLapTime(track, prof, lane) {
  const v = prof.vFly[lane];
  const dll = prof.dl[lane];
  const N = track.N;
  let t = 0;
  for (let i = 0; i < N; i++) {
    const j = i + 1 === N ? 0 : i + 1;
    t += (dll[i] * track.ds) / (0.5 * (v[i] + v[j]));
  }
  return t;
}
