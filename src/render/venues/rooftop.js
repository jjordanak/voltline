// Voltline render — venue "Night Rooftop" (04 §6.6): thirty floors up after rain. A wet roofing slab inside a
// parapet with a violet neon line, the city as the backdrop, a water tower with the logo in neon and an antenna
// mast with red beacons, skylights glowing from below. Cool, sharp, fast.
// `buildRooftop(ctx, opts)` is also the base of Finals Night (finale.js).

import { createPropBuilder, lin, mul, rockRecipe } from '../geom/propGeom.js';
import { createScatter } from './scatter.js';
import { createVenueKit, placeBoth } from './props.js';
import { GROUND_ROOFTOP, SKY_ROOFTOP } from './shaders.js';
import { logoMark, boxThirds, faceTo, vistaSite } from './kitbits.js';

const TAU = Math.PI * 2;
const ROOF = 70; // the parapet stands this far outside the track's box

/** VenueStyle (04 §6.6). */
export const style = Object.freeze({
  id: 'rooftop', name: 'Night Rooftop',
  sky: { top: '#050818', horizon: '#1B2A5C', bottom: '#04050C', stars: 0.4, glow: { color: '#3A2A7A', dir: [-0.5, 0.2], width: 2.0, gain: 0.5 } },
  fog: { color: '#0C1230', density: 0.0042 },
  hemi: { sky: '#4A64B8', ground: '#141018', intensity: 0.65 },
  key: { color: '#BFD4FF', intensity: 1.2, dir: [0.5, -1.0, -0.2] },
  pools: [],
  rails: ['#2DE2FF', '#9B6CFF', '#FF8A1F', '#F3F6FF'],
  neonL: '#7A3CFF', neonR: '#2DE2FF', rim: '#8FB8FF',
  barrier: '#20242E', kerbA: '#F3F6FF', kerbB: '#1F4FD8',
  road: { albedo: '#0A0C12', rough: 0.12, env: 1.4 },
  slick: { name: 'puddle', albedo: '#04060A', rough: 0.01, irid: 0 },
  support: { style: 'steel', color: '#59606E' },
  // contrast 1.04, not 04's 1.10: the grade pivots about 0.5 in linear light, and 1.10 clips every channel under
  // 4.5 % to black, which turned the whole slab into flat saturated blue.
  grade: { exposure: 1.00, saturation: 1.00, contrast: 1.04, lift: '#081028', gain: '#EAF0FF', vignette: 0.45 },
  bloom: { strength: 0.95 },
  smoke: '#9AA7C7',
  music: { bpm: 122, root: 'F#', scale: 'minor' },
  ambience: 'wind',
});

// ---- recipes ----

function gravelGeom() {
  const g = createPropBuilder();
  rockRecipe(g, 0.55, 3, [1, 1, 1], { detail: 0, jitter: 0.22, squash: 0.6 });
  return g.finish();
}

function bottleCap(lit) {
  const red = lin('#C83A3A');
  lit.cyl(0.66, 0.58, 0, 0.3, 16, red, { caps: 0, smooth: false });
  lit.cyl(0.58, 0.58, 0.3, 0.3, 16, mul(red, 1.15), { caps: 1 });
  lit.cyl(0.3, 0.3, 0.3, 0.305, 8, lin('#F3F6FF'), { caps: 1, smooth: false });
}

function ventPipe(lit, h) {
  const c = lin('#7C8594');
  lit.cyl(1.5, 1.5, 0, 0.3, 12, mul(c, 0.7));
  lit.cyl(1.2, 1.2, 0.3, h, 12, c, { caps: 0 });
  lit.cyl(1.9, 0.2, h + 0.5, h + 1.6, 12, mul(c, 1.15));
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU;
    lit.bar([Math.cos(a) * 1.1, h, Math.sin(a) * 1.1], [Math.cos(a) * 1.5, h + 0.6, Math.sin(a) * 1.5], 0.12, 0.12, mul(c, 0.7));
  }
}

function brick(lit) {
  const c = lin('#8A3F2E');
  lit.box(0, 1.05, 0, 6.9, 2.1, 3.3, c, { rgbTop: mul(c, 1.15) });
  for (const sx of [-1.7, 0, 1.7]) lit.cyl(0.42, 0.42, 2.1, 2.104, 8, mul(c, 0.35), { caps: 1 });
}

