// Voltline audio — interface sounds and reward stingers. Same building blocks as sfx.js, all on the 'ui' voice
// group (cap 6), all pitched from the current music key so a stinger over the results music is in tune.
//
// `ui(name, opts)` names: tap, select, back, nav, tick, toggleOn, toggleOff, slider, error, open, close, coin,
// equip, pause, resume, toast, star, plus the hooks of 03 §8.9 (race.gridPlate, results.row, results.highlight,
// rank.tick, rank.division, rank.demote, versus.ready, race.photoFinish, ghost.received, ...).
// `stinger(name, opts)` names (02 §15.1): starEarned, rivalBeaten, carWon, purchase, missionComplete,
// achievementTier, streakDay, medal; plus finish, promote, reveal, ghostBeaten, rivalIntro.

import { clamp } from './engine.js';

const UI_GAIN = 1.25;
const STINGER_GAIN = 1.35;
/** Two players finishing close together (Versus): the second fanfare starts this long after the first. */
const FINISH_SPACING = 1.2;
/**
 * Seconds within which a ghost-beaten stinger and the lap, final-lap or finish figure of the same lap are one
 * moment: the stinger plays instead of the figure, whichever of the two arrives first (R2-AUDIO-01).
 */
export const GHOST_MERGE = 0.25;
/**
 * Music level while the results screen counts: the row cascade and the rating roll's tick per point (03 §8.8) dip
 * the music by 4 dB so each tick is heard over it (R2-AUDIO-03). Held this long after the last tick.
 */
const COUNT_DUCK = Math.pow(10, -4 / 20);
const COUNT_HOLD = 0.35;

/**
 * Create the interface sound bank.
 * @param {object} eng engine
 * @param {{ hz: Function, bell: Function, buzz: Function, voice: Function }} sfx the race bank (shares its key, its
 *   bell and its buzz, and plays the lap figures that a ghost-beaten stinger can replace)
 * @returns {{ ui: (name: string, o?: object) => boolean, stinger: (name: string, o?: object) => boolean,
 *   lapFigure: (name: string, o?: object) => boolean, newRace: () => void, voiced: (name: string) => boolean,
 *   noteFinish: () => void, uiNames: string[], stingerNames: string[] }}
 */
