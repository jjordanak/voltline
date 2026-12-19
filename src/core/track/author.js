// Voltline — authoring helper for hand-built layouts.
//
// A layout is drawn as a closed polygon of waypoints with a corner radius at every vertex. Rounding a vertex
// replaces "t metres in, turn, t metres out" by an arc with the same end points and headings, so the result
// always closes; no hand arithmetic. The polygon may cross itself (bridges) and a vertex may carry extra full
// turns (a helix). Output is an ordinary piece list of the two piece types of 01 §9.1 plus a name → piece
// index map for placing features, zones and elevation keys.

import { datan2, dtanDeg, dsinDeg, dhypot, RAD2DEG } from '../math.js';

/**
 * @typedef {object} Waypoint
 * @property {number} x
 * @property {number} y
 * @property {number} r corner radius, metres
 * @property {string} [id] name for the index map (defaults to the vertex number)
 * @property {number} [bank] bank of the corner, degrees
 * @property {number} [turns] extra full turns in the direction of the corner (1 turns a 180° corner into 540°)
 */

/**
 * Compile a closed polygon of waypoints to track pieces.
 *
 * Driving order is the order of `points`. The start/finish line sits on the edge that LEAVES the vertex named
 * by `start` (default: the last vertex), `grid` metres after that vertex's corner ends. Piece 0 is the rest of
 * that straight; the last piece is the grid.
 *
 * Two 90° vertices exactly 2r apart become one 180° hairpin (equal-radius, equal-bank neighbours with no
 * straight between them are merged, up to 270° per piece).
 *
 * @param {object} spec
 * @param {Waypoint[]} spec.points
 * @param {string|number} [spec.start] id or index of the vertex before the start straight
 * @param {number} [spec.grid] grid length, metres (default 50)
 * @param {Object<string, {at: number, r?: number, a?: number, side?: number}>} [spec.chicanes] bus-stop
 *   chicanes keyed by the id of the vertex whose leaving straight they sit on: `at` metres of straight first,
 *   then four arcs of radius `r` (20) and angle `a` (30°), bulging left for `side` +1 (default) or right for −1
 * @returns {{ pieces: object[], c: Object<string, number>, s: Object<string, number>, s2: Object<string, number>,
 *   ch: Object<string, number>, len: (i: number) => number }}
 *   `c[id]` first curve piece of that vertex, `s[id]` straight piece leaving it (first part if it has a
 *   chicane; for the start vertex: the grid piece, with `s.start` = 0 for the head), `s2[id]` straight after
 *   the chicane, `ch[id]` first chicane arc, `len(i)` centreline length of piece i
 */
