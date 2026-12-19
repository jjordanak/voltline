// Voltline audio — electric motor voices. Four persistent voices at most: one per listener (the player; two in
// Versus) and the nearest other cars for the rest. Nothing is created or destroyed while racing; a voice that moves
// to another car fades to silence first, and a voice with no car is taken off the bus (an unconnected voice is not
// processed, so a solo run pays for one voice and a menu for none).
//
// One voice (10 nodes, plus one LFO shared by all four):
//
//   saw  f0 ─────────────┐
//   square 2.01·f0 ─ gB ─┴─ low-pass (opens with load) ─ gBody ─┐
//   triangle k·f0 ─ gWhine ─────────────────────────────────────┴─ gOut ─ pan ─ motors bus
//   shared 23 Hz triangle LFO ─ depth ─ detune of all three (commutator flutter)
//
// f0 follows speed: 62 Hz at rest to about 440 Hz at 80 m/s (the starter car tops out near 290 Hz, the fastest car
// near 490 Hz). The whine partial at k·f0 (k = 4.5–7 by car) lands between 0.8 and 3 kHz, where a phone speaker is
// loudest; the saw body carries the pitch on headphones. Load (the sim's `motor` ramp) opens the filter and raises
// the level; lifting off leaves a dull, falling whirr 13 dB down. Boost raises pitch by 18 % and adds resonance and
// 3.6 dB. Measured (tools/audio-check.html): the listener's motor at full load is -24.5 dB RMS re full scale, the
// whine partial 13 dB under the body at 46 m/s and 9 dB under it at 80 m/s. Pitch and filter parameters are k-rate.

import { hash32 } from '../core/prng.js';
import { clamp, CAPS } from './engine.js';

/** Speed that maps to `revs = 1` (m/s). */
export const V_REF = 80;
const WHINE_RATIOS = [6.02, 5.03, 4.51, 7.04, 5.52];
const PLAYER_GAIN = 0.23;
const OTHER_GAIN = 0.17;
/** Motor load heard while the throttle is held on the grid (exported for the automated check). */
export const GRID_REV = 0.7;

/**
 * Motor base frequency for a speed and motor level (exported for the automated check).
 * @param {number} v speed, m/s
 * @param {number} motor 0..1 motor ramp level
 * @param {boolean} boosting
 * @returns {number} Hz, before the per-car tune factor
 */
export function motorPitch(v, motor, boosting) {
  return (62 + 380 * Math.pow(revsOf(clamp(v / V_REF, 0, 1.3), motor), 0.9)) * (boosting ? 1.18 : 1);
}

/**
 * Motor revs 0..1.3 from normalised speed: a loaded motor never sounds stalled (the armature winds up before the
 * car moves: 0.1 at rest under full load), blending into plain speed by a fifth of the reference speed.
 */
function revsOf(x, load) {
  return x + 0.1 * load * Math.max(0, 1 - x / 0.2);
}

function buildVoice(eng, lfo) {
  const saw = eng.osc('sawtooth', 62);
  const sq = eng.osc('square', 124);
  const tri = eng.osc('triangle', 372);
  const gB = eng.gain(0.3);
  const lp = eng.filter('lowpass', 400, 1.2);
  const gBody = eng.gain(0);
  const gWhine = eng.gain(0);
  const out = eng.gain(0);
  const pan = eng.pan(0);
  const depth = eng.gain(7);
  saw.connect(lp);
  sq.connect(gB);
  gB.connect(lp);
  lp.connect(gBody);
  gBody.connect(out);
  tri.connect(gWhine);
  gWhine.connect(out);
  out.connect(pan);
  lfo.connect(depth);
  depth.connect(saw.detune);
  depth.connect(sq.detune);
  depth.connect(tri.detune);
  eng.krate(saw.frequency, sq.frequency, tri.frequency, saw.detune, sq.detune, tri.detune, lp.frequency, lp.Q, pan.pan);
  const t = eng.ctx.currentTime;
  saw.start(t);
  sq.start(t);
  tri.start(t);
  return {
    saw, sq, tri, gB, lp, gBody, gWhine, out, pan, depth,
    car: null, want: null, level: 0, idle: 0, tune: 1, ratio: 6.02, boost: 0, connected: false, quiet: 0,
  };
}

function character(voice, id) {
  const h = hash32('motor:' + id);
  voice.tune = 0.94 + ((h & 0xff) / 255) * 0.12;
  voice.ratio = WHINE_RATIOS[(h >>> 8) % WHINE_RATIOS.length];
}

