// Voltline render — debug and harness helpers (SPEC §6; replaces the unwritten 04 §13 on the render side):
//   parseFlags            query flags shared by the preview pages and ?shot=1
//   createPlaceholderCarFactory   stand-in cars (a lit box with emissive strips) behind the car-factory interface
//   createFakeRace        a kinematic stand-in for the sim that produces 01 §15.3 snapshots for previews
//   installDebug          window.__vl for tools/shot.py --wait-ready
//
// THE CAR-FACTORY INTERFACE the renderer codes against (src/render/cars.js `createCarFactory` is the real one):
//   factory = create(THREE, opts) → { build(spec) → car, wheels?: Object3D, setShaderHook?(fn, key), setRimColor?(c), dispose() }
//   car = { root: Object3D, isGhost, light?: { color: THREE.Color (linear rail-glow colour) },
//           setPose(p), setGhost?(on, o), setVisible?(v), getReflectionProxy?(), startTumble?/updateTumble?/endTumble?, dispose() }
//   setPose(p): p.x/y/z = Three position of the GUIDE point, heading, pitch, roll, slide (rad), travel, speed, brake,
//   boost, edge, over, time, railTint — see cars.js for the full list; unknown fields are ignored.

import { createMeshBuilder } from './geom/ribbon.js';
import { NEON_VERT, NEON_FRAG } from './shaders/materials.js';
import { injectPools } from './shaders/common.js';
import { sampleAt } from '../core/track/sample.js';

const GUIDE_X = 1.4;
const REFLECTION_LAYER = 2;
const PLACEHOLDER_GLOWS = ['#D9FF3A', '#FF3DAE', '#2DE2FF', '#FFAA1F', '#9B6CFF', '#3DFF9A', '#FF6A3D', '#CBD5E6'];
const PLACEHOLDER_PAINTS = ['#E8EDF7', '#D8284A', '#1E66D0', '#F2B632', '#7A3FD0', '#14A070', '#E0602A', '#5A6478'];

/**
 * Parse the query flags of a preview / shot URL.
 * @param {string} search e.g. `location.search`
 * @returns {object} `{ track, reverse, mirror, venue, cam, s, cars, q, t, lane, view, frames, ldr, lose, carmodel,
 *   hud, boost, rho, stab, arm, brake, free, seed, tilt, gov, run }` with defaults applied
 */
export function parseFlags(search) {
  const p = new URLSearchParams(search || '');
  const num = (k, d) => (p.has(k) && p.get(k) !== '' && Number.isFinite(Number(p.get(k))) ? Number(p.get(k)) : d);
  const bool = (k) => p.has(k) && p.get(k) !== '0' && p.get(k) !== 'false';
  const cam = p.get('cam');
  return {
    track: p.get('track') || 'lamp_loop',
    reverse: bool('reverse'),
    mirror: bool('mirror'),
    venue: p.get('venue') || '',
    cam: ['chase', 'far', 'overhead'].includes(cam) ? cam : 'chase',
    s: num('s', 40),
    cars: Math.max(0, Math.min(8, Math.round(num('cars', 6)))),
    q: ['low', 'med', 'high', 'auto'].includes(p.get('q')) ? p.get('q') : 'high',
    t: num('t', 12),
    lane: num('lane', -1),
    view: p.get('view') || 'single',
    frames: Math.max(1, Math.round(num('frames', 3))),
    run: num('run', 0),
    ldr: bool('ldr'),
    lose: bool('lose'),
    carmodel: p.get('carmodel') || 'auto',
    hud: !p.has('hud') || bool('hud'),
    boost: bool('boost'),
    rho: num('rho', -1),
    stab: num('stab', -1),
    arm: num('arm', 0),
    brake: num('brake', -1),
    free: p.get('free') ? p.get('free').split(',').map(Number) : null,
    seed: num('seed', 1),
    tilt: !p.has('tilt') || bool('tilt'),
    gov: Math.max(0, Math.round(num('gov', 0))),
    follow: num('follow', 0),
  };
}

