// Voltline — who is where around an AI driver (03-competitive.md §1.9, §1.10): the lead car it follows, the
// nearest car ahead and behind in every lane, the attacker behind, and each rival's pace against the driver's
// own flying profile. Everything here comes from the delayed view of perception.js.

import { CAR_LEN, CONTACT_DD, DT, LC_LEN } from '../constants.js';
import { quintic } from '../math.js';
import { setLead } from './forward.js';
import { makeView } from './perception.js';
import {
  AI_DECISION_TICKS, LEAD_RANGE, NO_PUNT_LOOK, PUSH_CLOSING, BUMP_CLOSING, BUMP_INTERVAL, BUMP_CORNER_MARGIN,
  ATTACK_RANGE, ATTACK_CLOSING, ATTACK_NEAR, DEFEND_EXTRA_DELAY,
} from './constants.js';

const FAR = 1e9;
const PR_TAU = 2.0;
const PR_WARMUP = 2.5;
const DEF_EXTRA = Math.round(DEFEND_EXTRA_DELAY / (AI_DECISION_TICKS * DT));
/** The lead car is predicted at (its pace ratio − this) × my braking curve, never below LEAD_PACE_MIN × it. */
const LEAD_PACE_MARGIN = 0.03;
const LEAD_PACE_MIN = 0.80;
/** A car this close behind (bumper to bumper, metres) is company: no second lane change in a zone. */
const COMPANY_RANGE = 28;
/** A double change takes two car lengths of time more: it is only started with nobody inside this range. */
const COMPANY_FAR = 45;
/** Lane changes of cars within LANE_SEE_RANGE m are seen after this many decision ticks at most (0.1 s). */
const LANE_SEE_TICKS = 3;
const LANE_SEE_RANGE = 40;
const laneView = { lane: 0, to: -1, changing: false };
/** Chain braking: how far ahead of my lead car another car matters (metres, or seconds of its speed). */
const CHAIN_RANGE = 40;
const CHAIN_T_RANGE = 1.5;
/** ... what my lead car is taken to keep behind it, its reaction time, its margin, how early I count it braking. */
const CHAIN_GAP = 3.0;
const CHAIN_REACT = 0.40;
const CHAIN_SAFETY = 1.15;
const CHAIN_MARGIN = 1.0;
/** ... the share of my own deceleration it is taken to brake with, and how the car two up is extrapolated. */
const CHAIN_DECEL = 0.9;
const CHAIN_DECEL_T = 0.25;
const CHAIN_LOOK_T = 0.18;
/** A lead car may lift this many seconds of travel before my braking curve says it must (pulse granularity,
 * weaker brake confidence). */
const LEAD_PULSE_T = 0.18;
/** Each car queued within QUEUE_RANGE m ahead of my lead makes it brake this many metres earlier. */
const QUEUE_SHIFT = 8;
const QUEUE_RANGE = 30;
const QUEUE_MAX = 3;

/** Roxy's bump window restarts when the gap she perceives is below this (touching), metres. */
const BUMP_TOUCH = 0.1;
/** Her bump window closes this many seconds of travel before the corner margin of 03 §2 is reached. */
const BUMP_LEAD_T = 0.3;

/** Extra room when deciding that I will be clear of a car sideways before I reach it, metres. */
const CLEAR_MARGIN = 1.0;

/**
 * How far I still travel in a lane change (including the legs still queued of a double) before my lateral
 * offset is CONTACT_DD clear of a car at offset `dOther` for good. Returns −1 when that car can never be
 * touched on my path, FAR when it sits within contact distance of the lane I end in.
 * @param {object} track compiled Track
 * @param {object} me own snapshot car (lc.state CHANGING or ABORTING)
 * @param {number} dOther the other car's lateral offset
 * @returns {number} metres of travel
 */
