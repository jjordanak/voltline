// Voltline — pure physics helpers of 01-gameplay.md §2 and §3: the longitudinal step (control ramps + thrust,
// brake, drag, scrub, gravity), the grip / load ratio, the limit-speed and braking-distance helpers, and lane
// distances at an arbitrary lateral offset. No race state in here: everything is a function of its arguments,
// so the AI's forward model and the HUD can call the very same code the race does.

import {
  DT, G, AERO, BOOST_POW, BRAKE_DELAY, BRAKE_RAMP, DRAFT_AERO, MAG_SHARE, LOAD_MIN, LOAD_MAX, BANK_GAIN,
  SCRUB_LO, SCRUB_HI, SCRUB_KNEE, SLICK_GRIP, REF_RHO, DRAIN_1, DRAIN_2, EDGE_HI, LOAD_FLOAT,
} from '../constants.js';
import { wrap } from '../math.js';

const EPS_T = 1e-9;

/**
 * One step of the longitudinal model of 01 §2.5–2.6: motor and brake ramps from the binary throttle, then
 * thrust − brake − drag − scrub − gravity, then v. This is the function the race itself calls for every car.
 * Mutates and returns `st`. Missing optional fields count as: boostT 0, launchMul 1, launchT 0.
 * @param {object} stats CarStats (statsFromEffective)
 * @param {{ v: number, motor: number, brakeLvl: number, tRel: number, boostT?: number, launchMul?: number,
 *   launchT?: number, a?: number }} st state; `launchMul` applies while `launchT > 0`; `a` receives the
 *   acceleration used this step (m/s²)
 * @param {boolean} throttle true = full power, false = brake
 * @param {{ draft?: number, grade?: number, scrub?: number }} [env] draft 0..1, grade dz/ds, scrub m/s² (3.3)
 * @param {number} [dt] step length, seconds (default DT)
 * @returns {object} st
 */
export function stepLongitudinal(stats, st, throttle, env, dt) {
  const h = dt === undefined ? DT : dt;
  if (throttle) {
    const m = st.motor + h / stats.motorRamp;
    st.motor = m > 1 ? 1 : m;
    const b = st.brakeLvl - h / BRAKE_RAMP;
    st.brakeLvl = b < 0 ? 0 : b;
    st.tRel = 0;
  } else {
    st.motor = 0;
    st.tRel += h;
    if (st.tRel > BRAKE_DELAY + EPS_T) {
      const b = st.brakeLvl + h / BRAKE_RAMP;
      st.brakeLvl = b > 1 ? 1 : b;
    }
  }
  const boosting = st.boostT > 0;
  const lm = st.launchT > 0 ? st.launchMul : 1;
  const v = st.v;
  let thrust = 0;
  if (st.motor > 0) {
    const f = 1 - v / (boosting ? stats.vFreeB : stats.vFree);
    if (f > 0) thrust = st.motor * stats.accel * (boosting ? BOOST_POW : 1) * lm * f;
  }
  const draft = env && env.draft ? env.draft : 0;
  const grade = env && env.grade ? env.grade : 0;
  const scrub = env && env.scrub ? env.scrub : 0;
  let a = thrust - st.brakeLvl * stats.brake - (stats.c0 + AERO * v * v * (1 - DRAFT_AERO * draft)) - scrub;
  if (grade !== 0) a -= (G * grade) / Math.sqrt(1 + grade * grade);
  const nv = v + a * h;
  st.v = nv > 0 ? nv : 0;
  st.a = a;
  if (boosting) {
    const t = st.boostT - h;
    st.boostT = t > EPS_T ? t : 0;
  }
  if (st.launchT > 0) {
    const t = st.launchT - h;
    st.launchT = t > EPS_T ? t : 0;
  }
  return st;
}

/**
 * Speed loss from the slide angle (01 §3.3).
 * @param {number} phiAbs |phi| in degrees
 * @returns {number} m/s²
 */
export function scrubOf(phiAbs) {
  return phiAbs <= SCRUB_KNEE ? SCRUB_LO * phiAbs : SCRUB_LO * SCRUB_KNEE + SCRUB_HI * (phiAbs - SCRUB_KNEE);
}

