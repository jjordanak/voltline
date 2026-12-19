// AI tests, part 2: lane changes around a car that stops inside a lane-change zone (review r2, R2-CORE-02).
// Part 1 (roster, pace, REF, racing, contact, limits, refRun): ai.test.mjs.
// Run: node --test tests/core/ai-zones.test.mjs   (about 6 s)

import test from 'node:test';
import assert from 'node:assert/strict';

import { DT, CAR_LEN, LC_LEN, createRace, getTrack, referenceProfile, tableAt, REF_LOOK_T, REF_LOOK_M } from '../../src/core/index.js';
import { driversForRace } from '../../src/core/ai/index.js';
import { clearLength, doomedChange, doomedFrom, laneGuard } from '../../src/core/ai/lanes.js';
import { buildEvent } from '../../tools/sim-race.mjs';

const note = (msg) => console.log(`# ai: ${msg}`);

/**
 * A synthetic driver view for the doomed-change test: me (index 0) in lane 0, then one car per entry
 * { gap (bumper, ahead positive), v, a, lane, to }. Relations as relations.js fills them.
 */
function syntheticView(X, cars, extra = {}) {
  const n = cars.length + 1;
  const rel = { n, tang: new Uint8Array(n), gap: new Float64Array(n), v: new Float64Array(n), a: new Float64Array(n),
    lane: new Int8Array(n), to: new Int8Array(n).fill(-1) };
  cars.forEach((c, k) => {
    const j = k + 1;
    rel.tang[j] = 1;
    rel.gap[j] = c.gap + CAR_LEN;
    rel.v[j] = c.v;
    rel.a[j] = c.a || 0;
    rel.lane[j] = c.lane === undefined ? 0 : c.lane;
    rel.to[j] = c.to === undefined ? -1 : c.to;
  });
  return { rel, carIndex: 0, time: 10, ownBumpT: -1e9, delayP: 3, lane: { clearLen: X, cancelled: false, defArmed: false,
    evalOnce: false, guards: 0 }, statsB: { brake: 20 }, stats: { c0: 0.5, accel: 30, vFreeB: 80 }, ...extra };
}

/** The zone-stop run of review r2 (/tmp/vlr2/zonestop.mjs): the player stops on lap 2 in a zone; worst stand. */
function zoneStop(slot, gp, seed, frac, skill, zoneSel) {
  const ev = buildEvent({ slotKey: slot, seed, human: 0.75, skill, gridPos: gp });
  const race = createRace(ev.config);
  const hi = race.carIndex('player');
  const set = driversForRace(race, { human: () => null });
  const tr = race.track;
  const zs = tr.zones.slice().sort((a, b) => (b.s1 - b.s0) - (a.s1 - a.s0));
  const z = zoneSel === 'shortest' ? zs[zs.length - 1] : zs[0];
  const stopS = z.s0 + frac * (z.s1 - 18 - z.s0);
  const prof = [];
  for (let l = 0; l < tr.lanes; l++) prof.push(referenceProfile(tr, race.stats[hi], l, { rho: 0.9, brakeFactor: 0.9 }).vT);
  const inp = { throttle: false, lane: 0, boost: false };
  let stopping = false;
  let stopT = -1;
  let worst = 0;
  let who = '';
  const stall = new Float64Array(race.carIds.length);
  while (race.state !== 'DONE' && race.time < 150) {
    const s = race.snapshot();
    const p = s.cars[hi];
    const inputs = set.inputs(s);
    if (s.state === 'RUNNING') {
      if (p.lapsDone >= 1 && !stopping) {
        let ds = stopS - p.s;
        if (ds < 0) ds += tr.L;
        if (ds < (0.5 * p.v * p.v) / 20 + 2) stopping = true;
      }
      inp.throttle = !stopping && p.v < tableAt(tr, prof[p.lane], p.s + REF_LOOK_T * p.v + REF_LOOK_M);
    } else {
      inp.throttle = false;
    }
    inputs[hi] = inp;
    race.step(inputs);
    race.drainEvents();
    const s2 = race.snapshot();
    if (stopping && stopT < 0 && s2.cars[hi].v < 0.3) stopT = s2.time;
    for (const c of s2.cars) {
      if (c.index === hi) continue;
      const st = c.lc.state;
      if ((st === 'CHANGING' || st === 'ABORTING') && c.v < 0.5 && c.mode === 'RACING') stall[c.index] += DT;
      else stall[c.index] = 0;
      if (stall[c.index] > worst) {
        worst = stall[c.index];
        who = `${c.id} ${c.lc.from}->${c.lc.to} u ${c.lc.u.toFixed(2)}`;
      }
    }
    if (stopT >= 0 && s2.time > stopT + 8) break;
  }
  return { stopT, worst, who };
}

