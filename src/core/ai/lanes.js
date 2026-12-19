// Voltline — lane choice of an AI driver (03-competitive.md §1.10): the racing line, overtaking, towing, diving
// and defending inside the fairness limits of 1.10.4. Requests are lane edges exactly as a player gives them
// (01 §5.2): one edge per decision tick, a second for a double change, an opposite edge to cancel.

import {
  BOOST_POW, CAR_LEN, CONTACT_DD, DRAFT_LEN, DT, LC_LEN, LC_MAX_PER_ZONE, LC_MIN_V, METER_MAX,
} from '../constants.js';
import { quintic } from '../math.js';
import { n4 } from './noise.js';
import {
  LANE_WINDOW, LANE_HYST, LANE_SWITCH_COST, DEFEND_GAIN, DIVE_GAIN, DRAFT_GAIN, DIVE_RANGE, DEFEND_GAP,
  DEFEND_GAP_T, DEFEND_LATE_WINDOW, DEFEND_LATE_RANGE, LAPPED_RANGE, LAPPED_MAX_LOSS, CHOP_MARGIN, CHOP_T,
  STOPPED_V, STOPPED_COST, AI_DECISION_TICKS, NO_PUNT_GAP,
} from './constants.js';

/** No chop: a car behind counts as "not slower" within this speed difference, m/s. */
const CHOP_DV = 1.5;
/** "About to brake": my braking curve this many seconds of travel ahead is below my speed. */
const BRAKE_SOON_T = 1.0;
/** Slotting in behind a car: cars further ahead than this are no concern, metres (bumper to bumper). */
const SLOT_RANGE = 60;
/** ... the gap that must be left once I have slowed to its speed, metres. */
const SLOT_MIN = 2.5;
/** ... margin on the braking room, the seconds for which a car seen braking keeps braking, my reaction time. */
const SLOT_SAFETY = 1.2;
const SLOT_DECEL_T = 0.25;
const SLOT_REACT = 0.15;
/** ... and it may brake before my curve says: the curve is read this far beyond its station (seconds, metres). */
const SLOT_LOOK_T = 0.18;
const SLOT_LOOK_M = 8;
/** A second change back to the lane just left in the same zone needs this much gain, seconds (no weaving). */
const RETURN_GAIN = 0.25;
/** Gain of a defensive move that is "always used" (Sable's mirror), seconds. */
const MIRROR_GAIN = 1.0;
/** No doomed change (R2-CORE-02): the bumper gap that must still be left to the car ahead in the lane I leave when I
 * am clear of it sideways, metres. It is relations.js's CLEAR_MARGIN, so a change that passes this test does not
 * make that car my lead again (an armed request is re-checked at every lane decision until it starts). */
const DOOM_MARGIN = 1.0;
/** ... a car that will be at rest first needs its following gap instead, plus this, metres (restMargin). */
const REST_SLACK = 0.5;
/** The most restMargin() can ask beyond DOOM_MARGIN (03 §1.9: gMin ≤ 3 m, the no-punt gap 3 m). */
const STOP_GAP_MAX = 2.5;
/** A car below STOPPING_V (m/s; no corner of any layout asks for that little) that brakes hard enough to be below
 * STOPPED_V within STOP_LOOK_T seconds counts as stopped already (R2-CORE-02): by the time it stands I may be too
 * close to get round it. */
const STOPPING_V = 10;
const STOP_LOOK_T = 0.5;
/** A car seen gaining speed faster than my own car's boosted thrust allows at the speed it had (times SHOVE_K, for
 * the spread of a class) was shoved by a contact, not driven; with nobody pushing any more it slows again. A fixed
 * 120 m/s² (round 2) sat above what any motor gives at speed but missed most shoves: a launch-speed car may really
 * gain ~100 m/s² with boost, while a braking car shoved by 10 m/s reads about +120. */
const SHOVE_K = 1.15;
/** The two ring entries the perceived acceleration is taken from are this many seconds apart (perception.js). */
const SHOVE_SPAN = 2 * AI_DECISION_TICKS * DT;

