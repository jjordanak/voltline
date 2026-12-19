// Voltline — the public surface of src/core (01-gameplay.md §15.1, SPEC §5). Everything outside src/core
// imports the simulation, the track functions and the shared numerics from this one file.
//
//   compileTrack, generateTrackDef, poseAt, …       track module (re-exported whole)
//   statsFromEffective, createRace                   01 §15.1 / §15.2
//   race.step / snapshot / drainEvents / result      01 §15.2–15.5
//   limitSpeed, brakeDist, stepLongitudinal          helpers for AI, HUD, render (03 §9.1)
//   referenceRun                                     01 §15.7 (physics regression oracle)
//   SIM_VERSION, GENERATOR_VERSION                   raised when lap times / generated layouts change
//
// 01 §15.6 `recordLap` / `LapTrace` is dropped (SPEC §1: 03 §5 is the only ghost format, src/core/ghost).

export * from './constants.js';
export * from './math.js';
export { mulberry32, hash32, mixSeed } from './prng.js';
export * from './track/index.js';

export {
  STAT_RANGE, statsFromEffective, makeStats, resolveStats, deriveStats, checkStats, statsOutOfRange,
} from './sim/stats.js';
export {
  stepLongitudinal, stepStability, scrubOf, gripState, limitSpeed, limitSpeedRaw, brakeDist, laneGap, turnTable,
} from './sim/physics.js';
export {
  referenceProfile, referenceThrottle, limitTable, tableAt, estimateLap, bestLaneOf,
  REF_BRAKE_FACTOR, REF_VCAP, REF_LOOK_T, REF_LOOK_M,
} from './sim/profile.js';
export { createRace } from './sim/race.js';
export { MODES } from './sim/modes.js';
export { rushPace } from './sim/traffic.js';
export { edgeFactor } from './sim/boost.js';
export { tangible } from './sim/car.js';
export { referenceRun, withoutFeatures, fillPar } from './sim/reference.js';
