// Voltline — the compile-time checks V1 … V9 of 01-gameplay.md §9.10.

import {
  PIECE_S_MIN, PIECE_S_MAX, PIECE_R_MIN, PIECE_R_MIN_4LANE, PIECE_R_MAX, PIECE_A_MIN, PIECE_A_MAX, PIECE_ARC_MIN,
  BANK_MIN_DEG, BANK_MAX_DEG, BANK_R_MIN, OFF_CAMBER_MIN_DIFFICULTY, CLOSE_TOL, GRID_PIECE_MIN,
  TRACK_LEN_MIN, TRACK_LEN_MAX, TRACK_GRIP_MIN, TRACK_GRIP_MAX, ZONE_MIN,
  SLICK_LEN_MIN, SLICK_LEN_MAX, SLICK_AFTER_LINE, STRIP_LEN_MIN, STRIP_LEN_MAX, STRIP_TOTAL_MAX,
  GRADE_MAX, KV_MIN, KV_MAX, BRIDGE_MIN_CLEAR, BRIDGE_BANK_MAX_DEG, CLEAR_MARGIN,
} from '../constants.js';
import { dtanDeg } from '../math.js';

const EPS = 1e-6;

/**
 * Format a number for an error message.
 * @param {number} v
 * @param {number} [digits]
 * @returns {string}
 */
function f(v, digits = 2) {
  return v.toFixed(digits);
}

/**
 * Call `fn(i)` for every table cell of a station range (wrapping ranges allowed).
 * @param {object} track
 * @param {number} s0
 * @param {number} s1
 * @param {(i: number) => void} fn
 */
function eachCell(track, s0, s1, fn) {
  const { N, ds } = track;
  const a = Math.max(0, Math.ceil(s0 / ds - 0.5));
  const b = Math.min(N, Math.ceil(s1 / ds - 0.5));
  if (s0 <= s1) {
    for (let i = a; i < b; i++) fn(i);
  } else {
    for (let i = a; i < N; i++) fn(i);
    for (let i = 0; i < b; i++) fn(i);
  }
}

/**
 * Run every check of 01 §9.10 on a compiled track.
 * @param {object} track compiled Track
 * @param {{ walk: object, runs: object[], elev: object, violations: object[], explicitZones: boolean }} info
 *   by-products of the compiler: the piece walk (closure), straight runs (zone rules), elevation extremes,
 *   clearance violations
 * @returns {{ code: string, msg: string }[]} empty when the track is valid
 */