/**
 * Lane-choice state of one driver.
 * @param {object} D driver state (track and brain set)
 * @returns {object}
 */
export function createLaneState(D) {
  const lanes = D.track.lanes;
  const Z = D.brain.Z > 0 ? D.brain.Z : 1;
  return {
    clearLen: clearLength(D.track),
    zone: -1, zonesSeen: 0,
    noise: new Float64Array(lanes), noiseDrawn: false,
    J: new Float64Array(lanes),
    zoneStarts: 0, zoneDefended: false, defArmed: false, denied: false, lastFrom: -1,
    attackedMoves: 0,
    lapBlocks: 0,
    prevState: 'IDLE', prevLane: -1, queued: 0, cancelled: false,
    evalOnce: false,
    boostZone: -1, boostOk: false, diveZone: -1,
    attWasChanging: false,
    cover: new Int16Array(Z * lanes),
    trafficZone: -1,
    escape: false,
    // counters for tests and tools
    moves: 0, defMoves: 0, maxAttackMoves: 0, maxLapBlocks: 0, denials: 0, guards: 0,
  };
}

/**
 * Travel of a single lane change, from its start, after which a car that stays in the lane I leave is CONTACT_DD
 * away sideways (contact is by lateral offset, 01 §6.1): quintic(u) = CONTACT_DD / lane spacing, about 9.6 m.
 * @param {object} track compiled Track
 * @returns {number} metres
 */
export function clearLength(track) {
  if (track.lanes < 2) return LC_LEN;
  let w = track.offsets[1] - track.offsets[0];
  if (w < 0) w = -w;
  if (!(w > CONTACT_DD)) return LC_LEN;
  const q = CONTACT_DD / w;
  let lo = 0;
  let hi = 1;
  for (let it = 0; it < 24; it++) {
    const mid = 0.5 * (lo + hi);
    if (quintic(mid) < q) lo = mid; else hi = mid;
  }
  return hi * LC_LEN;
}

/**
 * Forget every pending lane intention (deslot, re-placement): the sim has reset the car's lane state.
 * @param {object} D driver state
 * @returns {void}
 */
export function laneReset(D) {
  const L = D.lane;
  L.prevState = 'IDLE';
  L.prevLane = -1;
  L.queued = 0;
  L.cancelled = false;
  L.defArmed = false;
  L.evalOnce = false;
}

function rollZone(D, kz) {
  const L = D.lane;
  if (kz === L.zone) return;
  L.zone = kz;
  L.zonesSeen++;
  L.noiseDrawn = false;
  L.zoneStarts = 0;
  L.zoneDefended = false;
  L.denied = false;
  L.lastFrom = -1;
  L.attackedMoves = 0;
}

/**
 * Follow the car's own lane-change state every tick: count started changes, notice requests the sim dropped.
 * @param {object} D driver state
 * @param {object} me own snapshot car
 * @returns {void}
 */
export function laneTrack(D, me) {
  const L = D.lane;
  const st = me.lc.state;
  if (st === L.prevState && me.lane === L.prevLane) return;
  if (L.prevLane < 0) {
    L.prevState = st;
    L.prevLane = me.lane;
    return;
  }
  if (st === 'CHANGING' && L.prevState !== 'CHANGING') {
    L.zoneStarts++;
    L.moves++;
    L.lastFrom = me.lc.from;
    if (L.defArmed) {
      L.defArmed = false;
      L.zoneDefended = true;
      L.lapBlocks++;
      L.defMoves++;
      D.blocks++;
      if (L.lapBlocks > L.maxLapBlocks) L.maxLapBlocks = L.lapBlocks;
    }
    if (D.rel && D.rel.underAttack) {
      L.attackedMoves++;
      if (L.attackedMoves > L.maxAttackMoves) L.maxAttackMoves = L.attackedMoves;
    }
  } else if (L.prevState === 'ARMED' && st === 'IDLE' && me.lane === L.prevLane) {
    if (!L.cancelled) {
      // The sim dropped the request (blocked for the whole window): not repeated in this zone.
      L.denied = true;
      L.denials++;
    }
    L.defArmed = false;
  }
  if (st !== 'CHANGING' && st !== 'ABORTING') L.queued = 0;
  L.cancelled = false;
  L.prevState = st;
  L.prevLane = me.lane;
}

