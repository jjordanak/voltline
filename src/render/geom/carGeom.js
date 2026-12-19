// Voltline render — pure car body builder (04 §5.2, §5.3, §5.5). No Three.js, no DOM: typed arrays out.
//
// A car is one or more LOFTS (a table of cross-sections joined into a hull) plus PARTS from a fixed vocabulary.
// Everything is merged into one indexed triangle list with positions, normals and atlas UVs (04 §5.6), so a car
// body is a single draw call with a single material.
//
// Model space: +X forward, +Y up, +Z right, origin on the road under the car centre (04 §1.2).

const DEG = Math.PI / 180;

/** Atlas layout in pixels at the 512 px base size (04 §5.6). Shared by the UVs here and the canvas painter. */
export const ATLAS = Object.freeze({
  size: 512,
  xMin: -2.1, xMax: 2.1, zMin: -1, zMax: 1, yMax: 1.7,
  top: Object.freeze([0, 0, 512, 192]),
  left: Object.freeze([0, 192, 512, 320]),
  right: Object.freeze([0, 320, 512, 448]),
  front: Object.freeze([0, 448, 128, 512]),
  rear: Object.freeze([128, 448, 256, 512]),
  swatch: Object.freeze([256, 448, 512, 512]),
  swatchW: 32,
});

/** Swatch cell order (04 §5.6). A part's `mat` is one of these names. */
export const SWATCHES = Object.freeze(['paint', 'paint2', 'glass', 'trim', 'chrome', 'head', 'strip', 'tail']);

const CLS_PROJ = 8; // paint faces that take projection UVs (and so carry the livery)
const CLS_GLASS = 2;
const CLS_TRIM = 3;
const LIGHT_MATS = new Set(['head', 'strip', 'tail']);
const PART_CREASE = 50;

/**
 * Atlas pixel of a point in one of the projection views.
 * @param {'top'|'left'|'right'|'front'|'rear'} view
 * @param {number} a x for top / left / right, z for front / rear (metres)
 * @param {number} b z for top, y for the others (metres)
 * @returns {[number, number]} pixel at the 512 px base size (y down)
 */
export function atlasPixel(view, a, b) {
  const A = ATLAS;
  if (view === 'top') return [(a - A.xMin) / (A.xMax - A.xMin) * 512, (b - A.zMin) / (A.zMax - A.zMin) * 192];
  if (view === 'left') return [(a - A.xMin) / (A.xMax - A.xMin) * 512, 320 - b / A.yMax * 128];
  if (view === 'right') return [(a - A.xMin) / (A.xMax - A.xMin) * 512, 448 - b / A.yMax * 128];
  if (view === 'front') return [(a - A.zMin) / (A.zMax - A.zMin) * 128, 512 - b / A.yMax * 64];
  return [128 + (a - A.zMin) / (A.zMax - A.zMin) * 128, 512 - b / A.yMax * 64];
}

/**
 * Atlas pixel at the centre of a swatch cell.
 * @param {number|string} mat swatch index or name
 * @returns {[number, number]}
 */
export function swatchPixel(mat) {
  const i = typeof mat === 'number' ? mat : SWATCHES.indexOf(mat);
  return [256 + 32 * i + 16, 480];
}

// ---------------------------------------------------------------------------------------------------------------
// Triangle soup: shared points, faces with a class (swatch index or CLS_PROJ) and a smoothing group.
// ---------------------------------------------------------------------------------------------------------------

function newSoup() {
  return { p: [], f: [], crease: [] };
}

function addPoint(S, x, y, z) {
  S.p.push(x, y, z);
  return S.p.length / 3 - 1;
}

function addTri(S, a, b, c, cls, grp) {
  S.f.push(a, b, c, cls, grp);
}

function addQuad(S, a, b, c, d, cls, grp) {
  S.f.push(a, b, c, cls, grp, a, c, d, cls, grp);
}

function newGroup(S, creaseDeg) {
  S.crease.push(Math.cos(creaseDeg * DEG));
  return S.crease.length - 1;
}

// ---------------------------------------------------------------------------------------------------------------
// Loft
// ---------------------------------------------------------------------------------------------------------------

