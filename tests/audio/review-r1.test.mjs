// Regression tests for the review r1 audio findings (docs/review/r1-triage.md, R1-AUDIO-01 … 05). Node only, on the
// fake context: the mix levels themselves are measured in the browser (docs/status/review-audio.md has the numbers);
// what is checked here is everything that can be read from the scheduled graph.
//
//   node --test tests/audio/

import test from 'node:test';
import assert from 'node:assert/strict';
import { VOLUME_DEFAULTS, SFX_REF, volumeGains, POSITION_SETTLE } from '../../src/audio/index.js';
import { noiseRms, EDGE_DUCK_DB } from '../../src/audio/engine.js';
import { STATE_MIX } from '../../src/audio/songs.js';
import { DEFAULT_SETTINGS } from '../../src/ui/ui.js';
import { offline, paramAt, lastTarget, phoneLoss, rig } from './review-helpers.mjs';

test('R1-AUDIO-02: gameplay cues keep their energy where a phone speaker plays (≤ 6 dB lost through 350 Hz)', () => {
  // The model agrees with the browser measurement within about 1.5 dB (docs/status/review-audio.md). The old
  // recipes measured: laneSeat −13.1, bump −11.1, boostEmpty −10.7, crashFar −9.8, denied / error −7.7.
  const cues = [
    ['sfx', 'bump', { intensity: 0.5 }], ['sfx', 'bump', { intensity: 0.15 }], ['sfx', 'bump', { intensity: 1 }], ['sfx', 'push'],
    ['sfx', 'laneSeat'], ['sfx', 'denied'], ['sfx', 'boostEmpty'], ['sfx', 'crash', { vFrac: 0.8 }], ['sfx', 'crashFar'],
    ['sfx', 'strip'], ['sfx', 'boostFire'], ['sfx', 'laneClick', { dir: 1 }], ['sfx', 'rub'], ['sfx', 'overLimit'], ['sfx', 'reslot'],
    ['ui', 'error'], ['ui', 'rank.demote'], ['sfx', 'finishLine'],
  ];
  const report = [];
  for (const [kind, name, o] of cues) {
    const loss = phoneLoss(kind, name, o);
    report.push(`${name}${o && o.intensity !== undefined ? ' ' + o.intensity : ''} ${loss.toFixed(1)}`);
    assert.ok(loss >= -6, `${kind} ${name}: ${loss.toFixed(1)} dB through the phone model`);
  }
  assert.ok(report.length === cues.length, report.join(', '));
  // The refusal buzz is the same in the race and in the menus.
  assert.ok(Math.abs(phoneLoss('sfx', 'denied') - phoneLoss('ui', 'error')) < 0.01);
});

test('R1-AUDIO-01: the mix is balanced at the shipped volumes; the sfx taper is square law, unity at 0.9', () => {
  for (const k of ['master', 'music', 'sfx']) assert.equal(VOLUME_DEFAULTS[k], DEFAULT_SETTINGS[k], `default ${k} = ui.js DEFAULT_SETTINGS`);
  assert.equal(SFX_REF, DEFAULT_SETTINGS.sfx);
  const g = volumeGains(VOLUME_DEFAULTS);
  assert.equal(g.sfx, 1, 'sound effects at their designed level at the shipped setting');
  assert.ok(Math.abs(g.music - 0.49) < 1e-12 && Math.abs(g.master - 0.81) < 1e-12);
  // Square law everywhere: half the setting is a quarter of the gain.
  for (const v of [0.2, 0.5, 0.9, 1]) {
    const a = volumeGains({ master: v, music: v, sfx: v });
    const b = volumeGains({ master: v / 2, music: v / 2, sfx: v / 2 });
    for (const k of ['master', 'music', 'sfx']) assert.ok(Math.abs(b[k] - a[k] / 4) < 1e-12, `${k} at ${v}`);
  }
  // The engine starts at the shipped volumes and setVolumes() steers the buses with the same taper.
  const { audio } = offline();
  assert.deepEqual(audio.info().volumes, { master: 0.9, music: 0.7, sfx: 0.9 });
  const eng = audio._.eng;
  assert.equal(eng.sfxVol.gain.value, 1);
  audio.setVolumes({ master: 1, music: 1, sfx: 1 });
  assert.ok(Math.abs(lastTarget(eng.sfxVol.gain) - 1 / (0.9 * 0.9)) < 1e-9);
  assert.equal(lastTarget(eng.musicVol.gain), 1);
  audio.setVolumes({ sfx: 0 });
  assert.equal(lastTarget(eng.sfxVol.gain), 0);
  // Racing music sits 4 dB under its old level and the final lap 6 dB (measured: music RMS 3.3 / 1.4 dB under the
  // effects at the shipped volumes, 0.70 peak before the limiter on the final lap at 1 / 1 / 1).
  assert.ok(20 * Math.log10(STATE_MIX.racing.out / 0.75) <= -4 + 0.05, `racing ${STATE_MIX.racing.out}`);
  assert.ok(20 * Math.log10(STATE_MIX.final.out / 0.82) <= -6 + 0.05, `final ${STATE_MIX.final.out}`);
});