function buildPlaceholderArrays() {
  const body = createMeshBuilder();
  const glow = createMeshBuilder();
  const tail = createMeshBuilder();
  const X = [1, 0, 0];
  const Y = [0, 1, 0];
  const Z = [0, 0, 1];
  const white = [1, 1, 1];
  // Model space: +X forward, +Y up, +Z right, origin on the road under the car centre (04 §1.2).
  body.box([0, 0.42, 0], X, Y, Z, 2.0, 0.26, 0.9, white);
  body.box([-0.25, 0.86, 0], X, Y, Z, 0.95, 0.2, 0.68, [0.08, 0.09, 0.12]);
  body.box([1.55, 0.3, 0], X, Y, Z, 0.42, 0.14, 0.84, [0.5, 0.5, 0.5]);
  for (const x of [1.25, -1.25]) for (const z of [0.86, -0.86]) body.box([x, 0.3, z], X, Y, Z, 0.34, 0.3, 0.12, [0.02, 0.02, 0.025]);
  for (const z of [0.905, -0.905]) glow.box([0, 0.36, z], X, Y, Z, 1.55, 0.035, 0.012, [1.4, 1.4, 1.4]);
  glow.box([-0.25, 1.065, 0], X, Y, Z, 0.8, 0.012, 0.03, [1.4, 1.4, 1.4]);
  for (const z of [0.6, -0.6]) glow.box([2.005, 0.46, z], X, Y, Z, 0.012, 0.07, 0.2, [3.2, 3.0, 2.5], { bottom: false });
  for (const z of [0.6, -0.6]) tail.box([-2.005, 0.5, z], X, Y, Z, 0.012, 0.06, 0.22, [1.0, 0.03, 0.04]);
  return { body: body.finish(), glow: glow.finish(), tail: tail.finish() };
}

/**
 * Stand-in car factory: every car is a lit box with emissive strips, head and tail lights.
 * Three draw calls per car; replaced by src/render/cars.js as soon as that module loads.
 * @param {object} THREE the Three.js module
 * @param {{shared?: object}} [opts] `shared` = the renderer's shared uniform objects (pools, fog)
 * @returns {object} car factory (see the interface in the header of this file)
 */
export function createPlaceholderCarFactory(THREE, opts = {}) {
  const shared = opts.shared || {};
  const arrays = buildPlaceholderArrays();
  const toGeo = (g) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(g.colors, 3));
    geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
    geo.computeBoundingSphere();
    return geo;
  };
  const geos = { body: toGeo(arrays.body), glow: toGeo(arrays.glow), tail: toGeo(arrays.tail) };
  const live = new Set();
  let serial = 0;

  const build = (spec) => {
    const index = serial++;
    const isGhost = !!spec.isGhost;
    const hexOr = (v, list) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : list[index % list.length]);
    const glowColor = new THREE.Color(hexOr(spec.glow, PLACEHOLDER_GLOWS));
    const root = new THREE.Group();
    root.name = `car:placeholder:${spec.carId || index}`;
    root.rotation.order = 'YZX';
    const slide = new THREE.Group();
    const bodyNode = new THREE.Group();
    bodyNode.position.set(-GUIDE_X, 0, 0);
    root.add(slide);
    slide.add(bodyNode);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: hexOr(spec.paint, PLACEHOLDER_PAINTS), roughness: 0.32, metalness: 0.55, vertexColors: true,
      transparent: isGhost, opacity: isGhost ? 0.35 : 1, depthWrite: !isGhost,
    });
    if (shared.uPoolPos) {
      bodyMat.onBeforeCompile = (shader) => injectPools(shader, shared);
      bodyMat.customProgramCacheKey = () => 'vl-placeholder-1';
    }
    const neon = (gain) => new THREE.ShaderMaterial({
      vertexShader: NEON_VERT, fragmentShader: NEON_FRAG, vertexColors: true,
      uniforms: { ...shared, uGain: { value: gain } },
    });
    const glowMat = neon(1);
    const tailMat = neon(0.5);
    // The strips take the rail-glow colour (baked into a per-car copy of the colours; the headlights stay white).
    const glowGeo = geos.glow.clone();
    {
      const c = glowGeo.getAttribute('color');
      for (let i = 0; i < c.count; i++) {
        if (c.getX(i) < 2) c.setXYZ(i, glowColor.r * 1.4, glowColor.g * 1.4, glowColor.b * 1.4);
      }
    }
    const meshes = [new THREE.Mesh(geos.body, bodyMat), new THREE.Mesh(glowGeo, glowMat), new THREE.Mesh(geos.tail, tailMat)];
    for (const m of meshes) bodyNode.add(m);
    let mirror = null;
    let ghostOn = isGhost;
    const car = {
      carId: spec.carId || 'placeholder',
      root,
      isGhost,
      placeholder: true,
      light: { color: glowColor.clone() },
      setPose(p) {
        root.position.set(p.x || 0, p.y || 0, p.z || 0);
        root.rotation.set(p.roll || 0, p.heading || 0, p.pitch || 0);
        slide.rotation.set(0, p.slide || 0, 0);
        bodyNode.rotation.set(p.bodyRoll || 0, 0, p.bodyPitch || 0);
        tailMat.uniforms.uGain.value = 0.5 + 2.5 * (p.brake || 0);
        glowMat.uniforms.uGain.value = 1 + 1.6 * (p.boost || 0);
      },
      setGhost(on) {
        ghostOn = isGhost || !!on;
        bodyMat.transparent = ghostOn;
        bodyMat.opacity = ghostOn ? 0.35 : 1;
        bodyMat.depthWrite = !ghostOn;
        if (mirror) mirror.visible = !ghostOn;
      },
      setVisible(v) {
        root.visible = !!v;
      },
      getReflectionProxy() {
        if (mirror || isGhost) return mirror;
        mirror = new THREE.Group();
        mirror.scale.y = -1;
        for (const m of meshes) {
          const copy = new THREE.Mesh(m.geometry, m.material);
          copy.layers.set(REFLECTION_LAYER);
          mirror.add(copy);
        }
        bodyNode.add(mirror);
        mirror.visible = !ghostOn;
        return mirror;
      },
      dispose() {
        live.delete(car);
        bodyMat.dispose();
        glowMat.dispose();
        tailMat.dispose();
        glowGeo.dispose();
        if (root.parent) root.parent.remove(root);
      },
    };
    live.add(car);
    return car;
  };

  return {
    placeholder: true,
    build,
    wheels: null,
    setShaderHook() {},
    setRimColor() {},
    dispose() {
      for (const c of Array.from(live)) c.dispose();
      geos.body.dispose();
      geos.glow.dispose();
      geos.tail.dispose();
    },
  };
}

