// Voltline render — pure prop geometry (04 §6): a primitive library with a transform stack, used by the venue
// kits (src/render/venues/*). No Three.js import (SPEC §3): everything ends up in plain typed arrays.
//
// Coordinates are Three.js world space, Y up. Every primitive is written in the builder's CURRENT local frame
// (`push` / `translate` / `rotateY` / `scale` / `pop`), so a recipe is drawn once at the origin and either becomes
// the geometry of an InstancedMesh or is baked into a static mesh under a placement transform.
// Colours are linear RGB triples and may exceed 1 (HDR emissives).

import { hexToLinear } from './ribbon.js';

const TAU = Math.PI * 2;

/**
 * `#RRGGBB` → linear RGB triple times `gain`.
 * @param {string} hex
 * @param {number} [gain]
 * @returns {number[]}
 */
export function lin(hex, gain = 1) {
  return hexToLinear(hex, gain);
}

/**
 * Scale a colour triple.
 * @param {number[]} rgb
 * @param {number} k
 * @returns {number[]}
 */
export function mul(rgb, k) {
  return [rgb[0] * k, rgb[1] * k, rgb[2] * k];
}

/**
 * Blend two colour triples.
 * @param {number[]} a
 * @param {number[]} b
 * @param {number} t 0 = a, 1 = b
 * @returns {number[]}
 */
