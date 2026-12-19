// Voltline render — the particle emitters of 04 §8.3 and §8.7. Continuous emitters are evaluated per 1/120 s slot
// with hashed counts and hashed random numbers (see sched.js); bursts are keyed by the tick of their event.
// Pure logic over the particle pools: no Three.js import, nothing allocated while emitting.

import { SLOT_HZ, hash4, slotCount, createStream } from './sched.js';
import { newFrame } from './carframe.js';
import { SPRITE } from './particles.js';

const TAU = Math.PI * 2;
/** Smoke / dust puffs keep their centre at least this × their size above the road they were spawned on (R2-RENDER-03). */
export const SMOKE_LIFT = 0.6;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// Emitter ids (part of the hash key: car index · 64 + id).
const EM = Object.freeze({
  SPARK: 1, SCRAPE: 2, SMOKE: 3, SLICK: 5, STRIP: 6, DRAFT: 7, EMBER: 8, PULSE: 9, FLARE: 10,
  BUMP: 16, DESLOT: 17, BOUNCE: 18, RESLOT: 19, CELL: 20, LAUNCH: 21, CONFETTI: 22, PUFF: 23, STRIPIN: 24, DEBRIS: 25,
});

/** Linear RGB of the fixed effect colours (sRGB hex in the comments). */
export const FX_COLORS = Object.freeze({
  white: Object.freeze([1, 1, 1]),
  gold: Object.freeze([1, 0.578, 0.047]), // #FFC83D
  volt: Object.freeze([0.694, 1, 0.042]), // #D9FF3A
  draft: Object.freeze([0.624, 0.863, 1]), // #CFEFFF
  red: Object.freeze([1, 0.014, 0.03]), // #FF2030
});

/**
 * Convert a hue (0 … 1) to a saturated linear RGB triple (the `prism` spark style).
 * @param {number} h
 * @param {number[]} out
 * @returns {number[]} `out`
 */
export function hueRgb(h, out) {
  const x = (h % 1) * 6;
  for (let i = 0; i < 3; i++) {
    const t = (5 - 2 * i + x) % 6;
    const m = t < 4 - t ? t : 4 - t;
    out[i] = 1 - (m < 0 ? 0 : m > 1 ? 1 : m);
  }
  return out;
}

/**
 * Create the emitter set of one fx system.
 * @param {{additive: object, alpha: object}} pools from `createParticles`
 * @returns {object} `{ configure, continuous, bump, deslotBurst, bounce, reslot, puff, cellFilled, launch, stripEnter,
 *   draftPulse, confetti, rates }`
 */
