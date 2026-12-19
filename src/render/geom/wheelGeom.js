// Voltline render — the one unit wheel shared by every car (04 §5.10). Pure builder, no Three.js.
//
// Radius 1, width 1, axle on Z, outer face at +Z. A lathe of 9 profile points with a recessed outer face; the
// UVs map the wheel face onto one unit atlas cell (the instance picks the cell). Everything that is not the
// outer face (tread, back) samples one fixed tyre texel so no spoke art leaks onto it.

/** Profile `[radius, z]` from the hub centre of the outer face, round the tyre, to the centre of the back. */
const PROFILE = [
  [0.00, 0.33], [0.60, 0.30], [0.665, 0.455], [0.72, 0.50], [0.935, 0.44], [1.00, 0.30], [1.00, -0.34],
  [0.90, -0.50], [0.00, -0.50],
];

/** Radius in the atlas cell (0 … 1) of the fixed tyre texel used by the tread and the back of the wheel. */
export const WHEEL_TYRE_UV_RADIUS = 0.86;
/** Scale from wheel radius to atlas-cell radius (leaves a margin so mip levels do not bleed between cells). */
export const WHEEL_UV_SCALE = 0.94;

/**
 * Build the unit wheel.
 * @param {{segments?: number}} [opts] segments round the axle (default 16)
 * @returns {{positions: Float32Array, normals: Float32Array, uvs: Float32Array, indices: Uint16Array,
 *   triangles: number, vertices: number}}
 */
export function buildWheelGeometry(opts = {}) {
  const seg = opts.segments || 16;
  const nb = PROFILE.length - 1;
  // Band normals in the (r, z) half-plane; the profile runs anticlockwise round the tyre section seen with +z up.
  const bn = [];
  for (let b = 0; b < nb; b++) {
    const dr = PROFILE[b + 1][0] - PROFILE[b][0];
    const dz = PROFILE[b + 1][1] - PROFILE[b][1];
    const len = Math.hypot(dr, dz) || 1;
    bn.push([-dz / len, dr / len]); // rotate the direction by −90°: points away from the wheel body
  }
  const cosCrease = Math.cos(50 * Math.PI / 180);
  const ringNormal = (b, end) => {
    // Normal at the start (end = 0) or the end (end = 1) of band b: averaged with the neighbour unless creased.
    const o = end === 0 ? b - 1 : b + 1;
    const n = bn[b];
    if (o < 0 || o >= nb) return n;
    const m = bn[o];
    if (n[0] * m[0] + n[1] * m[1] < cosCrease) return n;
    const x = n[0] + m[0];
    const y = n[1] + m[1];
    const len = Math.hypot(x, y) || 1;
    return [x / len, y / len];
  };
  const pos = [];
  const nor = [];
  const uvs = [];
  const idx = [];
  const tyreU = 0.5 + 0.5 * WHEEL_TYRE_UV_RADIUS;
  for (let b = 0; b < nb; b++) {
    const base = pos.length / 3;
    const fixedUv = b >= 5; // tread and back
    for (let end = 0; end < 2; end++) {
      const [r, z] = PROFILE[b + end];
      const n = ringNormal(b, end);
      for (let j = 0; j <= seg; j++) {
        const a = j / seg * 2 * Math.PI;
        const c = Math.cos(a);
        const s = Math.sin(a);
        pos.push(r * c, r * s, z);
        nor.push(n[0] * c, n[0] * s, n[1]);
        if (fixedUv) uvs.push(tyreU, 0.5);
        else uvs.push(0.5 + 0.5 * WHEEL_UV_SCALE * r * c, 0.5 + 0.5 * WHEEL_UV_SCALE * r * s);
      }
    }
    const r0 = PROFILE[b][0];
    const r1 = PROFILE[b + 1][0];
    for (let j = 0; j < seg; j++) {
      const A = base + j;
      const B = base + j + 1;
      const C = base + seg + 1 + j + 1;
      const D = base + seg + 1 + j;
      // Outward winding: the profile direction × the direction of increasing angle.
      if (r1 > 1e-6) idx.push(A, D, C);
      if (r0 > 1e-6) idx.push(A, C, B);
    }
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nor),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(idx),
    triangles: idx.length / 3,
    vertices: pos.length / 3,
  };
}
