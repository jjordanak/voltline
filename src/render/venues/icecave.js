// Voltline render — venue "Glacier Cave" (04 §6.8): inside a glacier. Blue light that comes from the ice itself,
// a faceted shell with glowing veins, a crevasse in the roof with an aurora behind it and two shafts of cold light
// falling through, a frozen waterfall beside the longest straight, crystal clusters, stalagmites, one warm lantern.
// Cold and precise.

import { createPropBuilder, lin, mul, mixRgb, hash3, lanternRecipe, rockRecipe } from '../geom/propGeom.js';
import { createScatter, SCATTER } from './scatter.js';
import { createVenueKit, placeBoth, toBufferGeometry } from './props.js';
import { GROUND_ICECAVE, SHELL_VERT, SHELL_FRAG, AURORA_VERT, AURORA_FRAG } from './shaders.js';
import { heroSites, faceTo, vistaSite } from './kitbits.js';

const TAU = Math.PI * 2;
const SHELL = 250; // the cave wall stands this far outside the track's box
const ROOF = 110; // apex of the shell above the highest piece of road

/** VenueStyle (04 §6.8). */
export const style = Object.freeze({
  id: 'icecave', name: 'Glacier Cave',
  sky: { top: '#020A12', horizon: '#0B3A4A', bottom: '#02080C', stars: 0.6, glow: null },
  fog: { color: '#0A2A3A', density: 0.0065 },
  hemi: { sky: '#5AD8FF', ground: '#0A2030', intensity: 0.80 },
  key: { color: '#CFF6FF', intensity: 1.0, dir: [0.1, -1.0, 0.3] },
  pools: [],
  rails: ['#A8E8FF', '#9B6CFF', '#3DFF9A', '#F3F6FF'],
  neonL: '#5AF0FF', neonR: '#9B6CFF', rim: '#8FE9FF',
  barrier: '#123040', kerbA: '#2DE2FF', kerbB: '#F3F6FF',
  road: { albedo: '#0A1218', rough: 0.28, env: 1.1, sparkle: 0.6 },
  slick: { name: 'black ice', albedo: '#0A2430', rough: 0.02, irid: 0.04, frost: 0.15 },
  // Night-palette supports (the pale ice blue lit up flat grey under the cyan cave light); neon rings and edges
  // come from the track furniture.
  support: { style: 'ice', color: '#1C4456' },
  grade: { exposure: 1.00, saturation: 0.95, contrast: 1.08, lift: '#041420', gain: '#E6FAFF', vignette: 0.50 },
  bloom: { strength: 1.00 },
  smoke: '#DDEFF8',
  music: { bpm: 134, root: 'C#', scale: 'minor' },
  ambience: 'cave',
});

const ICE = lin('#9FD8F0');
const SNOW = lin('#DDEFF8');
const CYAN = lin('#5AF0FF');
const VIOLET = lin('#9B6CFF');

// ---- recipes ----

/**
 * A faceted ice spike standing on y = 0: four rings of `sides` vertices pulled about by a hash, flat shaded.
 * @param {object} g builder
 * @param {number} r base radius
 * @param {number} h height
 * @param {number} seed
 * @param {number[]} base colour at the foot
 * @param {number[]} tip colour at the point
 * @param {number} [sides]
 */
function spike(g, r, h, seed, base, tip, sides = 7) {
  const levels = [[1, 0], [0.74, 0.3], [0.4, 0.68], [0, 1]];
  const pts = levels.map(([k, y], j) => {
    const ring = [];
    const ox = j ? (hash3(j, seed, 5) - 0.5) * 0.5 * r * (j / 3) : 0;
    const oz = j ? (hash3(j, seed, 6) - 0.5) * 0.5 * r * (j / 3) : 0;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU + j * 0.35;
      const rr = r * k * (0.78 + 0.44 * hash3(i, j, seed));
      ring.push([Math.cos(a) * rr + ox, y * h * (j === 3 ? 1 : 0.9 + 0.2 * hash3(i, j + 9, seed)), Math.sin(a) * rr + oz]);
    }
    return ring;
  });
  const colAt = (p) => mixRgb(base, tip, Math.min(1, Math.max(0, p[1] / h)));
  const face = (a, b, c) => {
    const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const i0 = g.vertex(a[0], a[1], a[2], nx, ny, nz, colAt(a));
    g.vertex(b[0], b[1], b[2], nx, ny, nz, colAt(b));
    g.vertex(c[0], c[1], c[2], nx, ny, nz, colAt(c));
    g.tri(i0, i0 + 1, i0 + 2);
  };
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < sides; i++) {
      const i1 = (i + 1) % sides;
      const a = pts[j][i];
      const b = pts[j][i1];
      const c = pts[j + 1][i1];
      const d = pts[j + 1][i];
      face(a, c, b);
      if (j < 2) face(a, d, c);
    }
  }
}