function ahead(Ltrack, from, to) {
  const d = to - from;
  return d < 0 ? d + Ltrack : d;
}

/**
 * No chop (1.10.1): is a car too close behind in `lane` for me to move in front of it? It is when it is inside
 * CAR_LEN + 2 m + 0.25 s of its speed and either faster than me (within a small tolerance) or I am about to
 * brake: a car that is slower on the straight may still be the later braker. `skip` = a car judged by its own
 * rule (the attacker of a defensive move).
 */
function chopped(D, me, lane, skip) {
  const r = D.rel;
  const j = r.behind[lane];
  if (j < 0 || j === skip) return false;
  const centre = r.behindGap[lane] + CAR_LEN;
  if (centre >= CAR_LEN + CHOP_MARGIN + CHOP_T * r.v[j]) return false;
  return r.v[j] > me.v - CHOP_DV || brakingSoon(D, me, lane);
}

/** Will I be braking within about a second in `lane`? (My braking curve a second ahead is below my speed.) */
function brakingSoon(D, me, lane) {
  const track = D.track;
  let s = me.s + BRAKE_SOON_T * me.v;
  if (s >= track.L) s -= track.L;
  let i = Math.floor(s / track.ds);
  if (i >= track.N) i = track.N - 1;
  return D.prof.vBrake[lane][i] * D.f < me.v;
}

/** Is the car inside the start window of a zone (a request armed now could start in this zone)? */
function inStartWindow(D, me) {
  const zi = D.brain.zoneIn[D.idx];
  return zi >= 0 && me.s <= D.brain.zones[zi].D;
}

/**
 * No dive into a braking car: is the car ahead in `lane` too close for me to slot in behind it at my speed?
 * The room needed is what it takes to slow to its speed (it keeps braking if I saw it braking, and is never
 * taken faster than my own braking curve allows at its station) plus my usual gap.
 */
function unsafeAhead(D, me, lane) {
  const r = D.rel;
  const j = r.ahead[lane];
  if (j < 0) return false;
  const gap = r.aheadGap[lane];
  if (gap > SLOT_RANGE) return false;
  const track = D.track;
  let vj = r.v[j] + (r.a[j] < 0 ? r.a[j] * SLOT_DECEL_T : 0);
  let sj = r.s[j] + SLOT_LOOK_T * r.v[j] + SLOT_LOOK_M;
  if (sj >= track.L) sj -= track.L;
  let i = Math.floor(sj / track.ds);
  if (i >= track.N) i = track.N - 1;
  const vb = D.prof.vBrake[lane][i] * D.f;
  if (vb < vj) vj = vb;
  if (vj < 0) vj = 0;
  if (me.v <= vj) return gap < SLOT_MIN;
  const decel = D.statsB.brake + D.stats.c0;
  return gap < SLOT_MIN + SLOT_SAFETY * (me.v * me.v - vj * vj) / (2 * decel) + SLOT_REACT * (me.v - vj);
}

/**
 * No doomed change (R2-CORE-02): would a change started now still be within contact distance sideways of the car
 * ahead in the lane I leave when I run up to it? Until I am clear of it that car stays my lead (relations.js), so I
 * would brake behind it half-way across two lanes; a change advances only with distance, so stopped there it never
 * ends and the car in the target lane waits on my claim. The car ahead is taken to keep braking as it was seen
 * (a stopped car stays stopped) and I keep my speed (at least LC_MIN_V) over the travel to lateral clearance.
 * @param {object} D driver state
 * @param {object} me own snapshot car
 * @returns {boolean} true when a change must not be started (or kept armed) now
 */
export function doomedChange(D, me) {
  return doomedFrom(D, me, me.lane, 0);
}

