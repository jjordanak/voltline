// Voltline audio — engine: the context graph (buses, soft limiter, echo send), shared noise buffers, the node / voice
// accounting and the one-shot builder every sound effect is made with.
//
// Signal flow (all gains are AudioParams that are only ever moved with ramps or time constants):
//
//   motors ─┐
//   carfx  ─┼─ world ─┐
//   shots  ─┘         ├─ sfxVol ─┐
//   ambience ─ amb ───┤          │
//   ui / stingers ────┘          ├─ sum ─ ×0.5 ─ soft clip (identity below 0.7, ceiling 0.98) ─ master ─ destination
//   echo return ──────┘          │
//   music ─ musicDuck ─ musicEdge ─ musicVol ┘
//
// There is no DynamicsCompressorNode: its automatic make-up gain differs by settings and it adds 6 ms of latency.
// Levels are staged so that the sum stays under the clip knee in normal play; the shaper only catches pile-ups.
// The mix is balanced at the volumes the app ships (VOLUME_DEFAULTS, = DEFAULT_SETTINGS in src/ui/ui.js): the sfx
// taper is referenced to its shipped 0.9, so every sound effect plays at its designed level there (R1-AUDIO-01).
// `musicDuck` takes the one-off ducks (deslot, GO, stingers); `musicEdge` the continuous dip under the listener's
// grip-edge sounds.

import { mulberry32 } from '../core/prng.js';

/** Hard caps on simultaneously sounding voices. One-shots over a cap steal the lowest-priority, oldest voice. */
export const CAPS = Object.freeze({ world: 12, ui: 6, motors: 4, listeners: 2 });

/** The volumes the app ships with (src/ui/ui.js DEFAULT_SETTINGS); also the engine's own starting volumes. */
export const VOLUME_DEFAULTS = Object.freeze({ master: 0.9, music: 0.7, sfx: 0.9 });
/** The sfx setting at which sound effects play at their designed level (unity gain): the shipped default. */
export const SFX_REF = VOLUME_DEFAULTS.sfx;
/** Deepest dip of the music under the listener's grip-edge sounds, dB (at the limit and past it). */
export const EDGE_DUCK_DB = 3;

/**
 * Bus gains for the user volumes: a square-law taper on each, the sfx one referenced to SFX_REF.
 * @param {{ master: number, music: number, sfx: number }} v volumes 0..1
 * @returns {{ master: number, music: number, sfx: number }} linear gains
 */
export function volumeGains(v) {
  const s = v.sfx / SFX_REF;
  return { master: v.master * v.master, music: v.music * v.music, sfx: s * s };
}

const KNEE = 0.7;
const CEIL = 0.98;
const CLIP_RANGE = 2;

/**
 * Clamp x to [a, b].
 * @param {number} x
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
export function clamp(x, a, b) {
  return x < a ? a : x > b ? b : x;
}

/**
 * MIDI note number to frequency in Hz (A4 = 69 = 440 Hz).
 * @param {number} m
 * @returns {number}
 */
