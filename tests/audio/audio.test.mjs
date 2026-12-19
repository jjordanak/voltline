// Node tests for src/audio. No sound is made here: a fake context (fake-context.mjs) validates every Web Audio call
// and records what was scheduled. What things sound like is measured in the browser by tools/audio-check.html.
//
//   node --test tests/audio/

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAudio, CAPS, SONGS, MUSIC_STATES, LAYERS } from '../../src/audio/index.js';
import { softClip, noiseRms, mtof } from '../../src/audio/engine.js';
import { motorPitch } from '../../src/audio/motor.js';
import { squealMap } from '../../src/audio/carfx.js';
import { AMBIENCE } from '../../src/audio/ambience.js';
import { renderKick } from '../../src/audio/music.js';
import {
  SCALES, STATE_MIX, DRUMS, FILLS, BASS, BASS_STEP, ARP_ORDER, ARP_LADDER, ARP_MASK, LEAD_RHYTHMS, PAD_STAB, makeMotif, semis, fold, songFor,
} from '../../src/audio/songs.js';
import { mulberry32 } from '../../src/core/prng.js';
import { createFakeRace } from '../../tools/audio-fake-race.js';
import { createFakeContext } from './fake-context.mjs';

const VENUES = ['workshop', 'arcade', 'rooftop', 'canyon', 'icecave', 'finale'];

function offline() {
  const ctx = createFakeContext();
  const audio = createAudio({ context: ctx, autoUnlock: false });
  return { ctx, audio };
}

test('song tables are well formed and match the venue keys and tempi of 04 §6', () => {
  const spec = {
    workshop: [112, 2, SCALES.dorian], arcade: [128, 9, SCALES.minor], rooftop: [122, 6, SCALES.minor],
    canyon: [104, 4, SCALES.phrygianDominant], icecave: [134, 1, SCALES.minor], finale: [140, 2, SCALES.minor],
  };
  for (const id of VENUES) {
    const s = SONGS[id];
    assert.ok(s, id);
    assert.equal(s.bpm, spec[id][0], `${id} bpm`);
    assert.equal(s.root % 12, spec[id][1], `${id} key`);
    assert.equal(s.scale, spec[id][2], `${id} scale`);
    assert.ok(AMBIENCE[id], `${id} ambience`);
  }
  assert.equal(songFor('nowhere'), SONGS.menu);
  for (const id of Object.keys(SONGS)) {
    const s = SONGS[id];
    assert.equal(s.id, id);
    assert.equal(s.scale.length, 7);
    assert.equal(s.penta.length, 5);
    assert.ok(s.root >= 33 && s.root <= 47, `${id} root in the bass octave`);
    for (const phrase of s.prog) assert.equal(phrase.length, 4);
    for (const l of LAYERS) assert.ok(s.mix[l] > 0.3 && s.mix[l] < 3, `${id} mix.${l}`);
    const p = s.patch;
    assert.ok(DRUMS[p.drums.style], `${id} drum style`);
    assert.ok(BASS[p.bass.style], `${id} bass style`);
    assert.ok(ARP_ORDER[p.arp.order], `${id} arp order`);
    assert.ok(LEAD_RHYTHMS[p.lead.pool], `${id} lead pool`);
    assert.match(p.arp.mask, /^[x.]{16}$/);
    assert.ok(['hold', 'pump', 'stab'].includes(p.pad.gate));
    assert.equal(p.drums.kick.length, 3);
  }
  for (const st of MUSIC_STATES) {
    assert.equal(STATE_MIX[st].lay.length, LAYERS.length);
    assert.match(ARP_MASK[st] || 'x...............', /^[x.]{16}$/);
  }
  for (const style of Object.keys(DRUMS)) {
    for (const st of MUSIC_STATES) {
      const d = DRUMS[style][st];
      for (const k of ['k', 's', 'h', 'hi', 'o']) if (d[k] !== undefined) assert.match(d[k], /^[.1-9]{16}$/, `drums ${style}.${st}.${k}`);
      assert.ok(d.k && d.s && d.h, `drums ${style}.${st}`);
    }
  }
  for (const f of FILLS) assert.match(f, /^[.1-9]{4}$/);
  for (const style of Object.keys(BASS)) {
    for (const st of MUSIC_STATES) {
      const [pat, gate] = BASS[style][st];
      assert.equal(pat.length, 16, `bass ${style}.${st}`);
      for (const ch of pat) assert.ok(ch === '.' || BASS_STEP[ch] !== undefined, `bass ${style}.${st} letter ${ch}`);
      assert.ok(pat[0] !== '.', `bass ${style}.${st} starts on the beat`);
      assert.ok(gate > 0 && gate <= 1);
    }
  }
  for (const k of Object.keys(ARP_ORDER)) {
    assert.equal(ARP_ORDER[k].length, 16);
    for (const r of ARP_ORDER[k]) assert.ok(r >= 0 && r < ARP_LADDER.length);
  }
  for (const pool of Object.keys(LEAD_RHYTHMS)) {
    for (const r of LEAD_RHYTHMS[pool]) {
      assert.match(r, /^[.1-9]{16}$/, `lead ${pool}`);
      let busy = 0;
      for (let i = 0; i < 16; i++) {
        if (r[i] === '.') continue;
        assert.ok(i >= busy, `lead ${pool} "${r}": note at ${i} starts inside the previous one`);
        busy = i + Number(r[i]);
      }
      assert.ok(busy <= 16, `lead ${pool} "${r}" runs past the bar`);
    }
  }
  assert.match(PAD_STAB, /^[x.]{16}$/);
});

