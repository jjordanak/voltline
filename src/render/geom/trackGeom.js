// Voltline render — pure track geometry (04 §4.1–§4.4). No Three.js import; returns typed arrays.
//
// Input: the compiled Track of 01 §9.7 (1 m tables). Output: the decimated cross-sections ("frames"), the road
// ribbon, the body mesh (barriers, deck sides, underside), the barrier neon, the ground shadow / glow strip and
// the data texture that drives all paint in the road shader. Furniture (supports, posts, signs, gantry) is added
// by geom/trackFurniture.js into the same builders so the whole track stays at a handful of draw calls.

import { createFrames, framePoint, createMeshBuilder, smoothCircular, inRange, rangeDistance } from './ribbon.js';
import { addFurniture } from './trackFurniture.js';

/** Fixed dimensions of 04 §4.1 (metres). */
export const TRACK_GEOM = Object.freeze({
  APRON: 0.5, // rendered road beyond the sim deck
  BARRIER_W: 0.30,
  TD: 0.35, // deck thickness
  TD_BRIDGE: 1.10, // girder depth inside bridges[].upper ± 10 m
  HB_HIGH: 0.55,
  HB_LOW: 0.18,
  GROUND_DROP: 0.40, // groundY = min(z) − this
  CORNER_K: 1 / 80, // |kPhys| above this is "a corner" for walls and kerbs
  TEX_WIDTH: 2048,
  MAX_SECTIONS: 1200,
  GLOW_REACH: 7.0, // ground glow / shadow strip extends this far beyond the barrier
});

/** Decimation tolerances of 04 §4.2 (heading tightened from 3° to 2.5° for smoother rails). */
export const DECIMATE_FINE = Object.freeze({ heading: 2.5, grade: 0.012, bank: 1.5, dist: 8 });
/** The fallback tolerances used when the fine pass exceeds MAX_SECTIONS. */
export const DECIMATE_COARSE = Object.freeze({ heading: 4.5, grade: 0.018, bank: 2.2, dist: 10 });

/** Feature codes in the data texture's lane rows. */
export const FEATURE_CODE = Object.freeze({ none: 0, charge: 1, slick: 2, grid: 3 });

const DEG = Math.PI / 180;
const smooth01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Widths and heights of a track (04 §4.1).
 * `baseY` is the track's own lowest centreline height. `groundY` is the venue ground: it has to lie below the
 * lowest deck EDGE, and banking (01 §9.7: z − d·tanBank about the centreline) drops the inside edge of a banked
 * corner by up to 3.4 m, so groundY = min(z − WB·|tanBank|) − 0.40 rather than 04's min(z) − 0.40.
 * Where the track runs at its base level the deck sides are extended down to the ground as a solid plinth.
 * @param {object} track compiled Track
 * @returns {{W:number, WR:number, WB:number, baseY:number, groundY:number, lanes:number, L:number}}
 */
export function trackDims(track) {
  const W = ((track.lanes - 1) / 2) * 3.0 + 2.0;
  const WR = W + TRACK_GEOM.APRON;
  const WB = WR + TRACK_GEOM.BARRIER_W;
  let zMin = Infinity;
  let low = Infinity;
  for (let i = 0; i < track.N; i++) {
    if (track.z[i] < zMin) zMin = track.z[i];
    const edge = track.z[i] - WB * Math.abs(track.tanBank[i]);
    if (edge < low) low = edge;
  }
  return { W, WR, WB, baseY: zMin, groundY: low - TRACK_GEOM.GROUND_DROP, lanes: track.lanes, L: track.L };
}

/**
 * Per-sample profiles derived from the tables: barrier heights, deck thickness, height above the ground,
 * under-bridge shade, kerb flags and corner severity.
 * @param {object} track
 * @param {object} dims from `trackDims`
 * @returns {{hbL:Float32Array, hbR:Float32Array, td:Float32Array, elev:Float32Array, skirt:Float32Array,
 *   shade:Float32Array, kerbL:Uint8Array, kerbR:Uint8Array, severity:Uint8Array, warnL:Float32Array,
 *   warnR:Float32Array}} `elev` = height above the track's base level; `skirt` = 1 where the deck sides reach
 *   the ground (plinth), 0 where the deck is open and stands on supports
 */
