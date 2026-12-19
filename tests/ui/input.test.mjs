// Input (src/ui/input.js): the gesture recogniser of 01 §8.1 driven with synthetic pointer sequences, the split
// ownership rules of §8.4 and the key table of §8.3. Times are milliseconds, distances CSS px.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGesture, createKeyboard, createRouter, keyAction, layoutFor, DIVIDER_DEAD_PX, RESTART_HOLD_MS,
} from '../../src/ui/input.js';
import { createRace, getTrack, makeStats, DT } from '../../src/core/index.js';

const TICK = 1000 / 120;

// Move a pointer in a straight line from its last position, one sample every `step` ms.
function drag(g, id, from, to, t0, t1, step = 8) {
  const n = Math.max(1, Math.round((t1 - t0) / step));
  for (let i = 1; i <= n; i++) {
    const f = i / n;
    g.move(id, from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f, t0 + (t1 - t0) * f);
  }
}

// Sample every tick over [t0, t1) and collect what the sim would see.
function ticks(g, t0, t1) {
  const out = { throttle: [], lanes: [], boosts: 0, n: 0 };
  for (let t = t0; t < t1; t += TICK) {
    const s = g.sample(t);
    out.throttle.push(s.throttle);
    if (s.lane !== 0) out.lanes.push(s.lane);
    if (s.boost) out.boosts++;
    out.n++;
  }
  return out;
}

test('CarInput shape: throttle boolean, lane −1|0|1, boost boolean, one reused object', () => {
  const g = createGesture();
  const a = g.sample(0);
  assert.deepEqual(Object.keys(a).sort(), ['boost', 'lane', 'throttle']);
  assert.deepEqual(a, { throttle: false, lane: 0, boost: false });
  assert.equal(g.sample(8), a);
});

test('tap: throttle is a level, true from the tick after pointer-down to the tick after pointer-up', () => {
  const g = createGesture();
  assert.equal(g.sample(0).throttle, false);
  g.down(1, 200, 600, 10);
  const held = ticks(g, 12, 90);
  assert.ok(held.throttle.every(Boolean), 'no delay on the way in');
  g.up(1, 200, 600, 90);
  const after = ticks(g, 92, 200);
  assert.ok(after.throttle.every((v) => v === false), 'no delay on the way out');
  assert.equal(held.lanes.length + after.lanes.length + held.boosts + after.boosts, 0);
});

test('hold: a resting thumb that drifts never triggers (only the last 180 ms of motion counts)', () => {
  const g = createGesture();
  g.down(1, 200, 600, 0);
  // 60 px sideways and 60 px up in 600 ms = 0.1 px/ms, under the 0.16 px/ms a lane flick implies.
  drag(g, 1, [200, 600], [260, 600], 0, 600);
  drag(g, 1, [260, 600], [260, 540], 600, 1200);
  const r = ticks(g, 1200, 1400);
  assert.ok(r.throttle.every(Boolean));
  assert.equal(g.counts.flicks, 0);
});

test('lane flick thresholds: |dx| ≥ 28 px and |dx| ≥ 1.5·|dy|, sign(dx)', () => {
  const cases = [
    [[28, 0], 1], [[-28, 0], -1], [[27.9, 0], 0], [[-27.9, 0], 0],
    [[28, 18.6], 1], [[28, -18.6], 1], [[28, 18.7], 0],       // dominance 28 / 1.5 = 18.67
    [[60, 39.9], 1], [[60, 40.1], 0],
  ];
  for (const [[dx, dy], want] of cases) {
    const g = createGesture();
    g.down(1, 100, 500, 0);
    g.sample(300);                                           // long after touch-down: a flick "while holding"
    g.move(1, 100, 500, 300);
    g.move(1, 100 + dx, 500 + dy, 360);
    const s = g.sample(361);
    assert.equal(s.lane, want, `dx ${dx} dy ${dy}`);
    assert.equal(s.boost, false);
    assert.equal(g.sample(370).lane, 0, 'an edge event lasts one tick');
  }
});

test('boost flick thresholds: dy ≤ −34 px and |dy| ≥ 1.5·|dx|; a downward flick does nothing', () => {
  const cases = [
    [[0, -34], true], [[0, -33.9], false], [[22.6, -34], true], [[22.7, -34], false], [[0, 34], false], [[0, 80], false],
  ];
  for (const [[dx, dy], want] of cases) {
    const g = createGesture();
    g.down(1, 100, 500, 0);
    g.move(1, 100, 500, 300);
    g.move(1, 100 + dx, 500 + dy, 350);
    const s = g.sample(351);
    assert.equal(s.boost, want, `dx ${dx} dy ${dy}`);
    assert.equal(s.lane, 0);
    assert.equal(g.sample(360).boost, false, 'an edge event lasts one tick');
  }
});

