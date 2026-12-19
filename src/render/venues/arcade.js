// Voltline render — venue "Neon Arcade" (04 §6.5): closing time in an arcade. Blacklight carpet with glowing
// confetti, two rows of cabinets as tall as office blocks with their screens still running, a prize crane in the
// far corner, tokens and gumballs on the floor. Loud, saturated, playful.

import { createPropBuilder, lin, mul } from '../geom/propGeom.js';
import { createScatter } from './scatter.js';
import { createVenueKit, placeBoth } from './props.js';
import { GROUND_ARCADE, SKY_ARCADE } from './shaders.js';
import { heroSites, faceTo } from './kitbits.js';

const TAU = Math.PI * 2;

/** VenueStyle (04 §6.5). */
export const style = Object.freeze({
  id: 'arcade', name: 'Neon Arcade',
  sky: { top: '#0A0318', horizon: '#2A0B4A', bottom: '#05020C', stars: 0, glow: null },
  fog: { color: '#1A0A30', density: 0.0055 },
  hemi: { sky: '#6A3CFF', ground: '#1A0630', intensity: 0.70 },
  key: { color: '#FF7AE0', intensity: 1.1, dir: [-0.3, -1.0, 0.4] },
  pools: [],
  rails: ['#FF3DAE', '#2DE2FF', '#FFE14A', '#7CFF6B'],
  neonL: '#FF3DAE', neonR: '#2DE2FF', rim: '#B07CFF',
  barrier: '#1A1238', kerbA: '#FF3DAE', kerbB: '#2DE2FF',
  road: { albedo: '#0B0A14', rough: 0.16, env: 1.2 },
  slick: { name: 'spilled soda', albedo: '#3A0A2A', rough: 0.05, irid: 0 },
  support: { style: 'chrome', color: '#C9CED8' },
  // contrast 1.04, not 04's 1.08: the grade pivots about 0.5 in linear light and 1.08 turns the carpet between
  // the glowing shapes pure black (every channel under 3.7 % is clipped).
  grade: { exposure: 0.95, saturation: 1.18, contrast: 1.04, lift: '#12062A', gain: '#FFE8FF', vignette: 0.48 },
  bloom: { strength: 1.05 },
  smoke: '#B07CFF',
  music: { bpm: 128, root: 'A', scale: 'minor' },
  ambience: 'arcade',
});

const NEONS = ['#FF3DAE', '#2DE2FF', '#FFE14A', '#7CFF6B', '#9B6CFF', '#FF8A1F'];

// ---- recipes ----

/** One cabinet, 18 × 54 × 22 m, front = local +Z, standing on y = 0. */
function cabinet(lit, glow, hex, seed) {
  const tint = lin(hex);
  const shell = lin('#3A2C78', 1.5);
  const dark = lin('#1A1438', 1.5);
  lit.box(0, 10, 0, 18, 20, 22, shell);
  lit.box(0, 37, -3, 18, 34, 16, shell);
  lit.box(0, 21.2, 8, 18, 2.4, 6, dark); // control deck
  lit.box(0, 53, 1.5, 18.6, 4.4, 9.6, dark); // marquee hood
  lit.box(0, 34.5, 4.6, 16.4, 14.4, 1.2, dark); // bezel
  // Side art: two slanted neon bars on each flank.
  for (const sx of [-9.06, 9.06]) {
    for (let k = 0; k < 2; k++) {
      const y0 = 8 + k * 9;
      const a = [sx, y0, -9];
      const b = [sx, y0 + 16, 4];
      glow.push();
      const len = glow.aim(a, b);
      glow.box(0, len / 2, 0, 0.1, len, 1.1, mul(tint, k ? 1.3 : 2.0));
      glow.pop();
    }
  }
  // Screen 14 × 11 m, tilted back.
  glow.push();
  glow.translate(0, 34.5, 5.46);
  glow.rotateX(-0.04);
  glow.fx(4, 0, 0, seed);
  glow.quad([-7, -5.5, 0], [7, -5.5, 0], [7, 5.5, 0], [-7, 5.5, 0], mul(tint, 2.4), undefined, true);
  glow.fx(0);
  glow.pop();
  // Marquee and coin slots.
  glow.quad([-8.2, 46.2, 6.35], [8.2, 46.2, 6.35], [8.2, 50.6, 6.35], [-8.2, 50.6, 6.35], mul(tint, 1.3), mul(tint, 2.6));
  glow.fx(1, 0.6 + (seed % 3) * 0.25, seed * 0.37, 0);
  for (const sx of [-2, 2]) glow.box(sx, 12, 11.06, 1.2, 2.4, 0.1, lin('#FFE14A', 2.2));
  glow.fx(0);
  // Buttons on the deck.
  for (let i = 0; i < 4; i++) glow.box(-4.5 + i * 3, 22.45, 8.2, 1.1, 0.12, 1.1, lin(NEONS[(i + (seed | 0)) % NEONS.length], 1.8));
  lit.place(-7, 22.4, 8, 0, 1, () => { lit.cyl(0.25, 0.25, 0, 2.6, 6, dark); lit.translate(0, 3.2, 0); lit.sphere(0.9, 8, 5, lin('#FF3344')); });
}