/**
 * Create the motor bank.
 * @param {object} eng engine from `createEngine`
 * @returns {{ update: Function, silence: Function, nodeCount: Function, voices: object[] }}
 */
export function createMotors(eng) {
  const voices = [];
  let lfo = null;
  let lastUpdate = -1;
  const tunes = new Map();

  function plug(vc, on) {
    if (vc.connected === on) return;
    if (on) vc.pan.connect(eng.motors);
    else vc.pan.disconnect();
    vc.connected = on;
  }

  function build() {
    lfo = eng.osc('triangle', 23);
    lfo.start(eng.ctx.currentTime);
    for (let i = 0; i < CAPS.motors; i++) voices.push(buildVoice(eng, lfo));
  }

  /**
   * Drive one voice from one car. `rel` = { att, pan, doppler } relative to the listener (1, 0, 1 for a listener);
   * `own` scales a listener's own voice (−3 dB each when two players share the speaker).
   */
  function drive(voice, car, rel, isListener, own, now, dt) {
    const mode = car.mode;
    const alive = mode !== 'DESLOTTED' && mode !== 'ELIMINATED';
    const v = car.v > 0 ? car.v : 0;
    let load = clamp(typeof car.motor === 'number' ? car.motor : car.throttle ? 1 : 0, 0, 1);
    // On the grid the sim does not run the motor ramp, but a held throttle must be heard (it decides the launch).
    if (mode === 'GRID' && car.throttle) load = Math.max(load, GRID_REV);
    const x = clamp(v / V_REF, 0, 1.3);
    voice.boost += ((car.boosting ? 1 : 0) - voice.boost) * Math.min(1, dt / 0.07);
    const b = voice.boost;
    const tune = tunes.get(car.id) || voice.tune;
    const f0 = (62 + 380 * Math.pow(revsOf(x, load), 0.9)) * tune * (1 + 0.18 * b) * rel.doppler;
    const g = eng.glide;
    g(voice.saw.frequency, f0, 0.045, now);
    g(voice.sq.frequency, f0 * 2.01, 0.045, now);
    g(voice.tri.frequency, f0 * voice.ratio, 0.045, now);
    // Distance also dulls the sound: far cars lose their top end.
    const far = isListener ? 1 : 0.45 + 0.55 * rel.att;
    g(voice.lp.frequency, clamp((f0 * (3 + 3.7 * load + 3 * b) + 200) * far, 250, 9000), 0.04, now);
    g(voice.lp.Q, 1.2 + 2.6 * b, 0.05, now);
    g(voice.gB.gain, 0.25 + 0.35 * load, 0.04, now);
    g(voice.gBody.gain, 0.5 * (0.5 + 0.5 * load) * (1 + 0.25 * b), 0.04, now);
    g(voice.gWhine.gain, (0.24 * Math.pow(x, 1.1) * (0.5 + 0.5 * load) + 0.08 * b) * (isListener ? 1 : rel.att), 0.04, now);
    g(voice.depth.gain, 5 + 9 * load + 10 * b, 0.1, now);
    // Presence: silent when parked with the motor off, a low hum when the throttle is held on the grid.
    const presence = clamp(x * 8 + load, 0, 1);
    const drive01 = 0.45 + 0.55 * Math.max(load, 0.3 * x);
    const base = isListener ? PLAYER_GAIN * own : OTHER_GAIN * rel.att;
    g(voice.out.gain, alive ? base * presence * drive01 * (1 + 0.15 * b) * voice.level : 0, alive ? 0.035 : 0.05, now);
    g(voice.pan.pan, isListener ? 0 : rel.pan, 0.06, now);
  }

  /**
   * Per-frame update.
   * @param {object[]} cars snapshot cars
   * @param {string[]} listeners car ids that own a full-level voice (at most 2)
   * @param {(id: string) => { att: number, pan: number, doppler: number, dist: number }} relOf
   * @param {number} now context time
   * @param {number} dt seconds since the previous update
   */
  function update(cars, listeners, relOf, now, dt) {
    if (!eng.ready) return;
    if (!voices.length) build();
    lastUpdate = now;
    const byId = new Map();
    for (let i = 0; i < cars.length; i++) byId.set(cars[i].id, cars[i]);

    // Wanted set: listeners first, then the nearest others (cars already holding a voice get a 20 % bonus so the
    // choice does not flap when two cars are at the same distance).
    const wanted = [];
    for (let i = 0; i < listeners.length && wanted.length < CAPS.listeners; i++) {
      if (byId.has(listeners[i])) wanted.push(listeners[i]);
    }
    // Two players on one speaker (Versus): each own car at −3 dB, so the pair is as loud as one player's car.
    const own = wanted.length > 1 ? Math.SQRT1_2 : 1;
    const others = [];
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (wanted.indexOf(c.id) >= 0 || c.mode === 'DESLOTTED' || c.mode === 'ELIMINATED' || c.removed) continue;
      let held = false;
      for (let k = 0; k < voices.length; k++) if (voices[k].want === c.id) held = true;
      const r = relOf(c.id);
      if (r.att < 0.004) continue;
      others.push({ id: c.id, score: r.dist * (held ? 0.8 : 1) });
    }
    others.sort((a, b) => a.score - b.score);
    for (let i = 0; i < others.length && wanted.length < CAPS.motors; i++) wanted.push(others[i].id);

    // Keep voices on the cars they already have; hand free voices to new cars.
    for (let k = 0; k < voices.length; k++) {
      if (voices[k].want !== null && wanted.indexOf(voices[k].want) < 0) voices[k].want = null;
    }
    for (let i = 0; i < wanted.length; i++) {
      let has = false;
      for (let k = 0; k < voices.length; k++) if (voices[k].want === wanted[i]) has = true;
      if (has) continue;
      for (let k = 0; k < voices.length; k++) {
        if (voices[k].want === null) {
          voices[k].want = wanted[i];
          break;
        }
      }
    }

    for (let k = 0; k < voices.length; k++) {
      const vc = voices[k];
      if (vc.car !== vc.want) {
        // Fade out, wait for the smoothed gain to follow, then switch car and fade in.
        vc.level = Math.max(0, vc.level - dt / 0.06);
        if (vc.level === 0) {
          vc.idle += dt;
          if (vc.idle > 0.1 || vc.car === null) {
            vc.car = vc.want;
            vc.idle = 0;
            vc.boost = 0;
            if (vc.car !== null) character(vc, vc.car);
          }
        }
      } else if (vc.car !== null) {
        vc.level = Math.min(1, vc.level + dt / 0.08);
      }
      const car = vc.car !== null ? byId.get(vc.car) : null;
      if (!car) {
        eng.glide(vc.out.gain, 0, 0.04, now);
        vc.quiet += dt;
        if (vc.quiet > 0.4) plug(vc, false);
        continue;
      }
      vc.quiet = 0;
      plug(vc, true);
      const isListener = listeners.indexOf(car.id) >= 0;
      drive(vc, car, isListener ? { att: 1, pan: 0, doppler: 1, dist: 0 } : relOf(car.id), isListener, own, now, dt);
    }
  }

  /** Fade every voice out (race ended, frames stopped arriving, pause). */
  function silence() {
    if (!eng.ready) return;
    const now = eng.ctx.currentTime;
    for (let k = 0; k < voices.length; k++) {
      eng.glide(voices[k].out.gain, 0, 0.06, now);
      voices[k].level = 0;
    }
  }

  /**
   * Housekeeping between frames: 0.8 s after the last update every voice is silent (see `silence`), so the
   * whole bank is taken off the bus and forgets its cars.
   * @param {number} now context time
   */
  function idle(now) {
    if (lastUpdate < 0 || now - lastUpdate < 0.8) return;
    for (let k = 0; k < voices.length; k++) {
      const vc = voices[k];
      eng.glide(vc.out.gain, 0, 0.04, now);
      plug(vc, false);
      vc.car = null;
      vc.want = null;
      vc.level = 0;
      vc.idle = 0;
    }
    lastUpdate = -1;
  }

  /**
   * Give a car a fixed motor character (optional; otherwise it is derived from the car's snapshot id).
   * @param {string} id snapshot car id
   * @param {string} carModel roster car id, hashed into a pitch offset
   */
  function setCharacter(id, carModel) {
    const h = hash32('model:' + carModel);
    tunes.set(id, 0.93 + ((h & 0xff) / 255) * 0.14);
  }

  return {
    update, silence, idle, setCharacter, voices,
    nodeCount: () => (voices.length ? 1 + voices.length * 10 : 0),
    /** Number of voices currently on the bus. */
    activeCount: () => voices.reduce((a, v) => a + (v.connected ? 1 : 0), 0),
  };
}
