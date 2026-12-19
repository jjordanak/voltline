// Voltline render — venue "Finals Night" (04 §6.9): the rooftop kit re-lit in gold and white for T11, plus what
// makes it an occasion: four sweeping searchlights, two grandstands with a crowd along the start straight and a
// jumbotron with the wordmark and FINAL in neon.

import { createPropBuilder, lin, mul } from '../geom/propGeom.js';
import { style as rooftopStyle, buildRooftop } from './rooftop.js';
import { neonWord, wordWidth, faceTo } from './kitbits.js';

const TAU = Math.PI * 2;

/** VenueStyle: the rooftop's with the overrides of 04 §6.9. */
export const style = Object.freeze({
  ...rooftopStyle,
  id: 'finale', name: 'Finals Night',
  sky: { ...rooftopStyle.sky, top: '#080410', horizon: '#3A1A4A', glow: { color: '#7A3A6A', dir: [-0.5, 0.2], width: 2.0, gain: 0.55 } },
  key: { color: '#FFE9C0', intensity: 1.5, dir: [0.5, -1.0, -0.2] },
  rails: ['#FFC83D', '#F3F6FF', '#2DE2FF', '#FF3DAE'],
  // Warm neon on both barriers (gold / champagne): the cool white right barrier read as the rooftop venue again.
  neonL: '#FFC83D', neonR: '#FFE2A8', rim: '#FFE9C0',
  kerbA: '#FFC83D', kerbB: '#0A0E1A',
  grade: { ...rooftopStyle.grade, saturation: 1.08, gain: '#FFF2D8' },
  bloom: { strength: 1.10 },
  music: { bpm: 140, root: 'D', scale: 'minor' },
  ambience: 'crowd',
});

const CROWD = ['#F3F6FF', '#FFC83D', '#2DE2FF', '#FF3DAE'];

/** One grandstand: 60 m along local X, 18 m deep, six steps rising to 20 m away from the track (front = +Z). */
function grandstand(lit, glow) {
  const conc = lin('#3A3F4C', 1.3);
  const dark = lin('#1A1D26', 1.4);
  for (let i = 0; i < 6; i++) {
    const h = 4 + i * 3.2;
    lit.box(0, h / 2, 7.5 - i * 3, 60, h, 3, i % 2 ? conc : mul(conc, 0.85), { bottom: false });
  }
  lit.box(0, 10.5, -9.3, 60, 21, 0.6, dark, { bottom: false });
  for (const sx of [-30.3, 30.3]) lit.box(sx, 6, 0, 0.6, 12, 18, dark, { bottom: false });
  // Roof on posts with a gold light bar along its front edge.
  for (const sx of [-28, -9.3, 9.3, 28]) lit.box(sx, 23.5, -8.5, 0.6, 7, 0.6, dark);
  lit.push();
  lit.translate(0, 27.4, -1.5);
  lit.rotateX(-0.12);
  lit.box(0, 0, 0, 62, 0.5, 17, dark);
  lit.pop();
  glow.box(0, 26.2, 6.6, 60, 0.3, 0.3, lin('#FFC83D', 2.2));
  glow.box(0, 3.95, 9.02, 60, 0.25, 0.06, lin('#F3F6FF', 1.6));
  // Row lights along the nose of every higher step (visual director, 2026-12-19): lit by moonlight alone the stand
  // read as a black monolith behind a few coloured dots; the tiers now show and the crowd stands against them.
  for (let i = 1; i < 6; i++) glow.box(0, 4 + i * 3.2 - 0.08, 9.02 - i * 3, 60, 0.12, 0.06, lin('#FFE2A8', 0.9));
}

function crowdGeom() {
  const g = createPropBuilder();
  g.box(0, 0.62, 0, 0.74, 0.95, 0.3, [1, 1, 1], { bottom: false });
  g.translate(0, 1.36, 0);
  g.sphere(0.27, 6, 4, [1.1, 0.82, 0.66]);
  return g.finish();
}