function pipeRun(lit, len) {
  const c = lin('#A9743A');
  lit.push();
  lit.translate(-len / 2, 1.0, 0);
  lit.rotateZ(-Math.PI / 2);
  lit.cyl(0.6, 0.6, 0, len, 10, c);
  for (let u = 2; u < len; u += 8) lit.cyl(0.82, 0.82, u - 0.15, u + 0.15, 10, mul(c, 0.75));
  lit.pop();
  for (let u = 4; u < len; u += 16) lit.box(-len / 2 + u, 0.25, 0, 0.9, 0.5, 2.0, lin('#3A3F4A', 1.5));
}

function acUnit(lit, glow) {
  const c = lin('#8E97A6');
  lit.box(0, 4.7, 0, 14, 8.6, 9, c, { rgbTop: mul(c, 1.1) });
  lit.box(0, 0.2, 0, 14.6, 0.4, 9.6, mul(c, 0.45));
  for (let i = 0; i < 9; i++) lit.box(-5.2 + i * 1.3, 4.6, 4.52, 0.5, 5.6, 0.06, mul(c, 0.4), { top: false, bottom: false });
  for (const sx of [-3.4, 3.4]) {
    lit.place(sx, 9.0, 0, 0, 1, () => {
      lit.cyl(3.2, 3.2, 0, 0.5, 16, mul(c, 0.5));
      lit.cyl(2.8, 2.8, 0.5, 0.52, 16, [0.012, 0.012, 0.015], { caps: 1 });
      for (let k = 0; k < 4; k++) lit.bar([0, 0.56, 0], [Math.cos(k * TAU / 4) * 2.7, 0.56, Math.sin(k * TAU / 4) * 2.7], 0.5, 0.05, mul(c, 0.8));
    });
  }
  glow.fx(1, 0.5, 0.3, 0);
  glow.box(5.8, 7.4, 4.53, 0.4, 0.4, 0.06, lin('#3DFF9A', 3));
  glow.fx(0);
}

function cableReel(lit) {
  const wood = lin('#6B4A2A');
  lit.lathe([[4, 0], [4, 0.35], [1.9, 0.37], [1.9, 2.63], [4, 2.65], [4, 3.0]], 18, [wood, wood, lin('#1A1C22', 1.5), lin('#1A1C22', 1.5), wood, wood], { capTop: true });
  lit.cyl(0.7, 0.7, 3.0, 3.01, 8, [0.01, 0.01, 0.01], { caps: 1 });
}

function satelliteDish(lit, glow) {
  const c = lin('#C9CED8');
  lit.cyl(0.9, 0.9, 0, 0.5, 10, mul(c, 0.5));
  lit.cyl(0.35, 0.35, 0.5, 5.2, 8, mul(c, 0.7), { caps: 0 });
  lit.push();
  lit.translate(0, 5.4, 0);
  lit.rotateX(-0.9);
  const prof = [];
  for (let i = 0; i <= 5; i++) { const r = (i / 5) * 5; prof.push([r, 0.07 * r * r]); }
  lit.lathe(prof, 18, c);
  lit.lathe(prof.map(([r, y]) => [r, y + 0.12]).reverse(), 18, mul(c, 1.2));
  lit.beam([0, 0, 0], [0, 3.6, 0], 0.1, 5, mul(c, 0.6));
  lit.pop();
  glow.push();
  glow.translate(0, 5.4, 0);
  glow.rotateX(-0.9);
  glow.fx(1, 0.7, 0, 0);
  glow.box(0, 3.7, 0, 0.35, 0.35, 0.35, lin('#FF4258', 3));
  glow.fx(0);
  glow.pop();
}

function skylight(lit, glow) {
  const frame = lin('#3A4050', 1.4);
  lit.box(0, 0.6, 0, 16, 1.2, 10, frame, { top: false });
  const warm = lin('#FFB86A', 1.6);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 2; j++) {
      const x0 = -7.6 + i * 3.85;
      const z0 = -4.6 + j * 4.7;
      glow.quad([x0, 1.21, z0 + 4.4], [x0 + 3.55, 1.21, z0 + 4.4], [x0 + 3.55, 1.21, z0], [x0, 1.21, z0], mul(warm, 0.75 + 0.5 * ((i + j) % 2)));
    }
  }
  lit.box(0, 1.19, 0, 16, 0.02, 10, mul(frame, 0.6), { bottom: false });
}