test('flick window: 28 px in 180 ms is a flick, the same distance in 300 ms is not', () => {
  const fast = createGesture();
  fast.down(1, 100, 500, 0);
  fast.move(1, 100, 500, 400);
  drag(fast, 1, [100, 500], [128, 500], 400, 580, 10);
  assert.equal(fast.sample(581).lane, 1);

  const slow = createGesture();
  slow.down(1, 100, 500, 0);
  slow.move(1, 100, 500, 400);
  drag(slow, 1, [100, 500], [128, 500], 400, 700, 10);
  assert.equal(slow.sample(701).lane, 0);
  assert.equal(slow.counts.flicks, 0);
});

test('flick while holding (later than 150 ms after touch-down) does not touch the throttle', () => {
  const g = createGesture();
  g.down(1, 200, 600, 0);
  const before = ticks(g, 1, 400);
  drag(g, 1, [200, 600], [245, 600], 400, 450);
  const during = ticks(g, 400, 700);
  assert.ok(before.throttle.every(Boolean));
  assert.ok(during.throttle.every(Boolean), 'throttle never drops');
  assert.deepEqual(during.lanes, [1]);
});

test('flick on touch-down: the pointer is gesture-only until it has rested (< 6 px for 100 ms)', () => {
  const g = createGesture();
  g.down(1, 200, 600, 0);
  assert.equal(g.sample(4).throttle, true, 'the first ticks before recognition carry throttle');
  drag(g, 1, [200, 600], [160, 600], 0, 60);                 // 40 px left in 60 ms
  const s = g.sample(61);
  assert.equal(s.lane, -1);
  assert.equal(s.throttle, false, 'throttle released on the next tick');
  // Still moving: stays released.
  drag(g, 1, [160, 600], [150, 600], 60, 140);
  assert.equal(g.sample(141).throttle, false);
  // Resting from t = 140: 5 px of jitter is still "resting".
  g.move(1, 153, 602, 180);
  assert.equal(g.sample(200).throttle, false, 'not yet 100 ms');
  const later = ticks(g, 245, 400);
  assert.ok(later.throttle.every(Boolean), 'counts as a hold after 100 ms of rest');
  assert.equal(later.lanes.length, 0);
});

test('gesture-only boundary: recognised at 150 ms releases the throttle, at 151 ms it does not', () => {
  for (const [tFlick, released] of [[150, true], [151, false]]) {
    const g = createGesture();
    g.down(1, 200, 600, 0);
    g.move(1, 200, 600, tFlick - 40);
    g.move(1, 230, 600, tFlick);
    const s = g.sample(tFlick + 1);
    assert.equal(s.lane, 1);
    assert.equal(s.throttle, !released, `flick at ${tFlick} ms`);
  }
});

test('refractory: 120 ms after a lane flick, 250 ms after a boost flick; then a second flick is accepted', () => {
  const g = createGesture();
  g.down(1, 100, 500, 0);
  g.move(1, 100, 500, 300);
  g.move(1, 130, 500, 340);                                  // flick 1 at 340
  g.move(1, 160, 500, 400);                                  // 60 ms later: locked
  g.move(1, 190, 500, 455);                                  // 115 ms later: still locked
  assert.equal(g.counts.lane, 1);
  g.move(1, 195, 500, 461);                                  // 121 ms later, 65 px from the anchor: flick 2
  assert.equal(g.counts.lane, 2);
  assert.equal(g.sample(462).lane, 1);
  assert.equal(g.sample(470).lane, 1, 'the second flick arrives on its own tick (a double lane change)');
  assert.equal(g.sample(478).lane, 0);

  const b = createGesture();
  b.down(1, 100, 500, 0);
  b.move(1, 100, 500, 300);
  b.move(1, 100, 460, 340);                                  // boost at 340
  b.move(1, 100, 420, 500);                                  // 160 ms later: locked (a lane lock would have ended)
  assert.equal(b.counts.boost, 1);
  b.move(1, 100, 380, 589);                                  // 249 ms: locked
  assert.equal(b.counts.boost, 1);
  b.move(1, 100, 340, 640);                                  // open again
  assert.equal(b.counts.boost, 2);
});

