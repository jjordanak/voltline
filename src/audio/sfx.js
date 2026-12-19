// Voltline audio — one-shot race sounds. Every recipe is a handful of `tone` / `noise` calls on a Shot (engine.js):
// each source has a linear attack from zero and an exponential decay to zero, so nothing can click. Pitched cues
// (countdown, laps, position, boost cells) are played on the current music key so they sit in the soundtrack.
//
// Two voice groups: physical sounds of the cars go to 'world' (cap 12), heads-up cues to 'ui' (cap 6).
// Options common to every recipe: `gain` (default 1), `pan` (−1..1).

import { clamp, mtof } from './engine.js';

/**
 * Create the race sound bank.
 * @param {object} eng engine
 * @returns {{ play: (name: string, o?: object) => boolean, voice: (name: string, o?: object) => object|null,
 *   has: (name: string) => boolean, names: string[],
 *   setKey: (rootMidi: number, penta: number[]) => void, hz: (deg: number, oct?: number) => number,
 *   bell: Function, buzz: Function }}
 */
export function createSfx(eng) {
  let tonic = 74;
  let penta = [0, 3, 5, 7, 10];

  /** Frequency of pentatonic degree `deg` (5 per octave, 0 = tonic in octave 5) shifted by `oct` octaves. */
  const hz = (deg, oct = 0) => mtof(tonic + penta[((deg % 5) + 5) % 5] + 12 * (Math.floor(deg / 5) + oct));
  /** FM bell: sine carrier, modulator at 3.01 × with a fast-falling index. */
  const bell = (s, f, at, peak, d) => s.tone({ f, at, a: 0.002, d, peak, fm: { ratio: 3.01, index: 1.5, index1: 0.04, d: d * 0.45 } });
  const rnd = () => eng.rng.next();
  const world = (o, prio, send) => eng.shot('world', { gain: o.gain, pan: o.pan, priority: prio, send });
  const hud = (o, prio, send) => eng.shot('ui', { gain: o.gain, pan: o.pan, priority: prio, send });
  /**
   * The refusal buzz (denied lane change, interface error): two short square buzzes falling a fourth, 440 then
   * 330 Hz, under a 2.5 kHz low-pass, so the fundamental and its harmonics sit where a phone speaker plays.
   */
  const buzz = (s) => {
    const f = [440, 330];
    for (let i = 0; i < 2; i++) s.tone({ at: i * 0.1, type: 'square', f: f[i], a: 0.003, h: 0.04, d: 0.035, peak: 0.075, lp: { f: 2500 } });
    return s;
  };

  const R = {};

  // ---- countdown and start ---------------------------------------------------------------------------------------
  R.beep = (o) => {
    if (!eng.cool('beep', 0.25)) return null;
    const s = hud(o, 3);
    if (!s) return null;
    const f = hz(0);
    return s.tone({ type: 'triangle', f, a: 0.004, h: 0.09, d: 0.14, peak: 0.24 }).tone({ f: f * 2, a: 0.004, h: 0.05, d: 0.1, peak: 0.07 });
  };
  R.go = (o) => {
    if (!eng.cool('go', 1)) return null;
    const s = hud(o, 3, 0.25);
    if (!s) return null;
    const f = hz(5);
    return s
      .tone({ type: 'triangle', f, a: 0.004, h: 0.22, d: 0.5, peak: 0.22 })
      .tone({ f: f * 1.5, a: 0.004, h: 0.18, d: 0.45, peak: 0.09 })
      .tone({ f: f * 2, a: 0.004, h: 0.1, d: 0.35, peak: 0.06 })
      .tone({ f: 120, f1: 50, sweep: 0.18, a: 0.003, d: 0.25, peak: 0.12 })
      .noise({ f: 1800, f1: 5000, q: 1, level: 0.035, a: 0.01, d: 0.38 });
  };
  R.launchPerfect = (o) => {
    if (!eng.cool('launchPerfect', 1)) return null;
    const s = hud(o, 2, 0.3);
    if (!s) return null;
    // Starts 0.1 s late: the launch is judged on the GO tick, and the run should ring after the GO cue's attack.
    const degs = [0, 2, 3, 5];
    for (let i = 0; i < 4; i++) bell(s, hz(degs[i]), 0.1 + i * 0.05, 0.13, 0.28);
    return s;
  };
  R.wheelspin = (o) => {
    const s = world(o, 2);
    if (!s) return null;
    return s
      .noise({ f: 1700, f1: 1000, q: 4, level: 0.05, a: 0.02, h: 0.22, d: 0.25 })
      .tone({ type: 'sawtooth', f: 1300, f1: 900, a: 0.02, h: 0.2, d: 0.22, peak: 0.035, lp: { f: 3000 }, vib: { rate: 27, depth: 70 } });
  };

  // ---- grip, deslot, re-slot ---------------------------------------------------------------------------------------
  R.overLimit = (o) => {
    if (!eng.cool('overLimit', 0.4)) return null;
    const s = world(o, 1);
    if (!s) return null;
    return s
      .tone({ type: 'sawtooth', f: 1700, f1: 700, sweep: 0.09, a: 0.002, d: 0.12, peak: 0.16, lp: { f: 4000 } })
      .noise({ type: 'highpass', f: 2500, level: 0.05, a: 0.001, d: 0.05 })
      .noise({ color: 'crackle', type: 'highpass', f: 3000, a: 0.001, d: 0.16, peak: 0.6 });
  };
  // The player's own car leaves the slot: guide pop, body thump with a plastic crunch on top (the part a phone
  // plays), the unloaded motor spinning down, and the shell bouncing six times at shrinking intervals.
  R.crash = (o) => {
    const s = world(o, 3, 0.25);
    if (!s) return null;
    const vf = clamp(o.vFrac === undefined ? 0.6 : o.vFrac, 0.2, 1.2);
    s.noise({ type: 'highpass', f: 1800, level: 0.13, a: 0.001, d: 0.06 })
      .tone({ f: 150, f1: 48, sweep: 0.16, a: 0.002, d: 0.22, peak: 0.3 })
      .tone({ type: 'triangle', f: 720, f1: 360, sweep: 0.1, at: 0.015, a: 0.001, d: 0.12, peak: 0.13 })
      .noise({ f: 1200, q: 1.2, level: 0.08, at: 0.015, a: 0.001, d: 0.14 })
      .tone({ type: 'sawtooth', f: 260 + 420 * vf, f1: 55, sweep: 0.85, a: 0.01, h: 0.25, d: 0.6, peak: 0.085, lp: { f: 1600, f1: 300, sweep: 0.85 } });
    const times = [0.17, 0.36, 0.52, 0.66, 0.78, 0.88];
    for (let i = 0; i < times.length; i++) {
      const k = Math.pow(0.8, i);
      s.noise({ at: times[i], f: 700 + rnd() * 1700, q: 3, level: 0.1 * k, a: 0.001, d: 0.07 });
      if (i % 2 === 0) {
        const f = 380 + rnd() * 500;
        s.tone({ at: times[i], type: 'triangle', f, f1: f * 0.7, a: 0.001, d: 0.05, peak: 0.14 * k });
      }
    }
    return s;
  };
  // Somebody else's crash, heard from a distance: the pop, a knock and a crunch over a smaller thump, three bounces.
  R.crashFar = (o) => {
    const s = world(o, 1, 0.3);
    if (!s) return null;
    s.noise({ type: 'highpass', f: 1500, level: 0.1, a: 0.001, d: 0.05 })
      .tone({ f: 140, f1: 55, sweep: 0.14, a: 0.002, d: 0.18, peak: 0.17 })
      .tone({ type: 'triangle', f: 560, f1: 340, sweep: 0.08, a: 0.001, d: 0.08, peak: 0.11 })
      .noise({ f: 1000, q: 1.2, level: 0.07, a: 0.001, d: 0.1 });
    const times = [0.18, 0.4, 0.58];
    for (let i = 0; i < 3; i++) s.noise({ at: times[i], f: 800 + rnd() * 1400, q: 3, level: 0.1 * Math.pow(0.75, i), a: 0.001, d: 0.07 });
    return s;
  };
  R.reslot = (o) => {
    const s = world(o, 2, 0.3);
    if (!s) return null;
    return s
      .tone({ f: 1500, f1: 520, sweep: 0.22, a: 0.01, h: 0.12, d: 0.12, peak: 0.1, fm: { ratio: 2.5, index: 1.2, index1: 0.3 } })
      .noise({ at: 0.22, f: 1900, q: 2, level: 0.09, a: 0.001, d: 0.035 })
      .tone({ at: 0.22, type: 'triangle', f: 300, f1: 180, a: 0.001, d: 0.06, peak: 0.2 })
      .tone({ at: 0.23, type: 'square', f: 110, a: 0.004, h: 0.05, d: 0.05, peak: 0.06, lp: { f: 900 } });
  };
  R.ghostEnd = (o) => {
    const s = hud(o, 0);
    return s && s.tone({ f: 600, f1: 900, sweep: 0.06, a: 0.004, d: 0.08, peak: 0.05 });
  };

  // ---- lanes -------------------------------------------------------------------------------------------------------
  R.laneArmed = (o) => {
    const dir = o.dir > 0 ? 1 : -1;
    const s = eng.shot('ui', { gain: o.gain, pan: dir * 0.35, priority: 1 });
    if (!s) return null;
    const f = dir > 0 ? 1650 : 1250;
    s.tone({ f, a: 0.002, d: 0.05, peak: 0.12 });
    if (o.count > 1) s.tone({ f, at: 0.07, a: 0.002, d: 0.05, peak: 0.12 });
    return s;
  };
  R.laneCancel = (o) => {
    const s = hud(o, 0);
    return s && s.tone({ f: 950, f1: 700, sweep: 0.05, a: 0.002, d: 0.06, peak: 0.065 });
  };
  // The flipper throws: a hard click, a small ping, a knock through the chassis, then the guide sliding across.
  R.laneClick = (o) => {
    const dir = o.dir > 0 ? 1 : -1;
    const s = eng.shot('world', { gain: o.gain, pan: o.pan === undefined ? dir * 0.3 : o.pan, priority: 2 });
    if (!s) return null;
    return s
      .noise({ f: 2400, q: 2, level: 0.1, a: 0.001, d: 0.028 })
      .tone({ type: 'triangle', f: 1900, f1: 1500, a: 0.001, d: 0.035, peak: 0.1 })
      .tone({ f: 220, f1: 140, a: 0.001, d: 0.06, peak: 0.22 })
      .noise({ color: 'pink', at: 0.02, f: dir > 0 ? 600 : 1500, f1: dir > 0 ? 1500 : 600, q: 1.2, level: 0.03, a: 0.03, h: 0.08, d: 0.14 });
  };
  // The guide drops into the new lane's slot: a dull knock, a woody tock and a 2.3 kHz tick.
  R.laneSeat = (o) => {
    const s = world(o, 1);
    return s && s
      .tone({ f: 180, f1: 110, a: 0.001, d: 0.05, peak: 0.13 })
      .tone({ type: 'triangle', f: 560, f1: 400, sweep: 0.04, a: 0.001, d: 0.045, peak: 0.12 })
      .noise({ f: 2300, q: 2, level: 0.06, a: 0.001, d: 0.018 })
      .noise({ type: 'highpass', f: 3000, level: 0.03, a: 0.001, d: 0.012 });
  };
  R.denied = (o) => {
    if (!eng.cool('denied', 0.2)) return null;
    const s = hud(o, 1);
    return s && buzz(s);
  };

  // ---- contact -----------------------------------------------------------------------------------------------------
  R.rub = (o) => {
    const s = world(o, 1);
    if (!s) return null;
    return s
      .noise({ f: 1700, f1: 1100, q: 2.5, level: 0.07, a: 0.004, h: 0.05, d: 0.14 })
      .noise({ color: 'crackle', type: 'highpass', f: 3000, a: 0.001, d: 0.16, peak: 0.3 });
  };
  // Same-lane hit, `intensity` 0..1 = closing speed / 12 m/s: a body thump for headphones, and for a phone speaker
  // a plastic knock (600-760 Hz), a 950 Hz band of noise and a 2 kHz clack, all scaled together.
  R.bump = (o) => {
    const i = clamp(o.intensity === undefined ? 0.5 : o.intensity, 0.15, 1);
    const k = Math.pow(i, 0.7);
    const s = world(o, 2);
    if (!s) return null;
    s.tone({ f: 140 + 70 * i, f1: 55, sweep: 0.1, a: 0.001, d: 0.12, peak: 0.24 * k })
      .tone({ type: 'triangle', f: 600 + 160 * i, f1: 420, sweep: 0.05, a: 0.001, d: 0.06, peak: 0.16 * k })
      .noise({ f: 950, q: 1.4, level: 0.13 * k, a: 0.001, d: 0.07 })
      .noise({ f: 2000, q: 1.6, level: 0.09 * k, a: 0.001, d: 0.03 })
      .noise({ type: 'highpass', f: 2600, level: 0.05 * i, a: 0.001, d: 0.03 });
    if (i > 0.5) s.noise({ color: 'crackle', type: 'highpass', f: 3000, a: 0.001, d: 0.12, peak: 0.25 * i });
    return s;
  };
  // Shoving the car ahead: a soft knock, a band of scuff around 800 Hz and a 1.6 kHz scrape. Played on first contact
  // only; while the push goes on, the listener's contact-scrape loop in carfx.js carries it (R2-AUDIO-07).
  R.push = (o) => {
    const s = world(o, 0);
    return s && s
      .noise({ f: 800, q: 1.5, level: 0.05, a: 0.003, d: 0.08 })
      .noise({ f: 1600, q: 2, level: 0.035, a: 0.003, d: 0.05 })
      .tone({ f: 130, f1: 90, a: 0.002, d: 0.07, peak: 0.09 });
  };

  // ---- draft and boost ---------------------------------------------------------------------------------------------
  R.draftIn = (o) => {
    if (!eng.cool('draftIn', 0.8)) return null;
    const s = world(o, 0);
    return s && s.noise({ color: 'pink', f: 300, f1: 750, q: 1.5, level: 0.03, a: 0.1, h: 0.05, d: 0.25 });
  };
  // Capacitor dump: a filtered sweep up over a quarter of a second, a rush of air, a kick in the chest and a zap.
  R.boostFire = (o) => {
    const s = world(o, 3, 0.15);
    if (!s) return null;
    return s
      .tone({ type: 'sawtooth', f: 190, f1: 1500, sweep: 0.26, a: 0.01, h: 0.2, d: 0.22, peak: 0.085, lp: { f: 700, f1: 6000, sweep: 0.26, q: 3 } })
      .tone({ type: 'square', f: 95, f1: 750, sweep: 0.26, a: 0.01, h: 0.2, d: 0.22, peak: 0.04, lp: { f: 700, f1: 5000, sweep: 0.26 } })
      .noise({ f: 500, f1: 3200, sweep: 0.3, q: 1.2, level: 0.07, a: 0.02, h: 0.1, d: 0.5 })
      .tone({ f: 115, f1: 52, sweep: 0.18, a: 0.003, d: 0.24, peak: 0.3 })
      .tone({ f: 2500, f1: 1300, sweep: 0.06, a: 0.002, d: 0.07, peak: 0.07, fm: { ratio: 1.5, index: 2 } });
  };
  R.boostFar = (o) => {
    const s = world(o, 0);
    if (!s) return null;
    return s
      .tone({ type: 'sawtooth', f: 220, f1: 1200, sweep: 0.25, a: 0.01, h: 0.15, d: 0.2, peak: 0.07, lp: { f: 700, f1: 3500, sweep: 0.25 } })
      .noise({ f: 500, f1: 2400, sweep: 0.3, q: 1.2, level: 0.05, a: 0.02, h: 0.1, d: 0.35 });
  };
  R.boostEnd = (o) => {
    const s = world(o, 1);
    if (!s) return null;
    return s
      .tone({ type: 'sawtooth', f: 900, f1: 240, sweep: 0.3, a: 0.01, d: 0.32, peak: 0.06, lp: { f: 2400, f1: 500, sweep: 0.3 } })
      .noise({ type: 'highpass', f: 4000, level: 0.03, a: 0.005, d: 0.25 });
  };
  // Boost asked for with an empty meter: a dry-fire click pair (2.2 and 1.6 kHz) around a dud blip and a dull thunk.
  R.boostEmpty = (o) => {
    if (!eng.cool('boostEmpty', 0.2)) return null;
    const s = hud(o, 1);
    return s && s
      .noise({ f: 2200, q: 2.5, level: 0.07, a: 0.001, d: 0.016 })
      .tone({ type: 'square', f: 480, f1: 330, sweep: 0.07, a: 0.002, d: 0.08, peak: 0.045, lp: { f: 2000 } })
      .tone({ f: 240, f1: 170, a: 0.002, d: 0.08, peak: 0.08 })
      .noise({ at: 0.055, f: 1600, q: 2.5, level: 0.045, a: 0.001, d: 0.014 });
  };
  // A boost cell fills: root, fifth, octave for cells 1, 2, 3; the third adds a grace note above.
  R.cell = (o) => {
    const n = clamp(o.cells || 1, 1, 3);
    const s = hud(o, 1, 0.2);
    if (!s) return null;
    bell(s, hz([0, 3, 5][n - 1]), 0, 0.12, 0.3);
    if (n === 3) bell(s, hz(6), 0.07, 0.1, 0.35);
    return s;
  };
  R.strip = (o) => {
    if (!eng.cool('strip', 0.5)) return null;
    const s = world(o, 1);
    if (!s) return null;
    return s
      .tone({ type: 'sawtooth', f: 200, f1: 760, sweep: 0.25, a: 0.01, h: 0.12, d: 0.15, peak: 0.07, lp: { f: 3000 } })
      .noise({ color: 'crackle', type: 'highpass', f: 2500, a: 0.005, d: 0.28, peak: 0.25 });
  };
  R.slick = (o) => {
    if (!eng.cool('slick', 0.5)) return null;
    const s = world(o, 1);
    if (!s) return null;
    return s
      .noise({ f: 3200, f1: 700, q: 1.6, level: 0.05, a: 0.005, h: 0.04, d: 0.22 })
      .tone({ f: 520, f1: 300, a: 0.01, d: 0.2, peak: 0.05, vib: { rate: 14, depth: 80 } });
  };

  // ---- timing, position, modes -------------------------------------------------------------------------------------
  R.sector = (o) => {
    const s = hud(o, 0);
    return s && s.tone({ f: 2100, a: 0.002, d: 0.03, peak: 0.04 });
  };
  R.lap = (o) => {
    if (!eng.cool('lap', 0.5)) return null;
    const s = hud(o, 2, 0.25);
    if (!s) return null;
    bell(s, hz(3), 0, 0.12, 0.3);
    bell(s, hz(5), 0.09, 0.13, 0.45);
    if (o.best) bell(s, hz(8), 0.18, 0.13, 0.6);
    return s;
  };
  // A solo run's finish (Time Attack, Edge Run, Overtake Rush, the shakedown): a three-bell chequer chime over a
  // breath of air, no fanfare; the results screen voices the medal (R1-AUDIO-04).
  R.finishLine = (o) => {
    if (!eng.cool('finishLine', 2)) return null;
    const s = hud(o, 3, 0.3);
    if (!s) return null;
    s.noise({ f: 900, f1: 3500, sweep: 0.25, q: 1.2, level: 0.035, a: 0.06, d: 0.35 });
    bell(s, hz(5), 0, 0.14, 0.45);
    bell(s, hz(7), 0.09, 0.13, 0.5);
    return bell(s, hz(10), 0.18, 0.12, 0.8);
  };
  R.finalLap = (o) => {
    if (!eng.cool('finalLap', 2)) return null;
    const s = hud(o, 3, 0.3);
    if (!s) return null;
    for (let i = 0; i < 3; i++) s.tone({ type: 'triangle', f: hz(5), at: i * 0.09, a: 0.003, h: 0.04, d: 0.05, peak: 0.16 });
    return s
      .tone({ type: 'triangle', f: hz(8), at: 0.27, a: 0.005, h: 0.25, d: 0.4, peak: 0.14, vib: { rate: 9, depth: 25 } })
      .noise({ at: 0.27, type: 'highpass', f: 6000, level: 0.012, a: 0.02, d: 0.5 });
  };
  R.positionUp = (o) => {
    if (!eng.cool('position', 0.25)) return null;
    const s = hud(o, 2, 0.2);
    if (!s) return null;
    s.tone({ type: 'triangle', f: hz(3), a: 0.003, d: 0.08, peak: 0.12 });
    return bell(s, hz(5), 0.07, 0.14, 0.22);
  };
  R.positionDown = (o) => {
    if (!eng.cool('position', 0.25)) return null;
    const s = hud(o, 2);
    if (!s) return null;
    return s
      .tone({ type: 'triangle', f: hz(3), a: 0.003, d: 0.09, peak: 0.11, lp: { f: 1800 } })
      .tone({ type: 'triangle', f: hz(1), at: 0.08, a: 0.003, d: 0.2, peak: 0.12, lp: { f: 1400 } });
  };
  // Air displaced by a car going past: a band of pink noise sweeping up, panned to the side of the pass.
  R.whoosh = (o) => {
    if (!eng.cool('whoosh', 0.3)) return null;
    const s = world(o, 1);
    return s && s.noise({ color: 'pink', f: 350, f1: 1500, sweep: 0.18, q: 1.1, level: 0.05, a: 0.1, h: 0.02, d: 0.26 });
  };
  R.elimOut = (o) => {
    if (!eng.cool('elimOut', 1)) return null;
    const s = hud(o, 3);
    if (!s) return null;
    return s
      .tone({ type: 'sawtooth', f: 420, f1: 70, sweep: 0.6, a: 0.01, h: 0.2, d: 0.5, peak: 0.12, lp: { f: 1800, f1: 250, sweep: 0.6 } })
      .tone({ type: 'square', f: 70, at: 0.5, a: 0.01, h: 0.1, d: 0.25, peak: 0.07, lp: { f: 500 } });
  };
  R.elimOther = (o) => {
    const s = hud(o, 1);
    if (!s) return null;
    return s
      .tone({ type: 'triangle', f: hz(3), a: 0.003, d: 0.1, peak: 0.07, lp: { f: 2000 } })
      .tone({ type: 'triangle', f: hz(0), at: 0.09, a: 0.003, d: 0.22, peak: 0.07, lp: { f: 1600 } });
  };
  // Edge Run corner score: one bell per corner, a scale step higher for every multiplier level.
  R.edgeScore = (o) => {
    const s = hud(o, 1, 0.2);
    if (!s) return null;
    const step = clamp(Math.round((o.M || 1) - 1), 0, 9);
    bell(s, hz(step), 0, 0.1, 0.25);
    if (o.heat > 0.8) bell(s, hz(step + 5), 0.05, 0.07, 0.3);
    return s;
  };
  R.rushPass = (o) => {
    const s = hud(o, 1);
    if (!s) return null;
    const f = hz((o.count || 0) % 8);
    return s.tone({ type: 'triangle', f, a: 0.002, d: 0.08, peak: 0.1 }).tone({ f: f * 2, a: 0.002, d: 0.06, peak: 0.04 });
  };

  /**
   * Play a recipe and hand back its voice, so a caller can cut it short (a lap figure that a ghost-beaten stinger
   * replaces, R2-AUDIO-01).
   * @param {string} name
   * @param {object} [o] recipe options; `gain` and `pan` apply to every recipe
   * @returns {object|null} the committed voice (engine Shot: `t` start time, `end`, `kill(now)`), or null
   */
  function voice(name, o = {}) {
    if (!eng.ready || !R[name]) return null;
    if (o.gain !== undefined && o.gain < 0.01) return null;
    const s = R[name](o);
    if (!s) return null;
    s.commit();
    return s;
  }

  /**
   * Play a recipe.
   * @param {string} name
   * @param {object} [o] recipe options; `gain` and `pan` apply to every recipe
   * @returns {boolean} true when a voice was started
   */
  function play(name, o = {}) {
    return voice(name, o) !== null;
  }

  return {
    play,
    voice,
    has: (name) => !!R[name],
    names: Object.keys(R),
    /** Follow the music: `rootMidi` is any MIDI note of the tonic, `penta` the five-note set cues are drawn from. */
    setKey: (rootMidi, p) => {
      tonic = 72 + ((((rootMidi - 72) % 12) + 12) % 12);
      if (tonic > 81) tonic -= 12;
      if (p && p.length === 5) penta = p;
    },
    hz,
    bell,
    buzz,
  };
}
