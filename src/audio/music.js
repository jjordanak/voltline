// Voltline audio — the adaptive soundtrack: a five-layer step sequencer (drums, bass, pad, arp, lead) on a fixed
// graph of about 57 nodes. Notes are AudioParam events on persistent oscillators, so the music creates no nodes
// while it plays, with one exception: every kick drum is a two-node one-shot of a precomputed buffer (a sine sweep
// that always starts at phase zero, plus a click that a phone speaker can reproduce). Every envelope is a chain of
// time-constant targets, which is continuous by construction.
//
// Adaptation: `state` (menu, grid, racing, final, results) picks patterns, layer levels, tempo multiplier and the
// cutoff of a low-pass over the whole bus; `intensity` 0..1 moves the levels inside a state (lead and sixteenth
// hats come in as the player moves up the order, the grid filter opens through the countdown). Layer levels and
// the filter start moving at once; patterns and tempo change on the next bar line; `hard: true` (the GO drop, a
// venue change) cuts and restarts the bar on the spot.

import { mulberry32, hash32 } from '../core/prng.js';
import { clamp, mtof } from './engine.js';
import {
  songFor, semis, fold, makeMotif, STATE_MIX, DRUMS, FILLS, BASS, BASS_STEP, ARP_ORDER, ARP_LADDER, ARP_MASK,
  PAD_STAB, LAYERS,
} from './songs.js';

/**
 * Layer trims: the level of each layer at state gain 1. Each song multiplies them by its own `mix` (songs.js), which
 * is set from the measured per-layer RMS of that song's patch (tools/audio-check.html, "Music layers alone").
 */
const TRIM = { drums: 0.55, bass: 0.22, pad: 0.34, arp: 0.42, lead: 0.3 };
const SNARE_GAIN = 1.9;
const HAT_GAIN = 0.5;
const ONE = Object.freeze({ drums: 1, bass: 1, pad: 1, arp: 1, lead: 1 });

/**
 * Render a kick drum: a sine that falls from twice `f0` to `f1` with a 26 ms time constant, lightly saturated (the
 * odd harmonics are what a small speaker plays), plus 4 ms of high-passed noise as the beater click.
 * @param {BaseAudioContext} ctx
 * @param {number[]} k patch values [f0 Hz, f1 Hz, decay to -60 dB in s]
 * @returns {AudioBuffer}
 */
export function renderKick(ctx, k) {
  const sr = ctx.sampleRate;
  const len = Math.floor((k[2] + 0.06) * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const rng = mulberry32(0x6b1c6b);
  const tauA = k[2] / 4.6;
  const drive = 1.8;
  const fade = Math.floor(0.01 * sr);
  let phase = 0;
  let lp = 0;
  let peak = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    phase += (2 * Math.PI * (k[1] + (2 * k[0] - k[1]) * Math.exp(-t / 0.026))) / sr;
    const amp = (1 - Math.exp(-t / 0.0006)) * Math.exp(-t / tauA);
    const w = rng.next() * 2 - 1;
    lp += 0.35 * (w - lp);
    const click = (w - lp) * 0.2 * Math.exp(-t / 0.0035) * (1 - Math.exp(-t / 0.0003));
    let v = Math.tanh(drive * amp * Math.sin(phase)) + click;
    if (i > len - fade) v *= (len - i) / fade;
    d[i] = v;
    if (Math.abs(v) > peak) peak = Math.abs(v);
  }
  for (let i = 0; i < len; i++) d[i] *= 0.95 / peak;
  return buf;
}

const lerpBy = (v, k) => (Array.isArray(v) ? v[0] + (v[1] - v[0]) * k : v);

/**
 * Create the music system.
 * @param {object} eng engine
 * @returns {{ set: Function, tick: Function, mute: Function, key: Function, info: Function, solo: Function, nodeCount: Function }}
 */
