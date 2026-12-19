// Voltline render — pure builders for everything that stands on or under the track (04 §4.6, §4.7, §4.9):
// supports, girder lights, marker posts, zone gates, corner chevron boards, crest signs and the start gantry.
// Dark parts are appended to the body builder and emissive parts to the neon builder, so they cost no draw calls.
// Signs and gantry lamps are returned as instance lists (track.js turns them into two instanced draws).

import { poseAt } from '../../core/track/sample.js';
import { hexToLinear, inRange } from './ribbon.js';

/** Glyph codes of the sign shader. */
export const SIGN = Object.freeze({ chevron: 0, crest: 1, zoneOpen: 2, zoneClose: 3 });

/** Corner severity colours 1–5 (04 §2.1), linear. */
export const SEVERITY_COLORS = Object.freeze(['#3DFF9A', '#B8FF3D', '#FFD23D', '#FF8A2A', '#FF4258'].map((h) => hexToLinear(h)));

/** Start gantry dimensions (metres). The beam is high enough for every chase camera to pass underneath. */
export const GANTRY = Object.freeze({ S: 4, H: 10.4, POST: 0.5, BEAM: 0.8, POST_OUT: 0.8, POD: 1.0, POD_Y: [5.9, 4.6, 3.3], LAMP_R: 0.2 });

const SUPPORT_STYLES = Object.freeze({
  steel: { sides: 4, r0: 0.354, r1: 0.354, brace: true, alt: 0, ring: false },
  blocks: { sides: 4, r0: 0.85, r1: 0.85, brace: false, alt: 15, ring: false },
  chrome: { sides: 12, r0: 0.35, r1: 0.35, brace: false, alt: 0, ring: true },
  timber: { sides: 4, r0: 0.32, r1: 0.32, brace: true, alt: 0, ring: false },
  ice: { sides: 6, r0: 0.6, r1: 0.4, brace: false, alt: 0, ring: true },
});

const pose = {};

function frameAt(track, s) {
  const p = poseAt(track, s, 0, pose);
  const c = Math.cos(p.heading);
  const sn = Math.sin(p.heading);
  return { x: p.x, y: p.z, z: -p.y, heading: p.heading, fx: c, fz: -sn, lx: -sn, lz: -c, tb: p.tanBank, grade: p.grade };
}

const point = (f, d, h) => [f.x + f.lx * d, f.y + h - d * f.tb, f.z + f.lz * d];
const sampleOf = (track, s) => Math.round(((((s % track.L) + track.L) % track.L)) / track.ds) % track.N;
const scaled = (rgb, k) => [rgb[0] * k, rgb[1] * k, rgb[2] * k];
const UP = [0, 1, 0];

/** A box whose long axis runs from point a to point b, with square section `t`. */
function beamBetween(builder, a, b, t, rgb) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  const ux = [dx / len, dy / len, dz / len];
  // Any axis not parallel to ux gives a usable frame.
  const ref = Math.abs(ux[1]) > 0.9 ? [1, 0, 0] : UP;
  let uz = [ux[1] * ref[2] - ux[2] * ref[1], ux[2] * ref[0] - ux[0] * ref[2], ux[0] * ref[1] - ux[1] * ref[0]];
  const zl = Math.sqrt(uz[0] * uz[0] + uz[1] * uz[1] + uz[2] * uz[2]) || 1;
  uz = [uz[0] / zl, uz[1] / zl, uz[2] / zl];
  const uy = [uz[1] * ux[2] - uz[2] * ux[1], uz[2] * ux[0] - uz[0] * ux[2], uz[0] * ux[1] - uz[1] * ux[0]];
  builder.box([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], ux, uy, uz, len / 2, t / 2, t / 2, rgb);
}

function supportRanges(track, dims, prof) {
  const { N } = track;
  const need = (i) => prof.skirt[i] < 0.5 && track.z[i] - prof.td[i] - dims.groundY > 0.8;
  let start = -1;
  for (let i = 0; i < N; i++) if (!need(i)) { start = i; break; }
  if (start < 0) return [[0, N - 1]];
  const out = [];
  let open = -1;
  for (let k = 1; k <= N; k++) {
    const i = (start + k) % N;
    if (need(i)) {
      if (open < 0) open = start + k;
    } else if (open >= 0) {
      out.push([open, start + k - 1]);
      open = -1;
    }
  }
  return out;
}

