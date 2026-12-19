// HUD logic (src/ui/hud): formatting, live gaps, corner sign and brake cue, lap delta, banners, shakedown coach.
// Everything here is pure; the races are real ones from src/core with the AI of src/core/ai or small scripts.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../../src/core/index.js';
import { driversForRace } from '../../src/core/ai/index.js';
import * as fmt from '../../src/ui/hud/format.js';
import * as gaps from '../../src/ui/hud/gaps.js';
import { createCornerCue, BRAKE_LIFT, BRAKE_READY, BRAKE_NONE } from '../../src/ui/hud/cues.js';
import { createLapDelta, medalOf } from '../../src/ui/hud/timing.js';
import { createBanners, BANNER_T } from '../../src/ui/hud/banners.js';
import { createCoach } from '../../src/ui/hud/coach.js';

const NIB = { accel: 24.0, vTop: 46.0, grip: 24.0, brake: 26.0, stabMax: 1.0, stabRec: 0.5, boostDur: 1.2 };
const note = (s) => console.log(`# hud: ${s}`);

function field(n, humanSlot = -1) {
  const ids = ['jun', 'mika', 'roxy', 'tomas', 'ines', 'wren'];
  const cars = [];
  let k = 0;
  for (let s = 0; s < n; s++) {
    if (s === humanSlot) cars.push({ id: 'you', driver: 'human:0', gridSlot: s, stats: core.makeStats({ ...NIB }) });
    else cars.push({ id: ids[k], driver: `ai:${ids[k++]}`, gridSlot: s, stats: core.makeStats({ ...NIB }), ai: { skill: 0.62 + 0.05 * ((s * 3) % 5) } });
  }
  return cars;
}

// Run a race; `frame(cur, events, race)` is called every `every` ticks with the events since the last call.
function run(config, frame, opts = {}) {
  const race = core.createRace(config);
  const bots = driversForRace(race, { human: () => (opts.human === undefined ? { kind: 'ai', driverId: 'mika', skill: 0.8 } : null) });
  const every = opts.every || 2;
  const maxT = opts.maxT || 400;
  let pending = [];
  let ticks = 0;
  while (race.state !== 'DONE' && race.time < maxT) {
    const snap = race.snapshot();
    const inputs = bots.inputs(snap);
    if (opts.human) for (let i = 0; i < config.cars.length; i++) if (String(config.cars[i].driver).startsWith('human')) inputs[i] = opts.human(snap, i);
    race.step(inputs);
    ticks++;
    for (const e of race.drainEvents()) pending.push(e);
    if (ticks % every === 0 || race.state === 'DONE') {
      if (frame(race.snapshot(), pending, race) === false) break;
      pending = [];
    }
  }
  return race;
}

test('format: clocks, lap times, gaps (0.01 s under 1.00 s, 0.1 s above), deltas, ordinals', () => {
  assert.equal(fmt.fmtClock(0), '0:00.0');
  assert.equal(fmt.fmtClock(42.37), '0:42.3');
  assert.equal(fmt.fmtClock(64.82), '1:04.8');
  assert.equal(fmt.fmtClock(-2), '0:00.0');
  assert.equal(fmt.fmtLap(18.424), '18.42');
  assert.equal(fmt.fmtLap(8.4), ' 8.40', 'same width as a two-digit time');
  assert.equal(fmt.fmtLap(64.826), '1:04.83');
  assert.equal(fmt.fmtLap(18.429, true), '18.42', 'a running clock never shows a time not yet reached');
  assert.equal(fmt.fmtLap(0), '--.--');
  assert.equal(fmt.fmtGap(0.844, -1), '−0.84');
  assert.equal(fmt.fmtGap(0.31, 1), '+0.31');
  assert.equal(fmt.fmtGap(2.44, -1), '−2.4');
  assert.equal(fmt.fmtGapAbs(0.996), '1.0');
  assert.equal(fmt.fmtDelta(-0.123), '−0.12');
  assert.equal(fmt.fmtDelta(0.5), '+0.50');
  assert.equal(fmt.fmtDelta(null), '');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(fmt.ordinal), ['ST', 'ND', 'RD', 'TH', 'TH', 'TH', 'TH', 'ST', 'ND']);
  assert.equal(fmt.fmtInt(12480), '12,480');
  assert.equal(fmt.fmtMult(2.5), '×2.5');
  assert.equal(fmt.shortName('Jun Okabe'), 'JUN');
  assert.equal(fmt.fallbackName({ id: 'c3', driver: 'ai:roxy' }, -1), 'roxy');
  assert.equal(fmt.fallbackName({ id: 'p', driver: 'human:0' }, 0), 'YOU');
  assert.equal(fmt.fallbackName({ id: 't', driver: 'traffic' }, -1), 'TRAFFIC');
});