function stalagmiteGeom() {
  const g = createPropBuilder();
  spike(g, 1, 1, 3, [0.5, 0.62, 0.7], [1.15, 1.15, 1.15]);
  return g.finish();
}

function moundGeom() {
  const g = createPropBuilder();
  const prof = [];
  for (let i = 0; i <= 4; i++) {
    const a = (i / 4) * Math.PI / 2;
    prof.push([Math.cos(a) * (i === 0 ? 1.04 : 1), Math.sin(a) * 0.3]);
  }
  g.lathe(prof, 12, [[0.62, 0.72, 0.8], [0.8, 0.86, 0.9], [0.95, 0.97, 1], [1.05, 1.05, 1.05], [1.1, 1.1, 1.1]]);
  return g.finish();
}

/** A crystal cluster: pointed hex prisms fanned from a point, tallest 10 m. Returns `{ lit, glow }` geometries. */
function crystalGeoms(seed) {
  const glow = createPropBuilder({ fx: true });
  const lit = createPropBuilder();
  rockRecipe(lit, 1.9, seed + 2, [0.75, 0.85, 0.92], { detail: 0, jitter: 0.25, squash: 0.45 });
  const n = 7;
  glow.fx(2, 0.16, 0, 0.22);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + hash3(k, seed, 1) * 0.9;
    const lean = k === 0 ? 0.06 : 0.25 + 0.4 * hash3(k, seed, 2);
    const len = k === 0 ? 10 : 3.6 + 5.2 * hash3(k, seed, 3);
    const r = (0.55 + 0.75 * hash3(k, seed, 4)) * (0.6 + 0.04 * len);
    glow.push();
    glow.rotateY(a);
    glow.rotateZ(-lean);
    const body = len * 0.78;
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * TAU;
      const a1 = ((i + 1) / 6) * TAU;
      const gain = 0.4 + 1.0 * hash3(i, k, seed + 7);
      const p0 = [Math.cos(a0) * r * 0.8, 0, -Math.sin(a0) * r * 0.8];
      const p1 = [Math.cos(a1) * r * 0.8, 0, -Math.sin(a1) * r * 0.8];
      const p2 = [Math.cos(a1) * r, body, -Math.sin(a1) * r];
      const p3 = [Math.cos(a0) * r, body, -Math.sin(a0) * r];
      glow.quad(p0, p1, p2, p3, [1.5 * gain, 1.5 * gain, 1.5 * gain], [0.7 * gain, 0.7 * gain, 0.7 * gain]);
      // The pointed cap: one triangle per face, brightest at the very tip.
      const i0 = glow.vertex(p3[0], p3[1], p3[2], Math.cos((a0 + a1) / 2), 0.5, -Math.sin((a0 + a1) / 2), [0.7 * gain, 0.7 * gain, 0.7 * gain]);
      glow.vertex(p2[0], p2[1], p2[2], Math.cos((a0 + a1) / 2), 0.5, -Math.sin((a0 + a1) / 2), [0.7 * gain, 0.7 * gain, 0.7 * gain]);
      glow.vertex(0, len, 0, 0, 1, 0, [1.9, 1.9, 1.9]);
      glow.tri(i0, i0 + 1, i0 + 2);
    }
    glow.pop();
  }
  glow.fx(0);
  return { lit: lit.finish(), glow: glow.finish() };
}

