// Voltline render — quality tiers, the 9-step ladder and the frame-time governor.
// 04 §12 was never written (SPEC §0 table); this file is its replacement. Pure: no DOM, no Three.js, Node-testable.
//
// Ladder: 3 tiers (high / med / low) × 3 render scales (1.0, 0.85, 0.7) = 9 steps, best first.
// `auto` lets the governor walk the ladder from measured frame intervals; a manual tier pins the tier at scale 1.

/** Feature set of each tier (04 §4.4, §4.5, §7.5; MSAA and DPR caps decided here). */
export const TIERS = Object.freeze({
  high: Object.freeze({
    name: 'high', dprCap: 2.0, msaa: 4, bloomLevels: 5, upTaps: 8, bloomQuarter: false, tiltTaps: 8, radial: true,
    reflections: true, reflTaps: 4, envSize: 128, roadCars: 8, propFraction: 1.0,
  }),
  med: Object.freeze({
    name: 'med', dprCap: 1.5, msaa: 2, bloomLevels: 4, upTaps: 4, bloomQuarter: false, tiltTaps: 5, radial: true,
    reflections: true, reflTaps: 1, envSize: 128, roadCars: 8, propFraction: 0.6,
  }),
  low: Object.freeze({
    name: 'low', dprCap: 1.25, msaa: 0, bloomLevels: 3, upTaps: 4, bloomQuarter: true, tiltTaps: 0, radial: false,
    reflections: false, reflTaps: 0, envSize: 64, roadCars: 3, propFraction: 0.3,
  }),
});

/** Render scales tried inside a tier, best first. */
export const SCALES = Object.freeze([1.0, 0.85, 0.7]);

/** The 9 steps, best first: `{ index, tier, scale }`. */
export const LADDER = Object.freeze(['high', 'med', 'low'].flatMap((tier, t) => SCALES.map((scale, k) => Object.freeze({
  index: t * SCALES.length + k, tier, scale,
}))));

/** Governor thresholds (milliseconds unless noted). */
export const GOVERNOR = Object.freeze({
  WINDOW: 90, // frames per decision window (1.5 s at 60 fps)
  WARMUP: 30, // frames ignored after any change (shader compiles, target reallocation)
  DISCARD_MS: 250, // intervals above this are pauses (tab switch, GC), not load …
  STALL_FRAMES: 5, // … unless this many arrive in a row: then the device is simply that slow (drop two steps)
  SLOW_MS: 20.5, // a frame slower than this missed the 60 Hz beat
  DOWN_MEAN: 19.5, // step down when the window mean exceeds this …
  DOWN_SLOW: 0.25, // … or when this fraction of its frames were slow
  DOWN_TWO: 30, // mean above this: drop two steps at once
  UP_MEAN: 17.4, // step up only when the mean is at the display beat …
  UP_SLOW: 0.03, // … with almost no slow frames …
  UP_WINDOWS: 4, // … for this many consecutive windows (6 s)
  BAN_S: 30, // a step that had to be left again is not retried for this long, doubling each time …
  BAN_MAX_S: 240, // … up to this
  REGRET_S: 8, // a step-down within this many seconds of a step-up counts as "had to be left again"
  RESUME_MS: 2000, // a gap this long means the race was not being drawn (menu, garage, hidden tab): not sampled
  // Display cap (R2-RENDER-05): a 30 Hz-capped requestAnimationFrame (iOS Low Power Mode, battery savers) delivers
  // 33.3 ms however light the frame is. A window locked to a beat of 2+ display frames is tested before it is
  // believed: the step-down it causes is checked, then the bottom of the ladder is tried; if neither shortens the
  // interval, the beat is the display's cap — the first step is restored and every rule is judged against the cap.
  BEAT_MS: 1000 / 60, // vsync quantum the window means are snapped to
  BEAT_LOCK: 0.08, // a window mean within this fraction of a 2+ beat multiple is "beat-locked"
  HELPED: 0.88, // a step-down helped when the next window's mean is below this × the mean that caused it
  CAP_DOWN: 1.17, // with a learnt cap: step down above cap × this (19.5 / 16.7) …
  CAP_SLOW: 1.23, // … a frame slower than cap × this is slow (20.5 / 16.7) …
  CAP_UP: 1.044, // … and step up below cap × this (17.4 / 16.7)
  CAP_LIFT: 0.75, // a window mean below cap × this means the cap is gone (low-power mode turned off)
});