/** Helipad: a painted circle and H flush with the roof, 19 m radius, a ring of green edge lights. */
function helipad(lit, glow, accent) {
  const paint = lin('#C9CED8', 0.8);
  lit.cyl(19, 19, 0, 0.06, 32, lin('#262A33', 1.3), { caps: 1 });
  lit.push();
  lit.translate(0, 0.07, 0);
  lit.torus(16.2, 0.55, 40, 3, paint);
  lit.pop();
  for (const sx of [-4.2, 4.2]) lit.box(sx, 0.09, 0, 1.7, 0.06, 13, paint, { bottom: false });
  lit.box(0, 0.09, 0, 8.4, 0.06, 1.7, paint, { bottom: false });
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU;
    lit.place(Math.cos(a) * 18.2, 0, Math.sin(a) * 18.2, 0, 1, () => lit.cyl(0.42, 0.34, 0, 0.42, 8, lin('#20242E', 1.5)));
    glow.fx(2, 0.5, k / 12, 0.6);
    glow.place(Math.cos(a) * 18.2, 0.42, Math.sin(a) * 18.2, 0, 1, () => glow.cyl(0.3, 0.2, 0, 0.22, 8, accent));
  }
  glow.fx(0);
}

/** Water tower: tank r 11 on four legs, conical roof, ladder, two neon hoops, the logo in neon facing local +Z. */
function waterTower(lit, glow, volt, arc, ring) {
  const steel = lin('#59606E', 1.3);
  const wood = lin('#8A6A54', 1.35);
  const legs = [[8.2, 8.2], [-8.2, 8.2], [-8.2, -8.2], [8.2, -8.2]];
  for (const [x, z] of legs) lit.box(x, 11.5, z, 0.9, 23, 0.9, steel);
  for (let k = 0; k < 4; k++) {
    const a = legs[k];
    const b = legs[(k + 1) % 4];
    for (const y of [1, 11.5]) {
      lit.bar([a[0], y, a[1]], [b[0], y + 10.5, b[1]], 0.3, 0.3, mul(steel, 0.8));
      lit.bar([b[0], y, b[1]], [a[0], y + 10.5, a[1]], 0.3, 0.3, mul(steel, 0.8));
    }
    lit.bar([a[0], 11.5, a[1]], [b[0], 11.5, b[1]], 0.4, 0.4, steel);
  }
  lit.cyl(12, 12, 22.4, 23, 20, mul(steel, 0.8));
  const stave = [];
  const cols = [];
  for (const [r, y, c] of [[10.6, 23, 0.8], [11, 23.6, 1], [11, 30.8, 0.95], [11.15, 31, 0.5], [11.15, 31.5, 0.5], [11, 31.7, 1], [11, 38.8, 1.05], [10.5, 39, 0.8]]) {
    stave.push([r, y]);
    cols.push(mul(wood, c));
  }
  lit.lathe(stave, 22, cols);
  lit.cyl(12.2, 0.3, 39, 45.5, 22, mul(steel, 1.15), { caps: 2 });
  lit.cyl(0.2, 0.2, 45.5, 48, 5, steel);
  // A neon hoop under the eaves and one round the platform, so the tank reads against the skyline.
  for (const [y, r] of [[38.6, 11.35], [22.7, 12.25]]) {
    glow.push();
    glow.translate(0, y, 0);
    glow.torus(r, 0.16, 28, 4, ring);
    glow.pop();
  }
  // Ladder up the front-left leg and the tank.
  for (const sx of [-0.55, 0.55]) lit.box(-6 + sx, 19.5, 11.5, 0.12, 39, 0.12, mul(steel, 1.2));
  for (let y = 1.2; y < 39; y += 1.6) lit.box(-6, y, 11.5, 1.1, 0.1, 0.1, mul(steel, 1.2));
  // The compact logo mark in neon, with the tube flicker of the design.
  glow.push();
  glow.translate(-1.4, 28.6, 11.55);
  glow.fx(3, 0, 0, 2.1);
  logoMark(glow, 6.4, volt, arc);
  glow.fx(0);
  glow.pop();
  lit.box(1.5, 30.4, 11.25, 13, 11.5, 0.3, lin('#12141C', 1.4));
}

