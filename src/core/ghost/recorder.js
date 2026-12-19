// Voltline — ghost recorder (03-competitive.md §5.2): turns the snapshots and events of a running race into one
// TRACE per flying lap (the object described at the top of trace.js). Pure bookkeeping over what the sim
// publishes; the sim has no recording code. Obeys 01 §1.2.
//
// Use, in the mode controller's loop:
//     const rec = createRecorder(race.track, { car: playerIndex });
//     race.step(inputs); const cur = race.snapshot(); const events = race.drainEvents();
//     const lap = rec.push(cur, events);            // null, or a finished lap { ok, lapTime, lapMs, trace, … }
// A lap is recorded from one `lap` event of the car to the next, so in Time Attack every timed lap is recorded
// and the out-lap is not. The trace needs the car's position up to 0.2 s after the line: keep stepping the race
// for that long after the last lap (the sim keeps cars moving after the flag), or call `rec.flush()`.
//
// What is stored per tick: the snapshot time and the car's progress `p`. Distance is measured along the lane
// table of the lane the decoder will assume for each sample interval (`intervalLanes`), so the decoder's station
// walk lands on the recorded stations to within half a quantum per lane change.

import { DT } from '../constants.js';
import {
  samplingFor, laneDistAt, intervalLanes, walkTrace, checkTrace, progressAt, isLaneEvent, EV_BOOST, EV_DESLOT,
} from './trace.js';

/** Longest lap the recorder keeps in memory, seconds (shareable laps end at about 210 s). */
export const RECORD_MAX_LAP = 300;

function sameLanes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Build the trace of one lap from per-tick samples (5.2).
 * @param {object} track compiled Track the lap was driven on
 * @param {object} lap
 * @param {ArrayLike<number>} lap.t sim time at the end of every tick, ascending (at least one tick at or before
 *   `t0`, and ticks up to `t0 + T + 0.2` unless the tail is to be extrapolated)
 * @param {ArrayLike<number>} lap.p the car's progress at those times, metres of centreline station
 * @param {ArrayLike<number>} [lap.thr] 1 where the throttle was held during the tick that ends at `t[i]`
 * @param {number} [lap.count] number of ticks to use (default `t.length`)
 * @param {number} lap.t0 interpolated time of the line crossing that started the lap
 * @param {number} lap.T lap time, seconds
 * @param {number} lap.pLine progress of the start line for this lap (a multiple of the track length)
 * @param {number} lap.startLane lane at the line
 * @param {{ time: number, code: number }[]} [lap.events] lane change starts (code = target lane), boost (0x10) and
 *   deslot (0x20) with their sim time; events before `t0` are dropped
 * @returns {{ ok: boolean, why: string|null, trace: object }} `trace` also carries `lapMs` and `lapTime`;
 *   `ok` is the result of the consistency check the decoder will run (5.5 check 6)
 */
