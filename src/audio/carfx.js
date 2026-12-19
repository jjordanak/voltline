// Voltline audio — the listener's continuous car sounds: edge squeal, tyre scrub, guide sparks, wind, draft
// buffeting, the boost jet, the charge-strip hum and the scrape of a sustained same-lane push. One persistent set per
// listener (two in Versus), all fed from three shared looping noise sources, all driven by time-constant glides from
// the snapshot. No nodes are created while racing.
//
// What the player should learn to hear (01 §3.1): nothing below ρ 0.85; a rising "shh" of scrub as the edge is
// entered; a wavering tone joining it from about a fifth of the way in, climbing from 760 Hz at the start of the
// band to 1,180 Hz at the limit; past the limit the tone jumps in level, climbs towards 1,600 Hz and its pitch
// starts to shake, with a crackle of sparks on top. Over a crest (load < 1) all of it thins out. Measured at
// 30 m/s (tools/audio-check.html): -38 dB RMS at a quarter of the band, -32 at half, -25 at the limit (level with
// the motor), -21 at ρ 1.5; the tone is within 1 % of the mapped pitch in the band.

import { clamp, noiseRms } from './engine.js';
import { V_REF } from './motor.js';

/**
 * RMS of the shared white noise (stored at 0.25) after the 30 Hz jitter low-pass. A Web Audio low-pass takes its Q
 * in dB, so the noise bandwidth is (π / 2) · f · 10^(Q / 20).
 */
const jitterRms = (sampleRate) => 0.25 * Math.sqrt(((Math.PI / 2) * 30 * Math.pow(10, 0.5 / 20)) / (sampleRate / 2));

/** RMS of the contact-scrape loop at full level (a sustained push, R2-AUDIO-07): a little under the push one-shot. */
const SCRAPE_RMS = 0.03;

const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * The squeal mapping, shared with the automated check.
 * @param {number} edge 0..1 inside the grip band (ρ 0.85 → 1.0)
 * @param {number} over 0..1 past the limit (ρ 1.0 → 1.5)
 * @returns {{ freq: number, tone: number, scrub: number, sparks: number, jitter: number }} gains before speed/load
 */
export function squealMap(edge, over) {
  return {
    freq: 760 + 420 * edge + 420 * over,
    tone: 0.13 * smooth(0.2, 1, edge) + 0.11 * over,
    scrub: 0.3 * Math.pow(edge, 0.7) + 0.12 * over,
    sparks: 0.14 * clamp(0.55 * edge * edge + 1.3 * over, 0, 1),
    jitter: 8 + 14 * edge + 70 * over,
  };
}

/**
 * Create the listener loops.
 * @param {object} eng engine
 * @returns {{ update: Function, silence: Function, nodeCount: Function }}
 */
