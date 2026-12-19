// Shared by the review regression tests (tests/audio/review-r*.test.mjs): an offline audio object on the fake
// context, a reader for scheduled parameter values, the phone-speaker model of R1-AUDIO-02 computed from the
// scheduled graph (it agrees with the browser measurement within about 1.5 dB, docs/status/review-audio.md), and a
// rig that drives frame() through a scripted race.

import assert from 'node:assert/strict';
import { createAudio } from '../../src/audio/index.js';
import { createFakeContext } from './fake-context.mjs';

/**
 * A fresh audio object on a fake offline context.
 * @returns {{ ctx: object, audio: object }}
 */
export function offline() {
  const ctx = createFakeContext();
  const audio = createAudio({ context: ctx, autoUnlock: false });
  return { ctx, audio };
}

/**
 * Value of a recorded parameter at time t (set / linear / exponential / target events, as a browser plays them).
 * @param {object} param fake AudioParam
 * @param {number} t seconds
 * @returns {number}
 */
export function paramAt(param, t) {
  let v = param.value;
  let t0 = 0;
  let v0 = v;
  for (const e of param.events) {
    if (e.t > t) {
      if (e.kind === 'lin') return v0 + ((e.v - v0) * (t - t0)) / (e.t - t0 || 1);
      if (e.kind === 'exp') return v0 * Math.pow(e.v / v0, (t - t0) / (e.t - t0 || 1));
      return v;
    }
    if (e.kind === 'target') v = e.v + (v - e.v) * Math.exp(-(t - e.t) / e.extra);
    else v = e.v;
    t0 = e.t;
    v0 = v;
  }
  return v;
}

/**
 * Last target a parameter was steered to.
 * @param {object} param fake AudioParam
 * @returns {number}
 */
export const lastTarget = (param) => (param.events.length ? param.events[param.events.length - 1].v : param.value);

// ---- the phone-speaker model of R1-AUDIO-02, computed from the scheduled graph --------------------------------------
const PHONE = (f) => 1 / (1 + Math.pow(350 / f, 8)); // power response of a small phone speaker: 4th-order 350 Hz high-pass
const NY = 22050;
const GRID = [];
for (let f = 20; f < NY; f *= 1.02) GRID.push(f);

/** Power response of a Web Audio biquad (lowpass / highpass take Q in dB, bandpass a plain Q). */
function biquadPower(type, f, fc, q) {
  const x = f / fc;
  const ql = type === 'bandpass' ? Math.max(q, 1e-3) : Math.pow(10, q / 20);
  const den = (1 - x * x) * (1 - x * x) + (x / ql) * (x / ql);
  if (type === 'lowpass') return 1 / den;
  if (type === 'highpass') return (x * x * x * x) / den;
  return (x / ql) * (x / ql) / den;
}

/** Harmonic powers of a unit-amplitude oscillator (power of harmonic n, n = 1..). */
function harmonics(type, f) {
  const out = [];
  for (let n = 1; n * f < NY && n <= 60; n++) {
    let a = 0;
    if (type === 'sine') a = n === 1 ? 1 : 0;
    else if (type === 'square') a = n % 2 ? 4 / (Math.PI * n) : 0;
    else if (type === 'triangle') a = n % 2 ? 8 / (Math.PI * Math.PI * n * n) : 0;
    else a = 2 / (Math.PI * n);
    if (a) out.push([n * f, (a * a) / 2]);
  }
  return out;
}

/**
 * Play one sound on a fresh fake context and estimate its energy in full and through the phone model: every source
 * is followed through its filter to its envelope gain; the envelope, pitch and cutoff are integrated over time.
 * @returns {number} phone loss in dB (≤ 0)
 */
