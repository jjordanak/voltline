// Voltline — RaceResult (02-progression.md §1.5, sim-side definitions in 01-gameplay.md §15.5).

import { SIM_VERSION } from '../constants.js';

const SOLO = { TA: true, EDGE: true, RUSH: true };
const MEDALS = ['bronze', 'silver', 'gold', 'volt'];

/**
 * Whether a lap is at or under a time threshold: the same rule as meta's `lapWithin` (src/meta/data/ref.js),
 * duplicated because core cannot import meta: a plain `lap <= limit` for a real lap and a real threshold. Meta's medal
 * is authoritative (02 §1.5), so the sim's provisional medal, which the HUD and results show first, must be the one
 * meta pays (final round, R3-SE-MEDAL-CORE). Meta keeps the half-millisecond margin of the REF's stored lap in its
 * thresholds (`lapLimit`: an 18.96037 s REF lap gives an 18.97 s gold), not in this compare. Keep the two in step:
 * tests/core/medals.test.mjs checks that they agree on boundary laps.
 * @param {number} lap seconds (0 or less = no lap)
 * @param {number} limit seconds (0 or less = no threshold)
 * @returns {boolean}
 */
export function lapWithin(lap, limit) {
  return lap > 0 && limit > 0 && lap <= limit;
}

/**
 * Medal and per-tier lap counts of a Time Attack run against `RaceConfig.medals`, by `lapWithin`, so that the sim's
 * provisional `medal` / `lapsUnder` match what meta's `commitResult` computes (src/meta/commit.js applyMedals; laps
 * of 0 or less are no laps there either).
 * @param {number[]} lapTimes timed laps (entries of 0 or less are not laps)
 * @param {number} bestLap best timed lap (0 = none)
 * @param {{bronze?:number, silver?:number, gold?:number, volt?:number}|null} medals
 * @returns {{ medal: number, lapsUnder: {bronze:number, silver:number, gold:number, volt:number} }}
 *   medal 0 none, 1 bronze, 2 silver, 3 gold, 4 volt
 */
export function medalsFor(lapTimes, bestLap, medals) {
  const lapsUnder = { bronze: 0, silver: 0, gold: 0, volt: 0 };
  let medal = 0;
  if (!medals) return { medal, lapsUnder };
  for (let m = 0; m < MEDALS.length; m++) {
    const t = medals[MEDALS[m]];
    if (lapWithin(bestLap, t)) medal = m + 1;
    for (let i = 0; i < lapTimes.length; i++) if (lapWithin(lapTimes[i], t)) lapsUnder[MEDALS[m]] += 1;
  }
  return { medal, lapsUnder };
}

function margin(R, car) {
  if (R.state !== 'DONE' || SOLO[R.mode]) return 0;
  const cars = R.cars;
  if (R.order.length < 2) return 0;
  const winner = cars[R.order[0]];
  if (car === winner) {
    const second = cars[R.order[1]];
    if (R.mode === 'ELIM') {
      // The runner-up was eliminated the moment the winner crossed: estimate its time to the line.
      const L = R.track.L;
      const remaining = winner.lapsDone * L - second.p;
      const pace = second.lastLap > 0 ? L / second.lastLap : 0.5 * second.stats.vTop;
      return remaining > 0 ? remaining / pace : 0;
    }
    const m = second.totalTime - car.totalTime;
    return m > 0 ? m : 0;
  }
  if (R.mode === 'ELIM') return car.gapLeader > 0 ? -car.gapLeader : 0;
  const m = car.totalTime - winner.totalTime;
  return m > 0 ? -m : 0;
}

/**
 * Build the RaceResult of one car. Complete once the race is DONE; before that it is a provisional result
 * with `finished: false` (what a quit or restart hands to meta, which then commits nothing).
 * Mode-controller fields (`resultId`, `context`, `trackSlot`, `classId`) are passed through from
 * `RaceConfig.meta`; `carId` from the car config; `medal` / `lapsUnder` are computed from `RaceConfig.medals`.
 * @param {object} R race internals
 * @param {object} car car state
 * @returns {object} RaceResult
 */
export function buildResult(R, car) {
  const done = R.state === 'DONE';
  const meta = R.config.meta || {};
  const solo = SOLO[R.mode] === true;
  let fieldSize = 0;
  for (let i = 0; i < R.cars.length; i++) if (!R.cars[i].traffic) fieldSize++;
  let fastest = car.bestLap > 0;
  for (let i = 0; i < R.cars.length && fastest; i++) {
    const o = R.cars[i];
    if (o !== car && !o.traffic && o.bestLap > 0 && o.bestLap < car.bestLap) fastest = false;
  }
  let ledLaps = 0;
  for (let i = 0; i < car.positionAtLapEnd.length; i++) if (car.positionAtLapEnd[i] === 1) ledLaps++;
  const med = medalsFor(car.lapTimes, car.bestLap, R.mode === 'TA' ? R.config.medals : null);
  let totalTime = done ? car.totalTime : (R.time > 0 ? R.time : 0);
  if (done && (R.mode === 'EDGE' || R.mode === 'RUSH')) totalTime = R.duration;
  return {
    resultId: meta.resultId === undefined ? null : meta.resultId,
    context: meta.context === undefined ? null : meta.context,
    mode: R.mode,
    trackId: R.track.id,
    trackKey: R.track.key,
    trackSlot: meta.trackSlot === undefined ? (R.track.slot || null) : meta.trackSlot,
    classId: meta.classId === undefined ? null : meta.classId,
    carId: car.carId,
    id: car.id,
    finished: done,
    fieldSize: solo ? 1 : fieldSize,
    gridPos: solo ? 1 : car.gridSlot + 1,
    position: solo ? 1 : car.pos,
    positionAtLapEnd: car.positionAtLapEnd.slice(),
    totalTime,
    lapTimes: car.lapTimes.slice(),
    bestLap: car.bestLap,
    marginToNext: margin(R, car),
    fastestLapOfRace: fastest,
    deslots: car.deslots,
    nearSaves: car.nearSaves,
    maxDeslotSpeedFrac: car.maxDeslotSpeedFrac,
    edgeTime: car.edgeTime,
    longestEdgeChain: car.longestEdgeChain,
    edgeScore: R.edge && R.edge.car === car.index ? Math.floor(R.edge.points) : 0,
    overtakes: R.rush && !car.traffic ? R.rush.count : car.overtakes,
    boostOvertakes: car.boostOvertakes,
    draftOvertakes: car.draftOvertakes,
    timesPassed: car.timesPassed,
    boostsFired: car.boostsFired,
    draftTime: car.draftTime,
    laneChanges: car.laneChanges,
    laneTime: car.laneTime.slice(),
    hitsGiven: car.hitsGiven,
    hitsTaken: car.hitsTaken,
    cleanLaps: car.cleanLaps,
    ledLaps,
    medal: med.medal,
    lapsUnder: med.lapsUnder,
    distanceM: car.distanceM,
    // additions (not read by meta): how the car ended and which sim produced the numbers
    didFinish: car.finished,
    eliminated: car.elimPos > 0,
    simVersion: SIM_VERSION,
    ticks: R.tick,
  };
}
