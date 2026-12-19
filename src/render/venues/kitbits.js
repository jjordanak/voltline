// Voltline render — recipes and placement rules shared by several venues: the neon-tube logo (04 §2.4), hero
// sites inside hairpins (04 §6.2), bounding-box thirds for pools. Pure: builders in, numbers out.

import { SCATTER } from './scatter.js';

/** Glyph polylines of the wordmark (04 §2.4) plus F and A in the same hand, for the jumbotron's FINAL. */
const GLYPHS = Object.freeze({
  V: { w: 0.70, lines: [[[0, 1], [0.35, 0], [0.70, 1]]] },
  O: { w: 0.70, lines: [[[0.15, 0], [0.55, 0], [0.70, 0.15], [0.70, 0.85], [0.55, 1], [0.15, 1], [0, 0.85], [0, 0.15], [0.15, 0]]] },
  L: { w: 0.50, lines: [[[0, 1], [0, 0], [0.50, 0]]] },
  T: { w: 0.60, lines: [[[0, 1], [0.60, 1]], [[0.30, 1], [0.30, 0]]] },
  I: { w: 0.00, lines: [[[0, 1], [0, 0]]] },
  N: { w: 0.60, lines: [[[0, 0], [0, 1], [0.60, 0], [0.60, 1]]] },
  E: { w: 0.50, lines: [[[0.50, 1], [0, 1], [0, 0], [0.50, 0]], [[0, 0.5], [0.40, 0.5]]] },
  F: { w: 0.50, lines: [[[0.50, 1], [0, 1], [0, 0]], [[0, 0.5], [0.40, 0.5]]] },
  A: { w: 0.70, lines: [[[0, 0], [0.35, 1], [0.70, 0]], [[0.16, 0.42], [0.54, 0.42]]] },
});

/** Kerning pairs (cap-height units): the open corner of an L swallows the bar of a T. */
const KERN = Object.freeze({ LT: -0.2 });
const gapBefore = (word, i) => (i ? 0.28 + (KERN[word[i - 1] + word[i]] || 0) : 0);

/**
 * Width of a word in cap-height units (glyph boxes + 0.28 gaps and kerning, before the shear).
 * @param {string} word
 * @returns {number}
 */
export function wordWidth(word) {
  let w = 0;
  for (let i = 0; i < word.length; i++) w += GLYPHS[word[i]].w + gapBefore(word, i);
  return w;
}

/**
 * Draw a word as neon tubes in the builder's local XY plane (x right, y up), sheared 12° like the logo.
 * The word starts at local x = 0, baseline y = 0.
 * @param {object} glow glow builder
 * @param {string} word letters of V O L T I N E F A
 * @param {number} cap cap height in metres
 * @param {number[]|((i: number) => number[])} rgb tube colour, or one per letter index
 * @param {number} [tube] tube radius in metres (default 0.075 × cap, the logo's stroke)
 * @returns {number} the word's width in metres
 */
export function neonWord(glow, word, cap, rgb, tube) {
  const r = tube === undefined ? 0.075 * cap : tube;
  let x = 0;
  for (let i = 0; i < word.length; i++) {
    const gph = GLYPHS[word[i]];
    const colr = typeof rgb === 'function' ? rgb(i) : rgb;
    x += gapBefore(word, i);
    for (const line of gph.lines) {
      glow.tube(line.map(([px, py]) => [(x + px + 0.21 * py) * cap, py * cap, 0]), r, 5, colr);
    }
    x += gph.w;
  }
  return x * cap;
}

/**
 * The compact logo mark (04 §2.4): the V over a short piece of the line with the guide-pin dot. Local XY plane,
 * origin at the bottom-left of the V's box.
 * @param {object} glow glow builder
 * @param {number} cap cap height in metres
 * @param {number[]} volt colour of the V and the dot
 * @param {number[]} arc colour of the line
 */
export function logoMark(glow, cap, volt, arc) {
  const r = 0.075 * cap;
  neonWord(glow, 'V', cap, volt);
  glow.tube([[-0.3 * cap, -0.32 * cap, 0], [0.95 * cap, -0.32 * cap, 0]], r * 0.8, 5, arc);
  glow.push();
  glow.translate(1.1 * cap, -0.32 * cap, 0);
  glow.sphere(0.11 * cap, 8, 5, volt);
  glow.pop();
}

