// Sim tests, part 2: countdown and launch, lane changes, drafting, boost, deslot / ghost, the seven modes,
// snapshot / event / result shapes. Part 1 (acceptance values and invariants): sim.test.mjs.
// Run: node --test tests/core/sim-systems.test.mjs   (about 5 s)

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DT, CAR_LEN, LC_LEN, CELL_CU, createRace, getTrack, makeStats, referenceProfile, referenceThrottle, quintic,
  rushPace, edgeFactor, MODES, EDGE_PTS, LAYOUT_LIST, mulberry32, tangible, laneGap, RUSH_RECYCLE_AHEAD, RUSH_RECYCLE_TIME,
  RUSH_WALL_GAP, RUSH_WALL_HOLD,
} from '../../src/core/index.js';
import { wallCap } from '../../src/core/sim/traffic.js';
import { addCharge, chargeTick } from '../../src/core/sim/boost.js';
import { runRace } from '../../tools/sim-smoke.mjs';
import { passingTime } from '../../src/core/sim/modes.js';

const NIB = makeStats();
const A = getTrack('lamp_loop');
const HOLD = { throttle: true, lane: 0, boost: false };
const LIFT = { throttle: false, lane: 0, boost: false };
const NO_START = { countdown: 0, launch: false };
const near = (x, ref, tol, msg) => assert.ok(Math.abs(x - ref) <= tol, `${msg}: expected ${ref} ± ${tol}, got ${x}`);

/** Race on track A with cars [{ lane, s, v, stats?, driver? }] already rolling (no countdown, NORMAL launch). */
function rolling(cars, extra = {}) {
  const race = createRace({
    mode: 'RACE', track: A, laps: 5, rules: { ...NO_START, startCu: 0, ...(extra.rules || {}) },
    cars: cars.map((c, i) => ({ id: c.id || `c${i}`, driver: c.driver || 'ai', stats: c.stats || NIB, lane: c.lane, startS: c.s })),
    ...extra, ...(extra.rules ? { rules: { ...NO_START, startCu: 0, ...extra.rules } } : {}),
  });
  race.internal.cars.forEach((c, i) => { c.v = cars[i].v || 0; c.motor = c.v > 0 ? 1 : 0; });
  return race;
}
/** Step `n` ticks; `inputs(k)` gives the CarInput array; returns every event. */
function run(race, n, inputs) {
  const ev = [];
  for (let k = 0; k < n; k++) {
    race.step(typeof inputs === 'function' ? inputs(k) : inputs);
    for (const e of race.drainEvents()) ev.push(e);
  }
  return ev;
}
const types = (ev, ...names) => ev.filter((e) => names.includes(e.type));

// ---- countdown and launch (1.3, 2.5) ---------------------------------------------------------------------------------

test('countdown: lights at −3, −2, −1, GO at 0; nothing moves before GO; lane requests arm, boost is ignored', () => {
  const race = createRace({ mode: 'RACE', track: A, laps: 2, cars: [{ id: 'p', driver: 'human:0', stats: NIB, gridSlot: 0 }] });
  assert.equal(race.state, 'GRID'); near(race.time, -3, 1e-12, 'time before the first step');
  const s0 = race.snapshot();
  assert.equal(s0.cars[0].mode, 'GRID'); near(s0.cars[0].p, -6, 0, 'grid slot 0'); assert.equal(s0.cars[0].lane, 1);
  const ev = run(race, 360, (k) => [{ throttle: true, lane: k === 100 ? 1 : 0, boost: k === 50 }]);
  assert.deepEqual(types(ev, 'countdown').map((e) => [e.n, e.tick]), [[3, 0], [2, 120], [1, 240]]);
  assert.equal(types(ev, 'go').length, 0); assert.equal(race.state, 'COUNTDOWN'); near(race.time, 0, 1e-12, 'time at GO');
  const c = race.internal.cars[0];
  assert.equal(c.p, -6); assert.equal(c.v, 0); assert.equal(c.cu, 25, 'boost ignored before GO');
  assert.equal(c.lc.state, 'ARMED'); assert.equal(types(ev, 'laneArmed').length, 1);
  const go = run(race, 1, [HOLD]);
  assert.deepEqual(go.map((e) => e.type), ['go', 'launch']); assert.equal(go[1].kind, 'HELD');
  assert.equal(race.state, 'RUNNING'); assert.equal(race.snapshot().cars[0].mode, 'RACING');
  run(race, 12, [HOLD]);
  assert.ok(c.v > 0 && c.p > -6, 'moving 0.1 s after GO');
});

test('launch: HELD ×0.85 for 0.6 s, PERFECT ×1.20 for 0.8 s and +10 cu, NORMAL after 0.20 s', () => {
  const launch = (pressAt) => {
    const race = createRace({ mode: 'RACE', track: A, laps: 2, rules: { countdown: 0, startCu: 0 }, cars: [{ id: 'p', driver: 'human:0', stats: NIB, lane: 1, startS: 0 }] });
    const ev = run(race, 240, (k) => [k >= pressAt ? HOLD : LIFT]);
    const c = race.internal.cars[0];
    return { kind: types(ev, 'launch')[0].kind, v: c.v, p: c.p, cu: c.cu, snap: race.snapshot().cars[0] };
  };
  const held = launch(0); const perfect = launch(12); const edge = launch(24); const late = launch(25);
  assert.equal(held.kind, 'HELD'); assert.equal(perfect.kind, 'PERFECT'); assert.equal(edge.kind, 'PERFECT', '0.20 s is inside the window');
  assert.equal(late.kind, 'NORMAL');
  assert.equal(perfect.cu, 10); assert.equal(held.cu, 0); assert.equal(late.cu, 0);
  // Same time on throttle (2 s − press delay): compare distance covered per throttle-second via speed at equal throttle time.
  const after = (pressAt, ticks) => {
    const race = createRace({ mode: 'RACE', track: A, laps: 2, rules: { countdown: 0 }, cars: [{ id: 'p', driver: 'human:0', stats: NIB, lane: 1, startS: 0 }] });
    run(race, pressAt + ticks, (k) => [k >= pressAt ? HOLD : LIFT]);
    return race.internal.cars[0].v;
  };
  const vHeld = after(0, 72); const vNormal = after(30, 72); const vPerfect = after(12, 72);
  assert.ok(vHeld < vNormal && vNormal < vPerfect, `0.6 s of throttle: held ${vHeld}, normal ${vNormal}, perfect ${vPerfect}`);
  near(vHeld / vNormal, 0.83, 0.03, 'wheelspin: thrust × 0.85 for the first 0.6 s');
  near(vPerfect / vNormal, 1.22, 0.03, 'perfect launch: thrust × 1.20');
  assert.equal(late.snap.launch, 'NORMAL'); assert.equal(late.snap.launchMul, 1);
});

// ---- lane changes (5) ----------------------------------------------------------------------------------------------------

// Track A, piece 4 (the back straight, from 287.08): zone [297.08, 432.08], start window ends at 414.08.
// The charge strip is in lane 2 from 317.08 to 367.08. The zone on the start straight is [20, 85].
test('lane change: armed until the zone, 18 m quintic curve, logical lane at half-way, costs no speed', () => {
  const race = rolling([{ lane: 1, s: 288, v: 30 }, { lane: 0, s: 288, v: 30 }]);
  const c = race.internal.cars[0]; const twin = race.internal.cars[1];
  const ev = [];
  let start = null; let end = null; let halfLane = -1;
  for (let k = 0; k < 200; k++) {
    race.step([{ throttle: true, lane: k === 0 ? 1 : 0, boost: false }, HOLD]);
    for (const e of race.drainEvents()) {
      ev.push(e);
      if (e.type === 'laneStart') start = { p: c.lc.p0 };
      if (e.type === 'laneEnd') end = { p: c.p };
    }
    if (c.lc.state === 'CHANGING') {
      const u = (c.p - c.lc.p0) / LC_LEN;
      near(c.d, 0 + (-3 - 0) * quintic(u), 1e-12, 'd follows the quintic');
      assert.equal(c.lane, u >= 0.5 ? 2 : 1);
      const snap = race.snapshot().cars[0];
      near(snap.lc.slope, (-3 * 30 * u * u * (1 - u) * (1 - u)) / LC_LEN, 1e-12, 'slope'); assert.equal(snap.lc.to, 2); assert.equal(snap.lc.from, 1);
      if (u >= 0.5 && halfLane < 0) halfLane = c.lane;
    }
    assert.equal(c.v, twin.v, 'a lane change costs nothing');
  }
  assert.deepEqual(types(ev, 'laneArmed', 'laneStart', 'laneEnd', 'laneDenied').map((e) => e.type), ['laneArmed', 'laneStart', 'laneEnd']);
  assert.ok(start.p >= 297.08 && start.p < 297.08 + 0.3, `starts at the zone start (${start.p})`);
  assert.ok(end.p - start.p >= LC_LEN && end.p - start.p < LC_LEN + 0.4, 'the change is 18 m long');
  assert.equal(halfLane, 2); assert.equal(c.lane, 2); assert.equal(c.d, -3); assert.equal(c.laneChanges, 1); assert.equal(c.lc.state, 'IDLE');
  assert.equal(types(ev, 'stripEnter').length, 1, 'now on the strip lane');
});

