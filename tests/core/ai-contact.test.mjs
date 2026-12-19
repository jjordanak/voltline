// AI contact in a race with lane changes on (03 §1.9 push, §2 Roxy's bump; final round, R1-CORE-04). The lanes-off test
// of ai.test.mjs proves the bands; this one has a player who sits in the AI's lane ahead of it on the straights and
// moves across into its lane when it comes up behind (03 §2's tell for Roxy: "stay out of her lane on straights").
// Every contact the AI starts itself must keep 03's limits, wherever it happens.
// Run: node --test tests/core/ai-contact.test.mjs   (about 6 s)

import test from 'node:test';
import assert from 'node:assert/strict';

import { createRace, getTrack, referenceProfile, tableAt, REF_LOOK_T, REF_LOOK_M, laneGap, CAR_LEN } from '../../src/core/index.js';
import { driversForRace, trackBrain } from '../../src/core/ai/index.js';
import { carStats } from '../../tools/sim-race.mjs';

const note = (msg) => console.log(`# ai: ${msg}`);
const TRACKS = ['lamp_loop', 'sawhorse', 'coin_op_crossover', 'fire_escape', 'skyline_sweep', 'twin_mesa'];

/** A rolling start, the blocker 30 m ahead in lane 1 (reference throttle at ρ 0.95), the AI in a faster car behind. */
function blockedRace(tid, who, seed) {
  const track = getTrack(tid);
  const brain = trackBrain(track);
  const slow = carStats('ratchet', 3);
  const fast = carStats('ratchet', 5);
  const prof = [];
  for (let l = 0; l < track.lanes; l++) prof.push(referenceProfile(track, slow, l, { rho: 0.95, brakeFactor: 0.9 }).vT);
  const race = createRace({ mode: 'RACE', track, laps: 8, seed, rules: { countdown: 0, launch: false },
    cars: [{ id: 'player', driver: 'human:0', stats: slow, lane: 1, startS: 36 },
      { id: who, driver: `ai:${who}`, stats: fast, lane: 1, startS: 6, ai: { skill: 0.9 } }] });
  race.internal.cars.forEach((c) => { c.v = 30; c.motor = 1; });
  const set = driversForRace(race);
  const D = set.drivers[1].debug;
  const out = [];
  let nextLane = 0;
  let laneT = -1e9;
  while (race.state !== 'DONE' && race.time < 60) {
    const snap = race.snapshot();
    const inp = set.inputs(snap);
    const me = snap.cars[0];
    const ai = snap.cars[1];
    const p = { throttle: me.v < tableAt(track, prof[me.lane], me.s + REF_LOOK_T * me.v + REF_LOOK_M), lane: 0, boost: false };
    const g = laneGap(track, me.s, ai.s, me.d);
    if (g < -CAR_LEN - 2 && g > -40 && ai.lane !== me.lane && me.lc.state === 'IDLE' && snap.time > nextLane) {
      p.lane = ai.lane > me.lane ? 1 : -1;
      nextLane = snap.time + 1.0;
    }
    if (me.lc.state === 'CHANGING') laneT = snap.time;
    inp[0] = p;
    race.step(inp);
    for (const e of race.drainEvents()) {
      if (e.type === 'deslot' && e.cause === 'bump') out.push({ kind: 'deslot' });
      if (e.type !== 'bump' || e.rear !== who) continue;
      const car = race.internal.cars[1];
      const i = Math.min(brain.N - 1, Math.floor(car.s / track.ds));
      const ia = Math.min(track.N - 1, Math.floor(brain.corners[brain.cornerNext[i]].sApex / track.ds));
      const vc = D.prof.vLim[car.lane][ia];
      const bd = car.v > vc ? (car.v * car.v - vc * vc) / (2 * (D.statsB.brake + D.stats.c0)) : 0;
      // A contact within a second of the blocker moving across in front of the AI is the blocker's chop.
      out.push({ kind: e.kind, t: race.time, closing: e.closing, room: brain.toCorner[i] - bd, straight: brain.straight[i],
        chop: race.time - laneT < 1.0 });
    }
  }
  return out;
}

test('contact with lane changes on: Roxy leans on a blocker inside 03 §1.9 / §2, Nell never touches', () => {
  const all = { roxy: [], nell: [] };
  for (const who of Object.keys(all)) for (const tid of TRACKS) for (const seed of [1, 2, 3]) {
    const race = blockedRace(tid, who, seed);
    // Roxy's bumps at least 8 s apart within a race (whoever moved last).
    const bumpT = race.filter((c) => c.kind === 'bump').map((c) => c.t);
    for (let k = 1; k < bumpT.length; k++) assert.ok(bumpT[k] - bumpT[k - 1] >= 8 - 0.05, `${who} on ${tid}: bumps 8 s apart`);
    all[who].push(...race);
  }
  const own = all.roxy.filter((c) => c.kind !== 'deslot' && !c.chop);
  note(`blocked for 60 s on ${TRACKS.length} layouts x 3 seeds: Roxy ${own.filter((c) => c.kind === 'bump').length} bumps ` +
    `(${own.filter((c) => c.kind === 'bump').map((c) => `${c.closing.toFixed(2)} m/s ${c.room.toFixed(0)} m`).join(', ')}), ` +
    `${own.filter((c) => c.kind === 'push').length} pushes, ${all.roxy.filter((c) => c.chop).length} after a chop; ` +
    `Nell ${all.nell.filter((c) => c.kind !== 'deslot' && !c.chop).length} contacts`);
  assert.ok(own.length >= 2, `Roxy makes contact with a car that sits in her lane (${own.length} contacts she started)`);
  for (const c of own) {
    if (c.kind === 'bump') {
      assert.ok(c.closing <= 3.0, `bump at ${c.closing.toFixed(2)} m/s`);
      assert.ok(c.room >= 40, `bump ${c.room.toFixed(0)} m beyond braking distance of the next corner`);
    } else {
      assert.ok(c.closing <= 1.2 + 1e-9, `push at ${c.closing.toFixed(2)} m/s`);
      assert.ok(c.straight >= 60, `push with ${c.straight.toFixed(0)} m of straight left`);
    }
  }
  assert.equal(all.nell.filter((c) => c.kind !== 'deslot' && !c.chop).length, 0, 'a driver without the traits never starts contact');
  assert.equal(all.roxy.filter((c) => c.kind === 'deslot').length + all.nell.filter((c) => c.kind === 'deslot').length, 0, 'no deslot from contact');
});