/**
 * Hero sites (04 §6.2): the centre of curvature of every corner of at least `minAngle` degrees whose inside
 * leaves a free circle. Sorted by station.
 * @param {object} sc scatter
 * @param {object} track compiled Track
 * @param {{W: number}} dims
 * @param {number} [minAngle]
 * @returns {Array<{x: number, z: number, r: number, s: number}>} `r` = radius of the free circle
 */
export function heroSites(sc, track, dims, minAngle = 150) {
  const out = [];
  for (const c of track.corners || []) {
    if (Math.abs(c.angle) < minAngle) continue;
    const s = c.sApex === undefined ? (c.s0 + c.s1) / 2 : c.sApex;
    const i = Math.max(0, Math.min(track.N - 1, Math.round(s / track.ds) % track.N));
    const k = track.kGeom[i];
    if (Math.abs(k) < 1e-4) continue;
    const p = sc.beside(s, 1 / k);
    const free = Math.abs(1 / k) - dims.W - SCATTER.PAD - 1;
    if (free < 1.2) continue;
    out.push({ x: p.x, z: p.z, r: free, s });
  }
  return out;
}

/**
 * A site in the line of sight of the start straight: on its axis, beyond the first corner. The chase camera looks
 * straight down the track, so this is where a landmark is seen from the grid and grows on every lap (a landmark
 * beside a straight is outside a portrait view's ±18° until the car is far past it).
 * @param {object} sc scatter
 * @param {object} track compiled Track
 * @param {number} r footprint radius of the landmark
 * @param {number} h its height (camera rule)
 * @param {{ahead?: number, side?: number, maxR?: number, where?: (x: number, z: number) => boolean}} [o] `ahead`:
 *   metres beyond the end of the straight (default 80); `side`: metres off the axis toward the outside of the
 *   first corner, so the start gantry does not hide the landmark from the grid (default 0)
 * @returns {{x: number, z: number, from: {x: number, z: number}, fx: number, fz: number}|null} the site, the end
 *   of the straight it is seen from, and the direction of travel there
 */
export function vistaSite(sc, track, r, h, o = {}) {
  const p0 = track.pieces && track.pieces[0];
  const sEnd = p0 && p0.t === 'S' ? p0.s1 : 40;
  const end = sc.beside(sEnd, 0);
  const ahead = o.ahead === undefined ? 80 : o.ahead;
  // Which way the track turns after the straight: the first sample ahead with real curvature (left = positive).
  let turn = 0;
  for (let u = 2; u < 200 && !turn; u += 4) {
    const k = track.kGeom[Math.round((sEnd + u) / track.ds) % track.N];
    if (Math.abs(k) > 1e-3) turn = k > 0 ? 1 : -1;
  }
  const out = -(turn || 1) * (o.side || 0); // metres to the left of the axis
  const site = sc.findSite(end.x + end.fx * ahead + end.lx * out, end.z + end.fz * ahead + end.lz * out, r, h, { maxR: o.maxR === undefined ? 90 : o.maxR, where: o.where });
  return site ? { x: site.x, z: site.z, from: { x: end.x, z: end.z }, fx: end.fx, fz: end.fz } : null;
}

/**
 * Centres of the thirds of the track's bounding box along its longer axis.
 * @param {{minX: number, maxX: number, minZ: number, maxZ: number}} b
 * @returns {Array<{x: number, z: number}>} three points
 */
export function boxThirds(b) {
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const sx = b.maxX - b.minX;
  const sz = b.maxZ - b.minZ;
  return [1 / 6, 3 / 6, 5 / 6].map((f) => (sx >= sz ? { x: b.minX + sx * f, z: cz } : { x: cx, z: b.minZ + sz * f }));
}

/**
 * Yaw (radians) that points a builder's local +X from one ground point to another.
 * @param {number} x0
 * @param {number} z0
 * @param {number} x1
 * @param {number} z1
 * @returns {number}
 */
export function yawTo(x0, z0, x1, z1) {
  return Math.atan2(-(z1 - z0), x1 - x0);
}

/**
 * Yaw (radians) that turns a builder's local +Z (the "front" of a prop) from one ground point toward another.
 * @param {number} x0
 * @param {number} z0
 * @param {number} x1
 * @param {number} z1
 * @returns {number}
 */
export function faceTo(x0, z0, x1, z1) {
  return Math.atan2(x1 - x0, z1 - z0);
}