function crPoint(p0, p1, p2, p3, f) {
  const gap = (a, b) => {
    let s = 0;
    for (let i = 0; i < 6; i++) { const e = a[i] - b[i]; s += e * e; }
    return Math.max(Math.pow(s, 0.25), 1e-4); // centripetal: sqrt of the chord length
  };
  const t1 = gap(p0, p1);
  const t2 = t1 + gap(p1, p2);
  const t3 = t2 + gap(p2, p3);
  const t = t1 + f * (t2 - t1);
  const out = new Array(6);
  for (let i = 0; i < 6; i++) {
    const a1 = (t1 - t) / t1 * p0[i] + t / t1 * p1[i];
    const a2 = (t2 - t) / (t2 - t1) * p1[i] + (t - t1) / (t2 - t1) * p2[i];
    const a3 = (t3 - t) / (t3 - t2) * p2[i] + (t - t2) / (t3 - t2) * p3[i];
    const b1 = (t2 - t) / t2 * a1 + t / t2 * a2;
    const b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3;
    out[i] = (t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2;
  }
  return out;
}

function lerpSec(a, b, f) {
  const o = new Array(6);
  for (let i = 0; i < 6; i++) o[i] = a[i] + (b[i] - a[i]) * f;
  return o;
}

function tidySec(s) {
  // Keep an interpolated section legal: positive widths, shoulder above the keel, roof not below the shoulder.
  s[1] = Math.max(s[1], 0.02);
  s[3] = Math.max(s[3], s[2] + 0.02);
  s[4] = Math.max(s[4], s[3] + 0.004);
  s[5] = Math.min(Math.max(s[5], 0.0), s[1]);
  return s;
}

/**
 * Subdivide a section table (04 §5.2): `subdiv` extra rings per span by centripetal Catmull-Rom over the whole row,
 * never across a hard break (two rows whose x differ by ≤ 0.06).
 * @param {number[][]} rows `[x, w, yb, ys, yr, wr]`, rear to front
 * @param {number} subdiv 0, 1 or 2
 * @returns {number[][]} rings, rear to front
 */
export function subdivideRows(rows, subdiv) {
  if (!subdiv) return rows.map((r) => r.slice());
  const runs = [];
  let run = [rows[0]];
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] - rows[i - 1][0] <= 0.06) { runs.push(run); run = []; }
    run.push(rows[i]);
  }
  runs.push(run);
  const out = [];
  for (const r of runs) {
    for (let i = 0; i < r.length; i++) {
      out.push(r[i].slice());
      if (i === r.length - 1) break;
      const p1 = r[i];
      const p2 = r[i + 1];
      const p0 = i > 0 ? r[i - 1] : p1.map((v, k) => 2 * v - p2[k]);
      const p3 = i + 2 < r.length ? r[i + 2] : p2.map((v, k) => 2 * v - p1[k]);
      for (let k = 1; k <= subdiv; k++) {
        const s = tidySec(crPoint(p0, p1, p2, p3, k / (subdiv + 1)));
        // x must stay strictly between its neighbours.
        const lo = p1[0] + (p2[0] - p1[0]) * (k - 0.5) / (subdiv + 1);
        const hi = p1[0] + (p2[0] - p1[0]) * (k + 0.5) / (subdiv + 1);
        s[0] = Math.min(Math.max(s[0], lo), hi);
        out.push(s);
      }
    }
  }
  return out;
}

/**
 * Section of a ring list at station x (linear between rings, clamped to the ends).
 * @param {number[][]} rings
 * @param {number} x
 * @returns {number[]} `[x, w, yb, ys, yr, wr]`
 */
export function sectionAt(rings, x) {
  if (x <= rings[0][0]) { const s = rings[0].slice(); s[0] = x; return s; }
  const n = rings.length;
  if (x >= rings[n - 1][0]) { const s = rings[n - 1].slice(); s[0] = x; return s; }
  for (let i = 1; i < n; i++) {
    if (x <= rings[i][0]) {
      const a = rings[i - 1];
      const b = rings[i];
      const d = b[0] - a[0];
      const s = lerpSec(a, b, d > 1e-9 ? (x - a[0]) / d : 0);
      s[0] = x;
      return s;
    }
  }
  return rings[n - 1].slice();
}

function insertStations(rings, xs, tol) {
  for (const x of xs) {
    if (x <= rings[0][0] + tol || x >= rings[rings.length - 1][0] - tol) continue;
    let near = false;
    for (const r of rings) if (Math.abs(r[0] - x) < tol) { near = true; break; }
    if (near) continue;
    const s = sectionAt(rings, x);
    let i = 0;
    while (i < rings.length && rings[i][0] < x) i++;
    rings.splice(i, 0, s);
  }
}

const inRange = (r, x) => !!r && x > r[0] && x < r[1];
const inAny = (list, x) => { if (list) for (const r of list) if (inRange(r, x)) return true; return false; };

const ARCH_FRACS = [-1, -0.93, -0.7, -0.36, 0, 0.36, 0.7, 0.93, 1];