export function buildTrace(track, lap) {
  const count = lap.count === undefined ? lap.t.length : lap.count;
  const tt = lap.t;
  const pp = lap.p;
  const thr = lap.thr || null;
  const t0 = lap.t0;
  const T = lap.T;
  const { hz5, dt, q, n } = samplingFor(T);

  // Progress since the line at every sample time, by linear interpolation between ticks (the sim's own rule
  // for crossing times); past the last tick the car is assumed to carry on at its last speed.
  const sp = new Float64Array(n);
  let i = 0;
  for (let k = 1; k < n; k++) {
    const tk = t0 + k * dt;
    while (i + 2 < count && tt[i + 1] <= tk) i++;
    let v = 0;
    if (count >= 2) {
      const span = tt[i + 1] - tt[i];
      v = pp[i] + (span > 0 ? ((pp[i + 1] - pp[i]) * (tk - tt[i])) / span : 0) - lap.pLine;
    } else if (count === 1) v = pp[0] - lap.pLine;
    sp[k] = v > sp[k - 1] ? v : sp[k - 1];
  }

  // Events as (sample, fraction, code), in time order.
  const src = (lap.events || []).filter((e) => e.time >= t0 - 1e-9);
  src.sort((a, b) => a.time - b.time);
  const events = [];
  for (let e = 0; e < src.length; e++) {
    const code = src[e].code;
    if (!(isLaneEvent(code) || code === EV_BOOST || code === EV_DESLOT)) continue;
    if (isLaneEvent(code) && code >= track.lanes) continue;
    let x = (src[e].time - t0) / dt;
    if (x < 0) x = 0;
    let k = Math.floor(x);
    let frac = Math.floor((x - k) * 256);
    if (frac > 255) frac = 255;
    if (k > n - 2) { k = n - 2; frac = 255; }
    const prev = events.length ? events[events.length - 1] : null;
    if (prev && prev.k === k && prev.frac > frac) frac = prev.frac;
    events.push({ k, frac, code });
  }

  // Distance in quanta along the lane of each interval. The lanes depend on the distances only through the
  // "deslot before a change is half done" rule, which looks at a stretch of straight where every lane advances
  // alike, so the second pass already agrees with the first; a third is run if it ever does not.
  const P = new Int32Array(n);
  const fill = (lanes) => {
    let D = 0;
    for (let k = 0; k < n - 1; k++) {
      D += laneDistAt(track, lanes[k], sp[k + 1]) - laneDistAt(track, lanes[k], sp[k]);
      const v = Math.round(D / q);
      P[k + 1] = v > P[k] ? v : P[k];
    }
  };
  const brake = new Uint8Array(n);
  const trace = { lapMs: Math.round(T * 1000), lapTime: T, hz5, dt, q, n, P, brake, events, startLane: lap.startLane, lanes: track.lanes };
  let lanes = new Uint8Array(n - 1).fill(lap.startLane);
  fill(lanes);
  for (let pass = 0; pass < 3; pass++) {
    const next = intervalLanes(trace);
    if (pass > 0 && sameLanes(next, lanes)) break;
    lanes = next;
    fill(lanes);
  }

  // Brake bits: throttle released for more than half of [k, k + 1). The format stores them for samples
  // 1 … n − 2; sample 0 repeats sample 1 and the last sample has none, so a round trip is exact.
  if (thr) {
    let j = 0;
    let last = 0;
    for (let k = 0; k < n - 1; k++) {
      const a = t0 + k * dt;
      const b = a + dt;
      let total = 0;
      let off = 0;
      while (j < count && tt[j] <= a) j++;
      while (j < count && tt[j] <= b) {
        total++;
        if (!thr[j]) off++;
        j++;
      }
      if (total > 0) last = 2 * off > total ? 1 : 0;
      brake[k] = last;
    }
    brake[0] = n > 2 ? brake[1] : 0;
    brake[n - 1] = 0;
  }

  const check = checkTrace(track, trace, walkTrace(track, trace));
  return { ok: check.ok, why: check.why, trace };
}

/**
 * Create a lap recorder for one car of a race.
 * @param {object} track compiled Track of the race (`race.track`)
 * @param {{ car?: number|string, keep?: boolean }} [opts] car: index or id of the car to record (default 0);
 *   keep: also collect every finished lap in `recorder.laps` (default false: only `last` and `best` are kept)
 * @returns {{ push: (snapshot: object, events?: object[]) => (object|null), flush: () => (object|null),
 *   reset: () => void, recording: () => boolean, count: number, last: object|null, best: object|null,
 *   laps: object[] }}
 *   `push` returns a finished lap `{ ok, why, index, lapTime, lapMs, clean, trace }` once its trailing samples are
 *   in (about 0.1 s after the line; 0.2 s for a lap over 100 s), else null. `ok: false` laps (their trace would
 *   not pass the decoder's consistency check, for example a car that was re-slotted across the line) must not be
 *   stored or shared. `index` counts recorded laps from 1. `best` is the quickest `ok` lap so far.
 */