test('lane requests: double, cancel, edge refusal, queue during a change, two changes per zone', () => {
  let race = rolling([{ lane: 0, s: 88, v: 25 }]);                 // past the start window of the first zone
  let c = race.internal.cars[0];
  let ev = run(race, 1, [{ throttle: true, lane: -1, boost: false }]);
  assert.deepEqual(types(ev, 'laneDenied', 'laneArmed').map((e) => [e.type, e.reason]), [['laneDenied', 'edge']]); assert.equal(c.lc.state, 'IDLE');
  ev = run(race, 3, (k) => [{ throttle: true, lane: [1, 1, 1][k], boost: false }]);
  assert.deepEqual(types(ev, 'laneArmed').map((e) => e.count), [1, 2]); assert.equal(c.lc.count, 2, 'count never exceeds 2');
  ev = run(race, 1, [{ throttle: true, lane: -1, boost: false }]);
  assert.equal(c.lc.count, 1); assert.equal(c.lc.state, 'ARMED');
  ev = run(race, 1, [{ throttle: true, lane: -1, boost: false }]);
  assert.deepEqual(ev.map((e) => e.type), ['laneCancel']); assert.equal(c.lc.state, 'IDLE');
  // Double change = two consecutive 18 m changes; a third request in the same zone waits for the next zone.
  race = rolling([{ lane: 0, s: 290, v: 25 }]); c = race.internal.cars[0];
  ev = [];
  for (let k = 0; k < 600 && c.s < 420; k++) for (const e of run(race, 1, [{ throttle: true, lane: k < 2 ? 1 : (k === 200 ? -1 : 0), boost: false }])) ev.push(e);
  const seq = types(ev, 'laneStart', 'laneEnd').map((e) => `${e.type}:${e.from ?? ''}${e.to ?? e.lane}`);
  assert.deepEqual(seq, ['laneStart:01', 'laneEnd:1', 'laneStart:12', 'laneEnd:2']);
  assert.equal(c.laneChanges, 2); assert.equal(c.lane, 2);
  assert.equal(c.lc.state, 'ARMED', 'a third request in the zone stays armed for the next zone'); assert.equal(c.lc.dir, -1);
  assert.equal(types(ev, 'laneDenied').length, 0);
  // Input during a change is queued and becomes an armed request when the change completes.
  race = rolling([{ lane: 1, s: 306, v: 20 }]); c = race.internal.cars[0];
  ev = run(race, 40, (k) => [{ throttle: true, lane: k === 0 ? 1 : (k === 30 ? -1 : 0), boost: false }]);
  assert.equal(c.lc.state, 'CHANGING'); assert.equal(c.lc.queued, -1);
  ev = run(race, 200, [HOLD]);
  assert.deepEqual(types(ev, 'laneEnd', 'laneArmed', 'laneStart').map((e) => e.type), ['laneEnd', 'laneArmed', 'laneStart', 'laneEnd']);
  assert.equal(c.lane, 1, 'went right, then back left'); assert.equal(c.laneChanges, 2);
});

test('lane change is refused while the target is not clear; a blocked window drops the request', () => {
  // Same speed, alongside in the target lane for the whole window.
  let race = rolling([{ lane: 1, s: 300, v: 30 }, { lane: 2, s: 301, v: 30 }]);
  let ev = [];
  let sDenied = -1;
  for (let k = 0; k < 500; k++) {
    for (const e of run(race, 1, [{ throttle: true, lane: k === 0 ? 1 : 0, boost: false }, HOLD])) { ev.push(e); if (e.type === 'laneDenied') sDenied = race.internal.cars[0].s; }
  }
  assert.equal(types(ev, 'laneStart').length, 0);
  const denied = types(ev, 'laneDenied');
  assert.equal(denied.length, 1); assert.equal(denied[0].reason, 'blocked'); assert.equal(race.internal.cars[0].lc.state, 'IDLE');
  assert.ok(sDenied > 414.08 && sDenied < 414.08 + 1, `refused at the end of the start window, not before (${sDenied})`);
  // Closing speed widens the blocked interval: a faster car 12 m behind in the target lane blocks, a matched one does not.
  for (const [vBehind, expectStart] of [[30, true], [45, false]]) {
    race = rolling([{ lane: 1, s: 320, v: 30 }, { lane: 2, s: 308, v: vBehind }]);
    ev = run(race, 3, (k) => [{ throttle: true, lane: k === 0 ? 1 : 0, boost: false }, HOLD]);
    assert.equal(types(ev, 'laneStart').length === 1, expectStart, `car behind at ${vBehind} m/s`);
  }
  // Two cars want the same lane on the same tick: the car ahead claims it, the other sees it as claimed.
  race = rolling([{ lane: 0, s: 320, v: 30 }, { lane: 2, s: 322, v: 30 }]);
  ev = run(race, 2, (k) => [{ throttle: true, lane: k === 0 ? 1 : 0, boost: false }, { throttle: true, lane: k === 0 ? -1 : 0, boost: false }]);
  assert.deepEqual(types(ev, 'laneStart').map((e) => e.car), ['c1']);
});

test('side rub: a change less than half done aborts when a car arrives alongside in the target lane', () => {
  const race = rolling([{ lane: 1, s: 320, v: 30 }, { lane: 2, s: 313, v: 30 }]);
  const [x, y] = race.internal.cars;
  let ev = run(race, 2, (k) => [{ throttle: true, lane: k === 0 ? 1 : 0, boost: false }, HOLD]);
  assert.equal(types(ev, 'laneStart').length, 1);
  y.v = 46;                                               // the car behind suddenly closes at 16 m/s
  ev = [];
  let sAfter = -1; let vBefore = 0; let vAfter = 0;
  for (let k = 0; k < 90; k++) {
    const v0 = x.v;
    for (const e of run(race, 1, [HOLD, HOLD])) { ev.push(e); if (e.type === 'sideRub') { sAfter = x.S; vBefore = v0; vAfter = x.v; } }
  }
  const rub = types(ev, 'sideRub');
  assert.equal(rub.length, 1); assert.equal(rub[0].car, 'c0'); assert.equal(rub[0].other, 'c1');
  const end = types(ev, 'laneEnd').find((e) => e.car === 'c0');
  assert.ok(end && end.aborted === true && end.lane === 1, 'back in the origin lane');
  assert.equal(x.lane, 1); assert.equal(x.d, 0); assert.equal(x.laneChanges, 0, 'an aborted change does not count');
  assert.equal(x.lapClean, false); near(sAfter, 0.9, 1e-9, '−0.10 stability');
  near(vAfter / vBefore, 0.97, 0.004, 'and 3 % of its speed'); assert.equal(y.S, 1, 'the other car is not affected'); assert.equal(y.lapClean, true);
});

// ---- drafting (6.3) ----------------------------------------------------------------------------------------------------------

test('draft: factor from the bumper gap, only directly behind, only above 15 m/s; charges 3 cu/s', () => {
  const draftAt = (gap, opts = {}) => {
    const race = rolling([{ lane: 1, s: 340, v: 40 }, { lane: opts.lane ?? 1, s: 340 - CAR_LEN - gap, v: opts.v ?? 40 }]);
    const ev = run(race, 1, [HOLD, HOLD]);
    return { draft: race.internal.cars[1].draft, ev, race };
  };
  near(draftAt(6).draft, 1, 1e-9, 'full draft at 6 m'); near(draftAt(17).draft, 0.5, 1e-9, 'half at 17 m'); assert.equal(draftAt(28).draft, 0);
  near(draftAt(2).draft, 1, 0, 'clamped'); assert.equal(draftAt(10, { lane: 2 }).draft, 0, 'no side draft'); assert.equal(draftAt(10, { v: 14 }).draft, 0, 'below 15 m/s');
  const x = draftAt(6);
  assert.deepEqual(types(x.ev, 'draftEnter').map((e) => [e.car, e.target]), [['c1', 'c0']]);
  assert.equal(x.race.snapshot().cars[1].draftTarget, 'c0');
  near(x.race.internal.cars[1].cu, 3 * DT, 1e-9, 'draft charge'); near(x.race.internal.cars[1].draftTime, DT, 1e-12, 'draftTime');
  // Aero drag is halved in full draft: +1.3 m/s² at 40 m/s (0.5 · AERO · v²).
  near(x.race.internal.cars[1].a - x.race.internal.cars[0].a, 0.5 * 0.0016 * 1600, 1e-9, 'extra acceleration in the tow');
});

// ---- boost (7) -------------------------------------------------------------------------------------------------------------------