function addSupports(track, dims, prof, lk, body, neon) {
  const { N, ds } = track;
  const st = SUPPORT_STYLES[lk.supportStyle] || SUPPORT_STYLES.steel;
  const list = [];
  const blocked = (x, z, deckZ, radius) => {
    const r2 = radius * radius;
    for (let k = 0; k < N; k++) {
      if (track.z[k] > deckZ - 3) continue;
      const dx = track.x[k] - x;
      const dz = -track.y[k] - z;
      if (dx * dx + dz * dz < r2) return true;
    }
    return false;
  };
  let serial = 0;
  for (const [i0, i1] of supportRanges(track, dims, prof)) {
    const s0 = i0 * ds;
    const s1 = i1 * ds;
    const stations = [s0];
    for (let m = Math.ceil((s0 + 4) / 12) * 12; m <= s1 - 4; m += 12) stations.push(m);
    if (s1 - s0 > 4) stations.push(s1);
    for (const s of stations) {
      const f = frameAt(track, s);
      const i = sampleOf(track, s);
      const td = prof.td[i];
      const placed = [];
      for (const side of [1, -1]) {
        for (const [dAbs, radius] of [[dims.W - 0.6, dims.W + 1.5], [dims.WB + 0.7, dims.WB + 0.5]]) {
          const d = side * dAbs;
          const p = point(f, Math.sign(d) * Math.min(dAbs, dims.WB), -td);
          const x = f.x + f.lx * d;
          const z = f.z + f.lz * d;
          if (blocked(x, z, f.y, radius)) continue;
          const top = dAbs > dims.WB ? p[1] - 0.2 : p[1];
          if (top - dims.groundY < 0.4) break;
          const yaw = f.heading + Math.PI / 4 + ((serial & 1) ? st.alt * Math.PI / 180 : 0);
          body.prism(x, z, dims.groundY, top, st.r0, st.r1, st.sides, yaw, lk.support);
          if (st.ring && top - dims.groundY > 1.5) {
            const y = (dims.groundY + top) / 2;
            neon.prism(x, z, y - 0.05, y + 0.05, 0.42, 0.42, 12, 0, scaled(side > 0 ? lk.neonL : lk.neonR, 2.0));
          }
          placed.push({ d, x, z, top });
          serial++;
          break;
        }
      }
      if (!placed.length) continue;
      // Cross-beam directly under the deck, following the bank; long enough to reach a portal column.
      const reach = Math.max(dims.WB, ...placed.map((c) => Math.abs(c.d) + 0.25));
      const tl = 1 / Math.sqrt(1 + f.tb * f.tb);
      const uz = [-f.lx * tl, f.tb * tl, -f.lz * tl];
      const ux = [f.fx, 0, f.fz];
      const uy = [uz[1] * ux[2] - uz[2] * ux[1], uz[2] * ux[0] - uz[0] * ux[2], uz[0] * ux[1] - uz[1] * ux[0]];
      body.box([f.x, f.y - td - 0.2, f.z], ux, uy, uz, 0.25, 0.2, reach, scaled(lk.support, 0.8));
      // Its lit edge: a thin neon line along the bottom of the beam (the deck underside reads as night, not grey).
      const yb = f.y - td - 0.2 - 0.212 * uy[1];
      neon.box([f.x - 0.212 * uy[0], yb, f.z - 0.212 * uy[2]], ux, uy, uz, 0.08, 0.012, reach, scaled(serial & 1 ? lk.neonR : lk.neonL, 1.2));
      if (st.brace && placed.length === 2) {
        const h = Math.min(placed[0].top, placed[1].top) - dims.groundY;
        if (h > 3) {
          const [a, b] = placed;
          beamBetween(body, [a.x, dims.groundY + 0.3, a.z], [b.x, b.top - 0.6, b.z], 0.14, scaled(lk.support, 0.7));
          beamBetween(body, [b.x, dims.groundY + 0.3, b.z], [a.x, a.top - 0.6, a.z], 0.14, scaled(lk.support, 0.7));
        }
      }
      // `cols`: each column as a vertical cylinder [x, z, radius, top] (camera sight tests: R2-RENDER-04).
      list.push({ s, x: f.x, y: f.y - td, z: f.z, heading: f.heading, columns: placed.length,
        cols: placed.map((c) => [c.x, c.z, Math.max(st.r0, st.r1), c.top]) });
    }
  }
  return list;
}

