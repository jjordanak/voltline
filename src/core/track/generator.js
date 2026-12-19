// Voltline — procedural track generator (01-gameplay.md §12).
//
// A closed path is grown on a 30 m square lattice, then every lattice corner is rounded. The path is closed
// before and after every operation and no lattice node is used twice (except the crossing X of a figure-8,
// where the second pass is a bridge), so the result closes and keeps its clearance by construction: no search,
// no retry. Every random draw comes from one mulberry32 stream in a fixed order and every decision is made on
// integers, so the same inputs give the same TrackDef on every device.
//
// Where this file departs from the text of §12 (all in docs/status/track.md):
//  - a run that holds BRIDGE edges gets no chicane, and its end corners keep their tangent points at least
//    25 m from X, so the overlap region is straight and unbanked (V9);
//  - a straight longer than the 400 m piece limit is emitted as two equal straight pieces;
//  - a charge strip on a corner shorter than 30 m is widened symmetrically to 30 m (V6 needs 30–60 m);
//  - a slick that would overlap a strip in the same lane, or be the second one in a lane of one corner, is
//    skipped (V6).

import {
  GEN_LATTICE, PIECE_S_MAX, STRIP_LEN_MIN, STRIP_LEN_MAX, SLICK_LEN_MIN, SLICK_LEN_MAX,
} from '../constants.js';
import { mulberry32 } from '../prng.js';
import { clamp, SQRT2 } from '../math.js';
import { walkPieces } from './resolve.js';

/** Raised whenever the same inputs would produce a different TrackDef. */
export const GENERATOR_VERSION = 1;

const U = GEN_LATTICE;
const R_TRY = [60, 45, 30, 24, 20, 18, 15, 12];
const BANKS = [10, 15, 20, 25];
const START = 1;
const ZONE2 = 2;
const BRIDGE = 3;
const GRID_LEN = 50;
const BRIDGE_KEEP = 25;

const W_T1 = [[15, 2], [18, 2], [24, 3], [30, 3], [45, 2]];
const W_T2 = [[15, 3], [18, 2], [24, 3], [30, 3], [45, 2]];
const W_T3 = [[12, 1], [15, 3], [18, 2], [24, 3], [30, 3], [45, 2]];
const W_T4 = [[12, 1], [15, 3], [18, 2], [24, 3], [30, 2], [45, 2], [60, 1]];
const W_T5 = [[12, 2], [15, 3], [18, 2], [24, 2], [30, 2], [45, 2], [60, 1]];
const W_T7 = [[12, 3], [15, 3], [18, 2], [24, 2], [30, 2], [45, 2], [60, 2]];
const W_T9 = [[12, 4], [15, 3], [18, 2], [24, 2], [30, 2], [45, 2], [60, 2]];

/**
 * Tier table of 01 §12.3 (index = tier, 1 … 10).
 * @type {({ lanes: number[], bridge: number, radii: number[][], chicane: number, chamfer: number, hills: number,
 *   bank: number, strips: number, slicks: number } | null)[]}
 */
export const GENERATOR_TIERS = Object.freeze([
  null,
  { lanes: [3], bridge: 0, radii: W_T1, chicane: 0, chamfer: 0, hills: 0, bank: 0.3, strips: 1, slicks: 0 },
  { lanes: [3], bridge: 0, radii: W_T2, chicane: 0.3, chamfer: 0.1, hills: 0, bank: 0.3, strips: 1, slicks: 0 },
  { lanes: [3, 3, 2], bridge: 0.2, radii: W_T3, chicane: 0.4, chamfer: 0.2, hills: 1, bank: 0.4, strips: 1, slicks: 1 },
  { lanes: [3, 3, 2], bridge: 0.3, radii: W_T4, chicane: 0.5, chamfer: 0.2, hills: 1, bank: 0.4, strips: 2, slicks: 1 },
  { lanes: [3, 3, 4], bridge: 0.35, radii: W_T5, chicane: 0.5, chamfer: 0.3, hills: 1, bank: 0.5, strips: 2, slicks: 1 },
  { lanes: [3, 4, 2], bridge: 0.4, radii: W_T5, chicane: 0.6, chamfer: 0.3, hills: 2, bank: 0.5, strips: 2, slicks: 2 },
  { lanes: [3, 4, 2], bridge: 0.45, radii: W_T7, chicane: 0.6, chamfer: 0.3, hills: 2, bank: 0.5, strips: 2, slicks: 2 },
  { lanes: [3, 4], bridge: 0.5, radii: W_T7, chicane: 0.7, chamfer: 0.4, hills: 2, bank: 0.6, strips: 2, slicks: 2 },
  { lanes: [3, 4], bridge: 0.5, radii: W_T9, chicane: 0.7, chamfer: 0.4, hills: 2, bank: 0.6, strips: 2, slicks: 3 },
  { lanes: [3, 4], bridge: 0.55, radii: W_T9, chicane: 0.8, chamfer: 0.4, hills: 2, bank: 0.6, strips: 2, slicks: 3 },
]);