test('R1-AUDIO-03: one tone per pass; level-pegging flips are silent; unexplained changes settle once', () => {
  // A pass as the sim reports it: the rank flips when level, the overtake fires 2 m later.
  let r = rig();
  r.car('you').pos = 3;
  r.car('ai:b').pos = 2;
  r.run(1);
  const pass = (t0, by, of, from, to) => [
    r.once(t0, () => { r.car('you').pos = to; r.car(by === 'you' ? of : by).pos = from; return [{ type: 'position', car: 'you', from, to }]; }),
    r.once(t0 + 0.4, [{ type: 'overtake', by, of }]),
  ];
  r.run(4, r.both(...pass(1.5, 'you', 'ai:b', 3, 2)));
  assert.deepEqual(r.tones().map((x) => x.name), ['positionUp'], 'one rising tone for one pass');
  r.run(8, r.both(...pass(4.5, 'ai:b', 'you', 2, 3)));
  assert.deepEqual(r.tones().map((x) => x.name), ['positionUp', 'positionDown'], 'and one falling tone when passed');

  // Side by side: the rank flips back and forth every 0.4 s for 3 s, nobody gets 2 m clear.
  r = rig();
  r.car('you').pos = 3;
  r.run(1);
  const flips = [];
  for (let i = 0; i < 8; i++) {
    const to = i % 2 ? 3 : 2;
    flips.push(r.once(1 + i * 0.4, () => { const from = r.car('you').pos; r.car('you').pos = to; return [{ type: 'position', car: 'you', from, to }]; }));
  }
  r.run(9, r.both(...flips));
  assert.equal(r.tones().length, 0, 'no chatter while level-pegging');

  // The car ahead deslots: a place gained with no overtake to carry it is voiced once, after POSITION_SETTLE.
  r = rig();
  r.car('you').pos = 3;
  r.run(1);
  r.run(6, r.once(1.2, () => { r.car('you').pos = 2; return [{ type: 'position', car: 'you', from: 3, to: 2 }]; }));
  const t = r.tones();
  assert.deepEqual(t.map((x) => x.name), ['positionUp']);
  assert.ok(t[0].t >= 1.2 + POSITION_SETTLE - 0.02 && t[0].t <= 1.2 + POSITION_SETTLE + 0.05, `settled at ${t[0].t}`);

  // A slow pass whose overtake comes after the settle: still one tone.
  r = rig();
  r.car('you').pos = 3;
  r.run(1);
  r.run(8, r.both(r.once(1, () => { r.car('you').pos = 2; return [{ type: 'position', car: 'you', from: 3, to: 2 }]; }), r.once(4, [{ type: 'overtake', by: 'you', of: 'ai:b' }])));
  assert.deepEqual(r.tones().map((x) => x.name), ['positionUp']);

  // Overtake first, rank in the same frame (tools/audio-fake-race.js orders them so): one tone.
  r = rig();
  r.car('you').pos = 3;
  r.run(1);
  r.run(5, r.once(1, () => { r.car('you').pos = 2; return [{ type: 'overtake', by: 'you', of: 'ai:b' }, { type: 'position', car: 'you', from: 3, to: 2 }]; }));
  assert.equal(r.tones().length, 1);

  // Overtake Rush: passing traffic is voiced by rushPass, never by a position tone.
  r = rig({ mode: 'RUSH', ids: ['you', 'traffic0', 'traffic1'], drivers: ['human:0', 'traffic', 'traffic'] });
  r.run(1);
  r.run(4, r.once(1, () => { r.car('you').pos = 1; return [{ type: 'overtake', by: 'you', of: 'traffic0' }, { type: 'rushPass', count: 1, level: 0 }]; }));
  assert.equal(r.tones().length, 0);
  assert.equal(r.log.filter((l) => l.name === 'rushPass').length, 1);
  assert.equal(r.log.filter((l) => l.name === 'whoosh').length, 1, 'the pass is still heard');
});

test('R1-AUDIO-04: a solo run finishes on a neutral cue, a race on the fanfare', () => {
  const finishOf = (o) => {
    const r = rig(o);
    r.run(1);
    r.run(3, r.once(1, () => { r.car('you').mode = 'FINISHED'; return [{ type: 'finish', car: 'you', pos: 1, time: 60 }]; }));
    return r.log.filter((l) => l.ok && (l.name === 'finishLine' || l.name.startsWith('stinger:'))).map((l) => l.name);
  };
  for (const mode of ['TA', 'EDGE']) assert.deepEqual(finishOf({ mode, ids: ['you'] }), ['finishLine'], mode);
  // A screen asking for the fanfare right after a solo finish stays quiet.
  const r = rig({ mode: 'TA', ids: ['you'] });
  r.run(1);
  r.run(3, r.once(1, () => { r.car('you').mode = 'FINISHED'; return [{ type: 'finish', car: 'you', pos: 1, time: 60 }]; }));
  r.ctx.currentTime = 5;
  assert.equal(r.audio.stinger('finish', { pos: 1 }), false);
  assert.deepEqual(finishOf({ mode: 'RUSH', ids: ['you', 'traffic0', 'traffic1'], drivers: ['human:0', 'traffic', 'traffic'] }), ['finishLine'], 'RUSH');
  assert.deepEqual(finishOf({ mode: 'RACE', ids: ['you'] }), ['finishLine'], 'the shakedown: a RACE with one car');
  assert.deepEqual(finishOf({ mode: 'RACE' }), ['stinger:finish'], 'a real race keeps the fanfare');
  assert.deepEqual(finishOf({ mode: 'DUEL', ids: ['you', 'ai:rival'] }), ['stinger:finish']);
});

