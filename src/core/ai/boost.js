// Voltline — when an AI driver fires a cell (03-competitive.md §1.11). Every trigger but the last-straight
// dump passes the window test first: the forward model of 1.5 with the burst on and the throttle held for the
// style's share of the burst must still make the next corner.

import { CELL_CU, TICK_HZ } from '../constants.js';
import { feasible } from './forward.js';
import {
  AI_OWN_LAT, AI_BOOST_HORIZON_TICKS, BOOST_NEED, BOOST_MIN_CU, BOOST_STACK_T, ATTACK_BOOST_NEAR, ATTACK_BOOST_FAR,
  ATTACK_BOOST_ZONE,
} from './constants.js';

function windowTest(D, me, need, ignoreLead) {
  const ctx = D.ctx;
  const hold = Math.round(need * D.stats.boostDur * TICK_HZ);
  const leadOn = ctx.lead.on;
  if (ignoreLead) ctx.lead.on = false;
  D.forwardCalls++;
  const ok = feasible(ctx, me, D.f, D.eb, AI_OWN_LAT, AI_OWN_LAT + hold, D.stats.boostDur, AI_BOOST_HORIZON_TICKS);
  ctx.lead.on = leadOn;
  return ok;
}

/**
 * Check the boost triggers of 1.11 in order; the first that holds sets `D.boostEdge`.
 * @param {object} D driver state
 * @param {object} snap race snapshot
 * @param {object} me own snapshot car
 * @returns {void}
 */
export function boostDecision(D, snap, me) {
  if (me.cu < CELL_CU) return;
  const final = D.finalLap || D.desperate;
  if (me.boostT >= BOOST_STACK_T && !final) return;
  const P = D.P;
  const sig = D.sig;
  const r = D.rel;
  const brain = D.brain;
  const L = D.lane;
  const idx = D.idx;
  const style = P.boost;
  const need = BOOST_NEED[style] || 0.8;
  const tick = D.tick;
  const outOfCorner = D.cIn < 0;
  const armed = me.lc.state !== 'IDLE';

  // 5 (second half): after the last corner of the race every cell goes, no window test.
  if (final && outOfCorner && D.mode !== 'TA') {
    const c = D.cNext;
    if (c < 0 || brain.corners[c].s0 < me.s) {
      D.boostEdge = true;
      return;
    }
  }
  // The driver must be on the throttle (or about to be) for a burst to make sense.
  if (D.cmd !== 1) return;

  if (!D.isRef) {
    // 1. Launch: the starting cell, within half a second of a launch that was not held.
    if ((style === 'early' || style === 'wild') && !D.launchBoost && D.launchTick >= 0 &&
      tick - D.launchTick <= 0.5 * TICK_HZ && me.launch !== 'HELD') {
      if (windowTest(D, me, 0.5, true)) {
        D.launchBoost = true;
        D.boostEdge = true;
        return;
      }
    }
    const kz = brain.Z > 0 ? brain.zoneNext[idx] : -1;
    const nearZone = kz >= 0 && (brain.zoneIn[idx] >= 0 || aheadDist(D.track.L, me.s, brain.zones[kz].s0) <= ATTACK_BOOST_ZONE);
    // Jun's signature: one cell, whatever the reserve, to draw alongside before a hairpin.
    if (sig.diveBoost && brain.zoneIn[idx] >= 0 && L.diveZone !== kz && r.aheadAll >= 0 && r.aheadAllGap <= 12) {
      const co = brain.zones[brain.zoneIn[idx]].corner;
      if (co >= 0 && brain.corners[co].severity >= 4 && windowTest(D, me, 0.5, armed)) {
        L.diveZone = kz;
        D.boostEdge = true;
        return;
      }
    }
    // 2. Attack: a car 3–20 m ahead in my lane or the next one, at a zone, one draw per zone.
    if (nearZone && r.aheadAll >= 0) {
      let prey = false;
      for (let j = 0; j < r.n; j++) {
        if (j === D.carIndex || r.tang[j] === 0 || r.gap[j] <= 0) continue;
        const b = r.gap[j] - 4;
        const dl = r.lane[j] - me.lane;
        if (b >= ATTACK_BOOST_NEAR && b <= ATTACK_BOOST_FAR && dl >= -1 && dl <= 1) prey = true;
      }
      if (prey) {
        if (L.boostZone !== kz) {
          L.boostZone = kz;
          L.boostOk = D.rng.next() < D.aggr;
        }
        if (L.boostOk && windowTest(D, me, need, armed)) {
          L.boostOk = false;
          D.boostEdge = true;
          return;
        }
      }
    }
    // 3. Defend: an attacker closing on a straight, or boosting behind me.
    if (D.defend >= 0.4 && r.att >= 0 &&
      ((outOfCorner && r.attGap <= 8 && r.attClosing > 1) || (r.attBoosting && r.attGap <= 15))) {
      if (windowTest(D, me, need, false)) {
        D.boostEdge = true;
        return;
      }
    }
  }
  // 4. Exit (and 5, first half: on the final lap the reserve is ignored). Wild drivers do not wait for an exit.
  const minCu = final ? CELL_CU : (BOOST_MIN_CU[style] || CELL_CU);
  if (me.cu >= minCu && (outOfCorner || style === 'wild') && windowTest(D, me, need, false)) D.boostEdge = true;
}

function aheadDist(L, from, to) {
  const d = to - from;
  return d < 0 ? d + L : d;
}