/**
 * The doomed-change test for a step out of `lane` that starts after `pre` more metres of travel: the second leg of
 * a double change or a queued edge leaves the lane the first leg ends in (final round: the sim re-arms that step
 * when the first leg ends and starts it on the next tick, so it must be judged before then).
 * A car seen gaining speed faster than any motor could (SHOVE_K) was just shoved by a contact: the speed it was
 * seen at is the impulse, not where it is going (it was braking, and keeps braking). It is taken at the speed it
 * had before the shove (the same two ring entries the acceleration comes from), braking as hard as I can (final
 * round: a car that had just rear-ended a stopping car read it 6 m/s fast and started a change it could not
 * finish). A small shove hides inside the averaged acceleration, so right after I have rear-ended the car ahead
 * myself (driver.js sees my own speed drop) a step out from behind it is doomed until I can see it again.
 * @param {object} D driver state
 * @param {object} me own snapshot car
 * @param {number} lane lane the step leaves
 * @param {number} pre metres I travel before that step starts (0: now)
 * @returns {boolean}
 */
export function doomedFrom(D, me, lane, pre) {
  const r = D.rel;
  const X = D.lane.clearLen + pre;
  const reach = X + DOOM_MARGIN;
  const v = me.v > LC_MIN_V ? me.v : LC_MIN_V;
  const T = X / v;
  // I have just run into the car ahead: until a perception delay and the two entries of its acceleration have
  // passed, what I see of it is from before or during the contact, so I cannot tell where it is going.
  const blind = lane === me.lane && D.time - D.ownBumpT < (D.delayP + 3) * AI_DECISION_TICKS * DT;
  // The tables are from the last decision tick; the per-tick guard reads them up to three ticks later.
  let dt = r.time === undefined ? 0 : D.time - r.time;
  if (dt < 0) dt = 0;
  // Nobody in that lane goes past a car standing in it: the nearest one bounds how far the cars before it can go
  // (final round: a car seen at 6 m/s, really stopping behind a stopped car 5 m on, read as driving away).
  let wall = Infinity;
  for (let j = 0; j < r.n; j++) {
    if (j === D.carIndex || r.tang[j] === 0 || r.gap[j] <= 0 || r.v[j] >= STOPPED_V) continue;
    if (r.lane[j] !== lane && r.to[j] !== lane) continue;
    const g = r.gap[j] - CAR_LEN + (r.v[j] - me.v) * dt;
    if (g < wall) wall = g;
  }
  // An escape from a stopped car I can no longer stop short of in my own lane is never refused for the extra
  // following room: a tight change beats a rear-end (lead review: restMargin made fast cars hit stopped cars).
  let escape = false;
  if (lane !== me.lane) {
    let mine = Infinity;
    for (let j = 0; j < r.n; j++) {
      if (j === D.carIndex || r.tang[j] === 0 || r.gap[j] <= 0 || r.v[j] >= STOPPED_V) continue;
      if (r.lane[j] !== me.lane) continue;
      const g = r.gap[j] - CAR_LEN;
      if (g < mine) mine = g;
    }
    if (mine < Infinity) {
      const dec = D.statsB.brake + D.stats.c0;
      escape = (me.v * me.v) / (2 * dec) > mine - DOOM_MARGIN;
    }
  }
  // Every car ahead that is in (or moving into) that lane, not only the nearest bumper: a car alongside that is
  // leaving the lane has the smallest gap and used to hide a stopped car a few metres on (final round).
  for (let j = 0; j < r.n; j++) {
    if (j === D.carIndex || r.tang[j] === 0 || r.gap[j] <= 0) continue;
    if (r.lane[j] !== lane && r.to[j] !== lane) continue;
    const gap = r.gap[j] - CAR_LEN + (r.v[j] - me.v) * dt;
    if (gap >= reach + STOP_GAP_MAX) continue;
    if (blind && gap < reach) return true;
    let vj = r.v[j] > 0 ? r.v[j] : 0;
    let aj = r.a[j] < 0 ? r.a[j] : 0;
    if (r.a[j] > 0) {
      let before = r.v[j] - r.a[j] * SHOVE_SPAN;
      if (before < 0) before = 0;
      const st = D.stats;
      const fr = 1 - before / st.vFreeB;
      if (r.a[j] > SHOVE_K * st.accel * BOOST_POW * (fr > 0 ? fr : 0)) {
        vj = before < vj ? before : vj;
        aj = -(D.statsB.brake + st.c0);
      }
    }
    // A car that will be at rest before I am clear of it is followed at my usual gap (relations.js followRule
    // keeps gMin to a car I have not yet cleared): I stop that far short of it, so the room must cover that
    // (final round: a change started 10.0 m behind a stopped car stood at u 0.48, 1.6 m short of it).
    let its;
    let rests = false;
    if (vj + aj * T <= 0) {
      its = aj < 0 ? (vj * vj) / (-2 * aj) : 0;
      rests = true;
    } else {
      its = vj * T + 0.5 * aj * T * T;
    }
    if (gap < wall) {
      const room = wall - gap - CAR_LEN;
      if (its >= room) {
        its = room > 0 ? room : 0;
        rests = true;
      }
    }
    if (gap + its - X < (rests && !escape ? restMargin(D) : DOOM_MARGIN)) return true;
  }
  return false;
}

