// Voltline render — venue "The Workbench" (04 §6.4): late night in a maker's workshop. One warm Anglepoise over
// the start, two pendant lamps, a green cutting mat on a plywood table that ends in the dark, tools left where they
// fell, a moonlit window far across the room. Everything is 32× its real size beside the 1:32 raceway.

import { createPropBuilder, lin, mul } from '../geom/propGeom.js';
import { createScatter } from './scatter.js';
import { createVenueKit, placeBoth } from './props.js';
import { GROUND_WORKSHOP } from './shaders.js';
import { heroSites, boxThirds, yawTo, faceTo } from './kitbits.js';

const TAU = Math.PI * 2;
const MAT = 26; // the cutting mat reaches this far beyond the track's box (rounded corners)
const TABLE = 64; // the plywood table ends here

/** VenueStyle (04 §6.3 / §6.4). */
export const style = Object.freeze({
  id: 'workshop', name: 'The Workbench',
  // The room beyond the table is dim navy, not void. These look grey as authored: after ACES, saturation 1.05 and
  // contrast 1.06 (which clips every channel under ~3.7 % linear) they display as about #12192E (top), #253150
  // (horizon), #121625 (floor) and #1F2735 (fog). 04's #06070C / #141826 / #030407 / #0B0D15 all displayed as (1, 1, 3).
  sky: { top: '#3A3C44', horizon: '#404555', bottom: '#3A3B40', stars: 0, glow: null },
  fog: { color: '#3C3E47', density: 0.0032 },
  hemi: { sky: '#33406A', ground: '#2A1A0E', intensity: 0.60 },
  key: { color: '#FFD9A8', intensity: 1.5, dir: [0.35, -1.0, 0.25] },
  pools: [{ at: 'landmark', color: '#FFC98A', intensity: 1.6, r: 46 }],
  rails: ['#2DE2FF', '#FFB02E', '#FF3DAE', '#B8FF3D'],
  neonL: '#FFB347', neonR: '#2DE2FF', rim: '#FFC98A',
  barrier: '#2A2F3A', kerbA: '#E3262E', kerbB: '#EDE8DC',
  road: { albedo: '#0C0E13', rough: 0.20, env: 1.0 },
  slick: { name: 'oil', albedo: '#050507', rough: 0.03, irid: 0.10 },
  support: { style: 'blocks', color: '#8A5A30' },
  grade: { exposure: 1.00, saturation: 1.05, contrast: 1.06, lift: '#0A1020', gain: '#FFF4E6', vignette: 0.42 },
  bloom: { strength: 0.85 },
  smoke: '#8A8F9A',
  music: { bpm: 112, root: 'D', scale: 'dorian' },
  ambience: 'room',
});

const STEEL = lin('#9AA3AD');
const PAINTS = ['#D9FF3A', '#FF3DAE', '#2DE2FF', '#FFAA1F', '#9B6CFF', '#3DFF9A', '#E3262E', '#F3F6FF'];

// ---- recipes (drawn at the origin, standing on y = 0) ----

function nutGeom() {
  const g = createPropBuilder();
  g.cyl(0.36, 0.36, 0, 0.3, 6, [1, 1, 1], { smooth: false });
  g.cyl(0.19, 0.19, 0.02, 0.305, 8, [0.05, 0.05, 0.06], { caps: 1, smooth: false });
  return g.finish();
}

function screwGeom() {
  const g = createPropBuilder();
  // Lying along local X, head at −X resting on the ground, the tip touching down.
  g.push();
  g.translate(-1.2, 0.34, 0);
  g.rotateZ(-0.075 - Math.PI / 2);
  g.cyl(0.34, 0.34, -0.26, 0, 6, [1, 1, 1], { smooth: false });
  g.cyl(0.15, 0.15, 0, 2.3, 8, [0.85, 0.85, 0.85], { caps: 0 });
  g.cyl(0.15, 0.02, 2.3, 2.55, 8, [0.7, 0.7, 0.7], { caps: 0 });
  g.pop();
  return g.finish();
}

function battery(lit) {
  const body = lin('#1C1F26', 1.6);
  lit.cyl(0.36, 0.36, 0, 1.75, 12, body, { caps: 2 });
  lit.cyl(0.365, 0.365, 1.75, 2.35, 12, lin('#C0703A'), { caps: 1 });
  lit.cyl(0.13, 0.13, 2.35, 2.47, 8, STEEL);
}

