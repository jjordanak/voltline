// Voltline render — deterministic prop placement (04 §6.2). Pure: no Three.js, no DOM, Node-testable.
//
// An occupancy grid (4 m cells) over the track's bounding box + 170 m. Every cell within W + PAD of any track
// sample, at any height, is "track" and can never hold a prop: that keeps props off the deck, the plinth, the
// supports, the gantry and the neon glow strip on every layout, shipped or generated. Placement classes pick
// seeded jittered-grid candidates inside a distance band and mark what they use.
//
// Camera rule (measured with the real rig over all 11 layouts, tests/render/venues.test.mjs): chase / far cameras
// stay within 20.8 m of the centreline and at least 4.0 m above the venue ground; the overhead camera stays within
// 8.8 m and at most 41 m above the road. So anything taller than LOW_HEIGHT must stand at least CAM_LATERAL from the centreline.
//
// All positions here are Three.js world space (x, z); sim (x, y) maps to (x, −y).

import { mulberry32, hash32 } from '../../core/prng.js';
import { poseAt } from '../../core/track/sample.js';

/** Scatter constants (metres). */
export const SCATTER = Object.freeze({
  CELL: 4, MARGIN: 170, PAD: 9, D_MAX: 110,
  CAM_LATERAL: 23, // tall things keep this far from the centreline (plus their own radius)
  LOW_HEIGHT: 2.9, // anything nearer than CAM_LATERAL must be lower than this
  OVERHEAD_CLEAR: 46, // anything above the deck must start this high above the road (overhead camera: 41 m)
});

/**
 * Create the scatter of one race.
 * @param {object} track compiled Track
 * @param {{W: number, WB: number, groundY: number}} dims from `trackDims`
 * @param {{minX: number, maxX: number, minZ: number, maxZ: number}} bounds Three-space box of the deck
 * @param {string} venueId seeds the placement together with `track.id` (04 §6.2)
 * @returns {object} scatter (see the methods' own comments)
 */