const nodeKey = (x, y) => (x + 512) * 1024 + (y + 512);

/**
 * Steps 2 and 3: the base lattice path and its growth.
 * @returns {{ px: number[], py: number[], prot: number[], isX: boolean[] }} closed path; prot[i] flags the edge
 *   leaving node i
 */
function growPath(rng, fig8, wx, targetLen) {
  const px = [];
  const py = [];
  const prot = [];
  const isX = [];
  const push = (x, y, p, xNode) => { px.push(x); py.push(y); prot.push(p); isX.push(!!xNode); };
  if (!fig8) {
    const w = Math.min(13, 6 + wx + rng.int(3));
    const h = 3 + rng.int(3);
    for (let x = 0; x < w; x++) push(x, 0, START);
    for (let y = 0; y < h; y++) push(w, y, 0);
    for (let x = w; x > 0; x--) push(x, h, w - x < 4 ? ZONE2 : 0);
    for (let y = h; y > 0; y--) push(0, y, 0);
  } else {
    const ax = Math.floor(wx / 2);
    const a1 = 4 + ax + rng.int(2);
    const b1 = 3 + rng.int(2);
    const a2 = 4 + ax + rng.int(2);
    const b2 = 3 + rng.int(2);
    for (let x = -a2; x < a1; x++) push(x, 0, START, x === 0);
    for (let y = 0; y < b1; y++) push(a1, y, 0);
    for (let x = a1; x > 0; x--) push(x, b1, 0);
    for (let y = b1; y > -b2; y--) push(0, y, y <= 2 && y >= -1 ? BRIDGE : 0, y === 0);
    for (let x = 0; x > -a2; x--) push(x, -b2, -x < 4 ? ZONE2 : 0);
    for (let y = -b2; y < 0; y++) push(-a2, y, 0);
  }
  const occ = new Set();
  for (let i = 0; i < px.length; i++) occ.add(nodeKey(px[i], py[i]));
  let attempts = 0;
  while (px.length * U * 0.93 < targetLen && attempts < 400) {
    attempts++;
    const n = px.length;
    const i = rng.int(n);
    const k = 1 + rng.int(3);
    const m = 1 + rng.int(3);
    const side = rng.next() < 0.5 ? 1 : -1;
    if (i + k > n) continue; // would run through edge 0, which is START and protected
    const i1 = (i + 1) % n;
    const tx = px[i1] - px[i];
    const ty = py[i1] - py[i];
    let ok = true;
    for (let j = 0; j < k && ok; j++) {
      const a = i + j;
      const b = (a + 1) % n;
      if (px[b] - px[a] !== tx || py[b] - py[a] !== ty || prot[a] !== 0) ok = false;
    }
    for (let j = 0; j <= k && ok; j++) if (isX[(i + j) % n]) ok = false;
    if (!ok) continue;
    const nx = side > 0 ? -ty : ty;
    const ny = side > 0 ? tx : -tx;
    const e = (i + k) % n;
    const add = [];
    for (let j = 1; j <= m; j++) add.push([px[i] + j * nx, py[i] + j * ny]);
    for (let j = 1; j <= k; j++) add.push([px[i] + m * nx + j * tx, py[i] + m * ny + j * ty]);
    for (let j = m - 1; j >= 1; j--) add.push([px[e] + j * nx, py[e] + j * ny]);
    for (let j = 0; j < add.length && ok; j++) if (occ.has(nodeKey(add[j][0], add[j][1]))) ok = false;
    if (!ok) continue;
    for (let j = 1; j < k; j++) occ.delete(nodeKey(px[i + j], py[i + j]));
    for (const q of add) occ.add(nodeKey(q[0], q[1]));
    px.splice(i + 1, k - 1, ...add.map((q) => q[0]));
    py.splice(i + 1, k - 1, ...add.map((q) => q[1]));
    prot.splice(i + 1, k - 1, ...add.map(() => 0));
    isX.splice(i + 1, k - 1, ...add.map(() => false));
  }
  return { px, py, prot, isX, occ };
}