export function createRecorder(track, opts) {
  const o = opts || {};
  const which = o.car === undefined ? 0 : o.car;
  const L = track.L;
  let cap = 2048;
  let tt = new Float64Array(cap);
  let pp = new Float64Array(cap);
  let th = new Uint8Array(cap);
  let len = 0;
  let cur = null;                  // lap being driven: { t0, pLine, i0, startLane, events }
  let pend = null;                 // lap that crossed the line and waits for its trailing samples
  const rec = { push, flush, reset, recording, count: 0, last: null, best: null, laps: [] };

  function grow() {
    cap *= 2;
    const a = new Float64Array(cap);
    const b = new Float64Array(cap);
    const c = new Uint8Array(cap);
    a.set(tt.subarray(0, len));
    b.set(pp.subarray(0, len));
    c.set(th.subarray(0, len));
    tt = a;
    pp = b;
    th = c;
  }

  function dropBefore(index) {
    if (index <= 0) return;
    tt.copyWithin(0, index, len);
    pp.copyWithin(0, index, len);
    th.copyWithin(0, index, len);
    len -= index;
    if (cur) cur.i0 -= index;
    if (pend) pend.i0 -= index;
  }

  function finish(lap) {
    const i0 = lap.i0 < 0 ? 0 : lap.i0;
    const out = buildTrace(track, {
      t: tt.subarray(i0, len), p: pp.subarray(i0, len), thr: th.subarray(i0, len), t0: lap.t0, T: lap.T,
      pLine: lap.pLine, startLane: lap.startLane, events: lap.events,
    });
    rec.count += 1;
    const done = {
      ok: out.ok, why: out.why, index: rec.count, lapTime: lap.T, lapMs: out.trace.lapMs, clean: lap.clean,
      trace: out.trace,
    };
    rec.last = done;
    if (done.ok && (!rec.best || done.lapTime < rec.best.lapTime)) rec.best = done;
    if (o.keep) rec.laps.push(done);
    return done;
  }

  function settle(force) {
    if (!pend) return null;
    const sm = samplingFor(pend.T);
    const need = pend.t0 + (sm.n - 1) * sm.dt;
    if (!force && !(len > 0 && tt[len - 1] >= need)) return null;
    const lap = pend;
    pend = null;
    const done = finish(lap);
    dropBefore(cur ? cur.i0 : len - 2);
    return done;
  }

  function carOf(snapshot) {
    const cars = snapshot.cars;
    if (typeof which === 'number') return cars[which] || null;
    for (let i = 0; i < cars.length; i++) if (cars[i].id === which) return cars[i];
    return null;
  }

  function mine(ev, car) {
    if (typeof ev.ci === 'number') return ev.ci === car.index;
    return ev.car === car.id;
  }

  /**
   * Feed the snapshot taken after a step and the events that step produced.
   * @param {object} snapshot `race.snapshot()` after `race.step()`
   * @param {object[]} [events] `race.drainEvents()` of the same step
   * @returns {object|null} a finished lap, or null
   */
  function push(snapshot, events) {
    const car = carOf(snapshot);
    if (!car) return null;
    if (len > 0 && snapshot.time <= tt[len - 1]) return null;        // the same tick twice
    if (len === cap) grow();
    tt[len] = snapshot.time;
    pp[len] = car.p;
    th[len] = car.throttle ? 1 : 0;
    len++;
    const list = events || [];
    for (let e = 0; e < list.length; e++) {
      const ev = list[e];
      if (!mine(ev, car)) continue;
      const st = typeof ev.simTime === 'number' ? ev.simTime : snapshot.time - DT;
      if (ev.type === 'lap') {
        const at = typeof ev.at === 'number' ? ev.at : snapshot.time;
        if (cur && !pend) {
          cur.T = at - cur.t0;
          cur.clean = ev.clean !== false;
          if (cur.T > 0) pend = cur;
        }
        // Where the line is for the lap that starts now: the crossing interpolated like the sim does it.
        let pAt = car.p;
        if (len >= 2) {
          const span = tt[len - 1] - tt[len - 2];
          if (span > 0) pAt = pp[len - 2] + ((pp[len - 1] - pp[len - 2]) * (at - tt[len - 2])) / span;
        }
        const lc = car.lc || null;
        const changing = !!lc && (lc.state === 'CHANGING' || lc.state === 'ABORTING') && lc.from !== lc.to;
        cur = {
          t0: at, pLine: Math.round(pAt / L) * L, i0: len >= 2 ? len - 2 : 0, T: 0, clean: true,
          // A lane change that is under way at the line is replayed from the line (a few metres late).
          startLane: changing ? lc.from : car.lane,
          events: changing ? [{ time: at, code: lc.to & 3 }] : [],
        };
      } else if (cur) {
        if (ev.type === 'laneStart') cur.events.push({ time: st, code: ev.to & 3 });
        else if (ev.type === 'boostFire') cur.events.push({ time: st, code: EV_BOOST });
        else if (ev.type === 'deslot') cur.events.push({ time: st + DT, code: EV_DESLOT });
      }
    }
    if (cur && snapshot.time - cur.t0 > RECORD_MAX_LAP) cur = null;   // parked on the track: give the lap up
    const done = settle(false);
    if (!cur && !pend && len > 2) dropBefore(len - 2);
    return done;
  }

  /**
   * Finish a lap whose line crossing was seen but whose trailing samples never came (the race was torn down at
   * the flag): the car is assumed to carry on at its last speed.
   * @returns {object|null} the lap, or null if none was waiting
   */
  function flush() {
    return settle(true);
  }

  /**
   * Forget everything (a restart of the session).
   * @returns {void}
   */
  function reset() {
    len = 0;
    cur = null;
    pend = null;
    rec.count = 0;
    rec.last = null;
    rec.best = null;
    rec.laps = [];
  }

  /**
   * Whether a lap is being recorded right now (the car has crossed the line at speed at least once).
   * @returns {boolean}
   */
  function recording() {
    return cur !== null;
  }

  return rec;
}