function tokenGeom() {
  const g = createPropBuilder();
  g.cyl(0.62, 0.62, 0, 0.1, 14, [1, 1, 1]);
  g.cyl(0.42, 0.42, 0.1, 0.106, 14, [0.55, 0.55, 0.55], { caps: 1 });
  g.cyl(0.16, 0.16, 0.106, 0.11, 6, [1.1, 1.1, 1.1], { caps: 1, smooth: false });
  return g.finish();
}

function gumballGeom() {
  const g = createPropBuilder();
  g.translate(0, 0.62, 0);
  g.sphere(0.62, 12, 7, [1, 1, 1]);
  return g.finish();
}

function capsule(lit, hex) {
  lit.push();
  lit.translate(0, 0.9, 0);
  lit.rotateZ(0.5);
  lit.sphere(0.9, 12, 8, lin(hex), { rgbTop: lin('#E9F0FF') });
  lit.cyl(0.92, 0.92, -0.06, 0.06, 12, lin('#F3F6FF'), { caps: 0 });
  lit.pop();
}

function ticketStrip(lit, n, wave) {
  const yel = lin('#FFE14A');
  let x = 0;
  let z = 0;
  let a = 0;
  for (let i = 0; i < n; i++) {
    a += Math.sin(i * 1.3 + wave) * 0.42;
    const lift = i === n - 1 ? 0.35 : 0;
    lit.push();
    lit.translate(x, 0.03 + lift * 0.4, z);
    lit.rotateY(a);
    lit.rotateZ(lift);
    lit.box(0.8, 0, 0, 1.56, 0.03, 0.8, mul(yel, i % 2 ? 0.85 : 1));
    lit.box(0.8, 0.018, 0, 0.9, 0.004, 0.3, lin('#B8402A'));
    lit.pop();
    x += Math.cos(a) * 1.6;
    z -= Math.sin(a) * 1.6;
  }
}

function cartridge(lit, hex) {
  const grey = lin('#6B7696');
  lit.box(0, 0.25, 0, 2.2, 0.5, 3.0, grey);
  lit.box(0, 0.25, -1.62, 1.5, 0.4, 0.3, mul(grey, 0.6));
  lit.box(0, 0.505, 0.25, 1.7, 0.01, 1.9, lin(hex));
  lit.box(0, 0.512, 0.25, 1.1, 0.01, 0.5, lin('#F3F6FF'));
}