export function mixRgb(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Deterministic hash of three integers to [0, 1) (displacement of rocks and ice; not the sim PRNG).
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @returns {number}
 */
export function hash3(a, b, c) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Growable indexed-mesh builder with a transform stack.
 * @param {{fx?: boolean}} [opts] `fx`: carry a vec4 per vertex (`aFx` of the venue glow shader: mode, p1, p2, seed)
 * @returns {object} builder (see the methods' own comments)
 */
export function createPropBuilder(opts = {}) {
  const withFx = !!opts.fx;
  const pos = [];
  const nor = [];
  const col = [];
  const fxs = [];
  const idx = [];
  let count = 0;
  let m = [1, 0, 0, 0, 1, 0, 0, 0, 1]; // row-major linear part
  let t = [0, 0, 0];
  let cof = null; // cofactor matrix of m (transforms normals), computed lazily
  let flip = false;
  const stack = [];
  let fx = [0, 0, 0, 0];

  const dirty = () => { cof = null; };
  const ensureCof = () => {
    if (cof) return;
    const [a, b, c, d, e, f, g, h, i] = m;
    cof = [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d];
    flip = a * cof[0] + b * cof[1] + c * cof[2] < 0;
  };
  const mulM = (o) => {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = m[i * 3] * o[j] + m[i * 3 + 1] * o[3 + j] + m[i * 3 + 2] * o[6 + j];
    m = r;
    dirty();
  };

  const g = {
    /** Number of vertices so far. */
    get vertexCount() { return count; },
    /** Number of triangles so far. */
    get triangleCount() { return idx.length / 3; },
    /** Number of indices so far (start / end of a tiered range). */
    get indexCount() { return idx.length; },

    /** Save the current transform (and fx value). */
    push() {
      stack.push([m, t.slice(), fx]);
      return g;
    },
    /** Restore the transform saved by the matching `push`. */
    pop() {
      const s = stack.pop();
      m = s[0]; t = s[1]; fx = s[2];
      dirty();
      return g;
    },
    /** Move the local frame. */
    translate(x, y, z) {
      t = [t[0] + m[0] * x + m[1] * y + m[2] * z, t[1] + m[3] * x + m[4] * y + m[5] * z, t[2] + m[6] * x + m[7] * y + m[8] * z];
      return g;
    },
    /** Rotate the local frame about its X axis (radians). */
    rotateX(a) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      mulM([1, 0, 0, 0, c, -s, 0, s, c]);
      return g;
    },
    /** Rotate the local frame about its Y axis (radians; positive turns +X toward −Z, as in Three.js). */
    rotateY(a) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      mulM([c, 0, s, 0, 1, 0, -s, 0, c]);
      return g;
    },
    /** Rotate the local frame about its Z axis (radians). */
    rotateZ(a) {
      const c = Math.cos(a);
      const s = Math.sin(a);
      mulM([c, -s, 0, s, c, 0, 0, 0, 1]);
      return g;
    },
    /** Scale the local frame (one argument = uniform). */
    scale(x, y = x, z = x) {
      mulM([x, 0, 0, 0, y, 0, 0, 0, z]);
      return g;
    },
    /**
     * Point the local +Y axis from `a` to `b` and move the origin to `a` (for beams, arms, tubes).
     * @param {number[]} a
     * @param {number[]} b
     * @returns {number} the distance |b − a|
     */
    aim(a, b) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const dz = b[2] - a[2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      const uy = [dx / len, dy / len, dz / len];
      const ref = Math.abs(uy[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
      let ux = [ref[1] * uy[2] - ref[2] * uy[1], ref[2] * uy[0] - ref[0] * uy[2], ref[0] * uy[1] - ref[1] * uy[0]];
      const xl = Math.sqrt(ux[0] * ux[0] + ux[1] * ux[1] + ux[2] * ux[2]) || 1;
      ux = [ux[0] / xl, ux[1] / xl, ux[2] / xl];
      const uz = [ux[1] * uy[2] - ux[2] * uy[1], ux[2] * uy[0] - ux[0] * uy[2], ux[0] * uy[1] - ux[1] * uy[0]];
      g.translate(a[0], a[1], a[2]);
      mulM([ux[0], uy[0], uz[0], ux[1], uy[1], uz[1], ux[2], uy[2], uz[2]]);
      return len;
    },
    /**
     * Run `fn` inside a placement: translate, yaw, optional uniform scale.
     * @param {number} x
     * @param {number} y
     * @param {number} z
     * @param {number} yaw radians about Y
     * @param {number} s uniform scale
     * @param {() => void} fn
     */
    place(x, y, z, yaw, s, fn) {
      g.push();
      g.translate(x, y, z);
      if (yaw) g.rotateY(yaw);
      if (s !== 1 && s !== undefined) g.scale(s);
      fn();
      g.pop();
      return g;
    },
    /** Set the `aFx` value written with the following vertices (glow builders): mode, p1, p2, seed. */
    fx(mode = 0, p1 = 0, p2 = 0, seed = 0) {
      fx = [mode, p1, p2, seed];
      return g;
    },

    /**
     * Append one vertex given in the local frame.
     * @returns {number} its index
     */
    vertex(x, y, z, nx, ny, nz, rgb, f = fx) {
      ensureCof();
      pos.push(m[0] * x + m[1] * y + m[2] * z + t[0], m[3] * x + m[4] * y + m[5] * z + t[1], m[6] * x + m[7] * y + m[8] * z + t[2]);
      let ax = cof[0] * nx + cof[1] * ny + cof[2] * nz;
      let ay = cof[3] * nx + cof[4] * ny + cof[5] * nz;
      let az = cof[6] * nx + cof[7] * ny + cof[8] * nz;
      const l = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
      if (flip) { ax = -ax; ay = -ay; az = -az; }
      nor.push(ax / l, ay / l, az / l);
      col.push(rgb[0], rgb[1], rgb[2]);
      if (withFx) fxs.push(f[0], f[1], f[2], f[3]);
      return count++;
    },
    /** Append a triangle (counter-clockwise seen from its front, in the local frame). */
    tri(i0, i1, i2) {
      ensureCof();
      if (flip) idx.push(i0, i2, i1);
      else idx.push(i0, i1, i2);
    },

    /**
     * Flat quad from four local points, counter-clockwise seen from the front.
     * @param {number[]} p0
     * @param {number[]} p1
     * @param {number[]} p2
     * @param {number[]} p3
     * @param {number[]} rgb
     * @param {number[]} [rgbTop] colour of p2 and p3 (vertical gradients)
     * @param {boolean} [uv] glow builders: write the quad's (u, v) into fx p1, p2 (screens, windows)
     */
    quad(p0, p1, p2, p3, rgb, rgbTop, uv) {
      const ux = p1[0] - p0[0];
      const uy = p1[1] - p0[1];
      const uz = p1[2] - p0[2];
      const vx = p3[0] - p0[0];
      const vy = p3[1] - p0[1];
      const vz = p3[2] - p0[2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const c1 = rgbTop || rgb;
      const f = (u, v) => (uv ? [fx[0], u * (uv === true ? 1 : uv[0]), v * (uv === true ? 1 : uv[1]), fx[3]] : fx);
      const i0 = g.vertex(p0[0], p0[1], p0[2], nx, ny, nz, rgb, f(0, 0));
      g.vertex(p1[0], p1[1], p1[2], nx, ny, nz, rgb, f(1, 0));
      g.vertex(p2[0], p2[1], p2[2], nx, ny, nz, c1, f(1, 1));
      g.vertex(p3[0], p3[1], p3[2], nx, ny, nz, c1, f(0, 1));
      g.tri(i0, i0 + 1, i0 + 2);
      g.tri(i0, i0 + 2, i0 + 3);
      return g;
    },

    /**
     * Axis-aligned box in the local frame.
     * @param {number} cx centre
     * @param {number} cy
     * @param {number} cz
     * @param {number} sx full size
     * @param {number} sy
     * @param {number} sz
     * @param {number[]} rgb
     * @param {{top?: boolean, bottom?: boolean, rgbTop?: number[]}} [o] skip faces; `rgbTop` colours the upper vertices
     */
    box(cx, cy, cz, sx, sy, sz, rgb, o = {}) {
      const x0 = cx - sx / 2;
      const x1 = cx + sx / 2;
      const y0 = cy - sy / 2;
      const y1 = cy + sy / 2;
      const z0 = cz - sz / 2;
      const z1 = cz + sz / 2;
      const top = o.rgbTop;
      g.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], rgb, top);
      g.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], rgb, top);
      g.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], rgb, top);
      g.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], rgb, top);
      if (o.top !== false) g.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], top || rgb);
      if (o.bottom !== false) g.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], rgb);
      return g;
    },

    /**
     * Cylinder / cone frustum about the local Y axis.
     * @param {number} r0 radius at y0
     * @param {number} r1 radius at y1
     * @param {number} y0
     * @param {number} y1
     * @param {number} sides
     * @param {number[]} rgb
     * @param {{caps?: number, smooth?: boolean, rgbTop?: number[], phase?: number, inside?: boolean}} [o]
     *   `caps`: 0 none, 1 top, 2 bottom, 3 both (default); `smooth` defaults to sides ≥ 10; `inside` flips the
     *   wall to face the axis (lamp shades, bowls)
     */
    cyl(r0, r1, y0, y1, sides, rgb, o = {}) {
      const caps = o.caps === undefined ? 3 : o.caps;
      const smooth = o.smooth === undefined ? sides >= 10 : o.smooth;
      const c1 = o.rgbTop || rgb;
      const ph = o.phase || 0;
      const slope = (r0 - r1) / ((y1 - y0) || 1e-6);
      const sgn = o.inside ? -1 : 1;
      const ring = (k) => {
        const a = ph + (k / sides) * TAU;
        return [Math.cos(a), Math.sin(a)];
      };
      if (smooth) {
        const base = count;
        for (let k = 0; k < sides; k++) {
          const [c, s] = ring(k);
          g.vertex(c * r0, y0, -s * r0, sgn * c, sgn * slope, -sgn * s, rgb);
          g.vertex(c * r1, y1, -s * r1, sgn * c, sgn * slope, -sgn * s, c1);
        }
        for (let k = 0; k < sides; k++) {
          const a = base + k * 2;
          const b = base + ((k + 1) % sides) * 2;
          if (o.inside) { g.tri(a, a + 1, b + 1); g.tri(a, b + 1, b); } else { g.tri(a, b, b + 1); g.tri(a, b + 1, a + 1); }
        }
      } else {
        for (let k = 0; k < sides; k++) {
          const [ca, sa] = ring(k);
          const [cb, sb] = ring(k + 1);
          const p0 = [ca * r0, y0, -sa * r0];
          const p1 = [cb * r0, y0, -sb * r0];
          const p2 = [cb * r1, y1, -sb * r1];
          const p3 = [ca * r1, y1, -sa * r1];
          if (o.inside) g.quad(p1, p0, p3, p2, rgb, c1);
          else g.quad(p0, p1, p2, p3, rgb, c1);
        }
      }
      const cap = (y, r, up, c) => {
        if (r <= 1e-6) return;
        const i0 = g.vertex(0, y, 0, 0, up, 0, c);
        for (let k = 0; k < sides; k++) {
          const [cs, sn] = ring(k);
          g.vertex(cs * r, y, -sn * r, 0, up, 0, c);
        }
        for (let k = 0; k < sides; k++) {
          const a = i0 + 1 + k;
          const b = i0 + 1 + ((k + 1) % sides);
          if (up > 0) g.tri(i0, a, b);
          else g.tri(i0, b, a);
        }
      };
      if (caps & 1) cap(y1, r1, o.inside ? -1 : 1, c1);
      if (caps & 2) cap(y0, r0, o.inside ? 1 : -1, rgb);
      return g;
    },

    /**
     * Surface of revolution about local Y from a profile of [radius, y] points, bottom to top.
     * Normals are smoothed along the profile and around the axis.
     * @param {number[][]} profile
     * @param {number} sides
     * @param {number[]|number[][]} rgb one colour or one per profile point
     * @param {{capTop?: boolean, capBottom?: boolean, flat?: boolean}} [o] `flat`: hard edges between profile segments
     */
    lathe(profile, sides, rgb, o = {}) {
      const n = profile.length;
      const colAt = (i) => (typeof rgb[0] === 'number' ? rgb : rgb[i]);
      const segN = [];
      for (let i = 0; i < n - 1; i++) {
        const dr = profile[i + 1][0] - profile[i][0];
        const dy = profile[i + 1][1] - profile[i][1];
        const l = Math.sqrt(dr * dr + dy * dy) || 1;
        segN.push([dy / l, -dr / l]); // (radial, y) components of the outward normal
      }
      if (o.flat) {
        for (let i = 0; i < n - 1; i++) {
          g.cyl(profile[i][0], profile[i + 1][0], profile[i][1], profile[i + 1][1], sides, colAt(i), { caps: 0, smooth: true, rgbTop: colAt(i + 1) });
        }
      } else {
        const base = count;
        for (let i = 0; i < n; i++) {
          const a = segN[Math.max(0, i - 1)];
          const b = segN[Math.min(n - 2, i)];
          const nr = a[0] + b[0];
          const ny = a[1] + b[1];
          for (let k = 0; k < sides; k++) {
            const ang = (k / sides) * TAU;
            const c = Math.cos(ang);
            const s = Math.sin(ang);
            g.vertex(c * profile[i][0], profile[i][1], -s * profile[i][0], c * nr, ny, -s * nr, colAt(i));
          }
        }
        for (let i = 0; i < n - 1; i++) {
          for (let k = 0; k < sides; k++) {
            const a = base + i * sides + k;
            const b = base + i * sides + ((k + 1) % sides);
            g.tri(a, b, b + sides);
            g.tri(a, b + sides, a + sides);
          }
        }
      }
      if (o.capTop) g.cyl(profile[n - 1][0], profile[n - 1][0], profile[n - 1][1], profile[n - 1][1], sides, colAt(n - 1), { caps: 1, smooth: true });
      if (o.capBottom) g.cyl(profile[0][0], profile[0][0], profile[0][1], profile[0][1], sides, colAt(0), { caps: 2, smooth: true });
      return g;
    },

    /**
     * UV sphere centred on the local origin.
     * @param {number} r
     * @param {number} sides
     * @param {number} rings
     * @param {number[]} rgb
     * @param {{squash?: number, rgbTop?: number[]}} [o] `squash` scales Y; `rgbTop` colours the upper half
     */
    sphere(r, sides, rings, rgb, o = {}) {
      const sq = o.squash === undefined ? 1 : o.squash;
      const prof = [];
      const cols = [];
      for (let i = 0; i <= rings; i++) {
        const a = -Math.PI / 2 + (i / rings) * Math.PI;
        prof.push([Math.max(0, Math.cos(a)) * r, Math.sin(a) * r * sq]);
        cols.push(o.rgbTop && i > rings / 2 ? o.rgbTop : rgb);
      }
      return g.lathe(prof, sides, cols);
    },

    /**
     * Flat-shaded icosahedron, optionally subdivided and displaced: rocks, pebbles, gravel, ice blocks.
     * @param {number} r
     * @param {number} detail 0 (20 triangles), 1 (80) or 2 (320)
     * @param {number[]} rgb
     * @param {{jitter?: number, seed?: number, squash?: number, base?: number, floor?: number}} [o] `jitter`: radial
     *   displacement ± fraction; `squash`: Y scale; `base`: darkening of the lowest vertices (0 … 1); `floor`: clamp
     *   y to ≥ −floor·r (a flat underside that sits on the ground)
     */
    ico(r, detail, rgb, o = {}) {
      const tt = (1 + Math.sqrt(5)) / 2;
      let verts = [[-1, tt, 0], [1, tt, 0], [-1, -tt, 0], [1, -tt, 0], [0, -1, tt], [0, 1, tt], [0, -1, -tt], [0, 1, -tt], [tt, 0, -1], [tt, 0, 1], [-tt, 0, -1], [-tt, 0, 1]];
      let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
        [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
      const norm = (v) => {
        const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
        return [v[0] / l, v[1] / l, v[2] / l];
      };
      verts = verts.map(norm);
      for (let d = 0; d < detail; d++) {
        const cache = new Map();
        const mid = (a, b) => {
          const key = a < b ? a * 4096 + b : b * 4096 + a;
          if (cache.has(key)) return cache.get(key);
          verts.push(norm([verts[a][0] + verts[b][0], verts[a][1] + verts[b][1], verts[a][2] + verts[b][2]]));
          cache.set(key, verts.length - 1);
          return verts.length - 1;
        };
        const next = [];
        for (const [a, b, c] of faces) {
          const ab = mid(a, b);
          const bc = mid(b, c);
          const ca = mid(c, a);
          next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
        }
        faces = next;
      }
      const jit = o.jitter || 0;
      const seed = o.seed || 0;
      const sq = o.squash === undefined ? 1 : o.squash;
      const fl = o.floor === undefined ? 9 : o.floor;
      const pts = verts.map((v, i) => {
        const k = r * (1 + jit * (hash3(i, seed, 17) * 2 - 1));
        return [v[0] * k, Math.max(v[1] * k * sq, -fl * r), v[2] * k];
      });
      const base = o.base || 0;
      for (const [a, b, c] of faces) {
        const pa = pts[a];
        const pb = pts[b];
        const pc = pts[c];
        const nx = (pb[1] - pa[1]) * (pc[2] - pa[2]) - (pb[2] - pa[2]) * (pc[1] - pa[1]);
        const ny = (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]);
        const nz = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
        const shade = (p) => (base ? mul(rgb, 1 - base * Math.min(1, Math.max(0, 0.5 - p[1] / (r * sq * 2 || 1)) * 1.6)) : rgb);
        const i0 = g.vertex(pa[0], pa[1], pa[2], nx, ny, nz, shade(pa));
        g.vertex(pb[0], pb[1], pb[2], nx, ny, nz, shade(pb));
        g.vertex(pc[0], pc[1], pc[2], nx, ny, nz, shade(pc));
        g.tri(i0, i0 + 1, i0 + 2);
      }
      return g;
    },

    /**
     * Torus (or an arc of one) in the local XZ plane, axis Y.
     * @param {number} R ring radius
     * @param {number} r tube radius
     * @param {number} seg segments round the ring
     * @param {number} tube segments round the tube
     * @param {number[]} rgb
     * @param {{arc?: number, start?: number, jitter?: number, seed?: number, shade?: (x: number, y: number, z: number) => number[]}} [o]
     *   `arc` radians (default full); `jitter` displaces the tube surface (rock arch); `shade` colours a vertex
     */
    torus(R, r, seg, tube, rgb, o = {}) {
      const arc = o.arc === undefined ? TAU : o.arc;
      const start = o.start || 0;
      const closed = arc >= TAU - 1e-6;
      const base = count;
      const rows = closed ? seg : seg + 1;
      for (let i = 0; i < rows; i++) {
        const a = start + (i / seg) * arc;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        for (let k = 0; k < tube; k++) {
          const b = (k / tube) * TAU;
          const cb = Math.cos(b);
          const sb = Math.sin(b);
          const rr = r * (1 + (o.jitter || 0) * (hash3(i, k, o.seed || 0) * 2 - 1));
          const x = (R + rr * cb) * ca;
          const y = rr * sb;
          const z = -(R + rr * cb) * sa;
          g.vertex(x, y, z, cb * ca, sb, -cb * sa, o.shade ? o.shade(x, y, z) : rgb);
        }
      }
      for (let i = 0; i < seg; i++) {
        const i1 = closed ? (i + 1) % seg : i + 1;
        for (let k = 0; k < tube; k++) {
          const k1 = (k + 1) % tube;
          const a = base + i * tube + k;
          const b = base + i1 * tube + k;
          const c = base + i1 * tube + k1;
          const d = base + i * tube + k1;
          g.tri(a, b, c);
          g.tri(a, c, d);
        }
      }
      return g;
    },

    /**
     * Round beam between two local points (a cylinder aimed from `a` to `b`).
     * @param {number[]} a
     * @param {number[]} b
     * @param {number} r0 radius at a
     * @param {number} sides
     * @param {number[]} rgb
     * @param {{r1?: number, caps?: number, smooth?: boolean, rgbTop?: number[]}} [o]
     */
    beam(a, b, r0, sides, rgb, o = {}) {
      g.push();
      const len = g.aim(a, b);
      g.cyl(r0, o.r1 === undefined ? r0 : o.r1, 0, len, sides, rgb, { caps: o.caps === undefined ? 3 : o.caps, smooth: o.smooth, rgbTop: o.rgbTop });
      g.pop();
      return g;
    },

    /**
     * Rectangular bar between two local points.
     * @param {number[]} a
     * @param {number[]} b
     * @param {number} w width
     * @param {number} d depth
     * @param {number[]} rgb
     */
    bar(a, b, w, d, rgb) {
      g.push();
      const len = g.aim(a, b);
      g.box(0, len / 2, 0, w, len, d, rgb);
      g.pop();
      return g;
    },

    /**
     * A chain of round tubes through local points (neon signs, wires, the logo).
     * @param {number[][]} pts
     * @param {number} r
     * @param {number} sides
     * @param {number[]} rgb
     * @param {boolean} [closed]
     */
    tube(pts, r, sides, rgb, closed = false) {
      const n = pts.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) g.beam(pts[i], pts[(i + 1) % n], r, sides, rgb, { caps: closed ? 0 : 3, smooth: true });
      return g;
    },

    /**
     * Freeze into typed arrays.
     * @returns {{positions: Float32Array, normals: Float32Array, colors: Float32Array, fx: Float32Array|null,
     *   indices: Uint16Array|Uint32Array, vertexCount: number, triangles: number,
     *   bounds: {r: number, y0: number, y1: number}}} `bounds.r` is the largest plan distance from the origin
     */
    finish() {
      let r2 = 0;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < pos.length; i += 3) {
        const d = pos[i] * pos[i] + pos[i + 2] * pos[i + 2];
        if (d > r2) r2 = d;
        if (pos[i + 1] < y0) y0 = pos[i + 1];
        if (pos[i + 1] > y1) y1 = pos[i + 1];
      }
      return {
        positions: new Float32Array(pos),
        normals: new Float32Array(nor),
        colors: new Float32Array(col),
        fx: withFx ? new Float32Array(fxs) : null,
        indices: count > 65535 ? new Uint32Array(idx) : new Uint16Array(idx),
        vertexCount: count,
        triangles: idx.length / 3,
        bounds: { r: Math.sqrt(r2), y0: count ? y0 : 0, y1: count ? y1 : 0 },
      };
    },
  };
  return g;
}