export function clearDistance(track, me, dOther) {
  const lc = me.lc;
  const offs = track.offsets;
  const lanes = track.lanes;
  let last = lc.to;
  if (lc.state === 'CHANGING' && lc.count > 0) {
    last = lc.to + lc.dir * lc.count;
    if (last < 0) last = 0; else if (last >= lanes) last = lanes - 1;
  }
  const dEnd = offs[last];
  let toEnd = dEnd - dOther;
  if (toEnd < 0) toEnd = -toEnd;
  if (toEnd < CONTACT_DD) return FAR;
  const sgn = dEnd > me.d ? 1 : -1;
  if ((dOther - dEnd) * sgn > 0) return -1;
  if ((me.d - dOther) * sgn >= CONTACT_DD) return 0;
  const dTarget = dOther + sgn * CONTACT_DD;
  let dist = 0;
  let from = lc.from;
  let to = lc.to;
  let u0 = lc.u;
  for (;;) {
    const dF = offs[from];
    const dT = offs[to];
    if ((dT - dTarget) * sgn >= 0) {
      // Solve quintic(u) = q on [u0, 1] by bisection (quintic is monotonic).
      const q = (dTarget - dF) / (dT - dF);
      let lo = u0;
      let hi = 1;
      for (let it = 0; it < 24; it++) {
        const mid = 0.5 * (lo + hi);
        if (quintic(mid) < q) lo = mid; else hi = mid;
      }
      return dist + (hi - u0) * LC_LEN;
    }
    dist += (1 - u0) * LC_LEN;
    if (to === last) return FAR;
    from = to;
    to += lc.dir;
    u0 = 0;
  }
}

/**
 * Allocate the relation tables of one driver.
 * @param {number} n cars in the race
 * @param {number} lanes lanes of the track
 * @returns {object} see the field comments in the source
 */
export function createRelations(n, lanes) {
  return {
    n,
    time: 0,                                 // race time these tables were taken at (one decision tick)
    view: makeView(),
    viewD: makeView(),
    // Per car, from the delayed view advanced to now.
    gap: new Float64Array(n),                // signed centre-to-centre distance (positive = ahead of me)
    v: new Float64Array(n),
    a: new Float64Array(n),                  // perceived acceleration (m/s²)
    s: new Float64Array(n),
    d: new Float64Array(n),                  // lateral offset
    p: new Float64Array(n),
    lane: new Int8Array(n),
    to: new Int8Array(n),
    tang: new Uint8Array(n),
    changing: new Uint8Array(n),
    boosting: new Uint8Array(n),
    pr: new Float64Array(n).fill(1),         // pace ratio: 2-second average of v / my flying speed there
    seen: new Uint8Array(n),
    // The car I follow.
    lead: -1, leadGap: FAR, leadV: 0, leadA: 0, leadS: 0,
    // Nearest tangible car ahead / behind per lane (bumper gaps; a negative gap behind = alongside).
    ahead: new Int8Array(lanes).fill(-1), aheadGap: new Float64Array(lanes).fill(FAR),
    behind: new Int8Array(lanes).fill(-1), behindGap: new Float64Array(lanes).fill(FAR),
    aheadAll: -1, aheadAllGap: FAR,
    // The nearest car behind on my lap, seen with the extra defence delay.
    att: -1, attGap: FAR, attClosing: 0, attLane: -1, attTo: -1, attChanging: false, attArmed: false,
    attBoosting: false, attV: 0, underAttack: false, company: false, companyFar: false,
    // A car that is lapping me (a lap ahead, right behind me).
    lapper: -1, lapperGap: FAR, lapperLane: -1,
  };
}

/**
 * Refresh every relation from the perception ring (once per decision tick).
 * @param {object} D driver state
 * @param {object} snap race snapshot
 * @param {object} me own snapshot car
 * @returns {void}
 */