test('scale helpers and motifs', () => {
  assert.equal(semis(SCALES.minor, 0), 0);
  assert.equal(semis(SCALES.minor, 7), 12);
  assert.equal(semis(SCALES.minor, -1), -2);
  assert.equal(semis(SCALES.dorian, 9), 15);
  assert.equal(fold(30, 57, 68), 66);
  assert.equal(fold(90, 57, 68), 66);
  assert.ok(Math.abs(mtof(69) - 440) < 1e-9);
  for (const pool of Object.keys(LEAD_RHYTHMS)) {
    const a = makeMotif(mulberry32(5), pool);
    const b = makeMotif(mulberry32(5), pool);
    assert.deepEqual(a, b, 'same seed, same motif');
    assert.ok(a.length >= 1);
    for (const n of a) {
      assert.ok(n.step >= 0 && n.step < 16 && n.len >= 1 && n.deg >= 0 && n.deg <= 9);
      if (n.step % 4 === 0) assert.ok([0, 2, 4, 7, 9].includes(n.deg), 'chord tone on the beat');
    }
    const end = makeMotif(mulberry32(9), pool, true);
    assert.ok([0, 7].includes(end[end.length - 1].deg), 'an ending lands on the root');
  }
});

test('the limiter curve is the identity below the knee and never reaches 0.98', () => {
  for (const x of [0, 0.1, 0.5, 0.7]) assert.equal(softClip(x), x);
  let prev = -1;
  for (let x = -6; x <= 6; x += 0.01) {
    const y = softClip(x);
    assert.ok(Math.abs(y) < 0.98);
    assert.ok(y >= prev);
    assert.ok(Math.abs(y + softClip(-x)) < 1e-12);
    prev = y;
  }
  assert.ok(noiseRms('white', 'bandpass', 1000, 1, 44100) > noiseRms('white', 'bandpass', 1000, 8, 44100));
});

