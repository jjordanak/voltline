// Voltline — ghost playback (03-competitive.md §5.6, §4.4): where a recorded car is at any time of its lap.
// Pure functions over a decoded trace and its compiled track; obeys 01 §1.2. Ghost cars never touch the sim.
//
//     const v = validate(link, { created: save.ghostLinks.created });      // codec.js
//     const pl = createPlayer(v.ghost, v.track, { walk: v.walk, stats });   // stats: the ghost car's CarStats
//     pl.poseAt(t, out)          // t = seconds since the ghost crossed the line; fills and returns `out`
//     pl.timeAtProgress(p)       // the ghost's lap clock when it was p metres past the line (live delta, 4.4)
//
// POSE (every field is always present):
//   t          the time asked for
//   started    t ≥ 0;  finished: t ≥ lapTime;  visible: 0 ≤ t < lapTime + GHOST_LINGER (the 1.0 s of 4.4)
//   p          progress since the line, metres of centreline station (negative before, beyond L after the lap)
//   s          station, wrapped to [0, L): give `poseAt(track, s, d)` of the track module this and `d`
//   lane       logical lane (switches half way through a change, like the sim)
//   d          lateral offset, metres left of the centreline (01 §5.4's curve from every lane-change start)
//   slope      d(d)/ds of the lane-change curve (yaw of the car while it changes lane), 0 otherwise
//   changing   a lane change is under way
//   v          speed, m/s
//   brake      brake light (the trace's brake bit)
//   boosting   a burst is running; boostT: seconds of it left
//   deslotted  the car is off the track (tumble, then drop-in); deslotT: seconds since it left; deslotV: its
//              speed when it left. While deslotted `p` stays at the re-slot point and `v` is 0
//   rho, edge, over, phi, stab   load ratio, edge and over-limit fractions, slide angle in degrees (+ = nose
//              left) and stability 0..1, recomputed with 01 §3.1–3.3 from the playback speed. Only when the
//              player was given `stats`; otherwise 0, 0, 0, 0, 1

import {
  DT, DESLOT_TIME, LC_LEN, BASE_BOOST_DUR, EDGE_LO, EDGE_HI, OVER_SPAN, SLICK_GRIP, PHI_EDGE, PHI_OVER, PHI_STAB,
  PHI_RISE, PHI_FALL,
} from '../constants.js';
import { quintic } from '../math.js';
import { gripState, stepStability } from '../sim/physics.js';
import { resolveStats } from '../sim/stats.js';
import {
  walkTrace, curveSpeedAt, progressAt, sampleTimeAtProgress, isLaneEvent, EV_BOOST, EV_DESLOT,
} from './trace.js';

/** Seconds a ghost stays visible after it has crossed the line (4.4). */
export const GHOST_LINGER = 1.0;
/** Telemetry (rho, phi, stab) is simulated at the sim rate and stored every this many ticks. */
const TELE_STRIDE = 4;

/**
 * A fresh pose object for `poseAt`.
 * @returns {object}
 */
export function newPose() {
  return {
    t: 0, started: false, finished: false, visible: false, p: 0, s: 0, lane: 0, d: 0, slope: 0, changing: false,
    v: 0, brake: false, boosting: false, boostT: 0, deslotted: false, deslotT: 0, deslotV: 0,
    rho: 0, edge: 0, over: 0, phi: 0, stab: 1,
  };
}

/**
 * Create the playback of one ghost lap.
 * @param {object} ghost decoded ghost or recorded trace: { dt, q, n, P, brake, events, startLane, lapMs }
 * @param {object} track the compiled Track the lap was driven on (`validate(...).track`)
 * @param {{ walk?: object, stats?: object }} [opts] walk: `validate(...).walk` (rebuilt if omitted);
 *   stats: the ghost car's CarStats or EffectiveStats, for boost length and the slide / spark telemetry
 * @returns {{ ghost: object, track: object, lapTime: number, traceLapTime: number, duration: number,
 *   startLane: number, events: { t: number, p: number, s: number, type: 'lane'|'boost'|'deslot', lane: number }[],
 *   poseAt: (t: number, out?: object) => object, progressAt: (t: number) => number,
 *   timeAtProgress: (p: number) => number }}
 *   lapTime: the official time (`lapMs`); traceLapTime: the line crossing read from the trace (within 30 ms);
 *   duration: seconds covered by samples (a little more than the lap)
 */