test('gaps: constant speeds give distance / speed; sign, laps apart and re-placement', () => {
  const g = gaps.create();
  const snap = { time: 0, L: 600, cars: [{ p: 0, v: 30, warp: 0 }, { p: 45, v: 30, warp: 0 }, { p: -700, v: 30, warp: 0 }] };
  for (let i = 0; i <= 1200; i++) {
    snap.time = i / 120;
    snap.cars[0].p = 30 * snap.time;
    snap.cars[1].p = 45 + 30 * snap.time;
    snap.cars[2].p = -700 + 30 * snap.time;
    g.update(snap);
  }
  assert.ok(Math.abs(g.between(0, 1) - 1.5) < 1e-6, `car 0 trails car 1 by 1.5 s (${g.between(0, 1)})`);
  assert.ok(Math.abs(g.between(1, 0) + 1.5) < 1e-6, 'negative when ahead');
  assert.equal(g.between(0, 0), 0);
  assert.equal(g.laps(2, 0), 1, 'car 2 is a lap down on car 0');
  assert.equal(g.laps(0, 2), -1);
  assert.equal(g.laps(0, 1), 0);
  assert.ok(Number.isNaN(g.between(0, 7)), 'unknown car');
  // The car ahead slows to 15 m/s for 2 s: the follower closes 30 m.
  for (let i = 1; i <= 240; i++) {
    snap.time += 1 / 120;
    snap.cars[0].p += 30 / 120;
    snap.cars[1].p += 15 / 120;
    g.update(snap);
  }
  // 15 m apart now, and the car ahead covered its last 15 m at 15 m/s: it was here 1.0 s ago.
  assert.ok(Math.abs(g.between(0, 1) - 1.0) < 0.01, `time gap after the car ahead slowed: ${g.between(0, 1).toFixed(3)}`);
  // A re-placed car (Overtake Rush traffic: warp changes) restarts its history instead of inventing marks.
  snap.cars[1].p += 240;
  snap.cars[1].warp = 1;
  snap.time += 1 / 120;
  g.update(snap);
  const est = g.between(0, 1);
  assert.ok(est > 7 && est < 9, `distance over speed right after a re-placement (${est.toFixed(2)})`);
});

test('gaps: live estimate against the sim\'s own checkpoint gaps in a real six-car race', () => {
  const track = core.getTrack('sawhorse');
  const g = gaps.create();
  let worst = 0;
  let n = 0;
  let sum = 0;
  const last = new Float64Array(6);
  run({ mode: 'RACE', track, laps: 3, seed: 5, cars: field(6) }, (cur) => {
    g.update(cur);
    if (cur.state !== 'RUNNING') return;
    for (let i = 0; i < 6; i++) {
      const c = cur.cars[i];
      // The sim refreshes gapAhead when the car passes a 50 m checkpoint: compare at that instant.
      if (c.gapAhead !== last[i] && c.gapAhead > 0 && c.pos > 1 && c.mode === 'RACING') {
        const ahead = cur.order[c.pos - 2];
        if (cur.cars[ahead].mode === 'RACING') {
          const err = Math.abs(g.between(i, ahead) - c.gapAhead);
          if (err > worst) worst = err;
          sum += err;
          n++;
        }
      }
      last[i] = c.gapAhead;
    }
  }, { every: 2 });
  note(`gaps vs sim checkpoints: ${n} samples, mean error ${(sum / n).toFixed(3)} s, worst ${worst.toFixed(3)} s`);
  assert.ok(n > 100);
  assert.ok(sum / n < 0.03, 'mean error under 0.03 s');
  assert.ok(worst < 0.25, 'worst error under 0.25 s');
});