test('boost: firing, stacking cap, 0.35 s buffer, empty, charge sources and cells', () => {
  let race = rolling([{ lane: 1, s: 10, v: 20 }], { rules: { startCu: 75 } });
  let c = race.internal.cars[0];
  let ev = run(race, 1, [{ throttle: true, lane: 0, boost: true }]);
  assert.deepEqual(types(ev, 'boostFire').length, 1); assert.equal(c.cu, 50); near(c.boostT, 1.2 - DT, 1e-9, 'burst timer'); assert.equal(c.boostsFired, 1);
  assert.equal(race.snapshot().cars[0].boosting, true);
  run(race, 2, [{ throttle: true, lane: 0, boost: true }]);
  assert.equal(c.cu, 0); near(c.boostT, 3.6 - 3 * DT, 1e-9, 'three bursts stacked');
  race = rolling([{ lane: 1, s: 10, v: 20 }], { rules: { startCu: 100 } });       // meter is capped at 75 = 3 cells
  c = race.internal.cars[0]; assert.equal(c.cu, 75);
  // Buffer: a request below one cell waits 0.35 s, fires if the meter gets there, else boostEmpty.
  race = rolling([{ lane: 1, s: 10, v: 20 }], { rules: { startCu: 20 } }); c = race.internal.cars[0];
  ev = run(race, 60, (k) => { if (k === 20) addCharge(race.internal, c, 10); return [{ throttle: true, lane: 0, boost: k === 0 }]; });
  assert.deepEqual(types(ev, 'boostFire', 'boostEmpty', 'cellFilled').map((e) => e.type), ['cellFilled', 'boostFire']); assert.equal(c.cu, 5);
  race = rolling([{ lane: 1, s: 10, v: 20 }], { rules: { startCu: 20 } }); c = race.internal.cars[0];
  ev = run(race, 60, (k) => [{ throttle: true, lane: 0, boost: k === 0 }]);
  const empty = types(ev, 'boostEmpty');
  assert.equal(empty.length, 1); near(empty[0].time, 0.35, DT + 1e-9, 'expires after 0.35 s'); assert.equal(c.boostsFired, 0);
  // Edge charge: EDGE_CHARGE · edge² (6 cu/s at the limit, also for 1 < ρ ≤ 1.15, nothing above), × chargeMul; none in a burst.
  const fake = (rho, mul = 1) => ({ id: 'x', index: 0, cu: 0, rho, edge: Math.min(1, Math.max(0, (rho - 0.85) / 0.15)), draft: 0, onStrip: false, dist: 0, stats: { chargeMul: mul } });
  const gain = (rho, mul, burst = false) => { const f = fake(rho, mul); chargeTick(race.internal, f, burst); return f.cu / DT; };
  near(gain(0.925), 1.5, 1e-9, 'edge 0.5 → 1.5 cu/s'); near(gain(1.0), 6, 1e-9, 'limit'); near(gain(1.1), 6, 1e-9, 'over, inside the band');
  assert.equal(gain(1.2), 0); assert.equal(gain(0.8), 0); near(gain(1.0, 1.39), 6 * 1.39, 1e-9, 'chargeMul'); assert.equal(gain(1.0, 1, true), 0, 'nothing during a burst');
  assert.equal(edgeFactor(fake(1.16)), 0); assert.equal(edgeFactor(fake(1.15)), 1);
  // Charge strip: 0.3 cu per metre along the lane; track A's 50 m strip in lane 2 pays 15 cu.
  race = rolling([{ lane: 2, s: 300, v: 30 }]); c = race.internal.cars[0];
  ev = run(race, 300, [HOLD]);
  assert.deepEqual(types(ev, 'stripEnter', 'stripExit').map((e) => e.type), ['stripEnter', 'stripExit']); near(c.cu, 15, 0.3, 'strip income');
});

// ---- deslot, re-slot, ghost (3.5, 3.6) ----------------------------------------------------------------------------------------------

test('deslot: car leaves at once, keeps its meter, loses burst and armed request; re-slots after deslotTime as a ghost', () => {
  for (const deslotTime of [1.8, 0.8]) {
    const race = rolling([{ lane: 1, s: 150, v: 40 }, { lane: 1, s: 100, v: 25 }], { rules: { startCu: 50, deslotTime } });
    const [c, other] = race.internal.cars;
    run(race, 5, (k) => [{ throttle: true, lane: k === 0 ? 1 : 0, boost: k === 1 }, HOLD]);
    assert.equal(c.lc.state, 'ARMED'); assert.ok(c.boostT > 0);
    c.S = -0.01;
    const sAt = c.s;
    let ev = run(race, 1, [HOLD, HOLD]);
    const d = types(ev, 'deslot')[0];
    assert.ok(d && d.cause === 'grip' && d.by === null); assert.ok(d.v > 39); assert.equal(c.mode, 'DESLOTTED');
    assert.equal(types(ev, 'boostEnd').length, 1); assert.equal(c.boostT, 0); assert.equal(c.cu, 25, 'meter not reduced');
    assert.equal(c.lc.state, 'IDLE'); assert.equal(c.lapClean, false); assert.equal(c.deslots, 1);
    near(d.vFrac, d.v / 46, 1e-12, 'vFrac'); assert.equal(c.maxDeslotSpeedFrac, d.vFrac);
    const snap = race.snapshot().cars[0];
    assert.equal(snap.mode, 'DESLOTTED'); assert.equal(snap.v, 0); assert.equal(snap.stab, 0);
    const n = Math.round(deslotTime * 120);
    ev = run(race, n - 2, [HOLD, HOLD]);
    assert.equal(types(ev, 'reslot').length, 0, 'not back early'); assert.ok(Math.abs(c.s - sAt) < 0.5, 'keeps its progress');
    ev = run(race, 3, [HOLD, HOLD]);
    assert.equal(types(ev, 'reslot').length, 1); assert.equal(c.mode, 'RACING'); assert.equal(c.ghost, true); assert.equal(c.S, 1);
    // The slower car drives through the ghost without contact; the ghost ends after ≥ 1.2 s once clear.
    other.p = c.p - 5; other.s = other.p; other.v = 30;
    ev = run(race, 400, [LIFT, HOLD]);
    assert.equal(types(ev, 'bump').length, 0, 'ghosts do not collide'); assert.ok(other.p > c.p + 20, 'the other car went through');
    const ge = types(ev, 'ghostEnd');
    assert.equal(ge.length, 1); assert.ok(ge[0].time >= 0, 'ghostEnd emitted'); assert.equal(c.ghost, false);
  }
});

test('re-slot waits (at most 1 s) while a car sits on the re-slot point; a bump deslot names its cause', () => {
  const race = rolling([{ lane: 1, s: 340, v: 30 }, { lane: 1, s: 320, v: 0 }]);
  const [c, parked] = race.internal.cars;
  c.S = -1;
  run(race, 1, [LIFT, LIFT]);
  parked.p = c.p + 2; parked.s = parked.p; parked.v = 0;                // parks 2 m from the re-slot point
  const ev = run(race, 400, [LIFT, LIFT]);
  const back = types(ev, 'reslot')[0];
  near(back.time, 1.8 + 1.0, 3 * DT, 're-slots after the 1 s extra wait (the deslot was at t = 0)');
  // Rear-ended while already on the limit: the deslot is blamed on the bump.
  const r2 = rolling([{ id: 'front', lane: 1, s: 350, v: 30 }, { id: 'rear', lane: 1, s: 345.8, v: 47 }]);
  const f = r2.internal.cars[0];
  f.S = 0.2;
  const ev2 = run(r2, 3, [HOLD, HOLD]);
  const d = types(ev2, 'deslot')[0];
  assert.ok(d, 'front car deslots'); assert.equal(d.car, 'front'); assert.equal(d.cause, 'bump'); assert.equal(d.by, 'rear');
});

// ---- modes (13) ------------------------------------------------------------------------------------------------------------------------

const refDriver = (race, i, rho = 0.96) => {
  const prof = [];
  for (let l = 0; l < race.track.lanes; l++) prof.push(referenceProfile(race.track, race.stats[i], l, { rho }));
  const car = race.internal.cars[i];
  return () => ({ throttle: car.mode === 'RACING' && referenceThrottle(race.track, prof[car.lane], car.s, car.v), lane: 0, boost: false });
};
function drive(race, rhos, hook) {
  const drivers = race.internal.cars.map((c, i) => (c.traffic ? null : refDriver(race, i, rhos[i % rhos.length])));
  const ev = [];
  let guard = 0;
  while (race.state !== 'DONE' && guard++ < 120 * 600) {
    const inputs = drivers.map((d) => (d ? d() : null));
    if (hook) hook(inputs, race);
    race.step(inputs);
    for (const e of race.drainEvents()) ev.push(e);
  }
  assert.equal(race.state, 'DONE', `${race.mode} must terminate`);
  return ev;
}
const grid = (n, humans = 1) => Array.from({ length: n }, (_, i) => ({ id: i < humans ? `p${i}` : `ai${i}`, driver: i < humans ? `human:${i}` : `ai:x${i}`, stats: NIB, gridSlot: i, carId: 'nib' }));