/** Neon sign on two posts, 2.8 m tall: an arrow (kind 0) or a zigzag (kind 1). Front = local +Z, pointing +X. */
function neonSign(lit, glow, hex, hex2, kind, seed) {
  const post = lin('#14121E', 1.6);
  for (const sx of [-1.9, 1.9]) lit.cyl(0.09, 0.09, 0, 2.7, 6, post, { smooth: false });
  lit.box(0, 1.85, -0.08, 4.4, 1.9, 0.08, lin('#0B0A14', 1.4));
  glow.fx(3, 0, 0, seed);
  const c = lin(hex, 3);
  if (kind === 0) {
    glow.tube([[-1.8, 1.85, 0.1], [1.2, 1.85, 0.1]], 0.085, 5, c);
    glow.tube([[0.5, 2.55, 0.1], [1.75, 1.85, 0.1], [0.5, 1.15, 0.1]], 0.085, 5, c);
  } else {
    glow.tube([[-1.8, 1.3, 0.1], [-0.9, 2.4, 0.1], [0, 1.3, 0.1], [0.9, 2.4, 0.1], [1.8, 1.3, 0.1]], 0.085, 5, c);
  }
  glow.fx(0);
  glow.tube([[-2.05, 1.0, 0.1], [2.05, 1.0, 0.1], [2.05, 2.7, 0.1], [-2.05, 2.7, 0.1]], 0.05, 4, lin(hex2, 1.6), true);
}

function joystick(lit) {
  lit.box(0, 0.25, 0, 1.7, 0.5, 1.7, lin('#14121E', 1.8));
  lit.cyl(0.34, 0.22, 0.5, 0.7, 10, lin('#2A2440', 1.5));
  lit.push();
  lit.translate(0, 0.6, 0);
  lit.rotateZ(0.22);
  lit.cyl(0.11, 0.11, 0, 1.5, 6, lin('#9AA3AD'), { caps: 0 });
  lit.translate(0, 1.9, 0);
  lit.sphere(0.55, 10, 6, lin('#FF3344'));
  lit.pop();
}

function sodaCup(lit) {
  const white = lin('#F3F6FF');
  const pink = lin('#FF3DAE');
  lit.lathe([[1.2, 0], [1.27, 1.2], [1.3, 1.25], [1.38, 2.6], [1.41, 2.65], [1.5, 4.7], [1.56, 4.75], [1.56, 4.95], [1.3, 5.05]], 14,
    [white, white, pink, pink, white, white, white, white, white], { capTop: true });
  lit.beam([0.35, 4.9, 0.2], [1.1, 7.2, 0.5], 0.11, 6, pink);
}

/** The prize crane, 40 × 60 × 40 m, front = local +Z. Returns nothing; the claw is a separate animated mesh. */
function crane(lit, glow) {
  const chrome = lin('#C9CED8', 0.8);
  const body = lin('#FFC83D', 0.8);
  lit.box(0, 9, 0, 40, 18, 40, body);
  lit.box(0, 9, 20.1, 30, 8, 0.4, lin('#C8352B'));
  lit.box(0, 58, 0, 42, 4, 42, lin('#C8352B'));
  for (const sx of [-19.4, 19.4]) for (const sz of [-19.4, 19.4]) lit.box(sx, 37, sz, 1.2, 38, 1.2, chrome);
  for (const sz of [-19.4, 19.4]) lit.box(0, 55.4, sz, 38, 1.2, 1.2, chrome);
  for (const sx of [-19.4, 19.4]) lit.box(sx, 55.4, 0, 1.2, 1.2, 38, chrome);
  // Prize pile on the floor of the glass box.
  const cols = NEONS.map((h) => lin(h, 0.9));
  for (let i = 0; i < 20; i++) {
    const a = i * 2.399;
    const r = 3 + 12 * Math.sqrt((i + 0.5) / 20);
    lit.push();
    lit.translate(Math.cos(a) * r, 18 + 2.4 + (i % 3) * 1.1, Math.sin(a) * r);
    lit.sphere(2.6 + (i % 4) * 0.3, 8, 5, cols[i % cols.length], { rgbTop: lin('#F3F6FF', 0.9) });
    lit.pop();
  }
  // Light strips under the roof and round the coin panel.
  glow.box(0, 55.9, 0, 30, 0.2, 30, lin('#FFE9A8', 1.6), { top: false });
  glow.fx(2, 0.5, 0, 0.5);
  glow.box(0, 9, 20.35, 31, 8.8, 0.1, lin('#FFE14A', 1.2));
  glow.fx(0);
  for (const sx of [-20.05, 20.05]) glow.box(sx, 37, 20.05, 0.5, 36, 0.5, lin('#FF3DAE', 2.2));
}