test('gap readout: 5 Hz smoothing (shown += 0.5·(gap − shown)) and trend over the last second', () => {
  const r = gaps.createGapReadout();
  r.push(2.0, 3);
  assert.equal(r.shown, 2.0, 'first sample is shown as it is');
  r.push(1.0, 3);
  assert.equal(r.shown, 1.5);
  r.push(1.0, 3);
  assert.equal(r.shown, 1.25);
  // Closing by 0.1 s per second for a second: trend is −0.1 s/s, past the 0.05 threshold of 03 §8.3.
  const c = gaps.createGapReadout();
  for (let i = 0; i < 6; i++) c.push(1.0 - 0.02 * i, 1);
  assert.ok(Math.abs(c.trend + 0.1) < 1e-9, `trend ${c.trend}`);
  c.push(3.0, 2);
  assert.equal(c.shown, 3.0, 'a different car restarts the smoothing');
  assert.equal(c.trend, 0);
  c.push(NaN, 2);
  assert.equal(c.valid, false);
});

test('corner sign: the corner ahead with its severity, switching to the next one past the apex', () => {
  const track = core.getTrack('lamp_loop');           // four left-handers, severity 1, 2, 3, 5 (01 §14.1)
  const cue = createCornerCue(track, core.makeStats({ ...NIB }));
  const car = { s: 0, v: 0, lane: 1, mode: 'RACING', rho: 0, stab: 1, lc: { state: 'IDLE' } };
  const seen = [];
  let prevCorner = -2;
  let prevDist = Infinity;
  for (let s = 0; s < track.L; s += 1) {
    car.s = s;
    const st = cue.update(car);
    if (st.corner !== prevCorner) {
      seen.push([Math.round(s), st.corner, st.severity, st.dir]);
      prevCorner = st.corner;
      prevDist = Infinity;
    }
    if (!st.inside) {
      assert.ok(st.dist <= prevDist + 1e-9, 'distance to turn-in counts down');
      prevDist = st.dist;
    } else {
      assert.equal(st.dist, 0);
    }
  }
  note(`T1 sign changes [station, corner, severity, dir]: ${JSON.stringify(seen)}`);
  assert.deepEqual(seen.map((x) => x[2]), [1, 2, 3, 5, 1], 'severities in lap order, wrapping to corner 1');
  assert.ok(seen.every((x) => x[3] === 1), 'all left');
  for (let k = 1; k < 4; k++) {
    const c = track.corners[k - 1];
    assert.ok(seen[k][0] > c.sApex && seen[k][0] < c.s1 + 1, `switches to corner ${k} after the apex of corner ${k - 1}, before its exit`);
  }
});

test('brake cue: flat out on Lamp Loop shows LIFT around station 195 before corner 2, then the car deslots near 231', () => {
  const track = core.getTrack('lamp_loop');
  const race = core.createRace({ mode: 'RACE', track, laps: 2, seed: 1, cars: [{ id: 'a', driver: 'human:0', stats: core.makeStats({ ...NIB }), gridSlot: 0 }] });
  const cue = createCornerCue(track, race.stats[0]);
  const inputs = [{ throttle: true, lane: 0, boost: false }];
  let firstReady = -1;
  let liftAt = -1;
  let deslotAt = -1;
  let flips = 0;
  let last = 0;
  for (let i = 0; i < 120 * 12 && deslotAt < 0; i++) {
    race.step(inputs);
    const cur = race.snapshot();
    const me = cur.cars[0];
    for (const e of race.drainEvents()) if (e.type === 'deslot') deslotAt = me.s;
    const st = cue.update(me);
    if (st.brake !== last) flips++;
    last = st.brake;
    if (st.brake >= BRAKE_READY && firstReady < 0) firstReady = me.s;
    // The sustained LIFT that belongs to corner 2 (the bowl may only brush the limit).
    if (st.brake === BRAKE_LIFT && liftAt < 0 && me.s > 150) liftAt = me.s;
  }
  note(`T1 flat out: first READY at ${firstReady.toFixed(0)} m, LIFT at ${liftAt.toFixed(0)} m, deslot at ${deslotAt.toFixed(0)} m, ${flips} cue changes`);
  assert.ok(firstReady > 100 && firstReady < 194, 'READY (amber) while riding the edge in the bowl');
  // 01 §14.1 puts the reference driver's lift at 195–200 m; the cue leads it by 0.14 s (6 m at this speed).
  assert.ok(liftAt >= 186 && liftAt <= 206, `LIFT around the lift point of 01 §14.1: ${liftAt.toFixed(1)}`);
  assert.ok(deslotAt > 226 && deslotAt < 236, `deslot near 231 m: ${deslotAt.toFixed(1)}`);
  assert.ok(flips <= 8, 'no flicker');
});