/**
 * Room that must be left to a car that will be at rest before I am clear of it: the gap the following rule keeps
 * (1.9: gMin, the no-punt gap inside a braking zone), never less than DOOM_MARGIN, plus REST_SLACK (the lead test of
 * relations.js still counts it as mine right at that gap).
 */
function restMargin(D) {
  const aggr = D.aggr === undefined ? 1 : D.aggr;
  let g = D.sig && D.sig.gMin !== undefined ? D.sig.gMin : 1.0 + 2.0 * (1 - aggr);
  if (D.braking && g < NO_PUNT_GAP) g = NO_PUNT_GAP;
  return (g > DOOM_MARGIN ? g : DOOM_MARGIN) + REST_SLACK;
}

/**
 * Every tick, before the sim can start it (inputs are applied ahead of the start test): an armed request that has
 * become a doomed change is cancelled. Lane decisions re-check what is armed only at 10 Hz, and a request the sim
 * armed by itself (the second leg of a double, a queued edge, when the change before it ends) starts on the very
 * next tick (final round, R2-CORE-02 route a). After a cancel the lane choice runs again at the next decision.
 * @param {object} D driver state (relations updated at least once)
 * @param {object} me own snapshot car
 * @returns {number} the lane edge to send (the opposite of the armed direction), or 0
 */
export function laneGuard(D, me) {
  const lc = me.lc;
  if (lc.state !== 'ARMED' || !doomedChange(D, me)) return 0;
  const L = D.lane;
  if (lc.count <= 1) {
    L.cancelled = true;
    L.defArmed = false;
  }
  L.evalOnce = true;
  L.guards++;
  return -lc.dir;
}

/** Is car `j` (a relation index) stopped, or slow and braking so hard that it will be within STOP_LOOK_T? */
function stopping(r, j) {
  const v = r.v[j];
  return v < STOPPED_V || (v < STOPPING_V && r.a[j] < 0 && v + r.a[j] * STOP_LOOK_T < STOPPED_V);
}

/**
 * One lane evaluation (10 Hz inside the window of a zone, and once after each corner exit). May set
 * `D.laneEdge` to −1 or +1.
 * @param {object} D driver state
 * @param {object} snap race snapshot
 * @param {object} me own snapshot car
 * @returns {void}
 */
