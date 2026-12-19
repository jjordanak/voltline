// Regression tests for the review r2 audio findings (docs/review/r2-triage.md, R2-AUDIO-01 … 07). Node only, on the
// fake context: levels and spectra are measured in the browser (docs/status/review-audio.md has the numbers); what
// is checked here is everything that can be read from the scheduled graph and the lifecycle.
//
//   node --test tests/audio/

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudio, GHOST_MERGE, PUSH_HOLD } from '../../src/audio/index.js';
import { STATE_MIX, SONGS } from '../../src/audio/songs.js';
import { createFakeContext } from './fake-context.mjs';
import { offline, lastTarget, phoneLoss, rig } from './review-helpers.mjs';

const FIGURE = { lap: 'lap', finalLap: 'finalLap', finish: 'finishLine' };

/** The listener's lap events of one moment: a best lap, the start of the final lap, or the finish of a TA run. */
function lapEvents(r, kind) {
  if (kind === 'lap') return [{ type: 'lap', car: 'you', lap: 3, best: true, time: 19.5 }];
  if (kind === 'finalLap') return [{ type: 'lap', car: 'you', lap: 3, best: true, time: 19.5 }, { type: 'finalLap', car: 'you' }];
  r.car('you').mode = 'FINISHED';
  return [{ type: 'lap', car: 'you', lap: 4, best: true, time: 19.4 }, { type: 'finish', car: 'you', pos: 1, time: 80 }];
}

/** A Time Attack rig that keeps the voice of every lap figure it starts. */
function taRig() {
  const r = rig({ mode: 'TA', ids: ['you'] });
  const shots = [];
  const voice = r.audio._.sfx.voice;
  r.audio._.sfx.voice = (name, o) => {
    const s = voice(name, o);
    if (s) shots.push({ name, s });
    return s;
  };
  return { r, shots };
}

test('R2-AUDIO-01: a ghost beaten on a lap plays instead of its lap, final-lap or finish figure, either order', () => {
  assert.ok(GHOST_MERGE > 0.1 && GHOST_MERGE <= 0.3);
  for (const kind of ['lap', 'finalLap', 'finish']) {
    const fig = FIGURE[kind];
    // The session calls ui('ghost.beaten') inside the sim step; frame() voices the same tick's lap events after it.
    let { r, shots } = taRig();
    r.run(1);
    let ghost = null;
    r.run(2, r.once(1.5, () => { ghost = r.audio.ui('ghost.beaten'); return lapEvents(r, kind); }));
    assert.equal(ghost, true, `${kind}: the stinger plays`);
    assert.equal(shots.filter((x) => x.name === fig).length, 0, `${kind}: no ${fig} on top of the ghost stinger`);
    assert.equal(r.audio.voiced('ghostBeaten'), true);
    if (kind === 'finalLap') assert.equal(r.audio.info().music.state, 'final', 'the final lap still lifts the music');
    if (kind === 'finish') assert.equal(r.audio.stinger('finish', { pos: 1 }), false, 'the finish still counts as voiced');

    // The other order: the figure starts, the stinger comes one frame later and cuts it.
    ({ r, shots } = taRig());
    r.run(1);
    let t1 = -1;
    r.run(2, r.both(r.once(1.5, () => lapEvents(r, kind)), r.once(1.52, () => { t1 = r.ctx.currentTime; r.audio.ui('ghost.beaten'); return []; })));
    const f = shots.find((x) => x.name === fig);
    assert.ok(f, `${kind}: the figure started first`);
    const g = f.s.out.gain;
    assert.equal(lastTarget(g), 0, `${kind}: the figure is faded out`);
    assert.ok(Math.abs(g.events[g.events.length - 1].t - t1) < 1e-9, `${kind}: at the stinger`);
    assert.ok(f.s.end <= t1 + 0.07, `${kind}: and freed soon after`);
  }

  // Two moments far apart stay two cues: a ghost 0.6 s after a lap figure does not cut it, nor the reverse.
  const { r, shots } = taRig();
  r.run(1);
  r.run(4, r.both(r.once(1.5, () => lapEvents(r, 'lap')), r.once(2.1, () => { r.audio.ui('ghost.beaten'); return []; }),
    r.once(3.0, () => { r.audio.ui('ghost.beaten'); return []; }), r.once(3.6, () => lapEvents(r, 'lap'))));
  const laps = shots.filter((x) => x.name === 'lap');
  assert.equal(laps.length, 2);
  assert.notEqual(lastTarget(laps[0].s.out.gain), 0, 'not cut');
  // The results screen asks whether the race voiced it; a new race forgets.
  assert.equal(r.audio.voiced('ghost.beaten'), true, 'aliases too');
  r.audio.setRace({ trackLength: 1000 });
  assert.equal(r.audio.voiced('ghostBeaten'), false);
});