function carabiner(lit) {
  const chrome = lin('#C9CED8');
  lit.push();
  lit.translate(0, 0.27, 0);
  lit.scale(1.6, 1, 1);
  lit.torus(2.2, 0.25, 20, 6, chrome, { arc: TAU * 0.86, start: 0.44 });
  lit.pop();
  lit.beam([3.2, 0.27, 0.95], [3.2, 0.27, -0.95], 0.3, 8, lin('#FF8A1F'));
}

/** Ice axe leaning on a big stalagmite. Local +X runs from the stalagmite toward the axe's foot. */
function iceAxe(lit) {
  spike(lit, 3.4, 15, 21, mul(ICE, 0.55), mul(SNOW, 1.05), 8);
  const foot = [9.5, 0.3, 0];
  const top = [1.2, 19.2, 0.4];
  lit.beam(foot, top, 0.5, 8, lin('#FF8A1F'), { caps: 3 });
  lit.beam([foot[0] + 0.25, 0, 0], foot, 0.02, 6, lin('#9AA3AD'), { r1: 0.45, caps: 0 });
  const steel = lin('#9AA3AD', 1.1);
  lit.push();
  const len = lit.aim(foot, top);
  lit.box(0, len + 0.3, 0, 1.3, 1.2, 1.0, steel);
  lit.bar([0.5, len + 0.5, 0], [5.6, len - 1.5, 0], 0.9, 0.3, steel);
  lit.bar([5.2, len - 1.3, 0], [6.6, len - 2.8, 0], 0.5, 0.22, mul(steel, 1.2));
  lit.box(-1.7, len + 0.25, 0, 2.4, 0.35, 1.9, mul(steel, 0.9));
  lit.pop();
}

/**
 * The frozen waterfall: a dark ice buttress with a curtain of glowing columns down its face. Front = local +Z,
 * 68 m wide, up to 88 m tall, origin on the ground at the middle of the curtain's foot.
 */
function waterfall(lit, glow, seed) {
  const rockLo = lin('#0B2E3C', 1.5);
  const rockHi = lin('#1B5F78', 1.3);
  // Buttress: seven overlapping faceted blocks, tallest in the middle.
  for (let k = 0; k < 7; k++) {
    const u = (k - 3) / 3;
    const x = u * 29 + (hash3(k, seed, 1) - 0.5) * 5;
    const h = 88 - 30 * u * u - 12 * hash3(k, seed, 2);
    const r = 9.5 + 3.5 * hash3(k, seed, 3);
    lit.push();
    lit.translate(x, -1, -9 - 6 * u * u - 3 * hash3(k, seed, 4));
    lit.cyl(r, r * 0.72, 0, h * 0.55, 6, rockLo, { caps: 0, smooth: false, phase: k * 0.5, rgbTop: mixRgb(rockLo, rockHi, 0.5) });
    lit.cyl(r * 0.72, r * 0.5, h * 0.55, h, 6, mixRgb(rockLo, rockHi, 0.5), { caps: 1, smooth: false, phase: k * 0.5 + 0.3, rgbTop: rockHi });
    lit.pop();
  }
  // The curtain: thirty narrow columns, bright at the foot, fading upward; a second row of short icicles in front.
  glow.fx(2, 0.11, 0, 0.18);
  for (let i = 0; i < 30; i++) {
    const u = (i + 0.5) / 30 * 2 - 1;
    const x = u * 30 + (hash3(i, seed, 5) - 0.5) * 1.2;
    const z = 1.5 - 9 * u * u + (hash3(i, seed, 6) - 0.5) * 2.4;
    const w = 0.8 + 1.7 * hash3(i, seed, 7);
    const h = 40 + 30 * hash3(i, seed, 8) * (1 - 0.35 * u * u);
    const gain = 0.75 + 0.6 * hash3(i, seed, 9);
    glow.fx(2, 0.11, hash3(i, seed, 10), 0.18);
    glow.place(x, 0, z, hash3(i, seed, 11) * TAU, 1, () => {
      glow.cyl(w * 0.62, w * 0.5, 0, h * 0.5, 5, mul(CYAN, 1.5 * gain), { caps: 0, smooth: false, rgbTop: mul(CYAN, 0.8 * gain) });
      glow.cyl(w * 0.5, w * 0.22, h * 0.5, h, 5, mul(CYAN, 0.8 * gain), { caps: 0, smooth: false, rgbTop: mul(CYAN, 0.26 * gain) });
    });
  }
  for (let i = 0; i < 16; i++) {
    const u = (i + 0.5) / 16 * 2 - 1;
    const x = u * 27 + (hash3(i, seed, 12) - 0.5) * 2.5;
    const z = 4.5 - 8 * u * u + hash3(i, seed, 13) * 2;
    const h = 6 + 14 * hash3(i, seed, 14);
    glow.fx(2, 0.11, hash3(i, seed, 15), 0.18);
    glow.place(x, 0, z, 0, 1, () => glow.cyl(0.9 + 0.8 * hash3(i, seed, 16), 0.05, 0, h, 5, mul(CYAN, 1.7), { caps: 0, smooth: false, rgbTop: mul(SNOW, 0.9) }));
  }
  glow.fx(0);
  // The frozen plunge pool and the ice it threw up.
  glow.place(0, 0.04, 9, 0, 1, () => {
    glow.scale(1.5, 1, 0.55);
    glow.cyl(19, 19, 0, 0.02, 20, mul(CYAN, 0.16), { caps: 1 });
    glow.cyl(11, 11, 0.02, 0.04, 20, mul(CYAN, 0.3), { caps: 1 });
  });
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI;
    lit.place(Math.cos(a) * (24 + 5 * hash3(k, seed, 17)), 0, 9 + Math.sin(a) * (9 + 4 * hash3(k, seed, 18)), k, 1, () => rockRecipe(lit, 1.6 + 2.6 * hash3(k, seed, 19), seed + k, mul(SNOW, 0.8), { detail: 0, jitter: 0.25, squash: 0.6 }));
  }
}