test('a car stopped inside a lane-change zone: nobody stands half-way through a change, and nobody stays stuck (R2-CORE-02)', () => {
  // No doomed change: a change whose travel to lateral clearance would run into the car ahead in the lane being left
  // is not started (or is dropped while armed). Synthetic views first: lane 0, car 1 ahead of me in it.
  const track = getTrack('lamp_loop');
  const X = clearLength(track);
  assert.ok(X > 9 && X < 10.5, `clear of a car in the lane I leave after ${X.toFixed(2)} m of an 18 m change`);
  const view = (gap, v, a) => syntheticView(X, [{ gap, v, a }]);
  const me = (v) => ({ lane: 0, v });
  assert.equal(doomedChange(view(8, 0, 0), me(30)), true, 'stopped car 8 m ahead: I would touch it before I am clear');
  // A stopped car is followed at gMin (the synthetic driver's aggression 1: 1 m), plus 0.5 m of slack.
  assert.equal(doomedChange(view(X + 1.7, 0, 0), me(30)), false, 'stopped car beyond the clear distance + follow gap');
  assert.equal(doomedChange(view(X + 1.3, 0, 0), me(30)), true, 'stopped car within the follow gap of being cleared');
  assert.equal(doomedChange({ ...view(X + 1.7, 0, 0), aggr: 0.3 }, me(30)), true, 'a driver who keeps 2.4 m needs more');
  assert.equal(doomedChange(view(3, 26, 0), me(30)), false, 'a car 3 m ahead at nearly my speed: an ordinary pull-out');
  assert.equal(doomedChange(view(6, 12, -25), me(30)), true, 'a car braking hard 6 m ahead');
  assert.equal(doomedChange(view(2.5, 13.8, 200), me(2)), true, 'a car just shoved forward by a rear-end is not driving away');
  assert.equal(doomedChange(syntheticView(X, []), me(30)), false, 'nobody ahead');

  // The race: the player brakes to a stop on lap 2 in the longest zone of T1 at 25 / 45 / 65 % of its start window,
  // from grid slots 1–3, seeds 1 and 4 (/tmp/vlr2/zonestop.mjs of review r2). Before the fix 12 of 36 such runs had an
  // AI car standing in CHANGING below 0.5 m/s for over a second (up to 4 s), and the car in the target lane waited on it.
  let runs = 0;
  let worstStall = 0;
  let worstPast = 0;
  let marshals = 0;
  for (const gp of [1, 2, 3]) for (const seed of [1, 4]) for (const frac of [0.25, 0.45, 0.65]) {
    const ev = buildEvent({ slotKey: 'T1', seed, human: 0.75, skill: 0.75, gridPos: gp });
    const race = createRace(ev.config);
    const hi = race.carIndex('player');
    const set = driversForRace(race, { human: () => null });
    const tr = race.track;
    let z = tr.zones[0];
    for (const q of tr.zones) if (q.s1 - q.s0 > z.s1 - z.s0) z = q;
    const stopS = z.s0 + frac * (z.s1 - 18 - z.s0);
    const prof = [];
    for (let l = 0; l < tr.lanes; l++) prof.push(referenceProfile(tr, race.stats[hi], l, { rho: 0.9, brakeFactor: 0.9 }).vT);
    const inp = { throttle: false, lane: 0, boost: false };
    let stopping = false;
    let stopT = -1;
    let past = -1;
    let marshal = false;
    const stall = new Float64Array(race.carIds.length);
    while (race.state !== 'DONE' && race.time < 150) {
      const s = race.snapshot();
      const p = s.cars[hi];
      const inputs = set.inputs(s);
      if (s.state === 'RUNNING') {
        if (p.lapsDone >= 1 && !stopping) {
          let ds = stopS - p.s;
          if (ds < 0) ds += tr.L;
          if (ds < (0.5 * p.v * p.v) / 20 + 2) stopping = true;
        }
        inp.throttle = !stopping && p.v < tableAt(tr, prof[p.lane], p.s + REF_LOOK_T * p.v + REF_LOOK_M);
      } else {
        inp.throttle = false;
      }
      inputs[hi] = inp;
      race.step(inputs);
      for (const e of race.drainEvents()) if (e.type === 'marshal' && e.car === 'player') marshal = true;
      const s2 = race.snapshot();
      const p2 = s2.cars[hi];
      if (stopping && stopT < 0 && p2.v < 0.3) stopT = s2.time;
      let behind = false;
      for (const c of s2.cars) {
        if (c.index === hi) continue;
        const st = c.lc.state;
        if ((st === 'CHANGING' || st === 'ABORTING') && c.v < 0.5 && c.mode === 'RACING') stall[c.index] += DT;
        else stall[c.index] = 0;
        if (stall[c.index] > worstStall) worstStall = stall[c.index];
        if (c.p < p2.p && c.p > p2.p - tr.L) behind = true;
      }
      if (stopT >= 0) {
        if (!behind && past < 0) past = s2.time - stopT;
        if (s2.time > stopT + 20) break;
      }
    }
    assert.ok(stopT > 0, `grid ${gp} seed ${seed} at ${frac}: the player stopped`);
    assert.ok(past >= 0 && past < 10, `grid ${gp} seed ${seed} at ${frac}: every AI car is past the stopped car (${past.toFixed(1)} s)`);
    runs++;
    if (marshal) marshals++;
    if (past > worstPast) worstPast = past;
  }
  assert.ok(worstStall < 1.0, `an AI car stood half-way through a lane change for ${worstStall.toFixed(2)} s`);
  note(`car stopped in a zone (T1): ${runs} runs, longest stand mid-change ${worstStall.toFixed(2)} s, every AI past it within ${worstPast.toFixed(1)} s, marshal needed in ${marshals}`);
});