function archOf(axle, def) {
  const gap = def.archGap ?? 0.055;
  return {
    x: axle.x,
    R: axle.r + gap,
    axleY: axle.r,
    zin: axle.track / 2 - axle.width / 2 - 0.035,
    flat: axle.archFlat ?? def.archFlat ?? 0, // 0 = round arch, 1 = squared-off (top clamped lower)
  };
}

/** The 8 right-half ring points `[z, y]` of a section (04 §5.2), with an optional wheel-arch cut-out. */
function ringPoints(sec, arch) {
  const w = sec[1];
  const yb = sec[2];
  const ys = sec[3];
  const yr = sec[4];
  const wr = sec[5];
  const h = ys - yb;
  const P = [
    [0, yb], [0.8 * w, yb], [w, yb + 0.3 * h], [w, ys - 0.12 * h],
    [0.93 * w, ys], [wr, ys + 0.82 * (yr - ys)], [0.62 * wr, yr], [0, yr],
  ];
  let cut = false;
  if (arch) {
    const dx = sec[0] - arch.x;
    const rr = arch.R * arch.R - dx * dx;
    if (rr > 1e-6) {
      let top = arch.axleY + Math.sqrt(rr);
      if (arch.flat) top = Math.min(top, arch.axleY + arch.R * (1 - 0.22 * arch.flat));
      top = Math.min(top, P[3][1] - 0.015);
      if (top > P[2][1] + 0.005 && arch.zin < w - 0.05) {
        P[2][1] = top;
        P[1][0] = Math.max(0.15, Math.min(arch.zin, w - 0.06));
        P[1][1] = top;
        cut = true;
      }
    }
  }
  return { P, cut };
}

function buildLoft(S, loft, def, lod) {
  const full = lod === 0;
  const grp = newGroup(S, loft.crease ?? def.crease ?? 40);
  const rings = subdivideRows(loft.rows, full ? (loft.subdiv ?? def.subdiv ?? 0) : 0);
  const marks = [];
  if (loft.sideGlass) marks.push(loft.sideGlass[0], loft.sideGlass[1]);
  for (const s of loft.screens || []) marks.push(s[0], s[1]);
  for (const s of loft.pillars || []) marks.push(s - 0.035, s + 0.035);
  insertStations(rings, marks, 0.02);
  const arches = [];
  if (full && def.wheels && loft.arches !== false) {
    const want = loft.arches || ['front', 'rear'];
    for (const key of want) {
      const axle = def.wheels[key];
      if (!axle || axle.arch === false) continue;
      const a = archOf(axle, def);
      arches.push(a);
      insertStations(rings, ARCH_FRACS.map((f) => a.x + f * a.R), 0.03);
    }
  }
  const order = full ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 2, 4, 5, 7];
  const nk = order.length;
  const cls0 = loft.mat ? SWATCHES.indexOf(loft.mat) : CLS_PROJ;
  // Ring vertices. R[i][k] and L[i][k] are point indices; centreline points are shared.
  const R = [];
  const L = [];
  const cuts = [];
  for (const sec of rings) {
    let arch = null;
    for (const a of arches) if (Math.abs(sec[0] - a.x) < a.R) arch = a;
    const { P, cut } = ringPoints(sec, arch);
    cuts.push(cut);
    const r = [];
    const l = [];
    for (let j = 0; j < nk; j++) {
      const [z, y] = P[order[j]];
      const a = addPoint(S, sec[0], y, z);
      r.push(a);
      l.push(z < 1e-6 ? a : addPoint(S, sec[0], y, -z));
    }
    R.push(r);
    L.push(l);
  }
  const pillars = (loft.pillars || []).map((x) => [x - 0.035, x + 0.035]);
  for (let i = 0; i + 1 < rings.length; i++) {
    const xm = (rings[i][0] + rings[i + 1][0]) / 2;
    const side = inRange(loft.sideGlass, xm) && !inAny(pillars, xm);
    const screen = inAny(loft.screens, xm);
    for (let j = 0; j + 1 < nk; j++) {
      const ka = order[j];
      let cls = cls0;
      if (ka === 4 && (side || (screen && loft.wrapScreens))) cls = CLS_GLASS;
      else if (ka >= 5 && screen) cls = CLS_GLASS;
      else if (ka <= 1 && (cuts[i] || cuts[i + 1])) cls = CLS_TRIM;
      addQuad(S, R[i][j], R[i + 1][j], R[i + 1][j + 1], R[i][j + 1], cls, grp);
      addQuad(S, L[i][j], L[i][j + 1], L[i + 1][j + 1], L[i + 1][j], cls, grp);
    }
  }
  // Fascia fans.
  for (const end of [0, rings.length - 1]) {
    const sec = rings[end];
    const c = addPoint(S, sec[0], (sec[2] + Math.max(sec[3], sec[4])) / 2, 0);
    const rear = end === 0;
    for (let j = 0; j + 1 < nk; j++) {
      const a = R[end][j];
      const b = R[end][j + 1];
      const la = L[end][j];
      const lb = L[end][j + 1];
      if (rear) { addTri(S, c, a, b, cls0, grp); addTri(S, c, lb, la, cls0, grp); }
      else { addTri(S, c, b, a, cls0, grp); addTri(S, c, la, lb, cls0, grp); }
    }
  }
  return rings;
}

