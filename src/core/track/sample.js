// Voltline — lookups on a compiled Track (01-gameplay.md §9.7). Shared by sim, AI, HUD and render so that
// everyone interpolates the tables the same way.
//
// Rules: sample i sits at station i·ds. Values are interpolated linearly between floor(s / ds) and the next
// sample, wrapping at N. `kGeom`, `surf` and `strip` are read from the floor sample without interpolation.
// `heading` is unwrapped (continuous along the lap): the value "after" sample N − 1 is heading[0] + 2π·turning.

import { dsin, dcos, wrap, TAU } from '../math.js';

/**
 * Station wrapped into [0, L).
 * @param {object} track
 * @param {number} s any station (may be negative or beyond L)
 * @returns {number}
 */
export function wrapS(track, s) {
  return wrap(s, track.L);
}

/**
 * Signed shortest station difference a − b, in [−L/2, L/2).
 * @param {object} track
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
export function deltaS(track, a, b) {
  const L = track.L;
  return wrap(a - b + 0.5 * L, L) - 0.5 * L;
}

/**
 * Index of the table cell that holds station s (the "floor sample").
 * @param {object} track
 * @param {number} s any station
 * @returns {number} 0 … N − 1
 */
export function cellAt(track, s) {
  const i = Math.floor(wrap(s, track.L) / track.ds);
  return i >= track.N ? track.N - 1 : i;
}

/**
 * Interpolated physics samples at a station.
 * @param {object} track
 * @param {number} s any station
 * @param {object} [out] object to fill (a new one is made if omitted)
 * @returns {{ i: number, f: number, kGeom: number, kPhys: number, tanBank: number, grade: number, kVert: number, z: number }}
 *   `i` floor sample, `f` fraction to the next sample
 */
export function sampleAt(track, s, out) {
  const o = out || {};
  const u = wrap(s, track.L) / track.ds;
  let i = Math.floor(u);
  if (i >= track.N) i = track.N - 1;
  const f = u - i;
  const j = i + 1 === track.N ? 0 : i + 1;
  o.i = i;
  o.f = f;
  o.kGeom = track.kGeom[i];
  o.kPhys = track.kPhys[i] + (track.kPhys[j] - track.kPhys[i]) * f;
  o.tanBank = track.tanBank[i] + (track.tanBank[j] - track.tanBank[i]) * f;
  o.grade = track.grade[i] + (track.grade[j] - track.grade[i]) * f;
  o.kVert = track.kVert[i] + (track.kVert[j] - track.kVert[i]) * f;
  o.z = track.z[i] + (track.z[j] - track.z[i]) * f;
  return o;
}

/**
 * World pose at station s and lateral offset d (01 §9.7): centreline point and heading by interpolation, left
 * normal n = (−sin θ, cos θ), position = (x + d·n.x, y + d·n.y, z − d·tanBank). Yaw / pitch / roll angles
 * are render-side: yaw = heading (+ lane-change slope and slide), pitch from `grade`, roll from `tanBank`.
 * @param {object} track
 * @param {number} s any station
 * @param {number} d metres left of the centreline
 * @param {object} [out] object to fill (a new one is made if omitted)
 * @returns {{ x: number, y: number, z: number, heading: number, tx: number, ty: number, nx: number, ny: number,
 *   grade: number, tanBank: number }} sim axes (x east, y north, z up); (tx, ty) unit tangent, (nx, ny) left normal
 */
export function poseAt(track, s, d, out) {
  const o = out || {};
  const N = track.N;
  const u = wrap(s, track.L) / track.ds;
  let i = Math.floor(u);
  if (i >= N) i = N - 1;
  const f = u - i;
  const last = i + 1 === N;
  const j = last ? 0 : i + 1;
  const h0 = track.heading[i];
  const h1 = last ? track.heading[0] + TAU * track.turning : track.heading[j];
  const h = h0 + (h1 - h0) * f;
  const tx = dcos(h);
  const ty = dsin(h);
  const tb = track.tanBank[i] + (track.tanBank[j] - track.tanBank[i]) * f;
  o.heading = h;
  o.tx = tx;
  o.ty = ty;
  o.nx = -ty;
  o.ny = tx;
  o.x = track.x[i] + (track.x[j] - track.x[i]) * f - d * ty;
  o.y = track.y[i] + (track.y[j] - track.y[i]) * f + d * tx;
  o.z = track.z[i] + (track.z[j] - track.z[i]) * f - d * tb;
  o.grade = track.grade[i] + (track.grade[j] - track.grade[i]) * f;
  o.tanBank = tb;
  return o;
}

/**
 * Cumulative lane length at a station (interpolated `laneS`). The lane distance between two cars in the same
 * lane is the difference of this value at their stations, wrapped by `track.laneLen[lane]`.
 * @param {object} track
 * @param {number} lane lane index
 * @param {number} s any station
 * @returns {number} metres along the lane from the start line, in [0, laneLen)
 */
export function lanePosAt(track, lane, s) {
  const u = wrap(s, track.L) / track.ds;
  let i = Math.floor(u);
  if (i >= track.N) i = track.N - 1;
  const t = track.laneS[lane];
  return t[i] + (t[i + 1] - t[i]) * (u - i);
}

/**
 * Index of the lane-change zone that contains station s, or −1.
 * @param {object} track
 * @param {number} s any station
 * @returns {number}
 */
export function zoneAt(track, s) {
  const w = wrap(s, track.L);
  const zs = track.zones;
  for (let i = 0; i < zs.length; i++) if (w >= zs[i].s0 && w <= zs[i].s1) return i;
  return -1;
}

/**
 * Index of the corner that contains station s, or −1.
 * @param {object} track
 * @param {number} s any station
 * @returns {number}
 */
export function cornerAt(track, s) {
  const w = wrap(s, track.L);
  const cs = track.corners;
  for (let i = 0; i < cs.length; i++) if (w >= cs[i].s0 && w <= cs[i].s1) return i;
  return -1;
}

/**
 * Timing sector (0, 1, 2) of a station.
 * @param {object} track
 * @param {number} s any station
 * @returns {number}
 */
export function sectorAt(track, s) {
  const w = wrap(s, track.L);
  let k = 0;
  for (let i = 1; i < track.sectors.length; i++) if (w >= track.sectors[i]) k = i;
  return k;
}
