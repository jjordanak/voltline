// Voltline — per-car simulation state (01-gameplay.md §2.3) and the small predicates every sim module shares.

import { FINISHED_TANGIBLE_TIME, METER_MAX } from '../constants.js';
import { wrap } from '../math.js';

/** Car modes (01 §1.3). */
export const GRID = 'GRID';
export const RACING = 'RACING';
export const DESLOTTED = 'DESLOTTED';
export const FINISHED = 'FINISHED';
export const ELIMINATED = 'ELIMINATED';

/** Lane-change states (01 §5.3). */
export const LC_IDLE = 'IDLE';
export const LC_ARMED = 'ARMED';
export const LC_CHANGING = 'CHANGING';
export const LC_ABORTING = 'ABORTING';

/**
 * Build the state of one car.
 * @param {number} index car index
 * @param {{ id: string, driver: string, carId?: string, gridSlot: number }} cfg resolved car config
 * @param {object} stats CarStats
 * @param {object} track compiled Track
 * @param {number} p0 starting progress (negative on the grid)
 * @param {number} lane starting lane
 * @param {number} startCu starting charge
 * @returns {object} car state (plain object, fixed shape)
 */
export function createCar(index, cfg, stats, track, p0, lane, startCu) {
  const laneTime = [];
  for (let i = 0; i < track.lanes; i++) laneTime.push(0);
  const driver = cfg.driver || 'ai';
  return {
    index,
    id: cfg.id,
    driver,
    human: driver.indexOf('human') === 0,
    traffic: driver === 'traffic',
    carId: cfg.carId || null,
    gridSlot: cfg.gridSlot,
    stats,
    // --- 2.3 state ---
    mode: GRID,
    ghost: false,
    removed: false,
    p: p0,
    pPrev: p0,
    s: wrap(p0, track.L),
    lane,
    d: track.offsets[lane],
    v: 0,
    a: 0,
    throttle: false,
    motor: 0,
    brakeLvl: 0,
    tRel: 0,
    boostT: 0,
    launch: 'NONE',
    launched: false,
    launchMul: 1,
    launchT: 0,
    S: stats.stabMax,
    phi: 0,
    cu: startCu > METER_MAX ? METER_MAX : (startCu < 0 ? 0 : startCu),
    boostReq: -1,
    lc: {
      state: LC_IDLE, dir: 0, count: 0, from: lane, to: lane, p0: 0, u: 0, slope: 0, queued: 0, changes: 0,
      blockedZone: -1,
    },
    zoneIdx: -1,
    deslotT: 0,
    deslotDue: 0,
    ghostT: 0,
    marshal: false,
    marshalT: 0,
    finT: 0,
    elimT: 0,
    cruiseV: 0,
    // --- derived every tick (15.3) ---
    rho: 0,
    edge: 0,
    over: 0,
    load: 1,
    aMax: stats.grip,
    kGeom: 0,
    kPhys: 0,
    grade: 0,
    draft: 0,
    draftTarget: -1,
    lastDraftTime: -1e9,
    onStrip: false,
    onSlick: false,
    light: false,
    inEdge: false,
    inOver: false,
    dist: 0,
    bursting: false,
    zoneEnter: false,
    cutOff: false,
    rushCounted: false,
    drainScale: 1,
    // --- timing ---
    lapsDone: 0,
    lapStartT: 0,
    lastLap: 0,
    bestLap: 0,
    lapTimes: [],
    lapClean: true,
    sector: 0,
    sectorStartT: 0,
    bestSectors: [0, 0, 0],
    crossedLine: false,
    pos: index + 1,
    finished: false,
    finishTime: 0,
    finishOrder: -1,
    elimPos: 0,
    elimTime: 0,
    totalTime: 0,
    cpLast: -1,
    cpTimes: new Float64Array(64),
    gapAhead: 0,
    gapLeader: 0,
    hitBy: -1,
    hitTime: -1e9,
    warp: 0,
    // --- result counters (15.5) ---
    deslots: 0,
    nearSaves: 0,
    lowStab: false,
    maxDeslotSpeedFrac: 0,
    edgeTime: 0,
    edgeChain: 0,
    longestEdgeChain: 0,
    overtakes: 0,
    boostOvertakes: 0,
    draftOvertakes: 0,
    timesPassed: 0,
    boostsFired: 0,
    draftTime: 0,
    laneChanges: 0,
    laneTime,
    hitsGiven: 0,
    hitsTaken: 0,
    cleanLaps: 0,
    distanceM: 0,
    positionAtLapEnd: [],
    minStab: 1,
    maxRho: 0,
  };
}

/**
 * A car is tangible when it is slotted and not ghosted (01 §0.2); a finished car stays tangible for 1.0 s.
 * Only tangible cars collide, draft or block lane changes.
 * @param {object} c car state
 * @returns {boolean}
 */
export function tangible(c) {
  return (c.mode === RACING && !c.ghost) || (c.mode === FINISHED && c.finT < FINISHED_TANGIBLE_TIME && !c.removed);
}

/**
 * Whether the car is on the track and moved by the physics this tick.
 * @param {object} c car state
 * @returns {boolean}
 */
export function onTrack(c) {
  return c.mode === RACING || ((c.mode === FINISHED || c.mode === ELIMINATED) && !c.removed);
}

/**
 * Whether the car still counts as running for ranking by progress (not yet classified).
 * @param {object} c car state
 * @returns {boolean}
 */
export function running(c) {
  return c.mode === RACING || c.mode === DESLOTTED || c.mode === GRID;
}

/**
 * Whether car `c` claims `lane` for the lane-change clear test (01 §5.5): its logical lane is that lane, or
 * it is changing (or aborting back) into it.
 * @param {object} c car state
 * @param {number} lane
 * @returns {boolean}
 */
export function claims(c, lane) {
  if (c.lane === lane) return true;
  const st = c.lc.state;
  return (st === LC_CHANGING || st === LC_ABORTING) && c.lc.to === lane;
}
