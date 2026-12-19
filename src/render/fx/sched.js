// Voltline render — the deterministic clockwork of the effects (04 §1.3, §8.2). Pure: no Three.js, no DOM.
//
// Emission is quantised to slots of 1/120 s of render (= sim) time. How many particles an emitter releases in a
// slot, and every random number of each particle, is a hash of (race seed, car, emitter, slot, ordinal): nothing
// is accumulated between frames, so the same sim moment gives the same particles at any frame rate, and a frame
// drawn after a jump in time can re-create the particles that would still be alive ("prewarm").

/** Emission slots per second of render time (the sim's tick rate). */
export const SLOT_HZ = 120;
/** Seconds of emission that are re-created after a jump in time (covers the longest continuous particle life). */
export const PREWARM_S = 1.1;
/** A step of render time longer than this is a jump (fast-forward, restart, first frame), not a slow frame. */
export const JUMP_S = 0.5;

/**
 * Mix four integers into a 32-bit hash.
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @param {number} d
 * @returns {number} unsigned 32-bit integer
 */
export function hash4(a, b, c, d) {
  let h = (a | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (b | 0), 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h ^ (c | 0), 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h ^ (d | 0), 0x27d4eb2f);
  h ^= h >>> 16;
  h = Math.imul(h, 0x165667b1);
  h ^= h >>> 15;
  return h >>> 0;
}

/**
 * Uniform number in [0, 1) from four integers.
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @param {number} d
 * @returns {number}
 */
export function hash01(a, b, c, d) {
  return hash4(a, b, c, d) / 4294967296;
}

/**
 * How many particles an emitter of `rate` per second releases in one slot: `rate / SLOT_HZ` rounded up or down by
 * a hashed dither, so the long-run mean is exact and no state is carried.
 * @param {number} rate particles per second
 * @param {number} seed race seed
 * @param {number} key car index · 64 + emitter id
 * @param {number} slot slot index (`floor(time · SLOT_HZ)`)
 * @returns {number}
 */
export function slotCount(rate, seed, key, slot) {
  if (!(rate > 0)) return 0;
  const x = rate / SLOT_HZ;
  const n = Math.floor(x);
  return n + (hash01(seed, key, slot, 0x51ed) < x - n ? 1 : 0);
}

/**
 * The slots whose birth time lies in the half-open window (t0, t1].
 * @param {number} t0 window start (exclusive), s
 * @param {number} t1 window end (inclusive), s
 * @param {{first:number, last:number}} out receives the first and last slot index (`last < first` = empty)
 * @returns {{first:number, last:number}} `out`
 */
export function slotRange(t0, t1, out) {
  out.first = Math.floor(t0 * SLOT_HZ + 1e-7) + 1;
  out.last = Math.floor(t1 * SLOT_HZ + 1e-7);
  return out;
}

/**
 * A tiny sequential generator (mulberry32) for the random numbers of one particle. One shared instance is
 * re-seeded per particle, so nothing is allocated while emitting.
 * @returns {{seed: (v: number) => void, next: () => number, range: (a: number, b: number) => number}}
 */
export function createStream() {
  let s = 0;
  const next = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    seed(v) { s = v | 0; },
    next,
    range(a, b) { return a + (b - a) * next(); },
  };
}

/**
 * Classify a step of render time.
 * @param {number|null} last render time of the previous frame (null on the first frame)
 * @param {number} time render time of this frame
 * @returns {'first'|'rewind'|'jump'|'pause'|'run'}
 */
export function stepKind(last, time) {
  if (last === null || last === undefined) return 'first';
  if (time < last - 1e-9) return 'rewind';
  if (time - last > JUMP_S) return 'jump';
  if (time - last < 1e-9) return 'pause';
  return 'run';
}

/**
 * Envelope of a boost burst (04 §8.5): 0 → 1 in 80 ms after `fireAt`, held while boosting, down in 350 ms.
 * Closed-form in render time so a screenshot depends only on the event times.
 * @param {number} time render time
 * @param {boolean} boosting from the current snapshot
 * @param {number} fireAt render time of the last `boostFire` (−Infinity when it was never seen)
 * @param {number} endAt render time of the last `boostEnd` (−Infinity when never seen)
 * @returns {number} 0 … 1
 */
export function boostEnvelope(time, boosting, fireAt, endAt) {
  if (boosting) {
    const up = (time - fireAt) / 0.08;
    return up >= 1 || !(up >= 0) ? 1 : up;
  }
  const since = time - endAt;
  if (!(since >= 0) || since >= 0.35) return 0;
  const peak = Math.min(1, Math.max(0, (endAt - fireAt) / 0.08));
  return peak * (1 - since / 0.35);
}