/**
 * Grip limit and load ratio at one point (01 §3.1). Fills `out.load`, `out.aMax`, `out.rho`.
 * @param {object} stats CarStats
 * @param {number} v speed, m/s
 * @param {number} kPhys smoothed centreline curvature, 1/m
 * @param {number} d lateral offset, m
 * @param {number} tanBank signed bank table value
 * @param {number} kVert vertical curvature d²z/ds²
 * @param {number} gripMul trackGrip × surfaceGrip
 * @param {object} out
 * @returns {object} out
 */
export function gripState(stats, v, kPhys, d, tanBank, kVert, gripMul, out) {
  const v2 = v * v;
  let load = 1 + (v2 * kVert) / G;
  if (load < LOAD_MIN) load = LOAD_MIN; else if (load > LOAD_MAX) load = LOAD_MAX;
  const aMax = stats.grip * gripMul * (MAG_SHARE + (1 - MAG_SHARE) * load);
  let rho = 0;
  if (kPhys !== 0) {
    const kLane = kPhys / (1 - d * kPhys);
    const aBank = BANK_GAIN * G * (kPhys > 0 ? tanBank : -tanBank);
    const lim = aMax + aBank;
    const floor = 0.5 * aMax;
    rho = (v2 * (kLane < 0 ? -kLane : kLane)) / (lim > floor ? lim : floor);
  }
  out.load = load;
  out.aMax = aMax;
  out.rho = rho;
  return out;
}

/**
 * Change of the stability buffer in one step at load ratio ρ (01 §3.2): drain above 1, recovery below.
 * @param {object} stats CarStats
 * @param {number} S current buffer
 * @param {number} rho load ratio
 * @param {number} load load factor (no recovery below LOAD_FLOAT)
 * @param {number} drainScale rules.stabDrainScale
 * @param {number} [dt]
 * @returns {number} new S (may be ≤ 0: the caller deslots)
 */
export function stepStability(stats, S, rho, load, drainScale, dt) {
  const h = dt === undefined ? DT : dt;
  if (rho > EDGE_HI) {
    const o = rho - EDGE_HI;
    return S - (DRAIN_1 * o + DRAIN_2 * o * o) * drainScale * h;
  }
  if (load < LOAD_FLOAT) return S;
  let r = (EDGE_HI - rho) / 0.15;
  if (r > 1) r = 1;
  const n = S + stats.stabRec * r * h;
  return n > stats.stabMax ? stats.stabMax : n;
}

/**
 * Limit speed for a target load ratio from raw table values (the helper of 01 §3.1). Unlike the printed
 * formula it honours the load clamps and the 0.5·a_max floor of the bank term, so it never disagrees with
 * `gripState`; where neither binds it is the printed formula exactly.
 * @param {object} stats CarStats
 * @param {number} kPhys smoothed centreline curvature
 * @param {number} d lateral offset
 * @param {number} tanBank
 * @param {number} kVert
 * @param {number} gripMul trackGrip × surfaceGrip
 * @param {number} rho target ratio ρ*
 * @returns {number} m/s; Infinity where the corner is not limiting
 */
export function limitSpeedRaw(stats, kPhys, d, tanBank, kVert, gripMul, rho) {
  if (kPhys === 0) return Infinity;
  let kl = kPhys / (1 - d * kPhys);
  if (kl < 0) kl = -kl;
  if (kl < 1e-12) return Infinity;
  const g = stats.grip * gripMul;
  const aBank = BANK_GAIN * G * (kPhys > 0 ? tanBank : -tanBank);
  const tire = g * (1 - MAG_SHARE);
  // Unclamped load: a_max = g + tire·κ_v·v²/G.
  let v2 = -1;
  const den = kl - (rho * tire * kVert) / G;
  if (den > 0) {
    const num = rho * (g + aBank);
    v2 = num > 0 ? num / den : 0;
  }
  // Which load regime does that speed fall in?
  let load = v2 < 0 ? LOAD_MAX + 1 : 1 + (v2 * kVert) / G;
  if (load > LOAD_MAX || load < LOAD_MIN) {
    load = load > LOAD_MAX ? LOAD_MAX : LOAD_MIN;
    const aMax = g * (MAG_SHARE + (1 - MAG_SHARE) * load);
    const lim = aMax + aBank;
    const floor = 0.5 * aMax;
    return Math.sqrt((rho * (lim > floor ? lim : floor)) / kl);
  }
  const aMax = g * (MAG_SHARE + (1 - MAG_SHARE) * load);
  if (aMax + aBank < 0.5 * aMax) {
    // Off-camber so strong that the floor binds: ρ = v²·kl / (0.5·a_max(v)).
    const den2 = kl - (0.5 * rho * tire * kVert) / G;
    return den2 > 0 ? Math.sqrt((0.5 * rho * g) / den2) : Infinity;
  }
  return Math.sqrt(v2);
}