/**
 * Generate a TrackDef (01 §12). Deterministic in its arguments.
 * @param {object} spec
 * @param {number} spec.seed unsigned 32-bit seed
 * @param {number} spec.tier complexity 1 … 10
 * @param {number} spec.vTopRef top speed (m/s) of the car the event is built around
 * @param {number} [spec.lanes] lane-count override (2, 3 or 4); skips the lane draw
 * @returns {object} TrackDef with `zones: "auto"` and no venue (the caller sets `venue` and `trackGrip`);
 *   `def.gen` records the inputs and the drawn parameters
 */
export function generateTrackDef({ seed, tier, vTopRef, lanes }) {
  if (!(vTopRef > 0) || !(tier >= 1)) throw new Error('generateTrackDef: needs tier 1…10 and vTopRef > 0');
  const T = clamp(Math.round(tier), 1, 10);
  const cfg = GENERATOR_TIERS[T];
  const seed32 = seed >>> 0;
  const rng = mulberry32(seed32);

  // Step 1 — parameters.
  const lapT = 22 + rng.int(9);
  const nl = lanes === 2 || lanes === 3 || lanes === 4 ? lanes : cfg.lanes[rng.int(cfg.lanes.length)];
  const fig8 = rng.next() < cfg.bridge;
  const mirror = rng.next() < 0.5;
  const targetLen = clamp(Math.round((lapT * (20.5 + 0.185 * vTopRef - 0.2 * (T - 1))) / 10) * 10, 500, 2200);
  const wx = clamp(Math.floor((vTopRef - 40) / 10), 0, 5);

  // Steps 2, 3 — lattice path.
  const { px, py, prot, isX, occ } = growPath(rng, fig8, wx, targetLen);
  const n = px.length;

  // Step 4 — corners and runs.
  const corners = [];
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n;
    const q = (i + 1) % n;
    const ix = px[i] - px[p];
    const iy = py[i] - py[p];
    const ox = px[q] - px[i];
    const oy = py[q] - py[i];
    if (ix === ox && iy === oy) continue;
    corners.push({ node: i, sign: ix * oy - iy * ox > 0 ? 1 : -1, r: 15, chamfer: false, t: 15, bank: 0, inX: px[i] - ix + ox, inY: py[i] - iy + oy });
  }
  const nc = corners.length;
  // run[j] goes from corner j to corner j + 1.
  const runs = corners.map((c, j) => {
    const d = corners[(j + 1) % nc];
    const e = ((d.node - c.node + n - 1) % n) + 1;
    const run = { e, start: false, zone2: false, bridge: false, xFrom: -1 };
    for (let q = 0; q < e; q++) {
      const a = (c.node + q) % n;
      if (prot[a] === START) run.start = true;
      else if (prot[a] === ZONE2) run.zone2 = true;
      else if (prot[a] === BRIDGE) run.bridge = true;
      if (q > 0 && isX[a]) run.xFrom = q;
    }
    return run;
  });
  const startRun = runs.findIndex((r) => r.start);

  // Step 5 — radii.
  const order = rng.shuffle(corners.map((_, j) => j));
  const runOk = (run, tA, tB, tThisIsFirst) => {
    const len = U * run.e - tA - tB;
    if (len !== 0 && len < 10) return false;
    if (run.start && len < 140) return false;
    if (run.zone2 && len < 65) return false;
    if (run.bridge) {
      const tFirst = tThisIsFirst ? tA : tB;
      const tLast = tThisIsFirst ? tB : tA;
      if (U * run.xFrom - tFirst < BRIDGE_KEEP || U * (run.e - run.xFrom) - tLast < BRIDGE_KEEP) return false;
    }
    return true;
  };
  for (const j of order) {
    const c = corners[j];
    const want = rng.weighted(cfg.radii);
    const chamferDraw = rng.next() < cfg.chamfer;
    const prev = runs[(j + nc - 1) % nc];
    const next = runs[j];
    const cPrev = corners[(j + nc - 1) % nc];
    const cNext = corners[(j + 1) % nc];
    const atStart = prev.start || next.start;
    const wantChamfer = chamferDraw && want >= 18 && want <= 30 && !atStart;
    for (const r of R_TRY) {
      if (r > want) continue;
      if (atStart && r > 20) continue;
      if (r > 30 && occ.has(nodeKey(c.inX, c.inY))) continue;
      const chamfer = wantChamfer && r >= 18;
      const t = chamfer ? r + 20 : r;
      if (!runOk(prev, t, cPrev.t, false) || !runOk(next, t, cNext.t, true)) continue;
      c.r = r;
      c.chamfer = chamfer;
      c.t = t;
      break;
    }
  }

  // Step 6 — pieces, walking the corners from the end of the START run.
  const body = [];
  const units = []; // corner units for features: { first, count, r, sign, angle, plain }
  const straights = []; // { piece, len } of non-START straights
  let bridgePiece = -1;
  let bridgeAt = 0;
  let group = 0; // units that the compiler will merge into one corner share a group
  let gap = true;
  const first = (startRun + 1) % nc;
  for (let q = 0; q < nc; q++) {
    const j = (first + q) % nc;
    const c = corners[j];
    const a = 90 * c.sign;
    const prevUnit = units[units.length - 1];
    if (gap || !prevUnit || prevUnit.sign !== c.sign || prevUnit.chamfered || c.chamfer) group++;
    gap = false;
    if (c.chamfer) {
      units.push({ first: body.length, count: 3, r: c.r, sign: c.sign, angle: 90, plain: false, chamfered: true, group });
      body.push({ t: 'C', r: c.r, a: a / 2 }, { t: 'S', len: 20 * SQRT2 }, { t: 'C', r: c.r, a: a / 2 });
    } else {
      let bank = 0;
      if (c.r >= 30 && rng.next() < cfg.bank) bank = BANKS[rng.int(BANKS.length)];
      const last = body[body.length - 1];
      const lastUnit = units[units.length - 1];
      if (last && last.t === 'C' && lastUnit && lastUnit.plain && lastUnit.first + lastUnit.count === body.length
        && last.r === c.r && (last.bank || 0) === bank && (last.a > 0) === (a > 0) && Math.abs(last.a + a) <= 270) {
        last.a += a;
        lastUnit.angle += 90;
      } else {
        units.push({ first: body.length, count: 1, r: c.r, sign: c.sign, angle: 90, plain: true, chamfered: false, group });
        body.push(bank ? { t: 'C', r: c.r, a, bank } : { t: 'C', r: c.r, a });
      }
    }
    if (j === startRun) break; // the straight that follows is the START straight
    const run = runs[j];
    const len = U * run.e - c.t - corners[(j + 1) % nc].t;
    if (len <= 0) continue;
    gap = true;
    if (run.bridge) {
      bridgePiece = body.length;
      bridgeAt = U * run.xFrom - c.t;
    }
    if (len >= 100 && !run.zone2 && !run.bridge && rng.next() < cfg.chicane) {
      const sg = rng.next() < 0.5 ? 1 : -1;
      const lead = 5 * Math.floor((len - 40) / 10);
      straights.push({ piece: body.length, len: lead });
      body.push({ t: 'S', len: lead });
      body.push({ t: 'C', r: 20, a: 30 * sg }, { t: 'C', r: 20, a: -30 * sg }, { t: 'C', r: 20, a: -30 * sg }, { t: 'C', r: 20, a: 30 * sg });
      straights.push({ piece: body.length, len: len - 40 - lead });
      body.push({ t: 'S', len: len - 40 - lead });
    } else if (len > PIECE_S_MAX) {
      // A lattice side can outgrow the 400 m piece limit of 9.1: emit it as two equal straights.
      straights.push({ piece: body.length, len: len / 2 });
      body.push({ t: 'S', len: len / 2 }, { t: 'S', len: len / 2 });
    } else {
      straights.push({ piece: body.length, len });
      body.push({ t: 'S', len });
    }
  }

  // Step 7 — start line: the first 50 m of the START straight (in driving order) are the grid, the last piece.
  const sr = runs[startRun];
  const cA = corners[startRun];
  const startLen = U * sr.e - cA.t - corners[(startRun + 1) % nc].t;
  const headLen = startLen - GRID_LEN;
  const head = headLen > PIECE_S_MAX ? [{ t: 'S', len: headLen / 2 }, { t: 'S', len: headLen / 2 }] : [{ t: 'S', len: headLen }];
  const pieces = [...head, ...body, { t: 'S', len: GRID_LEN }];
  const shift = head.length; // body indices → piece indices
  const walked = walkPieces(pieces);
  const P = walked.pieces;
  const L = walked.L;
  const locate = (s) => {
    let k = 0;
    while (k < P.length - 1 && s >= P[k].s1) k++;
    return { piece: k, at: s - P[k].s0 };
  };

  // Step 8 — bridge.
  const elevation = [];
  const reserved = [[L - 70, L], [0, 70]];
  const addKey = (s, z) => { const q = locate(s); elevation.push({ piece: q.piece, at: q.at, z }); };
  if (fig8) {
    const sU = P[bridgePiece + shift].s0 + bridgeAt;
    const sL = U * sr.xFrom - cA.t - GRID_LEN;
    addKey(sU - 110, 0);
    addKey(sU - 20, 6);
    addKey(sU + 20, 6);
    addKey(sU + 110, 0);
    reserved.push([sU - 125, sU + 125], [sL - 45, sL + 45]);
  }

  // Step 9 — hills.
  for (let q = 0; q < cfg.hills; q++) {
    const h = 2 + rng.int(3);
    const plateau = 20 * rng.int(3);
    const j = rng.int(pieces.length);
    const R = h === 2 ? 35 : (h === 3 ? 45 : 60);
    const a = P[j].s0;
    const b = a + 2 * R + plateau;
    if (b > L - 70) continue;
    let clash = false;
    for (const iv of reserved) if (a - 10 <= iv[1] && b + 10 >= iv[0]) clash = true;
    if (clash) continue;
    addKey(a, 0);
    addKey(a + R, h);
    if (plateau > 0) addKey(a + R + plateau, h);
    addKey(b, 0);
    reserved.push([a, b]);
  }

  // Step 10 — features.
  const features = [];
  const ranges = []; // { type, s0, s1, lane } for overlap tests
  const addFeature = (type, s0, s1, lane) => {
    const q = locate(s0);
    features.push({ type, piece: q.piece, from: q.at, len: s1 - s0, lane });
    ranges.push({ type, s0, s1, lane });
  };
  const unitRange = (u) => [P[u.first + shift].s0, P[u.first + u.count - 1 + shift].s1];
  const stripCands = rng.shuffle(units.filter((u) => u.plain && u.angle >= 90 && u.r <= 24));
  const usedStraights = new Set();
  for (let q = 0; q < cfg.strips; q++) {
    if (q < stripCands.length) {
      const u = stripCands[q];
      u.strip = true;
      let [s0, s1] = unitRange(u);
      const len = s1 - s0;
      const grow = len < STRIP_LEN_MIN ? (STRIP_LEN_MIN - len) / 2 : (len > STRIP_LEN_MAX ? (STRIP_LEN_MAX - len) / 2 : 0);
      s0 -= grow;
      s1 += grow;
      addFeature('charge', s0, s1, u.sign > 0 ? nl - 1 : 0);
    } else {
      let best = -1;
      for (let k = 0; k < straights.length; k++) {
        if (usedStraights.has(k)) continue;
        if (best < 0 || straights[k].len > straights[best].len) best = k;
      }
      if (best < 0) break;
      usedStraights.add(best);
      const s0 = P[straights[best].piece + shift].s0 + 15;
      addFeature('charge', s0, s0 + 40, rng.int(nl));
    }
  }
  const slickCands = rng.shuffle(units.filter((u, k) => u.r >= 15 && k !== 0 && !u.strip));
  let placed = 0;
  const slickAt = new Set(); // one slick per lane per corner (V6)
  for (let q = 0; q < slickCands.length && placed < cfg.slicks; q++) {
    const u = slickCands[q];
    const [c0, c1] = unitRange(u);
    const len = c1 - c0;
    const lane = T <= 5 ? (u.sign > 0 ? 0 : nl - 1) : rng.int(nl);
    const s0 = c0 + 0.2 * len;
    const s1 = s0 + clamp(0.4 * len, SLICK_LEN_MIN, SLICK_LEN_MAX);
    if (ranges.some((f) => f.type === 'charge' && f.lane === lane && f.s0 < s1 && f.s1 > s0)) continue;
    if (slickAt.has(u.group * 8 + lane)) continue;
    slickAt.add(u.group * 8 + lane);
    addFeature('slick', s0, s1, lane);
    placed++;
  }

  // Step 11 — mirror.
  if (mirror) {
    for (const p of pieces) if (p.t === 'C') p.a = -p.a;
    for (const f of features) f.lane = nl - 1 - f.lane;
  }

  return {
    id: `gen_t${T}_${seed32.toString(36)}`,
    name: `Circuit ${seed32.toString(36).toUpperCase()}`,
    lanes: nl,
    trackGrip: 1.0,
    difficulty: clamp(Math.ceil(T / 2), 1, 5),
    pieces,
    elevation,
    zones: 'auto',
    features,
    gen: { version: GENERATOR_VERSION, seed: seed32, tier: T, vTopRef, lanes: nl, fig8, mirror, lapT, targetLen },
  };
}