export function updateRelations(D, snap, me) {
  const r = D.rel;
  const per = D.per;
  const track = D.track;
  const view = r.view;
  const n = r.n;
  const self = D.carIndex;
  const lanes = track.lanes;
  const myLane = me.lane;
  const st = me.lc.state;
  // While changing, the lane I am heading for is mine; a car in the lane I am leaving only while it is still
  // within contact distance sideways (contact is by lateral offset, 01 §6.1, and I am moving away from it).
  const changingLane = st === 'CHANGING' || st === 'ABORTING';
  const warm = snap.time >= PR_WARMUP;
  const alpha = (AI_DECISION_TICKS * DT) / PR_TAU;
  const vFly = D.prof.vFly;

  r.time = snap.time;
  r.lead = -1;
  r.leadGap = FAR;
  r.aheadAll = -1;
  r.aheadAllGap = FAR;
  for (let l = 0; l < lanes; l++) {
    r.ahead[l] = -1;
    r.aheadGap[l] = FAR;
    r.behind[l] = -1;
    r.behindGap[l] = FAR;
  }
  let nearB = -1;
  let nearBGap = FAR;

  for (let j = 0; j < n; j++) {
    if (j === self) continue;
    per.read(j, D.delayP, view);
    r.tang[j] = view.tangible ? 1 : 0;
    if (!view.tangible) continue;
    const g = per.gapTo(me, view);
    r.gap[j] = g;
    r.v[j] = view.v;
    r.a[j] = view.a;
    r.s[j] = view.s;
    r.d[j] = view.d;
    r.p[j] = view.p;
    r.lane[j] = view.lane;
    r.to[j] = view.changing ? view.to : -1;
    r.changing[j] = view.changing ? 1 : 0;
    r.boosting[j] = view.boosting ? 1 : 0;

    // Pace against my own flying speed where it is (1.10.2).
    let i = Math.floor(view.s / track.ds);
    if (i >= track.N) i = track.N - 1;
    let ratio = view.v / vFly[view.lane][i];
    if (ratio < 0.5 || view.v < 5) ratio = 0.5; else if (ratio > 1.15) ratio = 1.15;
    if (!warm) {
      r.pr[j] = 1;
    } else if (r.seen[j] === 0) {
      r.seen[j] = 1;
      r.pr[j] = ratio;
    } else if (view.v < 5) {
      r.pr[j] = 0.5;
    } else {
      r.pr[j] += (ratio - r.pr[j]) * alpha;
    }

    const bumper = (g > 0 ? g : -g) - CAR_LEN;
    // Which lane it claims: a nearby car that pulls out is noticed within a tenth of a second.
    let la = view.lane;
    let lb = view.changing ? view.to : -1;
    if (D.delayP > LANE_SEE_TICKS && bumper < LANE_SEE_RANGE) {
      per.lanes(j, LANE_SEE_TICKS, laneView);
      la = laneView.lane;
      lb = laneView.changing ? laneView.to : -1;
      r.lane[j] = la;
      r.to[j] = lb;
      r.changing[j] = laneView.changing ? 1 : 0;
    }
    if (g > 0) {
      if (bumper < r.aheadGap[la]) {
        r.aheadGap[la] = bumper;
        r.ahead[la] = j;
      }
      if (lb >= 0 && lb !== la && bumper < r.aheadGap[lb]) {
        r.aheadGap[lb] = bumper;
        r.ahead[lb] = j;
      }
      if (bumper < r.aheadAllGap) {
        r.aheadAllGap = bumper;
        r.aheadAll = j;
      }
      let dd = view.d - me.d;
      if (dd < 0) dd = -dd;
      let mine;
      if (changingLane) {
        // Contact is by lateral offset: a car I am moving away from sideways is mine only if I would reach it
        // before I am clear of it (it may be stopped on the lane I leave, 03 §12).
        // Already clear sideways (cd 0) is clear for good: a car alongside or just ahead in the lane I leave
        // is no lead any more, or I would stand beside it half-way across two lanes (R2-CORE-02).
        const cd = clearDistance(track, me, view.d);
        if (cd <= 0) mine = false;
        else if (cd === FAR) mine = true;
        else {
          const vMe = me.v > 1 ? me.v : 1;
          const rel = view.v < vMe ? cd * (1 - view.v / vMe) : 0;
          mine = bumper <= rel + CLEAR_MARGIN;
        }
      } else {
        mine = la === myLane || lb === myLane || dd < CONTACT_DD;
      }
      if (mine && bumper < r.leadGap && g <= LEAD_RANGE + CAR_LEN) {
        r.lead = j;
        r.leadGap = bumper;
        r.leadV = view.v;
        r.leadA = view.a;
        r.leadS = view.s;
      }
    } else {
      if (bumper < r.behindGap[la]) {
        r.behindGap[la] = bumper;
        r.behind[la] = j;
      }
      if (lb >= 0 && lb !== la && bumper < r.behindGap[lb]) {
        r.behindGap[lb] = bumper;
        r.behind[lb] = j;
      }
      if (bumper < nearBGap) {
        nearBGap = bumper;
        nearB = j;
      }
    }
  }

  // Company: any car close behind. With company a driver makes one lane change per zone at most (1.10.4
  // limit 1 read strictly: closing speed is not judged, a perceived speed is too stale for that).
  r.company = nearB >= 0 && nearBGap <= COMPANY_RANGE;
  r.companyFar = nearB >= 0 && nearBGap <= COMPANY_FAR;
  // The car behind, as the defence sees it: later by 0.10 s on top of the perception delay (1.10.4 limit 7).
  r.att = -1;
  r.attGap = FAR;
  r.underAttack = false;
  r.lapper = -1;
  r.lapperGap = FAR;
  if (nearB >= 0 && nearBGap < 60) {
    const vd = per.read(nearB, D.delayP + DEF_EXTRA, r.viewD);
    if (vd.tangible) {
      const g = per.gapTo(me, vd);
      const gapB = -g - CAR_LEN;
      const dp = vd.p - me.p;
      const half = 0.5 * track.L;
      if (dp > half) {
        r.lapper = nearB;
        r.lapperGap = gapB;
        r.lapperLane = vd.lane;
      } else if (dp > -half && g < 0) {
        r.att = nearB;
        r.attGap = gapB;
        r.attV = vd.v;
        r.attClosing = vd.v - me.v;
        r.attLane = vd.lane;
        r.attChanging = vd.changing;
        r.attArmed = vd.armed;
        r.attTo = vd.changing || vd.armed ? vd.to : -1;
        r.attBoosting = vd.boosting;
        r.underAttack = (gapB <= ATTACK_RANGE && r.attClosing > ATTACK_CLOSING) || gapB <= ATTACK_NEAR;
      }
    }
  }
}

