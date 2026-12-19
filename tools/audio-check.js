// Voltline audio — the automated check. Runs in the browser (headless through tools/shot.py): every sound, every
// music state and two whole races are rendered with OfflineAudioContext and measured. Nobody listens: the numbers
// are the test.
//
//   python3 tools/shot.py --url "http://127.0.0.1:8777/tools/audio-check.html" --wait 2 --wait-ready --timeout 300 \
//       --eval "window.__audioCheck.text"
//   ?only=shots,music,layers,transitions,ambience,car,mix,sim,caps,cost   run some groups     ?sr=48000   sample rate
//
// Every render uses a 4-channel offline context: channels 0-1 are the final output, channels 2-3 the bus sum before
// the soft limiter (`createAudio({ context, tap: true })`). Assertions on every render: no NaN, non-silent, final
// peak below 1.0. One-shots also: starts from zero (first sample < 0.03), has ended by the end of the render, and
// stays under the limiter knee on its own (0.7). The report is a plain-text table in window.__audioCheck.text.

import { createAudio, SONGS, MUSIC_STATES, LAYERS, CAPS } from '../src/audio/index.js';
import { motorPitch, GRID_REV } from '../src/audio/motor.js';
import { squealMap } from '../src/audio/carfx.js';
import { AMBIENCE } from '../src/audio/ambience.js';
import { createFakeRace } from './audio-fake-race.js';

const q = new URLSearchParams(location.search);
const SR = Number(q.get('sr')) || 44100;
const ONLY = q.get('only') ? q.get('only').split(',') : null;
const want = (g) => !ONLY || ONLY.indexOf(g) >= 0;
const KNEE = 0.7;

const lines = [];
const fails = [];
const out = (s = '') => lines.push(s);
const dB = (x) => (x > 1e-9 ? 20 * Math.log10(x) : -180);
const f1 = (x, n = 1) => (Number.isFinite(x) ? x.toFixed(n) : String(x));
const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const fail = (name, why) => {
  fails.push(`${name}: ${why}`);
};

// ---- FFT and spectral helpers --------------------------------------------------------------------------------------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/**
 * Welch power spectrum of x[i0..i1): Hann windows of n samples, half overlap. Returns { ps, hz, ms } where
 * `ps[k] * ms` summed over a band is that band's mean square.
 */
function welch(x, i0, i1, n = 4096) {
  const ps = new Float64Array(n / 2);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let w2 = 0;
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    w2 += win[i] * win[i];
  }
  let count = 0;
  for (let s = i0; s + n <= i1 || count === 0; s += n / 2) {
    for (let i = 0; i < n; i++) {
      re[i] = s + i < i1 ? x[s + i] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < n / 2; k++) ps[k] += re[k] * re[k] + im[k] * im[k];
    count++;
    if (s + n > i1) break;
  }
  for (let k = 0; k < n / 2; k++) ps[k] /= count;
  return { ps, hz: SR / n, ms: 2 / (n * w2) };
}
function bandRms(sp, lo, hi) {
  let s = 0;
  const k0 = Math.max(1, Math.floor(lo / sp.hz));
  const k1 = Math.min(sp.ps.length - 1, Math.ceil(hi / sp.hz));
  for (let k = k0; k <= k1; k++) s += sp.ps[k];
  return Math.sqrt(s * sp.ms);
}
function centroid(sp) {
  let a = 0;
  let b = 0;
  for (let k = 1; k < sp.ps.length; k++) {
    a += k * sp.hz * sp.ps[k];
    b += sp.ps[k];
  }
  return b > 0 ? a / b : 0;
}
/** Frequency of the strongest bin in [lo, hi] (parabolic interpolation on log power). */
function peakHz(sp, lo, hi) {
  const k0 = Math.max(2, Math.floor(lo / sp.hz));
  const k1 = Math.min(sp.ps.length - 2, Math.ceil(hi / sp.hz));
  let kb = k0;
  for (let k = k0; k <= k1; k++) if (sp.ps[k] > sp.ps[kb]) kb = k;
  return refine(sp, kb);
}
function refine(sp, k) {
  const a = Math.log(sp.ps[k - 1] + 1e-30);
  const b = Math.log(sp.ps[k] + 1e-30);
  const c = Math.log(sp.ps[k + 1] + 1e-30);
  const den = a - 2 * b + c;
  return (k + (den !== 0 ? (0.5 * (a - c)) / den : 0)) * sp.hz;
}
/** Lowest spectral peak within 14 dB of the strongest one in [lo, hi]: the fundamental of a harmonic sound. */
function lowestPeakHz(sp, lo, hi) {
  const k0 = Math.max(2, Math.floor(lo / sp.hz));
  const k1 = Math.min(sp.ps.length - 2, Math.ceil(hi / sp.hz));
  let max = 0;
  for (let k = k0; k <= k1; k++) if (sp.ps[k] > max) max = sp.ps[k];
  for (let k = k0; k <= k1; k++) {
    if (sp.ps[k] >= max * 0.04 && sp.ps[k] >= sp.ps[k - 1] && sp.ps[k] >= sp.ps[k + 1]) return refine(sp, k);
  }
  return 0;
}

// ---- rendering -------------------------------------------------------------------------------------------------------
function newCase(seconds) {
  const ctx = new OfflineAudioContext(4, Math.ceil(seconds * SR), SR);
  const audio = createAudio({ context: ctx, tap: true, autoUnlock: false });
  return { ctx, audio, seconds };
}