// ---------------------------------------------------------------------------------------------------------------
// Parts (04 §5.3). Each builder fills a local list of points and triangles; `emitPart` places and mirrors it.
// ---------------------------------------------------------------------------------------------------------------

function localBox(s) {
  const hx = s[0] / 2;
  const hy = s[1] / 2;
  const hz = s[2] / 2;
  const p = [];
  for (let i = 0; i < 8; i++) p.push((i & 1) ? hx : -hx, (i & 2) ? hy : -hy, (i & 4) ? hz : -hz);
  const q = [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]];
  const f = [];
  for (const [a, b, c, d] of q) f.push(a, b, c, a, c, d);
  return { p, f };
}

function localWedge(s, dir) {
  const hx = s[0] / 2;
  const hy = s[1] / 2;
  const hz = s[2] / 2;
  const sx = dir === '-x' ? -1 : 1; // '+x': the top falls to nothing at the +x end
  const p = [
    -hx * sx, -hy, -hz, hx * sx, -hy, -hz, hx * sx, -hy, hz, -hx * sx, -hy, hz,
    -hx * sx, hy, -hz, -hx * sx, hy, hz,
  ];
  let f = [0, 1, 2, 0, 2, 3, 0, 3, 5, 0, 5, 4, 4, 5, 2, 4, 2, 1, 0, 4, 1, 3, 2, 5];
  if (sx < 0) f = flipTris(f);
  return { p, f };
}

function flipTris(f) {
  const o = [];
  for (let i = 0; i < f.length; i += 3) o.push(f[i], f[i + 2], f[i + 1]);
  return o;
}

// Cyclic permutations are rotations: they move the local +X axis onto +Y or +Z without mirroring.
function axisPermute(p, axis) {
  if (axis === 'x') return p;
  const o = new Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    if (axis === 'y') { o[i] = p[i + 2]; o[i + 1] = p[i]; o[i + 2] = p[i + 1]; }
    else { o[i] = p[i + 1]; o[i + 1] = p[i + 2]; o[i + 2] = p[i]; }
  }
  return o;
}

function localCyl(r, len, axis, seg) {
  const h = len / 2;
  const p = [];
  const f = [];
  for (let j = 0; j < seg; j++) {
    const a = j / seg * 2 * Math.PI;
    p.push(-h, r * Math.cos(a), r * Math.sin(a), h, r * Math.cos(a), r * Math.sin(a));
  }
  const c0 = seg * 2;
  const c1 = c0 + 1;
  p.push(-h, 0, 0, h, 0, 0);
  for (let j = 0; j < seg; j++) {
    const k = (j + 1) % seg;
    const A = 2 * j;
    const B = 2 * j + 1;
    const C = 2 * k + 1;
    const D = 2 * k;
    f.push(A, D, C, A, C, B, c1, B, C, c0, D, A);
  }
  return { p: axisPermute(p, axis), f };
}

function localDisc(r, facing, seg) {
  const neg = facing[0] === '-';
  const axis = facing[facing.length - 1];
  const p = [0, 0, 0];
  const f = [];
  for (let j = 0; j < seg; j++) {
    const a = j / seg * 2 * Math.PI;
    p.push(0, r * Math.cos(a), r * Math.sin(a));
  }
  for (let j = 0; j < seg; j++) {
    const k = (j + 1) % seg;
    if (neg) f.push(0, 1 + k, 1 + j); else f.push(0, 1 + j, 1 + k);
  }
  return { p: axisPermute(p, axis), f };
}

