// Voltline render — venue "Dusk Canyon" (04 §6.7): the last ten minutes of light on a sandstone ledge. A rock
// arch that the track runs under, a camp lantern at the first corner, boulders, cacti and scrub, three rings of
// mesas against the afterglow. Wide and quiet.

import { createPropBuilder, lin, mul, mixRgb, hash3, lanternRecipe, rockRecipe } from '../geom/propGeom.js';
import { createScatter, SCATTER } from './scatter.js';
import { createVenueKit, placeBoth } from './props.js';
import { GROUND_CANYON, SKY_CANYON } from './shaders.js';

const TAU = Math.PI * 2;
const SUN = [0.8, -0.1]; // the afterglow's side of the sky (x, z), opposite the key light's travel

/** VenueStyle (04 §6.7). */
export const style = Object.freeze({
  id: 'canyon', name: 'Dusk Canyon',
  sky: { top: '#1B1F4B', horizon: '#FF8A3D', bottom: '#2A1420', stars: 0.25, glow: { color: '#FFB45A', dir: SUN, width: 5.0, gain: 0.55 } },
  fog: { color: '#3A1E2C', density: 0.0038 },
  // Hemisphere 1.5 × a paler sky colour (04: #7A4A8A × 0.75): with the design's numbers everything the low red key
  // does not reach is black, and everything it reaches is pure red after the grade.
  hemi: { sky: '#8A6A9A', ground: '#3A1A10', intensity: 1.5 },
  key: { color: '#FF9A5A', intensity: 1.4, dir: [-0.8, -0.35, 0.1] },
  pools: [],
  rails: ['#FF8A1F', '#2DE2FF', '#FF3DAE', '#FFE14A'],
  neonL: '#FF6A3D', neonR: '#FFC83D', rim: '#FF9A5A',
  barrier: '#3A2420', kerbA: '#FF6A3D', kerbB: '#F2E2C4',
  road: { albedo: '#100C10', rough: 0.24, env: 0.9 },
  slick: { name: 'sand', albedo: '#B88A5A', rough: 0.95, irid: 0 },
  support: { style: 'timber', color: '#6B4A2A' },
  grade: { exposure: 1.05, saturation: 1.06, contrast: 1.02, lift: '#1A0A24', gain: '#FFE9D0', vignette: 0.40 },
  bloom: { strength: 0.80 },
  smoke: '#C9A88A',
  music: { bpm: 104, root: 'E', scale: 'phrygian dominant' },
  ambience: 'desert',
});

const ROCK = lin('#C49A70'); // paler than 04's #B5653A: the low key light is already red
// The rock arch is a half ring (radius ARCH_R0, tube ARCH_T0) stretched into a tall ellipse: feet ARCH_A either
// side of the track, crown ARCH_B up. 04 asks for R 30 with 23 m of clearance, but the overhead camera flies up to
// 41 m above the road (tests/render/venues.test.mjs), so the arch is as tall as it must be to pass over it.
const ARCH_R0 = 48;
const ARCH_T0 = 8.5;
const ARCH_A = 36;
const ARCH_B = 74;
const ARCH_SUNK = 1.5; // how far the ring's plane sits below the ground
const ARCH_TX = ARCH_T0 * (ARCH_A / ARCH_R0); // half thickness of a leg
const ARCH_TY = ARCH_T0 * (ARCH_B / ARCH_R0); // half thickness of the crown
const ARCH_AIN = ARCH_A - ARCH_TX * 1.18; // inner ellipse after the ±16 % displacement
const ARCH_BIN = ARCH_B - ARCH_TY * 1.18;
/** Height of the arch's underside above the ground at `u` metres from its axis (−1 outside the opening). */
const archUnder = (u) => (Math.abs(u) >= ARCH_AIN ? -1 : ARCH_BIN * Math.sqrt(1 - (u / ARCH_AIN) ** 2) - ARCH_SUNK);

// ---- recipes ----