test('RACE: laps, sectors, finish order, results; timeout 30 s after the winner with an estimated time', () => {
  const race = createRace({ mode: 'RACE', track: A, laps: 3, cars: grid(4, 0), meta: { resultId: 'r_1', context: 'career:L1E1', trackSlot: 'T1', classId: 'C' } });
  const ev = drive(race, [0.96, 0.92, 0.88, 0.84]);
  const fin = types(ev, 'finish');
  assert.deepEqual(fin.map((e) => e.pos), [1, 2, 3, 4]); assert.equal(types(ev, 'raceEnd').length, 1);
  assert.equal(types(ev, 'finalLap').length, 4); assert.equal(types(ev, 'lap').length, 12); assert.equal(types(ev, 'sector').length, 36);
  const rs = race.results();
  assert.deepEqual(rs.map((r) => r.position).sort(), [1, 2, 3, 4]);
  for (const r of rs) {
    assert.equal(r.finished, true); assert.equal(r.lapTimes.length, 3); assert.equal(r.positionAtLapEnd.length, 3);
    near(r.lapTimes.reduce((a, b) => a + b, 0), r.totalTime, 1e-9, 'laps sum to the total (lap 1 starts at GO)');
    near(r.bestLap, Math.min(...r.lapTimes), 0, 'bestLap'); assert.equal(r.positionAtLapEnd[2], r.position);
    assert.equal(r.ledLaps, r.positionAtLapEnd.filter((p) => p === 1).length);
    const inLanes = r.laneTime.reduce((a, b) => a + b, 0);
    assert.ok(inLanes <= r.totalTime && inLanes > r.totalTime - 3.5, `laneTime covers the race from the first line crossing (${inLanes} of ${r.totalTime})`);
    assert.ok(r.distanceM > 3 * 629 && r.distanceM < 3 * 668 + 50, `distance ${r.distanceM}`);
    assert.equal(r.resultId, 'r_1'); assert.equal(r.context, 'career:L1E1'); assert.equal(r.trackSlot, 'T1'); assert.equal(r.classId, 'C'); assert.equal(r.carId, 'nib');
    assert.equal(r.fieldSize, 4); assert.equal(r.mode, 'RACE'); assert.equal(r.trackId, 'lamp_loop'); assert.equal(r.edgeScore, 0);
  }
  const win = rs.find((r) => r.position === 1); const second = rs.find((r) => r.position === 2);
  near(win.marginToNext, second.totalTime - win.totalTime, 1e-9, 'winner margin'); near(second.marginToNext, -win.marginToNext, 1e-9, 'loser margin');
  assert.equal(rs.filter((r) => r.fastestLapOfRace).length, 1);
  assert.equal(race.result('nope'), null); assert.equal(race.result(0), race.result('ai0'), 'cached once DONE');
  // Timeout: car 1 never moves. No human in the field → the event ends 30 s after the first finisher.
  const r2 = createRace({ mode: 'RACE', track: A, laps: 1, cars: grid(2, 0) });
  const ev2 = drive(r2, [0.96], (inputs) => { inputs[1] = LIFT; });
  const t1 = types(ev2, 'finish')[0].time;
  near(types(ev2, 'raceEnd')[0].at, t1 + 30, 2 * DT, 'cut-off 30 s after the winner');
  const loser = r2.result('ai1');
  assert.equal(loser.position, 2); assert.equal(loser.didFinish, false); assert.ok(loser.totalTime > t1 + 30, 'estimated time is beyond the cut-off');
  // A human who finishes ends the event at once, even with AI cars still running.
  const r3 = createRace({ mode: 'RACE', track: A, laps: 1, cars: grid(3, 1) });
  const ev3 = drive(r3, [0.96, 0.7, 0.7]);
  near(types(ev3, 'raceEnd')[0].at, types(ev3, 'finish')[0].time, 2 * DT, 'ends with the human');
  assert.deepEqual(r3.results().map((r) => r.position).sort(), [1, 2, 3]);
});

test('cut off at the finish: a car still running is timed from the road behind the leader; times never fall down the order (R2-CORE-01)', () => {
  // The human wins and ends the event at once; the three AI cars are still on their last lap. Each one's time is the
  // winner's line time plus the time since the winner passed the spot where it stands (01 §13.1: margins are
  // differences of passing times), so the winner's margin is the gap on the road, not a pace extrapolation.
  const race = createRace({ mode: 'RACE', track: A, laps: 2, cars: grid(4, 1) });
  const trace = [[], [], [], []];
  drive(race, [0.97, 0.93, 0.9, 0.86], (inputs, r) => { r.internal.cars.forEach((c, i) => trace[i].push([r.time, c.p])); });
  const R = race.internal;
  const lead = R.cars[0];
  const pLine = 2 * A.L;
  const tAt = (tr, p) => {
    for (let k = 1; k < tr.length; k++) if (tr[k][1] >= p) return tr[k - 1][0] + ((tr[k][0] - tr[k - 1][0]) * (p - tr[k - 1][1])) / (tr[k][1] - tr[k - 1][1]);
    return NaN;
  };
  assert.equal(lead.finished, true);
  near(R.endTime, lead.finishTime + DT, DT, 'the event ends on the tick the human crosses');
  const rs = race.results().sort((x, y) => x.position - y.position);
  assert.equal(rs[0].id, 'p0');
  let cut = 0;
  for (const r of rs.slice(1)) {
    const c = R.cars[race.carIndex(r.id)];
    if (r.didFinish) continue;
    cut++;
    assert.ok(c.p < pLine && c.p > A.L, `${r.id} is on its last lap (p ${c.p.toFixed(1)})`);
    near(r.totalTime, lead.finishTime + R.endTime - passingTime(R, lead, c.p), 1e-9, `${r.id}: leader's line time + its road gap`);
    // The 50 m checkpoints, linear in between, against the leader's per-tick positions.
    near(r.totalTime, lead.finishTime + R.endTime - tAt(trace[0], c.p), 0.15, `${r.id}: the road gap where it stands`);
    const own = R.endTime + (pLine - c.p) / (A.L / c.lastLap);
    assert.ok(Math.abs(r.totalTime - own) > 1e-6, `${r.id}: not 01's pace estimate (${own.toFixed(3)})`);
  }
  assert.equal(cut, 3, 'three cars cut off');
  near(rs[0].marginToNext, rs[1].totalTime - rs[0].totalTime, 1e-9, 'winner margin = runner-up time − winner time');
  near(rs[0].marginToNext, R.endTime - tAt(trace[0], R.cars[race.carIndex(rs[1].id)].p), 0.15, 'winner margin = the gap on the road');
  for (let k = 1; k < rs.length; k++) {
    assert.ok(rs[k].totalTime >= rs[k - 1].totalTime, `P${k + 1} ${rs[k].totalTime} is not quicker than P${k} ${rs[k - 1].totalTime}`);
    near(rs[k].marginToNext, -(rs[k].totalTime - rs[0].totalTime), 1e-9, `P${k + 1} margin`);
  }
  // passingTime: the checkpoint table, the line closes it; outside the table −1.
  near(passingTime(R, lead, 0), lead.cpTimes[0], 1e-12, 'checkpoint 0');
  near(passingTime(R, lead, 150), lead.cpTimes[3], 1e-12, 'checkpoint 3');
  near(passingTime(R, lead, 175), 0.5 * (lead.cpTimes[3] + lead.cpTimes[4]), 1e-12, 'half-way between checkpoints');
  assert.ok(passingTime(R, lead, pLine - 1e-6) <= lead.finishTime && passingTime(R, lead, pLine - 1e-6) > lead.finishTime - 0.01, 'the line closes the table');
  assert.equal(passingTime(R, lead, -1), -1); assert.equal(passingTime(R, lead, pLine), -1);

  // A human cut off by the timeout keeps 01 §13.1's estimate; an AI car classified behind it is never quicker.
  const r2 = createRace({ mode: 'RACE', track: A, laps: 2, cars: [
    { id: 'ai0', driver: 'ai:a', stats: NIB, gridSlot: 0 }, { id: 'p1', driver: 'human:0', stats: NIB, gridSlot: 1 },
    { id: 'ai2', driver: 'ai:b', stats: NIB, gridSlot: 2 }] });
  const stopAt = [Infinity, A.L + 100, A.L + 90];
  drive(r2, [0.97, 0.85, 0.84], (inputs, r) => {
    for (let i = 1; i < 3; i++) {
      const c = r.internal.cars[i];
      if (c.p >= stopAt[i]) { inputs[i] = LIFT; c.v = 0; c.motor = 0; }
    }
  });
  const R2 = r2.internal;
  const w = R2.cars[0]; const h = R2.cars[1]; const b = R2.cars[2];
  near(R2.endTime, w.finishTime + 30, 2 * DT, 'cut-off 30 s after the winner');
  assert.ok(h.p > b.p && h.lastLap > 0, 'the human stopped ahead of the AI car, after one full lap');
  const res2 = r2.results().sort((x, y) => x.position - y.position);
  assert.deepEqual(res2.map((r) => r.id), ['ai0', 'p1', 'ai2']);
  near(res2[1].totalTime, R2.endTime + (2 * A.L - h.p) / (A.L / h.lastLap), 1e-9, "the human's time is 01's estimate");
  const road = w.finishTime + R2.endTime - passingTime(R2, w, b.p);
  assert.ok(road < res2[1].totalTime, `the AI car's road time ${road.toFixed(2)} would beat the human's estimate ${res2[1].totalTime.toFixed(2)}`);
  near(res2[2].totalTime, res2[1].totalTime, 1e-9, 'so it is raised to the time of the car classified ahead of it');
});