export function waypointPieces(spec) {
  const pts = spec.points;
  const n = pts.length;
  const grid = spec.grid === undefined ? 50 : spec.grid;
  const chicanes = spec.chicanes || {};
  if (n < 3) throw new Error('waypointPieces: need at least 3 points');
  const idOf = (i) => (pts[i].id !== undefined ? String(pts[i].id) : String(i));
  let startV = n - 1;
  if (spec.start !== undefined) {
    startV = typeof spec.start === 'number' ? spec.start : pts.findIndex((p) => p.id === spec.start);
    if (startV < 0 || startV >= n) throw new Error(`waypointPieces: unknown start vertex "${spec.start}"`);
  }
  // Edge i runs from point i to point i + 1.
  const elen = [];
  const ehead = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = dhypot(dx, dy);
    if (!(l > 1e-9)) throw new Error(`waypointPieces: points ${idOf(i)} and ${idOf((i + 1) % n)} coincide`);
    elen.push(l);
    ehead.push(datan2(dy, dx) * RAD2DEG);
  }
  // Turn at vertex i: from edge i − 1 to edge i.
  const turn = [];
  const tan = [];
  for (let i = 0; i < n; i++) {
    let a = ehead[i] - ehead[(i + n - 1) % n];
    while (a > 180) a -= 360;
    while (a <= -180) a += 360;
    const snapped = Math.round(a);
    if (Math.abs(a - snapped) < 1e-7) a = snapped;
    if (Math.abs(a) < 1e-9) throw new Error(`waypointPieces: vertex ${idOf(i)} does not turn; remove it`);
    if (Math.abs(a) > 179.5) throw new Error(`waypointPieces: vertex ${idOf(i)} reverses direction; use two 90° vertices 2r apart for a hairpin`);
    turn.push(a);
    const aa = Math.abs(a);
    tan.push(aa === 90 ? pts[i].r : pts[i].r * dtanDeg(aa / 2));
  }
  const straightLen = (i) => elen[i] - tan[i] - tan[(i + 1) % n];
  const pieces = [];
  const out = { pieces, c: {}, s: {}, s2: {}, ch: {} };
  // Consecutive curves of equal radius, bank and direction with no straight between them are one group;
  // a group is emitted as equal parts of at most 270° (01 §9.1 caps a piece at 270°).
  let pend = null;
  const flush = () => {
    if (!pend) return;
    const parts = Math.ceil(Math.abs(pend.a) / 270 - 1e-9);
    for (const id of pend.ids) out.c[id] = pieces.length;
    for (let k = 0; k < parts; k++) {
      const piece = { t: 'C', r: pend.r, a: pend.a / parts };
      if (pend.bank) piece.bank = pend.bank;
      pieces.push(piece);
    }
    pend = null;
  };
  const addCurve = (i) => {
    const p = pts[i];
    const sg = turn[i] > 0 ? 1 : -1;
    const a = turn[i] + sg * 360 * (p.turns || 0);
    const bank = p.bank || 0;
    if (pend && pend.r === p.r && pend.bank === bank && (pend.a > 0) === (a > 0)) {
      pend.a += a;
      pend.ids.push(idOf(i));
      return;
    }
    flush();
    pend = { r: p.r, bank, a, ids: [idOf(i)] };
  };
  const addStraight = (i, len) => {
    flush();
    const id = idOf(i);
    const ch = chicanes[id];
    if (!ch) {
      out.s[id] = pieces.length;
      pieces.push({ t: 'S', len });
      return;
    }
    const r = ch.r || 20;
    const a = ch.a || 30;
    const side = ch.side === -1 ? -1 : 1;
    const rest = len - ch.at - 4 * r * dsinDeg(a);
    if (ch.at < 5 || rest < 5) throw new Error(`waypointPieces: chicane after ${id} does not fit (straight ${len.toFixed(1)} m)`);
    out.s[id] = pieces.length;
    pieces.push({ t: 'S', len: ch.at });
    out.ch[id] = pieces.length;
    pieces.push({ t: 'C', r, a: side * a }, { t: 'C', r, a: -side * a }, { t: 'C', r, a: -side * a }, { t: 'C', r, a: side * a });
    out.s2[id] = pieces.length;
    pieces.push({ t: 'S', len: rest });
  };
  // Start straight: head first, grid last.
  const startLen = straightLen(startV);
  if (chicanes[idOf(startV)]) throw new Error('waypointPieces: no chicane on the start straight');
  if (startLen - grid < 5) throw new Error(`waypointPieces: start straight is ${startLen.toFixed(1)} m; needs grid + 5 m`);
  out.s.start = 0;
  pieces.push({ t: 'S', len: startLen - grid });
  for (let k = 1; k <= n; k++) {
    const i = (startV + k) % n;
    addCurve(i);
    if (i === startV) break;
    const len = straightLen(i);
    if (len < -1e-6) {
      throw new Error(`waypointPieces: corners ${idOf(i)} and ${idOf((i + 1) % n)} overlap by ${(-len).toFixed(2)} m (edge ${elen[i].toFixed(2)} m, tangents ${tan[i].toFixed(2)} + ${tan[(i + 1) % n].toFixed(2)} m)`);
    }
    if (len > 1e-6) addStraight(i, len);
  }
  flush();
  out.s[idOf(startV)] = pieces.length;
  pieces.push({ t: 'S', len: grid });
  /**
   * Centreline length of piece i.
   * @param {number} i piece index
   * @returns {number}
   */
  out.len = (i) => (pieces[i].t === 'S' ? pieces[i].len : pieces[i].r * Math.abs(pieces[i].a) * 0.017453292519943295);
  return out;
}

/**
 * Shorthand for a straight piece.
 * @param {number|string} len metres, or "auto"
 * @returns {{t: string, len: number|string}}
 */
export function S(len) {
  return { t: 'S', len };
}

/**
 * Shorthand for a curve piece.
 * @param {number} r centreline radius, metres
 * @param {number} a signed angle in degrees, + = left
 * @param {number} [bank] degrees, positive toward the inside
 * @returns {{t: string, r: number, a: number, bank?: number}}
 */
export function C(r, a, bank) {
  return bank ? { t: 'C', r, a, bank } : { t: 'C', r, a };
}

/**
 * The four arcs of a bus-stop chicane (01 §9.1): forward 4r·sin a, sideways 0.
 * @param {number} [side] +1 bulges left, −1 right
 * @param {number} [r] radius (default 20)
 * @param {number} [a] angle per arc in degrees (default 30)
 * @returns {object[]}
 */
export function busStop(side = 1, r = 20, a = 30) {
  return [C(r, side * a), C(r, -side * a), C(r, -side * a), C(r, side * a)];
}