function localSph(rad, seg, stacks, latMin) {
  const p = [0, rad[1], 0];
  const f = [];
  const bottom = latMin <= -89.9;
  const nRings = bottom ? stacks - 1 : stacks;
  for (let k = 1; k <= nRings; k++) {
    const lat = (90 - k * (90 - latMin) / stacks) * DEG;
    for (let j = 0; j < seg; j++) {
      const lon = j / seg * 2 * Math.PI;
      p.push(rad[0] * Math.cos(lat) * Math.cos(lon), rad[1] * Math.sin(lat), rad[2] * Math.cos(lat) * Math.sin(lon));
    }
  }
  const ring = (k) => 1 + (k - 1) * seg;
  for (let j = 0; j < seg; j++) {
    const n = (j + 1) % seg;
    f.push(0, ring(1) + n, ring(1) + j);
    for (let k = 1; k < nRings; k++) {
      const A = ring(k) + j;
      const B = ring(k) + n;
      const C = ring(k + 1) + n;
      const D = ring(k + 1) + j;
      f.push(A, B, C, A, C, D);
    }
  }
  if (bottom) {
    const pole = p.length / 3;
    p.push(0, -rad[1], 0);
    for (let j = 0; j < seg; j++) f.push(pole, ring(nRings) + j, ring(nRings) + (j + 1) % seg);
  }
  return { p, f };
}

function localTorus(R, r, nu, nv) {
  const p = [];
  const f = [];
  for (let u = 0; u < nu; u++) {
    const a = u / nu * 2 * Math.PI;
    for (let v = 0; v < nv; v++) {
      const b = v / nv * 2 * Math.PI;
      const q = R + r * Math.cos(b);
      p.push(q * Math.cos(a), r * Math.sin(b), q * Math.sin(a));
    }
  }
  for (let u = 0; u < nu; u++) {
    const u1 = (u + 1) % nu;
    for (let v = 0; v < nv; v++) {
      const v1 = (v + 1) % nv;
      const A = u * nv + v;
      const B = u * nv + v1;
      const C = u1 * nv + v1;
      const D = u1 * nv + v;
      f.push(A, B, C, A, C, D);
    }
  }
  return { p, f };
}

function localPrism(pts, thickness) {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const poly = area >= 0 ? pts : pts.slice().reverse();
  const h = thickness / 2;
  const p = [];
  const f = [];
  for (const q of poly) p.push(q[0], q[1], h, q[0], q[1], -h);
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n;
    f.push(2 * i, 2 * i + 1, 2 * k + 1, 2 * i, 2 * k + 1, 2 * k);
    if (i > 0 && i < n - 1) f.push(0, 2 * i, 2 * k, 1, 2 * k + 1, 2 * i + 1);
  }
  return { p, f };
}

function localBar(a, b, t) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]) || 1e-6;
  const ex = d.map((v) => v / len);
  let up = Math.abs(ex[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const dot = up[0] * ex[0] + up[1] * ex[1] + up[2] * ex[2];
  up = up.map((v, i) => v - dot * ex[i]);
  const ul = Math.hypot(up[0], up[1], up[2]);
  const ey = up.map((v) => v / ul);
  const ez = [ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]];
  const tt = Array.isArray(t) ? t : [t, t];
  const box = localBox([len, tt[0], tt[1]]);
  const p = [];
  for (let i = 0; i < box.p.length; i += 3) {
    const x = box.p[i];
    const y = box.p[i + 1];
    const z = box.p[i + 2];
    p.push(
      (a[0] + b[0]) / 2 + ex[0] * x + ey[0] * y + ez[0] * z,
      (a[1] + b[1]) / 2 + ex[1] * x + ey[1] * y + ez[1] * z,
      (a[2] + b[2]) / 2 + ex[2] * x + ey[2] * y + ez[2] * z,
    );
  }
  return { p, f: box.f };
}

// A wheel-arch flare: a band that follows an open outline in the side view (rear foot, over the wheel, front foot),
// standing proud of the body side from z0 out to z1. Built for the right side; `mirror` gives the left.
function localFlare(part) {
  const pts = part.pts;
  const n = pts.length;
  const cx = part.x;
  const cy = part.cy ?? 0.33;
  const p = [];
  const f = [];
  for (const [dx, y] of pts) {
    const px = cx + dx;
    const len = Math.hypot(cx - px, cy - y) || 1;
    const qx = px + (cx - px) / len * part.band;
    const qy = y + (cy - y) / len * part.band;
    p.push(px, y, part.z0, px, y, part.z1, qx, qy, part.z0, qx, qy, part.z1);
  }
  const P0 = (i) => 4 * i;
  const P1 = (i) => 4 * i + 1;
  const Q0 = (i) => 4 * i + 2;
  const Q1 = (i) => 4 * i + 3;
  const quad = (a, b, c, d) => f.push(a, b, c, a, c, d);
  for (let i = 0; i + 1 < n; i++) {
    quad(P1(i), Q1(i), Q1(i + 1), P1(i + 1)); // outer face (+z)
    quad(P0(i), P1(i), P1(i + 1), P0(i + 1)); // rim facing away from the wheel
    quad(Q0(i), Q0(i + 1), Q1(i + 1), Q1(i)); // rim facing the wheel
  }
  quad(P0(0), Q0(0), Q1(0), P1(0));
  quad(P0(n - 1), P1(n - 1), Q1(n - 1), Q0(n - 1));
  return { p, f };
}