/**
 * The display beat a window mean is locked to, or 0 when it is not locked to a beat of at least two display
 * frames (only such a window can be a frame cap: a 60 Hz beat is the target itself).
 * @param {number} meanMs window mean interval, ms
 * @returns {number} the beat (a multiple of `GOVERNOR.BEAT_MS`), or 0
 */
export function lockedBeat(meanMs) {
  const B = GOVERNOR.BEAT_MS;
  const k = Math.round(meanMs / B);
  if (k < 2) return 0;
  const beat = k * B;
  return Math.abs(meanMs - beat) <= GOVERNOR.BEAT_LOCK * beat ? beat : 0;
}

/**
 * The interval the governor should be fed for one rendered frame, or −1 to feed nothing. The renderer measures
 * its own interval between `frame()` calls; the app's `realDt` is clamped to 250 ms (so it never shows a stall)
 * and is one display beat even when the app draws only every 4th beat (pause) or every 2nd (menu backdrop).
 * @param {number} measuredMs the renderer's own interval since the previous `frame()`, ms (unclamped)
 * @param {number} realDtMs the caller's real frame interval, ms (0 when the caller gave none)
 * @param {boolean} idle the caller marked the frame as a paused / throttled redraw
 * @returns {number} ms to feed `governor.sample`, or −1
 */
export function governorInterval(measuredMs, realDtMs, idle) {
  if (idle || !(measuredMs > 0) || measuredMs > GOVERNOR.RESUME_MS) return -1;
  // Fewer frames on purpose: the caller's beat is short but frames arrive several beats apart. Not load.
  if (realDtMs > 0 && realDtMs < GOVERNOR.DISCARD_MS - 10 && measuredMs > 1.5 * realDtMs + 4) return -1;
  return measuredMs;
}

/**
 * Ladder index of a tier at render scale 1.
 * @param {'high'|'med'|'low'} tier
 * @returns {number}
 */
export function stepOfTier(tier) {
  const i = ['high', 'med', 'low'].indexOf(tier);
  return (i < 0 ? 1 : i) * SCALES.length;
}

/**
 * A reasonable first step for `auto`, from what the page can know before a frame is drawn.
 * @param {{mobile?: boolean, cores?: number, memoryGb?: number, software?: boolean, dpr?: number}} hint
 * @returns {number} ladder index
 */
export function initialStep(hint = {}) {
  if (hint.software) return LADDER.length - 1;
  const cores = hint.cores || 4;
  const mem = hint.memoryGb || 4;
  if (hint.mobile) {
    if (cores <= 4 || mem <= 2) return stepOfTier('low');
    if (cores >= 8 && mem >= 6) return stepOfTier('med');
    return stepOfTier('med') + 1;
  }
  return cores >= 8 ? stepOfTier('high') : stepOfTier('med');
}

/**
 * The frame-time governor. Feed it every real frame interval; it answers with a new ladder index when the
 * quality should change, otherwise null. Deterministic: the only clock is the sum of the intervals fed in.
 * @param {{step?: number, min?: number, max?: number, enabled?: boolean}} [opts] `min` / `max` clamp the range of
 *   ladder indices the governor may use (e.g. the LDR fallback pins `min` to the low tier)
 * @returns {object} `{ step, capMs, sample(dtMs), set(step), setEnabled(on), setRange(min, max), reset(), stats }`
 */