export function mtof(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/**
 * The limiter's transfer curve: y = x below the knee, then an exponential approach to the ceiling.
 * @param {number} x input sample (any magnitude)
 * @returns {number} output sample, |y| < 0.98
 */
export function softClip(x) {
  const ax = Math.abs(x);
  const w = CEIL - KNEE;
  const y = ax <= KNEE ? ax : KNEE + w * (1 - Math.exp(-(ax - KNEE) / w));
  return x < 0 ? -y : y;
}

function clipCurve() {
  const n = 4097;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = softClip(((i / (n - 1)) * 2 - 1) * CLIP_RANGE);
  return c;
}

/** Fill a looping noise buffer. Deterministic, so offline renders are repeatable. */
function makeNoise(ctx, seconds, color, seed) {
  const sr = ctx.sampleRate;
  const n = Math.floor(seconds * sr);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const rng = mulberry32(seed);
  if (color === 'white') {
    for (let i = 0; i < n; i++) d[i] = rng.next() * 2 - 1;
  } else if (color === 'pink') {
    // Paul Kellet's economy filter, with a cross-fade of the tail into the head so the loop point is seamless.
    const fade = Math.floor(0.05 * sr);
    const tmp = new Float32Array(n + fade);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < n + fade; i++) {
      const w = rng.next() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      tmp[i] = b0 + b1 + b2 + w * 0.1848;
    }
    for (let i = 0; i < n; i++) d[i] = tmp[i];
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      d[i] = tmp[i] * k + tmp[n + i] * (1 - k);
    }
  } else {
    // 'crackle': sparse decaying impulses (about 36 per second), the raw material of guide sparks.
    let amp = 0;
    let sign = 1;
    const pHit = 36 / sr;
    const decay = Math.exp(-1 / (0.0007 * sr));
    for (let i = 0; i < n; i++) {
      if (rng.next() < pHit) {
        amp = 0.35 + 0.65 * rng.next();
        sign = rng.next() < 0.5 ? -1 : 1;
      }
      d[i] = amp * sign * (rng.next() * 2 - 1);
      amp *= decay;
    }
    const fade = Math.floor(0.01 * sr);
    for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  }
  // Normalise: white and pink to an RMS of 0.25, crackle to a peak of 1.
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    sum += d[i] * d[i];
    if (Math.abs(d[i]) > peak) peak = Math.abs(d[i]);
  }
  const k = color === 'crackle' ? 1 / (peak || 1) : 0.25 / (Math.sqrt(sum / n) || 1);
  for (let i = 0; i < n; i++) d[i] *= k;
  return buf;
}

/**
 * Estimated RMS of a shared noise buffer after one biquad (white and pink are stored at an RMS of 0.25).
 * Lets recipes ask for a burst by level instead of guessing a gain for every filter width.
 * @param {'white'|'pink'} color
 * @param {string} type biquad type: 'bandpass', 'highpass' or 'lowpass'
 * @param {number} f centre / corner frequency, Hz
 * @param {number} q
 * @param {number} sampleRate
 * @returns {number}
 */
export function noiseRms(color, type, f, q, sampleRate) {
  const ny = sampleRate / 2;
  let lo = 20;
  let hi = ny;
  if (type === 'bandpass') {
    const half = Math.min(ny, (1.57 * f) / Math.max(q, 0.05)) / 2;
    lo = Math.max(20, f - half);
    hi = Math.min(ny, f + half);
  } else if (type === 'highpass') {
    lo = Math.min(f, ny * 0.98);
  } else if (type === 'lowpass') {
    hi = Math.max(f, 40);
  }
  const frac = color === 'pink' ? Math.log(hi / lo) / Math.log(ny / 20) : (hi - lo) / ny;
  return 0.25 * Math.sqrt(clamp(frac, 0.0005, 1));
}

/** A parameter that has no audible effect: the stand-in for `pan` where StereoPannerNode is missing. */
const DEAD_PARAM = Object.freeze({
  value: 0,
  setValueAtTime() {},
  setTargetAtTime() {},
  linearRampToValueAtTime() {},
  cancelScheduledValues() {},
});

/**
 * One transient sound: a private output gain (plus optional pan and echo send) that tones and noise bursts are
 * added to. Every source starts and ends at zero gain; `commit()` hands the voice to the engine for accounting.
 */
class Shot {
  constructor(eng, bus, t, o) {
    const ctx = eng.ctx;
    this.eng = eng;
    this.ctx = ctx;
    this.t = t;
    this.end = t;
    this.group = o.group;
    this.priority = o.priority || 0;
    this.sources = [];
    this.nodes = 1;
    this.out = ctx.createGain();
    this.out.gain.value = o.gain === undefined ? 1 : o.gain;
    this.tail = this.out;
    if (o.pan) {
      const p = eng.panner(clamp(o.pan, -1, 1));
      this.out.connect(p);
      this.tail = p;
      this.nodes++;
    }
    this.tail.connect(bus);
    this.sendNode = null;
    if (o.send > 0) {
      this.sendNode = ctx.createGain();
      this.sendNode.gain.value = o.send;
      this.tail.connect(this.sendNode);
      this.sendNode.connect(eng.send);
      this.nodes++;
    }
  }