function pencil(lit, seed) {
  // Lying along local X on one of its flats.
  const yel = lin(seed > 0.5 ? '#F2B632' : '#2E7BD6');
  lit.push();
  lit.translate(-3.0, 0.19, 0);
  lit.rotateZ(-Math.PI / 2);
  lit.cyl(0.21, 0.21, 0, 0.35, 8, lin('#E87A8A'), { caps: 2 });
  lit.cyl(0.225, 0.225, 0.35, 0.75, 8, mul(STEEL, 1.2), { caps: 0 });
  lit.cyl(0.22, 0.22, 0.75, 5.3, 6, yel, { caps: 0, smooth: false, phase: Math.PI / 6 });
  lit.cyl(0.22, 0.07, 5.3, 5.85, 6, lin('#D8B78A'), { caps: 0, smooth: false, phase: Math.PI / 6 });
  lit.cyl(0.07, 0.0, 5.85, 6.05, 6, lin('#2A2A2A'), { caps: 0 });
  lit.pop();
}

function screwdriver(lit, hex) {
  lit.push();
  lit.translate(-3.2, 0.52, 0);
  lit.rotateZ(-Math.PI / 2 - 0.06);
  const c = lin(hex);
  lit.lathe([[0.0, 0], [0.36, 0.05], [0.5, 0.5], [0.5, 1.9], [0.32, 2.5], [0.4, 2.9], [0.3, 3.2], [0.12, 3.25]], 10, [c, c, c, c, mul(c, 0.8), c, mul(c, 0.7), STEEL]);
  lit.cyl(0.1, 0.1, 3.25, 6.5, 8, mul(STEEL, 1.1), { caps: 0 });
  lit.box(0, 6.62, 0, 0.3, 0.3, 0.06, mul(STEEL, 0.9));
  lit.pop();
}

function paintTin(lit, hex) {
  const label = lin(hex);
  const tin = mul(STEEL, 1.1);
  lit.lathe([[1.72, 0], [1.78, 0.06], [1.78, 0.3], [1.75, 0.32], [1.75, 3.15], [1.78, 3.17], [1.8, 3.42], [1.72, 3.5], [1.62, 3.46], [1.6, 3.36]], 18,
    [tin, tin, tin, label, label, tin, tin, tin, tin, mul(tin, 0.6)]);
  lit.cyl(1.6, 1.6, 3.36, 3.36, 18, mul(tin, 0.85), { caps: 1 });
  lit.cyl(0.45, 0.45, 3.36, 3.4, 10, label, { caps: 1 });
  // Wire handle lying over the side.
  lit.push();
  lit.translate(0, 2.9, 0);
  lit.rotateX(0.5);
  lit.torus(1.84, 0.05, 14, 4, mul(STEEL, 0.8), { arc: Math.PI });
  lit.pop();
}

function solderSpool(lit) {
  const blue = lin('#2B6FD6');
  lit.lathe([[1.0, 0], [1.0, 0.14], [0.56, 0.16], [0.56, 1.14], [1.0, 1.16], [1.0, 1.3]], 14,
    [blue, blue, lin('#B9BEC6'), lin('#B9BEC6'), blue, blue], { capTop: true });
  lit.cyl(0.3, 0.3, 1.3, 1.31, 8, [0.02, 0.02, 0.02], { caps: 1 });
}

