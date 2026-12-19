// Shared helpers for the meta test suites (not a test file: the name does not match *.test.mjs).
import * as M from '../../src/meta/index.js';

export const TODAY = '2026-12-09';
export const NO_HOOKS = { hooks: false, today: TODAY };
export const sum = (a) => a.reduce((x, y) => x + y, 0);
export const range = (n, from = 1) => Array.from({ length: n }, (_, i) => i + from);
let rid = 0;

/** Unique result id. */
export const nextId = (prefix = 't') => `${prefix}_${++rid}`;

export function newSave(tutorial = true) {
  const s = M.defaultSave({ today: TODAY, now: '2026-12-09T10:00:00Z', seed: 12345 });
  return tutorial ? M.completeTutorial(s).save : s;
}

/** A save with stars set directly: { L1E1: 7, L1B: 1 } etc. Rival bundles are granted by repair. */
export function saveWith(stars, coins = 0) {
  const s = newSave();
  for (const [id, mask] of Object.entries(stars)) s.career.events[id] = { ...M.newEventRecord(), stars: mask, plays: 1 };
  const out = M.repairSave(s, { today: TODAY }).save;
  out.wallet.coins += coins;
  out.wallet.earned += coins;
  return out;
}
/** Star masks giving star 1 to every event of leagues 1..n (rivals included). */
export const leaguePassed = (n) => Object.fromEntries(range(n).flatMap((l) => M.leagueEvents(l).map((e) => [e.id, 1])));

/** A plausible finished run for a career event; `over` overrides fields. Defaults: last place, no stars. */
export function run(eventId, carId, over = {}) {
  const c = M.eventConfig(eventId);
  const laps = c.laps || 3;
  const lap = c.ref.parLap * 1.2;
  const total = c.durationS || laps * lap + (c.mode === 'TA' ? 0 : 3);
  return {
    resultId: nextId('t'), context: `career:${eventId}`, mode: c.mode, trackId: c.track.id, trackSlot: c.trackSlot,
    classId: c.classId, carId, finished: true, fieldSize: c.fieldSize, gridPos: c.gridPos, position: c.fieldSize,
    positionAtLapEnd: Array(laps).fill(c.fieldSize), totalTime: total, lapTimes: Array(laps).fill(lap), bestLap: lap,
    marginToNext: -6, fastestLapOfRace: false, deslots: 1, nearSaves: 0, maxDeslotSpeedFrac: 0.5,
    edgeTime: 0.05 * total, longestEdgeChain: 1, edgeScore: 0, overtakes: 0, boostOvertakes: 0, draftOvertakes: 0,
    timesPassed: 0, boostsFired: 1, draftTime: 2, laneChanges: 4, laneTime: [total / 3, total / 3, total / 3],
    hitsGiven: 1, hitsTaken: 0, cleanLaps: 0, ledLaps: 0, medal: 0, lapsUnder: { bronze: 0, silver: 0, gold: 0 },
    distanceM: 3000, ...over,
  };
}
/** commitResult with the core only (no hooks) on the test day. */
export const commit = (save, result, opts = NO_HOOKS) => M.commitResult(save, result, opts);
