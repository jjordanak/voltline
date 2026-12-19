// Voltline — the one seeded PRNG of src/core (01-gameplay.md §1.2). No Math.random anywhere in the sim.
// mulberry32: 32 bits of state, integer arithmetic only (Math.imul, shifts), identical on every engine.

/**
 * @typedef {object} Rng
 * @property {() => number} next       uniform float in [0, 1)
 * @property {(n: number) => number} int   uniform integer in 0 … n − 1
 * @property {(p: number) => boolean} chance  true with probability p (consumes one draw)
 * @property {(arr: any[]) => any} pick    uniform element (consumes one draw)
 * @property {(pairs: number[][]) => number} weighted  value from [[value, weight], …] (consumes one draw)
 * @property {(arr: any[]) => any[]} shuffle  in-place Fisher–Yates; returns arr
 * @property {() => number} state      current 32-bit state (for tests and save/restore)
 */

/**
 * Create a mulberry32 generator.
 * @param {number} seed any number; used as an unsigned 32-bit integer
 * @returns {Rng}
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return {
    next,
    int,
    chance: (p) => next() < p,
    pick: (arr) => arr[int(arr.length)],
    weighted: (pairs) => {
      let total = 0;
      for (let i = 0; i < pairs.length; i++) total += pairs[i][1];
      let u = int(total);
      for (let i = 0; i < pairs.length; i++) {
        u -= pairs[i][1];
        if (u < 0) return pairs[i][0];
      }
      return pairs[pairs.length - 1][0];
    },
    shuffle: (arr) => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = int(i + 1);
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
      }
      return arr;
    },
    state: () => a >>> 0,
  };
}

/**
 * FNV-1a hash of a string to an unsigned 32-bit integer (seeds from ids, track signatures).
 * @param {string} str
 * @returns {number}
 */
export function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
    const hi = str.charCodeAt(i) >>> 8;
    if (hi) {
      h ^= hi;
      h = Math.imul(h, 0x01000193);
    }
  }
  return h >>> 0;
}

/**
 * Mix two 32-bit integers into one (for deriving independent sub-seeds, e.g. track seed vs race seed).
 * @param {number} a
 * @param {number} b
 * @returns {number} unsigned 32-bit
 */
export function mixSeed(a, b) {
  let h = (a >>> 0) ^ Math.imul((b >>> 0) + 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return (h ^ (h >>> 15)) >>> 0;
}