test('second finger: gesture-only for life, never the throttle, even after the primary lifts', () => {
  const g = createGesture();
  g.down(1, 300, 700, 0);                                    // primary
  g.down(2, 80, 650, 500);                                   // second finger
  drag(g, 2, [80, 650], [120, 650], 500, 540);               // flick right within 150 ms of ITS touch-down
  const a = ticks(g, 540, 700);
  assert.deepEqual(a.lanes, [1]);
  assert.ok(a.throttle.every(Boolean), 'the primary keeps the throttle');
  drag(g, 2, [120, 650], [120, 600], 800, 840);              // boost with the second finger
  assert.equal(ticks(g, 840, 900).boosts, 1);
  g.up(1, 300, 700, 1000);
  const b = ticks(g, 1001, 1400);
  assert.ok(b.throttle.every((v) => v === false), 'the remaining second finger is not a throttle');
  // A new pointer while only the second finger is down becomes the primary.
  g.down(3, 300, 700, 1400);
  assert.equal(g.sample(1401).throttle, true);
});

test('sensitivity multiplies the measured distance: 1.5 needs 18.7 px, 0.75 needs 37.4 px', () => {
  const run = (sens, dx) => {
    const g = createGesture({ sensitivity: sens });
    g.down(1, 100, 500, 0);
    g.move(1, 100, 500, 300);
    g.move(1, 100 + dx, 500, 340);
    return g.sample(341).lane;
  };
  assert.equal(run(1.5, 19), 1);
  assert.equal(run(1.5, 18), 0);
  assert.equal(run(0.75, 28), 0);
  assert.equal(run(0.75, 38), 1);
  assert.equal(run(1, 28), 1);
});

test('buttons generate the same edge events; boost is dropped before GO, lane requests are kept', () => {
  const g = createGesture();
  g.setBoostEnabled(false);
  g.press('boost');
  g.press('left');
  g.press('right');
  g.down(1, 100, 500, 0);
  g.move(1, 100, 500, 300);
  g.move(1, 100, 450, 340);                                  // boost flick during the countdown
  const s1 = g.sample(341);
  assert.deepEqual({ ...s1 }, { throttle: true, lane: -1, boost: false });
  assert.equal(g.sample(350).lane, 1);
  assert.equal(g.sample(358).boost, false);
  g.setBoostEnabled(true);
  g.press('boost');
  assert.equal(g.sample(366).boost, true);
  assert.equal(g.sample(374).boost, false);
});

test('pointercancel releases the throttle without a flick', () => {
  const g = createGesture();
  g.down(1, 100, 500, 0);
  g.move(1, 120, 500, 20);
  g.cancel(1);
  const s = g.sample(30);
  assert.deepEqual({ ...s }, { throttle: false, lane: 0, boost: false });
});

test('layoutFor: single, portrait split (top half rotated), landscape split', () => {
  const one = layoutFor(390, 844, 1);
  assert.equal(one.split, null);
  assert.deepEqual(one.views, [{ x: 0, y: 0, w: 390, h: 844, rotate180: false }]);
  const p = layoutFor(390, 844, 2);
  assert.equal(p.split, 'portrait');
  assert.deepEqual(p.views[0], { x: 0, y: 422, w: 390, h: 422, rotate180: false });
  assert.deepEqual(p.views[1], { x: 0, y: 0, w: 390, h: 422, rotate180: true });
  assert.deepEqual(p.bar, { x: 0, y: 402, w: 390, h: 40 });
  const l = layoutFor(844, 390, 2);
  assert.equal(l.split, 'landscape');
  assert.deepEqual(l.views[0], { x: 0, y: 0, w: 422, h: 390, rotate180: false });
  assert.deepEqual(l.views[1], { x: 422, y: 0, w: 422, h: 390, rotate180: false });
  assert.ok(l.views.every((v) => Math.min(v.w, v.h) >= 280), 'minimum half size of 01 §8.4');
});