test('brake cue: a driver who lifts when told (0.10 s late) never deslots, on READY or on LIFT', () => {
  for (const [key, laps] of [['lamp_loop', 3], ['sawhorse', 3], ['coin_op_crossover', 2]]) {
    const track = core.getTrack(key);
    for (const obey of [BRAKE_LIFT, BRAKE_READY]) {
      const race = core.createRace({ mode: 'RACE', track, laps, seed: 3, cars: [{ id: 'a', driver: 'human:0', stats: core.makeStats({ ...NIB }), gridSlot: 0 }] });
      const cue = createCornerCue(track, race.stats[0]);
      const inputs = [{ throttle: true, lane: 0, boost: false }];
      let deslots = 0;
      let maxRho = 0;
      let minStab = 1;
      let delay = [];                                   // a human-ish 0.10 s reaction to the cue
      while (race.state !== 'DONE' && race.time < 200) {
        const me = race.snapshot().cars[0];
        const st = cue.update(me);
        delay.push(st.brake >= obey);
        const lift = delay.length > 12 ? delay.shift() : false;
        inputs[0].throttle = !lift;
        race.step(inputs);
        const now = race.snapshot().cars[0];
        if (now.rho > maxRho) maxRho = now.rho;
        if (now.stab < minStab) minStab = now.stab;
        for (const e of race.drainEvents()) if (e.type === 'deslot') deslots++;
      }
      const res = race.result(0);
      note(`${key} obeying ${obey === BRAKE_LIFT ? 'LIFT ' : 'READY'} with 0.10 s reaction: best lap ${res.bestLap.toFixed(2)}, peak rho ${maxRho.toFixed(3)}, lowest stability ${minStab.toFixed(2)}, deslots ${deslots}`);
      assert.equal(race.state, 'DONE');
      assert.equal(deslots, 0, `${key}: no deslot`);
      // A bang-bang follower with a reaction delay overshoots briefly when it re-accelerates inside a tight
      // corner, so the claim is about the stability buffer, not about never touching ρ = 1.
      assert.ok(minStab > (obey === BRAKE_READY ? 0.7 : 0.4), `${key}: stability in hand (${minStab.toFixed(2)})`);
    }
  }
});

test('hazards: a slick ahead is announced with its lane (shown 1-based by the sign)', () => {
  const track = core.getTrack('sawhorse');
  const slick = track.hazards.find((h) => h.type === 'slick');
  assert.ok(slick, 'Sawhorse has a slick patch');
  const cue = createCornerCue(track, core.makeStats({ ...NIB }));
  const car = { s: slick.s0 - 100, v: 30, lane: 0, mode: 'RACING', rho: 0, stab: 1, lc: { state: 'IDLE' } };
  const st = cue.update(car);
  assert.equal(st.hazard, 'slick');
  assert.equal(st.hazardLane, slick.lane);
  car.s = slick.s0 + 1;
  assert.equal(cue.update(car).hazardDist, 0, 'zero while on it');
  car.s = slick.s1 + 5;
  const after = cue.update(car);
  assert.ok(after.hazard === '' || after.hazardDist > 0, 'behind the car it is no longer announced');
});