export function createPlayer(ghost, track, opts) {
  const o = opts || {};
  const walk = o.walk || walkTrace(track, ghost);
  const stats = o.stats ? resolveStats(o.stats) : null;
  const dt = ghost.dt;
  const q = ghost.q;
  const n = ghost.n;
  const L = track.L;
  const offs = track.offsets;
  const lapTime = ghost.lapMs > 0 ? ghost.lapMs / 1000 : sampleTimeAtProgress(track, ghost, walk, L) * dt;
  const boostDur = stats ? stats.boostDur : BASE_BOOST_DUR;
  const toSpeed = q / dt;

  // ---- events on the clock, and the lateral timeline --------------------------------------------------------
  const events = [];
  const segs = [];                 // lateral segments, in time order: { x, p0, dFrom, dTo, from, to, snap }
  const boosts = [];               // start times of bursts
  const stops = [];                // deslots: { t, v }
  const src = ghost.events || [];
  let lane = ghost.startLane;

  function lateralInto(out, x, p) {
    let seg = null;
    for (let i = segs.length - 1; i >= 0; i--) {
      if (segs[i].x <= x) { seg = segs[i]; break; }
    }
    if (!seg) {
      out.d = offs[ghost.startLane];
      out.lane = ghost.startLane;
      out.slope = 0;
      out.changing = false;
      return out;
    }
    const u = seg.snap ? 1 : (p - seg.p0) / LC_LEN;
    if (u >= 1) {
      out.d = seg.dTo;
      out.lane = seg.to;
      out.slope = 0;
      out.changing = false;
      return out;
    }
    const uu = u < 0 ? 0 : u;
    const w = uu * (1 - uu);
    out.d = seg.dFrom + (seg.dTo - seg.dFrom) * quintic(uu);
    out.lane = uu >= 0.5 ? seg.to : seg.from;
    out.slope = ((seg.dTo - seg.dFrom) * 30 * w * w) / LC_LEN;
    out.changing = true;
    return out;
  }

  const tmp = { d: 0, lane: 0, slope: 0, changing: false };
  for (let e = 0; e < src.length; e++) {
    const ev = src[e];
    const x = ev.k + ev.frac / 256;
    const p = progressAt(track, ghost, walk, x);
    const s = p - Math.floor(p / L) * L;
    if (isLaneEvent(ev.code)) {
      const to = ev.code & 3;
      lateralInto(tmp, x, p);
      segs.push({ x, p0: p, dFrom: tmp.d, dTo: offs[to], from: lane, to, snap: false });
      lane = to;
      events.push({ t: x * dt, p, s, type: 'lane', lane: to });
    } else if (ev.code === EV_BOOST) {
      boosts.push(x * dt);
      events.push({ t: x * dt, p, s, type: 'boost', lane });
    } else if (ev.code === EV_DESLOT) {
      // The re-slot lane is the one the station walk used after the deslot (trace.js `intervalLanes`).
      const after = ev.k + 1 <= n - 2 ? ev.k + 1 : n - 2;
      const re = n >= 2 ? walk.lanes[after < 0 ? 0 : after] : lane;
      segs.push({ x, p0: p, dFrom: offs[re], dTo: offs[re], from: re, to: re, snap: true });
      lane = re;
      const before = x - 1e-6;
      stops.push({ t: x * dt, v: curveSpeedAt(walk.curve, before > 0 ? before : 0) * toSpeed });
      events.push({ t: x * dt, p, s, type: 'deslot', lane: re });
    }
  }

  // ---- slide, sparks, stability: 01 §3.1–3.3 along the playback (stability from full at the line) -----------------
  let tele = null;
  if (stats && n >= 2) {
    const steps = Math.ceil(((n - 1) * dt) / DT) + 1;
    const m = Math.floor(steps / TELE_STRIDE) + 2;
    tele = { rho: new Float32Array(m), phi: new Float32Array(m), stab: new Float32Array(m), m };
    const grip = { load: 1, aMax: 0, rho: 0 };
    const N = track.N;
    const ds = track.ds;
    let S = stats.stabMax;
    let phi = 0;
    let stop = 0;
    for (let i = 0; i < steps; i++) {
      const t = i * DT;
      const x = t / dt;
      while (stop < stops.length && stops[stop].t + DESLOT_TIME <= t) stop++;
      const off = stop < stops.length && stops[stop].t <= t;
      let rho = 0;
      if (off) {
        S = stats.stabMax;                                   // what the car gets back when it is re-slotted
        phi = 0;
      } else {
        const p = progressAt(track, ghost, walk, x);
        const v = curveSpeedAt(walk.curve, x) * toSpeed;
        lateralInto(tmp, x, p);
        const st = p - Math.floor(p / L) * L;
        const uu = st / ds;
        let idx = Math.floor(uu);
        if (idx >= N) idx = N - 1;
        const f = uu - idx;
        const j = idx + 1 === N ? 0 : idx + 1;
        const kPhys = track.kPhys[idx] + (track.kPhys[j] - track.kPhys[idx]) * f;
        const tanBank = track.tanBank[idx] + (track.tanBank[j] - track.tanBank[idx]) * f;
        const kVert = track.kVert[idx] + (track.kVert[j] - track.kVert[idx]) * f;
        const slick = track.surf[tmp.lane][idx] < 1;
        gripState(stats, v, kPhys, tmp.d, tanBank, kVert, track.trackGrip * (slick ? SLICK_GRIP : 1), grip);
        rho = grip.rho;
        S = stepStability(stats, S, rho, grip.load, 1, DT);
        if (S < 0) S = 0;                                    // a ghost only leaves the track where its trace says so
        // The slide rule of 01 §3.3 (the sim's `slideTick`).
        let edge = (rho - EDGE_LO) / (EDGE_HI - EDGE_LO);
        edge = edge < 0 ? 0 : (edge > 1 ? 1 : edge);
        let over = (rho - EDGE_HI) / OVER_SPAN;
        over = over < 0 ? 0 : (over > 1 ? 1 : over);
        const lack = S < stats.stabMax ? 1 - S / stats.stabMax : 0;
        const target = PHI_EDGE * edge + PHI_OVER * over + (rho > EDGE_LO ? PHI_STAB * lack : 0);
        const sgn = kPhys > 0 ? 1 : (kPhys < 0 ? -1 : (phi >= 0 ? 1 : -1));
        const ts = target * sgn;
        const mag = phi < 0 ? -phi : phi;
        let rate;
        if (phi === 0 || ts === 0 || (phi > 0) === (ts > 0)) rate = target > mag ? PHI_RISE : PHI_FALL;
        else rate = PHI_RISE;
        let k = rate * DT;
        if (k > 1) k = 1;
        phi += (ts - phi) * k;
        if (phi < 1e-6 && phi > -1e-6) phi = 0;
      }
      if (i % TELE_STRIDE === 0) {
        const c = i / TELE_STRIDE;
        tele.rho[c] = rho;
        tele.phi[c] = phi;
        tele.stab[c] = S / stats.stabMax;
      }
    }
    const lastC = Math.floor((steps - 1) / TELE_STRIDE);
    for (let c = lastC + 1; c < m; c++) {
      tele.rho[c] = tele.rho[lastC];
      tele.phi[c] = tele.phi[lastC];
      tele.stab[c] = tele.stab[lastC];
    }
  }

  /**
   * Progress since the line at lap time `t` (extrapolated at constant speed outside the samples).
   * @param {number} t seconds since the ghost crossed the line
   * @returns {number} metres of centreline station
   */
  function progressAtTime(t) {
    return progressAt(track, ghost, walk, t / dt);
  }

  /**
   * The ghost's lap clock when it was `p` metres past the line: the `ghostTimeAt` of the live delta (4.4).
   * @param {number} p progress since the line, metres (the player's `p` minus the progress of the line it crossed)
   * @returns {number} seconds (0 at or before the line)
   */
  function timeAtProgress(p) {
    return sampleTimeAtProgress(track, ghost, walk, p) * dt;
  }

  /**
   * Where the ghost is at lap time `t`.
   * @param {number} t seconds since the ghost crossed the line
   * @param {object} [out] pose object to fill (from `newPose`); a new one is made if omitted
   * @returns {object} the pose (see the top of this file)
   */
  function poseAt(t, out) {
    const o2 = out || newPose();
    const x = t / dt;
    const p = progressAt(track, ghost, walk, x);
    o2.t = t;
    o2.started = t >= 0;
    o2.finished = t >= lapTime;
    o2.visible = t >= 0 && t < lapTime + GHOST_LINGER;
    o2.p = p;
    o2.s = p - Math.floor(p / L) * L;
    lateralInto(o2, x, p);
    o2.v = curveSpeedAt(walk.curve, x) * toSpeed;
    let k = Math.floor(x);
    if (k < 0) k = 0; else if (k > n - 1) k = n - 1;
    o2.brake = ghost.brake ? ghost.brake[k] === 1 : false;

    o2.boosting = false;
    o2.boostT = 0;
    for (let i = boosts.length - 1; i >= 0; i--) {
      const since = t - boosts[i];
      if (since < 0) continue;
      if (since < boostDur) { o2.boosting = true; o2.boostT = boostDur - since; }
      break;
    }
    o2.deslotted = false;
    o2.deslotT = 0;
    o2.deslotV = 0;
    for (let i = stops.length - 1; i >= 0; i--) {
      const since = t - stops[i].t;
      if (since < 0) continue;
      if (since < DESLOT_TIME) {
        o2.deslotted = true;
        o2.deslotT = since;
        o2.deslotV = stops[i].v;
        o2.v = 0;
        o2.boosting = false;
        o2.boostT = 0;
      }
      break;
    }

    if (tele && t >= 0) {
      const c = t / (DT * TELE_STRIDE);
      let a = Math.floor(c);
      if (a > tele.m - 2) a = tele.m - 2;
      let f = c - a;
      if (f > 1) f = 1;
      const rho = tele.rho[a] + (tele.rho[a + 1] - tele.rho[a]) * f;
      let edge = (rho - EDGE_LO) / (EDGE_HI - EDGE_LO);
      edge = edge < 0 ? 0 : (edge > 1 ? 1 : edge);
      let over = (rho - EDGE_HI) / OVER_SPAN;
      over = over < 0 ? 0 : (over > 1 ? 1 : over);
      o2.rho = rho;
      o2.edge = edge;
      o2.over = over;
      o2.phi = tele.phi[a] + (tele.phi[a + 1] - tele.phi[a]) * f;
      o2.stab = tele.stab[a] + (tele.stab[a + 1] - tele.stab[a]) * f;
    } else {
      o2.rho = 0;
      o2.edge = 0;
      o2.over = 0;
      o2.phi = 0;
      o2.stab = 1;
    }
    return o2;
  }

  return {
    ghost, track, lapTime,
    traceLapTime: sampleTimeAtProgress(track, ghost, walk, L) * dt,
    duration: (n - 1) * dt,
    startLane: ghost.startLane,
    events,
    poseAt,
    progressAt: progressAtTime,
    timeAtProgress,
  };
}

/**
 * `ghost.player` of 03 §9.2: the same as `createPlayer`.
 * @param {object} ghost decoded ghost
 * @param {object} track compiled Track
 * @param {{ walk?: object, stats?: object }} [opts]
 * @returns {object} player
 */
export function player(ghost, track, opts) {
  return createPlayer(ghost, track, opts);
}