export function createScatter(track, dims, bounds, venueId) {
  const { CELL, MARGIN, PAD, D_MAX } = SCATTER;
  const rng = mulberry32(hash32(`${track.id}:${venueId}`));
  const x0 = bounds.minX - MARGIN;
  const z0 = bounds.minZ - MARGIN;
  const nx = Math.ceil((bounds.maxX - bounds.minX + 2 * MARGIN) / CELL);
  const nz = Math.ceil((bounds.maxZ - bounds.minZ + 2 * MARGIN) / CELL);
  const dist = new Float32Array(nx * nz).fill(D_MAX);
  const occ = new Uint8Array(nx * nz); // 0 free, 1 track, 2 taken
  const edge = dims.W + PAD;
  const N = track.N;
  const tx = new Float32Array(N);
  const tz = new Float32Array(N);
  for (let i = 0; i < N; i++) { tx[i] = track.x[i]; tz[i] = -track.y[i]; }

  // Distance field: splat every second sample over a D_MAX disc.
  const reach = Math.ceil(D_MAX / CELL);
  for (let i = 0; i < N; i += 2) {
    const cx = Math.floor((tx[i] - x0) / CELL);
    const cz = Math.floor((tz[i] - z0) / CELL);
    const ia = Math.max(0, cx - reach);
    const ib = Math.min(nx - 1, cx + reach);
    const ja = Math.max(0, cz - reach);
    const jb = Math.min(nz - 1, cz + reach);
    for (let j = ja; j <= jb; j++) {
      const dz = z0 + (j + 0.5) * CELL - tz[i];
      for (let k = ia; k <= ib; k++) {
        const dx = x0 + (k + 0.5) * CELL - tx[i];
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < dist[j * nx + k]) dist[j * nx + k] = d;
      }
    }
  }
  // A cell is "track" when any part of it can be within `edge` of the centreline (cell half-diagonal 2.83 m, sample step 2 m).
  for (let c = 0; c < dist.length; c++) if (dist[c] < edge + 3.2) occ[c] = 1;

  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  const hx = (bounds.maxX - bounds.minX) / 2;
  const hz = (bounds.maxZ - bounds.minZ) / 2;
  const pose = {};

  const cellOf = (x, z) => {
    const k = Math.floor((x - x0) / CELL);
    const j = Math.floor((z - z0) / CELL);
    return k < 0 || j < 0 || k >= nx || j >= nz ? -1 : j * nx + k;
  };

  const sc = {
    rng, edge, cell: CELL, bounds, center: [cx, cz], half: [hx, hz],

    /**
     * Exact plan distance from a point to the track centreline (1 m samples).
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    exactDist(x, z) {
      let best = Infinity;
      for (let i = 0; i < N; i++) {
        const dx = tx[i] - x;
        const dz = tz[i] - z;
        const d = dx * dx + dz * dz;
        if (d < best) best = d;
      }
      return Math.sqrt(best);
    },

    /**
     * Approximate plan distance to the centreline from the grid (±3 m, capped at D_MAX; D_MAX outside the grid).
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    distAt(x, z) {
      const c = cellOf(x, z);
      return c < 0 ? D_MAX : dist[c];
    },

    /**
     * Distance outside the deck's bounding box (0 inside).
     * @param {number} x
     * @param {number} z
     * @returns {number}
     */
    outside(x, z) {
      const qx = Math.max(Math.abs(x - cx) - hx, 0);
      const qz = Math.max(Math.abs(z - cz) - hz, 0);
      return Math.sqrt(qx * qx + qz * qz);
    },

    /**
     * True when every cell under a disc is free (not track, not taken) and inside the grid.
     * @param {number} x
     * @param {number} z
     * @param {number} r footprint radius
     * @returns {boolean}
     */
    isFree(x, z, r) {
      const rr = r + CELL * 0.5;
      const ia = Math.floor((x - rr - x0) / CELL);
      const ib = Math.floor((x + rr - x0) / CELL);
      const ja = Math.floor((z - rr - z0) / CELL);
      const jb = Math.floor((z + rr - z0) / CELL);
      if (ia < 0 || ja < 0 || ib >= nx || jb >= nz) return false;
      for (let j = ja; j <= jb; j++) {
        for (let k = ia; k <= ib; k++) {
          const dx = Math.max(Math.abs(x0 + (k + 0.5) * CELL - x) - CELL * 0.5, 0);
          const dz = Math.max(Math.abs(z0 + (j + 0.5) * CELL - z) - CELL * 0.5, 0);
          if (dx * dx + dz * dz <= r * r && occ[j * nx + k]) return false;
        }
      }
      return true;
    },

    /**
     * Mark the cells under a disc as taken.
     * @param {number} x
     * @param {number} z
     * @param {number} r
     */
    reserve(x, z, r) {
      const ia = Math.max(0, Math.floor((x - r - x0) / CELL));
      const ib = Math.min(nx - 1, Math.floor((x + r - x0) / CELL));
      const ja = Math.max(0, Math.floor((z - r - z0) / CELL));
      const jb = Math.min(nz - 1, Math.floor((z + r - z0) / CELL));
      for (let j = ja; j <= jb; j++) {
        for (let k = ia; k <= ib; k++) {
          const dx = Math.max(Math.abs(x0 + (k + 0.5) * CELL - x) - CELL * 0.5, 0);
          const dz = Math.max(Math.abs(z0 + (j + 0.5) * CELL - z) - CELL * 0.5, 0);
          if (dx * dx + dz * dz <= r * r && !occ[j * nx + k]) occ[j * nx + k] = 2;
        }
      }
    },

    /**
     * Free test for an elongated footprint (a capsule along `yaw`): pipes, rulers, rows.
     * @param {number} x centre
     * @param {number} z
     * @param {number} yaw radians (local +X direction)
     * @param {number} half half length
     * @param {number} r radius
     * @returns {boolean}
     */
    isFreeLine(x, z, yaw, half, r) {
      const dx = Math.cos(yaw);
      const dz = -Math.sin(yaw);
      const n = Math.max(1, Math.ceil((2 * half) / Math.max(2, r)));
      for (let i = 0; i <= n; i++) {
        const u = -half + (2 * half * i) / n;
        if (!sc.isFree(x + dx * u, z + dz * u, r)) return false;
      }
      return true;
    },

    /** Reserve an elongated footprint (see `isFreeLine`). */
    reserveLine(x, z, yaw, half, r) {
      const dx = Math.cos(yaw);
      const dz = -Math.sin(yaw);
      const n = Math.max(1, Math.ceil((2 * half) / Math.max(2, r)));
      for (let i = 0; i <= n; i++) {
        const u = -half + (2 * half * i) / n;
        sc.reserve(x + dx * u, z + dz * u, r);
      }
    },

    /**
     * True when a prop of this size may stand here without reaching a camera path.
     * @param {number} x
     * @param {number} z
     * @param {number} r footprint radius
     * @param {number} h height above the ground
     * @returns {boolean}
     */
    cameraSafe(x, z, r, h) {
      return h <= SCATTER.LOW_HEIGHT || sc.distAt(x, z) - r >= SCATTER.CAM_LATERAL + 3;
    },

    /**
     * Point beside the track: station `s`, `d` metres left of the centreline (negative = right).
     * @param {number} s station
     * @param {number} d lateral offset
     * @returns {{x: number, z: number, y: number, heading: number, fx: number, fz: number, lx: number, lz: number}}
     *   position, road height, heading (radians), forward and left unit vectors in the ground plane
     */
    beside(s, d) {
      const p = poseAt(track, s, d, pose);
      const c = Math.cos(p.heading);
      const sn = Math.sin(p.heading);
      return { x: p.x, z: -p.y, y: p.z, heading: p.heading, fx: c, fz: -sn, lx: -sn, lz: -c };
    },

    /**
     * Seeded placement of one class (04 §6.2 step 3).
     * @param {object} spec
     * @param {number} spec.count wanted instances
     * @param {number} spec.r footprint radius at scale 1
     * @param {number} [spec.h] height at scale 1 (camera rule; default 1)
     * @param {number[]} [spec.band] [min, max] metres beyond the track band's edge (W + PAD from the centreline)
     * @param {number[]} [spec.outside] [min, max] metres outside the bounding box (the `far` class)
     * @param {number[]} [spec.scale] [min, max] uniform scale (default 0.85 … 1.15)
     * @param {number} [spec.gap] extra reserved radius round each instance (default 0.5)
     * @param {number} [spec.len] half length of an elongated footprint (reserved along the instance's yaw)
     * @param {(x: number, z: number, d: number) => boolean} [spec.where] extra filter (d = centreline distance)
     * @param {(x: number, z: number) => number} [spec.yaw] yaw rule (default uniform)
     * @returns {Array<{x: number, z: number, yaw: number, scale: number, v: number, d: number}>} `v` is a
     *   uniform variant number in [0, 1)
     */
    place(spec) {
      const r = spec.r;
      const h = spec.h === undefined ? 1 : spec.h;
      const pitch = Math.max(1.5 * 2 * r, CELL);
      const sMin = spec.scale ? spec.scale[0] : 0.85;
      const sMax = spec.scale ? spec.scale[1] : 1.15;
      const cand = [];
      const cols = Math.floor((nx * CELL) / pitch);
      const rows = Math.floor((nz * CELL) / pitch);
      for (let j = 0; j < rows; j++) {
        for (let k = 0; k < cols; k++) {
          const x = x0 + (k + 0.15 + 0.7 * rng.next()) * pitch;
          const z = z0 + (j + 0.15 + 0.7 * rng.next()) * pitch;
          const d = sc.distAt(x, z);
          if (spec.band && (d - edge < spec.band[0] || d - edge > spec.band[1])) continue;
          if (spec.outside) {
            const o = sc.outside(x, z);
            if (o < spec.outside[0] || o > spec.outside[1]) continue;
          }
          if (spec.where && !spec.where(x, z, d)) continue;
          cand.push(x, z, d);
        }
      }
      // Fisher–Yates over the candidate triples.
      const n = cand.length / 3;
      const order = new Int32Array(n);
      for (let i = 0; i < n; i++) order[i] = i;
      for (let i = n - 1; i > 0; i--) {
        const j = rng.int(i + 1);
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
      }
      const out = [];
      const gap = spec.gap === undefined ? 0.5 : spec.gap;
      for (let i = 0; i < n && out.length < spec.count; i++) {
        const o = order[i] * 3;
        const x = cand[o];
        const z = cand[o + 1];
        const scale = sMin + (sMax - sMin) * rng.next();
        const yaw = spec.yaw ? spec.yaw(x, z) : rng.next() * Math.PI * 2;
        const v = rng.next();
        const rr = r * scale;
        if (!sc.cameraSafe(x, z, spec.len ? spec.len * scale : rr, h * scale)) continue;
        if (spec.len) {
          if (!sc.isFreeLine(x, z, yaw, spec.len * scale, rr)) continue;
          sc.reserveLine(x, z, yaw, spec.len * scale, rr + gap);
        } else {
          if (!sc.isFree(x, z, rr)) continue;
          sc.reserve(x, z, rr + gap);
        }
        out.push({ x, z, yaw, scale, v, d: cand[o + 2] });
      }
      return out;
    },

    /**
     * The free position nearest to an ideal one (landmarks: "by rule, then nudged until it fits").
     * @param {number} x ideal position
     * @param {number} z
     * @param {number} r footprint radius
     * @param {number} h height (camera rule)
     * @param {{maxR?: number, step?: number, where?: (x: number, z: number) => boolean, reserve?: boolean}} [o]
     * @returns {{x: number, z: number}|null} null when nothing fits within `maxR`
     */
    findSite(x, z, r, h, o = {}) {
      const maxR = o.maxR === undefined ? 120 : o.maxR;
      const step = o.step || CELL;
      const ok = (px, pz) => sc.isFree(px, pz, r) && sc.cameraSafe(px, pz, r, h) && (!o.where || o.where(px, pz));
      let found = null;
      if (ok(x, z)) found = { x, z };
      for (let ring = step; !found && ring <= maxR; ring += step) {
        const m = Math.max(8, Math.round((2 * Math.PI * ring) / step));
        for (let i = 0; i < m && !found; i++) {
          const a = (i / m) * Math.PI * 2;
          const px = x + Math.cos(a) * ring;
          const pz = z + Math.sin(a) * ring;
          if (ok(px, pz)) found = { x: px, z: pz };
        }
      }
      if (found && o.reserve !== false) sc.reserve(found.x, found.z, r + 1);
      return found;
    },

    /**
     * The straights of the layout, longest first.
     * @returns {Array<{s0: number, s1: number, len: number, mid: number, isStart: boolean, out: number}>} `mid` is
     *   the middle station; `out` is +1 when the left side is the open (outer) side, −1 when the right side is
     */
    straights() {
      const list = [];
      const pieces = track.pieces || [];
      const last = pieces.length - 1;
      for (const p of pieces) {
        if (p.t !== 'S' || p.len < 20) continue;
        const mid = (p.s0 + p.s1) / 2;
        const isStart = p.index === 0 || (p.index === last && pieces[0].t === 'S');
        list.push({ s0: p.s0, s1: p.s1, len: p.len, mid, isStart, out: sc.outerSide(mid) });
      }
      if (!list.length) list.push({ s0: 0, s1: Math.min(60, track.L), len: Math.min(60, track.L), mid: 30, isStart: true, out: sc.outerSide(30) });
      list.sort((a, b) => b.len - a.len);
      return list;
    },

    /**
     * Which side of the track at station `s` faces open ground: +1 left, −1 right. Probes both sides for the
     * first other piece of track; the side with the longer clear run wins (ties go to the side facing away from the
     * box centre).
     * @param {number} s station
     * @returns {number}
     */
    outerSide(s) {
      const run = (side) => {
        for (let u = edge + 8; u < 200; u += 4) {
          const p = sc.beside(s, side * u);
          const c = cellOf(p.x, p.z);
          if (c < 0) return 400;
          if (occ[c] === 1) return u;
        }
        return 400;
      };
      const l = run(1);
      const r = run(-1);
      if (l !== r) return l > r ? 1 : -1;
      const p = sc.beside(s, 0);
      return (p.x - cx) * p.lx + (p.z - cz) * p.lz >= 0 ? 1 : -1;
    },

    /**
     * Clear run beside the track at station `s` on one side: metres from the centreline to the next piece of track
     * (400 = none before the grid ends).
     * @param {number} s
     * @param {number} side +1 left, −1 right
     * @returns {number}
     */
    clearRun(s, side) {
      for (let u = edge + 8; u < 260; u += 4) {
        const p = sc.beside(s, side * u);
        const c = cellOf(p.x, p.z);
        if (c < 0) return 400;
        if (occ[c] === 1) return u;
      }
      return 400;
    },

    /**
     * Sort placements so the most important come first: nearest the start line (04 §6.1).
     * @param {object[]} list placements
     * @returns {object[]} the same array, sorted
     */
    byImportance(list) {
      const sx = tx[0];
      const sz = tz[0];
      return list.sort((a, b) => ((a.x - sx) ** 2 + (a.z - sz) ** 2) - ((b.x - sx) ** 2 + (b.z - sz) ** 2));
    },

    /** Grid internals for tests: `{ nx, nz, x0, z0, occ, dist }`. */
    grid: { nx, nz, x0, z0, occ, dist },
  };
  return sc;
}