/** Jumbotron: a 30 × 17 m screen on two legs, front = +Z, the wordmark over FINAL. */
function jumbotron(lit, glow) {
  const dark = lin('#12141C', 1.5);
  for (const sx of [-11, 11]) lit.box(sx, 5, -0.6, 1.4, 10, 1.4, dark);
  lit.box(0, 18.5, -0.6, 31.6, 18.6, 1.6, dark);
  glow.quad([-15, 10, 0.36], [15, 10, 0.36], [15, 27, 0.36], [-15, 27, 0.36], lin('#1A0F2E', 0.9), lin('#2A1648', 0.9));
  const gold = lin('#FFC83D', 2.6);
  const white = lin('#F3F6FF', 2.0);
  const volt = lin('#D9FF3A', 2.6);
  const capA = 3.0;
  glow.push();
  glow.translate(-(wordWidth('VOLTLINE') * capA) / 2 - 0.3, 21.4, 0.7);
  neonWord(glow, 'VOLTLINE', capA, (i) => (i === 0 ? volt : white));
  glow.pop();
  glow.tube([[-11.5, 20.3, 0.7], [11.2, 20.3, 0.7]], 0.16, 5, lin('#2DE2FF', 2.4));
  const capB = 5.6;
  glow.push();
  glow.translate(-(wordWidth('FINAL') * capB) / 2 - 0.6, 12.2, 0.75);
  glow.fx(2, 0.5, 0, 0.35);
  neonWord(glow, 'FINAL', capB, gold, 0.3);
  glow.fx(0);
  glow.pop();
  glow.tube([[-15.4, 9.6, 0.5], [15.4, 9.6, 0.5], [15.4, 27.4, 0.5], [-15.4, 27.4, 0.5]], 0.2, 4, lin('#FFC83D', 1.8), true);
}

/**
 * Build Finals Night around a track.
 * @param {object} ctx venue build context (src/render/sky.js)
 * @returns {object} VenueInstance
 */
