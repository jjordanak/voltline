// Voltline — the Overtake Rush traffic driver (01-gameplay.md §13.8, 03-competitive.md §1.13.4). A traffic car
// is an ordinary driver (createDriver({ kind: 'traffic' })) with profiles built once at ρ* = 0.80; the pace
// level only changes the speed factor and the cap, so a level change needs no rebuild. It follows at
// aggression 0, never boosts, makes no mistakes and does not defend. From level 3 on it may arm one lane change
// when it enters a zone. Like the sim's built-in traffic driver it keeps the run-time free lane of 01 §13.8
// (sim/traffic.js wallCap): traffic cars that claim every lane between them never span less than RUSH_WALL_GAP m.

import {
  RUSH_FV_BASE, RUSH_RHO_BASE, RUSH_PROFILE_RHO, RUSH_LANE_LEVEL, RUSH_LANE_CHANCE, RUSH_WALL_GAP, RUSH_WALL_LOOK,
} from '../constants.js';
import { wallCap, wallClosed, centreSpeed, laneScale } from '../sim/traffic.js';

const OUT = { f: 1, cap: Infinity };
const W = { gap: new Float64Array(8), bits: new Int32Array(8), vel: new Float64Array(8), used: new Uint8Array(8) };

function myBits(me) {
  const st = me.lc.state;
  return (1 << me.lane) | ((st === 'CHANGING' || st === 'ABORTING') ? (1 << me.lc.to) : 0);
}

function otherBits(r, j) {
  return (1 << r.lane[j]) | (r.to[j] >= 0 ? (1 << r.to[j]) : 0);
}

/**
 * The run-time free lane as the traffic driver sees it (its perceived relations): the speed cap that keeps it
 * RUSH_WALL_GAP m behind the traffic car that would close the last free lane (sim/traffic.js wallCap). Speeds go
 * to wallCap in centreline metres, like its gaps, and the cap comes back in my own lane's (final round, R3-SE-01).
 * @param {object} D driver state (relations already updated for this decision)
 * @param {object} snap race snapshot
 * @param {object} me own snapshot car
 * @returns {number} speed cap, Infinity for none
 */
export function trafficWallCap(D, snap, me) {
  const r = D.rel;
  const cars = snap.cars;
  let n = 0;
  for (let j = 0; j < r.n && n < W.gap.length; j++) {
    if (j === D.carIndex || r.tang[j] === 0 || cars[j].driver !== 'traffic') continue;
    const g = r.gap[j];
    if (g <= 0 || g >= RUSH_WALL_LOOK) continue;
    W.gap[n] = g;
    W.bits[n] = otherBits(r, j);
    W.vel[n] = centreSpeed(D.track, r.s[j], r.d[j], r.v[j]);
    n++;
  }
  if (n === 0) return Infinity;
  const cap = wallCap(D.track.lanes, myBits(me), n, W.gap, W.bits, W.vel, W.used);
  return cap === Infinity ? cap : cap * laneScale(D.track, me.s, me.d);
}

/**
 * Speed factor and absolute cap of a traffic car for the present pace level (the 0.80–1.20 clamp of 1.7 does
 * not apply to traffic).
 * @param {object} snap race snapshot (`rush.rhoT`, `rush.fv`)
 * @param {object} stats CarStats of the traffic car
 * @returns {{ f: number, cap: number }} reused object
 */
export function trafficFactor(snap, stats) {
  const rush = snap.rush;
  const rhoT = rush ? rush.rhoT : RUSH_RHO_BASE;
  const fv = rush ? rush.fv : RUSH_FV_BASE;
  OUT.f = Math.sqrt(rhoT / RUSH_PROFILE_RHO);
  OUT.cap = fv * stats.vTop;
  return OUT;
}

/**
 * The traffic car's only lane behaviour: entering a zone at level 3 or above, one lane edge in a drawn
 * direction with probability 0.3 (the driver's own generator: the race PRNG is not visible to drivers).
 * @param {object} D driver state
 * @param {object} snap race snapshot
 * @param {object} me own snapshot car
 * @returns {number} −1, 0 or +1
 */
export function trafficLaneEdge(D, snap, me) {
  const L = D.lane;
  const zi = D.brain.zoneIn[D.idx];
  if (zi === L.trafficZone) return 0;
  L.trafficZone = zi;
  if (zi < 0 || !snap.rush || snap.rush.level < RUSH_LANE_LEVEL || me.lc.state !== 'IDLE') return 0;
  if (D.rng.next() >= RUSH_LANE_CHANCE) return 0;
  let dir = D.rng.next() < 0.5 ? 1 : -1;
  const t = me.lane + dir;
  if (t < 0 || t >= D.track.lanes) dir = -dir;
  // Never into the last free lane within ±RUSH_WALL_GAP m (the draws above are made either way).
  const r = D.rel;
  let near = 0;
  for (let j = 0; j < r.n; j++) {
    if (j === D.carIndex || r.tang[j] === 0 || snap.cars[j].driver !== 'traffic') continue;
    const g = r.gap[j];
    if (g < RUSH_WALL_GAP && g > -RUSH_WALL_GAP) near |= otherBits(r, j);
  }
  if (wallClosed(D.track.lanes, (1 << me.lane) | (1 << (me.lane + dir)), near)) return 0;
  return dir;
}