export function buildProfiles(track, dims) {
  const { N, ds, L } = track;
  const G = TRACK_GEOM;
  const rawL = new Float32Array(N);
  const rawR = new Float32Array(N);
  const td = new Float32Array(N);
  const elev = new Float32Array(N);
  const skirt = new Float32Array(N);
  const shade = new Float32Array(N);
  const kerbL = new Uint8Array(N);
  const kerbR = new Uint8Array(N);
  const severity = new Uint8Array(N);
  const warnL = new Float32Array(N);
  const warnR = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const s = i * ds;
    const k = track.kPhys[i];
    elev[i] = track.z[i] - dims.baseY;
    skirt[i] = 1 - smooth01(0.6, 2.4, elev[i]);
    const raised = elev[i] > 0.5;
    rawL[i] = raised || k < -G.CORNER_K ? G.HB_HIGH : G.HB_LOW; // right turn: the left wall is the outside
    rawR[i] = raised || k > G.CORNER_K ? G.HB_HIGH : G.HB_LOW;
    let girder = 0;
    let sh = 1;
    for (const b of track.bridges) {
      girder = Math.max(girder, 1 - smooth01(10, 16, rangeDistance(s, b.upper[0], b.upper[1], L)));
      sh = Math.min(sh, 0.55 + 0.45 * smooth01(0, 6, rangeDistance(s, b.lower[0], b.lower[1], L)));
    }
    td[i] = G.TD + (G.TD_BRIDGE - G.TD) * girder;
    shade[i] = sh;
  }
  // Kerbs: the inside edge of every corner (6 m before and after), plus the outside edge for 12 m after it ends.
  const n6 = Math.round(6 / ds);
  const n12 = Math.round(12 / ds);
  for (let i = 0; i < N; i++) {
    const k = track.kPhys[i];
    if (Math.abs(k) <= G.CORNER_K) continue;
    const inside = k > 0 ? kerbL : kerbR;
    const outside = k > 0 ? kerbR : kerbL;
    for (let j = -n6; j <= n6; j++) inside[(((i + j) % N) + N) % N] = 1;
    const next = track.kPhys[(i + 1) % N];
    if (Math.abs(next) <= G.CORNER_K || next * k < 0) for (let j = 1; j <= n12; j++) outside[(i + j) % N] = 1;
  }
  for (const c of track.corners) {
    const i0 = Math.floor(c.s0 / ds);
    const i1 = Math.ceil(c.s1 / ds);
    for (let i = i0; i <= i1; i++) severity[((i % N) + N) % N] = c.severity;
    if (c.severity >= 4) {
      // A static red warning on the outside wall through the first 20 m (04 §4.3).
      const warn = c.dir > 0 ? warnR : warnL;
      for (let m = -3; m <= 23; m++) {
        const w = smooth01(-3, 1, m) * (1 - smooth01(15, 22, m));
        const i = (((i0 + m) % N) + N) % N;
        if (w > warn[i]) warn[i] = w;
      }
    }
  }
  return {
    hbL: smoothCircular(rawL, 3), hbR: smoothCircular(rawR, 3), td, elev, skirt, shade, kerbL, kerbR, severity, warnL, warnR,
  };
}

/**
 * Choose which 1 m samples become cross-sections (04 §4.2).
 * @param {object} track
 * @param {object} prof from `buildProfiles`
 * @param {{heading:number, grade:number, bank:number, dist:number}} [tol] degrees, grade, degrees, metres
 * @returns {Int32Array} ascending sample indices, starting with 0
 */