function rotatePoints(p, rot) {
  const [rx, ry, rz] = rot.map((d) => d * DEG);
  const cx = Math.cos(rx); const sx = Math.sin(rx);
  const cy = Math.cos(ry); const sy = Math.sin(ry);
  const cz = Math.cos(rz); const sz = Math.sin(rz);
  for (let i = 0; i < p.length; i += 3) {
    let x = p[i];
    let y = p[i + 1];
    let z = p[i + 2];
    let t = y * cx - z * sx; z = y * sx + z * cx; y = t; // about X
    t = x * cy + z * sy; z = -x * sy + z * cy; x = t; // about Y
    t = x * cz - y * sz; y = x * sz + y * cz; x = t; // about Z
    p[i] = x; p[i + 1] = y; p[i + 2] = z;
  }
}

/**
 * Rough solid volume of a part in m³ (LOD1 drops small parts, 04 §5.5).
 * @param {object} part
 * @returns {number}
 */
export function partVolume(part) {
  const s = part.s;
  switch (part.t) {
    case 'box': return s[0] * s[1] * s[2];
    case 'wedge': return s[0] * s[1] * s[2] / 2;
    case 'cyl': return Math.PI * part.r * part.r * part.len;
    case 'sph': return 4 / 3 * Math.PI * part.rad[0] * part.rad[1] * part.rad[2] * (part.latMin > -89 ? 0.5 : 1);
    case 'torus': return 2 * Math.PI * Math.PI * part.R * part.r * part.r;
    case 'prism': {
      let a = 0;
      for (let i = 0; i < part.pts.length; i++) {
        const p = part.pts[i];
        const q = part.pts[(i + 1) % part.pts.length];
        a += p[0] * q[1] - q[0] * p[1];
      }
      return Math.abs(a) / 2 * part.thickness;
    }
    case 'bar': {
      const t = Array.isArray(part.thick) ? part.thick : [part.thick, part.thick];
      return Math.hypot(part.b[0] - part.a[0], part.b[1] - part.a[1], part.b[2] - part.a[2]) * t[0] * t[1];
    }
    default: return 0;
  }
}

function emitPart(S, part, lod, rings) {
  const full = lod === 0;
  const cls = SWATCHES.indexOf(part.mat || 'paint');
  if (cls < 0) throw new Error(`carGeom: unknown part material "${part.mat}"`);
  if (!full && part.lod1 === false) return;
  if (!full && !LIGHT_MATS.has(part.mat) && partVolume(part) < 0.02 && part.lod1 !== true) return;
  if (part.t === 'seam') { emitSeam(S, part, cls, rings); return; }
  let L;
  switch (part.t) {
    case 'box': L = localBox(part.s); break;
    case 'wedge': L = localWedge(part.s, part.dir || '+x'); break;
    case 'cyl': L = localCyl(part.r, part.len, part.axis || 'x', full ? (part.seg || 10) : 6); break;
    case 'disc': L = localDisc(part.r, part.facing || '+x', full ? (part.seg || 12) : 6); break;
    case 'sph':
      L = localSph(part.rad, full ? (part.seg || 10) : 6, full ? (part.stacks || 6) : 4, part.latMin ?? -90);
      break;
    case 'torus': L = localTorus(part.R, part.r, full ? 20 : 10, full ? 6 : 4); break;
    case 'prism': L = localPrism(part.pts, part.thickness); break;
    case 'bar': L = localBar(part.a, part.b, part.thick); break;
    case 'flare': L = localFlare(part); break;
    default: throw new Error(`carGeom: unknown part type "${part.t}"`);
  }
  const p = L.p.slice();
  if (part.rot) rotatePoints(p, part.rot);
  const c = part.c || [0, 0, 0];
  for (let i = 0; i < p.length; i += 3) { p[i] += c[0]; p[i + 1] += c[1]; p[i + 2] += c[2]; }
  for (const flip of part.mirror ? [false, true] : [false]) {
    const grp = newGroup(S, part.crease ?? PART_CREASE);
    const base = S.p.length / 3;
    for (let i = 0; i < p.length; i += 3) S.p.push(p[i], p[i + 1], flip ? -p[i + 2] : p[i + 2]);
    for (let i = 0; i < L.f.length; i += 3) {
      if (flip) addTri(S, base + L.f[i], base + L.f[i + 2], base + L.f[i + 1], cls, grp);
      else addTri(S, base + L.f[i], base + L.f[i + 1], base + L.f[i + 2], cls, grp);
    }
  }
}