test('two simultaneous players, portrait split: ownership by touch-down half, rotated vectors, independent throttles', () => {
  const g = [createGesture(), createGesture()];
  const r = createRouter(g);
  r.setLayout(layoutFor(390, 844, 2));
  assert.equal(r.down(10, 200, 700, 0), 0, 'bottom half is player 1');
  assert.equal(r.down(20, 200, 120, 5), 1, 'top half is player 2');
  assert.equal(g[0].sample(10).throttle, true);
  assert.equal(g[1].sample(10).throttle, true);

  // Both flick at the same time, 300 ms into their holds. On the screen both move to the right and up.
  for (const [id, y] of [[10, 700], [20, 120]]) r.move(id, 200, y, 300);
  r.move(10, 240, 700, 340);                                 // P1: right on screen = right for P1
  r.move(20, 240, 120, 340);                                 // P2: right on screen = LEFT for P2 (rotated 180°)
  assert.equal(g[0].sample(341).lane, 1);
  assert.equal(g[1].sample(341).lane, -1);
  r.move(10, 240, 700, 600);
  r.move(20, 240, 120, 600);
  r.move(10, 240, 650, 640);                                 // P1: up on screen = boost
  r.move(20, 240, 170, 640);                                 // P2: DOWN on screen = up for P2 = boost
  assert.equal(g[0].sample(641).boost, true);
  assert.equal(g[1].sample(641).boost, true);
  r.move(20, 240, 120, 1000);
  r.move(20, 240, 70, 1040);                                 // P2: up on screen = down for P2: nothing
  assert.equal(g[1].sample(1041).boost, false);

  // A pointer stays with its half wherever it moves: P1's thumb slides far into the top half.
  r.move(10, 240, 300, 1500);
  r.move(10, 240, 100, 2500);
  assert.equal(g[0].sample(2501).throttle, true);
  r.up(10, 240, 100, 2600);
  assert.equal(g[0].sample(2601).throttle, false, 'player 1 lifted');
  assert.equal(g[1].sample(2601).throttle, true, 'player 2 is still holding');
  r.up(20, 240, 70, 2700);
  assert.equal(g[1].sample(2701).throttle, false);
});

test('divider: pointer-downs within 8 px of it are ignored, at 8 px they count', () => {
  const g = [createGesture(), createGesture()];
  const r = createRouter(g);
  const lay = layoutFor(390, 844, 2);
  r.setLayout(lay);
  assert.equal(DIVIDER_DEAD_PX, 8);
  assert.equal(r.down(1, 100, lay.line + 7.9, 0), -1);
  assert.equal(r.down(2, 100, lay.line - 7.9, 0), -1);
  r.move(1, 150, lay.line + 60, 30);                         // ignored pointers never produce anything
  assert.equal(g[0].sample(31).throttle, false);
  assert.equal(g[0].counts.flicks + g[1].counts.flicks, 0);
  assert.equal(r.down(3, 100, lay.line + 8, 40), 0);
  assert.equal(r.down(4, 100, lay.line - 8, 40), 1);

  const g2 = [createGesture(), createGesture()];
  const r2 = createRouter(g2);
  r2.setLayout(layoutFor(844, 390, 2));
  assert.equal(r2.down(1, 100, 200, 0), 0, 'landscape: left is player 1');
  assert.equal(r2.down(2, 700, 200, 0), 1, 'landscape: right is player 2');
  assert.equal(r2.down(3, 422 + 5, 200, 0), -1);
  r2.move(2, 700, 200, 300);
  r2.move(2, 740, 200, 340);
  assert.equal(g2[1].sample(341).lane, 1, 'landscape halves are both upright');
});

test('keyboard, single player: the table of 01 §8.3, auto-repeat ignored, edge events on keydown only', () => {
  const g = [createGesture(), createGesture()];
  let pauses = 0;
  let restarts = 0;
  const kb = createKeyboard({ gestures: g, players: 1, onPause: () => pauses++, onRestart: () => restarts++ });
  for (const code of ['Space', 'ArrowUp', 'KeyW']) {
    assert.equal(kb.keydown(code, false, 0), true);
    assert.equal(g[0].sample(1).throttle, true, code);
    kb.keyup(code, 2);
    assert.equal(g[0].sample(3).throttle, false, code);
  }
  // Two throttle keys held: releasing one keeps the throttle.
  kb.keydown('Space', false, 10);
  kb.keydown('KeyW', false, 11);
  kb.keyup('Space', 12);
  assert.equal(g[0].sample(13).throttle, true);
  kb.keyup('KeyW', 14);
  assert.equal(g[0].sample(15).throttle, false);

  for (const [code, lane] of [['ArrowLeft', -1], ['KeyA', -1], ['ArrowRight', 1], ['KeyD', 1]]) {
    kb.keydown(code, false, 20);
    kb.keydown(code, true, 60);                              // auto-repeat
    kb.keydown(code, true, 90);
    assert.equal(g[0].sample(91).lane, lane, code);
    assert.equal(g[0].sample(99).lane, 0, `${code} fires once`);
    kb.keyup(code, 100);
    assert.equal(g[0].sample(101).lane, 0, `${code} does not fire on keyup`);
  }
  for (const code of ['ShiftLeft', 'ShiftRight', 'KeyX']) {
    kb.keydown(code, false, 200);
    assert.equal(g[0].sample(201).boost, true, code);
    assert.equal(g[0].sample(209).boost, false);
    kb.keyup(code, 210);
  }
  kb.keydown('Escape', false, 300);
  kb.keydown('KeyP', false, 301);
  assert.equal(pauses, 2);
  assert.equal(kb.keydown('KeyQ', false, 302), false, 'unknown keys are left alone');

  // Restart: R held 0.6 s.
  kb.keydown('KeyR', false, 1000);
  kb.poll(1000 + RESTART_HOLD_MS - 1);
  assert.equal(restarts, 0);
  kb.keyup('KeyR', 1000 + RESTART_HOLD_MS - 1);
  assert.equal(restarts, 0, 'released early');
  kb.keydown('KeyR', false, 3000);
  kb.poll(3000 + RESTART_HOLD_MS);
  kb.poll(3000 + RESTART_HOLD_MS + 50);
  assert.equal(restarts, 1, 'fires once');
});