function pebbleGeom() {
  const g = createPropBuilder();
  rockRecipe(g, 0.5, 11, [1, 1, 1], { detail: 0, jitter: 0.2, squash: 0.55 });
  return g.finish();
}

function boulderGeom() {
  const g = createPropBuilder();
  rockRecipe(g, 1, 5, [1, 1, 1], { detail: 1, jitter: 0.18, squash: 0.8 });
  return g.finish();
}

function shrubGeom() {
  const g = createPropBuilder();
  const c = [1, 1, 1];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + hash3(k, 1, 2);
    const lean = 0.35 + 0.75 * hash3(k, 3, 4);
    const len = 1.0 + 0.7 * hash3(k, 5, 6);
    g.beam([0, 0.05, 0], [Math.cos(a) * Math.sin(lean) * len, Math.cos(lean) * len, Math.sin(a) * Math.sin(lean) * len], 0.09, 4, mul(c, 0.7), { r1: 0.01, caps: 0, smooth: false, rgbTop: c });
  }
  return g.finish();
}

function cactus(lit, v) {
  const green = lin('#2F6B3F', 1.25);
  const h = 11 + 4 * v;
  lit.cyl(1.15, 1.05, 0, h, 8, mul(green, 0.8), { caps: 0, rgbTop: green });
  lit.push();
  lit.translate(0, h, 0);
  lit.sphere(1.05, 8, 4, green, { squash: 0.8 });
  lit.pop();
  const arms = 1 + Math.floor(v * 2.99);
  for (let k = 0; k < arms; k++) {
    const a = k * 2.4 + v * 6;
    const y0 = 3.5 + k * 2.2 + v * 2;
    const out = 2.6;
    const up = 4 + 2 * hash3(k, Math.floor(v * 100), 7);
    const cx = Math.cos(a);
    const sz = Math.sin(a);
    lit.beam([cx * 0.8, y0, sz * 0.8], [cx * out, y0 + 0.4, sz * out], 0.7, 8, mul(green, 0.85), { caps: 0 });
    lit.beam([cx * out, y0 + 0.1, sz * out], [cx * out, y0 + up, sz * out], 0.7, 8, mul(green, 0.9), { caps: 0, rgbTop: green });
    lit.push();
    lit.translate(cx * out, y0 + up, sz * out);
    lit.sphere(0.7, 8, 4, green, { squash: 0.8 });
    lit.pop();
    lit.push();
    lit.translate(cx * out, y0 + 0.25, sz * out);
    lit.sphere(0.72, 8, 4, mul(green, 0.85));
    lit.pop();
  }
}

function tumbleweed(lit, seed) {
  const c = lin('#B89A6A');
  lit.push();
  lit.translate(0, 1.25, 0);
  for (let k = 0; k < 6; k++) {
    lit.push();
    lit.rotateY(hash3(k, seed, 1) * TAU);
    lit.rotateX(hash3(k, seed, 2) * Math.PI);
    lit.torus(1.2 - 0.12 * (k % 3), 0.045, 12, 3, mul(c, 0.7 + 0.5 * hash3(k, seed, 3)));
    lit.pop();
  }
  lit.pop();
}

function ropeCoil(lit) {
  const c = lin('#C9A86A');
  for (let k = 0; k < 4; k++) {
    lit.push();
    lit.translate(0.1 * (k % 2), 0.4 + k * 0.62, 0);
    lit.torus(3 - k * 0.08, 0.4, 20, 6, mul(c, 0.85 + 0.08 * k));
    lit.pop();
  }
  lit.beam([3, 0.4, 0], [5.2, 0.35, 2.4], 0.4, 6, c);
}