export function laneDecision(D, snap, me) {
  const L = D.lane;
  const brain = D.brain;
  const track = D.track;
  const r = D.rel;
  const P = D.P;
  const sig = D.sig;
  const lanes = track.lanes;
  const Z = brain.Z;
  const idx = D.idx;
  const kz = brain.zoneNext[idx];
  rollZone(D, kz);
  const zone = brain.zones[kz];
  const inWindow = brain.zoneIn[idx] === kz && me.s <= zone.D;
  const dz = inWindow ? 0 : ahead(track.L, me.s, zone.s0);
  const once = L.evalOnce;
  L.evalOnce = false;

  // Cas keeps count of where he is attacked from (section 2): a change started within 20 m behind him.
  if (sig.adaptiveCover) {
    const chg = r.att >= 0 && r.attChanging && r.attGap <= 20 && r.attTo >= 0;
    if (chg && !L.attWasChanging) L.cover[kz * lanes + r.attTo]++;
    L.attWasChanging = chg;
  }

  if (!inWindow && dz > LANE_WINDOW && !once) return;
  if (D.missZone === kz) return;
  if (D.missZone >= 0 && D.missZone !== kz) D.missZone = -1;
  if (L.denied || L.zoneDefended) return;

  const lc = me.lc;
  const st = lc.state;
  let pending = me.lane;
  if (st === 'ARMED') pending = me.lane + lc.dir * lc.count;
  else if (st === 'CHANGING') pending = lc.to + lc.dir * lc.count + L.queued;
  else if (st === 'ABORTING') pending = lc.to + L.queued;
  if (pending < 0) pending = 0; else if (pending >= lanes) pending = lanes - 1;
  const base = st === 'CHANGING' || st === 'ABORTING' ? lc.to : me.lane;
  L.escape = false;

  if (!L.noiseDrawn) {
    L.noiseDrawn = true;
    for (let l = 0; l < lanes; l++) L.noise[l] = D.laneEps > 0 ? D.laneEps * n4(D.rng) : 0;
  }

  // ---- a lapped car holds its lane, or gets off the line for the leader (1.10.4 limit 5) -------------------------
  if (r.lapper >= 0) {
    let want = pending;
    if (st === 'IDLE' && inWindow && r.lapperLane === me.lane && r.lapperGap <= LAPPED_RANGE) {
      const loss = D.plan.laneLossFull[kz];
      let best = -1;
      for (let step = -1; step <= 1; step += 2) {
        const l = me.lane + step;
        if (l < 0 || l >= lanes) continue;
        if (loss[l] >= LAPPED_MAX_LOSS + loss[me.lane]) continue;
        if (r.behindGap[l] < 8 || r.aheadGap[l] < 6) continue;
        if (best < 0 || loss[l] < loss[best]) best = l;
      }
      if (best >= 0) want = best;
    }
    steer(D, me, pending, want, false, base);
    return;
  }

  // ---- J per lane (1.10.1) -------------------------------------------------------------------------------------------
  const plan = D.plan;
  const loss = me.cu >= METER_MAX - 0.5 ? plan.laneLossFull[kz] : plan.laneLoss[kz];
  const sector = brain.sectors[Z > 0 ? kz : 0];
  const horizon = Z > 1 ? ahead(track.L, me.s, brain.zones[(kz + 1) % Z].D) : track.L;
  const range = me.v * 2.5 > 40 ? me.v * 2.5 : 40;
  const co = zone.corner >= 0 ? brain.corners[zone.corner] : null;
  const diveLane = co && co.severity >= 4 && P.dive > 0 && r.aheadAll >= 0 && r.aheadAllGap <= DIVE_RANGE ? co.inside : -1;
  const J = L.J;
  for (let l = 0; l < lanes; l++) {
    let cost = loss[l];
    const j = r.ahead[l];
    if (j >= 0 && stopping(r, j) && r.aheadGap[l] < horizon) {
      // A stopped (or stopping) car further up this lane, before the window of the next zone closes: I could
      // not get round it until then (03 §12), so the lane is as good as blocked. In my own lane that is also a
      // reason to move again in this zone, company or not (R2-CORE-02): getting off a stopped car's lane is
      // no weave.
      cost += STOPPED_COST;
      if (l === base) L.escape = true;
    } else if (j >= 0 && r.aheadGap[l] <= range) {
      const pr = r.pr[j];
      const gap = r.aheadGap[l] > 0 ? r.aheadGap[l] : 0;
      let tl = 0;
      if (pr < 1) {
        const catchDist = gap / (1 - pr);
        if (catchDist < horizon) {
          const vAvg = sector.len / plan.Tsec[kz][l];
          tl = ((horizon - catchDist) / vAvg) * (1 / pr - 1);
        }
      }
      // Freya only goes for a pass that is clearly worth it.
      if (sig.attackLoss && l === base && tl <= sig.attackLoss) tl = 0;
      cost += tl;
      if (gap <= DRAFT_LEN && pr >= 0.97) cost -= DRAFT_GAIN * P.draft;
    }
    // A double change passes through the lanes in between: a stopped car close ahead in one of them would be
    // reached before I am clear of it.
    for (let m = (l > base ? base + 1 : l + 1); m < (l > base ? l : base); m++) {
      const q = r.ahead[m];
      if (q >= 0 && stopping(r, q) && r.aheadGap[m] < LC_LEN * (l > base ? l - base : base - l) + CAR_LEN) {
        cost += STOPPED_COST;
      }
    }
    if (l === diveLane) cost -= DIVE_GAIN * P.dive;
    const dl = l > pending ? l - pending : pending - l;
    J[l] = cost + LANE_SWITCH_COST * dl + L.noise[l];
  }

  let target = pending;
  for (let l = 0; l < lanes; l++) if (J[l] < J[target] - 1e-9) target = l;
  let choice = J[pending] - J[target] > LANE_HYST ? target : pending;
  if (choice !== pending && L.zoneStarts >= 1 && choice === L.lastFrom && J[pending] - J[choice] < RETURN_GAIN) choice = pending;

  // ---- defence (1.10.4) -------------------------------------------------------------------------------------------------
  let defensive = false;
  if (r.underAttack && D.defend > 0 && !me.ghost && L.lapBlocks < P.blockBudget && L.zoneStarts === 0 &&
    !(D.lapNo === 0 && L.zonesSeen <= 1) &&
    !(sig.noDefendWithin && r.attGap < sig.noDefendWithin) &&
    r.attGap >= DEFEND_GAP + DEFEND_GAP_T * (r.attClosing > 0 ? r.attClosing : 0) &&
    !(inWindow && zone.D - me.s < DEFEND_LATE_WINDOW && r.attGap < DEFEND_LATE_RANGE)) {
    const inside = co ? co.inside : -1;
    let defLane = -1;
    if (sig.adaptiveCover) {
      let most = 0;
      for (let l = 0; l < lanes; l++) {
        const c = L.cover[kz * lanes + l];
        if (c > most) {
          most = c;
          defLane = l;
        }
      }
    }
    if (defLane < 0) {
      if (r.attTo >= 0 && !sig.coverInside) defLane = r.attTo;
      else if (r.attLane === base || sig.coverInside) defLane = inside;
    }
    if (defLane >= 0) {
      const gain = sig.mirror ? MIRROR_GAIN : DEFEND_GAIN * D.defend;
      // The same choice again with the cover credited to one lane.
      let t2 = pending;
      let best = J[pending] - (pending === defLane ? gain : 0);
      for (let l = 0; l < lanes; l++) {
        const v = J[l] - (l === defLane ? gain : 0);
        if (v < best - 1e-9) {
          best = v;
          t2 = l;
        }
      }
      const jp = J[pending] - (pending === defLane ? gain : 0);
      const choice2 = jp - best > LANE_HYST ? t2 : pending;
      if (choice2 !== choice) {
        // One move only: a defensive change is a single lane step.
        choice = choice2 > base ? base + 1 : (choice2 < base ? base - 1 : base);
        if (st !== 'IDLE') choice = pending;
        defensive = choice !== pending;
      }
    }
  }
  // Getting off a stopped car's lane (R2-CORE-02): when the step towards the best lane is not safe now, the
  // best lane on the other side will do, so long as it is still clearly better than staying.
  if (L.escape && !defensive && st === 'IDLE' && choice !== pending) {
    const dir = choice > base ? 1 : -1;
    const first = base + dir;
    if (chopped(D, me, first, -1) || unsafeAhead(D, me, first)) {
      let alt = -1;
      for (let l = 0; l < lanes; l++) {
        if ((l - base) * dir >= 0 || J[pending] - J[l] <= LANE_HYST) continue;
        if (alt < 0 || J[l] < J[alt]) alt = l;
      }
      if (alt >= 0) choice = alt;
    }
  }
  steer(D, me, pending, choice, defensive, base);
}

