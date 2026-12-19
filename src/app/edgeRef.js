// Voltline — the Edge Run reference score: the median score of several runs of the REF driver (the AI at skill 1.00,
// the Edge Run ρ* 1.06, neutral persona) with its noise and mistake model ON, one fixed seed per run.
//
// The mistake-free REF never breaks its ×5 chain, so tiers taken as fractions of its score made every slip a lost tier
// (R1-META-04). The median of a REF who makes human mistakes is what a REF-level player usually scores; the tier
// factors (02 §1.3, 0.50 / 0.72 / 0.92) apply to that. One implementation serves both users:
//   tools/ref-laps.mjs        career Edge Run events (41 runs, written into src/meta/data/ref.generated.js)
//   src/app/plansModes.js     the Daily Challenge's Edge Run (DAILY_EDGE_RUNS runs, computed on the device, R2-APP-03)
// No DOM, no Three.js: runs in Node and in the browser. Deterministic: the same inputs give the same score everywhere.

import { createRace } from '../core/index.js';
import { driversForRace, NEUTRAL_PERSONA, EDGE_REF_RHO_STAR } from '../core/ai/index.js';

/** Race rules of an Edge Run REF run unless the caller gives others (the career's race rules). */
export const EDGE_REF_RULES = Object.freeze({ stabDrainScale: 1.0, deslotTime: 1.8, startCu: 25 });
/** Sim seconds a run may go past its duration before it is stopped (a run always ends at its duration). */
const OVERRUN_S = 60;

/**
 * One Edge Run of the REF driver with its noise and mistake model on.
 * @param {{ track: object, duration: number, stats: object, seed: number, rules?: object }} o track: compiled Track;
 *   duration: seconds; stats: CarStats or EffectiveStats of the car; rules: RaceConfig rules (default EDGE_REF_RULES)
 * @returns {{ score: number, deslots: number }}
 */
export function edgeRefRun(o) {
  const race = createRace({
    mode: 'EDGE', track: o.track, duration: o.duration, seed: o.seed >>> 0,
    cars: [{ id: 'ref', driver: 'human:0', stats: o.stats, gridSlot: 0 }],
    rules: { ...(o.rules || EDGE_REF_RULES) },
  });
  const set = driversForRace(race, {
    human: () => ({ kind: 'ai', driverId: 'ref', skill: 1.0, persona: NEUTRAL_PERSONA, rho: EDGE_REF_RHO_STAR, variant: 'edge' }),
  });
  const maxTicks = Math.ceil((o.duration + OVERRUN_S) * 120);
  for (let t = 0; race.state !== 'DONE' && t < maxTicks; t++) {
    race.step(set.inputs(race.snapshot()));
    race.drainEvents();
  }
  const res = race.result(0);
  return { score: res.edgeScore, deslots: res.deslots };
}

/**
 * The median of a list of scores (for an even count, the lower of the two middle values).
 * @param {number[]} scores
 * @returns {number} 0 for an empty list
 */
export function medianScore(scores) {
  if (!scores.length) return 0;
  const sorted = scores.slice().sort((a, b) => a - b);
  return sorted[(sorted.length - 1) >> 1];
}

/**
 * An Edge Run reference score computed one run at a time, so a page can spread the work over several frames.
 * @param {{ track: object, duration: number, stats: object, runs: number, seedOf: (k: number) => number,
 *   rules?: object }} o runs: how many runs (odd: the median is one run); seedOf(k): the seed of run k = 1 … runs
 * @returns {{ step: () => boolean, finish: () => object, readonly done: boolean, readonly count: number,
 *   result: () => { score: number, scores: number[], deslots: number }|null }} step() runs the next run and returns
 *   true once all are done; finish() runs the rest and returns the result
 */
export function createEdgeRefJob(o) {
  const runs = Math.max(1, Math.floor(o.runs));
  const scores = [];
  let deslots = 0;
  const job = {
    step() {
      if (scores.length >= runs) return true;
      const k = scores.length + 1;
      const r = edgeRefRun({ track: o.track, duration: o.duration, stats: o.stats, seed: o.seedOf(k), rules: o.rules });
      scores.push(r.score);
      deslots += r.deslots;
      return scores.length >= runs;
    },
    finish() {
      while (!job.step()) { /* the remaining runs */ }
      return job.result();
    },
    get done() { return scores.length >= runs; },
    get count() { return scores.length; },
    result() { return scores.length >= runs ? { score: medianScore(scores), scores: scores.slice(), deslots } : null; },
  };
  return job;
}

/**
 * The Edge Run reference score: the median of `runs` REF runs with noise and mistakes on.
 * @param {{ track: object, duration: number, stats: object, runs: number, seedOf: (k: number) => number,
 *   rules?: object }} o see createEdgeRefJob
 * @returns {{ score: number, scores: number[], deslots: number }} score: the median, not rounded
 */
export function edgeRefScore(o) {
  return createEdgeRefJob(o).finish();
}