test('lap delta: zero against an identical lap, the lap-time difference against a slower one; medalOf', () => {
  const track = core.getTrack('lamp_loop');
  const stats = core.makeStats({ ...NIB });
  const prof = core.referenceProfile(track, stats, 0, { rho: 0.9 }).vT;
  const race = core.createRace({ mode: 'RACE', track, laps: 5, seed: 1, cars: [{ id: 'a', driver: 'human:0', stats, gridSlot: 0 }] });
  const d = createLapDelta(track.L);
  const inputs = [{ throttle: false, lane: 0, boost: false }];
  const perLap = {};
  const ends = {};
  while (race.state !== 'DONE' && race.time < 200) {
    const s0 = race.snapshot().cars[0];
    const factor = s0.lapsDone === 3 ? 0.93 : 1;                // lap 4 is driven 7 % slower
    inputs[0].throttle = s0.v < factor * core.tableAt(track, prof, s0.s + 0.1 * s0.v + 1);
    race.step(inputs);
    const me = race.snapshot().cars[0];
    let lapEnded = false;
    let wasBest = false;
    for (const e of race.drainEvents()) if (e.type === 'lap') { lapEnded = true; wasBest = e.best; }
    if (lapEnded) ends[me.lapsDone] = { last: me.lastLap, dBefore: perLap[me.lapsDone - 1] };
    d.update(me, lapEnded, wasBest);
    const v = d.delta();
    if (v !== null) perLap[me.lapsDone] = v;
    else if (me.lapsDone === 0) assert.equal(v, null, 'no delta before a first lap exists');
  }
  const laps = race.result(0).lapTimes;
  note(`lap delta: laps ${laps.map((t) => t.toFixed(3)).join(' ')}; last delta of lap 3 ${ends[3].dBefore.toFixed(3)}, of lap 4 ${ends[4].dBefore.toFixed(3)}`);
  assert.ok(Math.abs(ends[3].dBefore - (laps[2] - laps[1])) < 0.03, 'lap 3 against lap 2 (both flying, same driving): the delta at the line is the lap-time difference');
  assert.ok(Math.abs(ends[3].dBefore) < 0.05, 'which is about zero');
  const bestSoFar = Math.min(laps[0], laps[1], laps[2]);
  assert.ok(Math.abs(ends[4].dBefore - (laps[3] - bestSoFar)) < 0.03, `slow lap 4: delta at the line ${ends[4].dBefore.toFixed(3)} = ${(laps[3] - bestSoFar).toFixed(3)}`);
  assert.ok(ends[4].dBefore > 0.5);

  const m = { bronze: 20.21, silver: 19.27, gold: 17.78, volt: 16.67 };
  assert.deepEqual([0, 21, 20.21, 19.5, 19.27, 18, 17.78, 16.67, 16].map((t) => medalOf(t, m)), [0, 0, 1, 1, 2, 2, 3, 4, 4]);
  assert.equal(medalOf(18, null), 0);
});

// ---- banners with synthetic snapshots ----
function synth(n = 6, me = 2) {
  const cars = [];
  for (let i = 0; i < n; i++) cars.push({ id: `c${i}`, index: i, pos: i + 1, mode: 'RACING', finished: false, lastLap: 0, bestLap: 0, lapsDone: 0 });
  const cur = { time: -3, state: 'COUNTDOWN', cars, order: cars.map((c) => c.index), deslotTime: 1.8, edge: null, rush: null, elim: null };
  const names = ['Jun', 'Mika', 'You', 'Roxy', 'Tomas', 'Ines'];
  const b = createBanners({ me, mode: 'RACE', name: (i) => names[i], indexOf: (id) => Number(id.slice(1)), medals: null, pb: 0 });
  return { cur, b, at(t) { cur.time = t; return cur; } };
}

test('banners: countdown, GO, launch call and their durations', () => {
  const { cur, b, at } = synth();
  b.feed(at(-3), [{ type: 'countdown', n: 3 }]);
  assert.deepEqual([b.main.kind, b.main.text], ['count', '3']);
  b.feed(at(-2), [{ type: 'countdown', n: 2 }]);
  assert.equal(b.main.text, '2');
  b.feed(at(-1), [{ type: 'countdown', n: 1 }]);
  assert.equal(b.main.text, '1');
  cur.state = 'RUNNING';
  b.feed(at(0), [{ type: 'go' }, { type: 'launch', ci: 2, kind: 'PERFECT' }, { type: 'launch', ci: 0, kind: 'HELD' }]);
  assert.deepEqual([b.main.kind, b.main.text], ['go', 'GO']);
  assert.equal(b.note.text, 'PERFECT LAUNCH +10', 'only the player\'s own launch is called');
  b.feed(at(BANNER_T.go - 0.01), []);
  assert.equal(b.main.kind, 'go');
  b.feed(at(BANNER_T.go + 0.01), []);
  assert.equal(b.main.kind, '', 'GO is gone after 0.8 s');
  assert.equal(b.note.kind, 'launch', 'the launch call stays 0.9 s');
  b.feed(at(BANNER_T.launch + 0.01), []);
  assert.equal(b.note.kind, '');
  const w = synth();
  w.b.feed(w.at(0), [{ type: 'launch', ci: 2, kind: 'HELD' }]);
  assert.equal(w.b.note.text, 'WHEELSPIN');
  const nrm = synth();
  nrm.b.feed(nrm.at(0), [{ type: 'launch', ci: 2, kind: 'NORMAL' }]);
  assert.equal(nrm.b.note.kind, '');
});