/**
 * `ghost.record` of 03 §9.2: the same as `createRecorder`.
 * @param {object} track compiled Track
 * @param {{ car?: number|string, keep?: boolean }} [opts]
 * @returns {object} recorder
 */
export function record(track, opts) {
  return createRecorder(track, opts);
}

/**
 * Stretch or squeeze a lap in time (03 §4.3: a pace ghost is retimed by up to 3 % so that it crosses the line
 * exactly on its medal time): the car is at the same place at time `t` as the original was at `t / c`.
 * @param {object} track compiled Track
 * @param {object} trace a recorded or decoded trace
 * @param {number} lapTime the lap time the result must have, seconds
 * @returns {{ ok: boolean, why: string|null, trace: object }} as `buildTrace`
 */
export function retimeTrace(track, trace, lapTime) {
  const walk = walkTrace(track, trace);
  const from = checkTrace(track, trace, walk);
  const oldT = from.lapTime > 0 ? from.lapTime : trace.lapMs / 1000;
  const c = lapTime / oldT;
  // Re-sample the original at tick rate through its own curve, then record that like a driven lap.
  const end = lapTime + 0.5;
  const count = Math.ceil(end / DT) + 2;
  const tt = new Float64Array(count);
  const pp = new Float64Array(count);
  const th = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const t = (i - 1) * DT;
    const x = t / c / trace.dt;
    tt[i] = t;
    pp[i] = progressAt(track, trace, walk, x);
    let k = Math.floor(x);
    if (k < 0) k = 0; else if (k > trace.n - 1) k = trace.n - 1;
    th[i] = trace.brake[k] ? 0 : 1;
  }
  const events = (trace.events || []).map((e) => ({ time: (e.k + e.frac / 256) * trace.dt * c + 1e-7, code: e.code }));
  return buildTrace(track, { t: tt, p: pp, thr: th, count, t0: 0, T: lapTime, pLine: 0, startLane: trace.startLane, events });
}
