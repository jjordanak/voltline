// Voltline — deterministic maths for src/core (01-gameplay.md §1.2).
//
// Math.sin / cos / tan / atan / pow / exp / log are not bit-identical across JavaScript engines, so nothing in
// src/core may call them. Everything here is built from + − × ÷, Math.sqrt, Math.abs, Math.floor and Math.round,
// which IEEE 754 defines exactly. Kernels and coefficients follow the classic fdlibm polynomials; accuracy is
// about 1 ulp, which is far more than the track compiler needs (closure < 1e-9 m).

export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
export const HALF_PI = 1.5707963267948966;
export const QUARTER_PI = 0.7853981633974483;
export const DEG2RAD = 0.017453292519943295;
export const RAD2DEG = 57.29577951308232;
export const SQRT2 = 1.4142135623730951;
export const SQRT1_2 = 0.7071067811865476;

const TWO_OVER_PI = 0.6366197723675814;
// π/2 split so that n · PIO2_HI is exact for |n| < 2^20.
const PIO2_HI = 1.5707963267341256;
const PIO2_LO = 6.077100506506192e-11;

const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;

const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.08757232129817482790e-9;
const C6 = -1.13596475577881948265e-11;

/** sin on [−π/4, π/4]. */
function ksin(x) {
  const z = x * x;
  const r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
  return x + x * z * (S1 + z * r);
}

/** cos on [−π/4, π/4]. */
function kcos(x) {
  const z = x * x;
  const r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
  return 1 - (0.5 * z - z * r);
}

/**
 * Deterministic sine.
 * @param {number} x angle in radians (|x| below about 1e6)
 * @returns {number}
 */
export function dsin(x) {
  const n = Math.round(x * TWO_OVER_PI);
  const r = (x - n * PIO2_HI) - n * PIO2_LO;
  switch (n & 3) {
    case 0: return ksin(r);
    case 1: return kcos(r);
    case 2: return -ksin(r);
    default: return -kcos(r);
  }
}

/**
 * Deterministic cosine.
 * @param {number} x angle in radians (|x| below about 1e6)
 * @returns {number}
 */
export function dcos(x) {
  const n = Math.round(x * TWO_OVER_PI);
  const r = (x - n * PIO2_HI) - n * PIO2_LO;
  switch (n & 3) {
    case 0: return kcos(r);
    case 1: return -ksin(r);
    case 2: return -kcos(r);
    default: return ksin(r);
  }
}

/**
 * Deterministic tangent (do not use near ±π/2).
 * @param {number} x angle in radians
 * @returns {number}
 */
export function dtan(x) {
  return dsin(x) / dcos(x);
}

/**
 * Sine of an angle in degrees. Exact at multiples of 90° (range reduction happens in degrees), which is what
 * makes right-angled tracks close to the last bit.
 * @param {number} a degrees
 * @returns {number}
 */
export function dsinDeg(a) {
  const d = a % 360;
  const q = Math.round(d / 90);
  const r = (d - 90 * q) * DEG2RAD;
  switch (q & 3) {
    case 0: return ksin(r);
    case 1: return kcos(r);
    case 2: return 0 - ksin(r);
    default: return 0 - kcos(r);
  }
}

/**
 * Cosine of an angle in degrees. Exact at multiples of 90°.
 * @param {number} a degrees
 * @returns {number}
 */
export function dcosDeg(a) {
  const d = a % 360;
  const q = Math.round(d / 90);
  const r = (d - 90 * q) * DEG2RAD;
  switch (q & 3) {
    case 0: return kcos(r);
    case 1: return 0 - ksin(r);
    case 2: return 0 - kcos(r);
    default: return ksin(r);
  }
}

/**
 * Tangent of an angle in degrees (do not use near ±90°).
 * @param {number} a degrees
 * @returns {number}
 */
export function dtanDeg(a) {
  return dsinDeg(a) / dcosDeg(a);
}

const ATAN_HI = [4.63647609000806093515e-1, 7.85398163397448278999e-1, 9.82793723247329054082e-1, 1.57079632679489655800];
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const AT = [
  3.33333333333329318027e-1, -1.99999999998764832476e-1, 1.42857142725034663711e-1, -1.11111104054623557880e-1,
  9.09088713343650656196e-2, -7.69187620504482999495e-2, 6.66107313738753120669e-2, -5.83357013379057348645e-2,
  4.97687799461593236017e-2, -3.65315727442169155270e-2, 1.62858201153657823623e-2,
];

/**
 * Deterministic arctangent.
 * @param {number} x
 * @returns {number} radians in (−π/2, π/2)
 */
export function datan(x) {
  if (x !== x) return x;
  const neg = x < 0;
  let a = neg ? -x : x;
  if (a > 1e18) return neg ? -HALF_PI : HALF_PI;
  let id = -1;
  if (a >= 0.4375) {
    if (a < 1.1875) {
      if (a < 0.6875) { id = 0; a = (2 * a - 1) / (2 + a); } else { id = 1; a = (a - 1) / (a + 1); }
    } else if (a < 2.4375) { id = 2; a = (a - 1.5) / (1 + 1.5 * a); } else { id = 3; a = -1 / a; }
  }
  const z = a * a;
  const w = z * z;
  const s1 = z * (AT[0] + w * (AT[2] + w * (AT[4] + w * (AT[6] + w * (AT[8] + w * AT[10])))));
  const s2 = w * (AT[1] + w * (AT[3] + w * (AT[5] + w * (AT[7] + w * AT[9]))));
  let res;
  if (id < 0) res = a - a * (s1 + s2);
  else res = ATAN_HI[id] - ((a * (s1 + s2) - ATAN_LO[id]) - a);
  return neg ? -res : res;
}

/**
 * Deterministic two-argument arctangent.
 * @param {number} y
 * @param {number} x
 * @returns {number} radians in (−π, π]
 */
export function datan2(y, x) {
  if (x === 0) {
    if (y === 0) return 0;
    return y > 0 ? HALF_PI : -HALF_PI;
  }
  const a = datan(y / x);
  if (x > 0) return a;
  return y >= 0 ? a + PI : a - PI;
}

/**
 * Length of the vector (x, y). Math.hypot is not exact across engines; this is.
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function dhypot(x, y) {
  return Math.sqrt(x * x + y * y);
}

/**
 * Clamp x to [lo, hi].
 * @param {number} x
 * @param {number} lo
 * @param {number} hi
 * @returns {number}
 */
export function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

/**
 * Linear interpolation.
 * @param {number} a
 * @param {number} b
 * @param {number} t
 * @returns {number}
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Sign of x as −1, 0 or +1.
 * @param {number} x
 * @returns {number}
 */
export function sign(x) {
  return x > 0 ? 1 : (x < 0 ? -1 : 0);
}

/**
 * x wrapped into [0, m).
 * @param {number} x
 * @param {number} m positive modulus
 * @returns {number}
 */
export function wrap(x, m) {
  let r = x - m * Math.floor(x / m);
  if (r >= m) r -= m;
  if (r < 0) r = 0;
  return r;
}

/**
 * Signed shortest difference a − b on a loop of length m, in [−m/2, m/2).
 * @param {number} a
 * @param {number} b
 * @param {number} m
 * @returns {number}
 */
export function wrapDelta(a, b, m) {
  return wrap(a - b + 0.5 * m, m) - 0.5 * m;
}

/**
 * Quintic ease 6u⁵ − 15u⁴ + 10u³ (the lane-change curve of 01 §5.4).
 * @param {number} u 0..1
 * @returns {number}
 */
export function quintic(u) {
  return u * u * u * (u * (6 * u - 15) + 10);
}