test('motor pitch rises with speed and boost; the squeal rises towards and past the limit', () => {
  let prev = 0;
  for (let v = 0; v <= 90; v += 5) {
    const f = motorPitch(v, 1, false);
    assert.ok(f > prev, `pitch at ${v}`);
    assert.ok(motorPitch(v, 1, true) > f);
    prev = f;
  }
  assert.ok(motorPitch(0, 0, false) > 55 && motorPitch(0, 0, false) < 70);
  assert.ok(motorPitch(80, 1, false) > 400 && motorPitch(80, 1, false) < 480);
  assert.ok(motorPitch(0, 1, false) > motorPitch(0, 0, false), 'throttle on the grid raises the hum');
  let p = squealMap(0, 0);
  assert.equal(p.tone, 0);
  assert.equal(p.scrub, 0);
  assert.equal(p.sparks, 0);
  for (let i = 1; i <= 20; i++) {
    const e = Math.min(1, i / 10);
    const o = Math.max(0, (i - 10) / 10);
    const m = squealMap(e, o);
    assert.ok(m.freq > p.freq && m.tone >= p.tone && m.scrub > p.scrub && m.sparks >= p.sparks && m.jitter > p.jitter, `step ${i}`);
    p = m;
  }
  assert.ok(squealMap(1, 0).freq > 1100 && squealMap(1, 1).freq < 1700);
});

test('the kick buffer starts and ends at zero and is normalised', () => {
  const ctx = createFakeContext();
  for (const id of Object.keys(SONGS)) {
    const d = renderKick(ctx, SONGS[id].patch.drums.kick).getChannelData(0);
    let peak = 0;
    for (let i = 0; i < d.length; i++) {
      assert.ok(Number.isFinite(d[i]));
      peak = Math.max(peak, Math.abs(d[i]));
    }
    assert.ok(Math.abs(peak - 0.95) < 1e-3, `${id} kick peak ${peak}`);
    assert.ok(Math.abs(d[0]) < 0.01 && Math.abs(d[d.length - 1]) < 0.01, `${id} kick edges`);
  }
});

test('nothing touches Web Audio before a context exists', () => {
  const audio = createAudio({ autoUnlock: false });
  assert.equal(audio.info().state, 'none');
  assert.equal(audio.ui('tap'), false);
  assert.equal(audio.stinger('medal'), false);
  assert.equal(audio.sfx('crash'), false);
  audio.setMusic({ venueId: 'arcade', state: 'race', intensity: 0.5 });
  audio.setVolumes({ master: 0.5, music: 2, sfx: -1 });
  audio.frame({ cur: { cars: [] }, events: [{ type: 'go' }] });
  audio.suspend();
  audio.resume();
  audio.tick();
  assert.deepEqual(audio.info().volumes, { master: 0.5, music: 1, sfx: 0 });
  audio.dispose();
});

test('every sound plays with valid automation; every envelope starts and ends at zero; sources are stopped', () => {
  const names = createAudio({ autoUnlock: false }).names;
  assert.ok(names.sfx.length >= 30 && names.ui.length >= 20 && names.stingers.length >= 13);
  const kinds = [['sfx', names.sfx], ['ui', names.ui], ['stinger', names.stingers]];
  for (const [kind, list] of kinds) {
    for (const name of list) {
      const { ctx, audio } = offline();
      audio.setMusic({ venueId: 'canyon', state: 'off' });
      const before = ctx.nodes.length;
      assert.equal(audio[kind](name, { n: 3, tier: 'volt', cells: 3, best: true, count: 2, dir: -1, M: 5, heat: 0.9, day: 7, pos: 1, vFrac: 1, intensity: 1 }), true, `${kind} ${name}`);
      const made = ctx.nodes.slice(before);
      assert.ok(made.length >= 3 && made.length <= 70, `${name}: ${made.length} nodes`);
      let sources = 0;
      for (const node of made) {
        if (node.kind === 'oscillator' || node.kind === 'bufferSource') {
          assert.ok(node.started && node.stopTime > node.startTime, `${name}: a source is never stopped`);
          assert.ok(node.stopTime < 4, `${name}: a source runs for ${node.stopTime} s`);
          sources++;
        }
        if (node.kind === 'gain' && node.gain.events.length >= 3 && node.gain.events[0].kind === 'set') {
          const ev = node.gain.events;
          assert.equal(ev[0].v, 0, `${name}: envelope does not start at zero`);
          assert.equal(ev[ev.length - 1].v, 0, `${name}: envelope does not end at zero`);
        }
      }
      assert.ok(sources >= 1, name);
      const v = audio.info().voices;
      assert.equal(v.world + v.ui, 1);
      ctx.currentTime = 6;
      audio.tick();
      assert.equal(audio.info().nodes.transient, 0, `${name}: nodes not released`);
    }
  }
  // Unknown names and the race hooks of 03 §8.9.
  const { audio } = offline();
  assert.equal(audio.ui('no.such.sound'), false);
  assert.equal(audio.stinger('no.such.stinger'), false);
  for (const hook of ['race.gridPlate', 'race.lights', 'race.go', 'race.launchPerfect', 'race.positionUp', 'race.finalLap', 'race.elimOut', 'race.finish', 'race.photoFinish',
    'results.row', 'results.highlight', 'rank.tick', 'rank.division', 'rank.promote', 'rank.demote', 'rank.reveal', 'ghost.beaten', 'ghost.received', 'rival.intro', 'versus.ready']) {
    assert.equal(offline().audio.ui(hook), true, hook);
  }
  // The names the UI shell already calls (src/ui).
  for (const n of ['tap', 'select', 'back', 'nav', 'open', 'close', 'pause', 'resume', 'error', 'toast', 'coin', 'slider', 'toggleOn', 'toggleOff']) assert.equal(offline().audio.ui(n), true, n);
  for (const n of ['starEarned', 'rivalBeaten', 'carWon', 'purchase', 'missionComplete', 'achievementTier', 'streakDay', 'medal', 'finish']) assert.equal(offline().audio.stinger(n), true, n);
});

