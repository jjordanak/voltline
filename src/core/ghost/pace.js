// Voltline — pace ghosts (03-competitive.md §4.3): every Time Attack medal time has a ghost driven by a roster
// driver, generated on the device the first time it is needed. The driver laps headless with noise and mistakes
// off, its skill is nudged until the lap is within 3 % of the medal time, and the trace is then retimed so that
// the ghost crosses the line exactly on the medal time. Obeys 01 §1.2 (it runs the sim and the AI of src/core).
//
//     const face = paceGhostFace('T6', 'gold');                       // who drives it, in which car and level
//     const out = paceGhost({ track, slot: 'T6', classId: 'B', medal: 'gold', medalTime: medals.gold,
//       stats: effectiveStatsFor(face.carOf('B'), face.level) });       // meta supplies medal time and stats
//     out.payload → the same payload a personal best or a link carries; out.ghost / out.trace for the player
// Costs one to four headless sessions of an out-lap and two timed laps (about 0.1–1 s on a desktop): cache it.

import { ROSTER, RIVAL_IDS, getDriver, leaguePool } from '../ai/roster.js';
import { FIELD_CARS } from '../ai/field.js';
import { driversForRace } from '../ai/refrun.js';
import { SKILL_MIN, SKILL_MAX } from '../ai/constants.js';
import { createRace } from '../sim/race.js';
import { resolveStats } from '../sim/stats.js';
import { DT } from '../constants.js';
import { buildGhost, encode } from './codec.js';
import { createRecorder, retimeTrace } from './recorder.js';

/** Medals in rising order, with the upgrade level of the ghost's car and the first skill guess (4.3). */
export const PACE_MEDALS = Object.freeze({
  bronze: Object.freeze({ level: 0, skill: 0.47 }),
  silver: Object.freeze({ level: 0, skill: 0.79 }),
  gold: Object.freeze({ level: 3, skill: 1.0 }),
  volt: Object.freeze({ level: 6, skill: 1.1 }),
});
/** Largest retime a pace ghost may get; beyond it the driver's skill is adjusted and the lap driven again. */
export const PACE_RETIME_MAX = 0.03;
export const PACE_TRIES = 4;

const HOME_LEAGUE = { T1: 1, T2: 1, T3: 2, T4: 2, T5: 3, T6: 3, T7: 4, T8: 4, T9: 5, T10: 5, T11: 6 };
const LEAGUE_RIVAL = ['', 'pip', 'roxy', 'jun', 'sable', 'freya', 'cas'];

/**
 * Who drives the pace ghost of a medal on a layout (4.3): bronze the lowest-rated regular of the layout's home
 * league pool, silver the highest-rated one, gold the league's rival, volt the Champion. In league 6 the Champion
 * is the volt ghost, so gold is the best regular and silver the next. Reserve layouts and generated tracks use
 * league 3's faces.
 * @param {string|null} slot 'T1' … 'T11' (a reverse or mirror suffix is ignored); anything else = league 3
 * @param {'bronze'|'silver'|'gold'|'volt'} medal
 * @returns {{ medal: string, league: number, driverId: string, name: string, hue: number, level: number,
 *   skill: number, carOf: (classId: string) => string }|null} `carOf(classId)` is the class reference car
 */
export function paceGhostFace(slot, medal) {
  const spec = PACE_MEDALS[medal];
  if (!spec) return null;
  const m = /^(T\d+)/.exec(String(slot || ''));
  const league = (m && HOME_LEAGUE[m[1]]) || 3;
  const regulars = leaguePool(league).filter((d) => RIVAL_IDS.indexOf(d.id) < 0);
  const last = regulars.length - 1;
  let driver;
  if (medal === 'volt') driver = getDriver('cas');
  else if (medal === 'bronze') driver = regulars[0];
  else if (league === 6) driver = medal === 'gold' ? regulars[last] : regulars[last > 0 ? last - 1 : 0];
  else driver = medal === 'gold' ? getDriver(LEAGUE_RIVAL[league]) : regulars[last];
  if (!driver) driver = ROSTER[0];
  return {
    medal, league, driverId: driver.id, name: driver.name, hue: driver.hue, level: spec.level, skill: spec.skill,
    carOf: (classId) => (FIELD_CARS[classId] || FIELD_CARS.C)[0],
  };
}