/**
 * The following rule of 1.9: fill the lead-car part of the forward model for this decision.
 * @param {object} D driver state
 * @param {object} me own snapshot car
 * @returns {void}
 */
export function followRule(D, me) {
  const r = D.rel;
  const track = D.track;
  const brain = D.brain;
  const sig = D.sig;
  const idx = D.idx;
  let gMin = sig.gMin !== undefined ? sig.gMin : 1.0 + 2.0 * (1 - D.aggr);
  const kGap = 0.25 + 0.35 * (1 - D.aggr);
  // Inside a braking zone: my braking curve 30 m ahead is below my speed.
  let i = Math.floor((me.s + NO_PUNT_LOOK) / track.ds) % track.N;
  if (i < 0) i += track.N;
  const braking = D.prof.vBrake[me.lane][i] * D.f < me.v;
  D.braking = braking;
  let free = -1;
  if (!braking && r.lead >= 0 && !D.isTraffic && (D.pusher || sig.bump) && brain.straight[idx] >= 60) {
    // Push band (pushers) and Roxy's bump: only with the next 60 m straight, and (R1-CORE-04) never within
    // braking distance + 40 m of the next corner, so that the contact is over and the gap re-opened before
    // anybody brakes (03 states the corner margin for the bump; for the push it keeps "no stability loss").
    const c = brain.cornerNext[idx];
    let ok = true;
    let okBump = true;
    if (c >= 0) {
      let ia = Math.floor(brain.corners[c].sApex / track.ds);
      if (ia >= track.N) ia = track.N - 1;
      const vc = D.prof.vLim[me.lane][ia];
      const bd = me.v > vc ? (me.v * me.v - vc * vc) / (2 * (D.statsB.brake + D.stats.c0)) : 0;
      ok = brain.toCorner[idx] > bd + BUMP_CORNER_MARGIN;
      // The window is judged now, but a bump lands a moment later: Roxy's shuts BUMP_LEAD_T of travel early so
      // that a bump started inside it still lands beyond 03 §2's margin (final round: two of seven landed 34-39 m
      // out). The push keeps the plain margin: a push-band lean that ends just after it still has the 60 m
      // straight of 03 §1.9 left, and with the lead too a pusher seldom got to touch at all.
      okBump = brain.toCorner[idx] > bd + BUMP_CORNER_MARGIN + me.v * BUMP_LEAD_T;
    }
    if (ok && D.pusher) {
      free = PUSH_CLOSING;
      gMin = 0;
    }
    if (okBump && sig.bump && D.time - D.lastBump >= BUMP_INTERVAL) {
      free = BUMP_CLOSING;
      gMin = 0;
    }
  }
  // A bump is counted when it happens (touching, closing above the push band), not when it nearly happens:
  // a near miss used to close Roxy's 8 s window before any contact (R1-CORE-04).
  if (r.lead >= 0 && r.leadGap < BUMP_TOUCH && me.v - r.leadV > 1.5) D.lastBump = D.time;
  // A lead that has been slower than my flying pace is expected to brake earlier and deeper than I would.
  let k = 1;
  if (r.lead >= 0) {
    k = r.pr[r.lead] - LEAD_PACE_MARGIN;
    if (k > 1) k = 1; else if (k < LEAD_PACE_MIN) k = LEAD_PACE_MIN;
  }
  // It may also brake before my own curve says: it lifts up to a pulse early, and if it is itself queued
  // behind other cars it has to brake a car length and a gap earlier for each of them.
  let look = 0;
  if (r.lead >= 0 && free < 0) {
    look = r.leadV * LEAD_PULSE_T;
    let cur = r.lead;
    for (let q = 0; q < QUEUE_MAX; q++) {
      let next = -1;
      let best = QUEUE_RANGE;
      for (let j = 0; j < r.n; j++) {
        if (j === cur || j === D.carIndex || r.tang[j] === 0 || r.lane[j] !== r.lane[cur]) continue;
        const g = r.gap[j] - r.gap[cur];
        if (g > 0 && g < best) {
          best = g;
          next = j;
        }
      }
      if (next < 0) break;
      look += QUEUE_SHIFT;
      cur = next;
    }
  }
  const decel = D.statsB.brake + D.stats.c0;
  // Inside the contact band the lead's speed is also advanced over the perception delay when it was seen
  // accelerating (perception.js only advances braking): otherwise a car pulling away out of a corner reads
  // ~0.5 m/s slow and a pusher lifts before it ever touches (R1-CORE-04). Outside the band: as before.
  let vLead = r.leadV;
  if (free >= 0 && r.lead >= 0 && r.leadA > 0) vLead += r.leadA * D.delayP * AI_DECISION_TICKS * DT;
  setLead(D.ctx.lead, r.lead >= 0, r.leadGap, vLead, r.leadA, r.leadS, gMin, kGap, braking, free, decel, k, look);
  if (r.lead >= 0 && free < 0) chainBrake(D, decel);
}