function circuitBoard(lit, glow, seed) {
  lit.box(0, 0.06, 0, 3.2, 0.12, 2.2, lin('#0F5B3A', 1.3));
  const chip = lin('#15171C', 1.5);
  const rnd = (i) => ((Math.sin((seed + 1) * 91.7 + i * 37.3) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < 8; i++) {
    const w = 0.3 + 0.5 * rnd(i);
    lit.box(-1.3 + (i % 4) * 0.82 + 0.1 * rnd(i + 20), 0.12 + 0.07, -0.6 + Math.floor(i / 4) * 1.1 + 0.2 * rnd(i + 9), w, 0.14, 0.3 + 0.3 * rnd(i + 3), chip);
  }
  for (let i = 0; i < 3; i++) lit.place(-1.1 + i * 0.5, 0.12, 0.85, 0, 1, () => lit.cyl(0.14, 0.14, 0, 0.42, 8, lin(i === 1 ? '#2B6FD6' : '#1C1F26', 1.5)));
  const leds = [lin('#3DFF9A', 3), lin('#FF4258', 3), lin('#FFAA1F', 3)];
  for (let i = 0; i < 3; i++) {
    glow.fx(1, 0.5 + 1.5 * rnd(i + 40), rnd(i + 50), 0);
    glow.place(0.8 + i * 0.32, 0.13, 0.85, 0, 1, () => glow.cyl(0.09, 0.09, 0, 0.1, 6, leds[i]));
  }
  glow.fx(0);
}

function mug(lit) {
  const cream = lin('#E8E2D4');
  const volt = lin('#D9FF3A');
  lit.lathe([[1.12, 0], [1.3, 0.12], [1.3, 1.75], [1.3, 1.78], [1.3, 2.12], [1.3, 2.15], [1.3, 2.82], [1.24, 2.88], [1.16, 2.84], [1.12, 2.3]], 18,
    [cream, cream, cream, volt, volt, cream, cream, cream, mul(cream, 0.7), mul(cream, 0.5)]);
  lit.cyl(1.13, 1.13, 2.32, 2.32, 18, lin('#2A1408'), { caps: 1 });
  lit.push();
  lit.translate(1.3, 1.45, 0);
  lit.rotateX(Math.PI / 2);
  lit.torus(0.78, 0.15, 12, 6, cream, { arc: Math.PI, start: -Math.PI / 2 });
  lit.pop();
}

function solderingIron(lit, glow) {
  const steel = mul(STEEL, 0.9);
  lit.box(0, 0.1, 0, 3.4, 0.2, 2.0, lin('#2A2F3A', 1.4));
  for (let i = 0; i < 5; i++) {
    lit.push();
    lit.translate(-0.5 + i * 0.36, 0.2 + 0.62 + i * 0.1, 0);
    lit.rotateZ(Math.PI / 2 - 0.3);
    lit.torus(0.6 - i * 0.03, 0.06, 12, 4, steel);
    lit.pop();
  }
  // The iron rests in the coil, handle up and back.
  const a = [-2.7, 2.35, 0];
  const b = [0.1, 1.05, 0];
  const tip = [1.75, 0.45, 0];
  lit.beam(a, b, 0.3, 10, lin('#2F58C8'), { r1: 0.24 });
  lit.beam(b, tip, 0.12, 8, steel, { caps: 0 });
  glow.fx(2, 0.4, 0, 0.25);
  glow.beam(tip, [2.3, 0.26, 0], 0.11, 6, lin('#FF6A1F', 2.5), { r1: 0.01, caps: 0 });
  glow.fx(0);
}

function oscilloscope(lit, glow) {
  const body = lin('#2A2F3A', 1.5);
  lit.box(0, 3.3, 0, 9, 6, 5, body);
  for (const sx of [-3.6, 3.6]) for (const sz of [-1.8, 1.8]) lit.box(sx, 0.15, sz, 0.8, 0.3, 0.8, [0.02, 0.02, 0.02]);
  lit.box(-1.4, 3.5, 2.52, 5.0, 4.0, 0.1, lin('#0A0C10'));
  // Screen (front = +Z): dim phosphor, graticule, a bright trace.
  glow.quad([-3.5, 1.9, 2.6], [0.7, 1.9, 2.6], [0.7, 5.1, 2.6], [-3.5, 5.1, 2.6], lin('#0E3A22', 0.5));
  const grat = lin('#1E7A48', 0.45);
  for (let i = 1; i < 6; i++) glow.box(-3.5 + i * 0.7, 3.5, 2.61, 0.03, 3.2, 0.01, grat);
  for (let i = 1; i < 4; i++) glow.box(-1.4, 1.9 + i * 0.8, 2.61, 4.2, 0.03, 0.01, grat);
  const pts = [];
  for (let i = 0; i <= 28; i++) {
    const u = i / 28;
    pts.push([-3.4 + u * 4.0, 3.5 + 1.05 * Math.sin(u * TAU * 2.5) * (0.55 + 0.45 * Math.sin(u * TAU * 0.5)), 2.63]);
  }
  glow.fx(2, 0.7, 0, 0.3);
  glow.tube(pts, 0.05, 4, lin('#5CFF9A', 2.6));
  glow.fx(0);
  // Knobs and two status LEDs.
  for (let i = 0; i < 6; i++) {
    lit.push();
    lit.translate(1.9 + (i % 2) * 1.5, 1.6 + Math.floor(i / 2) * 1.4, 2.5);
    lit.rotateX(Math.PI / 2);
    lit.cyl(0.42, 0.36, 0, 0.4, 10, lin('#8A8F9A'));
    lit.pop();
  }
  glow.fx(1, 0.8, 0.2, 0);
  glow.box(1.9, 5.5, 2.52, 0.25, 0.25, 0.06, lin('#FFAA1F', 3));
  glow.fx(0);
  glow.box(3.4, 5.5, 2.52, 0.25, 0.25, 0.06, lin('#3DFF9A', 3));
}

// ---- the landmark ----

function anglepoise(kit, sc, track, dims) {
  const { lit, glow, groundY } = kit;
  const p0 = track.pieces && track.pieces[0];
  const len0 = p0 && p0.t === 'S' ? p0.len : 60;
  const sL = Math.min(Math.max(0.45 * len0, 30), 70);
  const side = sc.outerSide(sL);
  const ideal = sc.beside(sL, side * (dims.W + 42));
  const site = sc.findSite(ideal.x, ideal.z, 5.5, 40, { maxR: 160 });
  if (!site) return null;
  const tgt = sc.beside(sL, side * (dims.W + 14));
  let dx = tgt.x - site.x;
  let dz = tgt.z - site.z;
  const full = Math.hypot(dx, dz) || 1;
  dx /= full;
  dz /= full;
  // Reach toward the track, but never hang the head over a deck (overhead camera).
  let reach = Math.min(full, 36);
  while (reach > 8 && sc.exactDist(site.x + dx * reach, site.z + dz * reach) < dims.W + 12.5) reach -= 2;
  const yaw = yawTo(0, 0, dx, dz);
  const J0 = [0, 2.2];
  const J2 = [reach - 3.0, 35.2];
  const span = Math.hypot(J2[0] - J0[0], J2[1] - J0[1]);
  const arm = Math.max(0.56 * span, 24);
  const half = span / 2;
  const off = Math.sqrt(Math.max(arm * arm - half * half, 1));
  const ux = (J2[0] - J0[0]) / span;
  const uy = (J2[1] - J0[1]) / span;
  const J1 = [(J0[0] + J2[0]) / 2 - uy * off, (J0[1] + J2[1]) / 2 + ux * off];
  const axis = [0.41, -0.912];
  const mouth = [J2[0] + axis[0] * 6.6, J2[1] + axis[1] * 6.6];
  const red = lin('#C8352B');
  const dark = lin('#20242C', 1.4);
  const steel = mul(STEEL, 0.9);
  placeBoth(lit, glow, site.x, groundY, site.z, yaw, 1, () => {
    lit.cyl(3.8, 3.5, 0, 0.8, 20, dark);
    lit.cyl(1.3, 1.1, 0.8, 2.2, 12, red);
    const joint = (j, r) => {
      lit.push();
      lit.translate(j[0], j[1], -1.25);
      lit.rotateX(Math.PI / 2);
      lit.cyl(r, r, 0, 2.5, 12, steel);
      lit.pop();
    };
    joint(J0, 0.9);
    joint(J1, 1.0);
    joint(J2, 0.9);
    for (const z of [-0.85, 0.85]) {
      lit.bar([J0[0], J0[1], z], [J1[0], J1[1], z], 0.42, 0.42, red);
      lit.bar([J1[0], J1[1], z], [J2[0], J2[1], z], 0.42, 0.42, red);
    }
    // Springs: from a lug on the pedestal to a third of the way up the lower arm, and across the elbow.
    const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0];
    lit.beam([1.6, 2.6, 0], at(J0, J1, 0.42), 0.24, 6, steel);
    lit.beam(at(J0, J1, 0.8), at(J1, J2, 0.24), 0.2, 6, steel);
    // Shade: enamel outside, glowing inside, the bulb the brightest thing in the room.
    lit.push();
    glow.push();
    lit.aim([J2[0], J2[1], 0], [mouth[0], mouth[1], 0]);
    glow.aim([J2[0], J2[1], 0], [mouth[0], mouth[1], 0]);
    lit.cyl(1.0, 1.5, -0.6, 0.6, 12, red);
    lit.cyl(1.5, 5.2, 0.6, 6.6, 20, red, { caps: 0 });
    lit.push();
    lit.translate(0, 6.6, 0);
    lit.torus(5.2, 0.14, 20, 4, mul(red, 0.7));
    lit.pop();
    glow.cyl(1.45, 5.12, 0.65, 6.55, 20, lin('#FFD9A8', 1.1), { caps: 0, inside: true, rgbTop: lin('#FFD9A8', 2.2) });
    glow.translate(0, 3.9, 0);
    glow.sphere(1.15, 12, 8, lin('#FFE6C4', 6));
    lit.pop();
    glow.pop();
  });
  // World positions of the mouth and of the point where the lamp's axis meets the table.
  const world = (lx, ly) => [site.x + dx * lx, groundY + ly, site.z + dz * lx];
  const m = world(mouth[0], mouth[1]);
  const run = mouth[1] / -axis[1];
  const spot = world(mouth[0] + axis[0] * run, 0);
  kit.cone(m, [spot[0], groundY + 0.3, spot[2]], 5.0, 23, lin('#FFD9A8', 0.085));
  kit.shadow(site.x, site.z, 5.2);
  kit.collider('lamp-base', site.x, site.z, 4.4, groundY, groundY + 3);
  for (const [a, b] of [[J0, J1], [J1, J2]]) {
    for (let i = 0; i <= 6; i++) {
      const lx = a[0] + (b[0] - a[0]) * (i / 6);
      const ly = a[1] + (b[1] - a[1]) * (i / 6);
      const w = world(lx, ly);
      kit.collider('lamp-arm', w[0], w[2], 2.2, w[1] - 3.2, w[1] + 3.2);
    }
  }
  const head = world(J2[0] + axis[0] * 3.6, J2[1] + axis[1] * 3.6);
  kit.collider('lamp-head', head[0], head[2], 6.2, m[1] - 2.8, groundY + J2[1] + 1.8);
  return { base: site, spot, mouth: m };
}