/**
 * A kinematic stand-in for the simulation, for render previews only: cars follow their lanes at a
 * curvature-limited speed and report 01 §15.3 snapshots. Nothing here is gameplay.
 * @param {object} track compiled Track
 * @param {{cars?: number, vTop?: number, ids?: string[]}} [opts]
 * @returns {object} `{ ids, place(s, lane?, follow?), step(dt), snapshot(), time, force }`
 */
export function createFakeRace(track, opts = {}) {
  const n = opts.cars === undefined ? 6 : opts.cars;
  const vTop = opts.vTop || 58;
  const L = track.L;
  const lanes = track.lanes;
  const off = (lane) => ((lanes - 1) / 2 - lane) * 3;
  const sm = {};
  const cars = [];
  const SPREAD = [0, 9, -8, 21, -17, 33, -29, 45];
  for (let i = 0; i < n; i++) {
    const g = track.grid[i % track.grid.length];
    cars.push({
      id: opts.ids ? opts.ids[i] : (i === 0 ? 'player' : `ai${i}`), lane: g.lane, d: off(g.lane), p: g.s, v: 0, aLong: 0,
      brakeLvl: 0, motor: 0, phi: 0, rho: 0, edge: 0, over: 0, stab: 1, boosting: false, lapsDone: 0,
    });
  }
  const force = {};
  let time = -3.2;
  let tick = 0;

  const kLane = (s, d) => {
    const k = sampleAt(track, s, sm).kPhys;
    return k / (1 - d * k);
  };
  const limit = (s, d) => {
    sampleAt(track, s, sm);
    const k = Math.abs(sm.kPhys / (1 - d * sm.kPhys));
    const aLat = 24 + 9.81 * Math.abs(sm.tanBank) * 2.2;
    return Math.min(vTop, Math.sqrt(aLat / Math.max(k, 1e-5)) * 0.97);
  };
  const target = (s, d) => {
    let v = vTop;
    for (let x = 0; x <= 140; x += 4) {
      const lim = limit(s + x, d);
      v = Math.min(v, Math.sqrt(lim * lim + 2 * 20 * x));
    }
    return v;
  };
  const derive = (c) => {
    const k = kLane(c.p, c.d);
    sampleAt(track, c.p, sm);
    const aLat = 24 + 9.81 * Math.abs(sm.tanBank) * 2.2;
    c.rho = (c.v * c.v * Math.abs(k)) / aLat;
    c.edge = Math.min(1, Math.max(0, (c.rho - 0.85) / 0.15));
    c.over = Math.max(0, c.rho - 1);
    c.phi = Math.sign(k) * (10 * c.edge + 20 * Math.min(1, c.over * 4));
  };

  const api = {
    ids: cars.map((c) => c.id),
    vTop,
    /** Overrides applied to car 0 in every snapshot (`{ boosting, rho, stab, edge, over, brakeLvl, lc, mode }`). */
    force,
    get time() { return time; },
    set time(t) { time = t; },

    /**
     * Put car 0 at station `s` (optionally in `lane`) and spread the others around it, all at cruising speed.
     * @param {number} s station
     * @param {number} [lane] lane of car 0 (default: its grid lane)
     */
    place(s, lane, follow = 0) {
      cars.forEach((c, i) => {
        if (i === 0 && lane !== undefined && lane >= 0 && lane < lanes) c.lane = lane;
        // `follow` > 0: car 1 trails the view's car by that many metres in its lane (split-screen fade checks).
        if (i === 1 && follow > 0) c.lane = cars[0].lane;
        c.d = off(c.lane);
        c.p = i === 1 && follow > 0 ? s - follow : s + SPREAD[i % SPREAD.length];
        c.v = target(c.p, c.d);
        const ahead = target(c.p + 6, c.d);
        c.aLong = ahead < c.v - 0.5 ? -18 : (c.v < vTop - 1 ? 9 : 0);
        c.brakeLvl = c.aLong < 0 ? 1 : 0;
        c.motor = c.aLong < 0 ? 0 : 1;
        derive(c);
      });
    },

    /**
     * Advance the fake race.
     * @param {number} dt seconds
     */
    step(dt) {
      time += dt;
      tick++;
      if (time < 0) return;
      for (const c of cars) {
        const tv = target(c.p, c.d);
        const before = c.v;
        if (c.v > tv) c.v = Math.max(tv, c.v - 22 * dt);
        else c.v = Math.min(tv, c.v + 13 * (1 - 0.6 * c.v / vTop) * dt);
        c.aLong = (c.v - before) / dt;
        c.brakeLvl += ((c.aLong < -1 ? 1 : 0) - c.brakeLvl) * Math.min(1, dt * 12);
        c.motor = c.aLong < -1 ? 0 : 1;
        const k = sampleAt(track, c.p, sm).kPhys;
        c.p += (c.v * dt) / (1 - c.d * k);
        c.lapsDone = Math.max(0, Math.floor(c.p / L));
        derive(c);
      }
    },

    /**
     * Snapshot in the shape of 01 §15.3 (a fresh object each call, so `prev` and `cur` can both be kept).
     * @returns {{state: string, time: number, tick: number, cars: object[]}}
     */
    snapshot() {
      const order = cars.map((c, i) => i).sort((a, b) => cars[b].p - cars[a].p);
      return {
        state: time < -3 ? 'GRID' : time < 0 ? 'COUNTDOWN' : 'RUNNING',
        time,
        tick,
        cars: cars.map((c, i) => {
          const f = i === 0 ? force : {};
          return {
            id: c.id, mode: f.mode || (time < 0 ? 'GRID' : 'RACING'), ghost: false,
            p: c.p, s: ((c.p % L) + L) % L, lane: c.lane, d: c.d, v: c.v, aLong: c.aLong,
            throttle: c.motor > 0.5, motor: c.motor, brakeLvl: f.brakeLvl === undefined ? c.brakeLvl : f.brakeLvl,
            rho: f.rho === undefined ? c.rho : f.rho,
            edge: f.edge === undefined ? (f.rho === undefined ? c.edge : Math.min(1, Math.max(0, (f.rho - 0.85) / 0.15))) : f.edge,
            over: f.over === undefined ? (f.rho === undefined ? c.over : Math.max(0, f.rho - 1)) : f.over,
            stab: f.stab === undefined ? c.stab : f.stab,
            phi: c.phi, load: 1, draft: 0, draftTarget: null,
            cu: 40, boosting: !!f.boosting, boostT: f.boosting ? 1 : 0,
            lc: f.lc || { state: 'NONE', dir: 0, count: 0, u: 0, from: c.lane, to: c.lane, slope: 0 },
            onStrip: false, onSlick: false, light: false,
            lapsDone: c.lapsDone, lastLap: 0, bestLap: 0, pos: order.indexOf(i) + 1,
          };
        }),
      };
    },
  };
  return api;
}

/**
 * Expose the render side of `window.__vl` (SPEC §6). The app's own debug layer adds its fields to the same object.
 * @param {object} renderer the object returned by `createRenderer`
 * @param {object} [extra] more fields (`race`, `setCamera`, …)
 * @returns {object} the `window.__vl` object
 */
export function installDebug(renderer, extra = {}) {
  const vl = (typeof window !== 'undefined' && window.__vl) || {};
  Object.assign(vl, { renderer, info: renderer.info, ready: false }, extra);
  if (typeof window !== 'undefined') window.__vl = vl;
  return vl;
}