/**
 * Concatenate finished geometries (same attribute set) into one; returns the index offset where each part starts.
 * @param {object[]} parts results of `finish()`
 * @returns {{geom: object, starts: number[]}} `starts[i]` = first index of part i in the merged index array
 */
export function mergeGeoms(parts) {
  let nv = 0;
  let ni = 0;
  for (const p of parts) { nv += p.vertexCount; ni += p.indices.length; }
  const withFx = parts.some((p) => p.fx);
  const out = {
    positions: new Float32Array(nv * 3), normals: new Float32Array(nv * 3), colors: new Float32Array(nv * 3),
    fx: withFx ? new Float32Array(nv * 4) : null, indices: nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni),
    vertexCount: nv, triangles: ni / 3, bounds: { r: 0, y0: 0, y1: 0 },
  };
  const starts = [];
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    out.positions.set(p.positions, vo * 3);
    out.normals.set(p.normals, vo * 3);
    out.colors.set(p.colors, vo * 3);
    if (withFx && p.fx) out.fx.set(p.fx, vo * 4);
    for (let i = 0; i < p.indices.length; i++) out.indices[io + i] = p.indices[i] + vo;
    starts.push(io);
    vo += p.vertexCount;
    io += p.indices.length;
  }
  return { geom: out, starts };
}

