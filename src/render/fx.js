// Voltline render — the effects system (04 §8) and the camera director hookup (04 §9.4–§9.6).
//
//   registerFx(renderer)   creates the system, adds it with renderer.addSystem and leaves it at `renderer.fx`
//   createFx(renderer)     the system only: { group, load, frame, unload, setTier, dispose, info, options, … }
//
// Everything here is driven by the interpolated snapshot, the event list and render time (= interpolated sim
// time). Nothing feeds back into the sim. Rules this module keeps:
//   - pooled: two particle pools, three ribbon meshes, one beam mesh, one blade mesh; all buffers are allocated
//     when the system is created and nothing is allocated inside `frame`;
//   - reproducible: particle counts and random numbers are hashes of (race seed, car, emitter, 1/120 s slot);
//     particle motion, boost trails, fades and flashes are closed-form in render time; after a jump in time the
//     last second of continuous emission is re-created from the current snapshot (see fx/sched.js).
//
// Draw calls added to a frame (each only while it has something to show): skid marks 1, ribbons (boost trails +
// lane traces) 1, flipper blades 1, alpha particles 1, additive particles 1, re-slot beams 1, tunnel / pinch 1.

import { createParticles, PARTICLE_BUDGET } from './fx/particles.js';
import { createEmitters } from './fx/emitters.js';
import { createSkids, createRibbons, SKID } from './fx/ribbons.js';
import { createReslot } from './fx/reslot.js';
import { createTrackExtras } from './fx/extras.js';
import { createCarFrames, newFrame } from './fx/carframe.js';
import { SLOT_HZ, PREWARM_S, slotRange, stepKind, boostEnvelope, hash01 } from './fx/sched.js';
import { createDirector } from './cameras.js';
import { resolveSpark, resolveTrail, resolvePaint, defaultLook } from './cosmetics.js';

const MAX_CARS = 8;
const FX_TAIL_PRISM = [1, 0.578, 0.047]; // gold: the road glow of prismatic sparks
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Defaults of `fx.options` (all can be changed at run time with `setOptions`). */
export const FX_DEFAULTS = Object.freeze({
  intro: true, // play the fly-in over the first 2.1 s of the countdown (single view only)
  deslotCamera: true, // 04 §9.4
  countdownDim: 0.25, // final-pass dim until GO (04 §8.8)
  topSpeedLines: 0.35, // gain of the speed lines at top speed without boost (04 §8.5 says 0.6; see docs/status/fx.md)
  flash: 1, // scales every screen flash (the "reduce flashing" setting would pass 0.3)
});

/**
 * Create the effects system for a renderer. Add it with `renderer.addSystem(system)` (or use `registerFx`).
 * @param {object} renderer from `createRenderer` (uses `THREE`, `shared`)
 * @param {object} [opts] overrides of `FX_DEFAULTS`
 * @returns {object} the system: `{ group, load, frame, unload, setTier, dispose, info, options, setOptions,
 *   playIntro, skipIntro, stats, director }`
 */
