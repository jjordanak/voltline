// Voltline — TrackDef → resolved geometry (01-gameplay.md §9.1–9.3, 9.8, 9.9).
// Normalises a TrackDef, solves "auto" straights, walks the pieces to stations and positions, converts
// piece-relative ranges to stations and applies the mirror / reverse variants. No tables here (see compile.js).

import {
  LANE_W, AUTO_MIN_SIN, AUTO_MIN_LEN,
} from '../constants.js';
import { dsinDeg, dcosDeg, DEG2RAD, wrap } from '../math.js';

/**
 * Error thrown by compileTrack. `errors` lists every failed check as `{ code, msg }`
 * (`code` is V0 for a malformed def, V1…V9 for the checks of 01 §9.10).
 */
export class TrackError extends Error {
  /**
   * @param {string} trackId
   * @param {{code: string, msg: string}[]} errors
   */
  constructor(trackId, errors) {
    super(`track "${trackId}" failed validation:\n` + errors.map((e) => `  ${e.code}: ${e.msg}`).join('\n'));
    this.name = 'TrackError';
    this.trackId = trackId;
    this.errors = errors;
  }
}

/**
 * Lateral offset of a lane centre, metres left of the centreline (lane 0 = leftmost).
 * @param {number} lanes lane count
 * @param {number} lane lane index
 * @returns {number}
 */
export function laneOffset(lanes, lane) {
  return ((lanes - 1) / 2 - lane) * LANE_W;
}

/**
 * Check the shape of a TrackDef and fill defaults. Structural problems (V0) throw at once because nothing
 * else can be computed; everything else is reported by the validator after compiling.
 * @param {object} def TrackDef (01 §9.10)
 * @returns {object} normalised shallow copy: `{ id, name, venue, lanes, trackGrip, difficulty, pieces, elevation, zones, features, slot, layout }`
 */
export function normalizeDef(def) {
  const errs = [];
  const id = def && typeof def.id === 'string' ? def.id : '?';
  const bad = (msg) => errs.push({ code: 'V0', msg });
  if (!def || typeof def !== 'object') throw new TrackError(id, [{ code: 'V0', msg: 'TrackDef is not an object' }]);
  if (typeof def.id !== 'string' || !/^[a-z0-9_]+$/.test(def.id)) bad('id must match [a-z0-9_]+');
  if (def.lanes !== 2 && def.lanes !== 3 && def.lanes !== 4) bad(`lanes must be 2, 3 or 4 (got ${def.lanes})`);
  if (!Array.isArray(def.pieces) || def.pieces.length < 3) bad('pieces must be a list of at least 3 pieces');
  const pieces = [];
  let autos = 0;
  if (Array.isArray(def.pieces)) {
    def.pieces.forEach((p, i) => {
      if (!p || (p.t !== 'S' && p.t !== 'C')) { bad(`piece ${i}: t must be "S" or "C"`); return; }
      if (p.t === 'S') {
        if (p.len === 'auto') autos++;
        else if (typeof p.len !== 'number' || !(p.len > 0)) bad(`piece ${i}: straight needs len > 0 or "auto"`);
        pieces.push({ t: 'S', len: p.len });
      } else {
        if (typeof p.r !== 'number' || !(p.r > 0)) bad(`piece ${i}: curve needs r > 0`);
        if (typeof p.a !== 'number' || p.a === 0 || p.a !== p.a) bad(`piece ${i}: curve needs a non-zero angle a`);
        if (p.bank !== undefined && typeof p.bank !== 'number') bad(`piece ${i}: bank must be a number`);
        pieces.push({ t: 'C', r: p.r, a: p.a, bank: p.bank || 0 });
      }
    });
  }
  if (autos !== 0 && autos !== 2) bad(`exactly two straights may be "auto" (found ${autos})`);
  const zones = def.zones === undefined ? 'auto' : def.zones;
  if (zones !== 'auto' && !Array.isArray(zones)) bad('zones must be "auto" or a list of ranges');
  const features = def.features || [];
  if (!Array.isArray(features)) bad('features must be a list');
  const elevation = def.elevation || [];
  if (!Array.isArray(elevation)) bad('elevation must be a list');
  const np = pieces.length;
  const pieceOk = (k) => Number.isInteger(k) && k >= 0 && k < np;
  if (Array.isArray(features)) {
    features.forEach((f, i) => {
      if (!f || (f.type !== 'charge' && f.type !== 'slick' && f.type !== 'tunnel')) bad(`feature ${i}: type must be charge, slick or tunnel`);
      else if (!pieceOk(f.piece) || typeof f.from !== 'number' || typeof f.len !== 'number' || !(f.len > 0)) bad(`feature ${i}: needs piece, from and len > 0`);
    });
  }
  if (Array.isArray(elevation)) {
    elevation.forEach((k, i) => {
      if (!k || !pieceOk(k.piece) || typeof k.at !== 'number' || typeof k.z !== 'number') bad(`elevation key ${i}: needs piece, at and z`);
    });
  }
  if (Array.isArray(zones)) {
    zones.forEach((z, i) => {
      if (!z || !pieceOk(z.piece) || typeof z.from !== 'number' || typeof z.len !== 'number') bad(`zone ${i}: needs piece, from and len`);
    });
  }
  if (errs.length) throw new TrackError(id, errs);
  return {
    id: def.id,
    name: def.name || def.id,
    venue: def.venue || null,
    lanes: def.lanes,
    trackGrip: def.trackGrip === undefined ? 1.0 : def.trackGrip,
    difficulty: def.difficulty === undefined ? 1 : def.difficulty,
    pieces,
    elevation,
    zones,
    features,
    slot: def.slot || null,
    layout: def.layout || 0,
  };
}

