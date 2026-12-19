// Voltline — the AI's forward model (03-competitive.md §1.5): "can I afford this pulse?". It steps the sim's own
// longitudinal model (stepLongitudinal, the function the race calls) from the car's present state through the
// throttle sequence the driver is about to commit to, then through a release, and checks the corner limit, the
// braking curve and the gap to the car ahead on the way. The boost window test of 1.11 is the same function with
// the burst switched on and a longer pulse.

import { DT, CAR_LEN } from '../constants.js';
import { stepLongitudinal } from '../sim/physics.js';
import { AI_OWN_LAT, AI_HORIZON_TICKS, NO_PUNT_GAP } from './constants.js';

const X = { v: 0, motor: 0, brakeLvl: 0, tRel: 0, boostT: 0, launchMul: 1, launchT: 0, a: 0 };
const ENV = { draft: 0, grade: 0, scrub: 0 };
const EPS_V = 1e-6;
/** A lead car seen braking is predicted to keep braking down to this share of my own braking curve there. */
const LEAD_DECEL_FLOOR = 0.80;
/** Margin on the room needed to slow to the lead car's speed. */
const STOP_SAFETY = 1.15;
/** Closing speeds below this are "not closing" (m/s). */
const CLOSE_EPS = 0.05;

/**
 * Forward-simulate a throttle plan and report whether it stays inside the driver's limits.
 *
 * The plan: for the first AI_OWN_LAT ticks the throttle levels already queued (`ctx.queued`), then released
 * until tick `pressAt`, pressed until tick `releaseAt`, then released for good. After every step the speed must
 * not exceed `f·vLim` at the new station and the predicted gap to the lead car must not fall below the desired
 * gap. Once the brake is fully built after the final release the answer is whether the speed is back under the
 * braking curve (looked up `eb` seconds of travel behind the car: a late braker reads the curve late) and
 * whether the car could still stop short of the lead car. If neither happens inside the horizon the plan is fine.
 *
 * @param {object} ctx the driver's forward-model context:
 *   track, N, ds, L; stats (CarStats whose `brake` is already multiplied by β); grade (Float64Array from track);
 *   kGeom; vLim / vBrake / vAhead (per-lane tables); lanes (Int8Array of the lanes to take the minimum over), nLanes
 *   (how many of them count from the start), nLanesLate + lateDist (lanes that count once `lateDist` metres
 *   have been driven: the target of an armed lane change); d (lateral offset); vCap (absolute cap, Infinity
 *   for none); queued (Uint8Array(AI_OWN_LAT)); lead: { on, gap, v, a, s, gMin, kGap, free, floor, decel, k, look, vFloor }
 *   (vFloor: a lead car that brakes for the car ahead of IT is taken down to this speed)
 * @param {object} me own car from the snapshot (v, s, motor, brakeLvl, tRel, boostT, launchMul, launchT, draft)
 * @param {number} f speed factor (1.7)
 * @param {number} eb brake-point timing error, seconds (positive = late)
 * @param {number} pressAt first pressed tick offset (≥ AI_OWN_LAT)
 * @param {number} releaseAt first released tick offset after the press
 * @param {number} [boostAdd] seconds of burst added at tick 0 (boost window test)
 * @param {number} [horizon] last tick offset simulated (default AI_HORIZON_TICKS, never less than releaseAt + 36)
 * @returns {boolean}
 */