test('banners: PASSED <name> for 1.2 s, merged within 0.6 s; "<name> passes you"; off-track gains; places lost', () => {
  const { cur, b, at } = synth();
  cur.state = 'RUNNING';
  b.feed(at(10), [{ type: 'overtake', by: 'c2', of: 'c1' }]);
  assert.equal(b.main.text, 'PASSED MIKA');
  const seq = b.main.seq;
  b.feed(at(10.5), [{ type: 'overtake', by: 'c2', of: 'c0' }]);
  assert.equal(b.main.text, 'PASSED 2 CARS', 'second pass 0.5 s later merges');
  assert.notEqual(b.main.seq, seq);
  b.feed(at(10.5 + BANNER_T.passed - 0.01), []);
  assert.equal(b.main.kind, 'passed');
  b.feed(at(10.5 + BANNER_T.passed + 0.01), []);
  assert.equal(b.main.kind, '');
  b.feed(at(13), [{ type: 'overtake', by: 'c2', of: 'c0' }]);
  assert.equal(b.main.text, 'PASSED JUN', 'a pass 2.5 s later is its own banner');
  b.feed(at(14), [{ type: 'overtake', by: 'c3', of: 'c2' }]);
  assert.equal(b.note.text, 'ROXY PASSES YOU');
  assert.equal(b.note.tone, 'red');
  b.feed(at(14 + BANNER_T.passesYou + 0.01), []);
  assert.equal(b.note.kind, '');
  b.feed(at(15), [{ type: 'overtake', by: 'c4', of: 'c5' }]);
  assert.equal(b.note.kind, '', 'passes between other cars are not announced');

  // A place gained from a deslotted car is not an overtake: "+1 (OFF TRACK: <name>)".
  cur.cars[2].pos = 3;
  b.feed(at(20), []);
  cur.cars[1].mode = 'DESLOTTED';
  cur.cars[2].pos = 2;
  cur.cars[1].pos = 3;
  cur.order = [0, 2, 1, 3, 4, 5];
  b.feed(at(20.1), []);
  assert.equal(b.note.text, '+1 (OFF TRACK: MIKA)');

  // The player deslots in 2nd and comes back 4th: "−2 PLACES" on reslot.
  b.feed(at(30), [{ type: 'deslot', ci: 2, cause: 'grip' }]);
  assert.equal(b.note.text, 'DESLOTTED');
  cur.cars[2].pos = 4;
  b.feed(at(31.8), [{ type: 'reslot', ci: 2 }]);
  assert.equal(b.note.text, '−2 PLACES');
  b.feed(at(40), [{ type: 'deslot', ci: 2, cause: 'bump', by: 'c0' }]);
  assert.equal(b.note.text, 'KNOCKED OFF');
  b.feed(at(41.8), [{ type: 'reslot', ci: 2 }]);
  assert.equal(b.note.kind, '', 'nothing lost: the note just goes');
});

test('banners: lap time at the line with the change against the best, FINAL LAP, finish stamp, elimination', () => {
  const { cur, b, at } = synth();
  cur.state = 'RUNNING';
  cur.cars[2].lastLap = 21.36;
  b.feed(at(21.4), [{ type: 'lap', ci: 2, lap: 1, clean: true, best: true, outLap: false }]);
  assert.deepEqual([b.main.kind, b.main.text, b.main.sub], ['lap', '21.36', 'CLEAN +10']);
  cur.cars[2].lastLap = 19.7;
  b.feed(at(41.1), [{ type: 'lap', ci: 2, lap: 2, clean: false, best: true, outLap: false }, { type: 'finalLap', ci: 2 }]);
  assert.deepEqual([b.main.kind, b.main.text, b.main.sub], ['finalLap', 'FINAL LAP', '19.70  −1.66']);
  b.feed(at(41.1 + BANNER_T.finalLap + 0.01), [{ type: 'finalLap', ci: 0 }]);
  assert.equal(b.main.kind, '', 'FINAL LAP is announced once, for the first car to start it');
  b.feed(at(50), [{ type: 'eliminated', ci: 4, pos: 6 }]);
  assert.equal(b.note.text, 'OUT: TOMAS');
  cur.cars[2].pos = 2;
  cur.cars[2].finished = true;
  b.feed(at(61), [{ type: 'finish', ci: 2, pos: 2 }]);
  assert.deepEqual([b.main.kind, b.main.text, b.main.sub, b.main.sticky], ['finish', '2ND', 'FINISH', true]);
  b.feed(at(90), [{ type: 'overtake', by: 'c2', of: 'c0' }, { type: 'countdown', n: 1 }]);
  assert.equal(b.main.text, '2ND', 'the stamp stays');
  assert.equal(b.finished(), true);

  const e = synth();
  e.cur.state = 'RUNNING';
  e.b.feed(e.at(30), [{ type: 'eliminated', ci: 2, pos: 6 }]);
  assert.deepEqual([e.b.main.text, e.b.main.sub, e.b.main.tone], ['OUT', '6TH', 'red']);
});