function tinCup(lit) {
  const c = lin('#9AA3AD');
  lit.lathe([[1.25, 0], [1.4, 0.1], [1.4, 2.5], [1.46, 2.6], [1.34, 2.58], [1.3, 0.4]], 14, [c, c, c, c, mul(c, 0.6), mul(c, 0.4)]);
  lit.cyl(1.3, 1.3, 0.4, 0.4, 14, mul(c, 0.4), { caps: 1 });
  lit.push();
  lit.translate(1.4, 1.35, 0);
  lit.rotateX(Math.PI / 2);
  lit.torus(0.8, 0.1, 10, 4, c, { arc: Math.PI, start: -Math.PI / 2 });
  lit.pop();
}

function canteen(lit) {
  const c = lin('#3F5A4A', 1.3);
  lit.push();
  lit.translate(0, 3.9, 0);
  lit.scale(1, 1, 0.42);
  lit.sphere(3.9, 14, 8, c);
  lit.pop();
  lit.cyl(0.8, 0.7, 7.5, 8.5, 10, lin('#9AA3AD'));
  lit.cyl(0.9, 0.9, 8.5, 9.0, 10, lin('#2A2A2A', 1.5));
  lit.box(0, 3.9, 0, 8.1, 1.0, 1.75, lin('#6B4A2A'));
}

/** The rock arch in its own frame: ring in the local XY plane, feet at x = ±ARCH_A on y = 0, axis along local Z. */
function arch(lit, seed) {
  const light = lin('#E2B080');
  const dark = lin('#6A3E32');
  lit.push();
  lit.scale(ARCH_A / ARCH_R0, ARCH_B / ARCH_R0, 1);
  lit.rotateX(Math.PI / 2);
  lit.torus(ARCH_R0, ARCH_T0, 26, 9, ROCK, {
    arc: Math.PI, jitter: 0.16, seed,
    // After the rotateX, the ring's local −z is world up: strata bands by height, darker toward the feet.
    shade: (x, y, z) => {
      const h = -z * (ARCH_B / ARCH_R0);
      const band = Math.sin(h * 0.42 + Math.sin(x * 0.05) * 1.5) > 0.15 ? 1 : 0.12;
      const speck = 0.82 + 0.36 * hash3(Math.round(x * 3), Math.round(y * 3), Math.round(z * 3));
      return mul(mixRgb(dark, light, band * 0.8 + 0.1), speck * (0.6 + 0.4 * Math.min(1, h / 22)));
    },
  });
  lit.pop();
  // Rubble at the feet hides the cut ends.
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      lit.push();
      lit.translate(sx * (ARCH_A + 2 + (k - 1) * 5.5), 0, (k - 1) * 6.5 * sx);
      lit.scale(1.3, 0.8, 1.2);
      rockRecipe(lit, 5 + k * 1.1, seed + k + (sx > 0 ? 9 : 0), mul(ROCK, 0.8));
      lit.pop();
    }
  }
}

/**
 * Where the arch can straddle the track: a straight where both feet find free ground, the road under the crown is
 * low enough for the overhead camera (41 m up, within 8.8 m of the centreline) and the chase / far cameras (within
 * 20.8 m, up to 16 m) to pass beneath, and no other piece of track runs under the span. Null when there is none.
 */
function archSite(sc, track, dims, groundY) {
  const straights = sc.straights();
  const order = straights.filter((s) => !s.isStart).concat(straights.filter((s) => s.isStart));
  const depth = ARCH_T0 * 1.2 + dims.W + 4;
  for (const st of order) {
    const steps = Math.max(1, Math.floor((st.len - 30) / 10));
    for (let k = 0; k <= steps; k++) {
      // Try the middle first, then alternate outward.
      const off = ((k + 1) >> 1) * 10 * (k & 1 ? 1 : -1);
      const s = st.mid + off;
      if (s < st.s0 + 12 || s > st.s1 - 12) continue;
      const c = sc.beside(s, 0);
      const fa = [c.x + c.lx * ARCH_A, c.z + c.lz * ARCH_A];
      const fb = [c.x - c.lx * ARCH_A, c.z - c.lz * ARCH_A];
      if (!sc.isFree(fa[0], fa[1], ARCH_TX + 4) || !sc.isFree(fb[0], fb[1], ARCH_TX + 4)) continue;
      let ok = true;
      for (let i = 0; i < track.N && ok; i++) {
        const dx = track.x[i] - c.x;
        const dz = -track.y[i] - c.z;
        if (Math.abs(dx * c.fx + dz * c.fz) > depth) continue;
        const u = Math.abs(dx * c.lx + dz * c.lz);
        if (u > ARCH_A + ARCH_TX * 1.2 + dims.W + 12) continue; // beyond the feet: the scatter's grid covers it
        const up = track.z[i] - groundY;
        if (archUnder(u + 13) < up + SCATTER.OVERHEAD_CLEAR || archUnder(u + 23) < up + 16 + 3) ok = false;
      }
      if (ok) return { x: c.x, z: c.z, heading: c.heading };
    }
  }
  return null;
}