export function createEmitters(pools) {
  const add = pools.additive;
  const alp = pools.alpha;
  const rs = createStream();
  const fr = newFrame();
  const fr2 = newFrame();
  const p3 = [0, 0, 0];
  const hue = [0, 0, 0];
  const E = { seed: 1, rate: 1, frames: null, track: null, WR: 5.5, smoke: [0.25, 0.27, 0.32], dust: false, dustCol: [0.5, 0.36, 0.2] };
  /** Last computed continuous rates of the view car, per second (debug readout). */
  const rates = { spark: 0, smoke: 0, ember: 0, draft: 0, strip: 0, slick: 0, scrape: 0 };

  const key = (cf, em) => cf.index * 64 + em;

  // ---- continuous emitters (one particle each) ----

  // Guide sparks (04 §8.3). They leave the guide a little slower than the car and are thrown to the outside of the
  // corner, so they fan out beside and behind the car instead of being left on the road where they were born
  // (04's "−F·v·0.15…0.35" in the world frame put most of them 20 m behind a car at speed).
  const guideSpark = (cf, birth, heat) => {
    const st = cf.c.st;
    const style = cf.sparkStyle;
    const pick = rs.next();
    let sprite = SPRITE.STREAK;
    let stretch = 1.7;
    let vk = 1;
    let g = 1.4;
    let life = rs.range(0.25, 0.55);
    let size0 = 0.16;
    let size1 = 0.06;
    let flake = false;
    if (style === 'star' && pick < 0.2) { sprite = SPRITE.STAR; stretch = 0; size0 = 0.55; size1 = 0.25; life *= 1.4; }
    else if (style === 'shard' && pick < 0.25) { sprite = SPRITE.SHARD; stretch = 0; vk = 0.4; g = 0.3; life *= 2; size0 = 0.26; size1 = 0.1; }
    else if (style === 'ember' && pick < 0.3) { sprite = SPRITE.DOT; stretch = 0; vk = 0.3; g = -0.2; life = 0.9; size0 = 0.2; size1 = 0.06; }
    else if (style === 'leaf' && pick < 0.25) { flake = true; vk = 0.5; life = 0.8; }
    const keep = st.v * (1 - rs.range(0.12, 0.5) * vk);
    const outV = rs.range(2.5, 10) * (0.6 + 0.7 * heat) * fr.out * vk;
    const upV = rs.range(0.8, 5) * (0.6 + 0.5 * heat) * vk;
    // Born along the braid, from the guide back to the middle of the car, on the outside of the slot.
    const back = rs.range(0, 1.3);
    const jit = fr.out * rs.range(0, 0.35);
    const px = fr.gx + fr.ux * 0.05 + fr.lx * jit - fr.bfx * back;
    const py = fr.gy + fr.uy * 0.05 + fr.ly * jit - fr.bfy * back;
    const pz = fr.gz + fr.uz * 0.05 + fr.lz * jit - fr.bfz * back;
    const vx = fr.fx * keep + fr.lx * outV + fr.ux * upV;
    const vy = fr.fy * keep + fr.ly * outV + fr.uy * upV;
    const vz = fr.fz * keep + fr.lz * outV + fr.uz * upV;
    const core = cf.sparkCore;
    const tail = cf.sparkPrism ? hueRgb(rs.next(), hue) : cf.sparkTail;
    const seed = rs.next();
    if (flake) {
      alp.spawn(px, py, pz, vx, vy, vz, birth, life, 0.2, 0.14, tail[0], tail[1], tail[2], 0.95, core[0], core[1], core[2], 0.85,
        0.5, 1.2, 0, SPRITE.RECT, seed);
      return;
    }
    // White-hot for the first instant, then the tail colour (ramp exponent 0.45): reads as hot metal, not as
    // white scratches. Deeper into the edge = brighter.
    const gain = 0.9 + 0.7 * heat;
    add.spawn(px, py, pz, vx, vy, vz, birth, life, size0, size1,
      core[0] * 6, core[1] * 6, core[2] * 6, gain, tail[0] * 3, tail[1] * 3, tail[2] * 3, sprite === SPRITE.STREAK ? 0.45 : 0,
      g, 1.5, stretch, sprite, seed);
  };

  // The arc at the guide: one short-lived flare per slot that rides with the car, so the contact point glows
  // steadily while the sparks fly off it. Brightness and size follow how deep into the edge the car is.
  const guideFlare = (cf, birth, heat) => {
    const core = cf.sparkCore;
    const tail = cf.sparkPrism ? FX_COLORS.gold : cf.sparkTail;
    const k = 0.35 + 0.65 * clamp(heat, 0, 1.4);
    const size = (0.45 + 0.75 * clamp(heat, 0, 1.4)) * rs.range(0.85, 1.15);
    add.spawn(fr.gx + fr.ux * 0.08, fr.gy + fr.uy * 0.08, fr.gz + fr.uz * 0.08, fr.vx, fr.vy, fr.vz, birth, 0.07, size, size * 0.7,
      (core[0] * 2 + tail[0] * 2.5) * k, (core[1] * 2 + tail[1] * 2.5) * k, (core[2] * 2 + tail[2] * 2.5) * k, 1,
      tail[0] * 2 * k, tail[1] * 2 * k, tail[2] * 2 * k, 0, 0, 0.02, 0, SPRITE.DOT, rs.next());
  };

  const scrapeSpark = (cf, birth, side) => {
    E.frames.point(fr, -2.0, side * 0.9, 0.3, p3);
    const back = rs.range(3, 8) - cf.c.st.v * 0.7;
    const upV = rs.range(1, 3);
    const inV = -side * rs.range(0.3, 1.5);
    const w = FX_COLORS.white;
    const t = FX_COLORS.gold;
    add.spawn(p3[0], p3[1], p3[2],
      -fr.fx * back + fr.lx * inV + fr.ux * upV, -fr.fy * back + fr.ly * inV + fr.uy * upV, -fr.fz * back + fr.lz * inV + fr.uz * upV,
      birth, rs.range(0.25, 0.5), 0.12, 0.05, w[0] * 6, w[1] * 6, w[2] * 6, 1, t[0] * 2.5, t[1] * 2.5, t[2] * 2.5, 0,
      1.4, 1.5, 1.7, SPRITE.STREAK, rs.next());
  };

  // R2-RENDER-03: a puff is spawned on the road with a lift (a negative `stretch`): the particle shader keeps its
  // centre at least SMOKE_LIFT × its size above that point and fades it toward it, so the growing quad never dips
  // into the road (the depth test cut it into hard-edged bands).
  const smokePuff = (cf, birth, side, over) => {
    E.frames.point(fr, cf.rearX, side * cf.rearHalf, 0, p3);
    const c = E.smoke;
    const drift = rs.range(-0.4, 0.4);
    alp.spawn(p3[0] + rs.range(-0.15, 0.15), p3[1], p3[2] + rs.range(-0.15, 0.15),
      fr.vx * 0.2 + fr.lx * drift, fr.vy * 0.2 + 0.6, fr.vz * 0.2 + fr.lz * drift,
      birth, rs.range(0.7, 1.1), 0.9, 2.8, c[0], c[1], c[2], 0.17 + 0.10 * clamp(over, 0, 1), c[0], c[1], c[2], 0,
      -0.05, 1.0, -SMOKE_LIFT, SPRITE.SMOKE, rs.next());
  };

  const slickSpray = (cf, birth) => {
    const w = Math.floor(rs.next() * 4);
    const front = w < 2;
    const side = (w & 1) ? -1 : 1;
    E.frames.point(fr, front ? cf.frontX : cf.rearX, side * (front ? cf.frontHalf : cf.rearHalf), E.dust ? 0 : 0.08, p3);
    const lat = rs.range(-3, 3);
    const upV = rs.range(1.2, 2.4);
    const vx = fr.vx * 0.35 + fr.lx * lat + fr.ux * upV;
    const vy = fr.vy * 0.35 + fr.ly * lat + fr.uy * upV;
    const vz = fr.vz * 0.35 + fr.lz * lat + fr.uz * upV;
    if (E.dust) {
      const c = E.dustCol;
      alp.spawn(p3[0], p3[1], p3[2], vx, vy, vz, birth, rs.range(0.5, 0.8), 0.35, 1.3, c[0], c[1], c[2], 0.3, c[0], c[1], c[2], 0,
        0.1, 1.6, -SMOKE_LIFT, SPRITE.SMOKE, rs.next());
    } else {
      const c = FX_COLORS.draft;
      add.spawn(p3[0], p3[1], p3[2], vx, vy, vz, birth, rs.range(0.3, 0.5), 0.1, 0.04,
        c[0] * 1.5, c[1] * 1.5, c[2] * 1.5, 1, c[0] * 0.6, c[1] * 0.6, c[2] * 0.6, 0, 1.0, 1.2, 0, SPRITE.DOT, rs.next());
    }
  };

  const stripMote = (cf, birth) => {
    const bx = rs.range(-2, 2);
    const by = rs.range(-1.1, 1.1);
    E.frames.point(fr, bx, by, 0.05, p3);
    // Toward the car centre and up, riding along with the car.
    const pull = 2.4;
    const c = FX_COLORS.volt;
    const rail = cf.c.color;
    add.spawn(p3[0], p3[1], p3[2],
      fr.vx - fr.bfx * bx * pull - fr.blx * by * pull + fr.ux * 2.4,
      fr.vy - fr.bfy * bx * pull - fr.bly * by * pull + fr.uy * 2.4,
      fr.vz - fr.bfz * bx * pull - fr.blz * by * pull + fr.uz * 2.4,
      birth, rs.range(0.32, 0.48), 0.16, 0.02, c[0] * 4, c[1] * 4, c[2] * 4, 1, rail.r * 3, rail.g * 3, rail.b * 3, 0,
      0, 0.05, 0, SPRITE.DOT, rs.next());
  };

  // Draft indicator (04 §8.3): air streaks rushing past the follower. They are born in a sleeve around the car
  // (both flanks and over the roof) rather than only ahead of its nose, where the chase camera cannot see them.
  const draftStreak = (cf, birth, draft) => {
    const where = rs.next();
    let by;
    let bz;
    if (where < 0.4) { by = rs.range(1.0, 1.6); bz = rs.range(0.25, 1.3); }
    else if (where < 0.8) { by = -rs.range(1.0, 1.6); bz = rs.range(0.25, 1.3); }
    else { by = rs.range(-0.9, 0.9); bz = rs.range(1.35, 1.8); }
    E.frames.point(fr, 2 + rs.range(0, 6), by, bz, p3);
    const c = FX_COLORS.draft;
    const k = 0.35;
    const g = 3.4 + 4.0 * draft;
    add.spawn(p3[0], p3[1], p3[2], fr.vx * k, fr.vy * k, fr.vz * k, birth, rs.range(0.3, 0.42), 0.24, 0.1,
      c[0] * g, c[1] * g, c[2] * g, 0.5 + 0.5 * draft, c[0] * g * 0.5, c[1] * g * 0.5, c[2] * g * 0.5, 0,
      0, 0.05, 2.6, SPRITE.STREAK, rs.next());
  };

  const boostEmber = (cf, birth, n, rate) => {
    const side = (n & 1) ? -1 : 1;
    // One ember per slot at the tail lights left a row of evenly spaced dots ("tracer rain"): each is shifted along
    // the car by up to ±0.6 of the spacing between embers, and drawn as a streak along its velocity.
    const speed = Math.sqrt(fr.vx * fr.vx + fr.vy * fr.vy + fr.vz * fr.vz);
    const along = rs.range(-0.6, 0.6) * speed / Math.max(rate, 1);
    E.frames.point(fr, cf.tailX + along, side * cf.tailHalf * rs.range(0.5, 1.05), cf.tailY + rs.range(-0.1, 0.1), p3);
    const rail = cf.trail || cf.c.color;
    const r = rail.r === undefined ? rail[0] : rail.r;
    const g = rail.g === undefined ? rail[1] : rail.g;
    const b = rail.b === undefined ? rail[2] : rail.b;
    const lat = rs.range(-3.5, 3.5);
    // Soft rather than small and hot: the boost screen's colour fringe splits tiny bright dots into red / green pairs.
    const size = rs.range(0.16, 0.3);
    add.spawn(p3[0], p3[1], p3[2],
      -fr.fx * 4 + fr.lx * lat + rs.range(-1, 1), -fr.fy * 4 + rs.range(-0.5, 3), -fr.fz * 4 + fr.lz * lat + rs.range(-1, 1),
      birth, rs.range(0.3, 0.6), size, size * 0.3, r * 3.2 + 0.35, g * 3.2 + 0.35, b * 3.2 + 0.35, 1, r * 1.6, g * 1.6, b * 1.6, 0,
      -0.2, 0.8, rs.range(0.35, 0.6), SPRITE.STREAK, rs.next());
  };

  // ---- helpers for bursts ----

  const hemi = (speed, out) => {
    const a = rs.next() * TAU;
    const cy = rs.next();
    const sy = Math.sqrt(1 - cy * cy);
    out[0] = Math.cos(a) * sy * speed;
    out[1] = cy * speed;
    out[2] = Math.sin(a) * sy * speed;
    return out;
  };
  const v3 = [0, 0, 0];
  const tickOf = (t) => Math.round(t * SLOT_HZ);
  const ring = (x, y, z, vx, vy, vz, birth, size0, size1, life, col, gain) => {
    add.spawn(x, y, z, vx, vy, vz, birth, life, size0, size1, col[0] * gain, col[1] * gain, col[2] * gain, 1,
      col[0] * gain * 0.4, col[1] * gain * 0.4, col[2] * gain * 0.4, 0, 0, 0.02, 0, SPRITE.RING, 0.5);
  };
  const railOf = (cf, out) => {
    out[0] = cf.c.color.r; out[1] = cf.c.color.g; out[2] = cf.c.color.b;
    // Keep very dark or very saturated glows readable as particles.
    const m = Math.max(out[0], out[1], out[2], 1e-3);
    if (m < 0.6) { const k = 0.6 / m; out[0] *= k; out[1] *= k; out[2] *= k; }
    return out;
  };
  const rail3 = [0, 0, 0];
  const STRIP_HOT = [0.85, 1, 0.55]; // volt lifted toward white
  const palette = [null, null, FX_COLORS.volt, FX_COLORS.white];

  const api = {
    rates,

    /**
     * Bind the emitters to a race.
     * @param {object} o `{ seed, rate, frames, track, WR, smoke:[r,g,b], dust:boolean, dustCol:[r,g,b] }`
     * @returns {void}
     */
    configure(o) {
      Object.assign(E, o);
    },

    /**
     * Run the continuous emitters of one car over the slots `first … last` (04 §8.3).
     * @param {object} cf the car's fx record
     * @param {object|null} snap the car's entry in the current snapshot (`onStrip`, `onSlick`)
     * @param {number} time render time of this frame
     * @param {number} first first slot index
     * @param {number} last last slot index
     * @returns {void}
     */
    continuous(cf, snap, time, first, last) {
      const st = cf.c.st;
      if (st.missing || st.removed || cf.c.isGhost) return;
      if (st.mode !== 'RACING' && st.mode !== 'FINISHED') return;
      const K = E.rate * cf.rateK;
      const edge = clamp(st.edge || 0, 0, 1);
      const over = clamp(st.over || 0, 0, 1);
      const phi = st.phi || 0;
      const absPhi = phi < 0 ? -phi : phi;
      const moving = st.v > 4;
      // 04's rate, × 1.5 for a view's car: its sparks are the picture (the additive pool has the room).
      const rSpark = moving && (edge > 0.05 || over > 0) ? (30 + 170 * edge + 250 * over) * K * (cf.isView ? 1.5 : 1) : 0;
      // 04's 12 + 30·over per wheel, × 1.5: at racing speed the puffs are laid 1–2 m apart and must overlap to read as smoke.
      const rSmoke = moving && absPhi > 12 ? (18 + 45 * over) * K : 0;
      const rSlick = moving && snap && snap.onSlick ? 30 * K : 0;
      const rStrip = moving && snap && snap.onStrip ? 30 * K : 0;
      const draft = clamp(st.draft || 0, 0, 1);
      // 04: 24·draft per second; raised (and given a floor) so the sleeve of streaks reads at a glance. Only a view's
      // car shows it: it is the player's draft indicator, and a pack of drafting AI cars made the screen noisy.
      const rDraft = moving && cf.isView && draft > 0.02 && !st.ghost ? (20 + 90 * draft) * K : 0;
      const rEmber = st.boosting ? 60 * K : 0;
      // Barrier scrape: the rear outer corner of the body swings out by the slide angle (04 §8.3).
      let rScrape = 0;
      let scrapeSide = 0;
      if (moving && absPhi > 14) {
        const rad = phi * Math.PI / 180;
        scrapeSide = phi > 0 ? -1 : 1; // phi > 0: nose left, tail to the right
        const lat = st.d - 3.4 * Math.sin(rad) + scrapeSide * 0.9 * Math.cos(rad);
        if (Math.abs(lat) > E.WR - 0.1) rScrape = 80 * K;
      }
      if (cf.isView) {
        rates.spark = rSpark; rates.smoke = rSmoke * 2; rates.ember = rEmber; rates.draft = rDraft;
        rates.strip = rStrip; rates.slick = rSlick; rates.scrape = rScrape;
      }
      if (rSpark + rSmoke + rSlick + rStrip + rDraft + rEmber + rScrape <= 0) return;
      const heat = edge + over;
      const seed = E.seed;
      for (let k = first; k <= last; k++) {
        const birth = k / SLOT_HZ;
        const age = time - birth > 0 ? time - birth : 0;
        E.frames.at(st, age, fr);
        let n = slotCount(rSpark, seed, key(cf, EM.SPARK), k);
        for (let j = 0; j < n; j++) { rs.seed(hash4(seed, key(cf, EM.SPARK), k, j)); guideSpark(cf, birth, heat); }
        if (rSpark > 0 && (cf.isView || (k & 1) === 0) && age < 0.08) { rs.seed(hash4(seed, key(cf, EM.FLARE), k, 0)); guideFlare(cf, birth, heat); }
        n = slotCount(rScrape, seed, key(cf, EM.SCRAPE), k);
        for (let j = 0; j < n; j++) { rs.seed(hash4(seed, key(cf, EM.SCRAPE), k, j)); scrapeSpark(cf, birth, scrapeSide); }
        for (let w = 0; w < 2; w++) {
          n = slotCount(rSmoke, seed, key(cf, EM.SMOKE + w), k);
          for (let j = 0; j < n; j++) { rs.seed(hash4(seed, key(cf, EM.SMOKE + w), k, j)); smokePuff(cf, birth, w ? -1 : 1, over); }
        }
        n = slotCount(rSlick, seed, key(cf, EM.SLICK), k);
        for (let j = 0; j < n; j++) { rs.seed(hash4(seed, key(cf, EM.SLICK), k, j)); slickSpray(cf, birth); }
        n = slotCount(rStrip, seed, key(cf, EM.STRIP), k);
        for (let j = 0; j < n; j++) { rs.seed(hash4(seed, key(cf, EM.STRIP), k, j)); stripMote(cf, birth); }
        n = slotCount(rDraft, seed, key(cf, EM.DRAFT), k);
        for (let j = 0; j < n; j++) { rs.seed(hash4(seed, key(cf, EM.DRAFT), k, j)); draftStreak(cf, birth, draft); }
        n = slotCount(rEmber, seed, key(cf, EM.EMBER), k);
        for (let j = 0; j < n; j++) { rs.seed(hash4(seed, key(cf, EM.EMBER), k, j)); boostEmber(cf, birth, k + j, rEmber); }
      }
    },

    /**
     * Ring pulse on the leader's tail while a follower is fully in its draft (04 §8.3): call once per slot that is a
     * multiple of 0.5 s.
     * @param {object} leader fx record of the car being drafted
     * @param {number} birth slot time
     * @param {number} age seconds between the slot and this frame
     * @returns {void}
     */
    draftPulse(leader, birth, age) {
      E.frames.at(leader.c.st, age, fr2);
      E.frames.point(fr2, -2.1, 0, 0.8, p3);
      ring(p3[0], p3[1], p3[2], fr2.vx, fr2.vy, fr2.vz, birth, 0.5, 2.4, 0.38, FX_COLORS.draft, 2.4);
    },

    /**
     * Bump sparks (04 §8.3) between the bumpers of two cars.
     * @param {object} rear fx record of the car behind
     * @param {object} front fx record of the car ahead
     * @param {number} closing closing speed, m/s
     * @param {number} at event time
     * @param {number} age seconds since the event
     * @param {number[]} [where] receives the contact point
     * @returns {void}
     */
    bump(rear, front, closing, at, age, where) {
      E.frames.at(rear.c.st, age, fr);
      E.frames.point(fr, 2.0, 0, 0.4, p3);
      const ax = p3[0];
      const ay = p3[1];
      const az = p3[2];
      E.frames.at(front.c.st, age, fr2);
      E.frames.point(fr2, -2.0, 0, 0.4, p3);
      const x = (ax + p3[0]) / 2;
      const y = (ay + p3[1]) / 2;
      const z = (az + p3[2]) / 2;
      if (where) { where[0] = x; where[1] = y; where[2] = z; }
      const n = Math.round(clamp(Math.round(4 * closing), 6, 40) * Math.max(0.5, E.rate));
      const tk = tickOf(at);
      const w = FX_COLORS.white;
      const g = FX_COLORS.gold;
      for (let j = 0; j < n; j++) {
        rs.seed(hash4(E.seed, key(rear, EM.BUMP), tk, j));
        // A cone of ±40° about the direction of travel, carried along with the cars.
        const sp = rs.range(4, 12);
        const yaw = rs.range(-0.7, 0.7);
        const pit = rs.range(-0.15, 0.7);
        const cf = Math.cos(yaw) * Math.cos(pit) * sp + fr.v * 0.55;
        const cl = Math.sin(yaw) * Math.cos(pit) * sp;
        const cu = Math.sin(pit) * sp;
        add.spawn(x, y, z, fr.fx * cf + fr.lx * cl + fr.ux * cu, fr.fy * cf + fr.ly * cl + fr.uy * cu, fr.fz * cf + fr.lz * cl + fr.uz * cu,
          at, rs.range(0.2, 0.4), 0.09, 0.03, w[0] * 6, w[1] * 6, w[2] * 6, 1, g[0] * 2, g[1] * 2, g[2] * 2, 0,
          1.2, 2.0, 1.1, SPRITE.STREAK, rs.next());
      }
      ring(x, y, z, fr.vx, fr.vy, fr.vz, at, 0.3, 2.2, 0.22, w, 3);
    },

    /**
     * Deslot burst (04 §8.3): 40 sparks, 12 debris flakes in the paint colours, one ring.
     * @param {object} cf fx record
     * @param {number} x event position (Three space)
     * @param {number} y
     * @param {number} z
     * @param {number} vx the car's velocity at the deslot
     * @param {number} vy
     * @param {number} vz
     * @param {number} at event time
     * @returns {void}
     */
    deslotBurst(cf, x, y, z, vx, vy, vz, at) {
      const tk = tickOf(at);
      const core = cf.sparkCore;
      const tail = cf.sparkPrism ? FX_COLORS.gold : cf.sparkTail;
      const nS = Math.round(40 * Math.max(0.5, E.rate));
      for (let j = 0; j < nS; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.DESLOT), tk, j));
        hemi(rs.range(5, 14), v3);
        add.spawn(x, y + 0.3, z, v3[0] + vx * 0.45, v3[1], v3[2] + vz * 0.45, at, rs.range(0.35, 0.8), 0.17, 0.05,
          core[0] * 6, core[1] * 6, core[2] * 6, 1.4, tail[0] * 3, tail[1] * 3, tail[2] * 3, 0.45, 1.6, 1.2, 1.4, SPRITE.STREAK, rs.next());
      }
      const nD = Math.round(12 * Math.max(0.5, E.rate));
      for (let j = 0; j < nD; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.DEBRIS), tk, j));
        const c = j % 3 === 2 ? cf.paint2 : cf.paint;
        alp.spawn(x + rs.range(-0.8, 0.8), y + 0.4, z + rs.range(-0.8, 0.8),
          vx * 0.75 + rs.range(-4, 4), vy * 0.75 + rs.range(2, 7), vz * 0.75 + rs.range(-4, 4),
          at, rs.range(1.1, 1.8), rs.range(0.22, 0.42), 0.2, c[0], c[1], c[2], 1, c[0], c[1], c[2], 0.35,
          1.3, 0.7, 0, SPRITE.RECT, rs.next());
      }
      railOf(cf, rail3);
      ring(x, y + 0.4, z, vx * 0.3, 0, vz * 0.3, at, 0.6, 5.5, 0.36, rail3, 3);
    },

    /**
     * Tumble bounce (04 §8.3): 8 white-gold sparks and a few flakes where the car hit.
     * @param {object} cf fx record
     * @param {number} x contact point
     * @param {number} y
     * @param {number} z
     * @param {number} strength 0 … 1
     * @param {number} at render time of the bounce
     * @param {number} n ordinal of the bounce (hash key)
     * @returns {void}
     */
    bounce(cf, x, y, z, strength, at, n) {
      const w = FX_COLORS.white;
      const g = FX_COLORS.gold;
      const tk = tickOf(at);
      const count = Math.round(8 * Math.max(0.5, E.rate));
      for (let j = 0; j < count; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.BOUNCE), tk + n * 7919, j));
        hemi(rs.range(2, 6) * (0.6 + strength), v3);
        add.spawn(x, y, z, v3[0], v3[1], v3[2], at, rs.range(0.25, 0.5), 0.09, 0.03,
          w[0] * 6, w[1] * 6, w[2] * 6, 0.6 + 0.6 * strength, g[0] * 2, g[1] * 2, g[2] * 2, 0, 1.5, 1.4, 1.1, SPRITE.STREAK, rs.next());
      }
      for (let j = 0; j < 3; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.BOUNCE), tk + n * 7919, 64 + j));
        hemi(rs.range(2, 5), v3);
        const c = j === 2 ? cf.paint2 : cf.paint;
        alp.spawn(x, y + 0.1, z, v3[0], v3[1] + 2, v3[2], at, rs.range(0.8, 1.3), 0.26, 0.16, c[0], c[1], c[2], 1, c[0], c[1], c[2], 0.35,
          1.3, 0.8, 0, SPRITE.RECT, rs.next());
      }
    },

    /**
     * The 16-dot puff as the tumbling car shrinks away (04 §8.6).
     * @param {object} cf fx record
     * @param {number} x
     * @param {number} y
     * @param {number} z
     * @param {number} at render time
     * @returns {void}
     */
    puff(cf, x, y, z, at) {
      railOf(cf, rail3);
      const tk = tickOf(at);
      for (let j = 0; j < 16; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.PUFF), tk, j));
        hemi(rs.range(2, 5), v3);
        if (j & 1) v3[1] = -v3[1] * 0.4;
        add.spawn(x, y, z, v3[0], v3[1], v3[2], at, rs.range(0.35, 0.6), 0.3, 0.04,
          rail3[0] * 3 + 0.4, rail3[1] * 3 + 0.4, rail3[2] * 3 + 0.4, 1, rail3[0], rail3[1], rail3[2], 0, 0.2, 2.2, 0, SPRITE.DOT, rs.next());
      }
    },

    /**
     * Re-slot touchdown (04 §8.3): one ring and 24 dots rising along the beam.
     * @param {object} cf fx record
     * @param {number} at event time
     * @returns {void}
     */
    reslot(cf, at) {
      E.frames.at(cf.c.st, 0, fr);
      E.frames.point(fr, 0, 0, 0.15, p3);
      railOf(cf, rail3);
      ring(p3[0], p3[1] + 0.2, p3[2], 0, 0, 0, at, 0.3, 5.0, 0.32, rail3, 3.2);
      const tk = tickOf(at);
      const n = Math.round(24 * Math.max(0.5, E.rate));
      for (let j = 0; j < n; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.RESLOT), tk, j));
        const a = rs.next() * TAU;
        const r = 1.25 * Math.sqrt(rs.next());
        add.spawn(p3[0] + Math.cos(a) * r, p3[1] + rs.range(0, 1.2), p3[2] + Math.sin(a) * r,
          rs.range(-0.4, 0.4), rs.range(4.5, 7.5), rs.range(-0.4, 0.4), at, rs.range(0.45, 0.9), 0.16, 0.02,
          rail3[0] * 3 + 0.3, rail3[1] * 3 + 0.3, rail3[2] * 3 + 0.3, 1, rail3[0] * 1.5, rail3[1] * 1.5, rail3[2] * 1.5, 0,
          0, 0.3, 0, SPRITE.DOT, rs.next());
      }
    },

    /**
     * A boost cell filled (04 §8.3): one ring and 12 dots that ride along with the car.
     * @param {object} cf fx record
     * @param {number} at event time
     * @param {number} age seconds since the event
     * @returns {void}
     */
    cellFilled(cf, at, age) {
      E.frames.at(cf.c.st, age, fr);
      E.frames.point(fr, 0, 0, 0.55, p3);
      railOf(cf, rail3);
      ring(p3[0], p3[1], p3[2], fr.vx, fr.vy, fr.vz, at, 1.0, 4.0, 0.3, rail3, 3);
      const tk = tickOf(at);
      for (let j = 0; j < 12; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.CELL), tk, j));
        const a = (j / 12) * TAU + rs.range(-0.15, 0.15);
        const cx = Math.cos(a) * 5;
        const cl = Math.sin(a) * 5;
        add.spawn(p3[0], p3[1], p3[2], fr.vx + fr.fx * cx + fr.lx * cl, fr.vy + fr.fy * cx + fr.ly * cl + 0.8, fr.vz + fr.fz * cx + fr.lz * cl,
          at, rs.range(0.3, 0.45), 0.18, 0.03, rail3[0] * 3 + 0.3, rail3[1] * 3 + 0.3, rail3[2] * 3 + 0.3, 1, rail3[0] * 2, rail3[1] * 2, rail3[2] * 2, 0,
          0, 0.05, 0, SPRITE.DOT, rs.next());
      }
    },

    /**
     * Charge-strip pickup: the moment the car rolls onto a strip, a volt ring and a spray of motes.
     * @param {object} cf fx record
     * @param {number} at event time
     * @param {number} age seconds since the event
     * @returns {void}
     */
    stripEnter(cf, at, age) {
      E.frames.at(cf.c.st, age, fr);
      E.frames.point(fr, 0.4, 0, 0.3, p3);
      // The strip itself is painted in volt: the pickup flashes white-hot first so it reads on top of it.
      const c = FX_COLORS.volt;
      ring(p3[0], p3[1], p3[2], fr.vx, fr.vy, fr.vz, at, 0.6, 3.6, 0.32, STRIP_HOT, 3.5);
      const tk = tickOf(at);
      for (let j = 0; j < 20; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.STRIPIN), tk, j));
        const lat = rs.range(-1, 1);
        E.frames.point(fr, rs.range(-1.6, 1.8), lat, 0.06, p3);
        add.spawn(p3[0], p3[1], p3[2], fr.vx * rs.range(0.82, 1.0) - fr.blx * lat * 1.5, fr.vy + rs.range(3, 7), fr.vz * rs.range(0.82, 1.0) - fr.blz * lat * 1.5,
          at, rs.range(0.4, 0.7), 0.24, 0.03, c[0] * 3 + 1.4, c[1] * 3 + 1.4, c[2] * 3 + 1.4, 1, c[0] * 2.5, c[1] * 2.5, c[2] * 2.5, 0.5, 0.3, 0.1, 0, SPRITE.DOT, rs.next());
      }
    },

    /**
     * Perfect launch (04 §8.8): 20 volt dots from the rear wheels.
     * @param {object} cf fx record
     * @param {number} at event time
     * @returns {void}
     */
    launch(cf, at) {
      E.frames.at(cf.c.st, 0, fr);
      const c = FX_COLORS.volt;
      const tk = tickOf(at);
      for (let j = 0; j < 20; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.LAUNCH), tk, j));
        E.frames.point(fr, cf.rearX, ((j & 1) ? -1 : 1) * cf.rearHalf, 0.1, p3);
        const back = rs.range(3, 9);
        const lat = rs.range(-1.5, 1.5);
        const upV = rs.range(1, 3.5);
        add.spawn(p3[0], p3[1], p3[2], -fr.bfx * back + fr.blx * lat + fr.ux * upV, -fr.bfy * back + fr.bly * lat + fr.uy * upV, -fr.bfz * back + fr.blz * lat + fr.uz * upV,
          at + rs.range(0, 0.12), rs.range(0.4, 0.7), 0.2, 0.03, c[0] * 4, c[1] * 4, c[2] * 4, 1, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5, 0,
          0.8, 1.4, 0, SPRITE.DOT, rs.next());
      }
    },

    /**
     * Confetti (04 §8.7) from one cannon: half of the pieces at once, half 0.25 s later.
     * @param {object} cf fx record of the finisher (paint colours)
     * @param {number} x cannon position (Three space)
     * @param {number} y
     * @param {number} z
     * @param {object} line frame of the road at the cannon (`createCarFrames().road`): pieces fly up, along ±5 m/s
     * @param {number} inward +1 when the track centre is to the cannon's left, −1 when it is to its right
     * @param {number} count pieces from this cannon
     * @param {number} at event time
     * @param {number} salt cannon ordinal (hash key)
     * @param {number} [upMin] launch speed range, m/s (04: 14 … 22)
     * @param {number} [upMax]
     * @returns {void}
     */
    confetti(cf, x, y, z, line, inward, count, at, salt, upMin = 14, upMax = 22) {
      const tk = tickOf(at);
      palette[0] = cf.paint;
      palette[1] = cf.paint2;
      for (let j = 0; j < count; j++) {
        rs.seed(hash4(E.seed, key(cf, EM.CONFETTI) + salt * 4096, tk, j));
        const side = inward * rs.range(3, 8);
        const along = rs.range(-5, 5);
        const upV = rs.range(upMin, upMax);
        const c = palette[Math.floor(rs.next() * 4) & 3];
        const birth = at + (j >= count / 2 ? 0.25 : 0) + rs.range(0, 0.06);
        alp.spawn(x, y + 0.2, z, line.lx * side + line.fx * along, upV, line.lz * side + line.fz * along,
          birth, 3.5, 0.5, 0.5, c[0], c[1], c[2], 1, c[0], c[1], c[2], 0.55, 0.6, 0.9, 0, SPRITE.RECT, rs.next());
      }
    },
  };
  return api;
}