/**
 * Solve the two "auto" straights of a piece list (01 §9.3). Headings do not depend on straight lengths, so the
 * two unknown lengths are the solution of a 2 × 2 linear system.
 * @param {object[]} pieces normalised pieces (not modified)
 * @param {string} trackId for error messages
 * @returns {object[]} new piece list with numeric lengths everywhere
 */
export function resolveAuto(pieces, trackId) {
  const idx = [];
  pieces.forEach((p, i) => { if (p.t === 'S' && p.len === 'auto') idx.push(i); });
  if (idx.length === 0) return pieces.map((p) => ({ ...p }));
  let h = 0;
  let sx = 0;
  let sy = 0;
  const heads = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.t === 'S') {
      if (p.len === 'auto') heads.push(h);
      else { sx += p.len * dcosDeg(h); sy += p.len * dsinDeg(h); }
    } else {
      const sg = p.a > 0 ? 1 : -1;
      sx += sg * p.r * (dsinDeg(h + p.a) - dsinDeg(h));
      sy += sg * p.r * (dcosDeg(h) - dcosDeg(h + p.a));
      h += p.a;
    }
  }
  const ca = dcosDeg(heads[0]);
  const sa = dsinDeg(heads[0]);
  const cb = dcosDeg(heads[1]);
  const sb = dsinDeg(heads[1]);
  const det = ca * sb - sa * cb;
  const fail = (msg) => { throw new TrackError(trackId, [{ code: 'V2', msg }]); };
  if (Math.abs(det) < AUTO_MIN_SIN) {
    fail(`auto straights (pieces ${idx[0]} and ${idx[1]}) are too nearly parallel: |sin| = ${Math.abs(det).toFixed(3)}, need ≥ ${AUTO_MIN_SIN}`);
  }
  const la = (-sx * sb + sy * cb) / det;
  const lb = (sx * sa - sy * ca) / det;
  if (!(la >= AUTO_MIN_LEN) || !(lb >= AUTO_MIN_LEN)) {
    fail(`auto straights solve to ${la.toFixed(3)} m (piece ${idx[0]}) and ${lb.toFixed(3)} m (piece ${idx[1]}); both must be ≥ ${AUTO_MIN_LEN} m`);
  }
  const out = pieces.map((p) => ({ ...p }));
  out[idx[0]].len = la;
  out[idx[1]].len = lb;
  return out;
}

/**
 * Walk a piece list from (0, 0) heading 0 and attach stations and end points to every piece.
 * Headings are kept in degrees so that multiples of 90° are exact.
 * @param {object[]} pieces pieces with numeric lengths
 * @returns {{ pieces: object[], L: number, endX: number, endY: number, sumA: number }}
 *   each piece gains `{ index, len, s0, s1, x0, y0, h0, x1, y1, h1 }` (h in degrees, unwrapped)
 */