export function decimate(track, prof, tol = DECIMATE_FINE) {
  const { N, ds, L } = track;
  const forced = new Uint8Array(N);
  const mark = (s) => { forced[Math.round((((s % L) + L) % L) / ds) % N] = 1; };
  for (const z of track.zones) { mark(z.s0); mark(z.s1); }
  for (const f of track.features) { mark(f.s0); mark(f.s1); }
  for (const b of track.bridges) {
    for (const r of [b.upper, b.lower]) { mark(r[0]); mark(r[1]); }
    mark(b.upper[0] - 16); mark(b.upper[0] - 10); mark(b.upper[1] + 10); mark(b.upper[1] + 16);
  }
  mark(3);
  mark(4);
  const keep = [0];
  let dH = 0;
  let dG = 0;
  let dB = 0;
  let dW = 0;
  let dist = 0;
  const tH = tol.heading * DEG;
  const tB = tol.bank * DEG;
  for (let i = 1; i < N; i++) {
    dH += Math.abs(track.heading[i] - track.heading[i - 1]);
    dG += Math.abs(track.grade[i] - track.grade[i - 1]);
    dB += Math.abs(Math.atan(track.tanBank[i]) - Math.atan(track.tanBank[i - 1]));
    dW += Math.abs(prof.hbL[i] - prof.hbL[i - 1]) + Math.abs(prof.hbR[i] - prof.hbR[i - 1])
      + 0.5 * Math.abs(prof.td[i] - prof.td[i - 1]) + 0.2 * Math.abs(prof.skirt[i] - prof.skirt[i - 1]);
    dist += ds;
    if (forced[i] || dH >= tH || dG >= tol.grade || dB >= tB || dist >= tol.dist || dW >= 0.06
      || track.kGeom[i] !== track.kGeom[i - 1]) {
      keep.push(i);
      dH = 0; dG = 0; dB = 0; dW = 0; dist = 0;
    }
  }
  return Int32Array.from(keep);
}

/**
 * Cross-section frames for the kept samples; the first is repeated at the end with s = L so the loop closes.
 * @param {object} track
 * @param {Int32Array} kept from `decimate`
 * @returns {object} frames (see geom/ribbon.js `createFrames`)
 */
export function buildFrames(track, kept) {
  const n = kept.length + 1;
  const fr = createFrames(n);
  for (let j = 0; j < n; j++) {
    const i = j < kept.length ? kept[j] : 0;
    const h = track.heading[i];
    const c = Math.cos(h);
    const s = Math.sin(h);
    fr.sample[j] = i;
    fr.s[j] = j < kept.length ? i * track.ds : track.L;
    fr.px[j] = track.x[i];
    fr.py[j] = track.z[i];
    fr.pz[j] = -track.y[i];
    fr.fx[j] = c;
    fr.fz[j] = -s;
    fr.lx[j] = -s;
    fr.lz[j] = -c;
    fr.tb[j] = track.tanBank[i];
    fr.grade[j] = track.grade[i];
  }
  return fr;
}

/**
 * The RGBA32F data texture of 04 §4.4. Cell (i mod width, block·rows + row) describes table cell i.
 * Rows: one per lane (feature type, start station, end station, random / grid slot), then the zone row
 * (inside?, s0, s1, 0), then the edge row (kerb left, kerb right, severity, under-bridge shade).
 * @param {object} track
 * @param {object} prof from `buildProfiles`
 * @returns {{data:Float32Array, width:number, height:number, rows:number, blocks:number}}
 */
