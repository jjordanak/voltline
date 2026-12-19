// Voltline audio — venue ambience: a quiet two-band noise bed that drifts, an optional hum, and sparse "spots"
// (a clock, distant cabinets, a far horn, crickets, drips, a crowd horn). It also owns the character of the shared
// echo send, so a crash in the ice cave rings and one on the workbench does not.
//
// The bed is 11 persistent nodes; spots are ordinary low-priority one-shots. Everything sits 30 dB or more under
// the cars: it is there to be missed when it is gone, not to be noticed.

import { mulberry32, hash32 } from '../core/prng.js';
import { clamp, mtof, noiseRms } from './engine.js';

/**
 * Per-venue ambience. `bed`: two bands of pink noise [centre Hz, Q, RMS level, drift 0..1]; `hum`: [type, Hz,
 * gain]; `spots`: recipe name; `crowd`: how strongly the bed swells on `cheer()`; `space`: the echo send.
 */
export const AMBIENCE = Object.freeze({
  workshop: {
    bed: [[180, 0.7, 0.012, 0.15], [2400, 0.5, 0.003, 0.2]], hum: ['triangle', 100, 0.004], spots: 'clock', crowd: 0,
    space: { time: 0.09, feedback: 0.15, tone: 2500, level: 0.3 },
  },
  arcade: {
    bed: [[300, 0.6, 0.014, 0.25], [3000, 0.6, 0.004, 0.3]], hum: ['sawtooth', 120, 0.0012], spots: 'bleeps', crowd: 0.4,
    space: { time: 0.12, feedback: 0.2, tone: 3000, level: 0.35 },
  },
  rooftop: {
    bed: [[400, 0.8, 0.02, 0.6], [1500, 1.2, 0.006, 0.7]], hum: null, spots: 'horn', crowd: 0,
    space: { time: 0.21, feedback: 0.12, tone: 1800, level: 0.25 },
  },
  canyon: {
    bed: [[300, 0.5, 0.011, 0.4], [900, 0.6, 0.003, 0.5]], hum: null, spots: 'crickets', crowd: 0,
    space: { time: 0.33, feedback: 0.38, tone: 1600, level: 0.45 },
  },
  icecave: {
    bed: [[250, 1.5, 0.014, 0.5], [1900, 6, 0.004, 0.25]], hum: null, spots: 'drips', crowd: 0,
    space: { time: 0.19, feedback: 0.5, tone: 4200, level: 0.55 },
  },
  finale: {
    bed: [[500, 0.6, 0.022, 0.35], [1400, 0.8, 0.009, 0.4]], hum: null, spots: 'crowd', crowd: 1,
    space: { time: 0.25, feedback: 0.25, tone: 2200, level: 0.35 },
  },
});

const DEFAULT_SPACE = { time: 0.11, feedback: 0.2, tone: 2500, level: 0.35 };

/**
 * Create the ambience.
 * @param {object} eng engine
 * @returns {{ set: Function, tick: Function, cheer: Function, info: Function, nodeCount: Function }}
 */