/**
 * Second choice: beside the longest straight on its open side, the arch's plane across the direction of travel,
 * so the track runs past it like a gate post. Null when there is no room for that either.
 */
function archBeside(sc, dims) {
  for (const st of sc.straights()) {
    for (const lateral of [dims.W + 44, dims.W + 56, dims.W + 70]) {
      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const s = st.s0 + st.len * f;
        const near = sc.beside(s, st.out * lateral);
        const mid = sc.beside(s, st.out * (lateral + ARCH_A));
        const far = sc.beside(s, st.out * (lateral + 2 * ARCH_A));
        if (!sc.isFree(near.x, near.z, ARCH_TX + 5) || !sc.isFree(far.x, far.z, ARCH_TX + 5)) continue;
        if (!sc.cameraSafe(near.x, near.z, ARCH_TX * 1.25, 80) || !sc.cameraSafe(far.x, far.z, ARCH_TX * 1.25, 80)) continue;
        if (!sc.cameraSafe(mid.x, mid.z, ARCH_A + ARCH_TX * 1.25, 80)) continue;
        return { x: mid.x, z: mid.z, heading: mid.heading };
      }
    }
  }
  return null;
}

/**
 * Build the Dusk Canyon around a track.
 * @param {object} ctx venue build context (src/render/sky.js)
 * @returns {object} VenueInstance
 */