/**
 * Shared recipe: a camp lantern (canyon landmark, glacier hero). Origin on the ground, `h` metres tall.
 * @param {object} lit builder for the lit parts
 * @param {object} glow glow builder (emissive glass)
 * @param {number} h total height
 * @param {{metal?: number[], glass?: number[], seed?: number}} [o] `glass` is the HDR emissive colour
 */
export function lanternRecipe(lit, glow, h, o = {}) {
  const metal = o.metal || lin('#3A2E2A');
  const glass = o.glass || lin('#FFB04A', 3);
  const r = h * 0.2;
  lit.cyl(r * 1.15, r, 0, h * 0.16, 12, metal);
  lit.cyl(r * 0.6, r * 0.6, h * 0.16, h * 0.2, 10, mul(metal, 0.7), { caps: 0 });
  glow.fx(3, 0, 0, o.seed || 1.7);
  glow.cyl(r * 0.72, r * 0.8, h * 0.2, h * 0.62, 12, glass, { caps: 0, rgbTop: mul(glass, 0.75) });
  glow.fx(0);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * TAU;
    const c = Math.cos(a) * r * 0.95;
    const s = Math.sin(a) * r * 0.95;
    lit.bar([c, h * 0.16, s], [c, h * 0.64, s], r * 0.07, r * 0.07, metal);
  }
  lit.cyl(r * 1.05, r * 0.95, h * 0.62, h * 0.66, 12, metal);
  lit.cyl(r * 1.25, r * 0.25, h * 0.66, h * 0.82, 12, mul(metal, 1.2));
  lit.cyl(r * 0.3, r * 0.3, h * 0.82, h * 0.86, 8, metal);
  lit.push();
  lit.translate(0, h * 0.7, 0);
  lit.rotateX(Math.PI / 2);
  lit.torus(r * 1.25, r * 0.06, 12, 5, metal, { arc: Math.PI, start: 0 });
  lit.pop();
}

/**
 * Shared recipe: a boulder / pebble (displaced icosahedron with a dark, flat base). Origin on the ground.
 * @param {object} g builder
 * @param {number} r radius
 * @param {number} seed shape variant
 * @param {number[]} rgb
 * @param {{detail?: number, jitter?: number, squash?: number}} [o]
 */
export function rockRecipe(g, r, seed, rgb, o = {}) {
  const sq = o.squash === undefined ? 0.75 : o.squash;
  g.push();
  g.translate(0, r * sq * 0.55, 0);
  g.ico(r, o.detail === undefined ? 1 : o.detail, rgb, { jitter: o.jitter === undefined ? 0.18 : o.jitter, seed, squash: sq, base: 0.55, floor: sq * 0.55 });
  g.pop();
}