export function buildTrackTex(track, prof) {
  const { N, ds, L, lanes } = track;
  const width = Math.min(N, TRACK_GEOM.TEX_WIDTH);
  const blocks = Math.ceil(N / width);
  const rows = lanes + 2;
  const height = blocks * rows;
  const data = new Float32Array(width * height * 4);
  const cell = (i, row) => (((Math.floor(i / width) * rows + row) * width) + (i % width)) * 4;
  const fill = (row, s0, s1, r, g, b, a, byMidpoint) => {
    const i0 = Math.floor(s0 / ds) - 1;
    const i1 = Math.ceil(s1 / ds) + 1;
    for (let k = i0; k <= i1; k++) {
      const i = ((k % N) + N) % N;
      const mid = (i + 0.5) * ds;
      // Paint cells whose span touches the range; the shader clips to the exact stations in G and B.
      const touches = byMidpoint ? inRange(mid, s0, s1, L) : (inRange(i * ds, s0, s1, L) || inRange((i + 1) * ds - 1e-6, s0, s1, L)
        || (inRange(s0, i * ds, (i + 1) * ds, L)));
      if (!touches) continue;
      const o = cell(i, row);
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a;
    }
  };
  // Grid boxes first, so a feature overlapping the grid would win.
  track.grid.forEach((slot, k) => {
    const s = ((slot.s % L) + L) % L;
    fill(slot.lane, s - 2.3, s + 2.3, FEATURE_CODE.grid, s - 2.3, s + 2.3, k, false);
  });
  track.features.forEach((f, k) => {
    const code = f.type === 'charge' ? FEATURE_CODE.charge : f.type === 'slick' ? FEATURE_CODE.slick : 0;
    if (!code || f.lane < 0 || f.lane >= lanes) return;
    const rnd = ((Math.imul(k + 1, 2654435761) >>> 0) % 1000) / 1000;
    fill(f.lane, f.s0, f.s1, code, f.s0, f.s1, rnd, false);
  });
  for (const z of track.zones) fill(lanes, z.s0, z.s1, 1, z.s0, z.s1, 0, false);
  for (let i = 0; i < N; i++) {
    const o = cell(i, lanes + 1);
    data[o] = prof.kerbL[i];
    data[o + 1] = prof.kerbR[i];
    data[o + 2] = prof.severity[i];
    data[o + 3] = prof.shade[i];
  }
  return { data, width, height, rows, blocks };
}

/**
 * Lateral vertex columns of the road ribbon, left (+d) to right: the rendered edges, every lane boundary (the
 * dividers and the outer lane edges) and every lane centre (the rails). Every painted line then lies on a mesh
 * edge, where the lateral coordinate is exact: with only the two edges, `d` was interpolated across each
 * trapezoid's diagonal and rails and dividers jogged sideways at every section in wide curves.
 * @param {{WR:number, lanes:number}} dims
 * @returns {Float64Array} lateral offsets, metres, descending
 */
export function roadColumns(dims) {
  const half = (dims.lanes - 1) / 2;
  const cols = [dims.WR];
  for (let k = 0; k <= 2 * dims.lanes; k++) {
    const d = (half - k / 2 + 0.5) * 3; // boundary, centre, boundary, … (lane k/2 centre at (half − k/2)·3)
    if (d < dims.WR - 0.05 && d > -dims.WR + 0.05) cols.push(d);
  }
  cols.push(-dims.WR);
  return Float64Array.from(cols);
}

function buildRoad(fr, dims, prof) {
  const n = fr.n;
  const cols = roadColumns(dims);
  const m = cols.length;
  const vc = n * m;
  const positions = new Float32Array(vc * 3);
  const normals = new Float32Array(vc * 3);
  const uvs = new Float32Array(vc * 2);
  const tangents = new Float32Array(vc * 3);
  const walls = new Float32Array(vc * 2);
  const indices = new (vc > 65535 ? Uint32Array : Uint16Array)((n - 1) * (m - 1) * 6);
  let o = 0;
  for (let j = 0; j < n; j++) {
    const i = fr.sample[j];
    const g = fr.grade[j];
    const tb = fr.tb[j];
    // n = normalize(Yw + Lh·tanBank − F·grade); t = normalize(F + Yw·grade)
    let nx = fr.lx[j] * tb - fr.fx[j] * g;
    let ny = 1;
    let nz = fr.lz[j] * tb - fr.fz[j] * g;
    const nl = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    nx *= nl; ny *= nl; nz *= nl;
    const tl = 1 / Math.sqrt(1 + g * g);
    for (let c = 0; c < m; c++) {
      const d = cols[c];
      const v = j * m + c;
      framePoint(fr, j, d, 0, positions, v * 3);
      normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;
      tangents[v * 3] = fr.fx[j] * tl; tangents[v * 3 + 1] = g * tl; tangents[v * 3 + 2] = fr.fz[j] * tl;
      uvs[v * 2] = d; uvs[v * 2 + 1] = fr.s[j];
      walls[v * 2] = prof.hbL[i]; walls[v * 2 + 1] = prof.hbR[i];
      if (j < n - 1 && c < m - 1) {
        const a = v;
        const b = v + m;
        indices[o++] = a; indices[o++] = a + 1; indices[o++] = b;
        indices[o++] = a + 1; indices[o++] = b + 1; indices[o++] = b;
      }
    }
  }
  return { positions, normals, uvs, tangents, walls, indices, vertexCount: vc, columns: m, triangles: (n - 1) * (m - 1) * 2 };
}

