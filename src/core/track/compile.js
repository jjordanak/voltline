// Voltline — compileTrack: TrackDef → Track tables (01-gameplay.md §9.7).
// Deterministic: only + − × ÷, Math.sqrt and the kernels of ../math.js.

import {
  LANE_W, DECK_SHOULDER, K_SMOOTH_SAMPLES, BANK_SMOOTH_SAMPLES, SLICK_GRIP,
  ZONE_LEAD_IN, ZONE_LEAD_IN_LINE, ZONE_LEAD_OUT, ZONE_MIN,
  GRID_FIRST, GRID_GAP, GRID_SLOTS, GRID_LANES, SECTORS,
} from '../constants.js';
import { dsin, dcos, dtan, dsinDeg, dcosDeg, DEG2RAD } from '../math.js';
import {
  TrackError, normalizeDef, resolveAuto, walkPieces, resolveRanges, applyVariant, laneOffset,
} from './resolve.js';
import { findCorners, findHazards, findOverlaps } from './analyze.js';
import { validateTrack } from './validate.js';

/**
 * Build the periodic monotone-Hermite height profile of 01 §9.4 into the z / grade / kVert tables.
 * @param {{s: number, z: number}[]} keys elevation keys (stations in [0, L), any order)
 * @param {number} L track length
 * @param {number} N sample count
 * @param {number} ds sample step
 * @param {Float64Array} z out
 * @param {Float64Array} grade out
 * @param {Float64Array} kVert out
 * @returns {{ maxGrade: number, minKv: number, maxKv: number, duplicate: number }} analytic extremes over all
 *   segments, and the station of a duplicated key (−1 if none)
 */
function buildElevation(keys, L, N, ds, z, grade, kVert) {
  const stats = { maxGrade: 0, minKv: 0, maxKv: 0, duplicate: -1 };
  const n = keys.length;
  if (n === 0) return stats;
  const ks = keys.slice().sort((a, b) => a.s - b.s);
  if (n === 1) {
    z.fill(ks[0].z);
    return stats;
  }
  const len = new Float64Array(n);
  const dl = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = ks[i];
    const b = ks[(i + 1) % n];
    len[i] = (i === n - 1 ? b.s + L : b.s) - a.s;
    if (!(len[i] > 1e-6)) { stats.duplicate = a.s; return stats; }
    dl[i] = (b.z - a.z) / len[i];
  }
  const m = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dp = dl[(i + n - 1) % n];
    const dn = dl[i];
    m[i] = dp * dn <= 0 ? 0 : (2 * dp * dn) / (dp + dn);
  }
  for (let i = 0; i < n; i++) {
    const m0 = m[i];
    const m1 = m[(i + 1) % n];
    const d = dl[i];
    const k0 = (-4 * m0 + 6 * d - 2 * m1) / len[i];
    const k1 = (2 * m0 - 6 * d + 4 * m1) / len[i];
    stats.minKv = Math.min(stats.minKv, k0, k1);
    stats.maxKv = Math.max(stats.maxKv, k0, k1);
    stats.maxGrade = Math.max(stats.maxGrade, Math.abs(m0), Math.abs(m1));
    const den = 6 * m0 - 12 * d + 6 * m1;
    if (den !== 0) {
      const t = (4 * m0 - 6 * d + 2 * m1) / den;
      if (t > 0 && t < 1) {
        const g = m0 * (1 - 4 * t + 3 * t * t) + d * (6 * t - 6 * t * t) + m1 * (-2 * t + 3 * t * t);
        stats.maxGrade = Math.max(stats.maxGrade, Math.abs(g));
      }
    }
  }
  let seg = n - 1;
  for (let i = 0; i < N; i++) {
    const s = i * ds;
    let sl = s;
    if (s < ks[0].s) {
      seg = n - 1;
      sl = s + L;
    } else {
      if (seg === n - 1 && s < ks[n - 1].s) seg = 0;
      while (seg < n - 1 && s >= ks[seg + 1].s) seg++;
    }
    const Lk = len[seg];
    const t = (sl - ks[seg].s) / Lk;
    const t2 = t * t;
    const t3 = t2 * t;
    const m0 = m[seg];
    const m1 = m[(seg + 1) % n];
    const d = dl[seg];
    z[i] = ks[seg].z + Lk * (m0 * (t - 2 * t2 + t3) + d * (3 * t2 - 2 * t3) + m1 * (-t2 + t3));
    grade[i] = m0 * (1 - 4 * t + 3 * t2) + d * (6 * t - 6 * t2) + m1 * (-2 * t + 3 * t2);
    kVert[i] = (m0 * (-4 + 6 * t) + d * (6 - 12 * t) + m1 * (-2 + 6 * t)) / Lk;
  }
  return stats;
}