/** Render while calling fn(time, dt, k) `hz` times per second of audio time (offline suspend / resume). */
function renderStepped(ctx, seconds, hz, fn) {
  const dt = 1 / hz;
  let k = 0;
  let error = null;
  const arm = () => {
    k++;
    const t = k * dt;
    if (t > seconds - 2 * dt) return;
    ctx.suspend(t).then(() => {
      try {
        if (!error) fn(ctx.currentTime, dt, k);
      } catch (err) {
        error = err;
      }
      arm();
      ctx.resume();
    });
  };
  fn(0, dt, 0);
  arm();
  return ctx.startRendering().then((buf) => {
    if (error) throw error;
    return buf;
  });
}

/** Measure a rendered buffer between two times. */
function analyze(buf, from = 0, to = buf.duration) {
  const i0 = Math.max(0, Math.floor(from * SR));
  const i1 = Math.min(buf.length, Math.floor(to * SR));
  const c0 = buf.getChannelData(0);
  const c1 = buf.getChannelData(1);
  const c2 = buf.getChannelData(2);
  const c3 = buf.getChannelData(3);
  let nan = 0;
  let peak = 0;
  let prePeak = 0;
  let first = -1;
  let last = -1;
  let start = -1;
  let hot = 0;
  for (let i = i0; i < i1; i++) {
    const a = c0[i];
    const b = c1[i];
    const c = c2[i];
    const d = c3[i];
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)) {
      nan++;
      continue;
    }
    const post = Math.max(Math.abs(a), Math.abs(b));
    const pre = Math.max(Math.abs(c), Math.abs(d));
    if (post > peak) peak = post;
    if (pre > prePeak) prePeak = pre;
    if (pre > KNEE) hot++;
    if (pre > 0 && start < 0) start = i;
    if (pre > 1e-4) {
      if (first < 0) first = i;
      last = i;
    }
  }
  const mono = new Float32Array(i1 - i0);
  let sum = 0;
  let sumAll = 0;
  let dc = 0;
  for (let i = i0; i < i1; i++) {
    const e = (c2[i] * c2[i] + c3[i] * c3[i]) / 2;
    mono[i - i0] = (c2[i] + c3[i]) / 2;
    dc += mono[i - i0];
    sumAll += e;
    if (i >= first && i <= last) sum += e;
  }
  let tail = 0;
  for (let i = Math.max(i0, i1 - Math.floor(0.02 * SR)); i < i1; i++) tail = Math.max(tail, Math.abs(c2[i]), Math.abs(c3[i]));
  const active = first >= 0 ? last - first + 1 : 0;
  const rms = active ? Math.sqrt(sum / active) : 0;
  const sp = active > 256 ? welch(mono, Math.max(0, first - i0), last - i0 + 1, active >= 8192 ? 4096 : 1024) : null;
  return {
    nan, peak, prePeak, rms, rmsAll: Math.sqrt(sumAll / Math.max(1, i1 - i0)), dur: active / SR,
    onset: start >= 0 ? Math.max(Math.abs(c2[start]), Math.abs(c3[start])) : 0, tail,
    crest: rms > 0 ? prePeak / rms : 0, centroid: sp ? centroid(sp) : 0, hot: hot / Math.max(1, i1 - i0),
    dc: dc / Math.max(1, i1 - i0), mono, sp,
  };
}

const HEAD = `${pad('name', 30)}${lpad('dur s', 7)}${lpad('peak', 7)}${lpad('prePk', 7)}${lpad('rms dB', 8)}${lpad('crest', 7)}${lpad('onset', 8)}${lpad('tail', 8)}${lpad('cent Hz', 9)}  result`;
function row(name, m, why) {
  return `${pad(name, 30)}${lpad(f1(m.dur, 2), 7)}${lpad(f1(m.peak, 3), 7)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(dB(m.rms), 1), 8)}${lpad(f1(m.crest, 1), 7)}${lpad(f1(m.onset, 4), 8)}${lpad(f1(m.tail, 4), 8)}${lpad(f1(m.centroid, 0), 9)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`;
}
/** The assertions every render must pass; `oneShot` adds the start / end / headroom rules. */
function judge(name, m, oneShot) {
  const why = [];
  if (m.nan) why.push(`${m.nan} NaN`);
  if (m.prePeak < 0.004) why.push('silent');
  if (m.peak >= 1) why.push('peak >= 1');
  if (oneShot) {
    if (m.onset > 0.03) why.push('starts with a step');
    if (m.tail > 0.002) why.push('still sounding at the end');
    if (m.prePeak >= KNEE) why.push('over the limiter knee alone');
  }
  if (why.length) fail(name, why.join(', '));
  return why;
}

// ---- groups ----------------------------------------------------------------------------------------------------------
async function oneShot(name, seconds, play) {
  const c = newCase(seconds);
  c.audio.setMusic({ venueId: 'workshop', state: 'off' });
  const ok = play(c.audio);
  const buf = await c.ctx.startRendering();
  const m = analyze(buf);
  const why = judge(name, m, true);
  if (ok === false) {
    why.push('did not play');
    fail(name, 'play() returned false');
  }
  out(row(name, m, why));
  return { m, info: c.audio.info() };
}