export function build(ctx) {
  const { track, geom, bounds, groundY } = ctx;
  const dims = geom.dims;
  return buildRooftop(ctx, {
    id: 'finale', neon: '#FFC83D', cloud: '#4A2A4A', tower: '#120C24', city: '#C89A52', slab: '#6A6468', pad: '#FFC83D',
    extend(kit, sc, pools) {
      const { lit, glow } = kit;
      const cx = (bounds.minX + bounds.maxX) / 2;
      const cz = (bounds.minZ + bounds.maxZ) / 2;
      const hx = (bounds.maxX - bounds.minX) / 2;
      const hz = (bounds.maxZ - bounds.minZ) / 2;

      // ---- grandstands: along the start straight on its open side, and closer in beside the longest other
      // straights, so the race cameras see a stadium for most of the lap (the start stands alone were off-frame) ----
      const p0 = track.pieces && track.pieces[0];
      const len0 = p0 && p0.t === 'S' ? p0.len : 80;
      const people = [];
      const flashes = [];
      let stands = 0;
      const placeStand = (s, side, front, crowd) => {
        const lateral = dims.W + front + 9; // centre of an 18 m deep stand whose front is `front` m from the deck edge
        const c = sc.beside(s, side * lateral);
        if (!sc.isFreeLine(c.x, c.z, c.heading, 30, 10)) return false;
        sc.reserveLine(c.x, c.z, c.heading, 31, 12);
        // Local +X runs along the straight, local +Z faces the track.
        const yaw = side > 0 ? c.heading : c.heading + Math.PI;
        lit.push();
        glow.push();
        lit.translate(c.x, groundY, c.z);
        glow.translate(c.x, groundY, c.z);
        lit.rotateY(yaw);
        glow.rotateY(yaw);
        grandstand(lit, glow);
        lit.pop();
        glow.pop();
        kit.shadow(c.x, c.z, 34, 13, yaw);
        for (let u = -24; u <= 24; u += 12) kit.collider('grandstand', c.x + Math.cos(yaw) * u, c.z - Math.sin(yaw) * u, 12.5, groundY, groundY + 29);
        // The crowd on the six steps, a camera flash on one in ten.
        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        const cols = Math.ceil(crowd / 6);
        for (let i = 0; i < crowd; i++) {
          const row = i % 6;
          const lx = -28.5 + ((Math.floor(i / 6) + sc.rng.next() * 0.7) / cols) * 57;
          const lz = 7.5 - row * 3 + (sc.rng.next() - 0.5) * 1.2;
          const wx = c.x + cy * lx + sy * lz;
          const wz = c.z - sy * lx + cy * lz;
          const y = 4 + row * 3.2;
          people.push({ x: wx, z: wz, y, yaw: yaw + (sc.rng.next() - 0.5) * 0.5, scale: 0.9 + sc.rng.next() * 0.25, tint: lin(CROWD[sc.rng.int(4)]) });
          if (i % 10 === 3) flashes.push([wx, groundY + y + 1.5, wz, sc.rng.next()]);
        }
        if (pools.length < 4) pools.push({ x: c.x, y: groundY, z: c.z, color: '#FFE9C0', intensity: 0.9, r: 44 });
        stands++;
        return true;
      };
      const side0 = sc.outerSide(Math.min(40, len0 / 2));
      for (const s of len0 >= 170 ? [len0 * 0.28, len0 * 0.72] : [Math.max(34, len0 * 0.5)]) placeStand(s, side0, 26, 150);
      // Up to three more on the longest other straights, a third or two thirds of the way along (the trackside
      // camera of a long straight stands at its middle), 14 m from the deck edge, with a lighter crowd (holds the
      // low-tier budget).
      let extra = 0;
      for (const st of sc.straights()) {
        if (extra >= 3) break;
        if (st.isStart || st.len < 85) continue;
        for (const u of [0.33, 0.67]) {
          if (placeStand(st.s0 + Math.min(st.len - 34, Math.max(34, st.len * u)), st.out, 14, 48)) { extra++; break; }
        }
      }
      if (people.length) {
        // Tier order: every other figure first, so a thinner crowd still fills both stands.
        const order = people.filter((_, i) => i % 3 === 0).concat(people.filter((_, i) => i % 3 === 1), people.filter((_, i) => i % 3 === 2));
        kit.instances('crowd', { lit: crowdGeom() }, order, { height: 1.7, radius: 0.5 });
        for (const f of flashes) {
          glow.fx(6, f[3], 0, 0);
          glow.place(f[0], f[1], f[2], 0, 1, () => glow.box(0, 0, 0, 0.28, 0.28, 0.28, [0.5, 0.5, 0.55]));
        }
        glow.fx(0);
      }

      // ---- jumbotron across the track from the stands ----
      const js = Math.min(len0 * 0.5, 110);
      const jIdeal = sc.beside(js, -side0 * (dims.W + 36));
      const jSite = sc.findSite(jIdeal.x, jIdeal.z, 16.5, 28, { maxR: 120 });
      if (jSite) {
        const tgt = sc.beside(js, 0);
        const yaw = faceTo(jSite.x, jSite.z, tgt.x, tgt.z);
        lit.push();
        glow.push();
        lit.translate(jSite.x, groundY, jSite.z);
        glow.translate(jSite.x, groundY, jSite.z);
        lit.rotateY(yaw);
        glow.rotateY(yaw);
        jumbotron(lit, glow);
        lit.pop();
        glow.pop();
        kit.shadow(jSite.x, jSite.z, 16, 3, yaw);
        for (let u = -12; u <= 12; u += 6) kit.collider('jumbotron', jSite.x + Math.cos(yaw) * u, jSite.z - Math.sin(yaw) * u, 4.5, groundY, groundY + 28.5);
      }

      // ---- four searchlights at the corners of the roof, sweeping ±30° at 0.15 Hz ----
      kit.swing(0.52, 0.15);
      const beam = lin('#FFE9C0', 0.11);
      let k = 0;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const x = cx + sx * (hx + 40);
          const z = cz + sz * (hz + 40);
          const dir = [-sx * 0.36, 0.9, -sz * 0.36];
          const dl = Math.hypot(dir[0], dir[1], dir[2]);
          const top = [x + (dir[0] / dl) * 260, groundY + 5 + (dir[1] / dl) * 260, z + (dir[2] / dl) * 260];
          const ax = [-sx * 0.7071, 0, -sz * 0.7071]; // the beam sweeps sideways round its inward lean
          kit.cone([x, groundY + 5, z], top, 1.8, 15, beam, { pivot: [x, groundY + 5, z], axis: ax, phase: k * 1.7, sides: 14 });
          lit.place(x, groundY, z, 0, 1, () => {
            lit.cyl(3.4, 3.0, 0, 2.2, 14, lin('#20242E', 1.5));
            lit.cyl(2.6, 3.2, 2.2, 5.2, 14, lin('#2E3340', 1.5), { caps: 0 });
          });
          glow.place(x, groundY + 5.1, z, 0, 1, () => glow.cyl(3.1, 3.1, 0, 0.1, 14, lin('#FFF2D8', 3), { caps: 1 }));
          kit.shadow(x, z, 4.4);
          kit.collider('searchlight', x, z, 3.6, groundY, groundY + 5.4);
          sc.reserve(x, z, 5);
          k++;
        }
      }
    },
  });
}