/**
 * Maximal runs of consecutive straight pieces, excluding the last piece (the grid holds no zone).
 * @param {object[]} P walked pieces
 * @returns {{ s0: number, s1: number, first: number, last: number, lo: number, hi: number }[]}
 *   `lo` / `hi` are the earliest zone start / latest zone end the rules of 5.1 allow in that run
 */
export function straightRuns(P) {
  const runs = [];
  const np = P.length;
  let i = 0;
  while (i < np - 1) {
    if (P[i].t !== 'S') { i++; continue; }
    let j = i;
    while (j + 1 < np - 1 && P[j + 1].t === 'S') j++;
    const s0 = P[i].s0;
    const s1 = P[j].s1;
    const leadIn = i === 0 ? ZONE_LEAD_IN_LINE : ZONE_LEAD_IN;
    const leadOut = j === np - 2 ? 0 : ZONE_LEAD_OUT;
    runs.push({ s0, s1, first: i, last: j, lo: s0 + leadIn, hi: s1 - leadOut });
    i = j + 1;
  }
  return runs;
}

/**
 * Compile a TrackDef into the fixed-step tables of 01 §9.7.
 *
 * @param {object} def TrackDef (01 §9.10); `elevation[].at` and `features[].from` may be negative or run past
 *   their piece (the range simply continues into neighbouring pieces)
 * @param {{ reverse?: boolean, mirror?: boolean, strict?: boolean }} [options] variant flags of 9.9.
 *   `strict: false` returns the track even when validation fails, with the problems in `track.errors`
 *   (authoring tools only)
 * @returns {object} Track (see docs/status/track.md for the field list)
 * @throws {TrackError} on any validation error of 01 §9.10
 */