export function createGovernor(opts = {}) {
  const G = GOVERNOR;
  let min = opts.min === undefined ? 0 : opts.min;
  let max = opts.max === undefined ? LADDER.length - 1 : opts.max;
  let step = Math.min(max, Math.max(min, opts.step === undefined ? stepOfTier('med') : opts.step));
  let enabled = opts.enabled !== false;
  let warm = G.WARMUP;
  let count = 0;
  let sum = 0;
  let slow = 0;
  let goodWindows = 0;
  let stalled = 0;
  let clock = 0; // seconds of sampled time
  let lastUpAt = -1e9;
  // Display cap (R2-RENDER-05): `capMs` > 0 once a beat proved to be the display's limit; `check` is the pending
  // test of a step-down from a beat-locked window (phase 1: the step taken; phase 2: the bottom of the ladder).
  let capMs = 0;
  let check = null;
  const banUntil = new Float64Array(LADDER.length);
  const banLen = new Float64Array(LADDER.length).fill(G.BAN_S);
  const stats = { mean: 0, slow: 0, windows: 0, changes: 0, capMs: 0 };

  const resetWindow = () => { count = 0; sum = 0; slow = 0; };
  const change = (next) => {
    step = next;
    warm = G.WARMUP;
    goodWindows = 0;
    resetWindow();
    stats.changes++;
    return step;
  };

  return {
    /** Current ladder index. */
    get step() { return step; },
    /** Whether the governor is allowed to change the step. */
    get enabled() { return enabled; },
    stats,

    /**
     * Feed one frame interval.
     * @param {number} dtMs milliseconds since the previous rendered frame
     * @returns {number|null} the new ladder index when it changed
     */
    sample(dtMs) {
      if (!(dtMs > 0)) return null;
      if (dtMs > G.DISCARD_MS) {
        if (++stalled >= G.STALL_FRAMES && enabled && step < max) {
          stalled = 0;
          clock += G.STALL_FRAMES * G.DISCARD_MS / 1000;
          return change(Math.min(max, step + 2));
        }
        return null;
      }
      stalled = 0;
      clock += dtMs / 1000;
      if (warm > 0) { warm--; return null; }
      count++;
      sum += dtMs;
      if (dtMs > (capMs > 0 ? capMs * G.CAP_SLOW : G.SLOW_MS)) slow++;
      if (count < G.WINDOW) return null;
      const mean = sum / count;
      const slowFrac = slow / count;
      stats.mean = mean;
      stats.slow = slowFrac;
      stats.windows++;
      resetWindow();
      if (!enabled) { check = null; return null; }
      if (check) {
        // The window after a step-down from a beat-locked window: did the lighter step shorten the interval?
        const c = check;
        if (mean < G.HELPED * c.mean) {
          check = null; // it did: real load, carry on as usual
        } else if (c.phase === 1 && step < max) {
          c.phase = 2; // not that step: try the bottom of the ladder once
          const next = change(max);
          check = c;
          return next;
        } else {
          // Not even the bottom: the beat is the display's cap. Restore the step it left and judge against the cap.
          check = null;
          capMs = Math.max(G.BEAT_MS, c.mean);
          stats.capMs = capMs;
          return change(c.from);
        }
      }
      if (capMs > 0 && mean < G.CAP_LIFT * capMs) { capMs = 0; stats.capMs = 0; } // the cap went away
      const downMean = capMs > 0 ? capMs * G.CAP_DOWN : G.DOWN_MEAN;
      const upMean = capMs > 0 ? capMs * G.CAP_UP : G.UP_MEAN;
      if ((mean > downMean || slowFrac > G.DOWN_SLOW) && step < max) {
        if (clock - lastUpAt < G.REGRET_S) {
          // The step we just tried was too much: do not retry it for a while, longer each time.
          banUntil[step] = clock + banLen[step];
          banLen[step] = Math.min(G.BAN_MAX_S, banLen[step] * 2);
        }
        const from = step;
        const next = change(Math.min(max, step + (mean > (capMs > 0 ? 1.8 * capMs : G.DOWN_TWO) ? 2 : 1)));
        // A window locked to a 2+ frame beat may be a display cap rather than load: check the step-down.
        if (capMs === 0 && lockedBeat(mean) > 0) check = { from, mean, phase: 1 };
        return next;
      }
      if (mean < upMean && slowFrac < G.UP_SLOW) goodWindows++;
      else goodWindows = 0;
      if (goodWindows >= G.UP_WINDOWS && step > min && clock >= banUntil[step - 1]) {
        lastUpAt = clock;
        return change(step - 1);
      }
      return null;
    },

    /**
     * Jump to a ladder index (manual quality, restore from a saved value).
     * @param {number} next
     * @returns {number} the clamped index
     */
    set(next) {
      const s = Math.min(max, Math.max(min, next | 0));
      check = null;
      if (s !== step) change(s);
      return step;
    },

    /** The learnt display cap (ms per frame), or 0 when none was found. */
    get capMs() { return capMs; },

    /**
     * Allow or forbid automatic changes (`setQuality('auto')` vs a manual tier).
     * @param {boolean} on
     */
    setEnabled(on) {
      enabled = !!on;
      goodWindows = 0;
      resetWindow();
    },

    /**
     * Limit the usable ladder range (e.g. LDR fallback: low tier only; Versus: no better than medium).
     * @param {number} lo best allowed index
     * @param {number} hi worst allowed index
     * @returns {number} the (possibly clamped) current index
     */
    setRange(lo, hi) {
      min = Math.max(0, lo);
      max = Math.min(LADDER.length - 1, hi);
      if (check && (check.from < min || check.from > max)) check = null;
      if (step < min || step > max) change(Math.min(max, Math.max(min, step)));
      return step;
    },

    /** Forget the current window (after a resize, a context restore or a pause). */
    reset() {
      warm = G.WARMUP;
      goodWindows = 0;
      resetWindow();
    },
  };
}
