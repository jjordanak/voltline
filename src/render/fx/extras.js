// Voltline render — the track visuals the core left out: the cosmetic tunnel (01 §9 `features[].type === 'tunnel'`,
// T9) and the pinch warning (hazards of type `pinch`, T8 and T11). One static mesh, one draw call, built at load.
//
// `buildTrackExtras` is pure (typed arrays, no Three.js) so it runs in Node; `createTrackExtras` wraps it in a mesh.
//
// Tunnel: pairs of ribs that arch over the deck from both barriers and stop short of the centreline. The open
// spine (± TUNNEL.GAP) is deliberate: the chase camera rides inside it, the far camera above it, so no camera
// passes through a rib and the far / overhead views keep seeing the cars. In a corner the chase camera swings
// to the outside of the bend (it hangs 11.5 m behind the car), so there only the inside rib is built.
// A light strip under each rib carries a chase pulse.
// Pinch: merge arrows on the road in the slick lanes pointing at the clean lane, and blinking beacons on the
// barrier caps at both ends.

import { poseAt, sampleAt } from '../../core/track/sample.js';
import { EXTRAS_VERT, EXTRAS_FRAG } from './shaders.js';

/** Tunnel dimensions (metres). */
export const TUNNEL = Object.freeze({ SPACING: 8, HEIGHT: 9.2, GAP: 2.4, OUT: 0.45, THICK: 0.3, SEGMENTS: 8, STRIP: 0.11, BEND_K: 1 / 80, LOOK: 46 });
/** Pinch marking dimensions (metres). */
export const PINCH = Object.freeze({ LEAD: [46, 31, 16], SHAFT: 3.2, SHAFT_W: 0.34, HEAD: 1.7, HEAD_W: 1.35, ANGLE: 24 * Math.PI / 180, LIFT: 0.035, BEACON: 0.34 });

/**
 * Build the tunnel ribs and pinch markings of a track.
 * @param {object} track compiled Track
 * @param {{WB:number, WR:number}} dims from `trackDims`
 * @param {{neonL:number[], neonR:number[], dark:number[], warn:number[]}} look linear RGB colours
 * @returns {{positions:Float32Array, colors:Float32Array, pulse:Float32Array, indices:Uint32Array, triangles:number,
 *   tunnels:number, pinches:number, ribs:number}|null} null when the track has neither feature
 */