/** Antenna mast: a 70 m lattice with three red beacons and three guy wires (anchors 14 m out). */
function mast(lit, glow) {
  const steel = lin('#59606E', 1.2);
  const red = lin('#C8352B');
  for (const [x, z] of [[1.4, 1.4], [-1.4, 1.4], [-1.4, -1.4], [1.4, -1.4]]) {
    lit.bar([x, 0, z], [x * 0.25, 70, z * 0.25], 0.32, 0.32, steel);
  }
  for (let i = 0; i < 10; i++) {
    const y0 = i * 7;
    const s0 = 1.4 * (1 - 0.75 * (y0 / 70));
    const s1 = 1.4 * (1 - 0.75 * ((y0 + 7) / 70));
    const c = i % 2 ? red : mul(steel, 1.3);
    lit.bar([-s0, y0, s0], [s1, y0 + 7, s1], 0.16, 0.16, c);
    lit.bar([s0, y0, -s0], [-s1, y0 + 7, -s1], 0.16, 0.16, c);
    lit.bar([s0, y0, s0], [s1, y0 + 7, -s1], 0.16, 0.16, c);
    lit.bar([-s0, y0, -s0], [-s1, y0 + 7, s1], 0.16, 0.16, c);
  }
  lit.cyl(0.12, 0.05, 70, 78, 5, steel);
  for (let k = 0; k < 3; k++) {
    const a = k * (TAU / 3) + 0.5;
    lit.beam([0, 62, 0], [Math.cos(a) * 14, 0.2, Math.sin(a) * 14], 0.06, 4, mul(steel, 0.7), { caps: 0 });
    lit.place(Math.cos(a) * 14, 0, Math.sin(a) * 14, 0, 1, () => lit.box(0, 0.3, 0, 1.2, 0.6, 1.2, mul(steel, 0.6)));
  }
  const beacon = lin('#FF3344', 4);
  [70.2, 47, 24].forEach((y, i) => {
    glow.fx(2, 1, i * 0.12, 0.85);
    glow.place(0, y, 0, 0, 1, () => glow.sphere(0.75, 8, 5, beacon));
  });
  glow.fx(0);
}

/**
 * Build the rooftop (or, with `opts`, Finals Night on the same kit).
 * @param {object} ctx venue build context (src/render/sky.js)
 * @param {{id?: string, neon?: string, cloud?: string, tower?: string, city?: string, pad?: string, slab?: string,
 *   extend?: (kit: object, sc: object, pools: object[]) => void}} [opts] `neon`: colour of the parapet line;
 *   `cloud`, `tower`, `city`, `pad`, `slab`: cloud tint, skyline wall colour, the city's glow on the wet slab, helipad
 *   lights, slab albedo;
 *   `extend`: adds the finale's own structures before the kit is finished
 * @returns {object} VenueInstance
 */