export function build(ctx) {
  const { track, geom, bounds, groundY } = ctx;
  const dims = geom.dims;
  const kit = createVenueKit(ctx, 'canyon', { backdropFog: 0.3, glowFog: 0.85 });
  const sc = createScatter(track, dims, bounds, 'canyon');
  const rng = sc.rng;
  const { lit, glow } = kit;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const hx = (bounds.maxX - bounds.minX) / 2;
  const hz = (bounds.maxZ - bounds.minZ) / 2;

  kit.ground(GROUND_CANYON, { margin: 420, fade: [240, 390], a: '#B8907A', b: '#DDB89C', c: '#5A5670' });
  kit.skyExtras(SKY_CANYON, { a: '#B13C6E', b: lin('#FFE9D0', 1.3), c: [SUN[0], 0, SUN[1]], p: [0.62, 0.30, 0.19, 0], dir: [-0.55, 0.5, 0.67] });

  // ---- landmark 1: the rock arch: over the track where it can be, else beside it, else out on the plain ----
  let site = archSite(sc, track, dims, groundY);
  const straddles = !!site;
  if (!site) site = archBeside(sc, dims);
  if (!site) {
    const yaw = rng.next() * Math.PI;
    const p = sc.place({ count: 1, r: ARCH_TX + 6, len: ARCH_A + ARCH_TX, h: 80, band: [30, 100], scale: [1, 1], yaw: () => yaw })[0];
    if (p) site = { x: p.x, z: p.z, heading: p.yaw + Math.PI / 2 };
  }
  if (site) {
    // Local +X of the arch = the track's left; the ring stands across the track.
    const yaw = site.heading + Math.PI / 2;
    lit.place(site.x, groundY - ARCH_SUNK, site.z, yaw, 1, () => arch(lit, 7));
    const lx = Math.cos(yaw);
    const lz = -Math.sin(yaw);
    // Colliders: the ring as columns 2.5 m apart across the span, five deep along the track, each from the
    // (displaced) underside to the outer surface.
    const aOut = ARCH_A + ARCH_TX * 1.18;
    const bOut = ARCH_B + ARCH_TY * 1.18;
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    for (let u = -Math.floor(aOut / 2.5) * 2.5; u <= aOut; u += 2.5) {
      const lo = Math.max(0, archUnder(Math.abs(u) + 1.6));
      const hi = bOut * Math.sqrt(Math.max(0, 1 - (Math.max(Math.abs(u) - 1.6, 0) / aOut) ** 2));
      if (hi <= lo) continue;
      for (const w of [-8, -4, 0, 4, 8]) kit.collider('arch', site.x + lx * u + fwdX * w, site.z + lz * u + fwdZ * w, 2.6, groundY + lo, groundY + hi);
    }
    for (const s of [-1, 1]) {
      const fx = site.x + lx * ARCH_A * s;
      const fz = site.z + lz * ARCH_A * s;
      sc.reserve(fx, fz, ARCH_TX + 9);
      kit.shadow(fx, fz, 15);
      kit.collider('arch-foot', fx, fz, 12.5, groundY, groundY + 10);
    }
    if (straddles) kit.shadow(site.x, site.z, ARCH_A * 0.9, 9, yaw);
  }

  // ---- landmark 2: the camp lantern outside the first corner ----
  const pools = [];
  const c0 = (track.corners || [])[0];
  const sApex = c0 ? (c0.sApex === undefined ? (c0.s0 + c0.s1) / 2 : c0.sApex) : 60;
  const kApex = track.kGeom[Math.max(0, Math.min(track.N - 1, Math.round(sApex / track.ds) % track.N))];
  const lIdeal = sc.beside(sApex, -(kApex >= 0 ? 1 : -1) * (dims.W + 32));
  const lan = sc.findSite(lIdeal.x, lIdeal.z, 3.4, 12.5, { maxR: 120 });
  let lanternPool = -1;
  if (lan) {
    placeBoth(lit, glow, lan.x, groundY, lan.z, rng.next() * TAU, 1, () => lanternRecipe(lit, glow, 12, { glass: lin('#FFB04A', 3.2), seed: 3.3 }));
    // A second, steadier glow inside the glass so the lantern never goes dark while it flickers.
    glow.place(lan.x, groundY + 5, lan.z, 0, 1, () => glow.sphere(1.1, 8, 5, lin('#FFD08A', 5)));
    kit.shadow(lan.x, lan.z, 4.2);
    kit.collider('lantern', lan.x, lan.z, 3.2, groundY, groundY + 12.6);
    lanternPool = pools.length;
    pools.push({ x: lan.x, y: groundY, z: lan.z, color: '#FFB04A', intensity: 0.95, r: 44 });
  }

  // ---- mid and far props ----
  const cacti = sc.place({ count: 8, r: 3.4, h: 16, band: [26, 95] });
  const weeds = sc.place({ count: 4, r: 1.4, h: 2.6, band: [2, 40], scale: [0.9, 1.1] });
  const coil = sc.place({ count: 1, r: 5.4, h: 2.9, band: [8, 60], scale: [1, 1] });
  const cup = sc.place({ count: 1, r: 2.3, h: 2.7, band: [3, 40], scale: [1, 1] });
  const flask = sc.place({ count: 1, r: 4.3, h: 9.2, band: [30, 110], scale: [1, 1] });
  sc.byImportance(cacti).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => cactus(l, p.v));
    kit.shadow(p.x, p.z, 3.2 * p.scale);
    kit.collider('cactus', p.x, p.z, 3.5 * p.scale, groundY, groundY + 16.2 * p.scale);
  }));
  cup.forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => tinCup(l));
    kit.shadow(p.x, p.z, 2.0);
    kit.collider('tin-cup', p.x, p.z, 2.3, groundY, groundY + 2.7);
  }));
  coil.forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => ropeCoil(l));
    kit.shadow(p.x, p.z, 4.2);
    kit.collider('rope-coil', p.x, p.z, 5.4, groundY, groundY + 2.9);
  }));
  sc.byImportance(weeds).forEach((p, i) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => tumbleweed(l, i + 1));
    kit.shadow(p.x, p.z, 1.5 * p.scale);
    kit.collider('tumbleweed', p.x, p.z, 1.3 * p.scale, groundY, groundY + 2.5 * p.scale);
  }));
  flask.forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => canteen(l));
    kit.shadow(p.x, p.z, 4.6, 2.4, p.yaw);
    kit.collider('canteen', p.x, p.z, 4.2, groundY, groundY + 9.1);
  }));

  // ---- instanced rock and scrub ----
  const tones = [ROCK, lin('#B08A62'), lin('#D2B088'), lin('#9C7858')];
  const vary = (p, lo, hi) => {
    p.tint = mul(tones[Math.floor(p.v * 4) % 4], lo + (hi - lo) * ((p.v * 7) % 1));
    p.sx = 0.8 + 0.5 * ((p.v * 13) % 1);
    p.sz = 0.8 + 0.5 * ((p.v * 29) % 1);
    return p;
  };
  const bouldersNear = sc.place({ count: 30, r: 1.4, h: 1.25, band: [0.5, 24], scale: [0.8, 2.1], gap: 0.6 });
  const bouldersMid = sc.place({ count: 30, r: 1.4, h: 1.25, band: [26, 95], scale: [2, 6], gap: 1 });
  const bouldersFar = sc.place({ count: 20, r: 1.4, h: 1.25, outside: [80, 165], scale: [3.5, 9], gap: 2 });
  const boulders = sc.byImportance(bouldersNear).concat(sc.byImportance(bouldersMid), bouldersFar).map((p) => vary(p, 0.8, 1.15));
  kit.instances('boulder', { lit: boulderGeom() }, boulders, { shadow: 1.15, radius: 1.35, height: 1.25 });
  const pebbles = sc.byImportance(sc.place({ count: 80, r: 0.5, h: 0.5, band: [0.3, 30], gap: 0.3, scale: [0.5, 1.4] })).map((p) => vary(p, 0.9, 1.3));
  kit.instances('pebble', { lit: pebbleGeom() }, pebbles);
  const scrub = [lin('#8A6A3A'), lin('#A8843E'), lin('#6E6A38')];
  const shrubs = sc.byImportance(sc.place({ count: 26, r: 1.3, h: 1.7, band: [0.5, 40], scale: [0.8, 1.5] }));
  shrubs.forEach((p) => { p.tint = scrub[Math.floor(p.v * 3) % 3]; });
  kit.instances('shrub', { lit: shrubGeom() }, shrubs, { shadow: 0.9 });

  // ---- backdrop: three rings of mesas, flat-topped, stepping down, paler with distance ----
  const back = kit.backdrop;
  const base = Math.max(hx, hz);
  const ringCols = ['#5A2A3A', '#4A2440', '#3A2048'].map((h) => lin(h, 1.5));
  const rimCol = lin('#FF9A5A', 0.8);
  const sunLen = Math.hypot(SUN[0], SUN[1]);
  [500, 750, 1000].forEach((dist, ring) => {
    const R = base + dist;
    const n = 64;
    const hs = [];
    for (let k = 0; k < n; k++) {
      const a = Math.floor(hash3(Math.floor(k / 6), ring, 31) * 4) / 4;
      const b = Math.floor(hash3(Math.floor((k + 2) / 3), ring, 47) * 3) / 3;
      const c = Math.floor(hash3(k, ring, 59) * 2) / 2;
      const m = a * 0.55 + b * 0.3 + c * 0.15;
      hs.push(m < 0.22 ? 14 + 20 * c : 60 + 160 * m + ring * 25);
    }
    const col = ringCols[ring];
    const p = (a, r, y) => [cx + Math.cos(a) * r, groundY + y, cz + Math.sin(a) * r];
    // Strata (R2-RENDER-07): three layers per ring at hashed heights, continuous from block to block (±1 m), so
    // the walls read as stacked sandstone instead of flat gradient boards.
    const layers = [0, 1, 2].map((j) => 22 + j * 46 + hash3(ring, j, 71) * 30);
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * TAU;
      const a1 = ((k + 1) / n) * TAU;
      const h = hs[k];
      // The wall faces the track; the side of the ring that looks at the afterglow is lit by it.
      const am = (a0 + a1) / 2;
      const facing = Math.max(0, -(Math.cos(am) * SUN[0] + Math.sin(am) * SUN[1]) / sunLen);
      const lit2 = facing * facing;
      const foot = mixRgb(mul(col, 0.7), rimCol, 0.25 * lit2);
      const top = mixRgb(mul(col, 1.25), rimCol, 0.75 * lit2);
      back.quad(p(a0, R, -30), p(a1, R, -30), p(a1, R, h), p(a0, R, h), foot, top);
      // A terrace line two thirds of the way up the taller blocks.
      if (h > 80) back.quad(p(a0, R - 1, h * 0.62), p(a1, R - 1, h * 0.62), p(a1, R - 1, h * 0.66), p(a0, R - 1, h * 0.66), mul(top, 0.6));
      // Thin strata where the block is tall enough: alternately a dark seam and a pale, afterglow-touched ledge.
      for (let j = 0; j < layers.length; j++) {
        const y = layers[j] + (hash3(k, ring, 83 + j) - 0.5) * 2;
        const th = 2.2 + 1.8 * hash3(k >> 2, ring, 97 + j);
        if (y + th > h - 6) continue;
        const f = y / h;
        const band = j & 1 ? mixRgb(mul(col, 1.4), rimCol, 0.2 + 0.5 * lit2) : mul(mixRgb(foot, top, f), 0.5);
        back.quad(p(a0, R - 1.5, y), p(a1, R - 1.5, y), p(a1, R - 1.5, y + th), p(a0, R - 1.5, y + th), band);
      }
      // The rim: a thin band along the top edge in the afterglow colour, brightest on the walls facing it.
      const rim = mul(rimCol, 0.5 + 1.0 * lit2);
      back.quad(p(a0, R - 1.2, h - 2.4), p(a1, R - 1.2, h - 2.4), p(a1, R - 1.2, h), p(a0, R - 1.2, h), mul(rim, 0.5), rim);
      const hn = hs[(k + 1) % n];
      if (Math.abs(hn - h) > 1) {
        // The step between two blocks: a radial wall, visible from either side when the camera is off-centre.
        const lo = Math.min(h, hn);
        const hi = Math.max(h, hn);
        const q0 = p(a1, R, lo);
        const q1 = p(a1, R + 140, lo);
        const q2 = p(a1, R + 140, hi);
        const q3 = p(a1, R, hi);
        back.quad(q1, q0, q3, q2, mul(col, 0.55), mul(col, 0.9));
        back.quad(q0, q1, q2, q3, mul(col, 0.55), mul(col, 0.9));
      }
    }
  });

  if (lanternPool >= 0) {
    const warm = lin('#FFB04A', 0.95);
    kit.onUpdate((time) => {
      // ±8 % at 8–12 Hz (04 §6.7): two incommensurate sines.
      const k = 1 + 0.05 * Math.sin(time * TAU * 9.1) + 0.03 * Math.sin(time * TAU * 11.7 + 1.3);
      ctx.shared.uPoolCol.value[lanternPool].set(warm[0] * k, warm[1] * k, warm[2] * k);
    });
  }

  return kit.finish({ pools });
}