  /**
   * Gain envelope: linear attack from zero, optional hold, exponential decay to −60 dB, 8 ms linear tail to zero.
   * Only ramps are used, so the shape is exact and independent of when the audio thread picks the events up.
   * @returns {number} time at which the gain is back at zero
   */
  env(param, t0, peak, a, h, d) {
    const p = Math.max(peak, 1e-5);
    param.setValueAtTime(0, t0);
    param.linearRampToValueAtTime(p, t0 + a);
    if (h > 0) param.setValueAtTime(p, t0 + a + h);
    param.exponentialRampToValueAtTime(p * 0.001, t0 + a + h + d);
    param.linearRampToValueAtTime(0, t0 + a + h + d + 0.008);
    return t0 + a + h + d + 0.008;
  }

  /**
   * Add an oscillator. `o`: type, f (Hz), f1 + sweep (s, exponential glide; `lin` for linear), at (s offset),
   * a / h / d (attack, hold, decay-to-−60 dB in s), peak, detune (cents), fm { ratio, index, index1, d },
   * lp { f, f1, sweep, q } (low-pass after the oscillator), vib { rate, depth } (cents).
   * @returns {Shot} this
   */
  tone(o) {
    const ctx = this.ctx;
    const t0 = this.t + (o.at || 0);
    const a = o.a === undefined ? 0.004 : o.a;
    const h = o.h || 0;
    const d = o.d === undefined ? 0.15 : o.d;
    const f = Math.max(20, o.f);
    const total = a + h + d;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(f, t0);
    const ts = t0 + (o.sweep === undefined ? total : o.sweep);
    if (o.f1) {
      if (o.lin) osc.frequency.linearRampToValueAtTime(Math.max(20, o.f1), ts);
      else osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), ts);
    }
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    g.gain.value = 0;
    const end = this.env(g.gain, t0, o.peak === undefined ? 0.2 : o.peak, a, h, d);
    let head = osc;
    let n = 2;
    if (o.fm) {
      const mod = ctx.createOscillator();
      const mg = ctx.createGain();
      mod.frequency.setValueAtTime(f * o.fm.ratio, t0);
      if (o.f1) mod.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1) * o.fm.ratio, ts);
      mg.gain.setValueAtTime(f * o.fm.index, t0);
      const i1 = o.fm.index1 === undefined ? o.fm.index * 0.1 : o.fm.index1;
      mg.gain.exponentialRampToValueAtTime(Math.max(0.5, f * i1), t0 + (o.fm.d === undefined ? total : o.fm.d));
      mod.connect(mg);
      mg.connect(osc.frequency);
      mod.start(t0);
      mod.stop(end + 0.02);
      n += 2;
    }
    if (o.vib) {
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = o.vib.rate;
      lg.gain.value = o.vib.depth;
      lfo.connect(lg);
      lg.connect(osc.detune);
      lfo.start(t0);
      lfo.stop(end + 0.02);
      n += 2;
    }
    if (o.lp) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = o.lp.q === undefined ? 0.7 : o.lp.q;
      lp.frequency.setValueAtTime(o.lp.f, t0);
      if (o.lp.f1) lp.frequency.exponentialRampToValueAtTime(o.lp.f1, t0 + (o.lp.sweep === undefined ? total : o.lp.sweep));
      head.connect(lp);
      head = lp;
      n++;
    }
    head.connect(g);
    g.connect(this.out);
    osc.start(t0);
    osc.stop(end + 0.02);
    this.sources.push(osc);
    if (end > this.end) this.end = end;
    this.nodes += n;
    return this;
  }

  /**
   * Add a filtered noise burst. `o`: color ('white' | 'pink' | 'crackle'), type (biquad type), f, f1 + sweep, q,
   * at, a / h / d, rate (playback rate), and either `level` (approximate RMS at the top of the envelope, white and
   * pink only) or `peak` (a plain gain on the buffer).
   * @returns {Shot} this
   */
  noise(o) {
    const ctx = this.ctx;
    const eng = this.eng;
    const t0 = this.t + (o.at || 0);
    const a = o.a === undefined ? 0.002 : o.a;
    const h = o.h || 0;
    const d = o.d === undefined ? 0.1 : o.d;
    const src = ctx.createBufferSource();
    src.buffer = eng.noise[o.color || 'white'];
    src.loop = true;
    if (o.rate) src.playbackRate.value = o.rate;
    const flt = ctx.createBiquadFilter();
    flt.type = o.type || 'bandpass';
    flt.Q.value = o.q === undefined ? 1 : o.q;
    flt.frequency.setValueAtTime(o.f, t0);
    if (o.f1) flt.frequency.exponentialRampToValueAtTime(o.f1, t0 + (o.sweep === undefined ? a + h + d : o.sweep));
    const g = ctx.createGain();
    g.gain.value = 0;
    let peak = o.peak === undefined ? 0.2 : o.peak;
    if (o.level !== undefined) {
      const fm = o.f1 ? Math.sqrt(o.f * o.f1) : o.f;
      peak = o.level / noiseRms(o.color || 'white', flt.type, fm, flt.Q.value, ctx.sampleRate);
    }
    const end = this.env(g.gain, t0, peak, a, h, d);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.out);
    src.start(t0, eng.rng.next() * (src.buffer.duration - 0.2));
    src.stop(end + 0.02);
    this.sources.push(src);
    if (end > this.end) this.end = end;
    this.nodes += 3;
    return this;
  }

  /** Register the finished voice with the engine (accounting, stealing, clean-up). */
  commit() {
    this.end += 0.03;
    this.eng._register(this);
    return this;
  }

  /**
   * Fade out in about 30 ms and stop: used when the voice is stolen or replaced. A voice whose sources have not
   * started yet (it starts 12 ms after it is built) is muted at once: there is nothing sounding to click.
   */
  kill(now) {
    const g = this.out.gain;
    g.cancelScheduledValues(now);
    if (this.t > now + 0.003) g.setValueAtTime(0, now);
    else g.setTargetAtTime(0, now, 0.006);
    for (let i = 0; i < this.sources.length; i++) {
      try {
        this.sources[i].stop(now + 0.05);
      } catch (err) {
        // already stopped
      }
    }
    this.end = now + 0.06;
  }

  /** Detach from the graph so the nodes can be collected. */
  free() {
    try {
      this.tail.disconnect();
      if (this.sendNode) this.sendNode.disconnect();
    } catch (err) {
      // context already closed
    }
  }
}