async function groupShots() {
  out('== One-shot race sounds (sfx.js), key of D, default options unless noted ==');
  out(HEAD);
  const probe = createAudio({ autoUnlock: false });
  const variants = {
    bump: [['bump (closing 6 m/s)', { intensity: 0.5 }], ['bump (closing 12 m/s)', { intensity: 1 }]],
    crash: [['crash (vFrac 0.6)', {}], ['crash (vFrac 1.0)', { vFrac: 1 }]],
    cell: [['cell 1', { cells: 1 }], ['cell 3', { cells: 3 }]],
    lap: [['lap', {}], ['lap (best)', { best: true }]],
    laneArmed: [['laneArmed right', { dir: 1, count: 1 }], ['laneArmed left x2', { dir: -1, count: 2 }]],
    laneClick: [['laneClick right', { dir: 1 }], ['laneClick left', { dir: -1 }]],
    edgeScore: [['edgeScore M1', { M: 1, heat: 0.5 }], ['edgeScore M6 hot', { M: 6, heat: 0.9 }]],
  };
  let nodesMax = 0;
  for (const name of probe.names.sfx) {
    for (const [label, o] of variants[name] || [[name, {}]]) {
      const r = await oneShot(label, 2.6, (a) => a.sfx(name, o));
      nodesMax = Math.max(nodesMax, r.info.nodes.peak - r.info.nodes.persistent);
    }
  }
  out('');
  out('== Interface sounds (uisfx.js) ==');
  out(HEAD);
  const uiVar = { star: [['star 1', { n: 1 }], ['star 3', { n: 3 }]], 'rank.tick': [['rank.tick up 0', { dir: 1, step: 0 }], ['rank.tick up 24', { dir: 1, step: 24 }], ['rank.tick down 12', { dir: -1, step: 12 }]] };
  for (const name of probe.names.ui) {
    for (const [label, o] of uiVar[name] || [[name, {}]]) await oneShot(label, 2.2, (a) => a.ui(name, o));
  }
  for (const hook of ['race.lights', 'race.go', 'race.launchPerfect', 'race.positionUp', 'race.positionDown', 'race.finalLap', 'race.elimOut', 'race.finish', 'rank.promote', 'rank.reveal', 'ghost.beaten', 'rival.intro']) {
    await oneShot(`hook ${hook}`, 3.4, (a) => a.ui(hook));
  }
  out('');
  out('== Reward stingers (uisfx.js) ==');
  out(HEAD);
  const stVar = {
    starEarned: [['starEarned 1', { n: 1 }], ['starEarned 3', { n: 3 }]],
    achievementTier: [['achievementTier 1', { tier: 1 }], ['achievementTier 3', { tier: 3 }]],
    streakDay: [['streakDay 2', { day: 2 }], ['streakDay 7', { day: 7 }]],
    medal: [['medal bronze', { tier: 'bronze' }], ['medal silver', { tier: 'silver' }], ['medal gold', { tier: 'gold' }], ['medal volt', { tier: 'volt' }]],
    finish: [['finish P1', { pos: 1 }], ['finish P3', { pos: 3 }], ['finish P5', { pos: 5 }]],
  };
  for (const name of probe.names.stingers) {
    for (const [label, o] of stVar[name] || [[name, {}]]) {
      const r = await oneShot(label, 3.4, (a) => a.stinger(name, o));
      nodesMax = Math.max(nodesMax, r.info.nodes.peak - r.info.nodes.persistent);
    }
  }
  probe.dispose();
  out(`largest one-shot: ${nodesMax} transient nodes`);
  out('');
}