function addGirderLights(track, dims, prof, lk, neon) {
  const col = scaled(lk.girder, 2.5);
  for (const b of track.bridges) {
    const len = (((b.upper[1] - b.upper[0]) % track.L) + track.L) % track.L;
    for (let m = 2; m < len; m += 4) {
      const s = b.upper[0] + m;
      const f = frameAt(track, s);
      const td = prof.td[sampleOf(track, s)];
      for (const side of [1, -1]) {
        const d = side * (dims.WB + 0.012);
        const c = point(f, d, -td * 0.5);
        const a = [c[0] - f.fx * 0.125 * side, c[1] - 0.06, c[2] - f.fz * 0.125 * side];
        const e = [c[0] + f.fx * 0.125 * side, c[1] - 0.06, c[2] + f.fz * 0.125 * side];
        neon.quad(e, a, [a[0], a[1] + 0.12, a[2]], [e[0], e[1] + 0.12, e[2]], col);
      }
    }
  }
}

function addPostsAndGates(track, dims, prof, lk, body, neon, signs) {
  const { L } = track;
  const hbAt = (i, side) => (side > 0 ? prof.hbL[i] : prof.hbR[i]);
  // Marker posts every 20 m on alternating sides, standing on the barrier cap (speed parallax).
  let k = 0;
  for (let s = 10; s < L - 5; s += 20, k++) {
    if (track.bridges.some((b) => inRange(s, b.lower[0], b.lower[1], L))) continue;
    const side = k & 1 ? -1 : 1;
    const f = frameAt(track, s);
    const hb = hbAt(sampleOf(track, s), side);
    const base = point(f, side * (dims.WB - 0.15), hb);
    const ux = [f.fx, 0, f.fz];
    const uz = [-f.lx, 0, -f.lz];
    body.box([base[0], base[1] + 0.30, base[2]], ux, UP, uz, 0.05, 0.30, 0.05, lk.post, { bottom: false, top: false });
    neon.box([base[0], base[1] + 0.64, base[2]], ux, UP, uz, 0.06, 0.04, 0.06, scaled(side > 0 ? lk.neonL : lk.neonR, 2.0),
      { bottom: false });
  }
  // Zone gates: where a lane-change zone opens, and where the last change can start (s1 − 18).
  const gate = (s, type, rgb) => {
    const f = frameAt(track, s);
    const i = sampleOf(track, s);
    for (const side of [1, -1]) {
      const base = point(f, side * (dims.WB - 0.15), hbAt(i, side));
      body.box([base[0], base[1] + 0.7, base[2]], [f.fx, 0, f.fz], UP, [-f.lx, 0, -f.lz], 0.06, 0.7, 0.06, lk.post,
        { bottom: false });
      signs.push({ x: base[0] - f.fx * 0.07, y: base[1] + 1.05, z: base[2] - f.fz * 0.07, yaw: f.heading - Math.PI / 2,
        w: 0.8, h: 0.8, type, flip: 0, color: rgb });
    }
  };
  for (const z of track.zones) {
    gate(z.s0, SIGN.zoneOpen, scaled(lk.zoneOpen, 2.2));
    if (z.s1 - 18 > z.s0 + 4) gate(z.s1 - 18, SIGN.zoneClose, scaled(lk.zoneClose, 2.2));
  }
}

function addBoards(track, dims, prof, lk, body, signs) {
  const board = (s, side, type, rgb, flip) => {
    const f = frameAt(track, s);
    const i = sampleOf(track, s);
    const hb = side > 0 ? prof.hbL[i] : prof.hbR[i];
    const p = point(f, side * (dims.WB + 0.15), hb + 0.6);
    const yaw = f.heading - Math.PI / 2 + side * (25 * Math.PI / 180);
    signs.push({ x: p[0], y: p[1], z: p[2], yaw, w: 1.6, h: 1.0, type, flip, color: rgb });
    // A dark backing plate and a short stalk so the board is not a floating decal.
    const nx = Math.sin(yaw);
    const nz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    body.box([p[0] - nx * 0.04, p[1], p[2] - nz * 0.04], [rx, 0, rz], UP, [nx, 0, nz], 0.86, 0.56, 0.03, lk.post);
    body.box([p[0] - nx * 0.04, p[1] - 0.55, p[2] - nz * 0.04], [rx, 0, rz], UP, [nx, 0, nz], 0.06, 0.12, 0.03, lk.post);
  };
  for (const c of track.corners) {
    if (c.severity < 2) continue;
    const n = Math.min(8, Math.max(2, Math.round(c.angle / 15)));
    const span = (c.s1 - c.s0) / 3;
    const side = c.dir > 0 ? -1 : 1; // outside wall
    const rgb = scaled(SEVERITY_COLORS[c.severity - 1], 2.2);
    for (let k = 0; k < n; k++) board(c.s0 + (span * (k + 0.5)) / n, side, SIGN.chevron, rgb, c.dir > 0 ? 1 : 0);
  }
  for (const h of track.hazards) {
    if (h.type !== 'crest') continue;
    board(h.s0, 1, SIGN.crest, scaled(lk.zoneClose, 2.2), 0);
    board(h.s0, -1, SIGN.crest, scaled(lk.zoneClose, 2.2), 0);
  }
}