test('overtakes: 2 m hysteresis, once per crossing, +5 cu, boost / draft tags; lapping and ghosts do not count', () => {
  let race = rolling([{ id: 'slow', lane: 1, s: 20, v: 25 }, { id: 'fast', lane: 0, s: 8, v: 40 }]);
  const [slow, fast] = race.internal.cars;
  let ev = run(race, 240, (k) => [k % 3 === 0 ? HOLD : LIFT, HOLD]);
  const ot = types(ev, 'overtake');
  assert.equal(ot.length, 1); assert.deepEqual([ot[0].by, ot[0].of, ot[0].boost, ot[0].draft], ['fast', 'slow', false, false]);
  assert.equal(fast.overtakes, 1); assert.equal(slow.timesPassed, 1); assert.equal(fast.cu, 5, 'overtake bonus');
  assert.deepEqual(types(ev, 'position').map((e) => [e.car, e.from, e.to]).slice(0, 2), [['fast', 2, 1], ['slow', 1, 2]]);
  // A lapping pass (the passer is already a lap ahead in progress) is not an overtake.
  race = rolling([{ id: 'back', lane: 1, s: 20, v: 25 }, { id: 'leader', lane: 0, s: 8, v: 40 }]);
  race.internal.cars[1].p += A.L; race.internal.cars[1].pPrev += A.L;
  ev = run(race, 240, (k) => [k % 3 === 0 ? HOLD : LIFT, HOLD]);
  assert.equal(types(ev, 'overtake').length, 0);
  // Passing a ghost is a position gained, not an overtake.
  race = rolling([{ id: 'ghost', lane: 1, s: 20, v: 25 }, { id: 'fast', lane: 0, s: 8, v: 40 }]);
  race.internal.cars[0].ghost = true;
  ev = run(race, 100, [LIFT, HOLD]);
  assert.equal(types(ev, 'overtake').length, 0); assert.ok(types(ev, 'position').length >= 2); assert.equal(race.internal.cars[1].overtakes, 0);
  // Boost tag.
  race = rolling([{ id: 'slow', lane: 1, s: 20, v: 25 }, { id: 'fast', lane: 0, s: 8, v: 30 }], { rules: { startCu: 75 } });
  ev = run(race, 240, (k) => [k % 3 === 0 ? HOLD : LIFT, { throttle: true, lane: 0, boost: k < 2 }]);
  assert.equal(types(ev, 'overtake')[0].boost, true); assert.equal(race.internal.cars[1].boostOvertakes, 1);
});

test('TA: out-lap untimed, every timed lap starts with exactly one cell, medals from RaceConfig.medals', () => {
  const race = createRace({ mode: 'TA', track: A, laps: 3, cars: grid(1), medals: { bronze: 20.5, silver: 19.0, gold: 18.75, volt: 18.0 } });
  const car = race.internal.cars[0];
  const cuAtLine = [];
  const ev = drive(race, [0.96], (inputs) => { if (car.cu > 30 && car.s > 300 && car.s < 310) inputs[0].boost = true; });
  const laps = types(ev, 'lap');
  assert.deepEqual(laps.map((e) => [e.lap, e.outLap]), [[0, true], [1, false], [2, false], [3, false]]);
  const r = race.result('p0');
  assert.equal(r.lapTimes.length, 3); near(r.totalTime, r.lapTimes.reduce((a, b) => a + b, 0), 1e-9, 'timed laps only');
  assert.ok(r.totalTime < race.time - 19, 'the out-lap is excluded'); assert.equal(r.position, 1); assert.equal(r.fieldSize, 1); assert.equal(r.gridPos, 1);
  assert.deepEqual(r.positionAtLapEnd, [1, 1, 1]); assert.equal(r.cleanLaps, 3);
  assert.ok(r.bestLap > 18.3 && r.bestLap < 19.0, `flying laps about 18.8 s (${r.bestLap})`);
  assert.equal(r.medal, r.bestLap <= 18.75 ? 3 : 2); assert.equal(r.lapsUnder.bronze, 3); assert.equal(r.lapsUnder.volt, 0);
  // Meter is exactly 25 cu right after each of the three crossings that start a timed lap.
  const r2 = createRace({ mode: 'TA', track: A, laps: 2, cars: grid(1), rules: { startCu: 0 } });
  const c2 = r2.internal.cars[0];
  const d2 = refDriver(r2, 0);
  let lastLaps = 0;
  while (r2.state !== 'DONE') {
    r2.step([d2()]);
    if (c2.lapsDone !== lastLaps) { lastLaps = c2.lapsDone; cuAtLine.push(c2.cu); }
  }
  assert.equal(cuAtLine[0], CELL_CU); assert.equal(cuAtLine[1], CELL_CU); assert.equal(cuAtLine.length, 3);
});

test('ELIM: last car out each lap, classified n-th; last car alive wins; the event ends 1.5 s after the human is out', () => {
  const race = createRace({ mode: 'ELIM', track: A, cars: grid(4, 0) });
  assert.equal(race.snapshot().lapsTotal, 3);
  const ev = drive(race, [0.96, 0.93, 0.90, 0.86]);
  assert.deepEqual(types(ev, 'eliminated').map((e) => [e.car, e.pos]), [['ai3', 4], ['ai2', 3], ['ai1', 2]]);
  const fin = types(ev, 'finish');
  assert.deepEqual(fin.map((e) => [e.car, e.pos]), [['ai0', 1]]);
  const laps = types(ev, 'lap');
  // Each elimination happens on the tick the last-but-one car completes that lap.
  const out = types(ev, 'eliminated');
  for (let k = 0; k < 3; k++) {
    const crossers = laps.filter((l) => l.lap === k + 1).map((l) => l.tick);
    assert.equal(out[k].tick, crossers[crossers.length - 1], `elimination ${k + 1} on the tick of the last crossing`);
    assert.equal(crossers.length, 3 - k, 'the eliminated car never completes the lap');
  }
  assert.deepEqual(race.results().map((r) => [r.id, r.position]), [['ai0', 1], ['ai1', 2], ['ai2', 3], ['ai3', 4]]);
  near(race.result('ai2').totalTime, out[1].time + DT, 1e-9, 'totalTime = time of elimination');
  assert.ok(race.result('ai0').marginToNext > 0); assert.equal(race.result('ai0').lapTimes.length, 3);
  // Human parked on the grid: out at the end of lap 1, event over 1.5 s later.
  const r2 = createRace({ mode: 'ELIM', track: A, cars: grid(3, 1) });
  const ev2 = drive(r2, [0.96], (inputs) => { inputs[0] = LIFT; });
  const o2 = types(ev2, 'eliminated');
  assert.deepEqual(o2.map((e) => [e.car, e.pos]), [['p0', 3]]);
  near(types(ev2, 'raceEnd')[0].at, o2[0].time + DT + 1.5, 2 * DT, 'ends 1.5 s after the player is out');
  const pr = r2.result('p0');
  assert.equal(pr.position, 3); assert.equal(pr.finished, true); assert.equal(pr.eliminated, true);
  // An eliminated car is intangible at once and removed after 1.5 s.
  assert.equal(r2.snapshot().cars[0].mode, 'ELIMINATED'); assert.equal(r2.snapshot().cars[0].removed, true);
});

test('DUEL and VERSUS: side-by-side starts', () => {
  const duel = createRace({ mode: 'DUEL', track: A, laps: 2, cars: grid(2, 1) });
  const [p, rival] = duel.snapshot().cars;
  assert.equal(p.p, -6); assert.equal(rival.p, -6);
  assert.equal(rival.lane, 0, 'the rival gets the best lane (lane 0 on track A)'); assert.equal(p.lane, 1, 'the player the neighbour towards the middle');
  assert.throws(() => createRace({ mode: 'DUEL', track: A, laps: 2, cars: grid(3, 1) }), /exactly 2/);
  const vs = createRace({ mode: 'VERSUS', track: A, laps: 2, cars: grid(4, 2) });
  const s = vs.snapshot().cars;
  assert.deepEqual(s.map((c) => [c.p, c.lane]), [[-6, 0], [-6, 2], [-20, 2], [-27, 1]]);
  const swapped = createRace({ mode: 'VERSUS', track: A, laps: 2, cars: grid(2, 2).map((c, i) => ({ ...c, lane: i === 0 ? 2 : 0 })) });
  assert.deepEqual(swapped.snapshot().cars.map((c) => c.lane), [2, 0], 'lane override swaps the humans on a rematch');
  const ev = drive(vs, [0.96, 0.9, 0.85, 0.8]);
  assert.equal(types(ev, 'raceEnd').length, 1);
  assert.deepEqual(vs.results().map((r) => r.position).sort(), [1, 2, 3, 4]);
  assert.throws(() => createRace({ mode: 'RACE', track: A, laps: 2, cars: [{ id: 'a', stats: NIB, gridSlot: 0 }, { id: 'b', stats: NIB, gridSlot: 0 }] }), /on top of each other/);
});