function buildGroundStrip(track, fr, dims, prof) {
  const n = fr.n;
  const positions = new Float32Array(n * 4 * 3);
  const data = new Float32Array(n * 4 * 4); // t (0 deck edge … 1 outer edge), side (+1 left, −1 right), shadow, glow
  const indices = new Uint16Array((n - 1) * 18);
  const y = dims.groundY + 0.02;
  const edge = dims.WB - 0.2;
  for (let j = 0; j < n; j++) {
    const i = fr.sample[j];
    const k = track.kPhys[i];
    const h = Math.max(0, track.z[i] - (dims.groundY + TRACK_GEOM.GROUND_DROP));
    const shadow = 0.62 * Math.min(1, Math.max(0.3, 1 - h / 14));
    const glow = Math.max(0.75 * prof.skirt[i], Math.min(1, Math.max(0, 1 - h / 5)));
    // Keep the outer vertex on the inside of a tight corner short of the centre of curvature (no fold-over).
    const reachL = k > 1e-4 ? Math.min(dims.WB + TRACK_GEOM.GLOW_REACH, 0.92 / k) : dims.WB + TRACK_GEOM.GLOW_REACH;
    const reachR = k < -1e-4 ? Math.min(dims.WB + TRACK_GEOM.GLOW_REACH, -0.92 / k) : dims.WB + TRACK_GEOM.GLOW_REACH;
    const ds4 = [reachL, edge, -edge, -reachR];
    for (let q = 0; q < 4; q++) {
      const v = j * 4 + q;
      positions[v * 3] = fr.px[j] + fr.lx[j] * ds4[q];
      positions[v * 3 + 1] = y;
      positions[v * 3 + 2] = fr.pz[j] + fr.lz[j] * ds4[q];
      data[v * 4] = q === 0 || q === 3 ? 1 : 0;
      data[v * 4 + 1] = q < 2 ? 1 : -1;
      data[v * 4 + 2] = shadow;
      data[v * 4 + 3] = glow;
    }
    if (j < n - 1) {
      let o = j * 18;
      for (let q = 0; q < 3; q++) {
        const a = j * 4 + q;
        indices[o++] = a; indices[o++] = a + 1; indices[o++] = a + 4;
        indices[o++] = a + 1; indices[o++] = a + 5; indices[o++] = a + 4;
      }
    }
  }
  return { positions, data, indices, vertexCount: n * 4, triangles: (n - 1) * 6 };
}

const scaled = (rgb, k) => [rgb[0] * k, rgb[1] * k, rgb[2] * k];

function perFrame(fr, table, fn) {
  const out = new Float32Array(fr.n);
  for (let j = 0; j < fr.n; j++) out[j] = fn(table[fr.sample[j]]);
  return out;
}

