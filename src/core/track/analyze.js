// Voltline — derived track data: corners, hazards, overlap regions (01-gameplay.md §9.5, §9.7, §4.2, §4.3).

import {
  BASE_GRIP, BANK_GAIN, G, CORNER_MERGE_GAP, SEVERITY_VREF, CREST_KV, CREST_KPHYS,
  CLEAR_MARGIN, CLEAR_MIN_SEP, BRIDGE_MIN_CLEAR,
} from '../constants.js';

/**
 * Corner list of 01 §9.7: maximal runs of curve pieces turning the same way, merged across straights
 * shorter than CORNER_MERGE_GAP.
 *
 * `vRef` is the middle-of-the-track limit speed of a stock car (grip 24) at ρ = 1 and normal load, taken as
 * the minimum over the corner's samples of sqrt((24 + a_bank) / |kPhys|) with the smoothed tables, so a bank
 * that is still ramping in at turn-in counts for what it is there.
 *
 * @param {object} track partly built Track (pieces, tables)
 * @returns {{ id: number, s0: number, s1: number, dir: number, angle: number, rMin: number, bank: number,
 *   vRef: number, severity: number, sApex: number, pieces: number[] }[]}
 */
export function findCorners(track) {
  const P = track.pieces;
  const { N, ds, kPhys, tanBank } = track;
  const corners = [];
  let i = 0;
  while (i < P.length) {
    if (P[i].t !== 'C') { i++; continue; }
    const dir = P[i].a > 0 ? 1 : -1;
    let j = i;
    for (;;) {
      const n1 = P[j + 1];
      if (n1 && n1.t === 'C' && (n1.a > 0 ? 1 : -1) === dir) { j++; continue; }
      const n2 = P[j + 2];
      if (n1 && n1.t === 'S' && n1.len < CORNER_MERGE_GAP && n2 && n2.t === 'C' && (n2.a > 0 ? 1 : -1) === dir) { j += 2; continue; }
      break;
    }
    let angle = 0;
    let rMin = Infinity;
    let bank = 0;
    for (let k = i; k <= j; k++) {
      if (P[k].t !== 'C') continue;
      angle += Math.abs(P[k].a);
      if (P[k].r < rMin) rMin = P[k].r;
      if (Math.abs(P[k].bank) > Math.abs(bank)) bank = P[k].bank;
    }
    const s0 = P[i].s0;
    const s1 = P[j].s1;
    // Reference speed from the smoothed tables.
    let v2 = Infinity;
    let sApex = 0.5 * (s0 + s1);
    let kMax = 0;
    const i0 = Math.max(0, Math.floor(s0 / ds) - 4);
    const i1 = Math.min(N - 1, Math.ceil(s1 / ds) + 4);
    for (let q = i0; q <= i1; q++) {
      const k = kPhys[q] * dir;
      if (k <= 1e-6) continue;
      const aBank = BANK_GAIN * G * tanBank[q] * dir;
      const lim = Math.max(0.5 * BASE_GRIP, BASE_GRIP + aBank) / k;
      if (lim < v2) v2 = lim;
      if (k > kMax) { kMax = k; sApex = q * ds; }
    }
    // A plateau of equal curvature: put the apex in the middle of the corner rather than at its first sample.
    if (kMax > 0) {
      let a = -1;
      let b = -1;
      for (let q = i0; q <= i1; q++) {
        if (kPhys[q] * dir >= kMax - 1e-12) { if (a < 0) a = q; b = q; }
      }
      sApex = 0.5 * (a + b) * ds;
    }
    const vRef = v2 === Infinity ? Math.sqrt(BASE_GRIP * rMin) : Math.sqrt(v2);
    let severity = 5;
    for (let q = 0; q < SEVERITY_VREF.length; q++) {
      if (vRef >= SEVERITY_VREF[q]) { severity = q + 1; break; }
    }
    const pieces = [];
    for (let k = i; k <= j; k++) pieces.push(k);
    corners.push({ id: corners.length, s0, s1, dir, angle, rMin, bank, vRef, severity, sApex, pieces });
    i = j + 1;
  }
  return corners;
}