test('EDGE: fixed clock, points = 20·e²·M per metre, chain multiplier by corner, a deslot resets it', () => {
  const race = createRace({ mode: 'EDGE', track: A, duration: 45, cars: grid(1) });
  const car = race.internal.cars[0];
  let base = 0; let recomputed = 0;
  const ev = [];
  const d = refDriver(race, 0, 1.0);
  while (race.state !== 'DONE') {
    const M = race.internal.edge.M;
    race.step([d()]);
    for (const e of race.drainEvents()) ev.push(e);
    if (car.mode === 'RACING' && race.state !== 'DONE') { const es = edgeFactor(car); base += EDGE_PTS * es * es * car.dist; recomputed += EDGE_PTS * es * es * car.dist * M; }
  }
  near(types(ev, 'raceEnd')[0].at, 45, 1e-9, 'the clock'); near(race.time, 45, 1e-9, 'DONE on the tick the clock reaches the duration');
  const r = race.result('p0');
  assert.equal(r.totalTime, 45); assert.equal(r.position, 1);
  const corners = types(ev, 'edgeCorner');
  assert.ok(corners.length >= 8); assert.ok(corners.every((e) => e.heat >= 0.25), 'reference at ρ* 1.0 is hot in every corner of track A');
  assert.deepEqual(corners.slice(0, 4).map((e) => e.M), [1.5, 2, 2.5, 3]); assert.equal(Math.max(...corners.map((e) => e.M)), 5, 'capped at 5');
  assert.ok(r.edgeScore > 2.5 * base && r.edgeScore <= 5 * base, `chain is worth 3–4× the base (${r.edgeScore} vs ${base.toFixed(0)})`);
  assert.ok(Math.abs(r.edgeScore - recomputed) < 0.01 * recomputed + 30, `score ${r.edgeScore} vs recomputed ${recomputed.toFixed(0)}`);
  assert.equal(race.snapshot().edge.score, r.edgeScore); assert.equal(race.snapshot().clock, 0);
  // Cold corners reset the chain; a deslot resets it too.
  const cold = createRace({ mode: 'EDGE', track: A, duration: 30, cars: grid(1) });
  const evc = drive(cold, [0.8]);
  assert.ok(types(evc, 'edgeCorner').every((e) => e.M === 1 && e.heat < 0.08)); assert.equal(cold.result(0).edgeScore, Math.floor(cold.internal.edge.points));
  const hot = createRace({ mode: 'EDGE', track: A, duration: 30, cars: grid(1) });
  let forced = false;
  drive(hot, [1.0], (inputs, rc) => { if (!forced && rc.internal.edge.M >= 2.5) { rc.internal.cars[0].S = -1; forced = true; } else if (forced && rc.internal.cars[0].mode === 'DESLOTTED') assert.equal(rc.internal.edge.M, 1); });
  assert.ok(forced); assert.equal(hot.result(0).deslots, 1);
});

test('RUSH: 5 traffic cars, placement, pace levels, recycling, the count is the overtake score', () => {
  assert.deepEqual([rushPace(0), rushPace(4), rushPace(12), rushPace(40)].map((p) => [p.level, +p.fv.toFixed(2), +p.rhoT.toFixed(2)]),
    [[0, 0.66, 0.45], [1, 0.69, 0.49], [3, 0.75, 0.57], [10, 0.92, 0.8]]);
  const run75 = runRace({ mode: 'RUSH', track: A, duration: 75, seed: 5, cars: grid(1), traffic: { stats: NIB, count: 5 } }, { seed: 5, skills: [0.95] });
  const race = run75.race;
  assert.equal(race.carIds.length, 6); assert.deepEqual(race.carIds.slice(1), ['traffic0', 'traffic1', 'traffic2', 'traffic3', 'traffic4']);
  const r = race.result('p0');
  assert.equal(r.totalTime, 75); assert.equal(r.overtakes, race.internal.rush.count); assert.equal(run75.events.rushPass, r.overtakes);
  assert.ok(r.overtakes >= 6, `a decent driver passes traffic steadily (${r.overtakes})`);
  assert.equal(race.internal.rush.level, Math.floor(r.overtakes / 4)); assert.ok(run75.events.trafficSpawn >= r.overtakes - 5, 'passed traffic is recycled');
  assert.equal(r.fieldSize, 1); assert.equal(r.position, 1); assert.equal(race.results().length, 1, 'traffic has no result');
  assert.equal(run75.events.position || 0, 0, 'no position chatter in Rush');
  // Start layout and re-placement rules, checked as they happen.
  const r2 = createRace({ mode: 'RUSH', track: A, duration: 40, seed: 99, cars: grid(1), traffic: { stats: NIB } });
  const start = r2.snapshot().cars.slice(1);
  assert.deepEqual(start.map((c) => c.p), [60, 110, 160, 210, 260]);
  for (let k = 1; k < start.length; k++) assert.notEqual(start[k].lane, start[k - 1].lane, 'neighbours start in different lanes');
  const player = r2.internal.cars[0];
  const d = refDriver(r2, 0);
  let spawns = 0;
  while (r2.state !== 'DONE') {
    const inp = d();
    r2.step([inp]);
    for (const e of r2.drainEvents()) {
      if (e.type !== 'trafficSpawn') continue;
      spawns++;
      const t = r2.internal.cars[e.ci];
      // DECISIONS 2026-12-13 review-core: RUSH_RECYCLE_TIME s ahead at the player's averaged speed, at least
      // RUSH_RECYCLE_AHEAD m, plus 0–60 m (01 printed a flat 240–300 m).
      const ahead = Math.max(RUSH_RECYCLE_AHEAD, RUSH_RECYCLE_TIME * r2.internal.rush.vAvg);
      assert.ok(t.p - player.p >= ahead - 1 && t.p - player.p < ahead + 60 + A.L, `placed ${ahead.toFixed(0)}–${(ahead + 60).toFixed(0)} m ahead or at the next straight (${(t.p - player.p).toFixed(0)})`);
      // 01 §13.8: the lane keeps a lane free of traffic around the station (±RUSH_FREE_LANE = 30 m here).
      let near = 0;
      for (const o of r2.internal.cars) if (o !== t && o.traffic && o.mode === 'RACING' && (Math.abs(o.s - t.s) < 30 || Math.abs(o.s - t.s) > A.L - 30)) near |= 1 << o.lane;
      assert.notEqual(near | (1 << t.lane), (1 << A.lanes) - 1, 'a lane stays free of traffic around a placement');
      for (let off = -10; off <= 10; off++) assert.equal(A.kGeom[Math.floor(((t.s + off) % A.L + A.L) % A.L / A.ds)], 0, 'on a straight, no curve within 10 m');
      for (const o of r2.internal.cars) if (o !== t && o.lane === t.lane && o.mode === 'RACING') assert.ok(Math.abs(o.s - t.s) >= 30 || Math.abs(o.s - t.s) > A.L - 30, 'no car within 30 m in its lane');
      assert.ok(t.v > 0.5 * 0.66 * 46, 'appears at its target speed'); assert.equal(t.mode, 'RACING');
    }
  }
  assert.ok(spawns > 0, 'the reference driver in one lane still out-runs level-0 traffic');
  const two = createRace({ mode: 'RUSH', track: getTrack('cold_snap'), duration: 10, cars: grid(1), traffic: { stats: makeStats({ accel: 43, vTop: 67.3, grip: 32.8, brake: 37.1 }) } });
  assert.equal(two.carIds.length, 5, '4 traffic cars on a 2-lane track');
});

test('marshal: a stalled car with a car waiting behind it becomes a ghost, and solid again once it drives on (R1-CORE-02)', () => {
  // Car 0 stands on the straight at 215 m (no zone between 85 and 297 m); car 1 comes up behind it in the same lane
  // and stops behind it. Neither can change lanes here.
  const race = rolling([{ lane: 1, s: 215, v: 0 }, { lane: 1, s: 150, v: 15 }]);
  const [c0, c1] = race.internal.cars;
  let drive0 = false;
  const ev = [];
  let waitedFrom = -1;
  let ghostAt = -1;
  for (let k = 0; k < 120 * 30 && c1.p < c0.p + 40; k++) {
    const g = laneGap(A, c1.s, c0.s, 0) - CAR_LEN;
    const thr1 = !tangible(c0) || g > 3 + 0.4 * c1.v + (c1.v * c1.v) / 30;
    race.step([{ throttle: drive0, lane: 0, boost: false }, { throttle: thr1, lane: 0, boost: false }]);
    for (const e of race.drainEvents()) ev.push(e);
    if (waitedFrom < 0 && c1.v < 3 && g < 12) waitedFrom = race.tick;
    if (ghostAt < 0 && c0.ghost) ghostAt = race.tick;
    assert.ok(tangible(c0) ? laneGap(A, c1.s, c0.s, 0) >= CAR_LEN - 1e-6 : true, 'no overlap while solid');
  }
  assert.ok(waitedFrom > 0, 'car 1 queued behind the stalled car');
  assert.ok(ghostAt > 0 && ghostAt - waitedFrom >= 238 && ghostAt - waitedFrom < 260, `ghosted after 2 s of waiting (${ghostAt - waitedFrom} ticks)`);
  assert.equal(race.snapshot().cars[0].ghost, true, 'the snapshot draws it as a ghost');
  assert.equal(ev.filter((e) => e.type === 'marshal' && e.car === 'c0').length, 1);
  assert.equal(ev.filter((e) => e.type === 'bump').length, 0, 'nobody was hit');
  assert.ok(c1.p > c0.p + 30, 'the queue drove through');
  assert.equal(c1.ghost, false, 'the moving car never became a ghost');
  // It stays a ghost while it stands still; it turns solid once it moves and nobody is on top of it.
  run(race, 240, [LIFT, HOLD]);
  assert.equal(c0.ghost, true);
  drive0 = true;
  const ev2 = run(race, 240, [HOLD, HOLD]);
  assert.equal(c0.ghost, false); assert.equal(c0.marshal, false);
  assert.equal(ev2.filter((e) => e.type === 'ghostEnd' && e.car === 'c0').length, 1);
  // A lone stalled car with nobody behind it stays solid.
  const lone = rolling([{ lane: 0, s: 215, v: 0 }, { lane: 2, s: 150, v: 0 }]);
  run(lone, 120 * 5, [LIFT, LIFT]);
  assert.equal(lone.internal.cars[0].ghost, false);
});