function neonColors(fr, warnTable, base, warn) {
  const out = new Float32Array(fr.n * 3);
  for (let j = 0; j < fr.n; j++) {
    const w = warnTable[fr.sample[j]];
    for (let c = 0; c < 3; c++) out[j * 3 + c] = base[c] * 2.6 * (1 - w) + warn[c] * 3.0 * w;
  }
  return out;
}

const DEFAULT_LOOK = Object.freeze({
  barrier: [0.03, 0.035, 0.05],
  support: [0.06, 0.07, 0.10],
  post: [0.012, 0.014, 0.02],
  gantry: [0.035, 0.04, 0.055],
  neonL: [1.0, 0.45, 0.07],
  neonR: [0.03, 0.75, 1.0],
  warn: [1.0, 0.055, 0.1],
  girder: [1.0, 0.69, 0.39],
  supportStyle: 'steel',
});

/**
 * Build every static array of the track.
 * @param {object} track compiled Track (01 §9.7)
 * @param {object} [look] linear-RGB colours and the support style: `{ barrier, support, post, gantry, neonL, neonR,
 *   warn, girder, supportStyle: 'steel'|'blocks'|'chrome'|'timber'|'ice' }` (any omitted field has a default)
 * @returns {object} `{ dims, prof, frames, road, body, neon, ground, tex, gantry, signs, supports, bounds, center,
 *   triangles, sections, decimation }`
 */