test('voice caps hold and low-priority sounds lose', () => {
  const { audio } = offline();
  audio.setMusic({ venueId: 'arcade', state: 'off' });
  for (let i = 0; i < 40; i++) audio.sfx(['rub', 'push', 'laneClick', 'bump', 'boostFar'][i % 5], { intensity: 1 });
  for (let i = 0; i < 20; i++) audio.ui(['tap', 'select', 'coin', 'toast'][i % 4], { n: i });
  let v = audio.info().voices;
  assert.equal(v.world, CAPS.world);
  assert.equal(v.ui, CAPS.ui);
  assert.ok(v.stolen > 0);
  // Fill the world group with priority-3 voices: a priority-0 sound must now be refused, not steal.
  for (let i = 0; i < CAPS.world; i++) audio.sfx('crash');
  const dropped = audio.info().voices.dropped;
  assert.equal(audio.sfx('push'), false);
  v = audio.info().voices;
  assert.equal(v.dropped, dropped + 1);
  assert.equal(v.world, CAPS.world);
});

test('music: every scheduled pitch is in the song scale and in range, in every song and state', () => {
  for (const id of Object.keys(SONGS)) {
    const song = SONGS[id];
    const inScale = (m) => song.scale.includes((((m - song.root) % 12) + 12) % 12);
    for (const state of MUSIC_STATES) {
      const { ctx, audio } = offline();
      const music = audio._.music;
      music.set({ venueId: id, state, intensity: 1 });
      const seen = new Set();
      let notes = 0;
      let t = 0;
      while (music.info().bar < 16 && t < 80) {
        music.tick(t, 0.05);
        const pl = music.plan();
        if (pl && !seen.has(music.info().bar)) {
          seen.add(music.info().bar);
          assert.equal(pl.st, state);
          for (const k of ['k', 's', 'h']) assert.equal(pl[k].length, 16);
          for (const b of pl.bass) {
            assert.ok(inScale(b.midi), `${id}/${state} bass ${b.midi}`);
            assert.ok(b.midi >= 33 && b.midi <= 59, `${id}/${state} bass range ${b.midi}`);
            assert.ok(b.len > 0);
          }
          assert.equal(pl.pad.length, 3);
          for (const m of pl.pad) {
            assert.ok(inScale(m), `${id}/${state} pad ${m}`);
            assert.ok(m >= song.patch.pad.lo && m <= song.patch.pad.lo + 11);
          }
          for (const a of pl.arp) {
            assert.ok(inScale(a.midi), `${id}/${state} arp ${a.midi}`);
            assert.ok(a.midi >= 45 && a.midi <= 100, `${id}/${state} arp range ${a.midi}`);
          }
          for (const l of pl.lead) {
            assert.ok(inScale(l.midi), `${id}/${state} lead ${l.midi}`);
            assert.ok(l.midi >= song.patch.lead.lo && l.midi <= song.patch.lead.hi);
          }
          notes += pl.bass.length + pl.arp.length + pl.lead.length;
          if (state === 'grid') assert.equal(pl.lead.length, 0, 'no lead on the grid');
        }
        t += 0.05;
        ctx.currentTime = t;
      }
      assert.ok(seen.size >= 16, `${id}/${state}: ${seen.size} bars planned`);
      assert.ok(notes > 40, `${id}/${state}: ${notes} notes`);
      assert.equal(audio.info().nodes.music, 57);
      assert.ok(audio.info().nodes.transient <= 12, 'kick one-shots are released');
    }
  }
});