test('R2-AUDIO-02: the finish fanfare guard is per race, not a clock', () => {
  const r = rig({ ids: ['you', 'ai:a'] });
  r.run(1);
  r.run(2, r.once(1.2, () => { r.car('you').mode = 'FINISHED'; return [{ type: 'finish', car: 'you', pos: 1, time: 60 }]; }));
  const fin = () => r.log.filter((l) => l.name === 'stinger:finish');
  assert.deepEqual(fin().map((l) => l.ok), [true], 'the race voices the win');
  // Paused in the 2 s hold, for 4, 7 and 20 s: the results screen's call is quiet every time (it got through at 7 s
  // and later with the 8 s wall-clock guard).
  for (const pause of [4, 7, 20]) {
    r.ctx.currentTime = 2 + pause;
    assert.equal(r.audio.stinger('finish', { pos: 1 }), false, `after a ${pause} s pause`);
  }
  // The same player's finish twice in a race (a replayed event) plays once.
  r.run(31, r.once(30.5, [{ type: 'finish', car: 'you', pos: 1, time: 60 }]));
  assert.deepEqual(fin().map((l) => l.ok), [true, false, false, false, false]);
  // The next race voiced no finish (a hidden tab at the line): its results screen plays the fanfare, once.
  r.audio.setRace({ trackLength: 1000 });
  assert.equal(r.audio.stinger('finish', { pos: 1 }), true);
  assert.equal(r.audio.stinger('finish', { pos: 1 }), false);
  // Before any race (the preview page) the button plays every time.
  const { audio } = offline();
  assert.equal(audio.stinger('finish', { pos: 1 }), true);
  assert.equal(audio.stinger('finish', { pos: 5 }), true);
});

/** Peak of the envelopes a cue schedules, and the starting frequency of each oscillator it makes. */
function cueShape(name, o, venueId = 'workshop') {
  const ctx = createFakeContext();
  const audio = createAudio({ context: ctx, autoUnlock: false });
  audio.setMusic({ venueId, state: 'menu' });
  const before = ctx.nodes.length;
  assert.equal(audio.ui(name, o), true, `${name} plays`);
  const made = ctx.nodes.slice(before);
  let peak = 0;
  const freqs = [];
  for (const n of made) {
    if (n.kind === 'gain') for (const e of n.gain.events) if (e.kind === 'lin') peak = Math.max(peak, e.v);
    if (n.kind === 'oscillator' && n.outputs[0] && n.outputs[0].kind) freqs.push(n.frequency.events[0].v);
  }
  return { peak, freqs, audio, ctx };
}

test('R2-AUDIO-03: the results-screen counting ticks are 6 dB up, sit at 1 kHz and above, and dip the music', () => {
  // 6 dB over the r1 recipes (rank.tick 0.055, results.row 0.05).
  assert.ok(cueShape('rank.tick', { dir: 1, step: 0 }).peak >= 0.055 * 2 - 1e-9);
  assert.ok(cueShape('results.row', { index: 0 }).peak >= 0.05 * 2 - 1e-9);
  // The tick's body, in every song's key, for gains and losses of up to 48 points: never under 900 Hz; gains rise
  // with each point, losses fall.
  for (const id of Object.keys(SONGS)) {
    for (const dir of [1, -1]) {
      let prev = dir > 0 ? 0 : Infinity;
      for (let step = 0; step <= 48; step += 4) {
        const f = cueShape('rank.tick', { dir, step }, id).freqs[0];
        assert.ok(f >= 900, `${id} ${dir > 0 ? 'gain' : 'loss'} ${step}: ${f.toFixed(0)} Hz`);
        assert.ok(dir > 0 ? f > prev : f < prev, `${id}: pitch moves with the points`);
        prev = f;
      }
    }
  }
  // Counting dips the music 4 dB, held until a little after the last tick, then it comes back.
  const { audio, ctx } = cueShape('results.row', { index: 0 });
  const g = audio._.eng.musicDuck.gain;
  const last = (k = 1) => g.events[g.events.length - k];
  assert.ok(Math.abs(last(2).v - Math.pow(10, -4 / 20)) < 1e-9, 'dip to -4 dB');
  assert.equal(last().v, 1, 'then back');
  for (let i = 1; i <= 5; i++) {
    ctx.currentTime = i * 0.08;
    audio.ui('results.row', { index: i });
  }
  assert.ok(Math.abs(last().t - (0.4 + 0.35)) < 1e-9, 'held 0.35 s past the last row');
  // A stinger's deeper duck is not cut short by the ticks under it.
  audio.stinger('finish', { pos: 1 });
  const deep = lastTarget(g);
  ctx.currentTime = 0.5;
  audio.ui('rank.tick', { dir: 1, step: 3 });
  assert.equal(lastTarget(g), deep);
  // The results song sits at the racing level (it was about 2 dB over it).
  assert.ok(20 * Math.log10(STATE_MIX.results.out / 0.8) <= -2 + 0.05, `results ${STATE_MIX.results.out}`);
});