export function createUiSfx(eng, sfx) {
  const hz = sfx.hz;
  const bell = sfx.bell;
  /** Group levels: interface sounds and stingers were measured 2 to 3 dB shy of where they sit over the music. */
  let base = 1;
  let lastFinish = -1e9;
  let heldBack = 0;
  // Per race (cleared by newRace(), which setRace() calls): the players whose finish fanfare has played, whether any
  // finish was voiced (fanfare or a solo run's finishLine), and every stinger name played (R2-AUDIO-01 / 02). Before
  // any race (the preview page) a finish call without `car` is not remembered, so it can be played again.
  const finishCars = new Set();
  let finishVoiced = false;
  let inRace = false;
  const played = new Set();
  // The last lap figure and when it started, and when the last ghost-beaten stinger played (R2-AUDIO-01).
  let figure = null;
  let figureAt = -1e9;
  let ghostAt = -1e9;
  /** A UI cue that counts on the results screen: dip the music under it (R2-AUDIO-03). */
  const countDuck = () => eng.duck(COUNT_DUCK, COUNT_HOLD, 0.25, 0.03);
  const shot = (prio, send, o, delay) => eng.shot('ui', { gain: (o && o.gain !== undefined ? o.gain : 1) * base, pan: o && o.pan, priority: prio, send, delay });
  /** Synth-brass note: one or two detuned saws under a low-pass that opens over 80 ms. */
  const brass = (s, f, at, hold, peak, fat) => {
    const lp = { f: f * 1.5, f1: Math.min(f * 5, 9000), sweep: 0.08, q: 1 };
    s.tone({ type: 'sawtooth', f, at, a: 0.02, h: hold, d: 0.28, peak, detune: fat ? -7 : 0, lp });
    if (fat) s.tone({ type: 'sawtooth', f, at, a: 0.02, h: hold, d: 0.28, peak, detune: 7, lp });
  };

  const U = {};
  U.tap = (o) => {
    const s = shot(0, 0, o);
    return s && s.tone({ f: 1150, f1: 900, sweep: 0.03, a: 0.002, d: 0.04, peak: 0.1 }).noise({ type: 'highpass', f: 4000, level: 0.012, a: 0.001, d: 0.01 });
  };
  // Confirm: two rising triangle notes; 3 dB up on the first mix so a button on the results screen is heard over the
  // results music (R2-AUDIO-03).
  U.select = (o) => {
    const s = shot(1, 0.15, o);
    return s && s.tone({ type: 'triangle', f: hz(3), a: 0.003, d: 0.07, peak: 0.155 }).tone({ type: 'triangle', f: hz(5), at: 0.06, a: 0.003, d: 0.14, peak: 0.155 });
  };
  U.back = (o) => {
    const s = shot(1, 0, o);
    return s && s.tone({ type: 'triangle', f: hz(5), a: 0.003, d: 0.07, peak: 0.09, lp: { f: 2500 } }).tone({ type: 'triangle', f: hz(2), at: 0.06, a: 0.003, d: 0.12, peak: 0.09, lp: { f: 2000 } });
  };
  U.nav = (o) => {
    const s = shot(0, 0, o);
    return s && s.tone({ f: 1500, a: 0.002, d: 0.022, peak: 0.06 });
  };
  U.tick = U.nav;
  U.toggleOn = (o) => {
    const s = shot(0, 0, o);
    return s && s.tone({ f: 700, f1: 1050, sweep: 0.06, a: 0.003, d: 0.08, peak: 0.09 });
  };
  U.toggleOff = (o) => {
    const s = shot(0, 0, o);
    return s && s.tone({ f: 1050, f1: 700, sweep: 0.06, a: 0.003, d: 0.08, peak: 0.09 });
  };
  U.slider = (o) => {
    if (!eng.cool('slider', 0.04)) return null;
    const s = shot(0, 0, o);
    return s && s.tone({ f: 1800, a: 0.002, d: 0.012, peak: 0.04 });
  };
  // Refused: the same two falling buzzes as a denied lane change (sfx.js `denied`), pitched where a phone plays them.
  U.error = (o) => {
    if (!eng.cool('error', 0.2)) return null;
    const s = shot(1, 0, o);
    return s && sfx.buzz(s);
  };
  // A sheet slides up / down: a swish of air and a gliding tone, 4 dB up on the first mix, which sat under the menu
  // and results music in every band (R2-AUDIO-03).
  U.open = (o) => {
    const s = shot(0, 0, o);
    return s && s.noise({ color: 'pink', f: 500, f1: 1800, q: 1.2, level: 0.032, a: 0.04, d: 0.1 }).tone({ f: hz(0), f1: hz(3), sweep: 0.1, a: 0.01, d: 0.12, peak: 0.08 });
  };
  U.close = (o) => {
    const s = shot(0, 0, o);
    return s && s.noise({ color: 'pink', f: 1800, f1: 500, q: 1.2, level: 0.032, a: 0.02, d: 0.1 }).tone({ f: hz(3), f1: hz(0), sweep: 0.1, a: 0.01, d: 0.12, peak: 0.08 });
  };
  // Counting coins or points: `n` walks the pitch up five small steps and round again.
  U.coin = (o) => {
    if (!eng.cool('coin', 0.03)) return null;
    const s = shot(0, 0, o);
    const f = 1900 * (1 + 0.03 * ((o.n || 0) % 5));
    return s && s.tone({ f, a: 0.002, d: 0.06, peak: 0.07, fm: { ratio: 2.76, index: 1, index1: 0.05 } });
  };
  U.equip = (o) => {
    const s = shot(1, 0, o);
    if (!s) return null;
    return s
      .noise({ f: 1500, q: 2, level: 0.06, a: 0.001, d: 0.02 })
      .noise({ at: 0.07, f: 900, q: 2, level: 0.08, a: 0.001, d: 0.04 })
      .tone({ at: 0.07, f: 300, f1: 200, a: 0.001, d: 0.06, peak: 0.12 });
  };
  U.pause = (o) => {
    const s = shot(2, 0, o);
    return s && s.tone({ type: 'triangle', f: hz(5), a: 0.003, d: 0.08, peak: 0.09, lp: { f: 1800 } }).tone({ type: 'triangle', f: hz(3), at: 0.07, a: 0.003, d: 0.16, peak: 0.09, lp: { f: 1800 } });
  };
  U.resume = (o) => {
    const s = shot(2, 0, o);
    return s && s.tone({ type: 'triangle', f: hz(3), a: 0.003, d: 0.08, peak: 0.09 }).tone({ type: 'triangle', f: hz(5), at: 0.07, a: 0.003, d: 0.16, peak: 0.09 });
  };
  U.toast = (o) => {
    const s = shot(1, 0.2, o);
    if (!s) return null;
    bell(s, hz(5), 0, 0.08, 0.3);
    return bell(s, hz(7), 0.1, 0.08, 0.4);
  };
  // A star landing on the results card: `n` = 1, 2, 3 climbs the scale.
  U.star = (o) => {
    const n = clamp(o.n || 1, 1, 3);
    const s = shot(2, 0.25, o);
    if (!s) return null;
    bell(s, hz(2 + n), 0, 0.12, 0.35);
    return s.noise({ type: 'highpass', f: 6000, level: 0.012, a: 0.01, d: 0.2 });
  };
  U['race.gridPlate'] = (o) => {
    const s = shot(0, 0.2, o);
    if (!s) return null;
    s.noise({ f: 700, q: 1.2, level: 0.05, a: 0.002, d: 0.05 }).tone({ f: 180, f1: 120, a: 0.002, d: 0.07, peak: 0.12 });
    return bell(s, hz(5), 0.01, 0.04, 0.25);
  };
  // One per row of the cascade: a 1.3-1.7 kHz tick, 6 dB up on its first mix, and the music dips under the cascade.
  U['results.row'] = (o) => {
    const s = shot(0, 0, o);
    if (!s) return null;
    countDuck();
    return s.tone({ f: 1300 + 60 * ((o.index || 0) % 8), a: 0.002, d: 0.025, peak: 0.1 });
  };
  U['results.highlight'] = (o) => {
    const s = shot(1, 0.25, o);
    if (!s) return null;
    bell(s, hz(5), 0, 0.09, 0.3);
    bell(s, hz(7), 0.06, 0.09, 0.3);
    return bell(s, hz(8), 0.12, 0.09, 0.45);
  };
  // One per rating point (03 §8.8): `dir` +1 / −1, `step` 0..n. Gains start an octave above the tonic and climb an
  // octave and a half over 48 points; losses start two octaves up and fall one octave. The body never goes under the
  // octave above the tonic (0.93-1.76 kHz), clear of the results music's 300-700 Hz (R2-AUDIO-03). 6 dB up on its
  // first mix, and the music dips under the roll.
  U['rank.tick'] = (o) => {
    if (!eng.cool('rank.tick', 0.02)) return null;
    const s = shot(0, 0, o);
    if (!s) return null;
    countDuck();
    const k = clamp(o.step || 0, 0, 48) / 48;
    const f = o.dir < 0 ? hz(10) * Math.pow(2, -k) : hz(5) * Math.pow(2, 1.5 * k);
    return s.tone({ f, a: 0.002, d: 0.03, peak: 0.11, fm: { ratio: 2, index: 0.8, index1: 0.05 } });
  };
  U['rank.division'] = (o) => {
    const s = shot(2, 0.25, o);
    if (!s) return null;
    bell(s, hz(3), 0, 0.1, 0.3);
    bell(s, hz(5), 0.08, 0.1, 0.3);
    return bell(s, hz(8), 0.16, 0.11, 0.6);
  };
  // Demotion: a tone sagging a semitone over half a second; a closing saw for weight, the octave above for a phone.
  U['rank.demote'] = (o) => {
    const s = shot(2, 0, o);
    if (!s) return null;
    const f = hz(0, -1);
    return s
      .tone({ type: 'sawtooth', f, f1: f * 0.94, sweep: 0.5, a: 0.01, h: 0.15, d: 0.6, peak: 0.085, lp: { f: 2400, f1: 700, sweep: 0.5 } })
      .tone({ type: 'triangle', f: f * 2, f1: f * 2 * 0.94, sweep: 0.5, a: 0.01, h: 0.15, d: 0.55, peak: 0.1, lp: { f: 2600, f1: 1100, sweep: 0.5 } });
  };
  U['versus.ready'] = (o) => {
    const s = shot(2, 0.15, o);
    const up = o.player ? 2 : 0;
    return s && s.tone({ type: 'triangle', f: hz(up), a: 0.003, d: 0.08, peak: 0.11 }).tone({ type: 'triangle', f: hz(up + 3), at: 0.08, a: 0.003, d: 0.18, peak: 0.11 });
  };
  // Shutter: two mechanical clicks and a high ring.
  U['race.photoFinish'] = (o) => {
    const s = shot(2, 0.35, o);
    if (!s) return null;
    s.noise({ type: 'highpass', f: 3000, level: 0.09, a: 0.001, d: 0.015 }).noise({ at: 0.05, f: 1200, q: 2, level: 0.07, a: 0.001, d: 0.03 });
    return bell(s, hz(8), 0.08, 0.08, 0.6);
  };
  U['ghost.received'] = (o) => {
    const s = shot(2, 0.4, o);
    if (!s) return null;
    s.noise({ color: 'pink', f: 900, f1: 2600, q: 2, level: 0.015, a: 0.15, d: 0.3 });
    s.tone({ f: hz(4), a: 0.03, h: 0.05, d: 0.4, peak: 0.07, vib: { rate: 6, depth: 18 } });
    return s.tone({ f: hz(6), at: 0.16, a: 0.03, h: 0.05, d: 0.5, peak: 0.07, vib: { rate: 6, depth: 18 } });
  };

  const S = {};
  // Star earned: three quick bells and a breath of shimmer; `n` (1..3) moves it up a step per star.
  S.starEarned = (o) => {
    const n = clamp(o.n || 1, 1, 3) - 1;
    const s = shot(3, 0.3, o);
    if (!s) return null;
    bell(s, hz(3 + n), 0, 0.12, 0.3);
    bell(s, hz(5 + n), 0.06, 0.12, 0.3);
    bell(s, hz(7 + n), 0.12, 0.13, 0.55);
    return s.noise({ type: 'highpass', f: 6000, level: 0.014, a: 0.05, d: 0.35 });
  };
  // Rival beaten: da, da-da, DAAA on root, root, fifth, then an open root-fifth-octave chord and a crash.
  S.rivalBeaten = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    brass(s, hz(0), 0, 0.09, 0.09, false);
    brass(s, hz(0), 0.16, 0.05, 0.09, false);
    brass(s, hz(3), 0.28, 0.09, 0.09, false);
    brass(s, hz(0), 0.44, 0.7, 0.065, true);
    brass(s, hz(3), 0.44, 0.7, 0.055, true);
    brass(s, hz(5), 0.44, 0.7, 0.06, true);
    s.noise({ at: 0.44, type: 'highpass', f: 5000, level: 0.03, a: 0.005, d: 0.9 });
    bell(s, hz(8), 0.52, 0.07, 0.5);
    return bell(s, hz(10), 0.62, 0.07, 0.7);
  };
  // Car won: a six-bell run up, a held chord with the motor of the new car winding up underneath, a crash.
  S.carWon = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    for (let i = 0; i < 6; i++) bell(s, hz(i), i * 0.05, 0.08, 0.25);
    brass(s, hz(0), 0.32, 0.9, 0.065, true);
    brass(s, hz(3), 0.32, 0.9, 0.055, true);
    brass(s, hz(5), 0.32, 0.9, 0.06, true);
    s.tone({ type: 'sawtooth', f: 120, f1: 520, sweep: 0.7, at: 0.3, a: 0.05, h: 0.6, d: 0.3, peak: 0.05, lp: { f: 500, f1: 3000, sweep: 0.7, q: 2 } });
    s.noise({ at: 0.32, type: 'highpass', f: 5000, level: 0.03, a: 0.005, d: 1.1 });
    return bell(s, hz(10), 0.5, 0.07, 0.9);
  };
  // Purchase: a latch click and two bright bells a fourth apart, ringing.
  S.purchase = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    s.noise({ f: 3000, q: 3, level: 0.045, a: 0.001, d: 0.03 });
    bell(s, hz(5), 0.03, 0.12, 0.5);
    return bell(s, hz(7), 0.1, 0.12, 0.6);
  };
  S.missionComplete = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    bell(s, hz(0), 0, 0.1, 0.25);
    bell(s, hz(2), 0.08, 0.1, 0.25);
    bell(s, hz(3), 0.16, 0.1, 0.25);
    bell(s, hz(5), 0.26, 0.1, 0.55);
    return bell(s, hz(8), 0.26, 0.07, 0.55);
  };
  // Achievement tier: two pick-up notes, a chord, and one more bell on top per tier (1..3).
  S.achievementTier = (o) => {
    const tier = clamp(o.tier || 1, 1, 3);
    const s = shot(3, 0.3, o);
    if (!s) return null;
    brass(s, hz(0), 0, 0.07, 0.09, false);
    brass(s, hz(3), 0.12, 0.07, 0.09, false);
    brass(s, hz(0), 0.24, 0.45, 0.065, true);
    brass(s, hz(5), 0.24, 0.45, 0.06, true);
    for (let i = 0; i < tier; i++) bell(s, hz(7 + i), 0.3 + i * 0.08, 0.08, 0.5);
    return s.noise({ at: 0.24, type: 'highpass', f: 6000, level: 0.02, a: 0.01, d: 0.6 });
  };
  // Streak day: a flare of air and two bells; a third from day 7 on.
  S.streakDay = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    s.noise({ f: 400, f1: 3000, q: 1.2, level: 0.04, a: 0.24, d: 0.1 });
    bell(s, hz(3), 0.22, 0.11, 0.3);
    bell(s, hz(5), 0.3, 0.12, 0.5);
    if ((o.day || 0) >= 7) bell(s, hz(8), 0.38, 0.11, 0.6);
    return s;
  };
  // Medal: bronze 2 bells, silver 3, gold 4 and a chord, volt the same plus a rising zap and sparks.
  S.medal = (o) => {
    const tiers = { bronze: 1, silver: 2, gold: 3, volt: 4 };
    const tier = typeof o.tier === 'number' ? clamp(o.tier, 1, 4) : tiers[o.tier] || 1;
    const s = shot(3, 0.3, o);
    if (!s) return null;
    const n = Math.min(tier, 3) + 1;
    for (let i = 0; i < n; i++) bell(s, hz([0, 2, 3, 5][i]), i * 0.07, 0.11, i === n - 1 ? 0.6 : 0.25);
    if (tier >= 3) {
      brass(s, hz(0), n * 0.07, 0.5, 0.06, true);
      brass(s, hz(3), n * 0.07, 0.5, 0.05, true);
      s.noise({ at: n * 0.07, type: 'highpass', f: 5500, level: 0.022, a: 0.005, d: 0.7 });
    }
    if (tier >= 4) {
      s.tone({ type: 'sawtooth', f: 300, f1: 2400, sweep: 0.16, at: 0.3, a: 0.01, d: 0.2, peak: 0.05, lp: { f: 5000 }, fm: { ratio: 0.5, index: 3, index1: 0.5 } });
      s.noise({ color: 'crackle', at: 0.3, type: 'highpass', f: 3000, a: 0.005, d: 0.5, peak: 0.25 });
      bell(s, hz(10), 0.46, 0.09, 0.8);
    }
    return s;
  };
  // Race finish: `pos` 1 = win fanfare, 2-3 = podium, anything else = a plain falling resolve. `car` (from frame())
  // keys the guard per player, so both Versus players are voiced (R1-AUDIO-05). The guard is per race, not a clock
  // (R2-AUDIO-02): each player's fanfare once per race, and a call without `car` (the results screen) only if the
  // race voiced no finish at all, however long a pause or a slow finish hold kept the results screen away. Solo
  // runs never come here: frame() plays sfx `finishLine` for them (R1-AUDIO-04).
  S.finish = (o) => {
    const now = eng.ctx.currentTime;
    const own = o.car !== undefined && o.car !== null;
    if (own ? finishCars.has(o.car) : finishVoiced) return null;
    const delay = Math.max(0, lastFinish + FINISH_SPACING - now);
    const pos = o.pos || 1;
    const s = shot(3, 0.3, o, delay);
    if (!s) return null;
    lastFinish = now + delay;
    heldBack = delay;
    if (own) finishCars.add(o.car);
    if (own || inRace) finishVoiced = true;
    if (pos === 1) {
      brass(s, hz(0), 0, 0.05, 0.09, false);
      brass(s, hz(2), 0.11, 0.05, 0.09, false);
      brass(s, hz(3), 0.22, 0.05, 0.09, false);
      brass(s, hz(0), 0.36, 0.95, 0.06, true);
      brass(s, hz(3), 0.36, 0.95, 0.05, true);
      brass(s, hz(5), 0.36, 0.95, 0.06, true);
      s.noise({ at: 0.36, type: 'highpass', f: 5000, level: 0.035, a: 0.005, d: 1.2 });
      bell(s, hz(8), 0.46, 0.07, 0.5);
      bell(s, hz(10), 0.58, 0.07, 0.9);
    } else if (pos <= 3) {
      brass(s, hz(0), 0, 0.09, 0.09, false);
      brass(s, hz(0), 0.18, 0.5, 0.065, true);
      brass(s, hz(3), 0.18, 0.5, 0.06, true);
      bell(s, hz(8), 0.26, 0.07, 0.6);
      s.noise({ at: 0.18, type: 'highpass', f: 5500, level: 0.02, a: 0.005, d: 0.7 });
    } else {
      s.tone({ type: 'triangle', f: hz(3), a: 0.005, h: 0.06, d: 0.15, peak: 0.12 });
      s.tone({ type: 'triangle', f: hz(2), at: 0.14, a: 0.005, h: 0.06, d: 0.15, peak: 0.12 });
      s.tone({ type: 'triangle', f: hz(0), at: 0.28, a: 0.005, h: 0.2, d: 0.5, peak: 0.13 });
    }
    return s;
  };
  // Ranked promotion: four rising pick-ups into a held chord with shimmer.
  S.promote = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    const run = [0, 2, 3, 5];
    for (let i = 0; i < 4; i++) brass(s, hz(run[i]), i * 0.09, 0.04, 0.085, false);
    brass(s, hz(3), 0.38, 0.8, 0.055, true);
    brass(s, hz(5), 0.38, 0.8, 0.06, true);
    brass(s, hz(8), 0.38, 0.8, 0.04, false);
    s.noise({ at: 0.38, type: 'highpass', f: 5000, level: 0.03, a: 0.005, d: 1.1 });
    return bell(s, hz(10), 0.5, 0.07, 0.9);
  };
  // Placement reveal: half a second of rising air and pitch, then the chord lands.
  S.reveal = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    s.noise({ f: 300, f1: 5000, sweep: 0.5, q: 1.5, level: 0.04, a: 0.45, d: 0.1 });
    s.tone({ type: 'sawtooth', f: hz(0, -1), f1: hz(0), sweep: 0.5, a: 0.4, h: 0.08, d: 0.1, peak: 0.05, lp: { f: 800, f1: 4000, sweep: 0.5 } });
    bell(s, hz(0), 0.52, 0.1, 0.6);
    bell(s, hz(3), 0.52, 0.09, 0.6);
    return bell(s, hz(5), 0.52, 0.1, 0.8);
  };
  // Ghost beaten: a hollow four-note figure with slow vibrato and a long echo. It is the lap's one cue: a lap,
  // final-lap or finish figure that started within GHOST_MERGE is cut (it has barely begun), and one asked for
  // within GHOST_MERGE after this is not played (lapFigure), R2-AUDIO-01.
  S.ghostBeaten = (o) => {
    const s = shot(3, 0.45, o);
    if (!s) return null;
    const now = eng.ctx.currentTime;
    if (figure && now - figureAt < GHOST_MERGE) figure.kill(now);
    figure = null;
    ghostAt = now;
    const seq = [5, 3, 5, 8];
    for (let i = 0; i < 4; i++) s.tone({ f: hz(seq[i]), at: i * 0.11, a: 0.015, h: 0.04, d: i === 3 ? 0.7 : 0.2, peak: 0.1, vib: { rate: 6, depth: 14 } });
    return s.noise({ color: 'pink', f: 1200, f1: 3000, q: 2, level: 0.012, a: 0.2, d: 0.5 });
  };
  // Rival intro: a low hit, then a dark minor third held under a rumble. For a phone speaker (R2-AUDIO-06) the hit
  // carries a bright octave-up saw and a 1.4 kHz crack, and the held third is doubled an octave up under a
  // low-pass opening 1.2 → 2.2 kHz, so the cue keeps a 0.6-2 kHz body; the sub thump sits a little lower.
  S.rivalIntro = (o) => {
    const s = shot(3, 0.3, o);
    if (!s) return null;
    const f = hz(0, -1);
    const f3 = hz(1, -1);
    s.tone({ type: 'sawtooth', f, a: 0.01, h: 0.1, d: 0.2, peak: 0.12, lp: { f: f * 3 } });
    s.tone({ type: 'sawtooth', f: f * 2, a: 0.005, h: 0.06, d: 0.24, peak: 0.07, lp: { f: 2600, f1: 1300, sweep: 0.3 } });
    s.noise({ f: 1400, q: 1.2, level: 0.05, a: 0.002, d: 0.12 });
    s.tone({ type: 'sawtooth', f, at: 0.24, a: 0.02, h: 0.5, d: 0.5, peak: 0.1, lp: { f: f * 2.5, f1: f * 4, sweep: 0.6 } });
    s.tone({ type: 'sawtooth', f: f3, at: 0.24, a: 0.02, h: 0.5, d: 0.5, peak: 0.08, lp: { f: f * 2.5, f1: f * 4, sweep: 0.6 } });
    s.tone({ type: 'sawtooth', f: f * 2, at: 0.24, a: 0.03, h: 0.5, d: 0.5, peak: 0.065, lp: { f: 1200, f1: 2200, sweep: 0.6 } });
    s.tone({ type: 'sawtooth', f: f3 * 2, at: 0.24, a: 0.03, h: 0.5, d: 0.5, peak: 0.05, lp: { f: 1200, f1: 2200, sweep: 0.6 } });
    s.tone({ f: 110, f1: 55, sweep: 0.2, at: 0.24, a: 0.003, d: 0.4, peak: 0.2 });
    return s.noise({ color: 'pink', at: 0.24, f: 260, q: 1, level: 0.035, a: 0.01, d: 0.8 });
  };

  const U_ALIAS = {
    click: 'tap', confirm: 'select', cancel: 'back', tab: 'nav', focus: 'nav', deny: 'error', locked: 'error',
    count: 'coin', notify: 'toast', toggle: 'toggleOn',
  };
  const S_ALIAS = {
    star: 'starEarned', rival: 'rivalBeaten', car: 'carWon', mission: 'missionComplete', achievement: 'achievementTier',
    streak: 'streakDay', 'race.finish': 'finish', 'rank.promote': 'promote', 'rank.reveal': 'reveal',
    'ghost.beaten': 'ghostBeaten', 'rival.intro': 'rivalIntro',
  };
  /** Music duck per stinger: [depth, hold seconds]. */
  const DUCK = {
    starEarned: [0.6, 0.5], rivalBeaten: [0.35, 1.5], carWon: [0.3, 1.9], purchase: [0.6, 0.6], missionComplete: [0.55, 0.8],
    achievementTier: [0.4, 1.0], streakDay: [0.55, 0.8], medal: [0.45, 1.0], finish: [0.35, 1.6], promote: [0.3, 1.6],
    reveal: [0.4, 1.2], ghostBeaten: [0.5, 1.0], rivalIntro: [0.4, 1.2],
  };

  function run(table, name, o) {
    base = table === S ? STINGER_GAIN : UI_GAIN;
    heldBack = 0;
    const s = table[name](o);
    if (!s) return false;
    s.commit();
    return true;
  }

  /**
   * Play an interface sound. Unknown names are ignored (returns false).
   * @param {string} name
   * @param {object} [o]
   * @returns {boolean}
   */
  function ui(name, o = {}) {
    if (!eng.ready) return false;
    const n = U_ALIAS[name] || name;
    if (U[n]) return run(U, n, o);
    const sn = S_ALIAS[name] || name;
    if (S[sn]) return stinger(sn, o);
    return false;
  }

  /**
   * Play a reward stinger and duck the music under it. Unknown names are ignored (returns false).
   * @param {string} name
   * @param {object} [o]
   * @returns {boolean}
   */
  function stinger(name, o = {}) {
    if (!eng.ready) return false;
    const n = S_ALIAS[name] || name;
    if (!S[n]) return U[U_ALIAS[name] || name] ? ui(name, o) : false;
    const ok = run(S, n, o);
    if (ok) played.add(n);
    if (ok && DUCK[n]) eng.duck(DUCK[n][0], DUCK[n][1] + heldBack, 0.4);
    return ok;
  }

  /**
   * Play the lap, final-lap or finish figure of the listener's lap (an sfx recipe: `lap`, `finalLap`,
   * `finishLine`) unless a ghost-beaten stinger played within GHOST_MERGE: the stinger is that lap's one cue
   * (R2-AUDIO-01). The figure is remembered, so a stinger that comes just after it can cut it.
   * @param {string} name sfx recipe name
   * @param {object} [o] recipe options
   * @returns {boolean} true when the figure plays
   */
  function lapFigure(name, o = {}) {
    if (!eng.ready) return false;
    const now = eng.ctx.currentTime;
    if (now - ghostAt < GHOST_MERGE) return false;
    const s = sfx.voice(name, o);
    if (!s) return false;
    figure = s;
    figureAt = now;
    return true;
  }

  /** Forget the previous race: finish guards, played stingers, the ghost / lap-figure pairing. */
  function newRace() {
    inRace = true;
    finishCars.clear();
    finishVoiced = false;
    played.clear();
    figure = null;
    figureAt = -1e9;
    ghostAt = -1e9;
  }

  /**
   * Whether a stinger has played since the race began (newRace): the results screen asks so it does not repeat a
   * moment the race already voiced, e.g. 'ghostBeaten' (R2-AUDIO-01).
   * @param {string} name stinger name or alias
   * @returns {boolean}
   */
  function voiced(name) {
    return played.has(S_ALIAS[name] || name);
  }

  /**
   * A finish was voiced some other way (a solo run's sfx `finishLine`): the results screen's fanfare call for this
   * race stays quiet, as it does after the race's own fanfare.
   */
  function noteFinish() {
    finishVoiced = true;
  }

  return {
    ui,
    stinger,
    lapFigure,
    newRace,
    voiced,
    noteFinish,
    uiNames: Object.keys(U),
    stingerNames: Object.keys(S),
    uiAliases: U_ALIAS,
    stingerAliases: S_ALIAS,
  };
}