test('doomed changes, final round (R2-CORE-02 routes the r2 fix missed): second legs, shoves, own bumps, hidden cars', () => {
  const X = clearLength(getTrack('lamp_loop'));
  const me = (v, lane = 0, lc = { state: 'IDLE', dir: 0, count: 0 }) => ({ lane, v, lc });
  // A car alongside that is leaving my lane has the smallest bumper gap; the stopped car 3.3 m on still dooms the change.
  const hidden = syntheticView(X, [{ gap: -3.65, v: 14.9, a: 16, lane: 0, to: 1 }, { gap: 3.3, v: 0, a: 0 }]);
  assert.equal(doomedChange(hidden, me(0.9)), true, 'a stopped car behind one that is pulling out of my lane');
  assert.equal(doomedChange(syntheticView(X, [{ gap: -3.65, v: 14.9, a: 16, lane: 0, to: 1 }]), me(0.9)), false,
    'only the car pulling out: no doom');
  // A shove read through the two ring entries: +119 m/s² at a pre-shove 6.5 m/s is no motor (round 2 needed > 120).
  assert.equal(doomedChange(syntheticView(X, [{ gap: 4.88, v: 14.4, a: 119 }]), me(9.6)), true, 'shoved by a third car');
  assert.equal(doomedChange(syntheticView(X, [{ gap: 4.88, v: 14.4, a: 8 }]), me(9.6)), false, 'a car accelerating away');
  // Nobody goes past a stopped car: one seen at 6.3 m/s 8 m ahead with a stopped car 12.6 m ahead is coming to rest.
  assert.equal(doomedChange(syntheticView(X, [{ gap: 7.98, v: 6.3, a: 16 }, { gap: 12.6, v: 0 }]), me(20)), true,
    'a car closing up on a stopped car');
  assert.equal(doomedChange(syntheticView(X, [{ gap: 7.98, v: 6.3, a: 16 }]), me(20)), false, 'the same car on its own');
  // Tables taken a moment ago: the gap to a stopped car has shrunk by my own travel since (per-tick guard).
  const stale = syntheticView(X, [{ gap: X + 2.5, v: 0, a: 0 }]);
  stale.rel.time = 9.95;
  assert.equal(doomedChange(stale, me(30)), true, 'X + 2.5 m 0.05 s ago at 30 m/s is X + 1 m now');
  stale.rel.time = 10;
  assert.equal(doomedChange(stale, me(30)), false, 'the same gap now');
  // Right after I rear-ended it: what I see of it is from before the contact, so no change out from behind it.
  const bumped = syntheticView(X, [{ gap: 0.82, v: 13.6, a: 19 }], { ownBumpT: 9.9 });
  assert.equal(doomedChange(bumped, me(6.8)), true, 'just rear-ended it (a small shove reads +19 m/s²)');
  assert.equal(doomedChange({ ...bumped, ownBumpT: 9.0 }, me(6.8)), false, 'a second later it can be judged again');
  // The second leg of a double, judged from the lane the first leg ends in, after the rest of the first leg.
  const mid = syntheticView(X, [{ gap: 15, v: 0, a: 0, lane: 1 }]);
  assert.equal(doomedFrom(mid, me(28), 1, LC_LEN), true, 'a stopped car 15 m up the lane in between');
  assert.equal(doomedFrom(mid, me(28), 1, 0), false, 'the same car seen from a change starting there now');
  assert.equal(doomedFrom(mid, me(28), 0, LC_LEN), false, 'nothing in the lane I leave first');
  // The per-tick guard: an armed request that has become doomed is cancelled before the sim can start it.
  const g = syntheticView(X, [{ gap: 4.6, v: 0.6, a: -29, lane: 1 }]);
  assert.equal(laneGuard(g, me(12, 1, { state: 'ARMED', dir: 1, count: 1 })), -1, 'cancelled with the opposite edge');
  assert.equal(g.lane.cancelled, true, 'counted as cancelled, not denied');
  assert.equal(laneGuard(g, me(12, 1, { state: 'CHANGING', dir: 1, count: 0 })), 0, 'nothing to cancel while changing');
  assert.equal(laneGuard(syntheticView(X, [{ gap: 40, v: 0, a: 0, lane: 1 }]), me(12, 1, { state: 'ARMED', dir: 1, count: 1 })), 0,
    'a stopped car far enough ahead');

  // The runs the r2 verifier found standing mid-change (zsq.mjs: track, grid, seed, stop point, skill, zone).
  const cases = [
    ['T2', 1, 1, 0.65, 0.75], ['T2', 1, 2, 0.25, 0.75], ['T10', 1, 1, 0.65, 0.75], ['T10', 2, 2, 0.45, 0.75],
    ['T3', 3, 1, 0.65, 0.95], ['T2', 1, 4, 0.65, 0.95], ['T2', 3, 4, 0.45, 0.95], ['T3', 1, 3, 0.7, 0.95],
    ['T3', 1, 3, 0.7, 0.75], ['T2', 3, 2, 0.1, 0.95, 'shortest'],
    // ... and two from this round's sweep: a request armed while the target lane was taken started 10.0 m behind the
    // stopped car and stood 1.6 m short of it at u 0.48 (the follow gap).
    ['T8', 2, 2, 0.9, 0.6, 'shortest'], ['T8', 2, 4, 0.9, 0.75, 'shortest'],
  ];
  let worst = 0;
  for (const [slot, gp, seed, frac, skill, zone] of cases) {
    const r = zoneStop(slot, gp, seed, frac, skill, zone);
    assert.ok(r.stopT > 0, `${slot} grid ${gp} seed ${seed} at ${frac}: the player stopped`);
    assert.ok(r.worst < 1.0, `${slot} grid ${gp} seed ${seed} at ${frac} skill ${skill}: ${r.who} stood ${r.worst.toFixed(2)} s mid-change`);
    if (r.worst > worst) worst = r.worst;
  }
  note(`final round: ${cases.length} r2-verifier zone stops, longest stand mid-change ${worst.toFixed(2)} s (before: 1.2-2.5 s)`);
});