// A lit ribbon that follows ring point 2 (the rocker) of every section, then closes across the nose and the tail.
function emitSeam(S, part, cls, rings) {
  if (!rings) return;
  const grp = newGroup(S, 80);
  const hw = (part.width ?? 0.035) / 2;
  const out = part.proud ?? 0.012;
  const yOff = part.yOff ?? 0;
  const x0 = part.x0 ?? -Infinity;
  const x1 = part.x1 ?? Infinity;
  const pts = [];
  for (const sec of rings) {
    if (sec[0] < x0 || sec[0] > x1) continue;
    const y = sec[2] + 0.3 * (sec[3] - sec[2]) + yOff;
    pts.push([sec[0], y, sec[1] + out]);
  }
  if (pts.length < 2) return;
  const idx = pts.map(([x, y, z]) => [
    addPoint(S, x, y - hw, z), addPoint(S, x, y + hw, z), addPoint(S, x, y - hw, -z), addPoint(S, x, y + hw, -z),
  ]);
  for (let i = 0; i + 1 < idx.length; i++) {
    const a = idx[i];
    const b = idx[i + 1];
    addQuad(S, a[0], b[0], b[1], a[1], cls, grp);
    addQuad(S, a[2], a[3], b[3], b[2], cls, grp);
  }
  if (part.closeEnds !== false) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    const cap = (pt, dir) => {
      const x = pt[0] + dir * out;
      const a = addPoint(S, x, pt[1] - hw, pt[2]);
      const b = addPoint(S, x, pt[1] + hw, pt[2]);
      const c = addPoint(S, x, pt[1] + hw, -pt[2]);
      const d = addPoint(S, x, pt[1] - hw, -pt[2]);
      if (dir > 0) addQuad(S, a, b, c, d, cls, grp); else addQuad(S, a, d, c, b, cls, grp);
    };
    cap(first, -1);
    cap(last, 1);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Soup → indexed mesh with crease-split normals and atlas UVs.
// ---------------------------------------------------------------------------------------------------------------

function finishMesh(S) {
  const P = S.p;
  const F = S.f;
  const nf = F.length / 5;
  const fn = new Float64Array(nf * 3); // unit face normals
  const fa = new Float64Array(nf); // areas
  const adj = new Array(P.length / 3);
  for (let i = 0; i < nf; i++) {
    const a = F[i * 5] * 3;
    const b = F[i * 5 + 1] * 3;
    const c = F[i * 5 + 2] * 3;
    const ux = P[b] - P[a];
    const uy = P[b + 1] - P[a + 1];
    const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a];
    const vy = P[c + 1] - P[a + 1];
    const vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    fa[i] = len / 2;
    if (len < 1e-10) continue; // degenerate (collapsed ring points): dropped
    fn[i * 3] = nx / len;
    fn[i * 3 + 1] = ny / len;
    fn[i * 3 + 2] = nz / len;
    for (let k = 0; k < 3; k++) {
      const pi = F[i * 5 + k];
      (adj[pi] || (adj[pi] = [])).push(i);
    }
  }
  const pos = [];
  const nor = [];
  const uvs = [];
  const idx = [];
  const seen = new Map();
  let tris = 0;
  for (let i = 0; i < nf; i++) {
    if (fa[i] < 1e-10) continue;
    const cls = F[i * 5 + 3];
    const grp = F[i * 5 + 4];
    const cosC = S.crease[grp];
    const nx = fn[i * 3];
    const ny = fn[i * 3 + 1];
    const nz = fn[i * 3 + 2];
    let view = null;
    let sw = cls;
    if (cls === CLS_PROJ) {
      if (ny < -0.6) sw = CLS_TRIM;
      else if (ny >= 0.6) view = 'top';
      else if (Math.abs(nx) > Math.abs(nz)) view = nx > 0 ? 'front' : 'rear';
      else view = nz < 0 ? 'left' : 'right';
    }
    for (let k = 0; k < 3; k++) {
      const pi = F[i * 5 + k];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (const j of adj[pi]) {
        if (F[j * 5 + 4] !== grp) continue;
        const d = nx * fn[j * 3] + ny * fn[j * 3 + 1] + nz * fn[j * 3 + 2];
        if (d < cosC) continue;
        sx += fn[j * 3] * fa[j];
        sy += fn[j * 3 + 1] * fa[j];
        sz += fn[j * 3 + 2] * fa[j];
      }
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx /= sl; sy /= sl; sz /= sl;
      const x = P[pi * 3];
      const y = P[pi * 3 + 1];
      const z = P[pi * 3 + 2];
      let px;
      if (view === 'top') px = atlasPixel('top', x, z);
      else if (view === 'left' || view === 'right') px = atlasPixel(view, x, y);
      else if (view) px = atlasPixel(view, z, y);
      else px = swatchPixel(sw);
      const u = px[0] / 512;
      const v = 1 - px[1] / 512;
      const key = `${pi}|${Math.round(sx * 200)},${Math.round(sy * 200)},${Math.round(sz * 200)}|${Math.round(u * 8192)},${Math.round(v * 8192)}`;
      let vi = seen.get(key);
      if (vi === undefined) {
        vi = pos.length / 3;
        seen.set(key, vi);
        pos.push(x, y, z);
        nor.push(sx, sy, sz);
        uvs.push(u, v);
      }
      idx.push(vi);
    }
    tris++;
  }
  const positions = new Float32Array(pos);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (positions[i + k] < min[k]) min[k] = positions[i + k];
      if (positions[i + k] > max[k]) max[k] = positions[i + k];
    }
  }
  return {
    positions,
    normals: new Float32Array(nor),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(idx),
    triangles: tris,
    vertices: positions.length / 3,
    bounds: { min, max },
  };
}