/**
 * Speed at which a car in `lane` sits at load ratio `rho` at station `s` (01 §3.1 / §15.1): bank, crest,
 * slick and trackGrip included. Tables are interpolated like the sim does; the surface comes from the cell.
 * @param {object} track compiled Track
 * @param {object} stats CarStats
 * @param {number} s station, metres (any value; wrapped)
 * @param {number} lane lane index
 * @param {number} [rho] target ratio, default 0.96
 * @returns {number} m/s, Infinity on straights
 */
export function limitSpeed(track, stats, s, lane, rho) {
  const u = wrap(s, track.L) / track.ds;
  let i = Math.floor(u);
  if (i >= track.N) i = track.N - 1;
  const f = u - i;
  const j = i + 1 === track.N ? 0 : i + 1;
  const kPhys = track.kPhys[i] + (track.kPhys[j] - track.kPhys[i]) * f;
  const tanBank = track.tanBank[i] + (track.tanBank[j] - track.tanBank[i]) * f;
  const kVert = track.kVert[i] + (track.kVert[j] - track.kVert[i]) * f;
  const surf = track.surf[lane][i] < 1 ? SLICK_GRIP : 1;
  return limitSpeedRaw(stats, kPhys, track.offsets[lane], tanBank, kVert, track.trackGrip * surf,
    rho === undefined ? REF_RHO : rho);
}

/**
 * Braking-distance estimate of 01 §2.8 (within 5 % of the sim, on the safe side), from release.
 * @param {object} stats CarStats
 * @param {number} v0 speed now
 * @param {number} v1 speed wanted (v1 ≤ v0)
 * @returns {number} metres (0 if v1 ≥ v0)
 */
export function brakeDist(stats, v0, v1) {
  if (v1 >= v0) return 0;
  const vm = 0.5 * (v0 + v1);
  return v0 * (BRAKE_DELAY + 0.5 * BRAKE_RAMP) + (v0 * v0 - v1 * v1) / (2 * (stats.brake + stats.c0 + AERO * vm * vm));
}

// ---- lane distances at any lateral offset ------------------------------------------------------------------------
//
// laneS[lane][i] = i·ds − offset·K[i] with K[i] = Σ ds·kGeom (01 §9.7), so the distance along a line at ANY
// offset d is Δs − d·ΔK. Cars in the middle of a lane change use their real d that way.

const turnCache = new WeakMap();

/**
 * Cumulative turning table K (N + 1 entries, radians): K[i + 1] = K[i] + ds·kGeom[i]. Cached per track.
 * @param {object} track
 * @returns {Float64Array}
 */
export function turnTable(track) {
  let K = turnCache.get(track);
  if (!K) {
    K = new Float64Array(track.N + 1);
    for (let i = 0; i < track.N; i++) K[i + 1] = K[i] + track.ds * track.kGeom[i];
    turnCache.set(track, K);
  }
  return K;
}

function turnAt(track, K, s) {
  const u = s / track.ds;
  let i = Math.floor(u);
  if (i >= track.N) i = track.N - 1;
  if (i < 0) i = 0;
  return K[i] + (s - i * track.ds) * track.kGeom[i];
}

/**
 * Signed shortest distance along the line at lateral offset `d` from station `sA` to station `sB`
 * (positive = B is ahead of A). Stations must already be wrapped into [0, L).
 * @param {object} track
 * @param {number} sA
 * @param {number} sB
 * @param {number} d lateral offset of the line, metres
 * @returns {number} metres
 */
export function laneGap(track, sA, sB, d) {
  const L = track.L;
  let ds = sB - sA;
  if (ds >= 0.5 * L) ds -= L; else if (ds < -0.5 * L) ds += L;
  if (d === 0) return ds;
  const K = turnTable(track);
  const ka = turnAt(track, K, sA);
  const kb = turnAt(track, K, sB);
  let dk = kb - ka;
  // Going forward from A to B (ds ≥ 0) across the line adds a whole lap of turning; backward removes one.
  if (ds >= 0) { if (sB < sA) dk += K[track.N]; } else if (sB > sA) dk -= K[track.N];
  return ds - d * dk;
}
