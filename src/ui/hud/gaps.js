// Voltline HUD — live time gaps (03-competitive.md §8.3, §9.2). Pure: no DOM, no Math.random, Node-importable.
//
// For every car the tracker records the sim time at which its progress `p` crossed each multiple of 10 m, in a
// ring of 256 marks. The gap from car A to a car B ahead of it is "now − the time B was where A is now", read
// by linear interpolation between B's two neighbouring marks. Official margins (results, photo finish) are the
// sim's interpolated checkpoint times, never this estimate.
//
//   import * as gaps from './gaps.js';
//   const g = gaps.create();   g.update(snapshot);   g.between(aIndex, bIndex);

/** Distance between two marks, metres. */
export const GAP_MARK_M = 10;
/** Marks kept per car. */
export const GAP_RING = 256;

const MASK = GAP_RING - 1;

function carTrack() {
  return {
    t: new Float64Array(GAP_RING),      // crossing time of mark k at index k & MASK
    k: new Int32Array(GAP_RING).fill(-2147483648),
    last: -2147483648,                  // highest mark crossed
    p: 0, time: 0, v: 0, seen: false, warp: 0,
  };
}

/**
 * Create a gap tracker.
 * @returns {{
 *   update: (snapshot: object) => void,
 *   between: (a: number, b: number) => number,
 *   laps: (a: number, b: number) => number,
 *   timeAt: (car: number, p: number) => number,
 *   reset: () => void,
 * }}
 *   update(snapshot): call once per rendered frame (or per tick) with the current snapshot;
 *   between(a, b): seconds by which car index `a` trails car index `b` (negative when `a` is ahead; NaN when
 *     the answer is not known, for example more than a lap apart);
 *   laps(a, b): whole laps by which `a` trails `b` (0 when on the same lap, negative when ahead);
 *   timeAt(car, p): sim time at which that car was at progress `p` (NaN if not recorded)
 */
export function create() {
  let cars = [];
  let now = 0;
  let L = 0;

  function reset() {
    cars = [];
    now = 0;
  }

  function update(snapshot) {
    const list = snapshot.cars;
    now = snapshot.time;
    L = snapshot.L;
    while (cars.length < list.length) cars.push(carTrack());
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const r = cars[i];
      const warp = c.warp || 0;
      if (!r.seen || warp !== r.warp || c.p < r.p - 1) {
        // First sight, or the car was re-placed (Overtake Rush traffic): start its history again.
        r.k.fill(-2147483648);
        r.last = Math.floor(c.p / GAP_MARK_M);
        r.seen = true;
        r.warp = warp;
      } else if (c.p > r.p) {
        const kNew = Math.floor(c.p / GAP_MARK_M);
        if (kNew > r.last) {
          const span = c.p - r.p;
          const dt = now - r.time;
          // Never write more than one ring of marks (a fast-forwarded preview can jump far).
          let k = r.last + 1;
          if (kNew - k >= GAP_RING) k = kNew - GAP_RING + 1;
          for (; k <= kNew; k++) {
            const f = (k * GAP_MARK_M - r.p) / span;
            const idx = k & MASK;
            r.t[idx] = r.time + dt * (f < 0 ? 0 : f > 1 ? 1 : f);
            r.k[idx] = k;
          }
          r.last = kNew;
        }
      }
      r.p = c.p;
      r.time = now;
      r.v = c.v;
    }
  }

  function timeAt(car, p) {
    const r = cars[car];
    if (!r || !r.seen) return NaN;
    if (p >= r.p) return p === r.p ? r.time : NaN;
    const k0 = Math.floor(p / GAP_MARK_M);
    const i0 = k0 & MASK;
    if (r.k[i0] !== k0) return NaN;
    const t0 = r.t[i0];
    const p0 = k0 * GAP_MARK_M;
    let t1 = r.time;
    let p1 = r.p;
    const i1 = (k0 + 1) & MASK;
    if (k0 + 1 <= r.last && r.k[i1] === k0 + 1) {
      t1 = r.t[i1];
      p1 = p0 + GAP_MARK_M;
    }
    if (p1 <= p0) return t0;
    return t0 + ((p - p0) / (p1 - p0)) * (t1 - t0);
  }

  function between(a, b) {
    const ra = cars[a];
    const rb = cars[b];
    if (!ra || !rb || !ra.seen || !rb.seen) return NaN;
    if (rb.p < ra.p) {
      const g = between(b, a);
      return -g;
    }
    if (rb.p === ra.p) return 0;
    const t = timeAt(b, ra.p);
    if (t === t) return now - t;
    // No mark yet (the grid, the first metres): distance over the follower's speed, at least 10 m/s.
    if (rb.p - ra.p < GAP_MARK_M * 4 || rb.last - Math.floor(ra.p / GAP_MARK_M) < GAP_RING) {
      const v = ra.v > 10 ? ra.v : 10;
      return (rb.p - ra.p) / v;
    }
    return NaN;
  }

  function laps(a, b) {
    const ra = cars[a];
    const rb = cars[b];
    if (!ra || !rb || !(L > 0)) return 0;
    const d = (rb.p - ra.p) / L;
    return d >= 0 ? Math.floor(d) : -Math.floor(-d);
  }

  return { update, between, laps, timeAt, reset };
}

/**
 * Presentation state of one gap chip (03 §8.3): the value is smoothed at each 5 Hz update
 * (`shown += 0.5·(gap − shown)`) and the trend is measured over the last second.
 * @returns {{ push: (gap: number, key: number) => void, shown: number, trend: number, valid: boolean, key: number }}
 *   push(gap, key): one 5 Hz sample; `key` identifies the other car (a new key restarts the smoothing);
 *   shown: smoothed gap; trend: change of the raw gap per second over the last second (negative = closing)
 */
export function createGapReadout() {
  const hist = new Float64Array(6);     // raw gaps of the last second at 5 Hz, newest last
  let n = 0;
  const o = {
    shown: 0, trend: 0, valid: false, key: -1,
    push(gap, key) {
      if (!(gap === gap)) {
        o.valid = false;
        o.key = key;
        n = 0;
        return;
      }
      if (key !== o.key || !o.valid) {
        o.key = key;
        o.shown = gap;
        o.valid = true;
        n = 0;
      } else {
        o.shown += 0.5 * (gap - o.shown);
      }
      if (n < hist.length) {
        hist[n++] = gap;
      } else {
        for (let i = 1; i < hist.length; i++) hist[i - 1] = hist[i];
        hist[hist.length - 1] = gap;
      }
      o.trend = n >= 2 ? (hist[n - 1] - hist[0]) / ((n - 1) * 0.2) : 0;
    },
  };
  return o;
}