async function groupMusic() {
  out('== Music: every song in every state, 10 s each, intensity 1, default music volume (0.7), music only ==');
  out(`${pad('song / state', 30)}${lpad('bpm', 7)}${lpad('peak', 7)}${lpad('prePk', 7)}${lpad('rms dB', 8)}${lpad('crest', 7)}${lpad('onset', 8)}${lpad('<200Hz', 8)}${lpad('cent Hz', 9)}  result`);
  for (const id of Object.keys(SONGS)) {
    for (const state of MUSIC_STATES) {
      const name = `${id} / ${state}`;
      const c = newCase(10);
      c.audio._.music.set({ venueId: id, state, intensity: 1 });
      c.audio._.music.tick(0, 10);
      const buf = await c.ctx.startRendering();
      const m = analyze(buf, 0.3, 10);
      m.onset = analyze(buf, 0, 0.3).onset;
      const why = judge(name, m, false);
      if (m.onset > 0.03) {
        why.push('starts with a step');
        fail(name, 'starts with a step');
      }
      if (m.prePeak >= 0.6) {
        why.push('music alone comes within 1.3 dB of the limiter knee');
        fail(name, 'music alone comes within 1.3 dB of the limiter knee');
      }
      const low = bandRms(m.sp, 20, 200);
      out(`${pad(name, 30)}${lpad(SONGS[id].bpm, 7)}${lpad(f1(m.peak, 3), 7)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(dB(m.rms), 1), 8)}${lpad(f1(m.crest, 1), 7)}${lpad(f1(m.onset, 4), 8)}${lpad(f1(dB(low), 1), 8)}${lpad(f1(m.centroid, 0), 9)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
    }
  }
  out('');
}

async function groupLayers() {
  out('== Music layers alone (racing, intensity 1, default volume): RMS dB before the limiter ==');
  out(`${pad('song', 12)}${LAYERS.map((l) => lpad(l, 9)).join('')}${lpad('all', 9)}`);
  for (const id of Object.keys(SONGS)) {
    let line = pad(id, 12);
    for (const layer of LAYERS.concat([null])) {
      const c = newCase(7);
      c.audio._.music.set({ venueId: id, state: 'racing', intensity: 1 });
      c.audio._.music.solo(layer);
      c.audio._.music.tick(0, 7);
      const buf = await c.ctx.startRendering();
      const m = analyze(buf, 0.5, 7);
      const name = `layer ${id}/${layer || 'all'}`;
      if (m.nan) fail(name, 'NaN');
      if (m.prePeak < 0.002) fail(name, 'silent');
      line += lpad(f1(dB(m.rmsAll), 1), 9);
    }
    out(line);
  }
  out('');
}

async function groupTransitions() {
  out('== Music transitions in one render (arcade): menu, grid, racing (hard), duck, paused, racing, final, venue change, results, off ==');
  const plan = [
    [0, 'menu', (a) => a._.music.set({ venueId: 'arcade', state: 'menu', intensity: 0.6 })],
    [4, 'grid', (a) => a._.music.set({ state: 'grid', intensity: 0.2 })],
    [7, 'racing (hard cut)', (a) => a._.music.set({ state: 'racing', intensity: 1, hard: true })],
    [11, 'duck 0.3 for 1 s', (a) => a._.eng.duck(0.3, 1, 0.35)],
    [14, 'paused', (a) => a._.music.set({ state: 'paused' })],
    [17, 'racing again', (a) => a._.music.set({ state: 'racing' })],
    [20, 'final', (a) => a._.music.set({ state: 'final', intensity: 1 })],
    [25, 'venue -> icecave', (a) => a._.music.set({ venueId: 'icecave', state: 'final' })],
    [30, 'results', (a) => a._.music.set({ state: 'results', intensity: 0.9 })],
    [35, 'off', (a) => a._.music.set({ state: 'off' })],
  ];
  const total = 38;
  const c = newCase(total);
  let next = 0;
  const buf = await renderStepped(c.ctx, total, 20, (t) => {
    while (next < plan.length && plan[next][0] <= t + 1e-6) plan[next++][2](c.audio);
    c.audio._.music.tick(t, 0.2);
  });
  const all = analyze(buf);
  const why = judge('transitions', all, false);
  out(`${pad('segment', 30)}${lpad('from s', 7)}${lpad('peak', 7)}${lpad('prePk', 7)}${lpad('rms dB', 8)}${lpad('cent Hz', 9)}`);
  for (let i = 0; i < plan.length; i++) {
    const a = plan[i][0];
    const b = i + 1 < plan.length ? plan[i + 1][0] : total;
    const m = analyze(buf, a + 0.6, b);
    out(`${pad(plan[i][1], 30)}${lpad(a, 7)}${lpad(f1(m.peak, 3), 7)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(dB(m.rmsAll), 1), 8)}${lpad(f1(m.centroid, 0), 9)}`);
  }
  const before = analyze(buf, 9, 11).rmsAll;
  const during = analyze(buf, 11.15, 12).rmsAll;
  const after = analyze(buf, 13, 14).rmsAll;
  const tail = analyze(buf, 37, 38);
  out(`duck: ${f1(dB(before), 1)} dB before, ${f1(dB(during), 1)} dB during (${f1(dB(during / before), 1)} dB), ${f1(dB(after), 1)} dB after`);
  out(`after 'off': peak ${f1(tail.prePeak, 5)} in the last second; graph connected: ${c.audio.info().music.connected}`);
  if (dB(during / before) > -6) fail('transitions', 'duck is shallower than 6 dB');
  if (Math.abs(dB(after / before)) > 3) fail('transitions', 'music did not recover after the duck');
  if (tail.prePeak > 0.001) fail('transitions', 'music still sounding after off');
  out(`whole render: peak ${f1(all.peak, 3)}, before the limiter ${f1(all.prePeak, 3)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
  out('');
}

async function groupAmbience() {
  out('== Ambience per venue (bed, hum and spots; 10 s, no music, no cars) ==');
  out(`${pad('venue', 30)}${lpad('peak', 7)}${lpad('prePk', 7)}${lpad('rms dB', 8)}${lpad('spots', 7)}${lpad('cent Hz', 9)}  result`);
  for (const id of Object.keys(AMBIENCE)) {
    const c = newCase(10);
    c.audio._.amb.set({ venueId: id, level: 1 });
    const buf = await renderStepped(c.ctx, 10, 10, (t) => c.audio._.amb.tick(t, 0.25));
    const m = analyze(buf, 2, 10);
    const why = judge(`ambience ${id}`, Object.assign({}, m, { prePeak: Math.max(m.prePeak, 0.004) }), false);
    if (m.prePeak < 0.0005) {
      why.push('silent');
      fail(`ambience ${id}`, 'silent');
    }
    if (m.rmsAll > 0.03) {
      why.push('too loud for a bed');
      fail(`ambience ${id}`, 'too loud for a bed');
    }
    out(`${pad(id, 30)}${lpad(f1(m.peak, 3), 7)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(dB(m.rmsAll), 1), 8)}${lpad(c.audio.info().ambience.spots, 7)}${lpad(f1(m.centroid, 0), 9)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
  }
  out('');
}

function soloCar(over) {
  return Object.assign({
    id: 'you', mode: 'RACING', p: 100, s: 100, lane: 1, d: 0, v: 0, motor: 0, throttle: false, edge: 0, over: 0, phi: 0, load: 1,
    draft: 0, boosting: false, onStrip: false, onSlick: false, pos: 1, lapsDone: 0,
  }, over);
}

/** Hold a list of car states for `hold` seconds each and measure the second half of every hold. */
async function steadyStates(states, hold, trim) {
  const total = states.length * hold + 0.3;
  const c = newCase(total);
  c.audio.trim(trim);
  const car = soloCar({});
  const cur = { state: 'RUNNING', time: 5, L: 600, cars: [car] };
  const buf = await renderStepped(c.ctx, total, 60, (t, dt) => {
    const i = Math.min(states.length - 1, Math.floor(t / hold));
    Object.assign(car, soloCar(states[i]));
    cur.time += dt;
    c.audio.frame({ cur, events: [], listenerCarId: 'you', realDt: dt });
  });
  const res = [];
  for (let i = 0; i < states.length; i++) {
    const a = i * hold + hold * 0.5;
    const b = (i + 1) * hold - 0.02;
    const m = analyze(buf, a, b);
    const i0 = Math.floor(a * SR);
    const n = 8192;
    const mono = new Float32Array(n);
    const c2 = buf.getChannelData(2);
    const c3 = buf.getChannelData(3);
    for (let k = 0; k < n; k++) mono[k] = (c2[i0 + k] + c3[i0 + k]) / 2;
    res.push({ m, sp: welch(mono, 0, n, n) });
  }
  return { res, audio: c.audio, whole: analyze(buf) };
}

async function groupCar() {
  out('== Motor voice alone (listener car): pitch follows speed, load and boost ==');
  out(`${pad('state', 30)}${lpad('want Hz', 9)}${lpad('got Hz', 9)}${lpad('err %', 7)}${lpad('rms dB', 8)}${lpad('peak', 7)}${lpad('whine dB', 9)}${lpad('cent Hz', 9)}  result`);
  const motorStates = [
    { v: 0, motor: 0, label: 'parked, motor off' },
    { v: 0, motor: 0, throttle: true, mode: 'GRID', pitchLoad: GRID_REV, label: 'grid, throttle held' },
    { v: 10, motor: 1 }, { v: 20, motor: 1 }, { v: 30, motor: 1 }, { v: 46, motor: 1 }, { v: 60, motor: 1 }, { v: 80, motor: 1 },
    { v: 46, motor: 0, label: 'v 46, lifted' },
    { v: 46, motor: 1, boosting: true, label: 'v 46, boost' },
    { v: 80, motor: 1, boosting: true, label: 'v 80, boost' },
  ];
  const ms = await steadyStates(motorStates, 1.0, { carfx: 0 });
  const voice = ms.audio._.motors.voices.find((v) => v.car === 'you');
  let prev = 0;
  for (let i = 0; i < motorStates.length; i++) {
    const s = motorStates[i];
    const { m, sp } = ms.res[i];
    const label = s.label || `v ${s.v}, full load`;
    const want = motorPitch(s.v, s.pitchLoad || s.motor, !!s.boosting) * voice.tune;
    const got = lowestPeakHz(sp, 40, 1500);
    const err = ((got - want) / want) * 100;
    const whine = bandRms(sp, want * voice.ratio * 0.94, want * voice.ratio * 1.06);
    const why = [];
    if (m.nan) why.push('NaN');
    if (i === 0) {
      if (m.prePeak > 0.002) why.push('a parked car with the motor off is audible');
    } else {
      if (m.prePeak < 0.004) why.push('silent');
      if (Math.abs(err) > 4) why.push('pitch off');
      if (m.prePeak >= KNEE) why.push('hot');
    }
    if (i >= 2 && i <= 7) {
      if (got <= prev) why.push('pitch does not rise with speed');
      prev = got;
    }
    if (why.length) fail(`motor ${label}`, why.join(', '));
    out(`${pad(label, 30)}${lpad(f1(want, 1), 9)}${lpad(i === 0 ? '-' : f1(got, 1), 9)}${lpad(i === 0 ? '-' : f1(err, 1), 7)}${lpad(f1(dB(m.rmsAll), 1), 8)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(dB(whine), 1), 9)}${lpad(f1(m.centroid, 0), 9)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
  }
  const lifted = ms.res[8].m.rmsAll;
  const loaded = ms.res[5].m.rmsAll;
  const boosted = ms.res[9].m.rmsAll;
  out(`load: lifted is ${f1(dB(lifted / loaded), 1)} dB under full load at 46 m/s; boost is ${f1(dB(boosted / loaded), 1)} dB over it (voice tune ${f1(voice.tune, 3)}, whine partial x${voice.ratio})`);
  if (lifted >= loaded) fail('motor', 'lifting off does not lower the level');
  if (boosted <= loaded) fail('motor', 'boost does not raise the level');
  out('');

  out('== Edge squeal, scrub and sparks alone (v 30 m/s, motor muted): the squeal follows how close to the limit ==');
  out(`${pad('state', 30)}${lpad('want Hz', 9)}${lpad('got Hz', 9)}${lpad('err %', 7)}${lpad('rms dB', 8)}${lpad('peak', 7)}${lpad('tone dB', 9)}${lpad('>3k dB', 9)}  result`);
  const sq = [
    { edge: 0, over: 0 }, { edge: 0.25, over: 0 }, { edge: 0.5, over: 0 }, { edge: 0.75, over: 0 }, { edge: 1, over: 0 },
    { edge: 1, over: 0.3 }, { edge: 1, over: 0.6 }, { edge: 1, over: 1 },
    { edge: 1, over: 0, load: 0.4, label: 'edge 1.00 on a crest (load 0.4)' },
    { edge: 1, over: 0, onSlick: true, label: 'edge 1.00 on a slick' },
  ].map((s) => Object.assign({ v: 30, motor: 1 }, s));
  const ss = await steadyStates(sq, 1.0, { motors: 0 });
  let prevRms = 0;
  const base = ss.res[0].m.rmsAll;
  for (let i = 0; i < sq.length; i++) {
    const s = sq[i];
    const { m, sp } = ss.res[i];
    const map = squealMap(s.edge, s.over);
    const label = s.label || `edge ${f1(s.edge, 2)} over ${f1(s.over, 2)}`;
    const got = peakHz(sp, 650, 1900);
    const err = ((got - map.freq) / map.freq) * 100;
    const tone = bandRms(sp, map.freq * 0.9, map.freq * 1.1);
    const hi = bandRms(sp, 3000, SR / 2);
    const why = [];
    if (m.nan) why.push('NaN');
    if (m.prePeak >= KNEE) why.push('hot');
    if (i >= 2 && i <= 7) {
      if (Math.abs(err) > 5) why.push('squeal pitch off');
      if (m.rmsAll <= prevRms) why.push('does not get louder towards the limit');
    }
    if (i >= 1 && i <= 7) prevRms = m.rmsAll;
    if (why.length) fail(`squeal ${label}`, why.join(', '));
    out(`${pad(label, 30)}${lpad(f1(map.freq, 0), 9)}${lpad(map.tone > 0.003 ? f1(got, 0) : '-', 9)}${lpad(map.tone > 0.003 ? f1(err, 1) : '-', 7)}${lpad(f1(dB(m.rmsAll), 1), 8)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(dB(tone), 1), 9)}${lpad(f1(dB(hi), 1), 9)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
  }
  out(`planted (edge 0) level at 30 m/s is wind only: ${f1(dB(base), 1)} dB; edge 1.0 is ${f1(dB(ss.res[4].m.rmsAll / base), 1)} dB over it, over 1.0 is ${f1(dB(ss.res[7].m.rmsAll / base), 1)} dB over it`);
  if (ss.res[8].m.rmsAll >= ss.res[4].m.rmsAll) fail('squeal', 'a crest does not thin the squeal');
  out('');

  out('== Wind, draft, boost jet, charge strip alone (motor muted) ==');
  out(`${pad('state', 30)}${lpad('rms dB', 8)}${lpad('peak', 7)}${lpad('cent Hz', 9)}  result`);
  const misc = [
    { v: 15, label: 'wind 15 m/s' }, { v: 30, label: 'wind 30 m/s' }, { v: 46, label: 'wind 46 m/s' }, { v: 80, label: 'wind 80 m/s' },
    { v: 46, draft: 1, label: 'v 46 in a full draft' },
    { v: 46, boosting: true, label: 'v 46 boosting' },
    { v: 46, onStrip: true, label: 'v 46 on a charge strip' },
    { v: 46, mode: 'DESLOTTED', label: 'deslotted (must be silent)' },
  ].map((s) => Object.assign({ motor: 1 }, s));
  const mm = await steadyStates(misc, 1.0, { motors: 0 });
  for (let i = 0; i < misc.length; i++) {
    const { m } = mm.res[i];
    const why = [];
    if (m.nan) why.push('NaN');
    if (i === 7 ? m.prePeak > 0.003 : m.prePeak < 0.002) why.push(i === 7 ? 'audible' : 'silent');
    if (i > 0 && i < 4 && m.rmsAll <= mm.res[i - 1].m.rmsAll) why.push('wind does not rise with speed');
    if ((i === 5 || i === 6) && m.rmsAll <= mm.res[2].m.rmsAll) why.push('not louder than plain wind');
    if (why.length) fail(`carfx ${misc[i].label}`, why.join(', '));
    out(`${pad(misc[i].label, 30)}${lpad(f1(dB(m.rmsAll), 1), 8)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(m.centroid, 0), 9)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
  }
  const nodes = mm.audio.info().nodes;
  out(`nodes: motors ${ms.audio.info().nodes.motors}, listener loops ${nodes.carfx}`);
  out('');
}

function mixReport(name, buf, audio, phases) {
  const all = analyze(buf);
  const why = judge(name, all, false);
  out(`${pad('phase', 30)}${lpad('from s', 7)}${lpad('peak', 7)}${lpad('prePk', 7)}${lpad('rms dB', 8)}${lpad('hot %', 7)}${lpad('cent Hz', 9)}`);
  for (const [label, a, b] of phases) {
    const m = analyze(buf, a, b);
    out(`${pad(label, 30)}${lpad(f1(a, 1), 7)}${lpad(f1(m.peak, 3), 7)}${lpad(f1(m.prePeak, 3), 7)}${lpad(f1(dB(m.rmsAll), 1), 8)}${lpad(f1(m.hot * 100, 2), 7)}${lpad(f1(m.centroid, 0), 9)}`);
  }
  const info = audio.info();
  out(`whole: peak ${f1(all.peak, 3)}, before the limiter ${f1(all.prePeak, 3)}, rms ${f1(dB(all.rmsAll), 1)} dB, ${f1(all.hot * 100, 3)} % of samples above the knee, DC ${f1(all.dc, 5)}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
  out(`nodes: ${info.nodes.persistent} persistent (music ${info.nodes.music}, motors ${info.nodes.motors}, listener loops ${info.nodes.carfx}, ambience ${info.nodes.ambience}), peak ${info.nodes.peak} with one-shots`);
  out(`one-shot voices: ${info.voices.played} played, peak ${info.voices.peak} at once (caps ${CAPS.world} world + ${CAPS.ui} ui), ${info.voices.stolen} stolen, ${info.voices.dropped} dropped`);
  if (info.voices.peak > CAPS.world + CAPS.ui) fail(name, 'voice cap exceeded');
  return all;
}

async function groupMix() {
  out('== Whole mix: the scripted race of tools/audio-fake-race.js (rooftop, automatic music, default volumes) ==');
  const race = createFakeRace();
  const total = race.duration + 2;
  const c = newCase(total);
  c.audio.setRace({ trackLength: race.trackLength, cars: race.cars });
  c.audio.setMusic({ venueId: race.venueId, state: 'race' });
  const states = [];
  const buf = await renderStepped(c.ctx, total, 60, (t, dt) => {
    if (t < race.duration) {
      const f = race.step(dt);
      c.audio.frame({ cur: f.cur, events: f.events, listenerCarId: race.listener, realDt: dt });
    } else {
      c.audio.stopRace();
      c.audio.tick(0.2);
    }
    const st = c.audio.info().music.state;
    if (!states.length || states[states.length - 1][1] !== st) states.push([Math.round(t * 10) / 10, st]);
  });
  mixReport('mix (scripted race)', buf, c.audio, [
    ['grid and countdown', 0, 4], ['launch and acceleration', 4, 8], ['corner on the edge, over', 8, 11.3],
    ['draft, lane change, pass', 11.3, 13], ['boost', 13, 14.3], ['strip, bump, lap, final lap', 14.3, 17],
    ['over the limit, deslot', 17, 19.8], ['re-slot, passed, rub', 19.8, 23], ['finish and results', 23, 26],
  ]);
  out(`music states: ${states.map((s) => `${s[0]} s ${s[1]}`).join(', ')}`);
  const expect = ['grid', 'racing', 'final', 'results'];
  if (states.map((s) => s[1]).join() !== expect.join()) fail('mix (scripted race)', `music states were ${states.map((s) => s[1]).join()}`);
  out('');
}

async function groupSim() {
  out('== Whole mix: a real race from src/core (Sawhorse, 6 cars, AI drivers, the listener is an AI stand-in) ==');
  const core = await import('../src/core/index.js');
  const { getTrack } = await import('../src/core/track/index.js');
  const { driversForRace } = await import('../src/core/ai/index.js');
  const STATS = { accel: 24.0, vTop: 46.0, grip: 24.0, brake: 26.0, stabMax: 1.0, stabRec: 0.5, boostDur: 1.2 };
  const ids = ['jun', 'mika', 'roxy', 'tomas', 'ines'];

  async function run(label, trackId, laps, seconds, human) {
    const track = getTrack(trackId);
    const cars = [];
    let k = 0;
    for (let s = 0; s < 6; s++) {
      const me = s === 3;
      const id = me ? 'you' : ids[k++];
      cars.push({ id, driver: me ? 'human:0' : `ai:${id}`, gridSlot: s, carId: 'nib', stats: core.makeStats({ ...STATS }), ai: { skill: 0.6 + 0.045 * ((s * 3) % 5) } });
    }
    const race = core.createRace({ track, seed: 20261212, mode: 'RACE', laps, cars, meta: { context: 'audio-check' } });
    const bots = driversForRace(race, { human: () => (human === 'bot' ? { kind: 'ai', driverId: 'mika', skill: 0.8 } : null) });
    const me = race.carIndex('you');
    const hold = { throttle: true, lane: 0, boost: false };
    const c = newCase(seconds);
    c.audio.setRace({ trackLength: track.L, cars: cars.map((x) => ({ id: x.id, carId: x.carId })) });
    c.audio.setMusic({ venueId: track.venue, state: 'race' });
    const counts = {};
    const states = [];
    let finishedAt = -1;
    const buf = await renderStepped(c.ctx, seconds, 60, (t, dt) => {
      const events = [];
      for (let i = 0; i < 2; i++) {
        const snap = race.snapshot();
        const inputs = bots.inputs(snap);
        if (human !== 'bot') {
          hold.boost = snap.cars[me].cells >= 1 && snap.time > 2;
          inputs[me] = hold;
        }
        race.step(inputs);
        for (const e of race.drainEvents()) {
          events.push(e);
          counts[e.type] = (counts[e.type] || 0) + 1;
        }
      }
      const cur = race.snapshot();
      if (finishedAt < 0 && cur.cars[me].mode === 'FINISHED') finishedAt = t;
      c.audio.frame({ cur, events, listenerCarId: 'you', realDt: dt });
      const st = c.audio.info().music.state;
      if (!states.length || states[states.length - 1][1] !== st) states.push([Math.round(t * 10) / 10, st]);
    });
    out(`-- ${label}: ${track.name} (${track.venue}), ${laps} laps, ${seconds} s rendered, listener finished at ${finishedAt < 0 ? 'n/a' : f1(finishedAt, 1) + ' s'}`);
    const third = seconds / 3;
    mixReport(`sim ${label}`, buf, c.audio, [['first third', 0, third], ['second third', third, 2 * third], ['last third', 2 * third, seconds]]);
    out(`music states: ${states.map((s) => `${s[0]} s ${s[1]}`).join(', ')}`);
    out(`events: ${Object.keys(counts).sort().map((k2) => `${k2} ${counts[k2]}`).join(', ')}`);
    out('');
  }
  await run('clean race', 'sawhorse', 2, 58, 'bot');
  await run('flat-out listener (deslots)', 'lamp_loop', 2, 30, 'hold');
}

async function groupCaps() {
  out('== Voice caps: 40 race sounds and 20 interface sounds started in the same instant, over racing music ==');
  const c = newCase(4);
  c.audio._.music.set({ venueId: 'finale', state: 'final', intensity: 1 });
  const names = ['bump', 'crash', 'boostFire', 'rub', 'laneClick', 'reslot', 'crashFar', 'boostFar', 'push', 'strip'];
  let started = 0;
  const buf = await renderStepped(c.ctx, 4, 20, (t, dt, k) => {
    c.audio.tick(0.2);
    if (k !== 10) return;
    for (let i = 0; i < 40; i++) if (c.audio.sfx(names[i % names.length], { intensity: 1, pan: (i % 5) / 2.5 - 0.8 })) started++;
    for (let i = 0; i < 20; i++) if (c.audio.stinger(['carWon', 'rivalBeaten', 'promote', 'medal'][i % 4], { tier: 'volt' })) started++;
    const v = c.audio.info().voices;
    out(`at the pile-up: ${v.world} world voices (cap ${CAPS.world}), ${v.ui} ui voices (cap ${CAPS.ui}); ${started} of 60 started, ${v.stolen} stolen, ${v.dropped} dropped`);
    if (v.world > CAPS.world || v.ui > CAPS.ui) fail('caps', 'more voices than the cap');
  });
  const m = analyze(buf);
  const why = judge('caps', m, false);
  const info = c.audio.info();
  out(`peak ${f1(m.peak, 3)} (before the limiter ${f1(m.prePeak, 3)}, ${f1(m.hot * 100, 2)} % of samples above the knee), peak nodes ${info.nodes.peak}, transient nodes left at the end ${info.nodes.transient}  ${why.length ? 'FAIL ' + why.join(', ') : 'ok'}`);
  if (m.peak >= 0.981) fail('caps', 'limiter ceiling exceeded');
  out('');

  out('== Volumes and determinism ==');
  for (const [label, vol, expectSilent] of [['music 0', { music: 0 }, true], ['master 0', { master: 0 }, true], ['defaults', {}, false]]) {
    const c2 = newCase(3);
    c2.audio.setVolumes(vol);
    c2.audio._.music.set({ venueId: 'arcade', state: 'racing', intensity: 1 });
    c2.audio._.music.tick(0, 3);
    const b2 = await c2.ctx.startRendering();
    const m2 = analyze(b2, 0.5, 3);
    const silent = m2.peak < 1e-4;
    out(`${pad(label, 12)} music peak ${f1(m2.peak, 4)}  ${silent === expectSilent ? 'ok' : 'FAIL'}`);
    if (silent !== expectSilent) fail(`volume ${label}`, 'wrong');
  }
  // Two renders of the same sounds. Without the echo send the result must be bit-identical; with it the browser's
  // processing order inside the echo's feedback loop is not fixed (one 128-sample block either way), so only a
  // tolerance applies.
  for (const [label, play, tol] of [
    ['dry (beep, rub, wheelspin)', (a) => { a.sfx('beep'); a.sfx('rub'); a.sfx('wheelspin'); }, 0],
    ['with echo (crash, carWon)', (a) => { a.sfx('crash', { vFrac: 0.9 }); a.stinger('carWon'); }, 0.02],
  ]) {
    const runs = [];
    for (let i = 0; i < 2; i++) {
      const c3 = newCase(3);
      c3.audio.setMusic({ venueId: 'workshop', state: 'off' });
      play(c3.audio);
      runs.push((await c3.ctx.startRendering()).getChannelData(0).slice());
    }
    let worst = 0;
    for (let k = 0; k < runs[0].length; k++) worst = Math.max(worst, Math.abs(runs[0][k] - runs[1][k]));
    out(`rendered twice, ${pad(label, 28)} largest difference ${worst.toExponential(1)}  ${worst <= tol ? 'ok' : 'FAIL'}`);
    if (worst > tol) fail(`determinism ${label}`, `two renders differ by ${worst}`);
  }
  out('');
}

async function groupCost() {
  out('== Cost: the whole persistent graph running (final-lap music, 4 motor voices, listener loops, ambience), no stepping ==');
  const secs = 30;
  const c = newCase(secs);
  const race = createFakeRace();
  c.audio.setRace({ trackLength: race.trackLength, cars: race.cars });
  c.audio.setMusic({ venueId: 'finale', state: 'final', intensity: 1 });
  // Twelve seconds of the scripted race put every voice on a car; then the graph is left running as it is.
  let f = null;
  for (let i = 0; i < 12 * 60; i++) f = race.step(1 / 60);
  for (let i = 0; i < 30; i++) c.audio.frame({ cur: f.cur, events: [], listenerCarId: race.listener, realDt: 1 / 60 });
  c.audio._.music.tick(0, secs);
  const t0 = performance.now();
  const buf = await c.ctx.startRendering();
  const ms = performance.now() - t0;
  const m = analyze(buf, 1, secs);
  const info = c.audio.info();
  judge('cost', m, false);
  out(`${secs} s of audio in ${f1(ms, 0)} ms = ${f1((secs * 1000) / ms, 0)}x real time on this machine (one thread); ${info.nodes.persistent} persistent nodes; rms ${f1(dB(m.rmsAll), 1)} dB, peak ${f1(m.peak, 3)}`);
  out('');
}

async function main() {
  const t0 = performance.now();
  out(`Voltline audio check — OfflineAudioContext, ${SR} Hz, ${new Date().toISOString().slice(0, 10)}`);
  out('peak = final output; prePk = bus sum before the soft limiter (knee 0.70, ceiling 0.98); rms dB = RMS of the');
  out('pre-limiter sum while the sound is active, dB re full scale; onset = first non-zero sample; tail = last 20 ms.');
  out('');
  const groups = [
    ['shots', groupShots], ['music', groupMusic], ['layers', groupLayers], ['transitions', groupTransitions],
    ['ambience', groupAmbience], ['car', groupCar], ['mix', groupMix], ['sim', groupSim], ['caps', groupCaps], ['cost', groupCost],
  ];
  for (const [name, fn] of groups) {
    if (!want(name)) continue;
    const g0 = performance.now();
    try {
      await fn();
    } catch (err) {
      fail(name, `threw ${err && err.stack ? err.stack : err}`);
      out(`!! group ${name} threw: ${err && err.stack ? err.stack : err}`);
    }
    out(`(${name}: ${f1((performance.now() - g0) / 1000, 1)} s)`);
    out('');
    document.getElementById('out').textContent = lines.join('\n');
  }
  out(fails.length ? `RESULT: ${fails.length} FAILED` : 'RESULT: all checks passed');
  for (const f of fails) out(`  FAIL ${f}`);
  out(`total ${f1((performance.now() - t0) / 1000, 1)} s`);
  const text = lines.join('\n');
  document.getElementById('out').textContent = text;
  document.body.className = fails.length ? 'bad' : 'good';
  window.__audioCheck = { done: true, pass: fails.length === 0, fails, text };
  window.__vl = Object.assign(window.__vl || {}, { ready: true });
}

window.__audioCheck = { done: false, pass: false, fails, text: '' };
main().catch((err) => {
  fails.push(String(err && err.stack ? err.stack : err));
  window.__audioCheck = { done: true, pass: false, fails, text: lines.join('\n') + '\nCRASHED: ' + (err && err.stack ? err.stack : err) };
  window.__vl = Object.assign(window.__vl || {}, { ready: true });
});