export function validateTrack(track, info) {
  const errs = [];
  const err = (code, msg) => errs.push({ code, msg });
  const P = track.pieces;
  const { L, N, ds, lanes } = track;

  // V1 — piece limits.
  const rMin = lanes === 4 ? PIECE_R_MIN_4LANE : PIECE_R_MIN;
  P.forEach((p, i) => {
    if (p.t === 'S') {
      if (p.len < PIECE_S_MIN - EPS || p.len > PIECE_S_MAX + EPS) err('V1', `piece ${i}: straight of ${f(p.len)} m is outside ${PIECE_S_MIN} … ${PIECE_S_MAX} m`);
      return;
    }
    if (p.r < rMin - EPS || p.r > PIECE_R_MAX + EPS) err('V1', `piece ${i}: radius ${p.r} m is outside ${rMin} … ${PIECE_R_MAX} m for ${lanes} lanes`);
    const aa = Math.abs(p.a);
    if (aa < PIECE_A_MIN - EPS || aa > PIECE_A_MAX + EPS) err('V1', `piece ${i}: angle ${f(p.a)}° is outside ±${PIECE_A_MIN} … ±${PIECE_A_MAX}°`);
    if (p.len < PIECE_ARC_MIN - EPS) err('V1', `piece ${i}: arc of ${f(p.len)} m is shorter than ${PIECE_ARC_MIN} m`);
    if (p.bank !== 0) {
      if (p.bank < BANK_MIN_DEG || p.bank > BANK_MAX_DEG) err('V1', `piece ${i}: bank ${p.bank}° is outside ${BANK_MIN_DEG} … ${BANK_MAX_DEG}°`);
      if (p.r < BANK_R_MIN) err('V1', `piece ${i}: bank is only allowed on r ≥ ${BANK_R_MIN} m (r = ${p.r})`);
      if (p.bank < 0 && track.difficulty < OFF_CAMBER_MIN_DIFFICULTY) err('V1', `piece ${i}: off-camber bank needs difficulty ≥ ${OFF_CAMBER_MIN_DIFFICULTY}`);
    }
  });
  if (!(track.trackGrip >= TRACK_GRIP_MIN && track.trackGrip <= TRACK_GRIP_MAX)) err('V1', `trackGrip ${track.trackGrip} is outside ${TRACK_GRIP_MIN} … ${TRACK_GRIP_MAX}`);
  if (!(track.difficulty >= 1 && track.difficulty <= 5)) err('V1', `difficulty ${track.difficulty} is outside 1 … 5`);

  // V2 — closure.
  const w = info.walk;
  const gap = Math.sqrt(w.endX * w.endX + w.endY * w.endY);
  if (!(gap <= CLOSE_TOL)) err('V2', `loop does not close: end point is (${f(w.endX, 3)}, ${f(w.endY, 3)}), ${f(gap, 3)} m from the start`);
  const turns = w.sumA / 360;
  if (Math.abs(turns - Math.round(turns)) > 1e-7) err('V2', `Σa = ${f(w.sumA, 4)}° is not a multiple of 360°`);

  // V3 — start straight and grid.
  if (P[0].t !== 'S') err('V3', 'piece 0 must be a straight (it starts at the start/finish line)');
  const lastP = P[P.length - 1];
  if (lastP.t !== 'S' || lastP.len < GRID_PIECE_MIN - EPS) err('V3', `the last piece must be a straight of at least ${GRID_PIECE_MIN} m (the grid)`);

  // V4 — total length.
  if (L < TRACK_LEN_MIN || L > TRACK_LEN_MAX) err('V4', `track length ${f(L, 1)} m is outside ${TRACK_LEN_MIN} … ${TRACK_LEN_MAX} m`);

  // V5 — zones.
  track.zones.forEach((z, i) => {
    const run = info.runs.find((r) => z.s0 >= r.s0 - EPS && z.s1 <= r.s1 + EPS);
    if (!run) { err('V5', `zone ${i} [${f(z.s0, 1)}, ${f(z.s1, 1)}] is not inside one straight run before the grid`); return; }
    if (z.s0 < run.lo - EPS) err('V5', `zone ${i} starts ${f(z.s0 - run.s0, 1)} m into its straight; needs ≥ ${f(run.lo - run.s0, 0)} m`);
    if (z.s1 > run.hi + EPS) err('V5', `zone ${i} ends ${f(run.s1 - z.s1, 1)} m before the next curve; needs ≥ ${f(run.s1 - run.hi, 0)} m`);
    if (z.s1 - z.s0 < ZONE_MIN - EPS) err('V5', `zone ${i} is ${f(z.s1 - z.s0, 1)} m long; needs ≥ ${ZONE_MIN} m`);
  });
  for (let i = 1; i < track.zones.length; i++) {
    if (track.zones[i].s0 < track.zones[i - 1].s1 - EPS) err('V5', `zones ${i - 1} and ${i} overlap`);
  }
  if (track.zones.length < 2) err('V5', `track has ${track.zones.length} lane-change zone(s); needs at least 2 (a straight needs ≥ 65 m to hold one, 75 m after the line)`);

  // V6 — features.
  let stripTotal = 0;
  track.features.forEach((ft, i) => {
    const len = ft.s1 - ft.s0;
    const tag = `feature ${i} (${ft.type} at ${f(ft.s0, 1)} … ${f(ft.s1, 1)})`;
    if (ft.s0 < -EPS || ft.s1 > L + EPS) { err('V6', `${tag} crosses the start line`); return; }
    if (ft.type === 'tunnel') return;
    if (!Number.isInteger(ft.lane) || ft.lane < 0 || ft.lane >= lanes) { err('V6', `${tag}: lane ${ft.lane} does not exist`); return; }
    if (ft.type === 'slick') {
      if (len < SLICK_LEN_MIN - EPS || len > SLICK_LEN_MAX + EPS) err('V6', `${tag}: slick length ${f(len, 1)} m is outside ${SLICK_LEN_MIN} … ${SLICK_LEN_MAX} m`);
      if (ft.s0 < SLICK_AFTER_LINE - EPS) err('V6', `${tag}: slick within ${SLICK_AFTER_LINE} m after the start line`);
    } else {
      if (len < STRIP_LEN_MIN - EPS || len > STRIP_LEN_MAX + EPS) err('V6', `${tag}: strip length ${f(len, 1)} m is outside ${STRIP_LEN_MIN} … ${STRIP_LEN_MAX} m`);
      stripTotal += len;
    }
  });
  if (stripTotal > STRIP_TOTAL_MAX + EPS) err('V6', `charge strips total ${f(stripTotal, 1)} m; the limit is ${STRIP_TOTAL_MAX} m`);
  let allSlick = -1;
  let slickOnStrip = -1;
  for (let i = 0; i < N; i++) {
    let c = 0;
    for (let l = 0; l < lanes; l++) {
      if (track.surf[l][i] < 1) {
        c++;
        if (track.strip[l][i] && slickOnStrip < 0) slickOnStrip = i;
      }
    }
    if (c === lanes && allSlick < 0) allSlick = i;
  }
  if (allSlick >= 0) err('V6', `every lane is slick at station ${f(allSlick * ds, 0)}; one lane must stay clean`);
  if (slickOnStrip >= 0) err('V6', `a slick patch overlaps a charge strip in the same lane at station ${f(slickOnStrip * ds, 0)}`);
  for (const c of track.corners) {
    for (let l = 0; l < lanes; l++) {
      let count = 0;
      for (const ft of track.features) if (ft.type === 'slick' && ft.lane === l && ft.s0 < c.s1 && ft.s1 > c.s0) count++;
      if (count > 1) err('V6', `corner ${c.id} has ${count} slick patches in lane ${l}; at most one per lane per corner`);
    }
  }

  // V7 — elevation.
  const e = info.elev;
  if (e.duplicate >= 0) err('V7', `two elevation keys share station ${f(e.duplicate, 2)}`);
  if (e.maxGrade > GRADE_MAX + 1e-9) err('V7', `grade reaches ${f(e.maxGrade * 100, 1)} %; the limit is ${GRADE_MAX * 100} %`);
  if (e.minKv < KV_MIN - 1e-9) err('V7', `crest curvature reaches ${f(e.minKv, 4)} 1/m; the limit is ${KV_MIN}`);
  if (e.maxKv > KV_MAX + 1e-9) err('V7', `dip curvature reaches ${f(e.maxKv, 4)} 1/m; the limit is ${KV_MAX}`);

  // V8 — self-clearance.
  const need = 2 * track.deckHalf + CLEAR_MARGIN;
  for (const v of info.violations) {
    err('V8', `stations ${f(v.sA, 0)} and ${f(v.sB, 0)} are ${f(v.dist, 1)} m apart in plan with ${f(v.dz, 2)} m of height between them `
      + `(need ≥ ${f(need, 0)} m in plan or ≥ ${BRIDGE_MIN_CLEAR} m in height; ${v.count} sample pairs in this cluster)`);
  }

  // V9 — bank inside overlap regions and zones.
  const tanMax = dtanDeg(BRIDGE_BANK_MAX_DEG) + 1e-9;
  track.bridges.forEach((b, bi) => {
    let worst = 0;
    const scan = (i) => { const t = Math.abs(track.tanBank[i]); if (t > worst) worst = t; };
    eachCell(track, b.upper[0], b.upper[1], scan);
    eachCell(track, b.lower[0], b.lower[1], scan);
    if (worst > tanMax) err('V9', `bank exceeds ${BRIDGE_BANK_MAX_DEG}° inside overlap region ${bi} (tan = ${f(worst, 3)})`);
  });
  track.zones.forEach((zn, zi) => {
    let banked = false;
    let curved = false;
    eachCell(track, zn.s0, zn.s1, (i) => {
      if (Math.abs(track.tanBank[i]) > 1e-9) banked = true;
      if (track.kGeom[i] !== 0) curved = true;
    });
    if (banked) err('V9', `zone ${zi} [${f(zn.s0, 1)}, ${f(zn.s1, 1)}] is banked`);
    if (curved) err('V5', `zone ${zi} [${f(zn.s0, 1)}, ${f(zn.s1, 1)}] is not straight`);
  });

  return errs;
}