export function buildTrackGeometry(track, look = {}) {
  const lk = { ...DEFAULT_LOOK, ...look };
  const dims = trackDims(track);
  const prof = buildProfiles(track, dims);
  let decimation = 'fine';
  let kept = decimate(track, prof, DECIMATE_FINE);
  if (kept.length + 1 > TRACK_GEOM.MAX_SECTIONS) {
    kept = decimate(track, prof, DECIMATE_COARSE);
    decimation = 'coarse';
  }
  const fr = buildFrames(track, kept);
  const { WR, WB } = dims;
  const hbL = perFrame(fr, prof.hbL, (v) => v);
  const hbR = perFrame(fr, prof.hbR, (v) => v);
  const tdN = perFrame(fr, prof.td, (v) => -v);
  // Bottom of the outer walls: the deck underside, or the ground where the track stands on its plinth.
  const wallBottom = (side) => {
    const out = new Float32Array(fr.n);
    for (let j = 0; j < fr.n; j++) {
      const i = fr.sample[j];
      const surface = fr.py[j] - side * WB * fr.tb[j];
      const toGround = Math.min(-prof.td[i], dims.groundY - 0.05 - surface);
      out[j] = -prof.td[i] + (toGround + prof.td[i]) * prof.skirt[i];
    }
    return out;
  };
  const botL = wallBottom(1);
  const botR = wallBottom(-1);
  const road = buildRoad(fr, dims, prof);

  // Body: per side inner wall, cap, outer wall; then the underside (04 §4.3).
  const body = createMeshBuilder();
  const wall = lk.barrier;
  const cap = scaled(wall, 0.6);
  const under = scaled(wall, 0.25);
  body.strips(fr, [
    { d0: WR + 0.05, h0: hbL, d1: WR, h1: 0, color: wall },
    { d0: WB, h0: hbL, d1: WR + 0.05, h1: hbL, color: cap },
    { d0: WB, h0: botL, d1: WB, h1: hbL, color: scaled(wall, 0.55), color1: wall },
    { d0: -WR, h0: 0, d1: -(WR + 0.05), h1: hbR, color: wall },
    { d0: -(WR + 0.05), h0: hbR, d1: -WB, h1: hbR, color: cap },
    { d0: -WB, h0: hbR, d1: -WB, h1: botR, color: wall, color1: scaled(wall, 0.55) },
    { d0: -WB, h0: tdN, d1: WB, h1: tdN, color: under },
  ]);

  // Neon: a band near the top of the inner wall (5 mm proud of it) and a band on the cap (5 mm above it).
  const neon = createMeshBuilder();
  const colL = neonColors(fr, prof.warnL, lk.neonL, lk.warn);
  const colR = neonColors(fr, prof.warnR, lk.neonR, lk.warn);
  const slope = (hb, h) => 0.05 * (h / Math.max(hb, 1e-3));
  const wallD = (hbArr, off, sign) => {
    const out = new Float32Array(fr.n);
    for (let j = 0; j < fr.n; j++) out[j] = sign * (WR + slope(hbArr[j], hbArr[j] - off) - 0.006);
    return out;
  };
  const minus = (arr, k) => arr.map((v) => v - k);
  const plus = (arr, k) => arr.map((v) => v + k);
  // A raised (open) deck also gets a neon edge along the bottom of its outer walls, so a helix or bridge seen from
  // below is a dark slab with a lit edge rather than a flat grey one; it fades out where the sides become a plinth.
  const edgeCol = (base) => {
    const out = new Float32Array(fr.n * 3);
    for (let j = 0; j < fr.n; j++) {
      const k = 1.3 * (1 - prof.skirt[fr.sample[j]]);
      for (let c = 0; c < 3; c++) out[j * 3 + c] = base[c] * k;
    }
    return out;
  };
  const underL = edgeCol(lk.neonL);
  const underR = edgeCol(lk.neonR);
  neon.strips(fr, [
    { d0: wallD(hbL, 0.01, 1), h0: minus(hbL, 0.01), d1: wallD(hbL, 0.09, 1), h1: minus(hbL, 0.09), color: colL },
    { d0: WR + 0.13, h0: plus(hbL, 0.005), d1: WR + 0.05, h1: plus(hbL, 0.005), color: colL },
    { d0: wallD(hbR, 0.09, -1), h0: minus(hbR, 0.09), d1: wallD(hbR, 0.01, -1), h1: minus(hbR, 0.01), color: colR },
    { d0: -(WR + 0.05), h0: plus(hbR, 0.005), d1: -(WR + 0.13), h1: plus(hbR, 0.005), color: colR },
    { d0: WB + 0.006, h0: botL, d1: WB + 0.006, h1: plus(botL, 0.07), color: underL },
    { d0: -(WB + 0.006), h0: plus(botR, 0.07), d1: -(WB + 0.006), h1: botR, color: underR },
  ]);
  const ribbonTriangles = { body: body.triangleCount, neon: neon.triangleCount };

  const ground = buildGroundStrip(track, fr, dims, prof);
  const tex = buildTrackTex(track, prof);
  const furniture = addFurniture(track, dims, prof, lk, body, neon);

  // Bounds of the deck in Three space (for the ground plane, the environment cube and the fog range).
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let v = 0; v < road.vertexCount; v++) {
    const x = road.positions[v * 3];
    const y = road.positions[v * 3 + 1];
    const z = road.positions[v * 3 + 2];
    if (x < bounds.minX) bounds.minX = x;
    if (x > bounds.maxX) bounds.maxX = x;
    if (y < bounds.minY) bounds.minY = y;
    if (y > bounds.maxY) bounds.maxY = y;
    if (z < bounds.minZ) bounds.minZ = z;
    if (z > bounds.maxZ) bounds.maxZ = z;
  }
  const bodyOut = body.finish();
  const neonOut = neon.finish();
  return {
    dims, prof, frames: fr, road, body: bodyOut, neon: neonOut, ground, tex,
    gantry: furniture.gantry, signs: furniture.signs, supports: furniture.supports,
    bounds,
    center: [(bounds.minX + bounds.maxX) / 2, bounds.maxY, (bounds.minZ + bounds.maxZ) / 2],
    sections: fr.n,
    decimation,
    triangles: {
      road: road.triangles,
      body: ribbonTriangles.body,
      neon: ribbonTriangles.neon,
      ground: ground.triangles,
      furnitureBody: bodyOut.triangles - ribbonTriangles.body,
      furnitureNeon: neonOut.triangles - ribbonTriangles.neon,
      total: road.triangles + bodyOut.triangles + neonOut.triangles + ground.triangles,
    },
  };
}
