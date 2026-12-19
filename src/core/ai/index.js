// Voltline — public surface of the AI domain (03-competitive.md §9.2, SPEC §5).
//
//   createDriver(spec) → { update(snapshot, carIndex) → CarInput }     any AI, REF or traffic car
//   driversForRace(race, opts) → { drivers, inputs(snapshot) }         one driver per non-human car of a race
//   buildField(context) → [{ driverId, skill, carId, gridSlot, … }]    career, daily, versus fields
//   paceSolve(track, stats, persona, skill) → { rho, … }               1.6.2 (model form, SPEC §2)
//   refRun(config) → { parTime, parLap, edgeTime, edgeScore, rushCount }
//   flyingLap, paceSolveSim, runHeadless                               headless helpers for tools and tests
//   ROSTER, getDriver, leaguePool, skillParams, SKILL_TIERS, …         data

export * from './constants.js';
export {
  ROSTER, RIVAL_IDS, MISTAKE_TYPES, MISTAKE_PROFILES, NEUTRAL_PERSONA, REF_PERSONA, TRAFFIC_PERSONA, getDriver,
  leaguePool, skillParams, mistakeChance,
} from './roster.js';
export { trackBrain, lanePlan } from './trackbrain.js';
export { buildProfiles, laneLapTime } from './profile.js';
export { paceSolve, paceFactor, modelLap, clearPaceCache, PACE_CAL } from './pace.js';
export { createDriver } from './driver.js';
export { buildField, rivalEvents, assistStrength, FIELD_CARS } from './field.js';
export { driversForRace, runHeadless, flyingLap, paceSolveSim, refRun, refLap } from './refrun.js';