test('R1-AUDIO-05: Versus music waits for both players; each finish is voiced; the results screen does not repeat it', () => {
  const r = rig({ ids: ['you', 'p2', 'ai:a', 'ai:b'], listener: ['you', 'p2'] });
  r.run(1);
  r.run(2, r.once(1.2, () => [{ type: 'finalLap', car: 'you' }]));
  assert.equal(r.audio.info().music.state, 'final');
  r.run(3, r.once(2.5, () => { r.car('you').mode = 'FINISHED'; return [{ type: 'finish', car: 'you', pos: 1, time: 70 }]; }));
  assert.equal(r.audio.info().music.state, 'final', 'player 2 is still racing');
  r.run(10.5, r.once(10, () => { r.car('p2').mode = 'FINISHED'; return [{ type: 'finish', car: 'p2', pos: 3, time: 77.5 }]; }));
  assert.equal(r.audio.info().music.state, 'results');
  const fin = r.log.filter((l) => l.name === 'stinger:finish');
  assert.deepEqual(fin.map((l) => [l.ok, l.opts.pos]), [[true, 1], [true, 3]], 'both finishes voiced (7.5 s apart, inside the old 8 s guard)');
  // The results screen asks for the win fanfare 2 s later: the race already played it. Since R2-AUDIO-02 the guard
  // is per race, so a results screen reached much later (a long pause in the finish hold) is quiet too.
  r.ctx.currentTime = 12.5;
  assert.equal(r.audio.stinger('finish', { pos: 1 }), false);
  r.ctx.currentTime = 30;
  assert.equal(r.audio.stinger('finish', { pos: 1 }), false, 'still the same race');
  r.audio.setRace({ trackLength: 1000 });
  assert.equal(r.audio.stinger('finish', { pos: 1 }), true, 'a race that voiced no finish gets it from the results screen');

  // Two players over the line 0.4 s apart: the second fanfare is held back to start 1.2 s after the first.
  const q = rig({ ids: ['you', 'p2', 'ai:a'], listener: ['you', 'p2'] });
  q.run(1);
  const made = [];
  const shot = q.audio._.eng.shot;
  q.audio._.eng.shot = (g, opts) => { const s = shot(g, opts); if (s && g === 'ui' && opts.priority === 3) made.push(s.t); return s; };
  q.run(3, q.both(
    q.once(1.5, () => { q.car('you').mode = 'FINISHED'; return [{ type: 'finish', car: 'you', pos: 1 }]; }),
    q.once(1.9, () => { q.car('p2').mode = 'FINISHED'; return [{ type: 'finish', car: 'p2', pos: 2 }]; }),
  ));
  assert.equal(made.length, 2);
  assert.ok(made[1] - made[0] > 1.19 && made[1] - made[0] < 1.21, `spacing ${made[1] - made[0]}`);
});

test('R1-AUDIO-01: the music dips under the listener\'s grip-edge sounds and comes back', () => {
  const r = rig();
  const g = r.audio._.eng.musicEdge.gain;
  r.run(1);
  assert.equal(lastTarget(g), 1);
  r.car('you').edge = 1;
  r.run(2);
  const deep = Math.pow(10, -EDGE_DUCK_DB / 20);
  assert.ok(Math.abs(lastTarget(g) - deep) < 1e-9, 'at the limit');
  assert.ok(paramAt(g, 2) < deep + 0.01, 'reached within the second');
  r.car('you').edge = 0.5;
  r.run(3);
  assert.ok(lastTarget(g) > deep && lastTarget(g) < 1);
  r.car('you').edge = 0.9;
  r.car('you').over = 0.3;
  r.run(4);
  assert.ok(Math.abs(lastTarget(g) - deep) < 1e-9, 'past the limit');
  r.car('you').edge = 0;
  r.car('you').over = 0;
  r.run(5);
  assert.equal(lastTarget(g), 1);
  r.car('you').edge = 1;
  r.run(6);
  r.audio.stopRace();
  assert.equal(lastTarget(g), 1, 'leaving the race restores the music');
  // Gains and their automation stay valid (the fake context rejects non-finite values).
  r.car('you').edge = NaN;
  r.run(7);
  assert.ok(Number.isFinite(lastTarget(g)));
  assert.ok(noiseRms('white', 'bandpass', 1000, 1, 44100) > 0);
});