test('R2-AUDIO-04: Edge Run and Overtake Rush cue the last 15 seconds once', () => {
  const finalCues = (mode, o = {}) => {
    const r = rig({ mode, ids: o.ids || ['you'], drivers: o.drivers });
    const dur = 40;
    r.cur.duration = o.duration === undefined ? dur : o.duration;
    const start = o.start || 0;
    r.run(start + 0.5, (t) => { r.cur.clock = r.cur.duration > 0 ? Math.max(0, r.cur.duration - t) : 0; return []; });
    if (o.finishAt) r.run(o.finishAt, (t) => { r.cur.clock = Math.max(0, dur - t); return []; });
    if (o.finishAt) r.car('you').mode = 'FINISHED';
    r.run(dur + 1, (t) => { r.cur.clock = r.cur.duration > 0 ? Math.max(0, r.cur.duration - t) : 0; return []; });
    const fl = r.log.filter((l) => l.ok && l.name === 'finalLap');
    return { times: fl.map((l) => l.t), music: r.audio.info().music.state };
  };
  for (const mode of ['EDGE', 'RUSH']) {
    const c = mode === 'RUSH' ? finalCues(mode, { ids: ['you', 'traffic0'], drivers: ['human:0', 'traffic'] }) : finalCues(mode);
    assert.equal(c.times.length, 1, `${mode}: one cue`);
    assert.ok(c.times[0] >= 25 - 1e-9 && c.times[0] < 25 + 0.05, `${mode}: at 15 s left (${c.times[0]})`);
  }
  assert.equal(finalCues('TA', { duration: 0 }).times.length, 0, 'a lap mode has its own finalLap event');
  assert.equal(finalCues('EDGE', { finishAt: 20 }).times.length, 0, 'not for a listener who is done');
  // Joined late (a hidden tab through the mark): let pass when the clock is already well into the last phase.
  const late = rig({ mode: 'EDGE', ids: ['you'] });
  late.cur.duration = 40;
  late.cur.clock = 8;
  late.run(1, () => []);
  assert.equal(late.log.filter((l) => l.name === 'finalLap').length, 0);
});

test('R2-AUDIO-05: music volume 0 takes the music off the bus; master 0 suspends the context', async () => {
  const listeners = {};
  let ctx = null;
  const doc = { hidden: false, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: () => {} };
  const win = {
    AudioContext: class {
      constructor() {
        ctx = createFakeContext({ offline: false });
        ctx.state = 'suspended';
        ctx.suspend = () => { ctx.state = 'suspended'; return Promise.resolve(); };
        ctx.resume = () => { ctx.state = 'running'; return Promise.resolve(); };
        ctx.close = () => { ctx.state = 'closed'; return Promise.resolve(); };
        return ctx;
      }
    },
    addEventListener: (n, f) => { listeners[n] = f; },
    removeEventListener: () => {},
  };
  globalThis.document = doc;
  globalThis.window = win;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let audio = null;
  try {
    audio = createAudio();
    audio.setMusic({ venueId: 'menu', state: 'menu' });
    listeners.pointerdown();
    await sleep(10);
    const advance = (s) => {
      for (let i = 0; i < s * 20; i++) {
        ctx.currentTime += 0.05;
        audio.tick(0.2);
      }
    };
    advance(1);
    const m = () => audio.info().music;
    assert.equal(m().connected, true);
    assert.equal(m().playing, true);

    audio.setVolumes({ music: 0 });
    advance(1);
    assert.equal(m().connected, false, 'off the bus');
    assert.equal(m().playing, false);
    const at = [m().bar, m().step];
    advance(2);
    assert.deepEqual([m().bar, m().step], at, 'nothing scheduled');
    audio.setMusic({ venueId: 'arcade', state: 'results' });
    advance(1);
    assert.equal(m().connected, false, 'a state change while muted starts nothing');
    assert.equal(audio.ui('tap'), true, 'sound effects still play');
    audio.setVolumes({ music: 0.5 });
    advance(1);
    assert.equal(m().connected, true, 'back on the bus');
    assert.equal(m().playing, true);
    assert.equal(m().song, 'arcade', 'with the song and state chosen meanwhile');
    assert.equal(m().state, 'results');
    assert.ok(m().bar > 0 || m().step > 0);

    audio.setVolumes({ master: 0 });
    await sleep(120);
    assert.equal(ctx.state, 'suspended', 'master 0 suspends the context');
    assert.equal(audio.ui('tap'), false, 'a sound is not queued on the stopped clock');
    assert.equal(audio.stinger('purchase'), false);
    listeners.pointerdown();
    await sleep(10);
    assert.equal(ctx.state, 'suspended', 'a gesture does not wake it at master 0');
    assert.equal(await audio.unlock(), false);
    audio.setVolumes({ master: 0.8 });
    await sleep(10);
    assert.equal(ctx.state, 'running', 'raising the master resumes it');
    assert.ok(Math.abs(lastTarget(audio._.eng.master.gain) - 0.64) < 1e-9, 'at the new master level');
    assert.equal(audio.ui('tap'), true);
  } finally {
    if (audio) audio.dispose();
    delete globalThis.document;
    delete globalThis.window;
  }

  // Unlocked at master 0: the context is created inside the gesture (that is what unlocks it on iOS), then waits.
  globalThis.document = doc;
  globalThis.window = win;
  try {
    audio = createAudio();
    audio.setVolumes({ master: 0 });
    assert.equal(await audio.unlock(), false);
    await sleep(120);
    assert.ok(ctx, 'created');
    audio.setVolumes({ master: 0.9 });
    await sleep(10);
    assert.equal(ctx.state, 'running');
  } finally {
    audio.dispose();
    delete globalThis.document;
    delete globalThis.window;
  }
});