test('keyboard, versus: W A D S / Left Shift for player 1, arrows / Right Shift for player 2', () => {
  const g = [createGesture(), createGesture()];
  let pauses = 0;
  const kb = createKeyboard({ gestures: g, players: 2, onPause: () => pauses++ });
  kb.keydown('KeyW', false, 0);
  assert.deepEqual([g[0].sample(1).throttle, g[1].sample(1).throttle], [true, false]);
  kb.keydown('ArrowUp', false, 2);
  assert.deepEqual([g[0].sample(3).throttle, g[1].sample(3).throttle], [true, true]);
  kb.keyup('KeyW', 4);
  assert.deepEqual([g[0].sample(5).throttle, g[1].sample(5).throttle], [false, true]);
  kb.keydown('KeyA', false, 10);
  kb.keydown('ArrowRight', false, 10);
  assert.deepEqual([g[0].sample(11).lane, g[1].sample(11).lane], [-1, 1]);
  kb.keydown('KeyD', false, 20);
  kb.keydown('ArrowLeft', false, 20);
  assert.deepEqual([g[0].sample(21).lane, g[1].sample(21).lane], [1, -1]);
  for (const [code, pl] of [['KeyS', 0], ['ShiftLeft', 0], ['ArrowDown', 1], ['ShiftRight', 1]]) {
    kb.keydown(code, false, 30);
    const b = [g[0].sample(31).boost, g[1].sample(31).boost];
    assert.deepEqual(b, pl === 0 ? [true, false] : [false, true], code);
  }
  assert.equal(keyAction('Space', 2), null, 'Space is not a versus key');
  assert.equal(keyAction('KeyR', 2), null, 'no restart key in versus');
  kb.keydown('Escape', false, 40);
  assert.equal(pauses, 1);
  kb.releaseAll();
  assert.deepEqual([g[0].sample(50).throttle, g[1].sample(50).throttle], [false, false]);
});

test('end to end with the sim: a lane flick during the countdown arms for the first zone; a boost flick before GO does nothing', () => {
  const track = getTrack('lamp_loop');
  const race = createRace({
    mode: 'RACE', track, laps: 1, seed: 7,
    cars: [{ id: 'you', driver: 'human:0', stats: makeStats({}), gridSlot: 0 }],
  });
  const g = createGesture();
  const inputs = [null];
  const seen = {};
  let t = 0;
  let boostAsked = 0;
  const step = () => {
    const snap = race.snapshot();
    g.setBoostEnabled(snap.state !== 'GRID' && snap.state !== 'COUNTDOWN');
    const s = g.sample(t);
    if (s.boost) boostAsked++;
    inputs[0] = s;
    race.step(inputs);
    for (const e of race.drainEvents()) seen[e.type] = (seen[e.type] || 0) + 1;
    t += DT * 1000;
  };
  for (let i = 0; i < 60; i++) step();                       // 0.5 s into the countdown
  g.down(1, 200, 600, t);
  g.move(1, 240, 600, t + 40);                               // flick right (track lanes: + = right)
  g.move(1, 240, 550, t + 200);                              // boost flick, still before GO
  for (let i = 0; i < 30; i++) step();
  assert.equal(seen.laneArmed, 1, 'the request is armed during the countdown');
  assert.equal(boostAsked, 0);
  assert.equal(race.snapshot().cars[0].lc.state, 'ARMED');
  assert.equal(race.snapshot().cars[0].lc.dir, 1);
  assert.equal(race.snapshot().state, 'COUNTDOWN');
  for (let i = 0; i < 400; i++) step();                      // through GO with the thumb resting
  assert.equal(race.snapshot().state, 'RUNNING');
  assert.ok(race.snapshot().cars[0].v > 5, 'the held thumb drives the car after GO');
  assert.equal(seen.boostFire || 0, 0);
});