export function buildTrackExtras(track, dims, look) {
  const tunnels = (track.features || []).filter((f) => f.type === 'tunnel');
  const pinches = (track.hazards || []).filter((h) => h.type === 'pinch');
  if (!tunnels.length && !pinches.length) return null;
  const pos = [];
  const col = [];
  const pul = [];
  const idx = [];
  const P = {};
  const S = {};
  let ribs = 0;

  // A point of the cross-section at station s: lateral d, height h above the banked road.
  const at = (s, d, h, out) => {
    poseAt(track, s, d, P);
    out[0] = P.x; out[1] = P.z + h; out[2] = -P.y;
    return out;
  };
  const vert = (p, c, k, station, weight, kind) => {
    pos.push(p[0], p[1], p[2]);
    col.push(c[0] * k, c[1] * k, c[2] * k);
    pul.push(station, weight, kind);
    return pos.length / 3 - 1;
  };
  const quad = (a, b, c, d) => { idx.push(a, b, c, a, c, d); };
  const a3 = [0, 0, 0];
  const b3 = [0, 0, 0];
  const c3 = [0, 0, 0];
  const d3 = [0, 0, 0];

  for (const f of tunnels) {
    const len = ((f.s1 - f.s0) % track.L + track.L) % track.L || track.L;
    const n = Math.max(2, Math.round(len / TUNNEL.SPACING));
    const a = dims.WB + TUNNEL.OUT;
    for (let r = 0; r <= n; r++) {
      const s = f.s0 + (len * r) / n;
      const portal = r === 0 || r === n;
      ribs++;
      // The strongest curvature the chase camera reacts to while it passes this rib: the car is up to 12 m further
      // on and the camera already yaws toward a bend 6 + 0.45·v metres ahead of the car (04 §9.2).
      let bend = 0;
      for (let ds = -2; ds <= TUNNEL.LOOK; ds += 2) {
        const k = sampleAt(track, s + ds, S).kPhys;
        if (Math.abs(k) > Math.abs(bend)) bend = k;
      }
      for (const side of [1, -1]) {
        if (Math.abs(bend) > TUNNEL.BEND_K && side === (bend > 0 ? -1 : 1)) continue; // the outside rib of a bend
        const glow = side > 0 ? look.neonL : look.neonR;
        // Ring of four corner vertices per station along the rib, then four dark faces and the light strip.
        let prevRing = null;
        let prevStrip = null;
        for (let i = 0; i <= TUNNEL.SEGMENTS; i++) {
          const th = (i / TUNNEL.SEGMENTS) * (Math.PI / 2) * 0.94;
          const d = side * (TUNNEL.GAP + (a - TUNNEL.GAP) * Math.cos(th));
          const h = TUNNEL.HEIGHT * Math.sin(th) - (i === 0 ? 0.6 : 0);
          // Section axes: along the track (± THICK / 2) and along the rib's inward normal (toward the road).
          const inD = -side * Math.cos(th);
          const inH = -Math.sin(th);
          const t = TUNNEL.THICK / 2;
          const ring = [
            vert(at(s - t, d - inD * t, h - inH * t, a3), look.dark, 1, 0, 0, 0),
            vert(at(s + t, d - inD * t, h - inH * t, b3), look.dark, 1, 0, 0, 0),
            vert(at(s + t, d + inD * t, h + inH * t, c3), look.dark, 0.6, 0, 0, 0),
            vert(at(s - t, d + inD * t, h + inH * t, d3), look.dark, 0.6, 0, 0, 0),
          ];
          const e = t + 0.012;
          const strip = [
            vert(at(s - TUNNEL.STRIP, d + inD * e, h + inH * e, a3), glow, portal ? 3.6 : 2.4, r * TUNNEL.SPACING, portal ? 0 : 1, 0),
            vert(at(s + TUNNEL.STRIP, d + inD * e, h + inH * e, b3), glow, portal ? 3.6 : 2.4, r * TUNNEL.SPACING, portal ? 0 : 1, 0),
          ];
          if (prevRing) {
            for (let k = 0; k < 4; k++) quad(prevRing[k], prevRing[(k + 1) % 4], ring[(k + 1) % 4], ring[k]);
            quad(prevStrip[0], prevStrip[1], strip[1], strip[0]);
          }
          prevRing = ring;
          prevStrip = strip;
        }
      }
    }
  }

  for (const pz of pinches) {
    const clean = track.offsets[Math.max(0, Math.min(track.lanes - 1, pz.lane === undefined ? 0 : pz.lane))];
    for (let lane = 0; lane < track.lanes; lane++) {
      const d0 = track.offsets[lane];
      if (Math.abs(d0 - clean) < 0.1) continue;
      const dir = clean > d0 ? 1 : -1;
      const ca = Math.cos(PINCH.ANGLE);
      const sa = Math.sin(PINCH.ANGLE) * dir;
      PINCH.LEAD.forEach((lead, k) => {
        const s0 = pz.s0 - lead;
        // Local (u along the arrow, w across) → (station, lateral).
        const pt = (u, w, out) => at(s0 + u * ca - w * sa, d0 + u * sa + w * ca, PINCH.LIFT, out);
        const hw = PINCH.SHAFT_W / 2;
        const st = (k + 1) * 9;
        quad(
          vert(pt(0, -hw, a3), look.warn, 2.2, st, 1, 1), vert(pt(PINCH.SHAFT, -hw, b3), look.warn, 2.2, st, 1, 1),
          vert(pt(PINCH.SHAFT, hw, c3), look.warn, 2.2, st, 1, 1), vert(pt(0, hw, d3), look.warn, 2.2, st, 1, 1),
        );
        const h0 = vert(pt(PINCH.SHAFT, -PINCH.HEAD_W / 2, a3), look.warn, 2.2, st, 1, 1);
        const h1 = vert(pt(PINCH.SHAFT + PINCH.HEAD, 0, b3), look.warn, 2.6, st, 1, 1);
        const h2 = vert(pt(PINCH.SHAFT, PINCH.HEAD_W / 2, c3), look.warn, 2.2, st, 1, 1);
        idx.push(h0, h1, h2);
      });
    }
    // Beacons on both barrier caps at the two ends of the pinch: small upright diamonds that blink.
    for (const s of [pz.s0, pz.s1]) {
      for (const side of [1, -1]) {
        const d = side * (dims.WB - 0.15);
        const r = PINCH.BEACON;
        const base = 0.75;
        const top = vert(at(s, d, base + 2 * r, a3), look.warn, 3.2, s === pz.s0 ? 0 : 10, 1, 1);
        const bot = vert(at(s, d, base, b3), look.warn, 3.2, s === pz.s0 ? 0 : 10, 1, 1);
        const fwd = vert(at(s + r, d, base + r, c3), look.warn, 3.2, s === pz.s0 ? 0 : 10, 1, 1);
        const back = vert(at(s - r, d, base + r, d3), look.warn, 3.2, s === pz.s0 ? 0 : 10, 1, 1);
        const inn = vert(at(s, d - side * r, base + r, a3), look.warn, 3.2, s === pz.s0 ? 0 : 10, 1, 1);
        const out = vert(at(s, d + side * r, base + r, b3), look.warn, 3.2, s === pz.s0 ? 0 : 10, 1, 1);
        for (const [x, y] of [[fwd, inn], [inn, back], [back, out], [out, fwd]]) { idx.push(top, x, y); idx.push(bot, y, x); }
      }
    }
  }

  return {
    positions: new Float32Array(pos), colors: new Float32Array(col), pulse: new Float32Array(pul),
    indices: new Uint32Array(idx), triangles: idx.length / 3, tunnels: tunnels.length, pinches: pinches.length, ribs,
  };
}