/**
 * Two cars up: if the car I follow is itself running up behind another car it will have to brake for it, well
 * before any corner asks it to and before I could see it happen. Work out the fastest it can be going and
 * still slow down behind that car (the same sum my own forward model does); if it is above that, take it
 * as braking from now on, down to that car's speed.
 */
function chainBrake(D, decel) {
  const r = D.rel;
  const track = D.track;
  const L = r.lead;
  const range = r.leadV * CHAIN_T_RANGE > CHAIN_RANGE ? r.leadV * CHAIN_T_RANGE : CHAIN_RANGE;
  let next = -1;
  let best = range;
  for (let j = 0; j < r.n; j++) {
    if (j === L || j === D.carIndex || r.tang[j] === 0) continue;
    if (r.lane[j] !== r.lane[L] && r.to[j] !== r.lane[L]) continue;
    const g = r.gap[j] - r.gap[L];
    if (g > 0 && g < best) {
      best = g;
      next = j;
    }
  }
  if (next < 0) return;
  const lane = r.lane[L];
  const f = D.f;
  const tb = D.prof.vBrake[lane];
  // The car two up: its speed, a little lower if I saw it braking, never above my braking curve where it is.
  let v2 = r.v[next] + (r.a[next] < 0 ? r.a[next] * CHAIN_DECEL_T : 0);
  if (v2 < 0) v2 = 0;
  let s2 = r.s[next] + CHAIN_LOOK_T * r.v[next];
  if (s2 >= track.L) s2 -= track.L;
  let i2 = Math.floor(s2 / track.ds);
  if (i2 >= track.N) i2 = track.N - 1;
  if (f * tb[i2] < v2) v2 = f * tb[i2];
  let i0 = Math.floor(r.s[next] / track.ds);
  if (i0 >= track.N) i0 = track.N - 1;
  let vc = f * D.prof.vAhead[lane][i0];
  if (vc > v2) vc = v2;
  const vL = r.leadV;
  if (vL <= v2) return;
  const room = best - CAR_LEN - CHAIN_GAP - CHAIN_REACT * (vL - v2);
  let bound = v2;
  if (room > 0) {
    const dv = v2 - vc;
    bound = vc + Math.sqrt(dv * dv + (2 * decel * room) / CHAIN_SAFETY);
  }
  if (vL > bound - CHAIN_MARGIN) {
    const lead = D.ctx.lead;
    const a = -CHAIN_DECEL * decel;
    if (lead.a > a) lead.a = a;
    lead.vFloor = v2;
  }
}