export function walkPieces(pieces) {
  let x = 0;
  let y = 0;
  let h = 0;
  let s = 0;
  const out = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    const q = { index: i, t: p.t, r: p.r || 0, a: p.a || 0, bank: p.bank || 0, s0: s, x0: x, y0: y, h0: h };
    if (p.t === 'S') {
      q.len = p.len;
      x += p.len * dcosDeg(h);
      y += p.len * dsinDeg(h);
    } else {
      const sg = p.a > 0 ? 1 : -1;
      q.len = p.r * Math.abs(p.a) * DEG2RAD;
      x += sg * p.r * (dsinDeg(h + p.a) - dsinDeg(h));
      y += sg * p.r * (dcosDeg(h) - dcosDeg(h + p.a));
      h += p.a;
    }
    s += q.len;
    q.s1 = s;
    q.x1 = x;
    q.y1 = y;
    q.h1 = h;
    out.push(q);
  }
  return { pieces: out, L: s, endX: x, endY: y, sumA: h };
}

/**
 * Convert the piece-relative ranges of a TrackDef (9.8) to station ranges, using a walked piece list.
 * @param {object} nd normalised def
 * @param {object[]} walked pieces from walkPieces
 * @param {number} L track length
 * @returns {{ keys: {s: number, z: number}[], zones: 'auto' | {s0: number, s1: number}[], features: {type: string, s0: number, s1: number, lane: number}[] }}
 */
export function resolveRanges(nd, walked, L) {
  const keys = nd.elevation.map((k) => ({ s: wrap(walked[k.piece].s0 + k.at, L), z: k.z }));
  const features = nd.features.map((f) => {
    const s0 = walked[f.piece].s0 + f.from;
    return { type: f.type, s0, s1: s0 + f.len, lane: f.type === 'tunnel' ? -1 : f.lane };
  });
  const zones = nd.zones === 'auto' ? 'auto' : nd.zones.map((z) => {
    const s0 = walked[z.piece].s0 + z.from;
    return { s0, s1: s0 + z.len };
  });
  return { keys, zones, features };
}

/**
 * Apply the mirror and reverse variants of 01 §9.9 to resolved geometry.
 *
 * mirror: negate every angle, flip feature lanes.
 * reverse: reverse the piece order, negate every angle, flip feature lanes, map stations, recompute zones.
 *   DEVIATION from 9.9 (see docs/DECISIONS.md): the first and last straight keep their forward LENGTHS
 *   (head stays the head, the grid piece stays the grid length), so the start line moves along the same
 *   physical straight instead of staying put. With the literal rule the old head becomes a zone-less grid and
 *   Sawhorse reversed is left with a single lane-change zone, which fails V5.
 *   Station map: s' = (L − s + A − G) mod L, with A / G the forward lengths of the first / last piece.
 *
 * @param {object[]} pieces pieces with numeric lengths (forward)
 * @param {{ keys: object[], zones: any, features: object[] }} ranges resolved ranges (forward stations)
 * @param {number} L track length
 * @param {number} lanes lane count
 * @param {{ reverse?: boolean, mirror?: boolean }} variant
 * @returns {{ pieces: object[], keys: object[], zones: any, features: object[] }}
 */
export function applyVariant(pieces, ranges, L, lanes, variant) {
  let ps = pieces.map((p) => ({ ...p }));
  let keys = ranges.keys.map((k) => ({ ...k }));
  let features = ranges.features.map((f) => ({ ...f }));
  let zones = ranges.zones === 'auto' ? 'auto' : ranges.zones.map((z) => ({ ...z }));
  const flipLane = (f) => { if (f.lane >= 0) f.lane = lanes - 1 - f.lane; };
  if (variant && variant.mirror) {
    ps.forEach((p) => { if (p.t === 'C') p.a = -p.a; });
    features.forEach(flipLane);
  }
  if (variant && variant.reverse) {
    const A = ps[0].len;
    const Gl = ps[ps.length - 1].len;
    ps.reverse();
    ps.forEach((p) => { if (p.t === 'C') p.a = -p.a; });
    ps[0].len = A;
    ps[ps.length - 1].len = Gl;
    const shift = A - Gl;
    const map = (s) => wrap(L - s + shift, L);
    keys = keys.map((k) => ({ s: map(k.s), z: k.z }));
    features = features.map((f) => {
      const g = { type: f.type, s0: map(f.s1), s1: map(f.s1) + (f.s1 - f.s0), lane: f.lane };
      flipLane(g);
      return g;
    });
    zones = 'auto';
  }
  return { pieces: ps, keys, zones, features };
}