test('R2-AUDIO-06: rivalIntro keeps a 0.6-2 kHz body for a phone speaker', () => {
  // Browser, 4th-order 350 Hz high-pass: −4.8 dB before (the most of about 75 cues), −3.x after (status note). The
  // analytic model reads about 1 dB less loss than the browser for this cue: −4.3 before.
  const loss = phoneLoss('stinger', 'rivalIntro');
  assert.ok(loss >= -3.2, `rivalIntro ${loss.toFixed(2)} dB through the phone model`);
});

test('R2-AUDIO-07: a sustained push is one knock and a scrape loop, not a 2 Hz click track', () => {
  const r = rig({ ids: ['you', 'ai:a', 'ai:b', 'ai:c'] });
  r.car('ai:b').p = 92;
  r.run(0.5);
  const persistent = r.audio.info().nodes.persistent;
  const fx = r.audio._.carfx;
  const update = fx.update;
  let level = 0;
  fx.update = (slot, car, now, dt, own, scrape) => {
    if (slot === 0) level = scrape || 0;
    return update(slot, car, now, dt, own, scrape);
  };
  // The listener pins the throttle behind ai:a: the sim reports a push every 0.5 s (PUSH_EVENT_INTERVAL) from 1 to
  // 9.5 s, then contact again after a 2 s gap; meanwhile ai:b leans on ai:c from 1.2 to 6.2 s.
  const at = [];
  for (let t = 1; t <= 9.5 + 1e-9; t += 0.5) at.push([t, 'you', 'ai:a']);
  at.push([11.5, 'you', 'ai:a'], [12, 'you', 'ai:a']);
  for (let t = 1.2; t <= 6.2 + 1e-9; t += 0.5) at.push([t, 'ai:b', 'ai:c']);
  const sched = at.map(([t, rear, front]) => r.once(t, [{ type: 'bump', kind: 'push', rear, front, closing: 1.2, simTime: t }]));
  const seen = [];
  r.run(14, (time) => {
    const ev = sched.flatMap((f) => f(time));
    seen.push([time, level]);
    return ev;
  });
  const plays = r.log.filter((l) => l.name === 'push' && l.ok).map((l) => Math.round(l.t * 100) / 100);
  assert.equal(plays.length, 3, `one knock per contact (you on ai:a at 1 and 11.5, ai:b on ai:c at 1.2): ${plays}`);
  assert.ok(Math.abs(plays[0] - 1) < 0.02 && Math.abs(plays[2] - 11.5) < 0.02, `${plays}`);
  // The scrape loop holds while the pushes keep coming and lets go within PUSH_HOLD of the last one.
  const during = (a, b) => seen.filter(([t]) => t > a && t < b).map(([, k]) => k);
  assert.ok(during(1.05, 9.5 + PUSH_HOLD - 0.05).every((k) => k > 0), 'continuous through the push');
  assert.ok(during(9.5 + PUSH_HOLD + 0.03, 11.45).every((k) => k === 0), 'silent in the gap');
  assert.ok(during(11.55, 12.6).every((k) => k > 0), 'back for the next contact');
  assert.ok(during(12 + PUSH_HOLD + 0.03, 14).every((k) => k === 0));
  // The loop is part of the listener's persistent set: nothing is made for it while racing, no voice is used.
  assert.equal(r.audio.info().nodes.persistent, persistent);
  assert.ok(r.audio.info().voices.peak <= 4, `voices ${r.audio.info().voices.peak}`);
  assert.equal(r.audio._.carfx.nodeCount(), 3 + 24);
});
