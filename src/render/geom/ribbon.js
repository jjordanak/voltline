// Voltline render — pure geometry helpers shared by the track builder and (later) the effect ribbons.
// No Three.js import: everything returns plain typed arrays (04 §1.4, SPEC §3).
//
// Coordinates are Three.js world space (04 §1.2): sim (x, y, z) → (x, z, −y), Y up.
// A "frame" is one cross-section of the track: centre C, horizontal forward F, horizontal left Lh, and the bank.
// A point of the cross-section at lateral d (metres left) and height h (metres above the banked road surface):
//     P = C + Lh·d + Y·(h − d·tanBank)

/**
 * Allocate a set of cross-section frames.
 * @param {number} n number of frames
 * @returns {{n:number, s:Float32Array, px:Float32Array, py:Float32Array, pz:Float32Array, fx:Float32Array,
 *   fz:Float32Array, lx:Float32Array, lz:Float32Array, tb:Float32Array, grade:Float32Array, sample:Int32Array}}
 *   `s` station, `p*` centre, `(fx, 0, fz)` horizontal forward, `(lx, 0, lz)` horizontal left, `tb` tanBank,
 *   `grade` dz/ds, `sample` index into the 1 m tables
 */
export function createFrames(n) {
  return {
    n,
    s: new Float32Array(n),
    px: new Float32Array(n), py: new Float32Array(n), pz: new Float32Array(n),
    fx: new Float32Array(n), fz: new Float32Array(n),
    lx: new Float32Array(n), lz: new Float32Array(n),
    tb: new Float32Array(n), grade: new Float32Array(n),
    sample: new Int32Array(n),
  };
}

/**
 * Point of cross-section `j` at lateral `d`, height `h` above the banked surface.
 * @param {object} fr frames from `createFrames`
 * @param {number} j frame index
 * @param {number} d metres left of the centreline
 * @param {number} h metres above the road surface at that `d`
 * @param {number[]|Float32Array} out receives x, y, z
 * @param {number} [o] offset into `out`
 * @returns {number[]|Float32Array} `out`
 */
export function framePoint(fr, j, d, h, out, o = 0) {
  out[o] = fr.px[j] + fr.lx[j] * d;
  out[o + 1] = fr.py[j] + h - d * fr.tb[j];
  out[o + 2] = fr.pz[j] + fr.lz[j] * d;
  return out;
}

const valueAt = (v, j) => (typeof v === 'number' ? v : v[j]);

/**
 * Growable indexed-mesh accumulator: position, normal, colour (linear RGB, may exceed 1 for HDR emissives)
 * and optionally uv. Used for every static mesh of the track so that many parts end up in one draw call.
 * @param {{uvs?: boolean}} [opts]
 * @returns {object} builder with `vertex`, `tri`, `quad`, `box`, `prism`, `strips`, `finish`
 */