/**
 * Hazard markers for HUD signage and AI (01 §4.2, §4.3, §9.7):
 *  - `crest`: kVert < −0.004 overlapping |kPhys| > 0.01 (runs of at least 2 samples; gaps under 3 m merged);
 *  - `slick`: one per slick feature, with its lane (`inPinch: true` when it is part of a pinch);
 *  - `pinch`: on 3- and 4-lane tracks, at least 20 m where every lane but one is slick; `lane` is the clean lane.
 * @param {object} track partly built Track
 * @returns {{ type: string, s0: number, s1: number, lane?: number, inPinch?: boolean }[]}
 */
export function findHazards(track) {
  const { N, ds, kPhys, kVert, lanes, surf, features } = track;
  const out = [];
  // Crests.
  let start = -1;
  let last = -1;
  const flush = () => {
    if (start >= 0 && last - start >= 1) out.push({ type: 'crest', s0: start * ds, s1: (last + 1) * ds });
    start = -1;
  };
  for (let i = 0; i < N; i++) {
    if (kVert[i] < CREST_KV && Math.abs(kPhys[i]) > CREST_KPHYS) {
      if (start >= 0 && i - last > 3) flush();
      if (start < 0) start = i;
      last = i;
    }
  }
  flush();
  // Pinches.
  const pinches = [];
  if (lanes >= 3) {
    let p0 = -1;
    let clean = -1;
    for (let i = 0; i <= N; i++) {
      let count = 0;
      let free = -1;
      if (i < N) {
        for (let l = 0; l < lanes; l++) { if (surf[l][i] < 1) count++; else free = l; }
      }
      const on = i < N && count === lanes - 1;
      if (on && p0 >= 0 && free !== clean) {
        if ((i - p0) * ds >= 20) pinches.push({ type: 'pinch', s0: p0 * ds, s1: i * ds, lane: clean });
        p0 = i;
        clean = free;
      } else if (on && p0 < 0) {
        p0 = i;
        clean = free;
      } else if (!on && p0 >= 0) {
        if ((i - p0) * ds >= 20) pinches.push({ type: 'pinch', s0: p0 * ds, s1: i * ds, lane: clean });
        p0 = -1;
      }
    }
  }
  // Slicks.
  for (const f of features) {
    if (f.type !== 'slick') continue;
    const h = { type: 'slick', s0: f.s0, s1: f.s1, lane: f.lane };
    for (const p of pinches) if (f.s0 < p.s1 && f.s1 > p.s0) h.inPinch = true;
    out.push(h);
  }
  for (const p of pinches) out.push(p);
  out.sort((a, b) => a.s0 - b.s0);
  return out;
}

/**
 * Smallest cyclic interval of sample indices that contains a set.
 * @param {number[]} idx sample indices (unsorted, may repeat)
 * @param {number} N samples per lap
 * @returns {number[]} [first, last]; first > last means the interval wraps across the start line
 */
function cyclicHull(idx, N) {
  const a = Array.from(new Set(idx)).sort((p, q) => p - q);
  if (a.length === 1) return [a[0], a[0]];
  let best = a[0] + N - a[a.length - 1];
  let at = 0;
  for (let i = 1; i < a.length; i++) {
    const gap = a[i] - a[i - 1];
    if (gap > best) { best = gap; at = i; }
  }
  return [a[at], a[(at + a.length - 1) % a.length]];
}

/**
 * Group sample pairs into connected clusters: pairs (i, j) and (i′, j′) touch when both indices differ by at
 * most one sample (cyclically).
 * @param {number[][]} pairs [i, j] with i < j
 * @param {number} N samples per lap
 * @returns {number[][][]} clusters of pairs, in order of first appearance
 */
function clusterPairs(pairs, N) {
  const index = new Map();
  pairs.forEach((p, k) => index.set(p[0] * N + p[1], k));
  const parent = pairs.map((_, k) => k);
  const find = (k) => {
    while (parent[k] !== k) { parent[k] = parent[parent[k]]; k = parent[k]; }
    return k;
  };
  for (let k = 0; k < pairs.length; k++) {
    const [i, j] = pairs[k];
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        if (di === 0 && dj === 0) continue;
        let a = (i + di + N) % N;
        let b = (j + dj + N) % N;
        if (a > b) { const t = a; a = b; b = t; }
        const o = index.get(a * N + b);
        if (o !== undefined) {
          const ra = find(k);
          const rb = find(o);
          if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
        }
      }
    }
  }
  const groups = new Map();
  for (let k = 0; k < pairs.length; k++) {
    const r = find(k);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(pairs[k]);
  }
  return Array.from(groups.values());
}