/**
 * Create the static mesh of a track's tunnel ribs and pinch markings.
 * @param {object} THREE the Three.js module
 * @param {object} shared the renderer's shared uniform objects
 * @param {object} track compiled Track
 * @param {object} dims from `trackDims`
 * @param {object} style resolved VenueStyle (`neonL`, `neonR`)
 * @returns {{mesh: object, triangles: number, tunnels: number, pinches: number, dispose: () => void}|null}
 */
export function createTrackExtras(THREE, shared, track, dims, style) {
  const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  // Rib body: the venue's support colour (visual director, 2026-12-19). The fixed near-black read as black hooks /
  // lamp posts filling a third of every T9 chase frame; in the support colour they belong to the deck's structure.
  const sup = lin((style.support && style.support.color) || '#3A4258');
  const g = buildTrackExtras(track, dims, {
    neonL: lin(style.neonL), neonR: lin(style.neonR), warn: lin('#FFAA1F'),
    dark: sup.map((v, i) => Math.max([0.016, 0.02, 0.03][i], Math.min(0.16, 1.5 * v))),
  });
  if (!g) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(g.colors, 3));
  geo.setAttribute('aPulse', new THREE.BufferAttribute(g.pulse, 3));
  geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
  const material = new THREE.ShaderMaterial({
    name: 'M_NEON(extras)', vertexShader: EXTRAS_VERT, fragmentShader: EXTRAS_FRAG, uniforms: { ...shared },
    vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'fx-track-extras';
  mesh.frustumCulled = false;
  return {
    mesh,
    triangles: g.triangles,
    tunnels: g.tunnels,
    pinches: g.pinches,
    /** Free the geometry and the material. */
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