export function createFx(renderer, opts = {}) {
  const THREE = renderer.THREE;
  const shared = renderer.shared;
  const options = { ...FX_DEFAULTS, ...opts };
  if (typeof opts.flash === 'number' && typeof renderer.setFlashScale === 'function') renderer.setFlashScale(opts.flash);
  const particles = createParticles(THREE, shared);
  const emit = createEmitters(particles);
  const skids = createSkids(THREE, shared);
  const ribbons = createRibbons(THREE, shared);
  const reslot = createReslot(THREE, shared);
  const group = new THREE.Group();
  group.name = 'fx';
  group.add(skids.mesh, ribbons.mesh, ribbons.blades, particles.alpha.mesh, particles.additive.mesh, reslot.beams);

  const info = {
    tier: 'high', rate: 1, additiveCapacity: PARTICLE_BUDGET.high.additive, alphaCapacity: PARTICLE_BUDGET.high.alpha,
    additiveSpawned: 0, alphaSpawned: 0, additiveOverwritten: 0, alphaOverwritten: 0,
    skidSegments: 0, trails: 0, wakes: 0, traces: 0, blades: 0, draws: 0, maxDraws: 6, extrasTriangles: 0, tunnels: 0, pinches: 0,
    tracksideCameras: 0, intro: false, camera: ['none', 'none'], frames: 0, prewarms: 0,
  };

  // ---- per-car and per-view records: allocated once, reused for every race ----
  const newCar = (index) => ({
    index, c: null, isView: false, rateK: 0.5,
    sparkCore: [1, 1, 1], sparkTail: [1, 0.578, 0.047], sparkPrism: false, sparkStyle: 'streak',
    paint: [1, 1, 1], paint2: [0.2, 0.2, 0.2], trailCol: [0, 0, 0], trail: null,
    rearX: -1.25, rearHalf: 0.8, frontX: 1.25, frontHalf: 0.8, tailX: -2.0, tailY: 0.5, tailHalf: 0.6,
    boostFireAt: -Infinity, boostEndAt: -Infinity, boostFx: 0,
    deslotAt: -1, deslotT: 1.8, reslotAt: -1e9, ghostEndAt: -1e9, puffDone: false, holoOn: false, bounces: 0,
    tumY: 0, tumVy: 0, tumVyPrev: 0, tumT: -1, popOn: false, elimAt: -1, elimDone: false,
  });
  const carFx = Array.from({ length: MAX_CARS }, (_, i) => newCar(i));
  const byId = new Map();
  let nCars = 0;
  const newView = () => ({ flashAt: -1e9, flashAmt: 0, flashDur: 0.08, fr: 1, fg: 1, fb: 1 });
  const viewFx = [newView(), newView()];
  const dyn = { at: -1e9, dur: 0.2, x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, intensity: 1, radius: 12 };

  let ctx = null;
  let frames = null;
  let director = null;
  let extras = null;
  let lastTime = null;
  let tierName = 'high';
  let finale = false;
  const range = { first: 0, last: -1 };
  const fr = newFrame();
  const lineFr = newFrame();
  const p3 = [0, 0, 0];
  const colTmp = new THREE.Color();
  const dirArgs = { mode: 'chase', time: 0, dt: 0, realDt: 0, car: null, nViews: 1, state: 'RUNNING', autoIntro: true };

  const setLinear = (out, hex) => {
    colTmp.set(hex);
    out[0] = colTmp.r; out[1] = colTmp.g; out[2] = colTmp.b;
    return out;
  };

  const applyTier = (name) => {
    tierName = PARTICLE_BUDGET[name] ? name : 'med';
    info.rate = particles.setTier(tierName);
    info.tier = tierName;
    info.additiveCapacity = particles.additive.capacity;
    info.alphaCapacity = particles.alpha.capacity;
    skids.setLow(tierName === 'low');
    emit.configure({ rate: info.rate });
  };

  // One flash per view and one dynamic pool: the most recent wins (an older effect never replaces a newer one).
  const fireFlash = (vi, amount, dur, r, g, b, at) => {
    const v = viewFx[vi];
    if (at < v.flashAt) return;
    v.flashAt = at; v.flashAmt = amount * options.flash; v.flashDur = dur; v.fr = r; v.fg = g; v.fb = b;
  };
  const firePool = (x, y, z, r, g, b, intensity, radius, at, dur) => {
    if (at < dyn.at) return;
    dyn.at = at; dyn.dur = dur; dyn.x = x; dyn.y = y; dyn.z = z; dyn.r = r; dyn.g = g; dyn.b = b;
    dyn.intensity = intensity; dyn.radius = radius;
  };
  const viewOfCar = (fctx, c) => {
    for (let vi = 0; vi < fctx.nViews; vi++) if (fctx.views[vi].car === c) return vi;
    return -1;
  };

  // Callbacks of the re-slot sequencer (bound once).
  const hooks = {
    puff(cf, x, y, z, at) { emit.puff(cf, x, y, z, at); },
    bounce(cf, x, y, z, strength, at, n) { emit.bounce(cf, x, y, z, strength, at, n); },
    trauma(cf, amount) {
      if (!sys.fctx) return;
      const vi = viewOfCar(sys.fctx, cf.c);
      if (vi >= 0 && sys.fctx.views[vi].rig) sys.fctx.views[vi].rig.addTrauma(amount);
    },
  };

  const clearAll = () => {
    particles.additive.clear();
    particles.alpha.clear();
    skids.clear();
    ribbons.clear();
    for (let i = 0; i < MAX_CARS; i++) {
      const cf = carFx[i];
      cf.boostFireAt = -Infinity; cf.boostEndAt = -Infinity; cf.boostFx = 0;
      reslot.reset(cf);
    }
    for (let i = 0; i < 2; i++) viewFx[i].flashAt = -1e9;
    dyn.at = -1e9;
    if (director) director.reset();
  };

  const onEvent = (fctx, e, time) => {
    const type = e.type;
    // When it happened: `simTime` is the step time of every event; `time` is the lap time on `lap`, the total time
    // on `finish` and the sector time on `sector` (DECISIONS 2026-12-12), so it is only a fallback.
    const at = typeof e.simTime === 'number' ? e.simTime : e.time;
    if (type === 'bump') {
      if (e.kind !== 'bump') return;
      const rear = byId.get(e.rear);
      const front = byId.get(e.front);
      if (!rear || !front) return;
      const age = Math.max(0, time - at);
      emit.bump(rear, front, e.closing || 0, at, age, p3);
      const k = clamp((e.closing || 0) / 8, 0.3, 1);
      firePool(p3[0], p3[1], p3[2], 1, 0.85, 0.6, 0.9 * k, 9, at, 0.16);
      for (let vi = 0; vi < fctx.nViews; vi++) {
        const vc = fctx.views[vi].car;
        if (vc === rear.c || vc === front.c) fireFlash(vi, 0.05 * k, 0.07, 1, 0.95, 0.85, at);
      }
      return;
    }
    const cf = byId.get(e.car);
    if (!cf) return;
    const c = cf.c;
    const age = Math.max(0, time - at);
    if (type === 'deslot') {
      const T = fctx.cur && fctx.cur.deslotTime > 0 ? fctx.cur.deslotTime : 1.8;
      reslot.onDeslot(cf, at, T);
      if (e.pos) {
        const tg = e.tangent || { x: 1, y: 0, z: 0 };
        const v = e.v || 0;
        emit.deslotBurst(cf, e.pos.x, e.pos.z, -e.pos.y, tg.x * v, (tg.z || 0) * v, -tg.y * v, at);
      }
      const vi = viewOfCar(fctx, c);
      if (vi >= 0) {
        fireFlash(vi, 0.07, 0.09, 1, 0.9, 0.8, at);
        if (options.deslotCamera && director) director.onDeslot(vi, fctx.views[vi].camera, e, at, T);
      }
    } else if (type === 'reslot') {
      reslot.onReslot(cf, at);
      emit.reslot(cf, at);
      frames.at(c.st, 0, fr);
      frames.point(fr, 0, 0, 0.3, p3);
      firePool(p3[0], p3[1], p3[2], c.color.r, c.color.g, c.color.b, 1.2, 12, at, 0.2);
    } else if (type === 'ghostEnd') {
      reslot.onGhostEnd(cf, at);
    } else if (type === 'boostFire') {
      cf.boostFireAt = at;
      cf.boostEndAt = -Infinity;
    } else if (type === 'boostEnd') {
      cf.boostEndAt = at;
    } else if (type === 'cellFilled') {
      emit.cellFilled(cf, at, age);
    } else if (type === 'stripEnter') {
      emit.stripEnter(cf, at, age);
    } else if (type === 'launch') {
      if (e.kind === 'PERFECT') emit.launch(cf, at);
    } else if (type === 'laneStart') {
      ribbons.laneStart(cf, e.from, e.to, time);
    } else if (type === 'laneEnd') {
      ribbons.laneEnd(cf, !!e.aborted, time);
    } else if (type === 'sideRub') {
      ribbons.laneAbort(cf, time);
    } else if (type === 'eliminated') {
      cf.elimAt = at;
      cf.elimDone = false;
    } else if (type === 'lap') {
      const vi = viewOfCar(fctx, c);
      if (vi >= 0) {
        fireFlash(vi, 0.05, 0.08, 1, 1, 1, at);
        // Stand-in for "the chequer lights × 2 for 0.3 s" (the road shader is not this module's): a white pool on the line.
        frames.road(0, 0, lineFr);
        firePool(lineFr.gx, lineFr.gy, lineFr.gz, 1, 1, 1, 0.9, 10, at, 0.3);
      }
    } else if (type === 'finish') {
      const vi = viewOfCar(fctx, c);
      if (vi >= 0 && (e.pos || 99) <= 3 && ctx.geom.gantry && ctx.geom.gantry.cannons) {
        // 04 §8.7 fires 240 pieces from the two gantry posts. The finisher's own cameras look down the track and
        // have the gantry behind them by then, so a quarter of the pieces go from the posts and the rest from the
        // barrier tops 45 m and 90 m further on, launched low and timed so the car drives through them.
        const g = ctx.geom.gantry;
        const base = (tierName === 'low' ? 80 : tierName === 'med' ? 160 : 240) * (finale && tierName === 'high' ? 2 : 1);
        const post = Math.floor(base / 8);
        const road = Math.floor((base - 2 * post) / 4);
        frames.road(g.s, 0, lineFr);
        emit.confetti(cf, g.cannons[0][0], g.cannons[0][1], g.cannons[0][2], lineFr, -1, post, at, 0);
        emit.confetti(cf, g.cannons[1][0], g.cannons[1][1], g.cannons[1][2], lineFr, 1, post, at, 1);
        firePool(lineFr.gx, lineFr.gy, lineFr.gz, 1, 0.95, 0.8, 1.3, 26, at, 0.6);
        const wb = ctx.geom.dims.WB - 0.1;
        for (let k = 0; k < 2; k++) {
          for (let side = 0; side < 2; side++) {
            const sgn = side ? -1 : 1;
            frames.road(g.s + 45 * (k + 1), sgn * wb, lineFr);
            const n = k === 1 && side === 1 ? base - 2 * post - 3 * road : road;
            emit.confetti(cf, lineFr.gx, lineFr.gy + 0.6, lineFr.gz, lineFr, -sgn, n, at + (k === 0 ? 0.15 : 1.0), 2 + k * 2 + side, 7, 12);
          }
        }
      }
    }
  };

  const sys = {
    /** Everything the effects draw; the renderer hides it while it captures the environment cube. */
    group,
    /** Set by the app's plugin loader convention: false = "please call renderer.addSystem(this)". */
    added: false,
    info,
    options,
    /** The parts, for tools and tests: `{ particles, skids, ribbons, reslot, emit }`. */
    parts: { particles, skids, ribbons, reslot, emit },
    /** The frame context of the frame being built (for the sequencer callbacks). */
    fctx: null,
    /** The camera director of the loaded race (null before `load`). */
    get director() { return director; },

    /**
     * Change options at run time (see `FX_DEFAULTS`).
     * @param {object} o
     * @returns {void}
     */
    setOptions(o) {
      Object.assign(options, o);
      // One "Reduce flashing" switch for every full-screen flash: the renderer's own GO / boost flashes too.
      if (o && typeof o.flash === 'number' && typeof renderer.setFlashScale === 'function') renderer.setFlashScale(o.flash);
    },

    /**
     * Play the intro fly-in in real time from now (04 §9.5), for a caller that holds the race on the grid.
     * @param {number} [seconds] 3.2 by default; 1.2 for restarts and retries
     * @returns {void}
     */
    playIntro(seconds) {
      if (director) director.playIntro(seconds, 0);
    },

    /** Skip the intro of the loaded race (a tap). */
    skipIntro() {
      if (director) director.skipIntro(0);
    },

    /**
     * Live particle counts and budgets (walks the pools: debug and tests, not per frame).
     * @param {number} [time] render time (default: the last frame's)
     * @returns {object}
     */
    stats(time) {
      const t = time === undefined ? (lastTime === null ? 0 : lastTime) : time;
      return {
        tier: tierName, rate: info.rate,
        additive: { capacity: particles.additive.capacity, alive: particles.additive.alive(t), spawned: particles.additive.stats.spawned, overwritten: particles.additive.stats.overwritten },
        alpha: { capacity: particles.alpha.capacity, alive: particles.alpha.alive(t), spawned: particles.alpha.stats.spawned, overwritten: particles.alpha.stats.overwritten },
        skidSegments: skids.stats.segments, trails: ribbons.stats.trails, wakes: ribbons.stats.wakes, traces: ribbons.stats.traces, blades: ribbons.stats.blades,
        draws: info.draws, rates: { ...emit.rates },
      };
    },

    /**
     * A race was loaded: bind to its track, cars, venue and tier.
     * @param {object} c the renderer's race context (`track, geom, style, tier, seed, cars, venue, scene`)
     * @returns {void}
     */
    load(c) {
      if (ctx) sys.unload();
      ctx = c;
      const track = c.track;
      frames = createCarFrames(track);
      finale = (track.venue || '') === 'finale' || (c.style && c.style.id === 'finale');
      applyTier(c.tier && c.tier.name);
      const dust = !!(c.style.slick && /sand|dust/i.test(c.style.slick.name || ''));
      emit.configure({
        seed: (c.seed | 0) || 1, frames, track, WR: c.geom.dims.WR,
        smoke: setLinear([0, 0, 0], c.style.smoke || '#8A8F9A'), dust, dustCol: setLinear([0, 0, 0], '#C9A574'),
      });
      skids.load(frames);
      ribbons.load(frames, track);
      reslot.load(frames, hooks);
      byId.clear();
      nCars = Math.min(MAX_CARS, c.cars.length);
      for (let i = 0; i < nCars; i++) {
        const car = c.cars[i];
        const cf = carFx[i];
        cf.c = car;
        cf.isView = false;
        cf.rateK = 0.5;
        const spec = car.spec || {};
        const sp = resolveSpark(spec.spark);
        setLinear(cf.sparkCore, sp.core || '#FFFFFF');
        cf.sparkPrism = !sp.tail;
        if (sp.tail) setLinear(cf.sparkTail, sp.tail);
        cf.sparkStyle = sp.style || 'streak';
        const dl = defaultLook(spec.carId);
        setLinear(cf.paint, resolvePaint(spec.paint === undefined || spec.paint === null ? dl.paint : spec.paint, dl.paint).color);
        setLinear(cf.paint2, resolvePaint(spec.paint2 === undefined || spec.paint2 === null ? dl.paint2 : spec.paint2, dl.paint2).color);
        const tr = resolveTrail(spec.trail);
        cf.trail = tr && tr.color ? setLinear(cf.trailCol, tr.color) : null;
        const def = car.obj && car.obj.def;
        if (def && def.wheels) {
          cf.rearX = def.wheels.rear.x; cf.rearHalf = def.wheels.rear.track / 2;
          cf.frontX = def.wheels.front.x; cf.frontHalf = def.wheels.front.track / 2;
        } else {
          cf.rearX = -1.25; cf.rearHalf = 0.8; cf.frontX = 1.25; cf.frontHalf = 0.8;
        }
        const tails = car.obj && car.obj.spec && car.obj.spec.tail;
        cf.tailX = -2.0; cf.tailY = 0.5; cf.tailHalf = 0.6;
        if (tails && tails.length) {
          let x = 0;
          let y = 0;
          let z = 0;
          for (const t of tails) { x = Math.min(x, t[0]); y += t[1]; z = Math.max(z, Math.abs(t[2])); }
          cf.tailX = x; cf.tailY = y / tails.length; cf.tailHalf = Math.max(0.3, z);
        }
        byId.set(car.id, cf);
      }
      for (let i = nCars; i < MAX_CARS; i++) carFx[i].c = null;
      director = createDirector(THREE, track, c.geom.dims, {
        colliders: (c.venue && c.venue.colliders) || [], supports: c.geom.supports || [], signs: c.geom.signs || [],
      });
      info.tracksideCameras = director.sites.length;
      info.intro = director.intro.ok;
      extras = createTrackExtras(THREE, shared, track, c.geom.dims, c.style);
      if (extras) group.add(extras.mesh);
      info.extrasTriangles = extras ? extras.triangles : 0;
      info.tunnels = extras ? extras.tunnels : 0;
      info.pinches = extras ? extras.pinches : 0;
      clearAll();
      lastTime = null;
      c.scene.add(group);
    },

    /**
     * One frame: called by the renderer after the cars are posed and the cameras placed, before anything is drawn.
     * @param {object} fctx `{ time, dt, realDt, events, cars, views, nViews, cur, prev, alpha }`
     * @returns {void}
     */
    frame(fctx) {
      if (!ctx) return;
      sys.fctx = fctx;
      const time = fctx.time;
      const cur = fctx.cur;
      const kind = stepKind(lastTime, time);
      if (kind === 'rewind') clearAll();
      const jumped = kind === 'first' || kind === 'jump' || kind === 'rewind';
      if (jumped) info.prewarms++;
      const tFrom = jumped ? time - PREWARM_S : lastTime;

      // Which cars are a view's car this frame (full emission rate, deslot camera, screen effects).
      for (let i = 0; i < nCars; i++) { carFx[i].isView = false; carFx[i].rateK = 0.5; }
      for (let vi = 0; vi < fctx.nViews; vi++) {
        const vc = fctx.views[vi].car;
        if (!vc) continue;
        const cf = byId.get(vc.id);
        if (cf && cf.c === vc) { cf.isView = true; cf.rateK = 1; }
      }

      // 1. Events.
      const events = fctx.events;
      for (let i = 0; i < events.length; i++) onEvent(fctx, events[i], time);

      // 2. Continuous emitters over the slots of this frame's time window, skid marks, boost trails.
      slotRange(tFrom, time, range);
      if (range.last - range.first > PREWARM_S * SLOT_HZ + 2) range.first = range.last - Math.round(PREWARM_S * SLOT_HZ);
      reslot.begin();
      for (let i = 0; i < nCars; i++) {
        const cf = carFx[i];
        const c = cf.c;
        const st = c.st;
        if (st.missing) continue;
        const snap = cur.cars[c.snapIndex] && cur.cars[c.snapIndex].id === c.id ? cur.cars[c.snapIndex] : null;
        // Draft indicator: streaks around the follower (emitters), a wake between the two cars, and a ring on the
        // leader's tail every 0.5 s while the follower is fully tucked in.
        const leader = snap && snap.draftTarget && st.draft > 0.02 ? byId.get(snap.draftTarget) || null : null;
        if (range.last >= range.first) {
          emit.continuous(cf, snap, time, range.first, range.last);
          // The pulse is for the follower's eyes: only when the follower is a view's car.
          if (leader && st.draft >= 0.95 && cf.isView) {
            for (let k = Math.ceil(range.first / 60) * 60; k <= range.last; k += 60) {
              emit.draftPulse(leader, k / SLOT_HZ, Math.max(0, time - k / SLOT_HZ));
            }
          }
        }
        ribbons.wake(cf, cf.isView ? leader : null, st.draft || 0, time);
        if (c.warped) { skids.cut(cf); ribbons.laneEnd(cf, false, time); }
        skids.update(cf, time, jumped);
        // `c.camFade`: faded in every view (the renderer decides it after this system runs: last frame's value).
        cf.boostFx = c.isGhost || c.camFade ? 0 : boostEnvelope(time, !!st.boosting, cf.boostFireAt, cf.boostEndAt);
        ribbons.trail(cf, cf.boostFx, time - cf.boostFireAt);
        reslot.update(cf, time);
      }
      ribbons.update(time);

      // 3. Cameras and screen treatment per view.
      let boostPool = null;
      let sparkPool = null;
      for (let vi = 0; vi < fctx.nViews; vi++) {
        const vo = fctx.views[vi];
        const vc = vo.car;
        const cf = vc ? byId.get(vc.id) : null;
        const a = dirArgs;
        a.mode = vo.rig ? vo.rig.mode : 'chase';
        a.time = time; a.dt = fctx.dt; a.realDt = fctx.realDt; a.car = vc || null; a.nViews = fctx.nViews;
        a.state = cur.state; a.autoIntro = !!options.intro;
        const cam = director ? director.frame(vi, vo, a) : 'none';
        info.camera[vi] = cam;
        if (cf && vc) {
          const st = vc.st;
          const cine = cam === 'trackside' || cam === 'intro';
          // The camera's share of the screen treatment (chase 1, far 0.5, overhead 0: 04 §9.3), top-speed lines included.
          const camK = cine ? 0 : vo.rig && vo.rig.focus && typeof vo.rig.focus.fx === 'number' ? vo.rig.focus.fx : 1;
          const bfx = cf.boostFx * camK;
          vo.boostFx = bfx;
          const top = st.mode === 'RACING' ? camK * options.topSpeedLines * clamp((st.v / (vc.vTop || 60) - 0.88) / 0.12, 0, 1) : 0;
          vo.speedFx = bfx > top ? bfx : top;
          if (cf.boostFx > 0.01 && vi === 0) boostPool = cf;
          if (vi === 0 && !cine && st.mode === 'RACING' && st.v > 4 && ((st.edge || 0) > 0.05 || (st.over || 0) > 0)) sparkPool = cf;
        }
        // Flash: the larger of the core's and ours, in our colour when ours wins.
        const vf = viewFx[vi];
        const u = (time - vf.flashAt) / vf.flashDur;
        const mine = u >= 0 && u < 1 ? vf.flashAmt * (1 - u) : 0;
        if (mine > (vo.flashAmt || 0)) {
          vo.flashAmt = mine;
          vo.flash[0] = vf.fr; vo.flash[1] = vf.fg; vo.flash[2] = vf.fb;
        } else {
          vo.flash[0] = 1; vo.flash[1] = 1; vo.flash[2] = 1;
        }
        // Countdown dim (04 §8.8): 0.25 until GO, gone 0.25 s after.
        if (options.countdownDim > 0) {
          let d = 0;
          if (cur.state === 'COUNTDOWN' || cur.state === 'GRID') d = options.countdownDim;
          else if (time >= 0 && time < 0.25) d = options.countdownDim * (1 - time / 0.25);
          if (d > (vo.dim || 0)) vo.dim = d;
        }
      }

      // Streaks are drawn as the camera sees them move: a chase camera travels with its car, a cine camera stands still.
      {
        const vc0 = fctx.views[0].car;
        const moving = vc0 && info.camera[0] === 'none' && vc0.st.mode !== 'DESLOTTED';
        if (moving) {
          frames.at(vc0.st, 0, fr);
          particles.camVel.set(fr.vx, fr.vy, fr.vz);
        } else {
          particles.camVel.set(0, 0, 0);
        }
      }

      // 4. Dynamic light pool (slot 5): the most recent flash wins; otherwise the boost burst of view 0's car.
      const pPos = shared.uPoolPos.value[5];
      const pCol = shared.uPoolCol.value[5];
      const du = (time - dyn.at) / dyn.dur;
      if (du >= 0 && du < 1) {
        const k = dyn.intensity * (1 - du);
        pPos.set(dyn.x, dyn.y, dyn.z);
        pCol.set(dyn.r * k, dyn.g * k, dyn.b * k);
        shared.uPoolR.value[5] = dyn.radius;
      } else if (boostPool) {
        const c = boostPool.c;
        frames.at(c.st, 0, fr);
        frames.point(fr, -1, 0, 0.3, p3);
        const k = boostPool.boostFx;
        pPos.set(p3[0], p3[1], p3[2]);
        pCol.set(c.color.r * k, c.color.g * k, c.color.b * k);
        shared.uPoolR.value[5] = 14;
      } else if (sparkPool) {
        // The guide sparks light the road and the car's flank in their tail colour, brighter the deeper into the
        // edge (a flicker from the hashed slot keeps it alive). Centred a little behind the guide, to the outside.
        const st = sparkPool.c.st;
        const heat = clamp((st.edge || 0) + (st.over || 0), 0, 1.5);
        const flick = 1 + (0.36 * hash01(ctx.seed | 0, sparkPool.index, Math.floor(time * 30), 7) - 0.18) * Math.min(1, options.flash);
        const k = (0.28 + 0.55 * heat) * flick;
        frames.at(st, 0, fr);
        frames.point(fr, 0.3, -Math.sign(st.phi || 1) * 0.9, 0.2, p3);
        const t = sparkPool.sparkPrism ? FX_TAIL_PRISM : sparkPool.sparkTail;
        pPos.set(p3[0], p3[1], p3[2]);
        pCol.set(t[0] * k, t[1] * k, t[2] * k);
        shared.uPoolR.value[5] = 4.5 + 2 * heat;
      } else {
        pCol.set(0, 0, 0);
      }

      // 5. Uploads, visibility, counters.
      skids.flush(time);
      reslot.flush();
      particles.additive.flush(time);
      particles.alpha.flush(time);
      info.additiveSpawned = particles.additive.stats.spawned;
      info.alphaSpawned = particles.alpha.stats.spawned;
      info.additiveOverwritten = particles.additive.stats.overwritten;
      info.alphaOverwritten = particles.alpha.stats.overwritten;
      info.skidSegments = skids.stats.segments;
      info.trails = ribbons.stats.trails;
      info.wakes = ribbons.stats.wakes;
      info.traces = ribbons.stats.traces;
      info.blades = ribbons.stats.blades;
      info.draws = (skids.mesh.visible ? 1 : 0) + (ribbons.mesh.visible ? 1 : 0) + (ribbons.blades.visible ? 1 : 0)
        + (particles.additive.mesh.visible ? 1 : 0) + (particles.alpha.mesh.visible ? 1 : 0) + (reslot.beams.visible ? 1 : 0) + (extras ? 1 : 0);
      info.maxDraws = 6 + (extras ? 1 : 0);
      info.frames++;
      lastTime = time;
      sys.fctx = null;
    },

    /**
     * Quality tier changed: pool sizes and emission rates follow 04 §8.2.
     * @param {object} tier from quality.js
     * @returns {void}
     */
    setTier(tier) {
      applyTier(tier && tier.name);
      lastTime = null; // the pools were emptied: re-create what should be alive
    },

    /** The race is being unloaded. */
    unload() {
      if (!ctx) return;
      clearAll();
      particles.additive.flush(-Infinity);
      particles.alpha.flush(-Infinity);
      if (extras) { group.remove(extras.mesh); extras.dispose(); extras = null; }
      if (group.parent) group.parent.remove(group);
      for (let i = 0; i < MAX_CARS; i++) carFx[i].c = null;
      byId.clear();
      nCars = 0;
      director = null;
      frames = null;
      ctx = null;
      lastTime = null;
    },

    /** Free every GPU resource. */
    dispose() {
      sys.unload();
      particles.dispose();
      skids.dispose();
      ribbons.dispose();
      reslot.dispose();
    },
  };
  return sys;
}

/**
 * Create the effects system and add it to a renderer (the shape src/app/plugins.js looks for first).
 * @param {object} renderer from `createRenderer`
 * @param {object} [opts] overrides of `FX_DEFAULTS`
 * @returns {object} the system (also left at `renderer.fx`)
 */
export function registerFx(renderer, opts) {
  const sys = createFx(renderer, opts);
  renderer.addSystem(sys);
  sys.added = true;
  renderer.fx = sys;
  return sys;
}

export { SKID, PARTICLE_BUDGET };