/**
 * Self-clearance scan of 01 §9.5. For every pair of samples at least CLEAR_MIN_SEP apart along the track whose
 * plan distance is under deck width + CLEAR_MARGIN: with at least BRIDGE_MIN_CLEAR of height between them the
 * pair belongs to an overlap region (a bridge or stacked deck), otherwise it is a V8 violation.
 *
 * @param {object} track partly built Track (x, y, z tables)
 * @returns {{
 *   bridges: { upper: number[], lower: number[], clearance: number, sUpper: number, sLower: number }[],
 *   violations: { sA: number, sB: number, dist: number, dz: number, count: number }[]
 * }} bridge ranges are [s0, s1] station pairs (s0 > s1 if a range wraps the line); `sUpper` / `sLower` are the
 *   stations of closest approach in plan. Violations are one entry per cluster (its closest pair).
 */
export function findOverlaps(track) {
  const { x, y, z, N, ds, L, deckHalf } = track;
  const thr = 2 * deckHalf + CLEAR_MARGIN;
  const thr2 = thr * thr;
  const cells = new Map();
  const keyOf = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);
  for (let i = 0; i < N; i++) {
    const k = keyOf(Math.floor(x[i] / thr), Math.floor(y[i] / thr));
    const list = cells.get(k);
    if (list) list.push(i); else cells.set(k, [i]);
  }
  const good = [];
  const bad = [];
  for (let i = 0; i < N; i++) {
    const cx = Math.floor(x[i] / thr);
    const cy = Math.floor(y[i] / thr);
    for (let ax = -1; ax <= 1; ax++) {
      for (let ay = -1; ay <= 1; ay++) {
        const list = cells.get(keyOf(cx + ax, cy + ay));
        if (!list) continue;
        for (let q = 0; q < list.length; q++) {
          const j = list[q];
          if (j <= i) continue;
          let sep = (j - i) * ds;
          if (sep > 0.5 * L) sep = L - sep;
          if (sep < CLEAR_MIN_SEP) continue;
          const dx = x[i] - x[j];
          const dy = y[i] - y[j];
          if (dx * dx + dy * dy >= thr2) continue;
          if (Math.abs(z[i] - z[j]) >= BRIDGE_MIN_CLEAR - 1e-9) good.push([i, j]); else bad.push([i, j]);
        }
      }
    }
  }
  const d2 = (p) => {
    const dx = x[p[0]] - x[p[1]];
    const dy = y[p[0]] - y[p[1]];
    return dx * dx + dy * dy;
  };
  const bridges = clusterPairs(good, N).map((pairs) => {
    const up = [];
    const low = [];
    let clearance = Infinity;
    let best = pairs[0];
    let bestD = Infinity;
    for (const p of pairs) {
      const hi = z[p[0]] > z[p[1]] ? p[0] : p[1];
      const lo = hi === p[0] ? p[1] : p[0];
      up.push(hi);
      low.push(lo);
      const dz = Math.abs(z[p[0]] - z[p[1]]);
      if (dz < clearance) clearance = dz;
      const d = d2(p);
      if (d < bestD) { bestD = d; best = p; }
    }
    const hu = cyclicHull(up, N);
    const hl = cyclicHull(low, N);
    const bu = z[best[0]] > z[best[1]] ? best[0] : best[1];
    const bl = bu === best[0] ? best[1] : best[0];
    return {
      upper: [hu[0] * ds, hu[1] * ds],
      lower: [hl[0] * ds, hl[1] * ds],
      clearance,
      sUpper: bu * ds,
      sLower: bl * ds,
    };
  }).sort((a, b) => a.upper[0] - b.upper[0]);
  const violations = clusterPairs(bad, N).map((pairs) => {
    let best = pairs[0];
    let bestD = Infinity;
    for (const p of pairs) {
      const d = d2(p);
      if (d < bestD) { bestD = d; best = p; }
    }
    return {
      sA: best[0] * ds,
      sB: best[1] * ds,
      dist: Math.sqrt(bestD),
      dz: Math.abs(z[best[0]] - z[best[1]]),
      count: pairs.length,
    };
  });
  return { bridges, violations };
}