export function createAmbience(eng) {
  let n = null;
  let nodeCount = 0;
  let venue = null;
  let applied = null;
  let cfg = null;
  let level = 0;
  let connected = false;
  let offAt = -1;
  let rng = mulberry32(7);
  let nextDrift = 0;
  let nextSpot = 0;
  let spotCount = 0;

  function build() {
    const before = eng.stats.persistent;
    const t = eng.ctx.currentTime;
    const out = eng.gain(0);
    const cheerG = eng.gain(1);
    const src = eng.loop('pink');
    const bands = [];
    for (let i = 0; i < 2; i++) {
      const bp = eng.filter('bandpass', 300, 0.7);
      const g = eng.gain(0);
      const pan = eng.pan(i ? 0.35 : -0.35);
      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      pan.connect(cheerG);
      eng.krate(bp.frequency, bp.Q);
      bands.push({ bp, g });
    }
    const hum = eng.osc('triangle', 100);
    const humG = eng.gain(0);
    hum.connect(humG);
    humG.connect(out);
    cheerG.connect(out);
    eng.krate(hum.frequency);
    src.start(t);
    hum.start(t);
    n = { out, cheerG, bands, hum, humG };
    nodeCount = eng.stats.persistent - before;
  }

  function bandGain(b, k) {
    return (b[2] * k) / noiseRms('pink', 'bandpass', b[0], b[1], eng.sampleRate);
  }

  function applyVenue(t) {
    for (let i = 0; i < 2; i++) {
      const b = cfg.bed[i];
      n.bands[i].bp.frequency.setTargetAtTime(b[0], t, 0.3);
      n.bands[i].bp.Q.setTargetAtTime(b[1], t, 0.3);
      n.bands[i].g.gain.setTargetAtTime(bandGain(b, 1), t, 0.3);
    }
    if (cfg.hum) {
      n.hum.type = cfg.hum[0];
      n.hum.frequency.setTargetAtTime(cfg.hum[1], t, 0.05);
      n.humG.gain.setTargetAtTime(cfg.hum[2], t, 0.3);
    } else {
      n.humG.gain.setTargetAtTime(0, t, 0.1);
    }
  }

  /**
   * Choose the venue and how loud its ambience is.
   * @param {{ venueId?: string, level?: number }} o level 0..1 (0 fades out and unhooks the graph)
   */
  function set(o) {
    if (o.level !== undefined) level = clamp(o.level, 0, 1);
    const changed = o.venueId !== undefined && o.venueId !== venue;
    if (changed) {
      venue = o.venueId;
      cfg = AMBIENCE[venue] || null;
      rng = mulberry32(hash32('amb:' + venue));
      spotCount = 0;
    }
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    if (changed) eng.setSpace(cfg ? cfg.space : DEFAULT_SPACE);
    const on = level > 0 && cfg;
    if (!on) {
      if (n) {
        n.out.gain.setTargetAtTime(0, now, 0.15);
        if (connected && offAt < 0) offAt = now + 1.2;
      }
      return;
    }
    if (!n) build();
    if (!connected) {
      n.out.connect(eng.amb);
      connected = true;
    }
    offAt = -1;
    if (applied !== venue) {
      applied = venue;
      applyVenue(now);
      nextSpot = now + 0.6 + rng.next();
      nextDrift = now + 0.5;
    }
    n.out.gain.setTargetAtTime(level, now, 0.4);
  }

  // ---- spots -------------------------------------------------------------------------------------------------------
  const SPOTS = {
    // A wall clock, somewhere to the right: tick, tock, once a second.
    clock: (delay) => {
      const s = eng.shot('world', { priority: 0, pan: 0.4, delay });
      if (s) s.noise({ f: spotCount % 2 ? 2600 : 3200, q: 4, level: 0.01, a: 0.001, d: 0.02 }).commit();
      return 1;
    },
    // Other cabinets across the hall: one to three square blips from the key, far away.
    bleeps: (delay) => {
      const s = eng.shot('world', { priority: 0, pan: rng.next() * 1.4 - 0.7, send: 0.4, delay });
      if (s) {
        const key = eng.musicKey || { root: 45, penta: [0, 3, 5, 7, 10] };
        const count = 1 + rng.int(3);
        for (let i = 0; i < count; i++) {
          const f = mtof(72 + ((key.root % 12) + key.penta[rng.int(5)]) % 12 + 12 * rng.int(2));
          s.tone({ type: 'square', f, at: i * 0.09, a: 0.003, h: 0.03, d: 0.06, peak: 0.016, lp: { f: 2600 } });
        }
        s.commit();
      }
      return 0.5 + rng.next() * 2.3;
    },
    // A car horn thirty floors down.
    horn: (delay) => {
      const s = eng.shot('world', { priority: 0, pan: rng.next() * 1.2 - 0.6, send: 0.5, delay });
      if (s) {
        s.tone({ type: 'sawtooth', f: 311, a: 0.05, h: 0.3, d: 0.35, peak: 0.014, lp: { f: 900 } })
          .tone({ type: 'sawtooth', f: 392, a: 0.05, h: 0.3, d: 0.35, peak: 0.012, lp: { f: 900 } })
          .commit();
      }
      return 14 + rng.next() * 16;
    },
    // Two crickets, left and right, three pulses each.
    crickets: (delay) => {
      const left = rng.chance(0.5);
      const s = eng.shot('world', { priority: 0, pan: left ? -0.6 : 0.5, delay });
      if (s) {
        const f = left ? 4200 : 4750;
        for (let i = 0; i < 3; i++) s.tone({ f, at: i * 0.028, a: 0.004, d: 0.014, peak: 0.013 });
        s.commit();
      }
      return 0.35 + rng.next() * 0.55;
    },
    // Meltwater: a short rising plink with a long echo; every so often the ice shifts.
    drips: (delay) => {
      const crack = spotCount % 9 === 8;
      const s = eng.shot('world', { priority: 0, pan: rng.next() * 1.4 - 0.7, send: 0.6, delay });
      if (s) {
        if (crack) s.noise({ f: 500, q: 2, level: 0.03, a: 0.002, d: 0.3 });
        else {
          const f = 1100 + rng.next() * 1200;
          s.tone({ f, f1: f * 1.5, sweep: 0.03, a: 0.002, d: 0.09, peak: 0.028 });
        }
        s.commit();
      }
      return 0.7 + rng.next() * 2.5;
    },
    // Someone in the stands with an air horn.
    crowd: (delay) => {
      const s = eng.shot('world', { priority: 0, pan: rng.next() * 1.6 - 0.8, send: 0.4, delay });
      if (s) {
        s.tone({ type: 'sawtooth', f: 440, a: 0.02, h: 0.28, d: 0.2, peak: 0.016, lp: { f: 1500 } })
          .tone({ type: 'sawtooth', f: 554, a: 0.02, h: 0.28, d: 0.2, peak: 0.013, lp: { f: 1500 } })
          .commit();
      }
      return 9 + rng.next() * 11;
    },
  };

  /**
   * Drift the bed and schedule spots. Called from the audio timer and every frame.
   * @param {number} now context time
   * @param {number} [lookahead] seconds
   */
  function tick(now, lookahead = 0.25) {
    if (!eng.ready || !n) return;
    if (offAt > 0 && now > offAt && connected) {
      n.out.disconnect();
      connected = false;
      offAt = -1;
    }
    if (!connected || !cfg || level <= 0) return;
    while (nextDrift < now + lookahead) {
      const t = Math.max(nextDrift, now);
      for (let i = 0; i < 2; i++) {
        const b = cfg.bed[i];
        const k = 1 + b[3] * (rng.next() * 2 - 1);
        n.bands[i].g.gain.setTargetAtTime(bandGain(b, k), t, 0.6);
        n.bands[i].bp.frequency.setTargetAtTime(b[0] * (1 + 0.4 * b[3] * (rng.next() * 2 - 1)), t, 0.6);
      }
      nextDrift = t + 0.6 + rng.next();
    }
    let guard = 0;
    while (nextSpot < now + lookahead && guard++ < 8) {
      const t = Math.max(nextSpot, now);
      const gap = SPOTS[cfg.spots](t - now);
      spotCount++;
      nextSpot = t + gap;
    }
  }

  /**
   * Crowd reaction (overtake, finish). Only venues with a crowd respond.
   * @param {number} amount 0..1
   */
  function cheer(amount) {
    if (!eng.ready || !n || !cfg || !cfg.crowd || !connected) return;
    const now = eng.ctx.currentTime;
    const g = n.cheerG.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(1 + 2.5 * clamp(amount, 0, 1) * cfg.crowd, now, 0.12);
    g.setTargetAtTime(1, now + 0.5, 0.8);
  }

  return {
    set,
    tick,
    cheer,
    info: () => ({ venue, level, connected, spots: spotCount }),
    nodeCount: () => nodeCount,
  };
}