/**
 * Create the engine. Nothing touches Web Audio until `attach(ctx)` is called (from a user gesture, or with an
 * OfflineAudioContext in the automated check).
 * @returns {object} engine: `ctx`, `ready`, buses (`world`, `motors`, `carfx`, `ui`, `amb`, `musicIn`, `send`),
 *   `noise`, `stats`, `attach`, `shot`, `prune`, `glide`, `duck`, `setSpace`, `setVolumes`, `fadeMaster`, node
 *   helpers (`gain`, `osc`, `filter`, `panner`, `loop`) that count persistent nodes
 */
export function createEngine() {
  const eng = {
    ctx: null,
    ready: false,
    sampleRate: 0,
    noise: {},
    rng: mulberry32(0x51f15eed),
    stats: { persistent: 0, shotNodes: 0, peakNodes: 0, peakShots: 0, played: 0, stolen: 0, dropped: 0 },
    volumes: Object.assign({}, VOLUME_DEFAULTS),
  };
  const live = { world: [], ui: [] };
  const dying = [];
  const cooldowns = new Map();
  const targets = new Map();
  let duckUntil = 0;
  let duckDepth = 1;
  let edgeLevel = 1;

  /** Persistent-node helpers: everything built with these is counted in `stats.persistent`. */
  eng.gain = (v) => {
    const g = eng.ctx.createGain();
    g.gain.value = v;
    eng.stats.persistent++;
    return g;
  };
  eng.osc = (type, f) => {
    const o = eng.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    eng.stats.persistent++;
    return o;
  };
  eng.filter = (type, f, q) => {
    const b = eng.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q === undefined ? 0.707 : q;
    eng.stats.persistent++;
    return b;
  };
  eng.loop = (color, rate) => {
    const s = eng.ctx.createBufferSource();
    s.buffer = eng.noise[color];
    s.loop = true;
    if (rate) s.playbackRate.value = rate;
    eng.stats.persistent++;
    return s;
  };
  eng.delay = (max, time) => {
    const d = eng.ctx.createDelay(max);
    d.delayTime.value = time;
    eng.stats.persistent++;
    return d;
  };
  /** Stereo panner; uncounted (callers count it), falls back to a plain gain where the node does not exist. */
  eng.panner = (pan) => {
    const ctx = eng.ctx;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      return p;
    }
    const g = ctx.createGain();
    g.pan = DEAD_PARAM;
    return g;
  };
  eng.pan = (pan) => {
    eng.stats.persistent++;
    return eng.panner(pan);
  };
  /**
   * Make parameters k-rate (one value per 128-sample block). Pitch, filter and pan parameters that are steered with
   * time constants never "finish" their automation, and at a-rate the browser then recomputes filter coefficients
   * and oscillator increments for every sample, for good; at k-rate the same graph costs a fraction (measured in
   * the status note). Gains stay a-rate: they are cheap and must not step.
   * @param {...AudioParam} params
   */
  eng.krate = (...params) => {
    for (let i = 0; i < params.length; i++) {
      try {
        if (params[i] && params[i].automationRate) params[i].automationRate = 'k-rate';
      } catch (err) {
        // fixed-rate parameter or an old browser: leave it
      }
    }
  };
  /** Tell the accounting that `n` persistent nodes were torn down. */
  eng.release = (n) => {
    eng.stats.persistent -= n;
  };

  /** Current context time (0 before `attach`). */
  eng.now = () => (eng.ctx ? eng.ctx.currentTime : 0);

  /**
   * Build the bus graph on `ctx`. `tap: true` needs a 4-channel destination (offline check): channels 0-1 carry
   * the final output, channels 2-3 the sum before the limiter.
   * @param {BaseAudioContext} ctx
   * @param {{ tap?: boolean }} [opts]
   */
  eng.attach = (ctx, opts = {}) => {
    eng.ctx = ctx;
    eng.sampleRate = ctx.sampleRate;
    eng.noise.white = makeNoise(ctx, 1.9, 'white', 0x1001);
    eng.noise.pink = makeNoise(ctx, 2.3, 'pink', 0x2002);
    eng.noise.crackle = makeNoise(ctx, 2.1, 'crackle', 0x3003);

    const vg = volumeGains(eng.volumes);
    eng.master = eng.gain(vg.master);
    eng.sum = eng.gain(1);
    eng.sum.channelCount = 2;
    eng.sum.channelCountMode = 'explicit';
    const pre = eng.gain(1 / CLIP_RANGE);
    const shaper = ctx.createWaveShaper();
    shaper.curve = clipCurve();
    eng.stats.persistent++;
    eng.sum.connect(pre);
    pre.connect(shaper);
    shaper.connect(eng.master);

    eng.sfxVol = eng.gain(vg.sfx);
    eng.musicVol = eng.gain(vg.music);
    eng.musicDuck = eng.gain(1);
    eng.musicEdge = eng.gain(1);
    eng.musicIn = eng.musicDuck;
    eng.musicDuck.connect(eng.musicEdge);
    eng.musicEdge.connect(eng.musicVol);
    eng.musicVol.connect(eng.sum);
    eng.sfxVol.connect(eng.sum);

    eng.world = eng.gain(1);
    eng.motors = eng.gain(1);
    eng.carfx = eng.gain(1);
    eng.amb = eng.gain(1);
    eng.ui = eng.gain(1);
    eng.motors.connect(eng.world);
    eng.carfx.connect(eng.world);
    eng.world.connect(eng.sfxVol);
    eng.amb.connect(eng.sfxVol);
    eng.ui.connect(eng.sfxVol);

    // Echo send: a two-tap cross-fed delay with a low-pass in the loop. The venue sets its size (ambience.js).
    eng.send = eng.gain(1);
    const dl = eng.delay(0.6, 0.11);
    const dr = eng.delay(0.6, 0.16);
    const lp = eng.filter('lowpass', 2500, 0.5);
    const fbA = eng.gain(0.2);
    const fbB = eng.gain(0.2);
    const pl = eng.pan(-0.55);
    const pr = eng.pan(0.55);
    const ret = eng.gain(0.35);
    eng.send.connect(lp);
    lp.connect(dl);
    dl.connect(pl);
    dl.connect(fbA);
    fbA.connect(dr);
    dr.connect(pr);
    dr.connect(fbB);
    fbB.connect(lp);
    pl.connect(ret);
    pr.connect(ret);
    ret.connect(eng.sfxVol);
    eng.space = { dl, dr, lp, fbA, fbB, ret };
    eng.krate(dl.delayTime, dr.delayTime, lp.frequency, lp.Q, pl.pan, pr.pan);

    if (opts.tap) {
      const merger = ctx.createChannelMerger(4);
      const post = ctx.createChannelSplitter(2);
      const preTap = ctx.createChannelSplitter(2);
      eng.master.channelCount = 2;
      eng.master.channelCountMode = 'explicit';
      eng.master.connect(post);
      eng.sum.connect(preTap);
      post.connect(merger, 0, 0);
      post.connect(merger, 1, 1);
      preTap.connect(merger, 0, 2);
      preTap.connect(merger, 1, 3);
      merger.connect(ctx.destination);
    } else {
      eng.master.connect(ctx.destination);
    }
    eng.ready = true;
  };

  /**
   * Retarget a continuous parameter with a time constant. Calls that would not move the target by more than
   * 0.4 % are skipped, so a 60 Hz caller does not flood the automation timeline.
   * @param {AudioParam} param
   * @param {number} value
   * @param {number} [tau] seconds
   * @param {number} [t] start time, default now
   */
  eng.glide = (param, value, tau = 0.03, t = eng.ctx.currentTime) => {
    const last = targets.get(param);
    if (last !== undefined && Math.abs(value - last) <= 0.004 * Math.max(Math.abs(last), 0.001)) return;
    targets.set(param, value);
    param.setTargetAtTime(value, t, tau);
  };
  /** Forget cached targets of a torn-down voice. */
  eng.forget = (params) => {
    for (let i = 0; i < params.length; i++) targets.delete(params[i]);
  };

  /**
   * True at most once per `gap` seconds for a given key (per-sound rate limit).
   * @param {string} key
   * @param {number} gap seconds
   * @returns {boolean}
   */
  eng.cool = (key, gap) => {
    const now = eng.ctx.currentTime;
    const last = cooldowns.get(key);
    if (last !== undefined && now - last < gap) return false;
    cooldowns.set(key, now);
    return true;
  };

  /**
   * Start a one-shot voice in `group` ('world' or 'ui'). Returns null when the cap is reached and every sounding
   * voice has a higher priority. `o`: gain, pan, send (echo amount), priority (0-3), delay (s).
   * @param {'world'|'ui'} group
   * @param {object} [o]
   * @returns {Shot|null}
   */
  eng.shot = (group, o = {}) => {
    const now = eng.ctx.currentTime;
    eng.prune(now);
    const list = live[group];
    const prio = o.priority || 0;
    if (list.length >= CAPS[group]) {
      let vi = 0;
      for (let i = 1; i < list.length; i++) {
        const a = list[i];
        const b = list[vi];
        if (a.priority < b.priority || (a.priority === b.priority && a.end < b.end)) vi = i;
      }
      if (list[vi].priority > prio) {
        eng.stats.dropped++;
        return null;
      }
      const victim = list[vi];
      list.splice(vi, 1);
      victim.kill(now);
      dying.push(victim);
      eng.stats.stolen++;
    }
    o.group = group;
    return new Shot(eng, group === 'ui' ? eng.ui : eng.world, now + 0.012 + (o.delay || 0), o);
  };

  eng._register = (shot) => {
    const list = live[shot.group];
    list.push(shot);
    const st = eng.stats;
    st.shotNodes += shot.nodes;
    st.played++;
    const n = live.world.length + live.ui.length;
    if (n > st.peakShots) st.peakShots = n;
    if (st.persistent + st.shotNodes > st.peakNodes) st.peakNodes = st.persistent + st.shotNodes;
  };

  /** Free every voice that has finished. Called from `shot()` and once per frame / tick. */
  eng.prune = (now) => {
    for (const key of ['world', 'ui']) {
      const list = live[key];
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].end < now) {
          eng.stats.shotNodes -= list[i].nodes;
          list[i].free();
          list.splice(i, 1);
        }
      }
    }
    for (let i = dying.length - 1; i >= 0; i--) {
      if (dying[i].end < now) {
        eng.stats.shotNodes -= dying[i].nodes;
        dying[i].free();
        dying.splice(i, 1);
      }
    }
    if (eng.stats.persistent > eng.stats.peakNodes) eng.stats.peakNodes = eng.stats.persistent;
  };

  /** Number of live one-shot voices per group. */
  eng.voiceCount = () => ({ world: live.world.length, ui: live.ui.length });

  /**
   * Duck the music under a big event: drop to `depth` (linear gain) in about 40 ms, hold, then recover.
   * A deeper or later duck replaces a shallower one; a shallower one inside a deeper one is ignored.
   * @param {number} depth 0..1
   * @param {number} hold seconds at the ducked level
   * @param {number} [release] recovery time constant in seconds
   * @param {number} [attack] fall time constant in seconds (default 14 ms: under a hit; slower for a gentle dip)
   */
  eng.duck = (depth, hold, release = 0.35, attack = 0.014) => {
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    if (now < duckUntil && depth > duckDepth) return;
    duckDepth = depth;
    duckUntil = now + hold;
    const g = eng.musicDuck.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(depth, now, attack);
    g.setTargetAtTime(1, now + hold, release);
  };

  /**
   * Dip the music under the listener's grip-edge sounds (squeal, scrub, sparks) so the lesson of the edge is heard
   * over the soundtrack. Falls in about 0.1 s, recovers in about 0.4 s; never a step.
   * @param {number} k 0 = no dip .. 1 = EDGE_DUCK_DB
   */
  eng.edgeDuck = (k) => {
    if (!eng.ready) return;
    const target = Math.pow(10, (-EDGE_DUCK_DB * clamp(k || 0, 0, 1)) / 20);
    const last = edgeLevel;
    if (Math.abs(target - last) < 0.01) return;
    edgeLevel = target;
    eng.musicEdge.gain.setTargetAtTime(target, eng.ctx.currentTime, target < last ? 0.03 : 0.13);
  };

  /**
   * Set the echo send's character (called on venue change). Times glide over about 0.2 s.
   * @param {{ time: number, spread?: number, feedback: number, tone: number, level: number }} s
   */
  eng.setSpace = (s) => {
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    const sp = eng.space;
    sp.dl.delayTime.setTargetAtTime(clamp(s.time, 0.02, 0.55), now, 0.08);
    sp.dr.delayTime.setTargetAtTime(clamp(s.time * (s.spread || 1.45), 0.02, 0.58), now, 0.08);
    sp.fbA.gain.setTargetAtTime(clamp(s.feedback, 0, 0.7), now, 0.08);
    sp.fbB.gain.setTargetAtTime(clamp(s.feedback, 0, 0.7), now, 0.08);
    sp.lp.frequency.setTargetAtTime(s.tone, now, 0.08);
    sp.ret.gain.setTargetAtTime(s.level, now, 0.08);
  };

  /**
   * User volumes, each 0..1 with a square-law taper (see volumeGains: sfx is unity at its shipped 0.9). Missing
   * keys keep their value.
   * @param {{ master?: number, music?: number, sfx?: number }} v
   */
  eng.setVolumes = (v) => {
    const vol = eng.volumes;
    for (const k of ['master', 'music', 'sfx']) {
      if (typeof v[k] === 'number' && isFinite(v[k])) vol[k] = clamp(v[k], 0, 1);
    }
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    const g = volumeGains(vol);
    if (!eng.muted) eng.master.gain.setTargetAtTime(g.master, now, 0.03);
    eng.musicVol.gain.setTargetAtTime(g.music, now, 0.03);
    eng.sfxVol.gain.setTargetAtTime(g.sfx, now, 0.03);
  };

  /**
   * Fade the whole output down (before suspending) or back up (after resuming). Never a step.
   * @param {boolean} on true = audible
   */
  eng.fadeMaster = (on) => {
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    const g = eng.master.gain;
    eng.muted = !on;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(on ? volumeGains(eng.volumes).master : 0, now, on ? 0.04 : 0.012);
  };

  return eng;
}