export function phoneLoss(kind, name, o) {
  const { ctx, audio } = offline();
  audio.setMusic({ venueId: 'workshop', state: 'off' });
  const before = ctx.nodes.length;
  assert.equal(audio[kind](name, o || {}), true, `${kind} ${name} plays`);
  const made = ctx.nodes.slice(before);
  const eng = audio._.eng;
  const crackle = eng.noise.crackle.getChannelData(0);
  let cs = 0;
  for (let i = 0; i < crackle.length; i++) cs += crackle[i] * crackle[i];
  const crackleRms = Math.sqrt(cs / crackle.length);
  let all = 0;
  let phone = 0;
  for (const src of made) {
    if (src.kind !== 'oscillator' && src.kind !== 'bufferSource') continue;
    let node = src.outputs[0];
    if (!node || !(node.kind)) continue; // a modulator into a parameter
    let flt = null;
    if (node.kind === 'biquad') {
      flt = node;
      node = node.outputs[0];
    }
    if (!node || node.kind !== 'gain' || !node.outputs[0] || !node.outputs[0].kind) continue; // FM / vibrato depth
    const env = node.gain;
    const t0 = src.startTime;
    const t1 = src.stopTime;
    const steps = 240;
    const dt = (t1 - t0) / steps;
    const color = src.kind === 'bufferSource' ? (src.buffer === eng.noise.pink ? 'pink' : src.buffer === eng.noise.crackle ? 'crackle' : 'white') : null;
    for (let k = 0; k < steps; k++) {
      const t = t0 + (k + 0.5) * dt;
      const g = paramAt(env, t);
      if (g <= 0) continue;
      const fc = flt ? paramAt(flt.frequency, t) : 0;
      const q = flt ? paramAt(flt.Q, t) : 0;
      if (color) {
        // Noise: flat (white, crackle) or 1/f (pink) density holding the buffer's power, through the filter.
        const p0 = color === 'crackle' ? crackleRms * crackleRms : 0.0625;
        const norm = color === 'pink' ? p0 / Math.log(NY / 20) : p0 / NY;
        for (let i = 0; i < GRID.length - 1; i++) {
          const f = GRID[i];
          const df = GRID[i + 1] - f;
          const dens = color === 'pink' ? norm / f : norm;
          const p = g * g * dens * df * biquadPower(flt.type, f, fc, q) * dt;
          all += p;
          phone += p * PHONE(f);
        }
      } else {
        const f = paramAt(src.frequency, t);
        for (const [fh, ph] of harmonics(src.type, f)) {
          const p = g * g * ph * (flt ? biquadPower(flt.type, fh, fc, q) : 1) * dt;
          all += p;
          phone += p * PHONE(fh);
        }
      }
    }
  }
  assert.ok(all > 0, `${name}: no energy found`);
  return 10 * Math.log10(phone / all);
}

/**
 * A small field (or one car) plus helpers to drive frame() through a scripted sequence (sim time = context time).
 * Every sound attempt is logged: sfx play / voice, stingers.
 * @param {{ ids?: string[], drivers?: string[], mode?: string, listener?: string|string[] }} [o]
 * @returns {object} { ctx, audio, log, cur, cars, car, run, once, both, tones }
 */
export function rig(o = {}) {
  const { ctx, audio } = offline();
  const log = [];
  const sfx = audio._.sfx;
  const play = sfx.play;
  sfx.play = (name, opts) => {
    const ok = play.call(sfx, name, opts);
    log.push({ t: ctx.currentTime, name, ok });
    return ok;
  };
  // Lap, final-lap and finish figures are started through voice() (R2-AUDIO-01: a ghost stinger can replace them).
  const voice = sfx.voice;
  sfx.voice = (name, opts) => {
    const s = voice.call(sfx, name, opts);
    log.push({ t: ctx.currentTime, name, ok: !!s });
    return s;
  };
  const uis = audio._.uis;
  const stinger = uis.stinger;
  uis.stinger = (name, opts) => {
    const ok = stinger.call(uis, name, opts);
    log.push({ t: ctx.currentTime, name: 'stinger:' + name, ok, opts });
    return ok;
  };
  const ids = o.ids || ['you', 'ai:a', 'ai:b', 'ai:c'];
  const cars = ids.map((id, i) => ({ id, driver: o.drivers ? o.drivers[i] : id === 'you' || id === 'p2' ? 'human:0' : 'ai', mode: 'RACING', p: 100 - i * 10, s: 0, lane: i % 3, d: 0, v: 40, motor: 1, pos: i + 1, edge: 0, over: 0 }));
  const cur = { state: 'RUNNING', mode: o.mode || 'RACE', time: 0, L: 1000, lapsTotal: 3, duration: 0, clock: 0, cars };
  audio.setRace({ trackLength: 1000, cars: cars.map((c) => ({ id: c.id, carId: 'nib' })) });
  audio.setMusic({ venueId: 'arcade', state: 'race' });
  const car = (id) => cars.find((c) => c.id === id);
  let t = 0;
  /** Advance to time `until` in 1/60 s frames; `at` maps a frame time to the events it carries. */
  function run(until, at = () => []) {
    while (t < until - 1e-9) {
      t += 1 / 60;
      ctx.currentTime = t;
      cur.time = t;
      audio.frame({ cur, events: at(t), listenerCarId: o.listener || 'you', realDt: 1 / 60 });
    }
  }
  /** Events once at time `when` (the first frame at or after it). */
  const once = (when, evs) => {
    let done = false;
    return (time) => {
      if (done || time < when) return [];
      done = true;
      return typeof evs === 'function' ? evs() : evs;
    };
  };
  const both = (...fns) => (time) => fns.flatMap((f) => f(time));
  const tones = () => log.filter((l) => l.ok && (l.name === 'positionUp' || l.name === 'positionDown'));
  return { ctx, audio, log, cur, cars, car, run, once, both, tones };
}