function driveSession(track, stats, driverId, skill, seed) {
  const race = createRace({
    mode: 'TA', track, laps: 2, seed,
    cars: [{ id: 'pace', driver: `ai:${driverId}`, stats, gridSlot: 0, ai: { skill } }], rules: { countdown: 0 },
  });
  const set = driversForRace(race, { seed, overrides: { noise: false, mistakes: false } });
  const rec = createRecorder(race.track, { car: 0 });
  const maxTicks = Math.ceil(900 / DT);
  let tail = 0;
  for (let i = 0; i < maxTicks; i++) {
    race.step(set.inputs(race.snapshot()));
    rec.push(race.snapshot(), race.drainEvents());
    if (race.state === 'DONE' && ++tail > 30) break;
  }
  rec.flush();
  return rec.best;
}

/**
 * Generate the pace ghost of one medal (4.3).
 * @param {object} o
 * @param {object} o.track compiled Track
 * @param {number} o.medalTime the medal's lap time, seconds (meta's `medalTimes(slot, classId)[medal]`)
 * @param {object} o.stats EffectiveStats or CarStats of the class reference car at the medal's level
 * @param {'bronze'|'silver'|'gold'|'volt'} o.medal
 * @param {string} [o.slot] layout slot ('T6', 'T10R'): picks the face; default league 3's
 * @param {string} [o.classId] 'C' | 'B' | 'A' | 'S' (default 'C'): the car written into the ghost
 * @param {string} [o.driverId] overrides the face
 * @param {number} [o.skill] overrides the first skill guess
 * @param {string} [o.dayKey] date stored in the ghost
 * @param {number} [o.seed] race seed (default 1)
 * @returns {{ ok: true, payload: string, id: string, ghost: object, trace: object, face: object, skill: number,
 *   drivenLap: number, retime: number, tries: number, lapMs: number }
 *   | { ok: false, reason: 'bad_input'|'no_lap'|'encode', detail: string|null }}
 *   drivenLap: the lap the driver actually drove; retime: medalTime / drivenLap (within ±3 % unless the skill
 *   range ran out); `ghost.name` is the driver's name, `ghost.sender` 0
 */
export function paceGhost(o) {
  const face = o && paceGhostFace(o.slot || null, o.medal);
  if (!face || !o.track || !(o.medalTime > 0) || !o.stats) return { ok: false, reason: 'bad_input', detail: null };
  const stats = resolveStats(o.stats);
  const driverId = o.driverId || face.driverId;
  const seed = o.seed === undefined ? 1 : o.seed;
  let skill = typeof o.skill === 'number' ? o.skill : face.skill;
  let best = null;
  let tries = 0;
  for (; tries < PACE_TRIES;) {
    tries++;
    const lap = driveSession(o.track, stats, driverId, skill, seed);
    if (lap) {
      const c = o.medalTime / lap.lapTime;
      const off = c > 1 ? c - 1 : 1 - c;
      if (!best || off < best.off) best = { lap, c, off, skill };
      if (off <= PACE_RETIME_MAX) break;
      // 0.14 of lap time per unit of skill (02's pace contract): a ghost that is too slow (c < 1) needs more.
      let next = skill + (1 - c) / 0.14;
      if (next < SKILL_MIN) next = SKILL_MIN; else if (next > SKILL_MAX) next = SKILL_MAX;
      if (next === skill) break;
      skill = next;
    } else if (skill > SKILL_MIN) {
      skill = skill - 0.1 < SKILL_MIN ? SKILL_MIN : skill - 0.1;      // no clean lap: a calmer driver
    } else break;
  }
  if (!best) return { ok: false, reason: 'no_lap', detail: 'the driver completed no valid lap' };
  const re = retimeTrace(o.track, best.lap.trace, o.medalTime);
  if (!re.ok) return { ok: false, reason: 'no_lap', detail: re.why };
  const driver = getDriver(driverId);
  const ghost = buildGhost(re.trace, {
    track: o.track, carId: face.carOf(o.classId || 'C'), levels: face.level, tune: { gear: 0, magnet: 0 },
    dayKey: o.dayKey, sender: 0, name: driver ? driver.name : face.name, round: 0,
  });
  const enc = encode(ghost);
  if (!enc.ok) return { ok: false, reason: 'encode', detail: enc.detail };
  return {
    ok: true, payload: enc.payload, id: enc.id, ghost, trace: re.trace, face: { ...face, driverId }, skill: best.skill,
    drivenLap: best.lap.lapTime, retime: best.c, tries, lapMs: re.trace.lapMs,
  };
}