export function createCarFx(eng) {
  const sets = [];
  let shared = null;
  let lastUpdate = -1;

  function buildShared() {
    const t = eng.ctx.currentTime;
    shared = { white: eng.loop('white'), pink: eng.loop('pink'), crackle: eng.loop('crackle') };
    shared.white.start(t);
    shared.pink.start(t);
    shared.crackle.start(t);
  }

  function buildSet() {
    const t = eng.ctx.currentTime;
    const out = eng.gain(1);
    // Squeal: a saw whose pitch is shaken by slow noise, through a band-pass that follows it.
    const sq = eng.osc('sawtooth', 800);
    const jLP = eng.filter('lowpass', 30, 0.5);
    const jG = eng.gain(800);
    const sqBP = eng.filter('bandpass', 800, 4);
    const gSq = eng.gain(0);
    shared.white.connect(jLP);
    jLP.connect(jG);
    jG.connect(sq.frequency);
    sq.connect(sqBP);
    sqBP.connect(gSq);
    gSq.connect(out);
    // Scrub: band of white noise around 2.5 kHz.
    const scBP = eng.filter('bandpass', 2400, 1.1);
    const gSc = eng.gain(0);
    shared.white.connect(scBP);
    scBP.connect(gSc);
    gSc.connect(out);
    // Sparks: the crackle loop above 3.2 kHz.
    const spHP = eng.filter('highpass', 3200, 0.7);
    const gSp = eng.gain(0);
    shared.crackle.connect(spHP);
    spHP.connect(gSp);
    gSp.connect(out);
    // Wind: pink noise, band rising with speed.
    const wBP = eng.filter('bandpass', 400, 0.7);
    const gW = eng.gain(0);
    shared.pink.connect(wBP);
    wBP.connect(gW);
    gW.connect(out);
    // Draft: a hollow band around 450 Hz (low, but inside what a phone speaker plays) with 8.5 Hz buffeting.
    const dBP = eng.filter('bandpass', 450, 3);
    const trem = eng.gain(1);
    const gD = eng.gain(0);
    const lfo = eng.osc('sine', 8.5);
    const lfoG = eng.gain(0.4);
    lfo.connect(lfoG);
    lfoG.connect(trem.gain);
    shared.pink.connect(dBP);
    dBP.connect(trem);
    trem.connect(gD);
    gD.connect(out);
    // Boost jet.
    const bBP = eng.filter('bandpass', 1400, 1.3);
    const gBo = eng.gain(0);
    shared.white.connect(bBP);
    bBP.connect(gBo);
    gBo.connect(out);
    // Charge-strip hum: the upper harmonics of a 110 Hz saw.
    const hum = eng.osc('sawtooth', 110);
    const humBP = eng.filter('bandpass', 1300, 2);
    const gH = eng.gain(0);
    hum.connect(humBP);
    humBP.connect(gH);
    gH.connect(out);
    // Contact scrape: plastic on plastic while the car pushes (or is pushed by) the car in its lane, a band of white
    // noise round 1.1 kHz, the scuff of the push one-shot made continuous; its centre rises with speed.
    const puBP = eng.filter('bandpass', 1100, 1.1);
    const gPu = eng.gain(0);
    shared.white.connect(puBP);
    puBP.connect(gPu);
    gPu.connect(out);
    eng.krate(sq.frequency, sqBP.frequency, sqBP.Q, scBP.frequency, wBP.frequency, dBP.frequency, bBP.frequency, humBP.frequency, lfo.frequency, puBP.frequency);
    sq.start(t);
    lfo.start(t);
    hum.start(t);
    return { out, sq, jG, sqBP, gSq, scBP, gSc, gSp, wBP, gW, dBP, gD, bBP, gBo, gH, puBP, gPu, boost: 0, connected: false };
  }

  /**
   * Per-frame update of one listener's loops.
   * @param {number} slot 0 or 1
   * @param {object} car the listener's snapshot car
   * @param {number} now context time
   * @param {number} dt seconds since the previous update
   * @param {number} [own] level of this listener's set: 1 alone, about 0.71 (−3 dB) each when two players share
   *   the speaker (Versus), so the pair is as loud as one player's loops
   * @param {number} [scrape] 0..1: a same-lane push is going on (index.js holds it while push events keep coming);
   *   the contact-scrape loop follows it (R2-AUDIO-07)
   */
  function update(slot, car, now, dt, own = 1, scrape = 0) {
    if (!eng.ready || slot > 1) return;
    if (!shared) buildShared();
    while (sets.length <= slot) sets.push(buildSet());
    const s = sets[slot];
    lastUpdate = now;
    if (!s.connected) {
      s.out.connect(eng.carfx);
      s.connected = true;
    }
    const g = eng.glide;
    g(s.out.gain, own, 0.05, now);
    const mode = car.mode;
    const onTrack = mode === 'RACING' || mode === 'FINISHED';
    const v = onTrack && car.v > 0 ? car.v : 0;
    const x = clamp(v / V_REF, 0, 1.3);
    const e = onTrack ? clamp(car.edge || 0, 0, 1) : 0;
    const o = onTrack ? clamp(car.over || 0, 0, 1) : 0;
    const sv = clamp(v / 22, 0, 1);
    const load = typeof car.load === 'number' ? car.load : 1;
    const thin = clamp((load - 0.2) / 0.8, 0.15, 1);
    const slick = car.onSlick ? 1 : 0;
    const slide = clamp(Math.abs(car.phi || 0) / 10, 0, 1);
    const m = squealMap(e, o);

    g(s.sq.frequency, m.freq, 0.05, now);
    g(s.sqBP.frequency, m.freq, 0.05, now);
    g(s.sqBP.Q, 3 + 4 * e, 0.08, now);
    g(s.jG.gain, m.jitter / jitterRms(eng.sampleRate), 0.08, now);
    g(s.gSq.gain, m.tone * sv * thin * (1 - 0.6 * slick), 0.045, now);
    g(s.scBP.frequency, 2200 + 900 * e + 500 * (1 - thin), 0.08, now);
    g(s.gSc.gain, (m.scrub + 0.05 * slide) * sv * thin * (1 + 0.6 * slick), 0.05, now);
    g(s.gSp.gain, m.sparks * sv + (car.onStrip && onTrack ? 0.03 : 0), 0.04, now);

    const draft = onTrack ? clamp(car.draft || 0, 0, 1) : 0;
    g(s.wBP.frequency, 250 + 1100 * x, 0.1, now);
    g(s.gW.gain, 0.36 * Math.pow(x, 1.8) * (1 - 0.5 * draft), 0.08, now);
    g(s.dBP.frequency, 380 + 160 * x, 0.1, now);
    g(s.gD.gain, 0.55 * draft * clamp(x * 2, 0, 1), 0.09, now);

    s.boost += ((car.boosting && onTrack ? 1 : 0) - s.boost) * Math.min(1, dt / 0.08);
    g(s.bBP.frequency, 1300 + 1300 * s.boost, 0.12, now);
    g(s.gBo.gain, 0.34 * s.boost, 0.05, now);
    g(s.gH.gain, car.onStrip && onTrack ? 0.25 : 0, 0.05, now);

    const pu = onTrack ? clamp(scrape || 0, 0, 1) : 0;
    g(s.puBP.frequency, 950 + 450 * clamp(v / 46, 0, 1.3), 0.1, now);
    g(s.gPu.gain, (pu * SCRAPE_RMS) / noiseRms('white', 'bandpass', 1100, 1.1, eng.sampleRate), pu > 0 ? 0.03 : 0.08, now);
  }

  /** Fade all loops to silence (race over, paused, frames stopped). */
  function silence() {
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    for (let i = 0; i < sets.length; i++) {
      const s = sets[i];
      for (const k of ['gSq', 'gSc', 'gSp', 'gW', 'gD', 'gBo', 'gH', 'gPu']) eng.glide(s[k].gain, 0, 0.06, now);
      s.boost = 0;
    }
  }

  /**
   * Housekeeping between frames: 0.8 s after the last update the loops are silent (see `silence`) and are
   * taken off the bus, which stops the browser processing them.
   * @param {number} now context time
   */
  function idle(now) {
    if (lastUpdate < 0 || now - lastUpdate < 0.8) return;
    silence();
    for (let i = 0; i < sets.length; i++) {
      if (sets[i].connected) sets[i].out.disconnect();
      sets[i].connected = false;
    }
    lastUpdate = -1;
  }

  return { update, silence, idle, nodeCount: () => (shared ? 3 + sets.length * 24 : 0) };
}
