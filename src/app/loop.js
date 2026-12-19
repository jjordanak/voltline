// Voltline app — the frame loop (01-gameplay.md §1.1): a fixed 1/120 s simulation step driven by real time, at most
// MAX_STEPS_PER_FRAME steps per rendered frame (owed time beyond that is discarded: the game slows down, it never
// spirals), and the leftover fraction handed to the renderer as the interpolation factor.
//
//   const loop = createLoop({ dt: DT, canStep: () => raceIsLive, step: () => session.tick(), frame: (alpha, realDt) => … });
//   loop.start();                      requestAnimationFrame driven
//   loop.advance(seconds)              headless fast-forward: whole steps, no rendering (debug, ?shot=1)
//
// No DOM access besides the injected requestAnimationFrame, so the loop runs under `node --test` with a fake clock.

/** 01 §1.1: never more than this many sim steps per rendered frame. */
export const MAX_STEPS_PER_FRAME = 6;
/** Real time credited to one frame at most, seconds (a tab that slept does not owe the sim a second of steps). */
export const MAX_FRAME_DT = 0.25;

/**
 * Create the fixed-step loop.
 * @param {object} o
 * @param {number} o.dt the fixed sim step in seconds (core DT = 1/120)
 * @param {() => void} o.step run exactly one sim tick
 * @param {(alpha: number, realDt: number) => void} o.frame render one frame; `alpha` in [0, 1) is the fraction of
 *   a step the sim is behind real time, `realDt` the real seconds since the previous frame
 * @param {() => boolean} [o.canStep] false while sim time must stand still (paused, hidden, nothing loaded)
 * @param {(cb: (t: number) => void) => number} [o.raf] default requestAnimationFrame
 * @param {(handle: number) => void} [o.caf] default cancelAnimationFrame
 * @param {number} [o.maxSteps] default MAX_STEPS_PER_FRAME
 * @returns {{ start: () => void, stop: () => void, running: () => boolean, tick: (timeMs: number) => void,
 *   advance: (seconds: number) => number, resetClock: () => void,
 *   stats: { frames: number, steps: number, dropped: number, lastSteps: number, alpha: number } }}
 */
export function createLoop(o) {
  const dt = o.dt;
  const step = o.step;
  const frame = o.frame;
  const canStep = o.canStep || (() => true);
  const maxSteps = o.maxSteps || MAX_STEPS_PER_FRAME;
  const raf = o.raf || ((cb) => requestAnimationFrame(cb));
  const caf = o.caf || ((h) => cancelAnimationFrame(h));
  const stats = { frames: 0, steps: 0, dropped: 0, lastSteps: 0, alpha: 0 };
  let handle = 0;
  let on = false;
  let last = -1;
  let acc = 0;

  /**
   * One rendered frame at real time `timeMs` (what requestAnimationFrame passes).
   * @param {number} timeMs
   * @returns {void}
   */
  function tick(timeMs) {
    let realDt = last < 0 ? 0 : (timeMs - last) / 1000;
    last = timeMs;
    if (!(realDt > 0)) realDt = 0;
    if (realDt > MAX_FRAME_DT) realDt = MAX_FRAME_DT;
    let n = 0;
    if (canStep()) {
      acc += realDt;
      while (acc >= dt && n < maxSteps) {
        step();
        acc -= dt;
        n++;
        if (!canStep()) { acc = 0; break; }
      }
      if (acc >= dt) {
        // More time is owed than six steps cover: throw the whole steps away, keep the sub-step fraction.
        const whole = Math.floor(acc / dt);
        stats.dropped += whole;
        acc -= whole * dt;
      }
    }
    stats.frames++;
    stats.steps += n;
    stats.lastSteps = n;
    stats.alpha = acc / dt;
    frame(stats.alpha < 1 ? stats.alpha : 0, realDt);
  }

  function onFrame(t) {
    if (!on) return;
    handle = raf(onFrame);
    tick(t);
  }

  return {
    start() {
      if (on) return;
      on = true;
      last = -1;
      handle = raf(onFrame);
    },
    stop() {
      on = false;
      if (handle) caf(handle);
      handle = 0;
    },
    running: () => on,
    tick,
    /**
     * Run whole sim steps without rendering (fast-forward). Ignores `canStep`.
     * @param {number} seconds sim time to cover
     * @returns {number} steps run
     */
    advance(seconds) {
      const n = Math.max(0, Math.round(seconds / dt));
      for (let i = 0; i < n; i++) step();
      stats.steps += n;
      acc = 0;
      return n;
    },
    /** Forget the last frame time (after a pause or a hidden tab) so the next frame owes nothing. */
    resetClock() {
      last = -1;
      acc = 0;
    },
    stats,
  };
}