test('banners: Time Attack medals and the out-lap; clock modes end with their score', () => {
  const names = ['You'];
  const medals = { bronze: 20.21, silver: 19.27, gold: 17.78, volt: 16.67 };
  const cur = { time: 0, state: 'RUNNING', cars: [{ id: 'c0', index: 0, pos: 1, mode: 'RACING', finished: false, lastLap: 0, bestLap: 0 }], order: [0], deslotTime: 1.8 };
  const b = createBanners({ me: 0, mode: 'TA', name: (i) => names[i], indexOf: () => 0, medals, pb: 19.9 });
  b.feed(cur, [{ type: 'lap', ci: 0, lap: 0, outLap: true, clean: true, best: false }]);
  assert.equal(b.main.kind, '', 'the out-lap is not a lap time');
  cur.time = 40;
  cur.cars[0].lastLap = 19.5;
  b.feed(cur, [{ type: 'lap', ci: 0, lap: 1, outLap: false, clean: false, best: true }]);
  assert.deepEqual([b.main.kind, b.main.text, b.main.sub], ['lap', '19.50', '−0.40'], 'bronze was already held by the stored best (19.90)');
  cur.time = 60;
  cur.cars[0].lastLap = 19.2;
  b.feed(cur, [{ type: 'lap', ci: 0, lap: 2, outLap: false, clean: false, best: true }]);
  assert.deepEqual([b.main.kind, b.main.text, b.main.sub, b.main.tone], ['medal', 'SILVER MEDAL', '19.20', 'medal2']);
  cur.time = 80;
  cur.cars[0].finished = true;
  cur.cars[0].bestLap = 19.2;
  b.feed(cur, [{ type: 'finish', ci: 0, pos: 1 }]);
  assert.deepEqual([b.main.text, b.main.sub], ['FINISH', 'BEST 19.20']);

  const edge = { time: 60, state: 'DONE', cars: [{ id: 'c0', index: 0, pos: 1, mode: 'FINISHED', finished: true, lastLap: 0, bestLap: 0 }], order: [0], edge: { score: 12480, M: 2 } };
  const be = createBanners({ me: 0, mode: 'EDGE', name: () => 'You', indexOf: () => 0 });
  be.feed(edge, []);
  assert.deepEqual([be.main.text, be.main.sub], ['TIME', '12,480 PTS'], 'no finish event needed: the clock ran out');
  const rush = { time: 75, state: 'DONE', cars: [{ id: 'c0', index: 0, pos: 1, mode: 'FINISHED', finished: true }], order: [0], rush: { count: 11, level: 2 } };
  const br = createBanners({ me: 0, mode: 'RUSH', name: () => 'You', indexOf: () => 0 });
  br.feed(rush, []);
  assert.deepEqual([br.main.text, br.main.sub], ['TIME', '11 PASSED']);
});

test('banners in a real race: every "PASSED" and "passes you" comes from an overtake event; the stamp is the result', () => {
  const track = core.getTrack('lamp_loop');
  const config = { mode: 'RACE', track, laps: 3, seed: 11, cars: field(6, 4) };
  let b = null;
  let passed = 0;
  let passesYou = 0;
  let ev = { by: 0, of: 0 };
  let lastMain = -1;
  let lastNote = -1;
  const kinds = {};
  const race = run(config, (cur, events, r) => {
    if (!b) b = createBanners({ me: 4, mode: 'RACE', name: (i) => r.carIds[i], indexOf: (id) => r.carIndex(id), medals: null, pb: 0 });
    for (const e of events) if (e.type === 'overtake') { if (e.by === 'you') ev.by++; if (e.of === 'you') ev.of++; }
    b.feed(cur, events);
    if (b.main.seq !== lastMain) { lastMain = b.main.seq; if (b.main.kind) kinds[b.main.kind] = (kinds[b.main.kind] || 0) + 1; if (b.main.kind === 'passed') passed++; }
    if (b.note.seq !== lastNote) { lastNote = b.note.seq; if (b.note.kind) kinds[b.note.kind] = (kinds[b.note.kind] || 0) + 1; if (b.note.kind === 'passesYou') passesYou++; }
  });
  const res = race.result(4);
  note(`real race banners: ${JSON.stringify(kinds)}; overtakes by / of the player ${ev.by} / ${ev.of}; result P${res.position}`);
  assert.equal(race.state, 'DONE');
  assert.ok(passed >= 1 && passed <= ev.by, 'PASSED banners never outnumber overtakes');
  assert.equal(passesYou, ev.of);
  assert.equal(kinds.count, 3);
  assert.equal(kinds.go, 1);
  assert.equal(b.main.kind, 'finish');
  assert.equal(b.main.text, `${res.position}${fmt.ordinal(res.position)}`);
});