/**
 * Build the Glacier Cave around a track.
 * @param {object} ctx venue build context (src/render/sky.js)
 * @returns {object} VenueInstance
 */
export function build(ctx) {
  const { THREE, track, geom, bounds, groundY, shared } = ctx;
  const dims = geom.dims;
  const kit = createVenueKit(ctx, 'icecave', { backdropFog: 0.36, glowFog: 0.55, shadow: 0.4 });
  const sc = createScatter(track, dims, bounds, 'icecave');
  const rng = sc.rng;
  const { lit, glow } = kit;
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const hx = (bounds.maxX - bounds.minX) / 2;
  const hz = (bounds.maxZ - bounds.minZ) / 2;
  const roadTop = track.zMax === undefined ? groundY + 1 : track.zMax;
  const apex = roadTop + ROOF; // world height of the shell's apex
  const A = hx + SHELL;
  const B = hz + SHELL;
  const base = groundY - 24;
  /** Height of the undisplaced shell above a ground point (world y), or -Infinity outside it. */
  const shellY = (x, z) => {
    const q = ((x - cx) / A) ** 2 + ((z - cz) / B) ** 2;
    return q >= 1 ? -Infinity : base + (apex - base) * Math.sqrt(1 - q);
  };
  const inCave = (x, z) => ((x - cx) / (A - 26)) ** 2 + ((z - cz) / (B - 26)) ** 2 < 1;

  kit.ground(GROUND_ICECAVE, { margin: SHELL + 40, fade: [215, 255], a: '#123E52', b: '#CFEAF4', c: '#7FE8FF', d: style.sky.horizon, p: [2.2, 0, 0, 0] });

  // ---- the cave shell: an inverted, faceted dome with the crevasse cut along the box's long axis ----
  const long = hx >= hz;
  const slotDir = long ? [1, 0] : [0, 1];
  const slotHalfLen = Math.max(130, (long ? hx : hz) + 40);
  const slotHalfW = 20;
  {
    const sb = createPropBuilder();
    const K = 44;
    const J = 10;
    const lo = lin('#0E4258', 1.6);
    const hi = lin('#2488A4', 1.5);
    const rows = [];
    for (let j = 0; j <= J; j++) {
      const phi = (j / J) * (Math.PI / 2);
      const row = [];
      for (let k = 0; k < K; k++) {
        const a = (k / K) * TAU + (j % 2) * (Math.PI / K);
        const d = j === 0 ? 0 : (hash3(k, j, 71) - 0.5) * 0.13;
        const c = Math.cos(phi) * (1 + d);
        const y = base + (apex - base) * Math.sin(phi) * (1 + (hash3(k, j, 72) - 0.5) * 0.1);
        const t = Math.min(1, Math.max(0, (y - groundY) / (apex - groundY)));
        const col = mul(mixRgb(lo, hi, t), 0.75 + 0.5 * hash3(k, j, 73));
        row.push(sb.vertex(cx + A * Math.cos(a) * c, y, cz + B * Math.sin(a) * c, -Math.cos(a), -0.3, -Math.sin(a), col));
      }
      rows.push(row);
    }
    for (let j = 0; j < J; j++) {
      for (let k = 0; k < K; k++) {
        const k1 = (k + 1) % K;
        const a = rows[j][k];
        const b = rows[j][k1];
        const c = rows[j + 1][k1];
        const d = rows[j + 1][k];
        // Alternate the diagonal with the row's half-step so the facets read as shards, not as a grid.
        if (j % 2) { sb.tri(a, b, d); sb.tri(b, c, d); } else { sb.tri(a, b, c); sb.tri(a, c, d); }
      }
    }
    const sg = sb.finish();
    const mat = kit.own(new THREE.ShaderMaterial({
      name: 'M_NEON(shell)', vertexShader: SHELL_VERT, fragmentShader: SHELL_FRAG, vertexColors: true, side: THREE.DoubleSide,
      uniforms: {
        ...shared,
        uSlot: { value: new THREE.Vector4(cx, cz, slotHalfW, slotHalfLen) },
        uSlotDir: { value: new THREE.Vector3(slotDir[0], groundY + (apex - groundY) * 0.62, slotDir[1]) },
        uVein: { value: new THREE.Vector3(...mul(CYAN, 0.75)) },
        uRim: { value: new THREE.Vector3(...lin('#CFF6FF', 0.55)) },
        uFogScale: { value: 0.36 },
      },
    }));
    const shell = new THREE.Mesh(kit.own(toBufferGeometry(THREE, sg)), mat);
    shell.renderOrder = -15;
    kit.add(shell, 'shell', sg.triangles);
  }

  // ---- the aurora above the crevasse: three swaying ribbons in one additive mesh ----
  {
    const pos = [];
    const col = [];
    const uv = [];
    const idx = [];
    const SEG = 40;
    for (let rI = 0; rI < 3; rI++) {
      const off = (rI - 1) * 15;
      const y0 = apex + 6 + rI * 9;
      const h = 70 + rI * 14;
      const start = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        const u = i / SEG;
        const along = (u * 2 - 1) * slotHalfLen * 0.92;
        const wav = Math.sin(u * 9 + rI * 2.1) * 9;
        const x = cx + slotDir[0] * along - slotDir[1] * (off + wav);
        const z = cz + slotDir[1] * along + slotDir[0] * (off + wav);
        pos.push(x, y0, z, x, y0 + h, z);
        col.push(rI / 3 + 0.1, 0.8 + 0.3 * rI, 0, rI / 3 + 0.1, 0.8 + 0.3 * rI, 0);
        uv.push(u, 0, u, 1);
        if (i < SEG) {
          const a = start + i * 2;
          idx.push(a, a + 2, a + 3, a, a + 3, a + 1);
        }
      }
    }
    const geo = kit.own(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = kit.own(new THREE.ShaderMaterial({
      name: 'M_CONE(aurora)', vertexShader: AURORA_VERT, fragmentShader: AURORA_FRAG, vertexColors: true,
      uniforms: {
        uTime: shared.uTime, uOutMax: shared.uOutMax,
        uColLow: { value: new THREE.Vector3(...lin('#3DFF9A', 1.5)) }, uColHigh: { value: new THREE.Vector3(...lin('#9B6CFF', 1.3)) },
      },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    }));
    const aurora = new THREE.Mesh(geo, mat);
    aurora.renderOrder = 3;
    kit.add(aurora, 'aurora', idx.length / 3);
  }

  const pools = [];

  // ---- landmark: the frozen waterfall. 04 stands it against the shell behind the longest straight, 250 m away in
  // this fog; it stands in the start straight's line of sight instead (see `vistaSite`), or beside the longest
  // other straight when there is no room there. ----
  const straights = sc.straights();
  const st = straights.find((s) => !s.isStart && s.len >= 60) || straights[0];
  const fallOk = (x, z) => inCave(x, z) && shellY(x, z) > groundY + 92;
  const vista = vistaSite(sc, track, 45, 90, { ahead: 118, maxR: 110, where: fallOk });
  const wIdeal = sc.beside(st.mid, st.out * (dims.W + 72));
  const fall = vista || sc.findSite(wIdeal.x, wIdeal.z, 45, 90, { maxR: 170, where: fallOk });
  if (fall) {
    const face = vista ? vista.from : sc.beside(st.mid, 0);
    const yaw = faceTo(fall.x, fall.z, face.x, face.z);
    placeBoth(lit, glow, fall.x, groundY, fall.z, yaw, 1, () => waterfall(lit, glow, 5));
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    kit.shadow(fall.x - fx * 8, fall.z - fz * 8, 40, 20, yaw);
    for (let u = -30; u <= 30; u += 10) kit.collider('waterfall', fall.x + Math.cos(yaw) * u - fx * 6, fall.z - Math.sin(yaw) * u - fz * 6, 17, groundY, groundY + 90);
    pools.push({ x: fall.x + fx * 20, y: groundY, z: fall.z + fz * 20, color: '#5AF0FF', intensity: 1.25, r: 52 });
  }

  // ---- the lantern (hero): inside a hairpin that can take it, else outside the first corner ----
  const c0 = (track.corners || [])[0];
  const sApex = c0 ? (c0.sApex === undefined ? (c0.s0 + c0.s1) / 2 : c0.sApex) : 60;
  const kApex = track.kGeom[Math.max(0, Math.min(track.N - 1, Math.round(sApex / track.ds) % track.N))];
  const heroes = heroSites(sc, track, dims);
  const roomy = heroes.find((h) => sc.isFree(h.x, h.z, 2.6) && sc.cameraSafe(h.x, h.z, 2.6, 9.2));
  const lIdeal = roomy || sc.beside(sApex, -(kApex >= 0 ? 1 : -1) * (dims.W + 32));
  const lan = sc.findSite(lIdeal.x, lIdeal.z, 2.6, 9.2, { maxR: 120, where: inCave });
  let lanternPool = -1;
  if (lan) {
    placeBoth(lit, glow, lan.x, groundY, lan.z, rng.next() * TAU, 1, () => lanternRecipe(lit, glow, 9, { metal: lin('#2A3A44', 1.3), glass: lin('#FFA24A', 3.2), seed: 5.1 }));
    glow.place(lan.x, groundY + 3.7, lan.z, 0, 1, () => glow.sphere(0.85, 8, 5, lin('#FFD08A', 5)));
    kit.shadow(lan.x, lan.z, 3.2);
    kit.collider('lantern', lan.x, lan.z, 2.5, groundY, groundY + 9.4);
    lanternPool = pools.length;
    pools.push({ x: lan.x, y: groundY, z: lan.z, color: '#FFA24A', intensity: 1.35, r: 36 });
  }

  // ---- crystal clusters: low ones near the track, tall ones farther out, one violet hero that owns a pool ----
  const cg = crystalGeoms(4);
  const CR = cg.glow.bounds.r; // footprint radius and height of the cluster at scale 1
  const CH = cg.glow.bounds.y1;
  const LOW = (SCATTER.LOW_HEIGHT - 0.15) / CH; // the scale at which a cluster stays under every camera
  const crystals = [];
  const addCrystal = (p, s, violet, gain) => {
    crystals.push({
      x: p.x, z: p.z, yaw: p.yaw === undefined ? rng.next() * TAU : p.yaw, scale: s, violet,
      tint: mul(violet ? lin('#C9B6FF') : ICE, 0.8), glowTint: mul(violet ? VIOLET : CYAN, gain * (violet ? 1.5 : 1)),
    });
  };
  for (const h of heroes) {
    if (crystals.length >= 2 || (lan && (h.x - lan.x) ** 2 + (h.z - lan.z) ** 2 < 144)) continue;
    const tall = sc.cameraSafe(h.x, h.z, CR * 1.1, CH * 1.1) && sc.isFree(h.x, h.z, CR * 1.1);
    if (!tall && !sc.isFree(h.x, h.z, CR * LOW)) continue;
    sc.reserve(h.x, h.z, CR * (tall ? 1.1 : LOW) + 0.6);
    addCrystal(h, tall ? 1.1 : LOW, crystals.length === 0, 1.3);
  }
  const nHero = crystals.length;
  const midC = sc.byImportance(sc.place({ count: 10, r: CR, h: CH, band: [26, 90], where: inCave, scale: [0.6, 1.1], gap: 1 }));
  midC.forEach((p, i) => addCrystal(p, p.scale, i % 3 === 0, 0.9 + 0.6 * p.v));
  const nearC = sc.byImportance(sc.place({ count: 9, r: CR, h: CH, band: [1, 22], scale: [LOW * 0.75, LOW], gap: 0.6 }));
  nearC.forEach((p, i) => addCrystal(p, p.scale, i % 3 === 1, 1.0 + 0.5 * p.v));
  // Order for the tiers: hero(es), then alternate tall and low ones.
  const ordered = crystals.slice(0, nHero);
  for (let i = 0; i < Math.max(midC.length, nearC.length); i++) {
    if (i < midC.length) ordered.push(crystals[nHero + i]);
    if (i < nearC.length) ordered.push(crystals[nHero + midC.length + i]);
  }
  kit.instances('crystal', cg, ordered, { shadow: 0.8, radius: CR, height: CH });
  const vio = ordered.find((c) => c.violet && c.scale > 0.5) || ordered.find((c) => c.scale > 0.5);
  if (vio) pools.push({ x: vio.x, y: groundY, z: vio.z, color: '#9B6CFF', intensity: 0.95, r: 32 });

  // ---- the shafts of light from the crevasse: on open floor along its line where there is some ----
  let shafts = 0;
  for (const f of [-0.45, 0.42, -0.12, 0.7]) {
    if (shafts >= 2) break;
    const along = f * (long ? hx : hz);
    const x = cx + slotDir[0] * along;
    const z = cz + slotDir[1] * along;
    const site = sc.findSite(x, z, 9, 0.5, { maxR: 60, reserve: false, where: (px, pz) => sc.distAt(px, pz) > dims.W + 30 });
    if (!site) continue;
    const topY = shellY(x, z) - 4;
    kit.cone([x, topY, z], [site.x, groundY + 0.3, site.z], 9, 21, lin('#CFF6FF', 0.07), { sides: 16 });
    if (pools.length < 4 && shafts === 0) pools.push({ x: site.x, y: groundY, z: site.z, color: '#CFF6FF', intensity: 0.45, r: 38 });
    shafts++;
  }

  // ---- far prop: the ice axe leaning on a stalagmite ----
  const axe = sc.place({ count: 1, r: 10.5, h: 20, band: [30, 105], where: inCave, scale: [1, 1] })[0];
  if (axe) {
    kit.prop((l) => {
      l.place(axe.x, groundY, axe.z, axe.yaw, 1, () => iceAxe(l));
      kit.shadow(axe.x, axe.z, 5);
      kit.shadow(axe.x + Math.cos(axe.yaw) * 5, axe.z - Math.sin(axe.yaw) * 5, 6, 1.2, axe.yaw);
      kit.collider('ice-axe', axe.x, axe.z, 10.3, groundY, groundY + 21);
    });
  }
  // ---- mid props: carabiners dropped on the ice ----
  sc.place({ count: 2, r: 4.2, h: 0.6, band: [3, 45], scale: [1, 1] }).forEach((p) => kit.prop((l) => {
    l.place(p.x, groundY, p.z, p.yaw, 1, () => carabiner(l));
    kit.shadow(p.x, p.z, 3.9, 2.6, p.yaw);
    kit.collider('carabiner', p.x, p.z, 3.9, groundY, groundY + 0.6);
  }));

  // ---- stalagmites (one instanced kit): stubs near the track, spires farther out, columns toward the wall ----
  const tones = [ICE, lin('#B9E6F6'), lin('#7FC4E0'), SNOW];
  const dress = (p, r, h) => {
    p.sx = r;
    p.sz = r * (0.8 + 0.4 * ((p.v * 13) % 1));
    p.sy = h;
    p.scale = 1;
    p.tint = mul(tones[Math.floor(p.v * 4) % 4], 0.85 + 0.3 * ((p.v * 7) % 1));
    return p;
  };
  const sNear = sc.byImportance(sc.place({ count: 30, r: 1.15, h: 2.8, band: [0.5, 24], scale: [1, 1], gap: 0.4 }))
    .map((p) => dress(p, 0.5 + 0.6 * ((p.v * 3) % 1), 1.1 + 1.7 * p.v));
  const sMid = sc.byImportance(sc.place({ count: 40, r: 3, h: 16, band: [26, 95], where: inCave, scale: [1, 1], gap: 1 }))
    .map((p) => dress(p, 1.0 + 2.0 * ((p.v * 3) % 1), 4 + 12 * p.v));
  const sFar = sc.place({ count: 16, r: 6.5, h: 46, outside: [45, 165], where: inCave, scale: [1, 1], gap: 4 })
    .map((p) => dress(p, 3.6 + 2.6 * ((p.v * 3) % 1), 22 + 24 * p.v));
  const spires = [];
  for (let i = 0; i < 40; i++) {
    if (i < sFar.length) spires.push(sFar[i]);
    if (i < sMid.length) spires.push(sMid[i]);
    if (i < sNear.length) spires.push(sNear[i]);
  }
  kit.instances('stalagmite', { lit: stalagmiteGeom() }, spires, { shadow: 1.2, radius: 1.15, height: 1.05 });

  // ---- snow mounds near the track (low and wide) ----
  const mounds = sc.byImportance(sc.place({ count: 16, r: 5.5, h: 2.5, band: [1, 30], scale: [0.55, 1.45], gap: 0.5 }));
  mounds.forEach((p) => { p.sx = 5.3 * (0.7 + 0.25 * p.v); p.sz = 5.3 * (0.7 + 0.25 * ((p.v * 5) % 1)); p.sy = 5.5; p.tint = mul(SNOW, 0.9 + 0.15 * p.v); });
  kit.instances('snow-mound', { lit: moundGeom() }, mounds, { radius: 1.04, height: 0.31 });

  // ---- stalactites: hanging from the roof, always above the overhead camera ----
  const floorClear = roadTop + SCATTER.OVERHEAD_CLEAR + 3;
  let hung = 0;
  for (let tries = 0; tries < 400 && hung < 40; tries++) {
    const a = rng.next() * TAU;
    const q = Math.sqrt(rng.next()) * 0.8;
    const x = cx + Math.cos(a) * A * q;
    const z = cz + Math.sin(a) * B * q;
    const rel = [x - cx, z - cz];
    const across = Math.abs(-rel[0] * slotDir[1] + rel[1] * slotDir[0]);
    if (across < slotHalfW * 2.4) continue; // not in the crevasse
    const top = shellY(x, z) + 5;
    const len = 14 + 30 * rng.next();
    const r = 2 + 3.2 * rng.next();
    if (top - len < floorClear) continue;
    lit.push();
    lit.translate(x, top, z);
    lit.rotateX(Math.PI);
    lit.rotateY(rng.next() * TAU);
    spike(lit, r, len, 31 + hung, mul(lin('#1B5F78'), 1.2), mul(ICE, 0.9), 6);
    lit.pop();
    kit.collider('stalactite', x, z, r * 1.25, top - len, top);
    hung++;
  }

  if (lanternPool >= 0) {
    const warm = lin('#FFA24A', 1.35);
    kit.onUpdate((time) => {
      const k = 1 + 0.045 * Math.sin(time * TAU * 8.3) + 0.03 * Math.sin(time * TAU * 11.9 + 0.7);
      shared.uPoolCol.value[lanternPool].set(warm[0] * k, warm[1] * k, warm[2] * k);
    });
  }

  return kit.finish({ pools });
}