test('after the flag: finished cars keep their distance in a lane; a car driving through one shows it as a ghost (R1-CORE-03)', () => {
  // b crosses the line 0.5 s after a, 7 m behind and 3 m/s quicker: before the fix it drove through a once a had
  // braked to the 15 m/s parade speed and stayed merged with it.
  const race = createRace({ mode: 'RACE', track: A, laps: 1, rules: { ...NO_START, startCu: 0 },
    cars: [{ id: 'a', driver: 'ai', stats: NIB, lane: 1, startS: A.L - 3 }, { id: 'b', driver: 'ai', stats: NIB, lane: 1, startS: A.L - 14 }] });
  const [a, b] = race.internal.cars;
  a.v = 22; b.v = 25; a.motor = 1; b.motor = 1;
  let minGap = Infinity;
  let ghostTicks = 0;
  for (let k = 0; k < 120 * 25; k++) {
    race.step([HOLD, HOLD]);
    race.drainEvents();
    if (a.mode !== 'FINISHED' || b.mode !== 'FINISHED') continue;
    const g = laneGap(A, b.s, a.s, 0) - CAR_LEN;
    if (g < minGap) minGap = g;
    if (a.ghost || b.ghost) ghostTicks++;
  }
  assert.equal(race.state, 'DONE');
  assert.ok(minGap >= 3 - 0.2, `bumper gap between the finished cars ${minGap.toFixed(2)} m`);
  assert.equal(ghostTicks, 0, 'nobody overlaps, nobody is drawn as a ghost');
  near(a.v, 15, 0.5, 'the leader parades at FINISHED_SPEED'); near(b.v, 15, 0.5, 'the follower too');
  // A racing car (a human holding the throttle) drives through a finished car once its tangible second is over.
  const r2 = createRace({ mode: 'RACE', track: A, laps: 1, rules: { ...NO_START, startCu: 0 },
    cars: [{ id: 'f', driver: 'ai', stats: NIB, lane: 1, startS: A.L - 2 }, { id: 'h', driver: 'human:0', stats: NIB, lane: 1, startS: -40 }] });
  const [f, h] = r2.internal.cars;
  f.v = 20; f.motor = 1; h.v = 26; h.motor = 1;
  let overlapTicks = 0;
  let ghostWhileOverlap = 0;
  let ghostOtherwise = 0;
  for (let k = 0; k < 120 * 12; k++) {
    const g = laneGap(A, h.s, f.s, 0);
    const inp = { throttle: h.v < (h.s < 95 ? 40 : 26), lane: 0, boost: false };
    r2.step([HOLD, inp]);
    r2.drainEvents();
    const over = Math.abs(laneGap(A, h.s, f.s, 0)) < CAR_LEN - 0.05 && f.mode === 'FINISHED';
    if (over) { overlapTicks++; if (f.ghost) ghostWhileOverlap++; } else if (f.ghost) ghostOtherwise++;
    if (g < -20) break;
  }
  assert.ok(overlapTicks > 0, 'the racing car drove through the finished car');
  assert.equal(ghostWhileOverlap, overlapTicks, 'drawn as a ghost for every overlapping tick');
  assert.equal(ghostOtherwise, 0, 'and only then');
});

/** Shortest span (centre to centre, metres) of a set of tangible traffic cars that claims every lane, or Infinity. */
function shortestWall(race) {
  const cars = race.internal.cars.filter((c) => c.traffic && tangible(c));
  const track = race.track;
  const full = (1 << track.lanes) - 1;
  const bits = (c) => (1 << c.lane) | ((c.lc.state === 'CHANGING' || c.lc.state === 'ABORTING') ? 1 << c.lc.to : 0);
  let best = Infinity;
  for (const rear of cars) {
    const ahead = cars.filter((c) => c !== rear).map((c) => ({ c, g: laneGap(track, rear.s, c.s, 0) })).filter((x) => x.g >= 0).sort((a, b) => a.g - b.g);
    let m = bits(rear);
    for (const { c, g } of ahead) { m |= bits(c); if (m === full) { if (g < best) best = g; break; } }
  }
  return best;
}

test('RUSH: the free lane holds for the whole run, not only at placement (R1-CORE-01)', () => {
  // wallCap: the first car (nearest first) that completes the lane cover is held RUSH_WALL_GAP m ahead.
  const gap = new Float64Array([20, 50, 12]); const bits = new Int32Array([2, 4, 2]); const vel = new Float64Array([30, 25, 28]);
  const used = new Uint8Array(3);
  assert.equal(wallCap(2, 1, 1, gap, bits, vel, used), 30 + 0.5 * (20 - RUSH_WALL_HOLD), '2 lanes: a car in the other lane 20 m ahead');
  assert.equal(wallCap(3, 1, 3, gap, bits, vel, used), 25 + 0.5 * (50 - RUSH_WALL_HOLD), '3 lanes: the cover closes at the lane-2 car, 50 m on');
  assert.equal(wallCap(3, 1, 2, gap, new Int32Array([2, 2]), vel, used), Infinity, 'two cars in one other lane leave a lane free');
  assert.equal(wallCap(2, 1, 1, new Float64Array([1]), bits, new Float64Array([20]), used), 0.5 * 20, 'never below half the front car speed');
  // The sim's own traffic driver on two 2-lane layouts and one 3-lane layout: traffic never walls the track.
  for (const [id, seed] of [['cold_snap', 3], ['cold_snap', 1], ['lamp_loop', 4]]) {
    const track = getTrack(id);
    const race = createRace({ mode: 'RUSH', track, duration: 80, seed, cars: grid(1), traffic: { stats: NIB } });
    const d = refDriver(race, 0, 0.98);
    let worst = Infinity; let short = 0; let ticks = 0;
    while (race.state !== 'DONE') {
      race.step([d()]);
      race.drainEvents();
      if (race.state !== 'RUNNING') continue;
      const w = shortestWall(race);
      if (w < worst) worst = w;
      if (w < RUSH_WALL_GAP - 2) short++;
      ticks++;
    }
    assert.ok(short / ticks < 0.002, `${id}: traffic claiming every lane closer than ${RUSH_WALL_GAP - 2} m for ${(100 * short / ticks).toFixed(2)} % of the run (shortest ${worst.toFixed(1)} m)`);
    assert.ok(worst > RUSH_WALL_GAP - 6, `${id}: shortest wall ${worst.toFixed(1)} m`);
  }
});

test('every mode terminates, also when nobody drives (safety time limit)', () => {
  const cfg = { RACE: { laps: 2 }, TA: { laps: 1 }, ELIM: {}, DUEL: { laps: 2 }, EDGE: { duration: 20 }, RUSH: { duration: 20, traffic: { stats: NIB } }, VERSUS: { laps: 2 } };
  assert.deepEqual(Object.keys(cfg).sort(), MODES.slice().sort());
  for (const mode of MODES) {
    const n = mode === 'TA' || mode === 'EDGE' || mode === 'RUSH' ? 1 : (mode === 'DUEL' ? 2 : 4);
    const run1 = runRace({ mode, track: A, seed: 3, cars: grid(n, mode === 'VERSUS' ? 2 : 1), ...cfg[mode] }, { seed: 3, maxTicks: 120 * 400 });
    assert.equal(run1.race.state, 'DONE', `${mode} with drivers`); assert.equal(run1.events.raceEnd, 1);
    const idle = createRace({ mode, track: A, seed: 3, cars: grid(n, mode === 'VERSUS' ? 2 : 1), ...cfg[mode], rules: { maxTime: 40 } });
    let k = 0;
    while (idle.state !== 'DONE' && k++ < 120 * 60) idle.step(null);
    assert.equal(idle.state, 'DONE', `${mode} with no input`); assert.ok(idle.time <= 40 + DT);
    for (const r of idle.results()) { assert.equal(r.finished, true); assert.ok(Number.isFinite(r.totalTime)); }
    const ticks = idle.tick;
    for (let j = 0; j < 240; j++) idle.step(null);                      // stepping after DONE is harmless
    assert.equal(idle.tick, ticks + 240); assert.equal(idle.state, 'DONE');
  }
  assert.throws(() => createRace({ mode: 'DRAG', track: A, cars: grid(1) }), /mode/);
  assert.throws(() => createRace({ mode: 'RACE', track: A, cars: grid(1) }), /laps/);
  assert.throws(() => createRace({ mode: 'EDGE', track: A, cars: grid(1) }), /duration/);
});