test('shakedown coach on Lamp Loop (01 §14.1): hold on the grid, corner before the lift point of corner 2, lane on the back straight', () => {
  const track = core.getTrack('lamp_loop');
  const mk = () => core.createRace({
    mode: 'RACE', track, laps: 2, seed: 1, rules: { stabDrainScale: 0.6, deslotTime: 0.8, startCu: 0 },
    cars: [{ id: 'you', driver: 'human:0', stats: core.makeStats({ ...NIB }), gridSlot: 0 }],
  });

  // A beginner who simply holds the throttle.
  let race = mk();
  const log = [];
  let coach = createCoach({ track, stats: race.stats[0], carIndex: 0, onPrompt: (id) => log.push({ op: 'show', id, s: race.snapshot().cars[0].s, t: race.time }), onHide: (id) => log.push({ op: 'hide', id, s: race.snapshot().cars[0].s, t: race.time }) });
  const inputs = [{ throttle: true, lane: 0, boost: false }];
  for (let i = 0; i < 120 * 16; i++) {
    inputs[0].throttle = race.time > 0.3;
    race.step(inputs);
    coach.update(race.snapshot(), race.drainEvents());
  }
  const shows = log.filter((x) => x.op === 'show');
  note(`coach, throttle held: ${shows.map((x) => `${x.id}@${x.s.toFixed(0)}m/${x.t.toFixed(1)}s`).join(' ')}`);
  assert.deepEqual(shows.slice(0, 5).map((x) => x.id), ['hold', 'corner', 'deslot', 'reslot', 'lane']);
  const hold = shows[0];
  assert.ok(hold.t < 0, 'hold is up during the countdown');
  const corner = shows[1];
  assert.ok(corner.s > 110 && corner.s < 196, `corner prompt before the lift point at 195–200 m, a reading time early (${corner.s.toFixed(0)} m)`);
  assert.ok(track.zones.some((z) => z.s0 === coach.zone.s0), 'lane prompt uses a real zone');
  assert.ok(coach.zone.s0 > 290 && coach.zone.s1 < 440, 'the back-straight zone, not the short one after the start');
  const lane = shows[4];
  assert.ok(lane.s >= coach.zone.s0 - 31 && lane.s < coach.zone.s1, `lane prompt on the back straight (${lane.s.toFixed(0)} m)`);
  // Never two prompts at once: every show of a station prompt is preceded by a hide of the previous one.
  let open = null;
  for (const x of log) {
    if (['deslot', 'reslot', 'finish'].includes(x.id)) continue;
    if (x.op === 'show') { assert.equal(open, null, `${x.id} shown while ${open} is up`); open = x.id; } else { assert.equal(open, x.id); open = null; }
  }

  // A player who lifts when told and flicks on the straight: each prompt is learned and never comes back.
  race = mk();
  const log2 = [];
  coach = createCoach({ track, stats: race.stats[0], carIndex: 0, onPrompt: (id) => log2.push(id), onHide: () => {} });
  const cue = createCornerCue(track, race.stats[0]);
  let flicked = false;
  for (let i = 0; i < 120 * 50 && race.state !== 'DONE'; i++) {
    const me = race.snapshot().cars[0];
    inputs[0].throttle = race.time > 0.3 && cue.update(me).brake !== BRAKE_LIFT;
    inputs[0].lane = 0;
    if (coach.current() === 'lane' && !flicked && me.s > coach.zone.s0) { inputs[0].lane = 1; flicked = true; }
    race.step(inputs);
    coach.update(race.snapshot(), race.drainEvents());
  }
  note(`coach, obedient player: ${log2.join(' ')}; learned ${coach.done().join(' ')}`);
  assert.deepEqual(log2, ['hold', 'corner', 'lane', 'finish']);
  assert.deepEqual(coach.done().sort(), ['corner', 'hold', 'lane']);
});