export function createMusic(eng) {
  let n = null;
  let nodeCount = 0;
  let connected = false;
  let song = songFor('menu');
  let rng = mulberry32(1);
  let motifs = null;
  let state = 'off';
  let barState = 'off';
  let paused = false;
  let intensity = 0.6;
  let playing = false;
  let nextTime = 0;
  let step = 0;
  let bar = 0;
  let plan = null;
  let stepDur = 0.125;
  let swap = null;
  let soloLayer = null;
  let offAt = -1;
  // Music volume 0 (R2-AUDIO-05): the graph is off the bus and nothing is scheduled; song and state are kept.
  let muted = false;
  let patched = null;
  let kickBuf = null;
  const kickCache = new Map();
  const kicks = [];
  const envs = [];
  const autos = [];

  function build() {
    const before = eng.stats.persistent;
    const t = eng.ctx.currentTime;
    const out = eng.gain(0);
    const tone = eng.filter('lowpass', 8000, 0.5);
    tone.connect(out);
    const L = {};
    for (const k of LAYERS) {
      L[k] = eng.gain(0);
      L[k].connect(tone);
    }
    // Tempo-synced ping-pong delay for arp and lead.
    const dIn = eng.gain(1);
    const dL = eng.delay(1.2, 0.3);
    const dR = eng.delay(1.2, 0.3);
    const dLP = eng.filter('lowpass', 2800, 0.5);
    const fbA = eng.gain(0.35);
    const fbB = eng.gain(0.35);
    const pL = eng.pan(-0.7);
    const pR = eng.pan(0.7);
    const ret = eng.gain(0.5);
    dIn.connect(dLP);
    dLP.connect(dL);
    dL.connect(pL);
    dL.connect(fbA);
    fbA.connect(dR);
    dR.connect(pR);
    dR.connect(fbB);
    fbB.connect(dLP);
    pL.connect(ret);
    pR.connect(ret);
    ret.connect(tone);

    // Drums: kicks are one-shots (see kick()); one shared noise loop gated for snare and hats, one triangle for
    // the snare body.
    const noise = eng.loop('white');
    const sBP = eng.filter('bandpass', 1900, 0.8);
    const sEnv = eng.gain(0);
    const sOsc = eng.osc('triangle', 200);
    const sTone = eng.gain(0);
    noise.connect(sBP);
    sBP.connect(sEnv);
    sEnv.connect(L.drums);
    sOsc.connect(sTone);
    sTone.connect(L.drums);
    const hHP = eng.filter('highpass', 8500, 0.7);
    const hEnv = eng.gain(0);
    const hPan = eng.pan(0.2);
    noise.connect(hHP);
    hHP.connect(hEnv);
    hEnv.connect(hPan);
    hPan.connect(L.drums);

    // Bass: filtered oscillator plus a sine at the same pitch for weight.
    const bOsc = eng.osc('sawtooth', 73);
    const bSub = eng.osc('sine', 73);
    const bSubG = eng.gain(0.5);
    const bLP = eng.filter('lowpass', 500, 3);
    const bEnv = eng.gain(0);
    bOsc.connect(bLP);
    bLP.connect(bEnv);
    bSub.connect(bSubG);
    bSubG.connect(bEnv);
    bEnv.connect(L.bass);

    // Pad: three notes, each a detuned pair split left and right.
    const padL = eng.gain(0.33);
    const padR = eng.gain(0.33);
    const ppL = eng.pan(-0.6);
    const ppR = eng.pan(0.6);
    const pLP = eng.filter('lowpass', 1500, 0.8);
    const pEnv = eng.gain(0);
    const pOsc = [];
    for (let i = 0; i < 3; i++) {
      const a = eng.osc('sawtooth', 220);
      const b = eng.osc('sawtooth', 220);
      a.connect(padL);
      b.connect(padR);
      pOsc.push(a, b);
    }
    padL.connect(ppL);
    padR.connect(ppR);
    ppL.connect(pLP);
    ppR.connect(pLP);
    pLP.connect(pEnv);
    pEnv.connect(L.pad);

    // Arp: one FM pair (index 0 for plain waveforms), low-pass, pluck envelope.
    const aOsc = eng.osc('square', 440);
    const aMod = eng.osc('sine', 880);
    const aIdx = eng.gain(0);
    const aLP = eng.filter('lowpass', 3500, 1);
    const aEnv = eng.gain(0);
    const aPan = eng.pan(-0.3);
    const aSend = eng.gain(0.3);
    aMod.connect(aIdx);
    aIdx.connect(aOsc.frequency);
    aOsc.connect(aLP);
    aLP.connect(aEnv);
    aEnv.connect(aPan);
    aPan.connect(L.arp);
    L.arp.connect(aSend);
    aSend.connect(dIn);

    // Lead: detuned pair with vibrato.
    const lO1 = eng.osc('sawtooth', 440);
    const lO2 = eng.osc('sawtooth', 440);
    const lMix = eng.gain(0.5);
    const lLP = eng.filter('lowpass', 2800, 1.2);
    const lEnv = eng.gain(0);
    const lPan = eng.pan(0.25);
    const lSend = eng.gain(0.3);
    const vib = eng.osc('sine', 5.5);
    const vibG = eng.gain(8);
    lO1.connect(lMix);
    lO2.connect(lMix);
    lMix.connect(lLP);
    lLP.connect(lEnv);
    lEnv.connect(lPan);
    lPan.connect(L.lead);
    L.lead.connect(lSend);
    lSend.connect(dIn);
    vib.connect(vibG);
    vibG.connect(lO1.detune);
    vibG.connect(lO2.detune);

    // Everything that is not a gain runs at k-rate (see engine.krate); the arp carrier goes back to a-rate in
    // applyPatch() for the patches that use audio-rate FM.
    eng.krate(tone.frequency, dL.delayTime, dR.delayTime, dLP.frequency, pL.pan, pR.pan, sOsc.frequency, sBP.frequency, sBP.Q,
      hHP.frequency, hPan.pan, bOsc.frequency, bSub.frequency, bLP.frequency, bLP.Q, ppL.pan, ppR.pan, pLP.frequency, pLP.Q,
      aOsc.frequency, aMod.frequency, aLP.frequency, aLP.Q, aPan.pan, lO1.frequency, lO2.frequency, lO1.detune, lO2.detune,
      lLP.frequency, lLP.Q, lPan.pan, vib.frequency);
    for (const o of pOsc) eng.krate(o.frequency, o.detune);
    for (const s of [noise, sOsc, bOsc, bSub, aOsc, aMod, lO1, lO2, vib].concat(pOsc)) s.start(t);
    n = {
      out, tone, L, dL, dR, dLP, fbA, fbB, ret, sBP, sEnv, sOsc, sTone, hHP, hEnv, bOsc, bSub, bSubG, bLP, bEnv,
      padL, padR, pLP, pEnv, pOsc, aOsc, aMod, aIdx, aLP, aEnv, aPan, aSend, lO1, lO2, lLP, lEnv, lPan, lSend, vib, vibG,
    };
    envs.push(sEnv.gain, sTone.gain, hEnv.gain, bEnv.gain, pEnv.gain, aEnv.gain, lEnv.gain, aIdx.gain);
    autos.push(sOsc.frequency, bOsc.frequency, bSub.frequency, bLP.frequency, aOsc.frequency, aMod.frequency,
      aLP.frequency, lO1.frequency, lO2.frequency, lLP.frequency);
    for (const o of pOsc) autos.push(o.frequency);
    nodeCount = eng.stats.persistent - before;
  }

  /** Set everything that is not a note: waveforms, static filter values, pans, delay. Music is silent when called. */
  function applyPatch(t) {
    const p = song.patch;
    n.bOsc.type = p.bass.type;
    n.bSubG.gain.setValueAtTime(p.bass.sub, t);
    n.bLP.Q.setValueAtTime(p.bass.q, t);
    for (let i = 0; i < n.pOsc.length; i++) {
      n.pOsc[i].type = p.pad.type;
      n.pOsc[i].detune.setValueAtTime(i % 2 ? p.pad.detune : -p.pad.detune, t);
    }
    n.pLP.frequency.setValueAtTime(p.pad.cutoff, t);
    n.pLP.Q.setValueAtTime(p.pad.q, t);
    n.aOsc.type = p.arp.type;
    try {
      n.aOsc.frequency.automationRate = p.arp.fmIndex > 0 ? 'a-rate' : 'k-rate';
    } catch (err) {
      // old browser: stays a-rate
    }
    n.aLP.Q.setValueAtTime(p.arp.q, t);
    n.aPan.pan.setValueAtTime(p.arp.pan, t);
    n.aSend.gain.setValueAtTime(p.arp.send, t);
    n.lO1.type = p.lead.type;
    n.lO2.type = p.lead.type;
    n.lO1.detune.setValueAtTime(-p.lead.detune, t);
    n.lO2.detune.setValueAtTime(p.lead.detune, t);
    n.lLP.Q.setValueAtTime(p.lead.q, t);
    n.lPan.pan.setValueAtTime(p.lead.pan, t);
    n.lSend.gain.setValueAtTime(p.lead.send, t);
    n.vib.frequency.setValueAtTime(p.lead.vibRate, t);
    n.vibG.gain.setValueAtTime(p.lead.vibDepth, t);
    n.sBP.frequency.setValueAtTime(p.drums.snare[1], t);
    n.sBP.Q.setValueAtTime(p.drums.snare[2], t);
    n.hHP.frequency.setValueAtTime(p.drums.hat[0], t);
    n.dLP.frequency.setValueAtTime(p.delay.tone, t);
    n.fbA.gain.setValueAtTime(p.delay.fb, t);
    n.fbB.gain.setValueAtTime(p.delay.fb, t);
    n.ret.gain.setValueAtTime(p.delay.level, t);
    const sd = 60 / song.bpm / 4;
    n.dL.delayTime.setValueAtTime(clamp(sd * p.delay.steps, 0.02, 1.1), t);
    n.dR.delayTime.setValueAtTime(clamp(sd * p.delay.steps, 0.02, 1.1), t);
    const kk = p.drums.kick;
    const key = kk.join(',');
    if (!kickCache.has(key)) kickCache.set(key, renderKick(eng.ctx, kk));
    kickBuf = kickCache.get(key);
    rng = mulberry32(hash32('song:' + song.id));
    motifs = { A: makeMotif(rng, p.lead.pool), B: makeMotif(rng, p.lead.pool), C: makeMotif(rng, p.lead.pool, true) };
    eng.musicKey = { root: song.root, penta: song.penta, id: song.id };
    patched = song;
  }

  /** Cancel everything scheduled from `t` on and let every envelope fall to zero (hard cuts only). */
  function flush(t) {
    for (let i = 0; i < envs.length; i++) {
      envs[i].cancelScheduledValues(t);
      envs[i].setTargetAtTime(0, t, 0.012);
    }
    for (let i = 0; i < autos.length; i++) autos[i].cancelScheduledValues(t);
    for (let i = 0; i < kicks.length; i++) {
      const k = kicks[i];
      if (k.end < t) continue;
      k.g.gain.setTargetAtTime(0, t, 0.012);
      try {
        k.src.stop(Math.max(t, k.start) + 0.08);
      } catch (err) {
        // already stopped
      }
      k.end = Math.max(t, k.start) + 0.1;
    }
  }

  /** Detach the kick one-shots that have finished. */
  function pruneKicks(now) {
    for (let i = kicks.length - 1; i >= 0; i--) {
      if (kicks[i].end < now) {
        kicks[i].g.disconnect();
        kicks.splice(i, 1);
        eng.stats.shotNodes -= 2;
      }
    }
  }

  function mixNow(t, tau) {
    if (!n) return;
    const mix = STATE_MIX[state];
    const live = state !== 'off' && mix;
    for (let i = 0; i < LAYERS.length; i++) {
      const k = LAYERS[i];
      let g = live ? lerpBy(mix.lay[i], intensity) * TRIM[k] * (song.mix || ONE)[k] : 0;
      if (soloLayer && soloLayer !== k) g = 0;
      n.L[k].gain.setTargetAtTime(g, t, tau);
    }
    const cut = live ? lerpBy(mix.tone, intensity) : 8000;
    n.tone.frequency.setTargetAtTime(paused ? 450 : cut, t, paused ? 0.12 : tau);
    n.out.gain.setTargetAtTime(live ? mix.out * (paused ? 0.45 : 1) : 0, t, live ? tau : 0.25);
  }

  function startAt(t) {
    nextTime = t;
    step = 0;
    bar = 0;
    plan = null;
    playing = true;
  }

  /**
   * Change song, state or intensity. Any subset of the keys may be given.
   * @param {{ venueId?: string, state?: string, intensity?: number, hard?: boolean }} o
   *   state: 'menu' | 'grid' | 'racing' | 'final' | 'results' | 'paused' | 'off'
   */
  function set(o) {
    if (typeof o.intensity === 'number' && isFinite(o.intensity)) intensity = clamp(o.intensity, 0, 1);
    let nextState = state;
    if (o.state === 'paused') paused = true;
    else if (o.state !== undefined) {
      paused = false;
      if (o.state === 'off' || STATE_MIX[o.state]) nextState = o.state;
    }
    const nextSong = o.venueId !== undefined ? songFor(o.venueId) : song;
    if (!eng.ready) {
      song = nextSong;
      state = nextState;
      return;
    }
    const now = eng.ctx.currentTime;
    const wasOff = state === 'off';
    const songChanged = nextSong !== song || !n;
    state = nextState;
    if (state === 'off') {
      song = nextSong;
      if (n) {
        mixNow(now, 0.2);
        if (playing) flush(now + 0.6);
        offAt = now + 1.5;
      }
      playing = false;
      swap = null;
      return;
    }
    if (muted) {
      // Music volume 0: remember the song and the state, start nothing; mute(false) picks them up.
      song = nextSong;
      return;
    }
    offAt = -1;
    if (!n) build();
    if (!connected) {
      n.out.connect(eng.musicIn);
      connected = true;
    }
    if (songChanged) {
      song = nextSong;
      if (swap) return; // already fading the old song out: the pending swap picks the new one up
      if (wasOff || !playing) {
        // Nothing is sounding: patch at once and start on the next tick.
        applyPatch(now);
        barState = state;
        startAt(now + 0.05);
        mixNow(now, 0.08);
      } else {
        // Fade the old song out, patch while silent, start the new one.
        flush(now);
        n.out.gain.setTargetAtTime(0, now, 0.07);
        swap = { at: now + 0.35 };
        playing = false;
      }
      return;
    }
    if (swap) return;
    if (!playing) {
      barState = state;
      startAt(now + 0.05);
      mixNow(now, 0.15);
      return;
    }
    if (o.hard) {
      flush(now);
      barState = state;
      startAt(now + 0.03);
      mixNow(now, 0.05);
      return;
    }
    mixNow(now, 0.3);
  }

  // ---- bar planning ------------------------------------------------------------------------------------------------
  function planBar() {
    const st = barState;
    const p = song.patch;
    const phrase = song.prog[Math.floor(bar / 4) % song.prog.length];
    const chord = phrase[bar % 4];
    const chordSemis = semis(song.scale, chord);
    const hiHat = intensity >= 0.6;
    const d = DRUMS[p.drums.style][st];
    let s = d.s;
    if (bar % 4 === 3 && (st === 'racing' || st === 'final')) s = s.slice(0, 12) + rng.pick(FILLS);
    const pl = { st, chord, k: d.k, s, h: hiHat && d.hi ? d.hi : d.h, o: d.o || null, bass: [], arp: [], lead: [], pad: [] };

    // Bass: letters to notes, each lasting to the next letter times the gate. The chord root is folded into
    // C2..B2 (65-123 Hz), so the octave jump tops out at B3 and the line stays a bass line in every key.
    const [bp, gate] = BASS[p.bass.style][st];
    const bassRoot = fold(song.root + chordSemis, 36, 47);
    for (let i = 0; i < 16; i++) {
      if (bp[i] === '.') continue;
      let j = i + 1;
      while (j < 16 && bp[j] === '.') j++;
      pl.bass.push({ step: i, len: (j - i) * gate, midi: bassRoot + semis(song.scale, chord + BASS_STEP[bp[i]]) - chordSemis });
    }
    // Pad: the triad folded into one octave above `lo`.
    for (let i = 0; i < 3; i++) pl.pad.push(fold(song.root + semis(song.scale, chord + 2 * i), p.pad.lo, p.pad.lo + 11));
    // Arp.
    const mask = st === 'racing' ? p.arp.mask : ARP_MASK[st];
    const order = ARP_ORDER[p.arp.order];
    const base = fold(song.root + chordSemis, p.arp.lo, p.arp.lo + 11);
    const lift = st === 'final' && bar % 2 === 1 ? 12 : st === 'grid' || st === 'menu' ? -12 : 0;
    for (let i = 0; i < 16; i++) {
      if (mask[i] !== 'x') continue;
      const rung = ARP_LADDER[order[i]];
      // Nothing above E7 (2.6 kHz): higher plucks are all edge on a phone speaker.
      let midi = base + semis(song.scale, chord + rung) - chordSemis + lift;
      while (midi > 100) midi -= 12;
      pl.arp.push({ step: i, midi, vel: i % 4 === 0 ? 1 : 0.72 });
    }
    // Lead: motif A B A C over the phrase; the menu leaves every other bar empty, the grid has none.
    const leadOn = st === 'racing' || st === 'final' || st === 'results' || (st === 'menu' && bar % 2 === 1);
    if (leadOn) {
      const m = motifs[['A', 'B', 'A', 'C'][bar % 4]];
      for (let i = 0; i < m.length; i++) {
        pl.lead.push({ step: m[i].step, len: m[i].len, midi: fold(song.root + semis(song.scale, chord + m[i].deg) + 24, p.lead.lo, p.lead.hi) });
      }
    }
    return pl;
  }

  function beginBar() {
    barState = state;
    stepDur = 60 / (song.bpm * STATE_MIX[barState].tempo) / 4;
    // Variation: a new answering motif every 8 bars, a new ending every 16.
    if (bar > 0 && bar % 8 === 0) motifs.B = makeMotif(rng, song.patch.lead.pool);
    if (bar > 0 && bar % 16 === 0) motifs.C = makeMotif(rng, song.patch.lead.pool, true);
    plan = planBar();
  }

  // ---- voices ------------------------------------------------------------------------------------------------------
  function kick(t, vel) {
    const src = eng.ctx.createBufferSource();
    const g = eng.ctx.createGain();
    src.buffer = kickBuf;
    g.gain.value = vel;
    src.connect(g);
    g.connect(n.L.drums);
    src.start(t);
    kicks.push({ src, g, start: t, end: t + kickBuf.duration + 0.03 });
    const st = eng.stats;
    st.shotNodes += 2;
    if (st.persistent + st.shotNodes > st.peakNodes) st.peakNodes = st.persistent + st.shotNodes;
  }
  function snare(t, vel) {
    const s = song.patch.drums.snare;
    n.sOsc.frequency.setValueAtTime(s[0] * 1.5, t);
    n.sOsc.frequency.exponentialRampToValueAtTime(s[0], t + 0.03);
    n.sEnv.gain.setTargetAtTime(vel * SNARE_GAIN, t, 0.001);
    n.sEnv.gain.setTargetAtTime(0, t + 0.006, s[3] / 4.6);
    n.sTone.gain.setTargetAtTime(vel * 0.45, t, 0.001);
    n.sTone.gain.setTargetAtTime(0, t + 0.006, 0.02);
  }
  function hat(t, vel, open) {
    const h = song.patch.drums.hat;
    n.hEnv.gain.setTargetAtTime(vel * HAT_GAIN, t, 0.0008);
    n.hEnv.gain.setTargetAtTime(0, t + 0.004, (open ? 0.2 : h[1] * 2.3) / 4.6);
  }
  function bassNote(t, midi, len) {
    const p = song.patch.bass;
    const f = mtof(midi);
    n.bOsc.frequency.setTargetAtTime(f, t, 0.004);
    n.bSub.frequency.setTargetAtTime(f, t, 0.004);
    n.bLP.frequency.setTargetAtTime(p.cutoff + p.env, t, 0.003);
    n.bLP.frequency.setTargetAtTime(p.cutoff, t + 0.012, p.decay);
    n.bEnv.gain.setTargetAtTime(1, t, 0.004);
    n.bEnv.gain.setTargetAtTime(0.7, t + 0.02, 0.06);
    n.bEnv.gain.setTargetAtTime(0, t + len, 0.018);
  }
  function padChord(t, notes) {
    for (let i = 0; i < 3; i++) {
      const f = mtof(notes[i]);
      n.pOsc[i * 2].frequency.setTargetAtTime(f, t, 0.02);
      n.pOsc[i * 2 + 1].frequency.setTargetAtTime(f, t, 0.02);
    }
  }
  function padGate(i, t, sd) {
    const gate = song.patch.pad.gate;
    if (gate === 'pump') {
      if (i % 4 === 0) {
        n.pEnv.gain.setTargetAtTime(0.2, t, 0.004);
        n.pEnv.gain.setTargetAtTime(1, t + 0.02, 0.1);
      }
    } else if (gate === 'stab' && plan.st !== 'menu' && plan.st !== 'results') {
      if (PAD_STAB[i] === 'x') {
        n.pEnv.gain.setTargetAtTime(1, t, 0.004);
        n.pEnv.gain.setTargetAtTime(0, t + sd * 0.8, 0.03);
      }
    } else {
      // Held chord, breathing out before the next one. A stab patch is trimmed for its short gates (songs.js `mix`),
      // so when it is held instead (menu, results) it plays at 0.55.
      const hold = gate === 'stab' ? 0.55 : 1;
      if (i === 0) n.pEnv.gain.setTargetAtTime(hold, t, 0.12);
      else if (i === 14) n.pEnv.gain.setTargetAtTime(0.55 * hold, t, 0.08);
    }
  }
  function arpNote(t, midi, vel) {
    const p = song.patch.arp;
    const f = mtof(midi);
    n.aOsc.frequency.setValueAtTime(f, t);
    n.aMod.frequency.setValueAtTime(f * p.fmRatio, t);
    if (p.fmIndex > 0) {
      n.aIdx.gain.setTargetAtTime(f * p.fmIndex * vel, t, 0.001);
      n.aIdx.gain.setTargetAtTime(f * p.fmIndex * 0.1, t + 0.004, p.decay * 0.3);
    }
    n.aLP.frequency.setTargetAtTime(Math.min(p.cutoff * 2, 12000), t, 0.002);
    n.aLP.frequency.setTargetAtTime(p.cutoff * 0.5, t + 0.006, p.decay * 0.5);
    n.aEnv.gain.setTargetAtTime(vel, t, 0.002);
    n.aEnv.gain.setTargetAtTime(0, t + 0.008, p.decay / 3);
  }
  function leadNote(t, midi, len) {
    const p = song.patch.lead;
    const f = mtof(midi);
    n.lO1.frequency.setTargetAtTime(f, t, p.glide);
    n.lO2.frequency.setTargetAtTime(f, t, p.glide);
    n.lLP.frequency.setTargetAtTime(p.cutoff * 1.4, t, 0.01);
    n.lLP.frequency.setTargetAtTime(p.cutoff, t + 0.05, 0.15);
    n.lEnv.gain.setTargetAtTime(1, t, p.attack);
    n.lEnv.gain.setTargetAtTime(0.75, t + p.attack * 3, 0.1);
    n.lEnv.gain.setTargetAtTime(0, t + len, 0.05);
  }

  function scheduleStep(i, t0) {
    const sd = stepDur;
    const t = t0 + (i % 2 === 1 ? song.swing * sd : 0);
    const pl = plan;
    if (pl.k[i] !== '.') kick(t, Number(pl.k[i]) / 9);
    if (pl.s[i] !== '.') snare(t, Number(pl.s[i]) / 9);
    if (pl.o && pl.o[i] !== '.') hat(t, Number(pl.o[i]) / 9, true);
    else if (pl.h[i] !== '.') hat(t, Number(pl.h[i]) / 9, false);
    if (i === 0) padChord(t, pl.pad);
    padGate(i, t, sd);
    for (let k = 0; k < pl.bass.length; k++) if (pl.bass[k].step === i) bassNote(t, pl.bass[k].midi, pl.bass[k].len * sd);
    for (let k = 0; k < pl.arp.length; k++) if (pl.arp[k].step === i) arpNote(t, pl.arp[k].midi, pl.arp[k].vel);
    for (let k = 0; k < pl.lead.length; k++) if (pl.lead[k].step === i) leadNote(t, pl.lead[k].midi, pl.lead[k].len * sd * 0.92);
  }

  /**
   * Schedule everything that starts before `now + lookahead`. Called from the audio timer and from every frame;
   * the offline check calls it once with the whole render length.
   * @param {number} now context time
   * @param {number} [lookahead] seconds
   */
  function tick(now, lookahead = 0.2) {
    if (!eng.ready || !n) return;
    pruneKicks(now);
    if (swap && now >= swap.at) {
      swap = null;
      applyPatch(now);
      barState = state;
      startAt(now + 0.04);
      mixNow(now, 0.2);
    }
    if (offAt > 0 && now > offAt && connected) {
      // Silent and faded: take the whole music graph off the bus so it costs nothing.
      n.out.disconnect();
      connected = false;
      offAt = -1;
    }
    if (!playing || muted) return;
    if (nextTime < now - 0.03) {
      // Fell behind (a long main-thread stall): skip to the next bar line; never play notes late in a burst.
      nextTime = now + 0.05;
      if (step !== 0) {
        step = 0;
        bar++;
      }
      plan = null;
    }
    while (nextTime < now + lookahead) {
      if (step === 0 || !plan) beginBar();
      scheduleStep(step, nextTime);
      nextTime += stepDur;
      step++;
      if (step === 16) {
        step = 0;
        bar++;
      }
    }
  }

  /**
   * Music volume 0 is music off (R2-AUDIO-05): fade, cancel what is scheduled and take the graph off the bus, so a
   * silent bus costs nothing, as `off` already does; the song and state stay chosen. Unmuting reconnects and starts
   * the current song and state again on a fresh bar.
   * @param {boolean} on
   */
  function mute(on) {
    on = !!on;
    if (on === muted) return;
    muted = on;
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    if (muted) {
      if (!n) return;
      swap = null;
      if (playing) flush(now);
      playing = false;
      n.out.gain.cancelScheduledValues(now);
      n.out.gain.setTargetAtTime(0, now, 0.03);
      if (connected) offAt = now + 0.3;
      return;
    }
    if (state === 'off') return;
    if (!n) build();
    offAt = -1;
    if (patched !== song) applyPatch(now);
    if (!connected) {
      n.out.connect(eng.musicIn);
      connected = true;
    }
    barState = state;
    startAt(now + 0.05);
    mixNow(now, 0.15);
  }

  /**
   * Hear one layer alone (automated check / preview page). Pass null to restore the mix.
   * @param {string|null} layer one of LAYERS
   */
  function solo(layer) {
    soloLayer = layer;
    if (eng.ready && n) mixNow(eng.ctx.currentTime, 0.05);
  }

  return {
    set,
    tick,
    mute,
    solo,
    /** Tonic (MIDI, bass octave), pentatonic set and id of the current song. */
    key: () => ({ root: song.root, penta: song.penta, id: song.id }),
    info: () => ({ song: song.id, state, barState, paused, intensity, playing, bar, step, bpm: song.bpm, connected, muted }),
    /** The bar being scheduled: patterns and notes (tests read it to check every pitch against the scale). */
    plan: () => plan,
    nodeCount: () => nodeCount,
  };
}