test('fuzz: random inputs in every mode, on every layout and variant, keep the sim finite, ordered and finishing', () => {
  const ids = LAYOUT_LIST.map((d) => d.id);
  const pool = [NIB, makeStats({ accel: 35, vTop: 56.6, grip: 29.4, brake: 33.5, stabMax: 1.18 }),
    makeStats({ accel: 61.8, vTop: 82.4, grip: 40.3, brake: 47.3, stabMax: 1.36, mass: 1.25 }), makeStats({ accel: 55.9, vTop: 72.2, grip: 40.2, brake: 44.8, mass: 0.82 })];
  const seen = {};
  for (let seed = 1; seed <= 22; seed++) {
    const rng = mulberry32(seed * 7919);
    const mode = MODES[seed % 7];
    const track = getTrack(ids[seed % ids.length], { reverse: rng.chance(0.3), mirror: rng.chance(0.3) });
    const n = mode === 'TA' || mode === 'EDGE' || mode === 'RUSH' ? 1 : (mode === 'DUEL' ? 2 : 2 + rng.int(track.lanes === 2 ? 3 : 5));
    const cars = Array.from({ length: n }, (_, i) => ({ id: `c${i}`, driver: i < (mode === 'VERSUS' ? 2 : 1) ? `human:${i}` : 'ai', stats: pool[rng.int(pool.length)], gridSlot: i }));
    const race = createRace({ mode, track, seed, cars, laps: 1 + rng.int(2), duration: 20 + rng.int(20), traffic: { stats: NIB },
      rules: { maxTime: 150, deslotTime: rng.chance(0.3) ? 0.8 : 1.8, stabDrainScale: rng.chance(0.3) ? 0.6 : 1 } });
    const R = race.internal;
    const tag = `seed ${seed} ${mode} ${track.key}`;
    const prof = R.cars.map((c) => R.track.offsets.map((_, l) => referenceProfile(R.track, c.stats, l, { rho: 0.85 + 0.4 * rng.next() })));
    const style = R.cars.map(() => rng.int(3));                    // 0 follows the profile, 1 erratic, 2 never lifts
    const inputs = R.cars.map((c) => (c.traffic ? null : { throttle: false, lane: 0, boost: false }));
    let guard = 0;
    while (race.state !== 'DONE' && guard++ < 120 * 200) {
      for (let i = 0; i < n; i++) {
        const c = R.cars[i];
        const ref = referenceThrottle(R.track, prof[i][c.lane], c.s, c.v);
        inputs[i].throttle = style[i] === 2 ? true : (style[i] === 1 && rng.chance(0.15) ? !ref : ref);
        inputs[i].lane = rng.chance(0.02) ? (rng.chance(0.5) ? 1 : -1) : 0;
        inputs[i].boost = rng.chance(0.01);
      }
      race.step(inputs);
      for (const e of race.drainEvents()) seen[e.type] = (seen[e.type] || 0) + 1;
      for (let i = 0; i < R.cars.length; i++) {
        const a = R.cars[i];
        // (messages are built only on failure: this loop runs a few hundred thousand times)
        if (!(Number.isFinite(a.p + a.s + a.d + a.v + a.S + a.phi + a.cu + a.rho + a.a))) assert.fail(`${tag}: ${a.id} has a non-finite value at tick ${R.tick}`);
        if (!(a.v >= 0 && a.v < 140 && a.cu >= 0 && a.cu <= 75 && Math.abs(a.phi) <= 61 && a.lane >= 0 && a.lane < track.lanes)) assert.fail(`${tag}: range ${a.id}`);
        for (let j = i + 1; j < R.cars.length; j++) {
          const b = R.cars[j];
          if (!tangible(a) || !tangible(b) || Math.abs(a.d - b.d) >= 1.7) continue;
          if (Math.abs(laneGap(R.track, a.s, b.s, 0.5 * (a.d + b.d))) < CAR_LEN - 1e-6) assert.fail(`${tag}: ${a.id} and ${b.id} overlap at tick ${R.tick}`);
        }
      }
    }
    assert.equal(race.state, 'DONE', `${tag} must finish`);
    for (const r of race.results()) for (const [k, v] of Object.entries(r)) if (typeof v === 'number') assert.ok(Number.isFinite(v), `${tag}: result.${k}`);
  }
  for (const t of ['deslot', 'reslot', 'ghostEnd', 'bump', 'laneStart', 'laneDenied', 'laneCancel', 'boostFire', 'boostEmpty', 'overtake', 'eliminated', 'rushPass', 'trafficSpawn', 'edgeCorner', 'slickEnter', 'light']) {
    assert.ok(seen[t] > 0, `the fuzz never produced "${t}"`);
  }
});

// ---- shapes (15.3–15.5) ---------------------------------------------------------------------------------------------------------------------

test('snapshot: the fields of 01 §15.3, reused buffers (previous snapshot stays valid for one more call)', () => {
  const race = createRace({ mode: 'RACE', track: A, laps: 2, cars: grid(3), rules: { countdown: 0 } });
  const s1 = race.snapshot();
  assert.equal(race.snapshot(), s1, 'same tick → same object');
  for (let k = 0; k < 10; k++) race.step([HOLD, HOLD, HOLD]);
  const s2 = race.snapshot();
  assert.notEqual(s2, s1); assert.equal(s1.tick, 0); assert.equal(s2.tick, 10); assert.equal(s1.cars[0].v, 0); assert.ok(s2.cars[0].v > 0);
  race.step([HOLD, HOLD, HOLD]);
  assert.equal(race.snapshot(), s1, 'two buffers, alternating'); assert.equal(s1.tick, 11); assert.equal(s2.tick, 10, 'the previous one is untouched');
  const want = ['id', 'mode', 'ghost', 'p', 's', 'lane', 'd', 'v', 'aLong', 'throttle', 'motor', 'brakeLvl', 'rho', 'edge', 'over', 'stab', 'phi', 'load',
    'draft', 'draftTarget', 'cu', 'boosting', 'boostT', 'lc', 'onStrip', 'onSlick', 'light', 'lapsDone', 'lastLap', 'bestLap', 'pos'];
  for (const k of want) assert.ok(k in s1.cars[0], `car.${k}`);
  assert.deepEqual(Object.keys(s1.cars[0].lc), ['state', 'dir', 'count', 'u', 'from', 'to', 'slope']);
  for (const k of ['state', 'time', 'tick', 'mode', 'cars', 'order', 'clock', 'edge', 'rush', 'elim', 'lapsTotal']) assert.ok(k in s1, `snapshot.${k}`);
  assert.equal(s1.state, 'RUNNING'); near(s1.time, 11 * DT, 1e-12, 'time'); assert.equal(s1.cars[0].stab, 1); assert.equal(s1.cars[0].throttle, true);
  assert.deepEqual(s1.order.map((i) => s1.cars[i].pos), [1, 2, 3]);
  assert.equal(createRace({ mode: 'ELIM', track: A, cars: grid(3) }).snapshot().elim.alive, 3);
});

test('events carry type, tick and time; drainEvents empties the queue; RaceResult has every key of 02 §1.5', () => {
  const cars = grid(6, 1).map((c, i) => ({ ...c, gridSlot: i === 0 ? 0 : 6 - i }));      // quick drivers start behind slow ones
  const run1 = runRace({ mode: 'RACE', track: A, laps: 3, seed: 8, cars }, { seed: 8, follow: false, skills: [0.5, 0.4, 0.55, 0.7, 0.85, 1], rhos: [0.9, 1.2, 0.85, 1.1, 0.96, 1.3] });
  const race = run1.race;
  assert.deepEqual(race.drainEvents(), []);
  const known = ['countdown', 'go', 'launch', 'edgeEnter', 'edgeExit', 'overLimit', 'deslot', 'reslot', 'ghostEnd', 'laneArmed', 'laneCancel', 'laneStart', 'laneEnd',
    'laneDenied', 'sideRub', 'bump', 'draftEnter', 'draftExit', 'boostFire', 'boostEnd', 'boostEmpty', 'cellFilled', 'stripEnter', 'stripExit', 'slickEnter', 'light',
    'sector', 'lap', 'finalLap', 'overtake', 'position', 'finish', 'eliminated', 'edgeCorner', 'rushPass', 'trafficSpawn', 'raceEnd', 'marshal'];
  for (const t of Object.keys(run1.events)) assert.ok(known.includes(t), `unknown event type ${t}`);
  for (const t of ['countdown', 'go', 'launch', 'edgeEnter', 'overLimit', 'deslot', 'reslot', 'ghostEnd', 'bump', 'sector', 'lap', 'position', 'finish', 'raceEnd']) assert.ok(run1.events[t] > 0, `scenario produced no ${t}`);
  const keys = ['resultId', 'context', 'mode', 'trackId', 'trackSlot', 'classId', 'carId', 'finished', 'fieldSize', 'gridPos', 'position', 'positionAtLapEnd', 'totalTime',
    'lapTimes', 'bestLap', 'marginToNext', 'fastestLapOfRace', 'deslots', 'nearSaves', 'maxDeslotSpeedFrac', 'edgeTime', 'longestEdgeChain', 'edgeScore', 'overtakes',
    'boostOvertakes', 'draftOvertakes', 'timesPassed', 'boostsFired', 'draftTime', 'laneChanges', 'laneTime', 'hitsGiven', 'hitsTaken', 'cleanLaps', 'ledLaps', 'medal',
    'lapsUnder', 'distanceM'];
  const r = race.result('p0');
  for (const k of keys) assert.ok(k in r, `result.${k}`);
  assert.equal(r.gridPos, 1); assert.equal(r.laneTime.length, 3); assert.ok(r.edgeTime > 0 && r.longestEdgeChain > 0 && r.longestEdgeChain <= r.edgeTime);
  assert.deepEqual(Object.keys(r.lapsUnder), ['bronze', 'silver', 'gold', 'volt']);
  const all = race.results();
  assert.equal(all.reduce((s, x) => s + x.overtakes, 0), run1.events.overtake || 0); assert.equal(all.reduce((s, x) => s + x.timesPassed, 0), run1.events.overtake || 0);
  assert.equal(all.reduce((s, x) => s + x.deslots, 0), run1.events.deslot);
  // A provisional result before the end is marked unfinished (a quit commits nothing in meta).
  const early = createRace({ mode: 'RACE', track: A, laps: 2, cars: grid(2) });
  for (let k = 0; k < 500; k++) early.step([HOLD, HOLD]);
  assert.equal(early.result('p0').finished, false);
});