/**
 * Turn "I want to end up in lane `want`" into at most one lane edge, inside the politeness rules: no chop, one
 * change per zone while under attack, an armed request is cancelled when it has become a chop.
 */
function steer(D, me, pending, want, defensive, base) {
  const L = D.lane;
  const r = D.rel;
  const lc = me.lc;
  const st = lc.state;
  const lanes = D.track.lanes;
  let goal = want;
  // With a car close behind: one lane change per zone, no doubles, no weaving (1.10.4 limit 1).
  const crowded = r.underAttack || r.company;

  // Re-check what is already armed: a request that has become a chop (or a block that no longer keeps the
  // gap of limit 3) is cancelled.
  if (st === 'ARMED') {
    const first = me.lane + lc.dir;
    let bad = first >= 0 && first < lanes &&
      (chopped(D, me, first, L.defArmed ? r.att : -1) || unsafeAhead(D, me, first) || doomedChange(D, me));
    if (L.defArmed && r.att >= 0 && r.attGap < DEFEND_GAP + DEFEND_GAP_T * (r.attClosing > 0 ? r.attClosing : 0)) bad = true;
    if (bad) goal = me.lane;
    // A double that was armed before the car behind arrived is cut back to a single change, and so is one whose
    // second leg would be doomed in the lane in between; after one change in this zone a second one is cancelled.
    else if ((crowded || r.companyFar || doomedFrom(D, me, first, LC_LEN)) && lc.count >= 2) goal = me.lane + lc.dir;
    else if (crowded && L.zoneStarts >= 1 && !L.escape && inStartWindow(D, me)) goal = me.lane;
  }
  if (goal === pending) return;
  const dir = goal > pending ? 1 : -1;

  if (st === 'CHANGING' || st === 'ABORTING') {
    // One queued edge at most; it is applied when the change ends. Never with a car close behind, and never
    // back the way the change is going: that is a weave, and a queued edge cannot be taken back once the lane
    // it leads into has turned bad (R2-CORE-02: back into a stopped car's lane). It is decided again at the end.
    if (L.queued !== 0 || crowded || r.companyFar || L.zoneStarts >= LC_MAX_PER_ZONE) return;
    if (st === 'CHANGING' && dir !== lc.dir) return;
    const next = lc.to + dir;
    if (next < 0 || next >= lanes || chopped(D, me, next, -1) || unsafeAhead(D, me, next)) return;
    // ... and not when that step would be doomed from the lane this change ends in.
    if (doomedFrom(D, me, lc.to, (1 - lc.u) * LC_LEN)) return;
    L.queued = dir;
    D.laneEdge = dir;
    return;
  }
  if (st === 'ARMED') {
    if (dir === lc.dir) {
      // Extending to a double change: not with a car close behind, and not into a chop.
      if (lc.count >= 2 || crowded || r.companyFar) return;
      const second = me.lane + 2 * dir;
      if (second < 0 || second >= lanes || chopped(D, me, second, -1) || unsafeAhead(D, me, second)) return;
      if (doomedFrom(D, me, me.lane + dir, LC_LEN)) return;
      D.laneEdge = dir;
    } else {
      if (lc.count <= 1) {
        L.cancelled = true;
        L.defArmed = false;
      }
      D.laneEdge = dir;
    }
    return;
  }
  // IDLE: arm the first step.
  if (L.zoneStarts >= LC_MAX_PER_ZONE) return;
  if (crowded && L.zoneStarts >= 1 && !L.escape && inStartWindow(D, me)) return;
  const first = base + dir;
  if (first < 0 || first >= lanes) return;
  if (chopped(D, me, first, defensive ? r.att : -1) || unsafeAhead(D, me, first) || doomedChange(D, me)) return;
  // A defensive move never goes onto a car that is alongside (limit 3); otherwise the sim's clear test decides.
  if (defensive && (r.behindGap[first] < 0.5 || r.aheadGap[first] < 0.5)) return;
  if (defensive) L.defArmed = true;
  D.laneEdge = dir;
}
