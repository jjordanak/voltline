// Voltline — track analysis for the AI (03-competitive.md §1.3): corners with apex and inside lane, one sector
// per lane-change zone, and the lane values (racing line and what leaving it costs). `trackBrain` adds nothing
// to the Track; it builds a side table that is cached per compiled track and shared by all drivers.

import { LC_LEN, STRIP_RATE } from '../constants.js';
import { wrap } from '../math.js';
import { CU_VALUE } from './constants.js';

const brainCache = new WeakMap();

function ahead(L, from, to) {
  const d = to - from;
  return d < 0 ? d + L : d;
}

/**
 * The side table of 1.3 for a compiled track (cached).
 * @param {object} track compiled Track
 * @returns {{ track: object, N: number, L: number, ds: number, lanes: number,
 *   corners: { index: number, s0: number, s1: number, sApex: number, dir: number, severity: number,
 *     inside: number, len: number }[],
 *   cornerNext: Int16Array, cornerIn: Int16Array, toCorner: Float32Array, straight: Float32Array,
 *   zones: { index: number, s0: number, s1: number, D: number, corner: number }[], Z: number,
 *   zoneNext: Int16Array, zoneIn: Int16Array, sectorOf: Int16Array,
 *   sectors: { k: number, s0: number, s1: number, len: number }[] }}
 *   cornerNext[i]: first corner whose end is ahead of sample i (−1 when the track has none); cornerIn[i]: the
 *   corner sample i lies in, or −1; toCorner[i]: metres from sample i to the start of cornerNext (0 inside it);
 *   straight[i]: metres of uncurved track ahead of sample i (capped at 400); zoneNext[i]: the zone whose decision
 *   station D = s1 − LC_LEN is next ahead; zoneIn[i]: the zone sample i lies in, or −1; sectorOf[i]: sector index
 *   (sector k runs from D_k to D_{k+1}); zones[k].corner: first corner after D_k.
 */
export function trackBrain(track) {
  let b = brainCache.get(track);
  if (b) return b;
  const N = track.N;
  const L = track.L;
  const ds = track.ds;
  const lanes = track.lanes;

  const corners = [];
  for (let c = 0; c < track.corners.length; c++) {
    const src = track.corners[c];
    let sApex = src.sApex;
    if (typeof sApex !== 'number') {
      let best = 0;
      sApex = src.s0;
      const n = Math.ceil(ahead(L, src.s0, src.s1) / ds);
      for (let k = 0; k <= n; k++) {
        const i = Math.floor(wrap(src.s0 + k * ds, L) / ds) % N;
        const a = track.kPhys[i] < 0 ? -track.kPhys[i] : track.kPhys[i];
        if (a > best) {
          best = a;
          sApex = i * ds;
        }
      }
    }
    corners.push({
      index: c, s0: src.s0, s1: src.s1, sApex, dir: src.dir, severity: src.severity,
      inside: src.dir > 0 ? 0 : lanes - 1, len: ahead(L, src.s0, src.s1),
    });
  }

  const cornerIn = new Int16Array(N).fill(-1);
  const cornerNext = new Int16Array(N).fill(-1);
  const toCorner = new Float32Array(N);
  for (let c = 0; c < corners.length; c++) {
    const co = corners[c];
    const n = Math.floor(co.len / ds);
    const i0 = Math.ceil(co.s0 / ds);
    for (let k = 0; k <= n; k++) cornerIn[(i0 + k) % N] = c;
  }
  if (corners.length > 0) {
    // Walk backwards twice round the loop so every sample learns the next corner ahead of it.
    let next = -1;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = N - 1; i >= 0; i--) {
        if (cornerIn[i] >= 0) next = cornerIn[i];
        cornerNext[i] = next;
      }
    }
    for (let i = 0; i < N; i++) {
      const c = cornerNext[i];
      toCorner[i] = cornerIn[i] === c ? 0 : ahead(L, i * ds, corners[c].s0);
    }
  }

  const straight = new Float32Array(N);
  {
    let run = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = N - 1; i >= 0; i--) {
        if (track.kGeom[i] !== 0) run = 0; else run = run + ds > 400 ? 400 : run + ds;
        straight[i] = run;
      }
    }
  }

  const zones = [];
  const src = track.zones.slice().sort((a, b) => a.s0 - b.s0);
  for (let k = 0; k < src.length; k++) {
    const D = src[k].s1 - LC_LEN;
    zones.push({ index: k, s0: src[k].s0, s1: src[k].s1, D, corner: -1 });
  }
  const Z = zones.length;
  const zoneIn = new Int16Array(N).fill(-1);
  const zoneNext = new Int16Array(N).fill(-1);
  const sectorOf = new Int16Array(N);
  const sectors = [];
  if (Z > 0) {
    for (let i = 0; i < N; i++) {
      const s = i * ds;
      let k = 0;
      // First zone whose decision station is at or ahead of s; past the last one it is zone 0 of the next lap.
      while (k < Z && zones[k].D < s) k++;
      zoneNext[i] = k === Z ? 0 : k;
      // Sector k runs from D_k to D_{k+1}: the sector of s is the zone before zoneNext.
      sectorOf[i] = (zoneNext[i] + Z - 1) % Z;
      for (let z = 0; z < Z; z++) if (s >= zones[z].s0 && s <= zones[z].s1) zoneIn[i] = z;
    }
    for (let k = 0; k < Z; k++) {
      const s0 = zones[k].D;
      const s1 = zones[(k + 1) % Z].D;
      sectors.push({ k, s0, s1, len: Z === 1 ? L : ahead(L, s0, s1) });
      const i = Math.floor(wrap(s0, L) / ds) % N;
      zones[k].corner = cornerNext[i];
    }
  } else {
    sectors.push({ k: 0, s0: 0, s1: L, len: L });
  }

  b = { track, N, L, ds, lanes, corners, cornerNext, cornerIn, toCorner, straight, zones, Z, zoneNext, zoneIn, sectorOf, sectors };
  brainCache.set(track, b);
  return b;
}