test('music: state changes, song swap, pause, off and the stall guard keep the automation valid', () => {
  const { ctx, audio } = offline();
  const music = audio._.music;
  const at = (t) => {
    ctx.currentTime = t;
    music.tick(t, 0.2);
  };
  music.set({ venueId: 'arcade', state: 'menu' });
  for (let t = 0; t < 2; t += 0.05) at(t);
  music.set({ state: 'grid', intensity: 0 });
  music.set({ state: 'racing', intensity: 1, hard: true });
  assert.equal(music.info().bar, 0, 'a hard cut restarts the bar');
  for (let t = 2; t < 4; t += 0.05) at(t);
  music.set({ state: 'paused' });
  assert.equal(music.info().paused, true);
  music.set({ state: 'racing' });
  assert.equal(music.info().paused, false);
  music.set({ venueId: 'icecave' });
  assert.equal(music.info().playing, false, 'the old song fades before the new one starts');
  for (let t = 4; t < 6; t += 0.05) at(t);
  assert.equal(music.info().song, 'icecave');
  assert.equal(music.info().playing, true);
  at(30); // a 24 s stall: must jump to a bar line, not schedule 24 s of notes in the past
  assert.ok(ctx.calls < 60000);
  const bar = music.info().bar;
  for (let t = 30; t < 31; t += 0.05) at(t);
  assert.ok(music.info().bar - bar <= 2);
  music.set({ state: 'off' });
  for (let t = 31; t < 34; t += 0.05) at(t);
  assert.equal(music.info().connected, false, 'the silent music graph is taken off the bus');
  music.set({ state: 'results' });
  assert.equal(music.info().connected, true);
  audio.setVolumes({ music: 0 });
  const calls = ctx.calls;
  for (let t = 34; t < 36; t += 0.05) at(t);
  assert.ok(ctx.calls - calls < 40, 'muted music schedules no notes');
});

