// Shared helpers for the meta-daily test suites (not a test file: the name does not match *.test.mjs).
import * as M from '../../src/meta/index.js';
import { TODAY, saveWith, nextId } from './helpers.mjs';

export const HOOKS = { today: TODAY };
export const REF = { parLap: 30, parTime: 93, edgeScore: 10000, rushCount: 40 };
export const addDays = (day, n) => new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + n)).toISOString().slice(0, 10);
export const withCoins = (s, n) => { const c = M.clone(s); c.wallet.coins += n; c.wallet.earned += n; return c; };
/** A save with missions, Daily Challenge and streak unlocked (L1E1..L1E3 finished), rolled to `day`. */
export const dailySave = (day = TODAY, stars = { L1E1: 1, L1E2: 1, L1E3: 1 }) => M.rollDay(saveWith(stars), day, { hooks: false }).save;
/** Commit with every hook on. */
export const play = (save, result, day = TODAY, extra = {}) => M.commitResult(save, result, { today: day, extra });

/** A finished Daily Challenge run for `day`; `tier` picks a result worth that tier against REF. */
export function dailyRun(day, tier = 0, over = {}) {
  const spec = M.dailySpec(day);
  const race = spec.mode === 'RACE' || spec.mode === 'ELIM';
  const lap = [33, 32, 31.2, 29.9][tier];                    // R2-META-04: TA 1.08 / 1.05 / 1.03 x 30 s
  const byMode = {
    TA: { lapTimes: [lap + 1, lap, lap + 0.4], bestLap: lap },
    RACE: { position: [6, 4, 2, 1][tier] }, ELIM: { position: [6, 4, 2, 1][tier] },
    EDGE: { edgeScore: [4990, 5000, 7200, 9200][tier] }, RUSH: { overtakes: [21, 32, 36, 40][tier] }, // 0.80 / 0.90 / 1.00 x 40
  }[spec.mode];
  return {
    resultId: nextId('d'), context: `daily:${day}`, mode: spec.mode, trackId: `gen:${spec.trackSeed}`, classId: spec.classId,
    carId: spec.carId, finished: true, fieldSize: race ? 6 : 1, gridPos: race ? 6 : 1, position: 1,
    positionAtLapEnd: race ? [6, 5, 4] : [1, 1, 1], totalTime: 90, lapTimes: [31, 31, 31], bestLap: 31, marginToNext: race ? -4 : 0,
    fastestLapOfRace: false, deslots: 1, nearSaves: 0, maxDeslotSpeedFrac: 0.4, edgeTime: 4, longestEdgeChain: 1, edgeScore: 0,
    overtakes: 0, boostOvertakes: 0, draftOvertakes: 0, timesPassed: 0, boostsFired: 0, draftTime: 0, laneChanges: 2,
    laneTime: [30, 30, 30], hitsGiven: 1, hitsTaken: 0, cleanLaps: 0, ledLaps: 0, medal: 0, lapsUnder: { bronze: 0, silver: 0, gold: 0 },
    distanceM: 2500, ...byMode, ...over,
  };
}
export const playDaily = (save, day, tier = 0, over = {}) => play(save, dailyRun(day, tier, over), day, { dailyRef: REF });
