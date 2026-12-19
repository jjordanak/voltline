// Voltline — the per-tick snapshot (01-gameplay.md §15.3). Buffers are reused: `race.snapshot()` alternates
// between two preallocated objects, so the snapshot returned for the previous tick stays valid until the call
// after next (that is the `prev` / `cur` pair the renderer interpolates between).

import { CELL_CU } from '../constants.js';
import { LC_IDLE, LC_ARMED } from './car.js';

function carBuffer(car) {
  return {
    // fixed
    id: car.id, index: car.index, driver: car.driver, carId: car.carId,
    // 15.3
    mode: car.mode, ghost: false,
    p: 0, s: 0, lane: 0, d: 0, v: 0, aLong: 0,
    throttle: false, motor: 0, brakeLvl: 0,
    rho: 0, edge: 0, over: 0, stab: 1, phi: 0, load: 1,
    draft: 0, draftTarget: null,
    cu: 0, boosting: false, boostT: 0,
    lc: { state: LC_IDLE, dir: 0, count: 0, u: 0, from: 0, to: 0, slope: 0 },
    onStrip: false, onSlick: false, light: false,
    lapsDone: 0, lastLap: 0, bestLap: 0, pos: 0,
    // additions
    cells: 0, tRel: 0, launch: 'NONE', launchMul: 1, launchT: 0,
    deslotT: 0, ghostT: 0, removed: false, finished: false, warp: 0,
    lapTime: 0, sector: 0, gapAhead: 0, gapLeader: 0, lapClean: true,
  };
}

/**
 * Allocate one snapshot buffer for a race.
 * @param {object} R race internals
 * @returns {object} snapshot (see docs/status/sim.md for the exact shape)
 */
export function createSnapshot(R) {
  const cars = [];
  for (let i = 0; i < R.cars.length; i++) cars.push(carBuffer(R.cars[i]));
  return {
    state: R.state, mode: R.mode, time: 0, tick: 0,
    trackId: R.track.id, trackKey: R.track.key, lanes: R.track.lanes, L: R.track.L,
    lapsTotal: R.lapsTotal, duration: R.duration, clock: 0, deslotTime: R.rules.deslotTime,
    cars,
    order: R.order.slice(),
    edge: R.edge ? { score: 0, M: 1, heat: 0, corner: -1 } : null,
    rush: R.rush ? { count: 0, level: 0, fv: 0, rhoT: 0 } : null,
    elim: R.elim ? { alive: 0, lap: 1 } : null,
  };
}

/**
 * Copy the current race state into a snapshot buffer.
 * @param {object} R race internals
 * @param {object} snap buffer from createSnapshot
 * @returns {object} snap
 */
export function fillSnapshot(R, snap) {
  snap.state = R.state;
  snap.time = R.time;
  snap.tick = R.tick;
  const clock = R.duration > 0 ? R.duration - (R.time > 0 ? R.time : 0) : 0;
  snap.clock = clock > 0 ? clock : 0;
  for (let i = 0; i < R.cars.length; i++) {
    const c = R.cars[i];
    const o = snap.cars[i];
    o.mode = c.mode;
    o.ghost = c.ghost;
    o.p = c.p;
    o.s = c.s;
    o.lane = c.lane;
    o.d = c.d;
    o.v = c.v;
    o.aLong = c.a;
    o.throttle = c.throttle;
    o.motor = c.motor;
    o.brakeLvl = c.brakeLvl;
    o.rho = c.rho;
    o.edge = c.edge;
    o.over = c.over;
    const stab = c.S / c.stats.stabMax;
    o.stab = stab > 0 ? stab : 0;
    o.phi = c.phi;
    o.load = c.load;
    o.draft = c.draft;
    o.draftTarget = c.draftTarget >= 0 ? R.cars[c.draftTarget].id : null;
    o.cu = c.cu;
    o.boosting = c.boostT > 0;
    o.boostT = c.boostT;
    const lc = c.lc;
    const ol = o.lc;
    ol.state = lc.state;
    ol.dir = lc.dir;
    ol.count = lc.count;
    ol.u = lc.u;
    ol.from = lc.state === LC_IDLE ? c.lane : lc.from;
    ol.to = lc.state === LC_IDLE ? c.lane : (lc.state === LC_ARMED ? c.lane + lc.dir : lc.to);
    ol.slope = lc.slope;
    o.onStrip = c.onStrip;
    o.onSlick = c.onSlick;
    o.light = c.light;
    o.lapsDone = c.lapsDone;
    o.lastLap = c.lastLap;
    o.bestLap = c.bestLap;
    o.pos = c.pos;
    o.cells = Math.floor(c.cu / CELL_CU + 1e-9);
    o.tRel = c.tRel;
    o.launch = c.launch;
    o.launchMul = c.launchT > 0 ? c.launchMul : 1;
    o.launchT = c.launchT;
    o.deslotT = c.deslotT;
    o.ghostT = c.ghostT;
    o.removed = c.removed;
    o.finished = c.finished;
    o.warp = c.warp;
    o.lapTime = R.time > c.lapStartT && c.mode !== 'GRID' && !c.finished ? R.time - c.lapStartT : 0;
    o.sector = c.sector;
    o.gapAhead = c.gapAhead;
    o.gapLeader = c.gapLeader;
    o.lapClean = c.lapClean;
    snap.order[i] = R.order[i];
  }
  if (snap.edge) {
    snap.edge.score = Math.floor(R.edge.points);
    snap.edge.M = R.edge.M;
    snap.edge.heat = R.edge.heat;
    snap.edge.corner = R.edge.corner;
  }
  if (snap.rush) {
    snap.rush.count = R.rush.count;
    snap.rush.level = R.rush.level;
    snap.rush.fv = R.rush.fv;
    snap.rush.rhoT = R.rush.rhoT;
  }
  if (snap.elim) {
    snap.elim.alive = R.elim.alive;
    snap.elim.lap = R.elim.lap;
  }
  return snap;
}