export function createMeshBuilder(opts = {}) {
  const withUv = !!opts.uvs;
  const pos = [];
  const nor = [];
  const col = [];
  const uv = [];
  const idx = [];
  let count = 0;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  const d = [0, 0, 0];

  const builder = {
    /** Number of vertices so far. */
    get vertexCount() { return count; },
    /** Number of triangles so far. */
    get triangleCount() { return idx.length / 3; },

    /**
     * Append one vertex.
     * @returns {number} its index
     */
    vertex(x, y, z, nx, ny, nz, r, g, bl, u = 0, v = 0) {
      pos.push(x, y, z);
      nor.push(nx, ny, nz);
      col.push(r, g, bl);
      if (withUv) uv.push(u, v);
      return count++;
    },

    /** Append a triangle (counter-clockwise seen from its front). */
    tri(i0, i1, i2) {
      idx.push(i0, i1, i2);
    },

    /**
     * Append a flat quad from four corner points (counter-clockwise seen from the front), one colour.
     * @param {number[]} p0
     * @param {number[]} p1
     * @param {number[]} p2
     * @param {number[]} p3
     * @param {number[]} rgb
     * @param {boolean} [uvQuad] write uvs (0,0) (1,0) (1,1) (0,1)
     */
    quad(p0, p1, p2, p3, rgb, uvQuad = false) {
      const ux = p1[0] - p0[0];
      const uy = p1[1] - p0[1];
      const uz = p1[2] - p0[2];
      const vx = p3[0] - p0[0];
      const vy = p3[1] - p0[1];
      const vz = p3[2] - p0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const i0 = builder.vertex(p0[0], p0[1], p0[2], nx, ny, nz, rgb[0], rgb[1], rgb[2], 0, 0);
      builder.vertex(p1[0], p1[1], p1[2], nx, ny, nz, rgb[0], rgb[1], rgb[2], uvQuad ? 1 : 0, 0);
      builder.vertex(p2[0], p2[1], p2[2], nx, ny, nz, rgb[0], rgb[1], rgb[2], uvQuad ? 1 : 0, uvQuad ? 1 : 0);
      builder.vertex(p3[0], p3[1], p3[2], nx, ny, nz, rgb[0], rgb[1], rgb[2], 0, uvQuad ? 1 : 0);
      idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    },

    /**
     * Append an oriented box with flat-shaded faces.
     * @param {number[]} centre
     * @param {number[]} ux unit axis X of the box
     * @param {number[]} uy unit axis Y
     * @param {number[]} uz unit axis Z (ux × uy for outward normals)
     * @param {number} hx half size along ux
     * @param {number} hy
     * @param {number} hz
     * @param {number[]} rgb
     * @param {{bottom?: boolean, top?: boolean}} [faces] set `bottom` / `top` to false to skip the ∓uy faces
     */
    box(centre, ux, uy, uz, hx, hy, hz, rgb, faces = {}) {
      const corner = (sx, sy, sz, out) => {
        out[0] = centre[0] + ux[0] * hx * sx + uy[0] * hy * sy + uz[0] * hz * sz;
        out[1] = centre[1] + ux[1] * hx * sx + uy[1] * hy * sy + uz[1] * hz * sz;
        out[2] = centre[2] + ux[2] * hx * sx + uy[2] * hy * sy + uz[2] * hz * sz;
        return out;
      };
      const face = (s0, s1, s2, s3) => {
        builder.quad(corner(s0[0], s0[1], s0[2], a), corner(s1[0], s1[1], s1[2], b), corner(s2[0], s2[1], s2[2], c),
          corner(s3[0], s3[1], s3[2], d), rgb);
      };
      face([1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]); // +x
      face([-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]); // −x
      if (faces.top !== false) face([-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]); // +y
      if (faces.bottom !== false) face([-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]); // −y
      face([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]); // +z
      face([1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]); // −z
    },

    /**
     * Append a vertical n-sided column (flat-shaded sides, optional top cap) between two heights.
     * @param {number} x centre
     * @param {number} z centre
     * @param {number} y0 bottom
     * @param {number} y1 top
     * @param {number} r0 radius at the bottom (to the corners)
     * @param {number} r1 radius at the top
     * @param {number} sides 4 = square column
     * @param {number} yaw radians about +Y of the first corner
     * @param {number[]} rgb
     * @param {boolean} [cap] add the top face
     */
    prism(x, z, y0, y1, r0, r1, sides, yaw, rgb, cap = false) {
      const step = (Math.PI * 2) / sides;
      for (let k = 0; k < sides; k++) {
        const a0 = yaw + k * step;
        const a1 = a0 + step;
        // Corners run clockwise seen from above when the angle grows (x = cos, z = −sin is CCW); keep CCW from outside.
        a[0] = x + Math.cos(a0) * r0; a[1] = y0; a[2] = z - Math.sin(a0) * r0;
        b[0] = x + Math.cos(a1) * r0; b[1] = y0; b[2] = z - Math.sin(a1) * r0;
        c[0] = x + Math.cos(a1) * r1; c[1] = y1; c[2] = z - Math.sin(a1) * r1;
        d[0] = x + Math.cos(a0) * r1; d[1] = y1; d[2] = z - Math.sin(a0) * r1;
        builder.quad(a, b, c, d, rgb);
      }
      if (cap) {
        const i0 = builder.vertex(x, y1, z, 0, 1, 0, rgb[0], rgb[1], rgb[2]);
        for (let k = 0; k < sides; k++) {
          const a0 = yaw + k * step;
          builder.vertex(x + Math.cos(a0) * r1, y1, z - Math.sin(a0) * r1, 0, 1, 0, rgb[0], rgb[1], rgb[2]);
        }
        for (let k = 0; k < sides; k++) idx.push(i0, i0 + 1 + k, i0 + 1 + ((k + 1) % sides));
      }
    },

    /**
     * Sweep a list of flat strips along the frames. Each strip joins cross-section point (d0, h0) to (d1, h1);
     * it faces the side from which, looking forward, point 0 is on the left (so a left→right strip faces up).
     * Normals are per strip per frame (split vertices: hard edges between strips, smooth along the track).
     * @param {object} fr frames
     * @param {Array<{d0:number|Float32Array, h0:number|Float32Array, d1:number|Float32Array, h1:number|Float32Array,
     *   color:number[]|Float32Array, color1?:number[]|Float32Array}>} strips values may be per-frame arrays;
     *   `color` is rgb or a per-frame array of rgb triples; `color1` (default `color`) is the colour at point 1
     * @param {number} [j0] first frame (default 0)
     * @param {number} [j1] last frame inclusive (default n − 1)
     */
    strips(fr, strips, j0 = 0, j1 = fr.n - 1) {
      for (const st of strips) {
        const base = count;
        const perFrame = st.color.length > 3;
        const col1 = st.color1 || st.color;
        const perFrame1 = col1.length > 3;
        for (let j = j0; j <= j1; j++) {
          const d0 = valueAt(st.d0, j);
          const d1 = valueAt(st.d1, j);
          const h0 = valueAt(st.h0, j);
          const h1 = valueAt(st.h1, j);
          framePoint(fr, j, d0, h0, a);
          framePoint(fr, j, d1, h1, b);
          // normal = across × forward, forward = normalize(F + Y·grade)
          const ax = b[0] - a[0];
          const ay = b[1] - a[1];
          const az = b[2] - a[2];
          const g = fr.grade[j];
          const gl = 1 / Math.sqrt(1 + g * g);
          const fx = fr.fx[j] * gl;
          const fy = g * gl;
          const fz = fr.fz[j] * gl;
          let nx = ay * fz - az * fy;
          let ny = az * fx - ax * fz;
          let nz = ax * fy - ay * fx;
          const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          nx /= len; ny /= len; nz /= len;
          const o = perFrame ? j * 3 : 0;
          const o1 = perFrame1 ? j * 3 : 0;
          builder.vertex(a[0], a[1], a[2], nx, ny, nz, st.color[o], st.color[o + 1], st.color[o + 2], 0, fr.s[j]);
          builder.vertex(b[0], b[1], b[2], nx, ny, nz, col1[o1], col1[o1 + 1], col1[o1 + 2], 1, fr.s[j]);
        }
        for (let j = 0; j < j1 - j0; j++) {
          const i = base + j * 2;
          idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
        }
      }
    },

    /**
     * Freeze into typed arrays.
     * @returns {{positions:Float32Array, normals:Float32Array, colors:Float32Array, uvs:Float32Array|null,
     *   indices:Uint16Array|Uint32Array, vertexCount:number, triangles:number}}
     */
    finish() {
      return {
        positions: new Float32Array(pos),
        normals: new Float32Array(nor),
        colors: new Float32Array(col),
        uvs: withUv ? new Float32Array(uv) : null,
        indices: count > 65535 ? new Uint32Array(idx) : new Uint16Array(idx),
        vertexCount: count,
        triangles: idx.length / 3,
      };
    },
  };
  return builder;
}