export function buildRooftop(ctx, opts = {}) {
  const { track, geom, bounds, groundY } = ctx;
  const id = opts.id || 'rooftop';
  const dims = geom.dims;
  const kit = createVenueKit(ctx, id, { backdropFog: 0.3, glowFog: 0.8 });
  const sc = createScatter(track, dims, bounds, id);
  const rng = sc.rng;
  const { lit, glow } = kit;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const hx = (bounds.maxX - bounds.minX) / 2;
  const hz = (bounds.maxZ - bounds.minZ) / 2;
  const onRoof = (x, z) => Math.abs(x - cx) < hx + ROOF - 8 && Math.abs(z - cz) < hz + ROOF - 8;
  const sty = ctx.style;

  kit.ground(GROUND_ROOFTOP, { margin: ROOF, fade: [300, 400], a: opts.slab || '#8C8680', b: sty.sky.horizon, c: opts.city || '#9A6A9A', p: [1.5, 0, 0, 0] });
  kit.skyExtras(SKY_ROOFTOP, { a: lin('#DCE8FF', 1.4), b: opts.cloud || '#3A2A55', p: [1.0, 0, 0, 0], dir: [-0.76, 0.574, 0.30] });

  // ---- parapet: a low wall round the roof with a neon line on its coping ----
  const wall = lin('#2A2E3A', 1.3);
  const line = lin(opts.neon || '#7A3CFF', 2.4);
  const ex = hx + ROOF;
  const ez = hz + ROOF;
  const H = 7;
  for (const s of [1, -1]) {
    lit.box(cx, groundY + H / 2 - 150, cz + s * (ez + 0.45), 2 * ex + 1.8, H + 300, 0.9, wall, { bottom: false, rgbTop: mul(wall, 1.5) });
    lit.box(cx + s * (ex + 0.45), groundY + H / 2 - 150, cz, 0.9, H + 300, 2 * ez, wall, { bottom: false, rgbTop: mul(wall, 1.5) });
    glow.box(cx, groundY + H + 0.14, cz + s * (ez + 0.3), 2 * ex + 1.2, 0.28, 0.28, line);
    glow.box(cx + s * (ex + 0.3), groundY + H + 0.14, cz, 0.28, 0.28, 2 * ez + 1.2, line);
  }

  // ---- landmark: water tower and antenna mast. 04 puts them 25 m outside the longest straight that is not the
  // start straight; they stand in the start straight's line of sight instead (see `vistaSite`), and fall back to
  // the design's rule when there is no room there. ----
  const straights = sc.straights();
  const st = straights.find((s) => !s.isStart) || straights[0];
  const ideal = sc.beside(st.mid, st.out * (dims.W + 25 + 13));
  const vista = vistaSite(sc, track, 13.5, 48, { ahead: 70, side: 44, where: onRoof });
  const tower = vista || sc.findSite(ideal.x, ideal.z, 13.5, 48, { maxR: 140, where: onRoof });
  const pools = [];
  let beaconAt = null;
  if (tower) {
    const face = vista ? vista.from : sc.beside(st.mid, 0);
    const yaw = faceTo(tower.x, tower.z, face.x, face.z);
    placeBoth(lit, glow, tower.x, groundY, tower.z, yaw, 1, () => waterTower(lit, glow, lin('#D9FF3A', 2.5), lin('#2DE2FF', 2.5), mul(line, 0.8)));
    kit.shadow(tower.x, tower.z, 15);
    kit.collider('water-tower', tower.x, tower.z, 13, groundY, groundY + 48);
    // The mast stands behind the tower along the line of sight.
    const side = vista ? [vista.fx, vista.fz] : [ideal.fx, ideal.fz];
    const m = sc.findSite(tower.x + side[0] * 34, tower.z + side[1] * 34, 14.5, 78, { maxR: 100, where: onRoof });
    if (m) {
      placeBoth(lit, glow, m.x, groundY, m.z, rng.next() * TAU, 1, () => mast(lit, glow));
      kit.shadow(m.x, m.z, 4);
      kit.collider('mast', m.x, m.z, 3.2, groundY, groundY + 78);
      kit.collider('mast-guys', m.x, m.z, 14.4, groundY, groundY + 6);
      kit.collider('mast-guys', m.x, m.z, 9, groundY + 6, groundY + 30);
      beaconAt = m;
    }
  }

  // ---- skylights: three, one per third of the box where there is room; they own pools 0–2 ----
  const thirds = boxThirds(bounds);
  const span = Math.max(hx, hz) / 3 + 30;
  for (const t of thirds) {
    const near = (x, z) => onRoof(x, z) && Math.abs(x - t.x) < (hx >= hz ? span : 1e9) && Math.abs(z - t.z) < (hx >= hz ? 1e9 : span);
    const p = sc.place({ count: 1, r: 9.6, h: 1.3, band: [5, 70], where: near, scale: [1, 1], gap: 2 })[0]
      || sc.place({ count: 1, r: 9.6, h: 1.3, band: [5, 120], where: onRoof, scale: [1, 1], gap: 2 })[0];
    if (!p) continue;
    placeBoth(lit, glow, p.x, groundY, p.z, p.yaw, 1, () => skylight(lit, glow));
    kit.collider('skylight', p.x, p.z, 9.5, groundY, groundY + 1.3);
    pools.push({ x: p.x, y: groundY, z: p.z, color: '#FFB86A', intensity: 1.15, r: 30 });
  }
  // The finale's structures claim their ground (and a pool) before the roof's own extras.
  if (opts.extend) opts.extend(kit, sc, pools);

  let beaconPool = -1;
  if (beaconAt && pools.length < 4) {
    beaconPool = pools.length;
    pools.push({ x: beaconAt.x, y: groundY, z: beaconAt.z, color: '#FF3344', intensity: 0.5, r: 30 });
  }

  // More skylights without pools of their own, close to the track where the cameras see them: warm panes in a
  // cold roof. They are 1.2 m high, lower than any camera path.
  for (const p of sc.place({ count: 6, r: 9.6, h: 1.3, band: [2, 34], where: onRoof, scale: [1, 1], gap: 3 })) {
    placeBoth(lit, glow, p.x, groundY, p.z, p.yaw, 1, () => skylight(lit, glow));
    kit.collider('skylight', p.x, p.z, 9.5, groundY, groundY + 1.3);
  }
  // The helipad: inside the largest free circle the scatter can find near the middle of the roof.
  const pad = sc.findSite(cx, cz, 20, 0.7, { maxR: Math.max(hx, hz) + 30, step: 6, where: onRoof });
  if (pad) {
    placeBoth(lit, glow, pad.x, groundY, pad.z, rng.next() * TAU, 1, () => helipad(lit, glow, lin(opts.pad || '#3DFF9A', 2.6)));
    kit.collider('helipad', pad.x, pad.z, 19.2, groundY, groundY + 0.7);
  }

  // ---- mid and far props (tall ones keep clear of every camera path by the scatter's rule) ----
  const acs = sc.place({ count: 4, r: 8.6, h: 10, band: [26, 110], where: onRoof, scale: [0.9, 1.1], gap: 2 });
  const dish = sc.place({ count: 1, r: 5.2, h: 9.5, band: [30, 110], where: onRoof, scale: [1, 1] });
  const reels = sc.place({ count: 2, r: 4.1, h: 3.1, band: [26, 110], where: onRoof });
  const vents = sc.place({ count: 7, r: 2.0, h: 9, band: [26, 100], where: onRoof });
  const pipes = sc.place({ count: 3, r: 1.1, len: 20, h: 1.9, band: [8, 80], where: onRoof, scale: [1, 1] });
  const bricks = sc.place({ count: 6, r: 3.9, h: 2.2, band: [2, 50], where: onRoof, scale: [1, 1] });
  const capsN = sc.place({ count: 9, r: 0.7, h: 0.32, band: [0.5, 26], where: onRoof, scale: [1, 1] });
  sc.byImportance(acs).forEach((p) => kit.prop((l, gl) => {
    placeBoth(l, gl, p.x, groundY, p.z, p.yaw, p.scale, () => acUnit(l, gl));
    kit.shadow(p.x, p.z, 9.5 * p.scale, 7 * p.scale, p.yaw);
    kit.collider('ac-unit', p.x, p.z, 8.4 * p.scale, groundY, groundY + 9.8 * p.scale);
  }));
  sc.byImportance(bricks).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => brick(l));
    kit.shadow(p.x, p.z, 4.4, 2.5, p.yaw);
    kit.collider('brick', p.x, p.z, 3.9, groundY, groundY + 2.2);
  }));
  sc.byImportance(vents).forEach((p) => kit.prop((l) => {
    const h = 4 + 3 * p.v;
    l.place(p.x, groundY, p.z, p.yaw, 1, () => ventPipe(l, h));
    kit.shadow(p.x, p.z, 2.3);
    kit.collider('vent', p.x, p.z, 2.0, groundY, groundY + h + 1.7);
  }));
  sc.byImportance(pipes).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => pipeRun(l, 40));
    kit.shadow(p.x, p.z, 21, 1.4, p.yaw);
    for (let u = -18; u <= 18; u += 6) kit.collider('pipe', p.x + Math.cos(p.yaw) * u, p.z - Math.sin(p.yaw) * u, 3.2, groundY, groundY + 1.9);
  }));
  dish.forEach((p) => kit.prop((l, gl) => {
    placeBoth(l, gl, p.x, groundY, p.z, p.yaw, 1, () => satelliteDish(l, gl));
    kit.shadow(p.x, p.z, 4);
    kit.collider('dish', p.x, p.z, 5.2, groundY, groundY + 9.5);
  }));
  sc.byImportance(reels).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => cableReel(l));
    kit.shadow(p.x, p.z, 5 * p.scale);
    kit.collider('cable-reel', p.x, p.z, 4.1 * p.scale, groundY, groundY + 3.1 * p.scale);
  }));
  sc.byImportance(capsN).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => bottleCap(l));
    kit.collider('bottle-cap', p.x, p.z, 0.7, groundY, groundY + 0.32);
  }));

  // ---- near props: instanced gravel ----
  const greys = [lin('#5A5F6B'), lin('#737886'), lin('#474B55'), lin('#6A6258')];
  const gravel = sc.byImportance(sc.place({ count: 80, r: 0.6, h: 0.6, band: [0.3, 28], where: onRoof, gap: 0.3, scale: [0.5, 1.5] }));
  gravel.forEach((p) => { p.tint = greys[Math.floor(p.v * 4) % 4]; p.sy = 0.7 + 0.6 * p.v; });
  kit.instances('gravel', { lit: gravelGeom() }, gravel);

  // ---- backdrop: the skyline. Seventy towers on two rings, windows from the glow shader, beacons on the tallest ----
  const back = kit.backdrop;
  const towers = [];
  const base = Math.max(hx, hz);
  for (let i = 0; i < 70; i++) {
    const ring = i < 38 ? 0 : 1;
    const n = ring ? 32 : 38;
    const k = ring ? i - 38 : i;
    const a = (k / n) * TAU + rng.next() * 0.1 + ring * 0.09;
    const d = base + (ring ? 650 : 400) + rng.next() * 90;
    const w = 42 + rng.next() * 55;
    const dep = 36 + rng.next() * 40;
    const h = 60 + rng.next() * rng.next() * 200 + (ring ? 40 : 0);
    towers.push({ x: cx + Math.cos(a) * d, z: cz + Math.sin(a) * d, w, dep, h, yaw: rng.next() * 0.6 - 0.3, seed: i + 1 });
  }
  const wallCol = lin(opts.tower || '#0B1228');
  for (const t of towers) {
    back.place(t.x, groundY - 260, t.z, faceTo(t.x, t.z, cx, cz) + t.yaw, 1, () => {
      const H2 = t.h + 260;
      const hw = t.w / 2;
      const hd = t.dep / 2;
      back.fx(5, 0, 0, t.seed);
      back.quad([-hw, 0, hd], [hw, 0, hd], [hw, H2, hd], [-hw, H2, hd], wallCol, mul(wallCol, 1.4), [t.w, H2]);
      back.fx(5, 0, 0, t.seed + 0.5);
      back.quad([hw, 0, hd], [hw, 0, -hd], [hw, H2, -hd], [hw, H2, hd], mul(wallCol, 0.7), wallCol, [t.dep, H2]);
      back.quad([-hw, 0, -hd], [-hw, 0, hd], [-hw, H2, hd], [-hw, H2, -hd], mul(wallCol, 0.7), wallCol, [t.dep, H2]);
      back.fx(0);
      back.quad([-hw, H2, hd], [hw, H2, hd], [hw, H2, -hd], [-hw, H2, -hd], mul(wallCol, 1.2));
    });
  }
  towers.slice().sort((p, q) => q.h - p.h).slice(0, 8).forEach((t, i) => {
    back.fx(2, 0.55, i * 0.17, 0.9);
    back.place(t.x, groundY + t.h + 3, t.z, 0, 1, () => back.box(0, 0, 0, 5, 5, 5, lin('#FF3344', 3.5)));
    back.fx(0);
  });

  if (beaconPool >= 0) {
    const red = lin('#FF3344', 0.5);
    kit.onUpdate((time) => {
      const k = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(TAU * time));
      ctx.shared.uPoolCol.value[beaconPool].set(red[0] * k, red[1] * k, red[2] * k);
    });
  }

  return kit.finish({ pools });
}

/**
 * Build the Night Rooftop around a track.
 * @param {object} ctx venue build context (src/render/sky.js)
 * @returns {object} VenueInstance
 */
export function build(ctx) {
  return buildRooftop(ctx);
}