export function feasible(ctx, me, f, eb, pressAt, releaseAt, boostAdd, horizon) {
  const stats = ctx.stats;
  const N = ctx.N;
  const ds = ctx.ds;
  const L = ctx.L;
  const grade = ctx.grade;
  const kGeom = ctx.kGeom;
  const d = ctx.d;
  const vCap = ctx.vCap;
  const lanes = ctx.lanes;
  const vLimT = ctx.vLim;
  const vBrakeT = ctx.vBrake;
  const nEarly = ctx.nLanes;
  const nLate = ctx.nLanesLate;
  const lateDist = ctx.lateDist;
  const lead = ctx.lead;

  X.v = me.v;
  X.motor = me.motor;
  X.brakeLvl = me.brakeLvl;
  X.tRel = me.tRel;
  X.boostT = me.boostT + (boostAdd > 0 ? boostAdd : 0);
  X.launchMul = me.launchMul;
  X.launchT = me.launchT;
  ENV.draft = me.draft;
  ENV.scrub = 0;

  let s = me.s;
  let dist = 0;
  let last = releaseAt + 36;
  const hz = horizon === undefined ? AI_HORIZON_TICKS : horizon;
  if (last < hz) last = hz;

  const leadOn = lead.on;
  let gap = lead.gap;
  let vL = lead.v;
  const vL0 = lead.v;
  let sL = lead.s;
  const aL = lead.a;
  const kLead = lead.k;
  const leadLook = lead.look;
  const leadFloor = lead.vFloor;
  const vAheadT = ctx.vAhead;
  const laneLead = lanes[0];

  for (let k = 0; k <= last; k++) {
    const thr = k < AI_OWN_LAT ? ctx.queued[k] === 1 : (k >= pressAt && k < releaseAt);
    let u = s / ds;
    let i = Math.floor(u);
    if (i >= N) i = N - 1;
    ENV.grade = grade[i];
    stepLongitudinal(stats, X, thr, ENV, DT);
    const step = X.v * DT;
    dist += step;
    s += step / (1 - d * kGeom[i]);
    if (s >= L) s -= L;

    u = s / ds;
    i = Math.floor(u);
    if (i >= N) i = N - 1;
    const fr = u - i;
    const j = i + 1 === N ? 0 : i + 1;
    const n = dist >= lateDist ? nLate : nEarly;
    let lim = Infinity;
    for (let q = 0; q < n; q++) {
      const t = vLimT[lanes[q]];
      const val = t[i] + (t[j] - t[i]) * fr;
      if (val < lim) lim = val;
    }
    lim *= f;
    if (lim > vCap) lim = vCap;
    if (X.v > lim + EPS_V) return false;

    let gDes = 0;
    if (leadOn) {
      // The lead car slows for the corner at least as I would: it is never predicted above my braking curve
      // at its station, scaled by its pace against mine (a slower driver brakes earlier). If I saw it
      // slowing it keeps slowing, but only down to a share of that curve: a car that brakes for a corner
      // does not brake to a stop.
      let ul = sL / ds;
      let il = Math.floor(ul);
      if (il >= N) il = N - 1;
      // ... and it may brake a little before I would: my curve is read `look` metres further on.
      let sb = sL + leadLook;
      if (sb >= L) sb -= L;
      const ub = sb / ds;
      let ib = Math.floor(ub);
      if (ib >= N) ib = N - 1;
      const tb = vBrakeT[laneLead];
      let vb = f * (tb[ib] + (tb[ib + 1 === N ? 0 : ib + 1] - tb[ib]) * (ub - ib));
      if (vb > vCap) vb = vCap;
      if (aL < 0) {
        let fl = LEAD_DECEL_FLOOR * vb;
        if (fl > leadFloor) fl = leadFloor;
        if (vL > fl) {
          vL += aL * DT;
          if (vL < fl) vL = fl;
        }
      }
      const bound = kLead * vb;
      const vl = vL < bound ? vL : bound;
      sL += (vl * DT) / (1 - d * kGeom[il]);
      if (sL >= L) sL -= L;
      gap += (vl - X.v) * DT;
      const closing = X.v - vl;
      // The gap asked for grows with how much faster I am than the lead car was at the place where I am now
      // (its speed, or my braking curve here if that is lower). Two cars slowing along the same curve close
      // on each other without either being the faster one; that is left to the stopping test below.
      let vRef = kLead * f * (tb[i] + (tb[j] - tb[i]) * fr);
      if (vRef > vL0) vRef = vL0;
      const faster = X.v - (vRef > vl ? vRef : vl);
      const free = lead.free;
      if (closing <= free) {
        gDes = lead.floor;
      } else {
        gDes = lead.gMin + lead.kGap * (faster > free ? faster - (free > 0 ? free : 0) : 0);
        if (gDes < lead.floor) gDes = lead.floor;
      }
      // Too close only counts while I am closing faster than contact is accepted (free: pushers 1.2 m/s, Roxy's
      // bump 3 m/s, 1.9; −1 for everyone else, so any closing above CLOSE_EPS): a car that pulls away is not
      // braked for, and inside the push band a pusher may run up to it and lean on it.
      const band = free > CLOSE_EPS ? free : CLOSE_EPS;
      if (gap < gDes && closing > band) return false;
      if (closing > (free > 0 ? free : 0) && !thr && k >= releaseAt && X.brakeLvl >= 1) {
        // Could I still slow to its speed (plus the accepted contact speed) in the room that is left? Both cars
        // brake alike; the lead car stops braking at the lowest speed its coming corner asks for (vc), I carry
        // on down to that speed: the gap shrinks by (v − vl)(v + vl − 2·vc) / 2a. (vc = vl: a car at steady
        // speed; vc = 0: one that brakes to a stop.) The room is measured to the minimum gap. With a contact
        // band the lead is taken `free` m/s faster than it is: I only have to be down to that at contact.
        const fr0 = free > 0 ? free : 0;
        const vt = vl + fr0;
        let vc = kLead * f * vAheadT[laneLead][il] + fr0;
        if (vc > vt) vc = vt;
        if (gap - lead.gMin < STOP_SAFETY * (X.v - vt) * (X.v + vt - 2 * vc) / (2 * lead.decel)) return false;
      }
    }

    if (!thr && k >= releaseAt && X.brakeLvl >= 1) {
      let sb = s - X.v * eb;
      if (sb < 0) sb += L; else if (sb >= L) sb -= L;
      const ub = sb / ds;
      let ib = Math.floor(ub);
      if (ib >= N) ib = N - 1;
      const fb = ub - ib;
      const jb = ib + 1 === N ? 0 : ib + 1;
      let vb = Infinity;
      for (let q = 0; q < n; q++) {
        const t = vBrakeT[lanes[q]];
        const val = t[ib] + (t[jb] - t[ib]) * fb;
        if (val < vb) vb = val;
      }
      vb *= f;
      if (vb > vCap) vb = vCap;
      return X.v <= vb + EPS_V;
    }
  }
  return true;
}