/**
 * Circular moving average of a per-sample table.
 * @param {Float32Array|Float64Array} src
 * @param {number} half window is 2·half + 1 samples
 * @returns {Float32Array}
 */
export function smoothCircular(src, half) {
  const n = src.length;
  const out = new Float32Array(n);
  let sum = 0;
  for (let k = -half; k <= half; k++) sum += src[((k % n) + n) % n];
  const w = 2 * half + 1;
  for (let i = 0; i < n; i++) {
    out[i] = sum / w;
    sum += src[(i + half + 1) % n] - src[(((i - half) % n) + n) % n];
  }
  return out;
}

/**
 * True when station `s` lies inside the range `[s0, s1]` on a loop of length `L` (ranges may wrap: s0 > s1).
 * @param {number} s
 * @param {number} s0
 * @param {number} s1
 * @param {number} L
 * @returns {boolean}
 */
export function inRange(s, s0, s1, L) {
  const w = ((s % L) + L) % L;
  const a = ((s0 % L) + L) % L;
  const b = ((s1 % L) + L) % L;
  return a <= b ? (w >= a && w <= b) : (w >= a || w <= b);
}

/**
 * Distance (≥ 0) from station `s` to the range `[s0, s1]` along the loop; 0 inside.
 * @param {number} s
 * @param {number} s0
 * @param {number} s1
 * @param {number} L
 * @returns {number}
 */
export function rangeDistance(s, s0, s1, L) {
  if (inRange(s, s0, s1, L)) return 0;
  const w = ((s % L) + L) % L;
  const wrapAbs = (x) => {
    const m = ((x % L) + L) % L;
    return m > L / 2 ? L - m : m;
  };
  return Math.min(wrapAbs(w - s0), wrapAbs(w - s1));
}

/**
 * `#RRGGBB` (sRGB) → linear RGB triple, optionally scaled (HDR emissive gain).
 * @param {string} hex
 * @param {number} [gain]
 * @returns {number[]}
 */
export function hexToLinear(hex, gain = 1) {
  const v = parseInt(hex.replace('#', ''), 16);
  const lin = (c) => {
    const x = c / 255;
    return (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)) * gain;
  };
  return [lin((v >> 16) & 255), lin((v >> 8) & 255), lin(v & 255)];
}