test('a scripted race: automatic music states, motor voices, idle disconnect, node budget', () => {
  const { ctx, audio } = offline();
  const race = createFakeRace();
  audio.setRace({ trackLength: race.trackLength, cars: race.cars });
  audio.setMusic({ venueId: race.venueId, state: 'race' });
  const states = [];
  let t = 0;
  let maxVoices = 0;
  const dt = 1 / 60;
  while (t < race.duration) {
    const f = race.step(dt);
    t = f.t;
    ctx.currentTime = t;
    audio.frame({ cur: f.cur, events: f.events, listenerCarId: race.listener, realDt: dt });
    const info = audio.info();
    if (states[states.length - 1] !== info.music.state) states.push(info.music.state);
    maxVoices = Math.max(maxVoices, info.voices.world + info.voices.ui);
    assert.ok(info.voices.world <= CAPS.world && info.voices.ui <= CAPS.ui);
    assert.ok(audio._.motors.activeCount() <= CAPS.motors);
  }
  assert.deepEqual(states, ['grid', 'racing', 'final', 'results']);
  const info = audio.info();
  // 22 engine + 57 music + 41 motors + 27 listener loops (25 + the contact-scrape loop of R2-AUDIO-07) + 11 ambience.
  assert.equal(info.nodes.persistent, 158);
  assert.ok(info.nodes.peak < 260, `peak nodes ${info.nodes.peak}`);
  assert.ok(info.voices.played >= 35, `${info.voices.played} sounds played`);
  assert.ok(maxVoices >= 2);
  assert.equal(audio._.motors.activeCount(), CAPS.motors);
  audio.stopRace();
  ctx.currentTime = t + 1;
  audio.tick();
  assert.equal(audio._.motors.activeCount(), 0, 'idle motor voices leave the bus');
  // A solo run pays for one voice only.
  const solo = offline();
  const car = { id: 'you', mode: 'RACING', p: 10, s: 10, lane: 1, d: 0, v: 30, motor: 1, pos: 1 };
  for (let i = 0; i < 60; i++) {
    solo.ctx.currentTime = i / 60;
    solo.audio.frame({ cur: { state: 'RUNNING', time: 1 + i / 60, L: 500, cars: [car] }, events: [], listenerCarId: 'you', realDt: 1 / 60 });
  }
  assert.equal(solo.audio._.motors.activeCount(), 1);
});

test('frame() survives malformed input', () => {
  const { audio } = offline();
  audio.setMusic({ venueId: 'finale', state: 'race' });
  audio.frame(null);
  audio.frame({});
  audio.frame({ cur: { cars: [] }, events: null });
  audio.frame({ cur: { state: 'RUNNING', time: 2, cars: [{ id: 'a' }, { id: 'b', v: NaN, p: undefined }] }, events: [{ type: 'bump' }, { type: 'deslot', car: 'zz' }, { type: 'overtake' }, {}, { type: 'finish', car: 'a' }], listenerCarId: 'nobody' });
  audio.frame({ cur: [{ id: 'a', mode: 'RACING', v: 20, motor: 1 }], listenerCarId: ['a', 'b', 'c'], realDt: -1 });
  assert.equal(audio.info().ready, true);
});

test('lifecycle: the context is created on unlock only, and suspends while hidden or after suspend()', async () => {
  const listeners = {};
  let created = 0;
  let ctx = null;
  const doc = { hidden: false, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: () => {} };
  const win = {
    AudioContext: class {
      constructor() {
        created++;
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
    audio.setMusic({ venueId: 'workshop', state: 'menu' });
    audio.ui('tap');
    audio.frame({ cur: { cars: [] } });
    assert.equal(created, 0, 'no context before a gesture');
    assert.ok(listeners.pointerdown && listeners.keydown && listeners.visibilitychange);
    listeners.pointerdown();
    assert.equal(created, 1, 'the first gesture creates it');
    await sleep(10);
    assert.equal(ctx.state, 'running');
    assert.equal(audio.info().music.state, 'menu', 'music asked for before the unlock starts after it');
    listeners.pointerdown();
    assert.equal(created, 1, 'only one context ever');
    audio.suspend();
    await sleep(120);
    assert.equal(ctx.state, 'suspended');
    assert.equal(await audio.unlock(), false, 'a gesture does not override suspend()');
    assert.equal(ctx.state, 'suspended');
    audio.resume();
    await sleep(10);
    assert.equal(ctx.state, 'running');
    doc.hidden = true;
    listeners.visibilitychange();
    await sleep(120);
    assert.equal(ctx.state, 'suspended', 'hidden page');
    audio.resume();
    await sleep(10);
    assert.equal(ctx.state, 'suspended', 'resume() does not wake a hidden page');
    doc.hidden = false;
    listeners.visibilitychange();
    await sleep(10);
    assert.equal(ctx.state, 'running');
  } finally {
    if (audio) audio.dispose();
    delete globalThis.document;
    delete globalThis.window;
  }
  assert.equal(ctx.state, 'closed');
});