/**
 * Build the Workbench around a track.
 * @param {object} ctx venue build context (src/render/sky.js)
 * @returns {object} VenueInstance
 */
export function build(ctx) {
  const { track, geom, bounds, groundY } = ctx;
  const dims = geom.dims;
  const kit = createVenueKit(ctx, 'workshop', { backdropFog: 0.42 });
  const sc = createScatter(track, dims, bounds, 'workshop');
  const rng = sc.rng;
  const { lit, glow } = kit;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const hx = (bounds.maxX - bounds.minX) / 2;
  const hz = (bounds.maxZ - bounds.minZ) / 2;
  const onTable = (x, z) => sc.outside(x, z) < TABLE - 5 && Math.abs(x - cx) < hx + TABLE - 5 && Math.abs(z - cz) < hz + TABLE - 5;

  kit.ground(GROUND_WORKSHOP, { margin: TABLE, fade: [300, 400], a: '#24594A', b: '#3F8C70', c: '#8A5A32', p: [MAT, 0, 0, 0] });
  // The table's edge: a 3 m slab of plywood, then the dark.
  const wood = lin('#6B4424');
  const ex = hx + TABLE;
  const ez = hz + TABLE;
  lit.box(cx, groundY - 1.52, cz + ez + 0.01, 2 * ex, 3, 0.02, wood, { top: false, bottom: false });
  lit.box(cx, groundY - 1.52, cz - ez - 0.01, 2 * ex, 3, 0.02, wood, { top: false, bottom: false });
  lit.box(cx + ex + 0.01, groundY - 1.52, cz, 0.02, 3, 2 * ez, wood, { top: false, bottom: false });
  lit.box(cx - ex - 0.01, groundY - 1.52, cz, 0.02, 3, 2 * ez, wood, { top: false, bottom: false });

  // ---- landmark and pools ----
  const lamp = anglepoise(kit, sc, track, dims);
  const pools = [];
  const start = sc.beside(20, 0);
  const lampSpot = lamp ? lamp.spot : [start.x, groundY, start.z];
  pools.push({ x: lampSpot[0], y: groundY, z: lampSpot[2], color: '#FFC98A', intensity: 1.75, r: 48 });
  const thirds = boxThirds(bounds).sort((a, b) => ((b.x - lampSpot[0]) ** 2 + (b.z - lampSpot[2]) ** 2) - ((a.x - lampSpot[0]) ** 2 + (a.z - lampSpot[2]) ** 2));
  for (const t of thirds.slice(0, 2)) {
    pools.push({ x: t.x, y: groundY, z: t.z, color: '#FFD9A8', intensity: 1.0, r: 60 });
    // The pendant itself: high above every camera, a shade on a cord with a faint shaft under it.
    const y = groundY + 68;
    lit.place(t.x, y, t.z, 0, 1, () => {
      lit.cyl(8.5, 2.2, 0, 5, 20, lin('#1E3A34', 1.4), { caps: 0 });
      lit.cyl(2.2, 1.2, 5, 7, 12, lin('#20242C'));
      lit.cyl(0.18, 0.18, 7, 60, 5, [0.01, 0.01, 0.012], { caps: 0 });
    });
    glow.place(t.x, y, t.z, 0, 1, () => {
      glow.cyl(8.4, 2.1, 0.05, 4.95, 20, lin('#FFD9A8', 0.9), { caps: 0, inside: true, rgbTop: lin('#FFD9A8', 2.0) });
      glow.translate(0, 2.4, 0);
      glow.sphere(1.5, 10, 6, lin('#FFE6C4', 5));
    });
    kit.cone([t.x, y, t.z], [t.x, groundY + 0.3, t.z], 8.4, 36, lin('#FFD9A8', 0.035));
    kit.collider('pendant', t.x, t.z, 9, y - 0.5, y + 60);
  }

  // ---- oscilloscope at the back of the table (far class) ----
  const scope = sc.place({ count: 1, r: 6.5, h: 7, outside: [MAT + 12, TABLE - 12], where: onTable, scale: [1, 1], yaw: (x, z) => faceTo(x, z, cx, cz) })[0];
  if (scope) {
    placeBoth(lit, glow, scope.x, groundY, scope.z, scope.yaw, 1, () => oscilloscope(lit, glow));
    kit.shadow(scope.x, scope.z, 7.5);
    kit.collider('oscilloscope', scope.x, scope.z, 5.6, groundY, groundY + 6.4);
    const fx = Math.sin(scope.yaw);
    const fz = Math.cos(scope.yaw);
    pools.push({ x: scope.x + fx * 9, y: groundY, z: scope.z + fz * 9, color: '#5CFF9A', intensity: 0.4, r: 18 });
  }

  // ---- hero props: the mug and the soldering iron, inside hairpins when there are any, else near the start ----
  const heroes = heroSites(sc, track, dims).filter((h) => h.r >= 2.4 && sc.isFree(h.x, h.z, 2.2));
  const heroSpots = heroes.slice(0, 2).map((h) => { sc.reserve(h.x, h.z, 3); return { x: h.x, z: h.z, yaw: rng.next() * TAU }; });
  const nearStart = (x, z) => onTable(x, z) && (x - start.x) ** 2 + (z - start.z) ** 2 < 150 * 150;
  for (const extra of sc.place({ count: 2 - heroSpots.length, r: 2.6, h: 2.9, band: [3, 18], where: nearStart, scale: [1, 1] })) heroSpots.push(extra);
  heroSpots.forEach((h, i) => kit.prop((l, gl) => {
    placeBoth(l, gl, h.x, groundY, h.z, h.yaw, 1, () => (i === 0 ? mug(l) : solderingIron(l, gl)));
    kit.shadow(h.x, h.z, i === 0 ? 2.1 : 2.6);
    kit.collider(i === 0 ? 'mug' : 'soldering-iron', h.x, h.z, 2.9, groundY, groundY + 2.9);
  }));

  // ---- the steel ruler beside the longest straight ----
  const longest = sc.straights()[0];
  const rp = sc.beside(longest.mid, longest.out * (sc.edge + 2.2));
  if (sc.isFreeLine(rp.x, rp.z, rp.heading, 4.8, 0.6)) {
    sc.reserveLine(rp.x, rp.z, rp.heading, 4.8, 1.2);
    kit.prop((l) => {
      l.place(rp.x, groundY, rp.z, rp.heading, 1, () => {
        l.box(0, 0.035, 0, 9.6, 0.07, 0.8, lin('#C9CED8'));
        for (let i = 1; i < 30; i++) l.box(-4.8 + i * 0.32, 0.072, 0.4 - (i % 5 ? 0.11 : 0.2), 0.035, 0.005, i % 5 ? 0.22 : 0.4, [0.03, 0.03, 0.03]);
      });
      kit.collider('ruler', rp.x, rp.z, 4.9, groundY, groundY + 0.1);
    });
  }

  // ---- mid props (tall ones keep clear of every camera path by the scatter's rule) ----
  const mid = [26, 90];
  const tins = sc.place({ count: 7, r: 1.9, h: 3.6, band: mid, where: onTable });
  const boards = sc.place({ count: 3, r: 1.9, h: 0.6, band: [6, 60], where: onTable });
  const drivers = sc.place({ count: 3, r: 0.6, len: 3.4, h: 1.1, band: [4, 70], where: onTable });
  const spools = sc.place({ count: 3, r: 1.0, h: 1.3, band: [4, 70], where: onTable });
  const cuts = sc.place({ count: 8, r: 0.8, len: 2.2, h: 0.8, band: [8, 90], where: onTable });
  const pencils = sc.place({ count: 7, r: 0.4, len: 3.1, h: 0.5, band: [1, 30], where: onTable, scale: [1, 1] });
  const cells = sc.place({ count: 10, r: 0.5, len: 1.3, h: 2.6, band: [1, 26], where: onTable, scale: [1, 1] });
  sc.byImportance(tins).forEach((p, i) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => paintTin(l, PAINTS[(i * 3 + Math.floor(p.v * 8)) % PAINTS.length]));
    kit.shadow(p.x, p.z, 2.5 * p.scale);
    kit.collider('paint-tin', p.x, p.z, 1.95 * p.scale, groundY, groundY + 3.6 * p.scale);
  }));
  sc.byImportance(pencils).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => pencil(l, p.v));
    kit.shadow(p.x, p.z, 3.3, 0.5, p.yaw);
    kit.collider('pencil', p.x, p.z, 3.2, groundY, groundY + 0.45);
  }));
  sc.byImportance(boards).forEach((p, i) => kit.prop((l, gl) => {
    placeBoth(l, gl, p.x, groundY, p.z, p.yaw, p.scale, () => circuitBoard(l, gl, i));
    kit.shadow(p.x, p.z, 2.3 * p.scale, 1.7 * p.scale, p.yaw);
    kit.collider('circuit-board', p.x, p.z, 2.0 * p.scale, groundY, groundY + 0.6);
  }));
  sc.byImportance(drivers).forEach((p, i) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => screwdriver(l, ['#D9362B', '#F2B632', '#2F58C8'][i % 3]));
    kit.shadow(p.x, p.z, 3.6 * p.scale, 0.7, p.yaw);
    kit.collider('screwdriver', p.x, p.z, 3.5 * p.scale, groundY, groundY + 1.1);
  }));
  sc.byImportance(cells).forEach((p) => kit.prop((l) => {
    const standing = p.v < 0.5;
    l.push();
    l.translate(p.x, groundY, p.z);
    l.rotateY(p.yaw);
    if (!standing) { l.translate(-1.2, 0.36, 0); l.rotateZ(-Math.PI / 2); }
    battery(l);
    l.pop();
    kit.collider('battery', p.x, p.z, standing ? 0.4 : 1.3, groundY, groundY + (standing ? 2.5 : 0.75));
  }));
  sc.byImportance(spools).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => solderSpool(l));
    kit.shadow(p.x, p.z, 1.3 * p.scale);
    kit.collider('solder-spool', p.x, p.z, 1.05 * p.scale, groundY, groundY + 1.35 * p.scale);
  }));
  sc.byImportance(cuts).forEach((p) => kit.prop((l) => {
    const len = 2 + 3 * p.v;
    l.place(p.x, groundY, p.z, p.yaw, 1, () => {
      l.box(0, 0.4, 0, len, 0.8, 1.2, lin('#8A5A30'), { bottom: false });
      l.box(len / 2 + 0.004, 0.4, 0, 0.004, 0.78, 1.18, lin('#B98852'), { bottom: false, top: false });
    });
    kit.shadow(p.x, p.z, len * 0.62, 0.9, p.yaw);
    kit.collider('offcut', p.x, p.z, len / 2 + 0.3, groundY, groundY + 0.8);
  }));

  // ---- near props: instanced hardware ----
  const tints = [STEEL, lin('#B8923A'), lin('#4A4F58'), mul(STEEL, 1.25)];
  const nuts = sc.byImportance(sc.place({ count: 64, r: 0.4, h: 0.3, band: [0.5, 30], where: onTable, gap: 0.3 }));
  nuts.forEach((p) => { p.tint = tints[Math.floor(p.v * 4) % 4]; });
  kit.instances('nut', { lit: nutGeom() }, nuts);
  const screws = sc.byImportance(sc.place({ count: 36, r: 0.4, len: 1.3, h: 0.7, band: [0.5, 34], where: onTable, gap: 0.3 }));
  screws.forEach((p) => { p.tint = tints[Math.floor(p.v * 3) % 3 === 1 ? 1 : 0]; });
  kit.instances('screw', { lit: screwGeom() }, screws);

  // ---- backdrop: the moonlit window dead ahead of the grid, shelves with standby LEDs round the room ----
  const head = sc.beside(0, 0);
  const wx = cx + head.fx * 470;
  const wz = cz + head.fz * 470;
  const back = kit.backdrop;
  back.place(wx, groundY + 20, wz, faceTo(wx, wz, cx, cz), 1, () => {
    // Local +Z faces the track. 60 × 90 m of glass in five tall lights, four mullions, one transom.
    const pane = lin('#6F8CFF', 0.8);
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 2; j++) {
        const x0 = -30 + i * 12.2 + 0.9;
        const y0 = j * 45.6 + 0.9;
        back.quad([x0, y0, 0], [x0 + 10.6, y0, 0], [x0 + 10.6, y0 + 43.2, 0], [x0, y0 + 43.2, 0], mul(pane, 0.55 + 0.3 * j), mul(pane, 0.8 + 0.4 * j));
      }
    }
    back.quad([-33, -3, -0.5], [33, -3, -0.5], [33, 95, -0.5], [-33, 95, -0.5], lin('#3A3D48'));
  });
  // Shelf units and their boards: display about #1F2740 / #2F3759 (see the note at the sky colours).
  const shelf = lin('#3E414C');
  const board = lin('#44485A');
  for (let k = 0; k < 6; k++) {
    const a = Math.atan2(-head.fz, head.fx) + (k + 1) * (TAU / 7) + (rng.next() - 0.5) * 0.3;
    const dist = 330 + 110 * rng.next();
    const sx = cx + Math.cos(a) * dist;
    const sz = cz - Math.sin(a) * dist;
    const w = 130 + 80 * rng.next();
    const h = 150 + 110 * rng.next();
    back.place(sx, groundY - 60, sz, faceTo(sx, sz, cx, cz), 1, () => {
      back.quad([-w / 2, 0, 0], [w / 2, 0, 0], [w / 2, h, 0], [-w / 2, h, 0], shelf);
      for (let j = 1; j < 5; j++) back.quad([-w / 2, 60 + j * 38, 0.5], [w / 2, 60 + j * 38, 0.5], [w / 2, 62.5 + j * 38, 0.5], [-w / 2, 62.5 + j * 38, 0.5], board);
      back.fx(1, 0.25 + 0.3 * rng.next(), rng.next(), 0);
      back.box(-w * 0.3 + w * 0.5 * rng.next(), 84 + 38 * rng.int(3), 1, 2.4, 2.4, 0.5, lin('#FF4258', 3));
      back.fx(0);
      back.box(w * 0.1 + w * 0.3 * rng.next(), 84 + 38 * rng.int(3), 1, 2.4, 2.4, 0.5, lin('#3DFF9A', 3));
    });
  }

  if (lamp) {
    const warm = lin('#FFC98A', 1.75);
    kit.onUpdate((time) => {
      // The lamp's pool breathes a little (a filament, not a flicker): ±2 %.
      const k = 1 + 0.015 * Math.sin(time * 1.7) + 0.008 * Math.sin(time * 4.3);
      ctx.shared.uPoolCol.value[0].set(warm[0] * k, warm[1] * k, warm[2] * k);
    });
  }

  return kit.finish({
    pools,
    sky: { glow: { color: '#3A4E9A', dir: [head.fx, head.fz], width: 5, gain: 0.32 } },
  });
}