function clawGeom() {
  const g = createPropBuilder();
  const chrome = lin('#C9CED8', 0.9);
  g.cyl(0.35, 0.35, 0, 28.5, 6, lin('#3A3F4A'), { caps: 0 });
  g.box(0, 0, 0, 3.2, 1.6, 3.2, chrome);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU;
    const c = Math.cos(a);
    const s = Math.sin(a);
    g.bar([c * 1.2, -0.6, s * 1.2], [c * 4.6, -4.2, s * 4.6], 0.6, 0.6, chrome);
    g.bar([c * 4.6, -4.2, s * 4.6], [c * 2.6, -8.4, s * 2.6], 0.5, 0.5, chrome);
  }
  return g.finish();
}

/**
 * Build the Neon Arcade around a track.
 * @param {object} ctx venue build context (src/render/sky.js)
 * @returns {object} VenueInstance
 */
export function build(ctx) {
  const { THREE, track, geom, bounds, groundY } = ctx;
  const dims = geom.dims;
  const kit = createVenueKit(ctx, 'arcade', { backdropFog: 0.33, glowFog: 0.62 });
  const sc = createScatter(track, dims, bounds, 'arcade');
  const rng = sc.rng;
  const { lit, glow } = kit;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const hx = (bounds.maxX - bounds.minX) / 2;
  const hz = (bounds.maxZ - bounds.minZ) / 2;

  kit.ground(GROUND_ARCADE, { margin: 420, fade: [230, 380], a: '#34206A', p: [0.42, 0, 0, 0] });
  kit.skyExtras(SKY_ARCADE, { a: '#FF3DAE', b: '#2DE2FF', c: '#FFE14A', p: [0.42, 0, 0, 0] });

  // ---- landmark: two cabinet rows and the crane ----
  // Work in a frame where u runs along the box's long axis and v across it.
  const long = hx >= hz;
  const hu = long ? hx : hz;
  const hv = long ? hz : hx;
  const P = (u, v) => (long ? [cx + u, cz + v] : [cx + v, cz + u]);
  const head = sc.beside(0, 0);
  const startU = long ? head.x - cx : head.z - cz;
  const startV = long ? head.z - cz : head.x - cx;
  const fu = long ? head.fx : head.fz;
  const signA = startV >= 0 ? -1 : 1; // row A stands across the infield from the start straight
  const signB = fu >= 0 ? 1 : -1; // row B closes the end the start straight points at
  const pools = [];
  let serial = 0;
  const row = (count, at, facing, pitch) => {
    for (let i = 0; i < count; i++) {
      const [x, z] = at((i - (count - 1) / 2) * pitch);
      const hex = NEONS[serial % NEONS.length];
      const yaw = facing + (rng.next() - 0.5) * 0.05;
      placeBoth(lit, glow, x, groundY, z, yaw, 1, () => cabinet(lit, glow, hex, 1 + serial * 1.37));
      kit.shadow(x, z, 17, 20, yaw);
      kit.collider('cabinet', x, z, 15, groundY, groundY + 56);
      sc.reserve(x, z, 16);
      serial++;
    }
  };
  const nA = Math.max(6, Math.min(10, Math.floor((2 * hu) / 30)));
  const vA = signA * (hv + 60 + 11);
  const pA = P(0, vA);
  row(nA, (o) => P(o, vA), faceTo(pA[0], pA[1], ...P(0, 0)), 26);
  const poolA = P(0, signA * (hv + 22));
  pools.push({ x: poolA[0], y: groundY, z: poolA[1], color: '#FF3DAE', intensity: 1.3, r: 56 });
  const nB = Math.max(4, Math.min(6, Math.floor((2 * hv) / 30)));
  const uB = signB * (hu + 64 + 11);
  const pB = P(uB, 0);
  row(nB, (o) => P(uB, o), faceTo(pB[0], pB[1], ...P(0, 0)), 26);
  const poolB = P(signB * (hu + 18), 0);
  pools.push({ x: poolB[0], y: groundY, z: poolB[1], color: '#2DE2FF', intensity: 1.1, r: 54 });

  const cr = P(-signB * (hu + 52), -signA * (hv + 52));
  const crYaw = faceTo(cr[0], cr[1], cx, cz);
  placeBoth(lit, glow, cr[0], groundY, cr[1], crYaw, 1, () => crane(lit, glow));
  kit.shadow(cr[0], cr[1], 36);
  kit.collider('crane', cr[0], cr[1], 30, groundY, groundY + 61);
  sc.reserve(cr[0], cr[1], 32);
  const toC = [(cx - cr[0]), (cz - cr[1])];
  const dC = Math.hypot(toC[0], toC[1]) || 1;
  const poolC = [cr[0] + (toC[0] / dC) * 44, cr[1] + (toC[1] / dC) * 44];
  pools.push({ x: poolC[0], y: groundY, z: poolC[1], color: '#FFE14A', intensity: 0.9, r: 34 });
  kit.cone([cr[0] + (toC[0] / dC) * 21, groundY + 56, cr[1] + (toC[1] / dC) * 21], [poolC[0], groundY + 0.3, poolC[1]], 5, 26, lin('#FFE14A', 0.07));
  // The claw: one animated mesh drifting on a 14 s Lissajous inside the box, dipping every 20 s.
  const claw = new THREE.Mesh(kit.own(new THREE.BufferGeometry()), kit.propMat);
  {
    const cg = clawGeom();
    claw.geometry.setAttribute('position', new THREE.BufferAttribute(cg.positions, 3));
    claw.geometry.setAttribute('normal', new THREE.BufferAttribute(cg.normals, 3));
    claw.geometry.setAttribute('color', new THREE.BufferAttribute(cg.colors, 3));
    claw.geometry.setIndex(new THREE.BufferAttribute(cg.indices, 1));
    kit.add(claw, 'crane-claw', cg.triangles, true);
  }
  const clawAt = (time) => {
    const w = TAU / 14;
    const dip = Math.max(0, 1 - Math.abs(((time % 20) - 16) / 2.2));
    claw.position.set(cr[0] + 11 * Math.sin(w * time), groundY + 31 - 7 * dip * dip * (3 - 2 * dip), cr[1] + 11 * Math.sin(1.5 * w * time + 1));
  };
  clawAt(0);
  kit.onUpdate(clawAt);

  // ---- hero and near neon signs ----
  const signs = heroSites(sc, track, dims).filter((h) => h.r >= 3.2 && sc.isFree(h.x, h.z, 2.6)).slice(0, 2)
    .map((h) => {
      sc.reserve(h.x, h.z, 3.2);
      const apex = sc.beside(h.s, 0);
      return { x: h.x, z: h.z, yaw: faceTo(h.x, h.z, apex.x, apex.z) };
    });
  for (const p of sc.place({ count: 5 - signs.length, r: 2.5, h: 2.8, band: [2, 16], scale: [1, 1] })) {
    // Face the nearest piece of track: step toward decreasing distance.
    let best = 0;
    let bd = Infinity;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * TAU;
      const d = sc.exactDist(p.x + Math.sin(a) * 6, p.z + Math.cos(a) * 6);
      if (d < bd) { bd = d; best = a; }
    }
    signs.push({ x: p.x, z: p.z, yaw: best });
  }
  sc.byImportance(signs).forEach((p, i) => kit.prop((l, gl) => {
    placeBoth(l, gl, p.x, groundY, p.z, p.yaw, 1, () => neonSign(l, gl, NEONS[i % 3], NEONS[(i + 1) % 3], i % 2, 1 + i * 2.3));
    kit.shadow(p.x, p.z, 2.6, 0.8, p.yaw);
    kit.collider('neon-sign', p.x, p.z, 2.4, groundY, groundY + 2.8);
  }));

  // ---- mid props ----
  const cups = sc.place({ count: 3, r: 1.7, h: 7.4, band: [26, 90] });
  const sticks = sc.place({ count: 3, r: 1.3, h: 2.7, band: [3, 40], scale: [1, 1] });
  const carts = sc.place({ count: 5, r: 1.9, h: 0.6, band: [3, 60] });
  const strips = sc.place({ count: 5, r: 4.2, h: 0.4, band: [4, 60] });
  const caps = sc.place({ count: 8, r: 1.0, h: 1.9, band: [2, 50], scale: [1, 1] });
  sc.byImportance(cups).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => sodaCup(l));
    kit.shadow(p.x, p.z, 2.1 * p.scale);
    kit.collider('soda-cup', p.x, p.z, 1.7 * p.scale, groundY, groundY + 7.4 * p.scale);
  }));
  sc.byImportance(caps).forEach((p, i) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => capsule(l, NEONS[(i * 5 + 1) % NEONS.length]));
    kit.shadow(p.x, p.z, 1.2);
    kit.collider('capsule', p.x, p.z, 1.0, groundY, groundY + 1.9);
  }));
  sc.byImportance(sticks).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => joystick(l));
    kit.shadow(p.x, p.z, 1.5);
    kit.collider('joystick', p.x, p.z, 1.3, groundY, groundY + 2.8);
  }));
  sc.byImportance(carts).forEach((p, i) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, p.scale, () => cartridge(l, NEONS[(i * 2 + 4) % NEONS.length]));
    kit.shadow(p.x, p.z, 2.3 * p.scale, 1.7 * p.scale, p.yaw + Math.PI / 2);
    kit.collider('cartridge', p.x, p.z, 1.9 * p.scale, groundY, groundY + 0.6);
  }));
  sc.byImportance(strips).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => { l.translate(-3.5, 0, 0); ticketStrip(l, 6 + Math.floor(p.v * 5), p.v * 9); });
    kit.collider('tickets', p.x, p.z, 4.4, groundY, groundY + 0.6);
  }));

  // ---- near props: instanced tokens (with three stacks) and gumballs ----
  const gold = lin('#FFC83D');
  const tokens = sc.byImportance(sc.place({ count: 34, r: 0.7, h: 0.12, band: [0.5, 30], gap: 0.4 }));
  tokens.forEach((p) => { p.tint = p.v < 0.2 ? lin('#C9CED8') : gold; });
  const stacks = sc.place({ count: 3, r: 0.8, h: 0.9, band: [1, 16], scale: [1, 1] });
  for (const st of stacks) {
    const n = 3 + Math.floor(st.v * 6);
    for (let k = 0; k < n; k++) tokens.push({ x: st.x + (rng.next() - 0.5) * 0.12, z: st.z + (rng.next() - 0.5) * 0.12, y: k * 0.11, yaw: rng.next() * TAU, scale: 1, tint: gold });
  }
  kit.instances('token', { lit: tokenGeom() }, tokens, { height: 0.12 });
  const balls = sc.byImportance(sc.place({ count: 22, r: 0.7, h: 1.3, band: [0.5, 26], gap: 0.4, scale: [0.8, 1.2] }));
  balls.forEach((p) => { p.tint = lin(NEONS[Math.floor(p.v * 6) % 6], 1.15); });
  kit.instances('gumball', { lit: gumballGeom() }, balls, { shadow: 1.25 });

  // ---- backdrop: forty other cabinets' screens glowing in the haze ----
  const back = kit.backdrop;
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * TAU + rng.next() * 0.12;
    const d = Math.max(hu, hv) + 300 + rng.next() * 200;
    const x = cx + Math.cos(a) * d;
    const z = cz + Math.sin(a) * d;
    const w = 18 + rng.next() * 12;
    const h = w * 0.74;
    const y = groundY + 22 + rng.next() * 26;
    const c = lin(NEONS[rng.int(6)], 0.9 + rng.next() * 0.8);
    back.place(x, y, z, faceTo(x, z, cx, cz), 1, () => {
      back.quad([-w * 0.75, -y + groundY, -1], [w * 0.75, -y + groundY, -1], [w * 0.75, h * 1.6, -1], [-w * 0.75, h * 1.6, -1], lin('#0D0720'));
      back.fx(2, 0.15 + rng.next() * 0.5, rng.next(), 0.25);
      back.quad([-w / 2, 0, 0], [w / 2, 0, 0], [w / 2, h, 0], [-w / 2, h, 0], mul(c, 0.7), c);
      back.fx(0);
    });
  }

  return kit.finish({ pools });
}