/**
 * Fill the lead-car part of a forward-model context from the driver's following rule (1.9).
 * @param {object} lead ctx.lead (mutated)
 * @param {boolean} on whether there is a lead car
 * @param {number} gap bumper-to-bumper gap now, metres
 * @param {number} v its perceived speed
 * @param {number} a its perceived acceleration (only negative values are used)
 * @param {number} s its perceived station now
 * @param {number} gMin minimum gap, metres
 * @param {number} kGap seconds of gap per m/s of closing speed
 * @param {boolean} braking inside a braking zone: the no-punt gap applies
 * @param {number} free closing speed below which contact is accepted (pushers 1.2, Roxy's bump 3.0, else −1)
 * @param {number} decel deceleration the driver counts on, m/s²
 * @param {number} [k] the lead's pace against my own profile (≤ 1): scales my braking curve when predicting it
 * @param {number} [look] metres by which the lead may brake before I would (my reaction time at its speed)
 * @returns {object} lead
 */
export function setLead(lead, on, gap, v, a, s, gMin, kGap, braking, free, decel, k, look) {
  lead.k = k === undefined ? 1 : k;
  lead.look = look === undefined ? 0 : look;
  lead.vFloor = Infinity;
  lead.on = on;
  lead.gap = gap;
  lead.v = v;
  lead.a = a < 0 ? a : 0;
  lead.s = s;
  lead.gMin = braking && gMin < NO_PUNT_GAP ? NO_PUNT_GAP : gMin;
  lead.kGap = kGap;
  lead.free = braking ? -1 : free;
  lead.floor = lead.free >= 0 ? 0 : lead.gMin;
  lead.decel = decel;
  return lead;
}

/**
 * A fresh forward-model context for one driver.
 * @param {object} track compiled Track
 * @param {object} statsB CarStats with `brake` multiplied by the driver's β
 * @param {{ vLim: Float64Array[], vBrake: Float64Array[] }} prof the driver's profiles
 * @returns {object} ctx for `feasible`
 */
export function createForward(track, statsB, prof) {
  return {
    track, N: track.N, ds: track.ds, L: track.L, stats: statsB, grade: track.grade, kGeom: track.kGeom,
    vLim: prof.vLim, vBrake: prof.vBrake, vAhead: prof.vAhead,
    lanes: new Int8Array(4), nLanes: 1, nLanesLate: 1, lateDist: 0,
    d: 0, vCap: Infinity,
    queued: new Uint8Array(AI_OWN_LAT),
    lead: { on: false, gap: 0, v: 0, a: 0, s: 0, gMin: 1, kGap: 0.25, free: -1, floor: 1, decel: 20, k: 1, look: 0,
      vFloor: Infinity },
  };
}

/** Bumper-to-bumper gap from a centre-to-centre lane distance. */
export function bumperGap(centreGap) {
  return centreGap - CAR_LEN;
}