/**
 * Lane costs and lane values of 1.3 for one driver's profiles: time per sector and lane, the charge-strip
 * credit, and the backward value iteration over two laps of sectors.
 * @param {object} brain from trackBrain
 * @param {{ vFly: Float64Array[], dl: Float64Array[] }} prof from buildProfiles (all lanes)
 * @param {object} stats CarStats (for chargeMul)
 * @returns {{ Tsec: Float64Array[], stripCu: Float64Array[], laneLoss: Float64Array[], laneLossFull: Float64Array[],
 *   line: Int8Array, lineFull: Int8Array, lapTime: number }} per sector k: Tsec[k][lane] seconds, stripCu[k][lane]
 *   cu; laneLoss[k][lane] = seconds lost over the coming lap by being in that lane during sector k, line[k] = the
 *   racing line; the `Full` variants ignore the strip credit (meter already full); lapTime = flying lap along `lineFull`
 */
export function lanePlan(brain, prof, stats) {
  const track = brain.track;
  const N = brain.N;
  const ds = brain.ds;
  const lanes = brain.lanes;
  const S = brain.sectors.length;
  const Tsec = [];
  const stripCu = [];
  for (let k = 0; k < S; k++) {
    Tsec.push(new Float64Array(lanes));
    stripCu.push(new Float64Array(lanes));
  }
  for (let l = 0; l < lanes; l++) {
    const v = prof.vFly[l];
    const dll = prof.dl[l];
    const strip = track.strip[l];
    for (let i = 0; i < N; i++) {
      const k = S === 1 ? 0 : brain.sectorOf[i];
      const j = i + 1 === N ? 0 : i + 1;
      const len = dll[i] * ds;
      Tsec[k][l] += len / (0.5 * (v[i] + v[j]));
      if (strip[i] === 1) stripCu[k][l] += STRIP_RATE * len * stats.chargeMul;
    }
  }
  const solve = (credit) => {
    const loss = [];
    const line = new Int8Array(S);
    for (let k = 0; k < S; k++) loss.push(new Float64Array(lanes));
    let V = new Float64Array(lanes);
    let V2 = new Float64Array(lanes);
    for (let j = 1; j <= 2 * S; j++) {
      const k = (((S - j) % S) + S) % S;
      let best = Infinity;
      let arg = 0;
      for (let l = 0; l < lanes; l++) {
        let m = Infinity;
        for (let l2 = l - 2; l2 <= l + 2; l2++) if (l2 >= 0 && l2 < lanes && V[l2] < m) m = V[l2];
        const c = Tsec[k][l] - (credit ? CU_VALUE * stripCu[k][l] : 0);
        V2[l] = c + m;
        if (V2[l] < best - 1e-12) {
          best = V2[l];
          arg = l;
        }
      }
      if (j > S) {
        for (let l = 0; l < lanes; l++) loss[k][l] = V2[l] - best;
        line[k] = arg;
      }
      const t = V;
      V = V2;
      V2 = t;
    }
    return { loss, line };
  };
  const a = solve(true);
  const f = solve(false);
  let lapTime = 0;
  for (let k = 0; k < S; k++) lapTime += Tsec[k][f.line[k]];
  return { Tsec, stripCu, laneLoss: a.loss, laneLossFull: f.loss, line: a.line, lineFull: f.line, lapTime };
}