function addGantry(track, dims, lk, body, neon) {
  const G = GANTRY;
  const f = frameAt(track, G.S);
  const F = [f.fx, 0, f.fz];
  const R = [-f.lx, 0, -f.lz]; // to the right of the direction of travel
  const postD = dims.WB + G.POST_OUT;
  const top = f.y + G.H;
  const at = (d, y, fwd = 0) => [f.x + f.lx * d + f.fx * fwd, y, f.z + f.lz * d + f.fz * fwd];
  const dark = lk.gantry;
  const lamps = [];
  for (const side of [1, -1]) {
    const d = side * postD;
    body.box(at(d, (dims.groundY + top) / 2), F, UP, R, G.POST / 2, (top - dims.groundY) / 2, G.POST / 2, dark, { bottom: false });
    // Braces up to the beam, front and back.
    for (const fwd of [0.17, -0.17]) {
      beamBetween(body, at(d, top - 3.4, fwd), at(side * (postD - 2.6), top - G.BEAM, fwd), 0.16, scaled(dark, 0.8));
    }
    // The light tree on the inner side of the post: three pods, four lamps each, facing the grid.
    G.POD_Y.forEach((py, pod) => {
      const dc = side * (postD - 0.25 - G.POD / 2);
      body.box(at(dc, f.y + py), F, UP, R, 0.15, G.POD / 2, G.POD / 2, scaled(dark, 0.5));
      for (const ox of [-0.24, 0.24]) {
        for (const oy of [-0.24, 0.24]) lamps.push({ pod, x: at(dc + ox, f.y + py + oy, -0.165)[0], y: f.y + py + oy, z: at(dc + ox, 0, -0.165)[2] });
      }
    });
    // A neon accent up the post (reads as the frame's silhouette at night).
    neon.box(at(d, f.y + (G.H - 1.2) / 2 + 0.2, -G.POST / 2 - 0.01), F, UP, R, 0.012, (G.H - 1.6) / 2, 0.035,
      scaled(side > 0 ? lk.neonL : lk.neonR, 2.2));
  }
  body.box(at(0, top - G.BEAM / 2), F, UP, R, G.BEAM / 2, G.BEAM / 2, postD + G.POST / 2, dark);
  neon.box(at(0, top - G.BEAM - 0.02, -G.BEAM / 2), F, UP, R, 0.03, 0.03, postD - 0.4, scaled(lk.zoneOpen, 1.8));
  const boardW = Math.min(9, 2 * postD - 1.0);
  return {
    s: G.S,
    yaw: f.heading,
    roadY: f.y,
    lamps,
    lampRadius: G.LAMP_R,
    lampNormal: [-f.fx, 0, -f.fz],
    board: { centre: at(0, top - G.BEAM / 2 + 0.1, -G.BEAM / 2 - 0.03), right: R, up: UP, normal: [-f.fx, 0, -f.fz], w: boardW, h: 1.6 },
    pool: at(0, f.y, -8),
    cannons: [at(postD, top), at(-postD, top)],
  };
}

/**
 * Add all furniture of a track to the body and neon builders.
 * @param {object} track compiled Track
 * @param {object} dims from `trackDims`
 * @param {object} prof from `buildProfiles`
 * @param {object} lk look (linear colours; see `buildTrackGeometry`). Optional `zoneOpen`, `zoneClose` colours.
 * @param {object} body mesh builder for dark parts
 * @param {object} neon mesh builder for emissive parts
 * @returns {{gantry:object, signs:object[], supports:object[]}} instance lists for track.js and the venue
 */
export function addFurniture(track, dims, prof, lk, body, neon) {
  const look = { zoneOpen: hexToLinear('#2DE2FF'), zoneClose: hexToLinear('#FFAA1F'), ...lk };
  const signs = [];
  const supports = addSupports(track, dims, prof, look, body, neon);
  addGirderLights(track, dims, prof, look, neon);
  addPostsAndGates(track, dims, prof, look, body, neon, signs);
  addBoards(track, dims, prof, look, body, signs);
  const gantry = addGantry(track, dims, look, body, neon);
  return { gantry, signs, supports };
}