/**
 * @typedef {object} CarGeometry
 * @property {Float32Array} positions xyz, model space
 * @property {Float32Array} normals unit normals, split at creases
 * @property {Float32Array} uvs atlas UVs (v up, for a canvas texture with flipY)
 * @property {Uint16Array} indices
 * @property {number} triangles
 * @property {number} vertices
 * @property {{min:number[], max:number[]}} bounds
 * @property {number[][]} rings the final rings of the first loft `[x, w, yb, ys, yr, wr]` (for the atlas painter)
 */

/**
 * Build a car body (lofts + parts merged) from a definition of `carDefs.js`.
 * @param {object} def car definition
 * @param {{lod?: 0|1}} [opts] LOD0 as specified; LOD1 = no subdivision, 8-point rings, small parts dropped (04 §5.5)
 * @returns {CarGeometry}
 */
export function buildCarGeometry(def, opts = {}) {
  const lod = opts.lod === 1 ? 1 : 0;
  const S = newSoup();
  let mainRings = null;
  for (const loft of def.lofts) {
    if (lod === 1 && loft.lod1 === false) continue;
    const rings = buildLoft(S, loft, def, lod);
    if (!mainRings) mainRings = rings;
  }
  for (const part of def.parts || []) emitPart(S, part, lod, mainRings);
  const mesh = finishMesh(S);
  mesh.rings = mainRings;
  return mesh;
}

/**
 * The outline curves of a car's first loft, sampled along x: used for panel lines, Neon Wire and Master liveries.
 * @param {object} def car definition
 * @param {number} [n] number of samples from the tail to the nose
 * @returns {{x:Float32Array, w:Float32Array, yb:Float32Array, ys:Float32Array, yr:Float32Array, wr:Float32Array}}
 */
export function carProfile(def, n = 64) {
  const loft = def.lofts[0];
  const rings = subdivideRows(loft.rows, loft.subdiv ?? def.subdiv ?? 0);
  const x0 = rings[0][0];
  const x1 = rings[rings.length - 1][0];
  const out = { x: new Float32Array(n), w: new Float32Array(n), yb: new Float32Array(n), ys: new Float32Array(n),
    yr: new Float32Array(n), wr: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const s = sectionAt(rings, x0 + (x1 - x0) * i / (n - 1));
    out.x[i] = s[0]; out.w[i] = s[1]; out.yb[i] = s[2]; out.ys[i] = s[3]; out.yr[i] = s[4]; out.wr[i] = s[5];
  }
  return out;
}

/**
 * Centroids of the parts of one light group, in model space (headlight / tail-light positions for road pools).
 * @param {object} def car definition
 * @param {'head'|'tail'|'strip'} mat
 * @returns {number[][]} `[x, y, z]` per lamp (mirrored parts give two)
 */
export function lightPositions(def, mat) {
  const out = [];
  for (const p of def.parts || []) {
    if (p.mat !== mat || !p.c) continue;
    out.push([p.c[0], p.c[1], p.c[2]]);
    if (p.mirror) out.push([p.c[0], p.c[1], -p.c[2]]);
  }
  return out;
}