export function compileTrack(def, options = {}) {
  const nd = normalizeDef(def);
  const variant = { reverse: !!options.reverse, mirror: !!options.mirror };
  const fwdPieces = resolveAuto(nd.pieces, nd.id);
  const fwd = walkPieces(fwdPieces);
  const fwdRanges = resolveRanges(nd, fwd.pieces, fwd.L);
  const vr = applyVariant(fwdPieces, fwdRanges, fwd.L, nd.lanes, variant);
  const walk = variant.reverse || variant.mirror ? walkPieces(vr.pieces) : fwd;
  const P = walk.pieces;
  const np = P.length;
  const lanes = nd.lanes;
  const L = walk.L;
  const N = Math.max(8, Math.round(L));
  const ds = L / N;

  const x = new Float64Array(N);
  const y = new Float64Array(N);
  const z = new Float64Array(N);
  const heading = new Float64Array(N);
  const kGeom = new Float64Array(N);
  const kPhys = new Float64Array(N);
  const tanBank = new Float64Array(N);
  const grade = new Float64Array(N);
  const kVert = new Float64Array(N);
  const roll = new Float64Array(N);
  const pieceAt = new Int16Array(N);

  // Centreline walk.
  let pi = 0;
  let c0 = 1;
  let s0 = 0;
  let th0 = 0;
  let cached = -1;
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  for (let i = 0; i < N; i++) {
    const s = i * ds;
    while (pi < np - 1 && s >= P[pi].s1) pi++;
    const p = P[pi];
    if (cached !== pi) {
      cached = pi;
      th0 = p.h0 * DEG2RAD;
      if (p.t === 'S') { c0 = dcosDeg(p.h0); s0 = dsinDeg(p.h0); } else { c0 = dcos(th0); s0 = dsin(th0); }
    }
    const u = s - p.s0;
    pieceAt[i] = pi;
    if (p.t === 'S') {
      x[i] = p.x0 + u * c0;
      y[i] = p.y0 + u * s0;
      heading[i] = th0;
    } else {
      const sg = p.a > 0 ? 1 : -1;
      const th = th0 + (sg * u) / p.r;
      x[i] = p.x0 + sg * p.r * (dsin(th) - s0);
      y[i] = p.y0 + sg * p.r * (c0 - dcos(th));
      heading[i] = th;
      kGeom[i] = sg / p.r;
      roll[i] = sg * p.bank;
    }
    if (x[i] < minX) minX = x[i];
    if (x[i] > maxX) maxX = x[i];
    if (y[i] < minY) minY = y[i];
    if (y[i] > maxY) maxY = y[i];
  }

  // Smoothed curvature and bank.
  const hk = (K_SMOOTH_SAMPLES - 1) / 2;
  const hb = (BANK_SMOOTH_SAMPLES - 1) / 2;
  for (let i = 0; i < N; i++) {
    let sk = 0;
    for (let j = -hk; j <= hk; j++) sk += kGeom[(i + j + N) % N];
    kPhys[i] = sk / K_SMOOTH_SAMPLES;
    let sr = 0;
    for (let j = -hb; j <= hb; j++) sr += roll[(i + j + N) % N];
    tanBank[i] = sr === 0 ? 0 : dtan((sr / BANK_SMOOTH_SAMPLES) * DEG2RAD);
  }

  // Elevation.
  const elev = buildElevation(vr.keys, L, N, ds, z, grade, kVert);
  let zMin = z[0];
  let zMax = z[0];
  for (let i = 1; i < N; i++) {
    if (z[i] < zMin) zMin = z[i];
    if (z[i] > zMax) zMax = z[i];
  }

  // Lanes.
  const offsets = [];
  const laneS = [];
  const surf = [];
  const strip = [];
  const laneLen = [];
  for (let l = 0; l < lanes; l++) {
    const d = laneOffset(lanes, l);
    offsets.push(d);
    const acc = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) acc[i + 1] = acc[i] + ds * (1 - d * kGeom[i]);
    laneS.push(acc);
    laneLen.push(acc[N]);
    surf.push(new Float32Array(N).fill(1));
    strip.push(new Uint8Array(N));
  }

  // Features: a table cell i covers stations [i·ds, (i+1)·ds) and is marked when its midpoint is inside.
  const features = vr.features.map((f) => ({ type: f.type, s0: f.s0, s1: f.s1, lane: f.lane }));
  for (const f of features) {
    if (f.type === 'tunnel' || !(f.lane >= 0 && f.lane < lanes)) continue;
    const i0 = Math.max(0, Math.ceil(f.s0 / ds - 0.5));
    const i1 = Math.min(N, Math.ceil(f.s1 / ds - 0.5));
    for (let i = i0; i < i1; i++) {
      if (f.type === 'slick') surf[f.lane][i] = SLICK_GRIP;
      else strip[f.lane][i] = 1;
    }
  }

  // Lane-change zones.
  const runs = straightRuns(P);
  let zones;
  if (vr.zones === 'auto') {
    zones = [];
    for (const r of runs) if (r.hi - r.lo >= ZONE_MIN - 1e-9) zones.push({ s0: r.lo, s1: r.hi });
  } else {
    zones = vr.zones.map((q) => ({ s0: q.s0, s1: q.s1 })).sort((a, b) => a.s0 - b.s0);
  }

  // Grid and sectors.
  const grid = [];
  for (let k = 0; k < GRID_SLOTS; k++) grid.push({ s: -(GRID_FIRST + GRID_GAP * k), lane: GRID_LANES[lanes][k] });
  const sectors = [];
  for (let k = 0; k < SECTORS; k++) sectors.push((L * k) / SECTORS);

  const deckHalf = ((lanes - 1) / 2) * LANE_W + DECK_SHOULDER;
  const track = {
    id: nd.id,
    name: nd.name,
    venue: nd.venue,
    lanes,
    offsets,
    trackGrip: nd.trackGrip,
    difficulty: nd.difficulty,
    L,
    N,
    ds,
    turning: walk.sumA / 360,
    x, y, z, heading, kGeom, kPhys, tanBank, grade, kVert,
    laneS,
    surf,
    strip,
    zones,
    features,
    corners: [],
    hazards: [],
    bridges: [],
    grid,
    par: { bestLane: Math.floor((lanes - 1) / 2), lap: {} },
    // ---- additions to 01 §9.7 (documented in docs/status/track.md) ----
    key: nd.id + (variant.reverse || variant.mirror ? ':' + (variant.reverse ? 'r' : '') + (variant.mirror ? 'm' : '') : ''),
    slot: nd.slot,
    layout: nd.layout,
    variant,
    sectors,
    laneLen,
    deckHalf,
    zMin,
    zMax,
    bounds: { minX, maxX, minY, maxY },
    pieces: P,
    pieceAt,
    def,
  };

  track.corners = findCorners(track);
  track.hazards = findHazards(track);
  const ov = findOverlaps(track);
  track.bridges = ov.bridges;

  const errors = validateTrack(track, { walk, runs, elev, violations: ov.violations, explicitZones: vr.zones !== 'auto' });
  if (errors.length) {
    if (options.strict === false) track.errors = errors;
    else throw new TrackError(nd.id + (variant.reverse ? ' (reverse)' : '') + (variant.mirror ? ' (mirror)' : ''), errors);
  }
  return track;
}
