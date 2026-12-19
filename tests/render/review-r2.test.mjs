// Regression tests for the review r2 render findings (docs/review/r2-triage.md, R2-RENDER-01 … 07).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { GOVERNOR, LADDER, createGovernor, governorInterval, lockedBeat } from '../../src/render/quality.js';
import { getTrack, poseAt } from '../../src/core/track/index.js';
import { trackDims } from '../../src/render/geom/trackGeom.js';
import { createCameraRig, nearCameraFade, carScreenHull, newScreenHull, CAR_BOX, CAM_FADE, createViewFades } from '../../src/render/cameras.js';

// A 2D canvas that accepts every call (the car atlas paints on one; Node has none).
class StubCanvas {
  constructor(w, h) { this.width = w; this.height = h; }
  getContext() {
    const canvas = this;
    const base = {
      canvas,
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4), width: w, height: h }),
      measureText: () => ({ width: 20 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    };
    return new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  }
}
if (!globalThis.OffscreenCanvas) globalThis.OffscreenCanvas = StubCanvas;
const { createCarFactory } = await import('../../src/render/cars.js');

// ---- R2-RENDER-01: the near-camera fade ----

// World matrix of a car body at station s, offset d (the guide is 1.4 m ahead of the body centre).
const bodyMatrix = (track, s, d, out = new THREE.Matrix4()) => {
  const p = poseAt(track, s + 1.4, d);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.heading);
  return out.compose(new THREE.Vector3(p.x - 1.4 * Math.cos(p.heading), p.z, -(p.y - 1.4 * Math.sin(p.heading))), q, new THREE.Vector3(1, 1, 1));
};

test('R2-RENDER-01: only a car that hides the player fades; one in another lane near the camera stays solid', () => {
  for (const id of ['lamp_loop', 'dry_wash', 'skyline_sweep']) {
    const track = getTrack(id);
    for (const mode of ['chase', 'far']) {
      for (const aspect of [390 / 844, 844 / 390]) {
        const rig = createCameraRig(THREE, track, trackDims(track));
        rig.update({ s: 40, d: 0, v: 40, aLong: 0, boosting: false, over: 0, edge: 0 }, { mode, aspect, vTop: 60 }, 0);
        const vp = new THREE.Matrix4().multiplyMatrices(rig.camera.projectionMatrix, rig.camera.matrixWorldInverse);
        const box = (s, d) => carScreenHull(vp.elements, bodyMatrix(track, s, d).elements, CAR_BOX, newScreenHull());
        const me = box(40, 0);
        const tag = `${id} ${mode} ${aspect < 1 ? 'portrait' : 'landscape'}`;
        assert.equal(nearCameraFade(me, box(36, 0), false), true, `${tag}: on the player's tail`);
        for (const d of [3, -3]) {
          for (const s of [30, 33, 35, 37]) {
            assert.equal(nearCameraFade(me, box(s, d), false), false, `${tag}: next lane (${d}) ${40 - s} m back stays solid`);
          }
        }
        assert.equal(nearCameraFade(me, box(44, 0), false), false, `${tag}: a car the player is hiding is not faded`);
      }
    }
  }
});

test('R2-RENDER-01: split-screen decides the fade per view; a faded car is its own LOD0 body at a faint gain', () => {
  const factory = createCarFactory(THREE);
  const track = getTrack('lamp_loop');
  const mk = (id, s, carId) => {
    const obj = factory.build({ carId, glow: 'rail.lime' });
    obj.root.position.setFromMatrixPosition(bodyMatrix(track, s, 0));
    obj.root.updateMatrixWorld(true);
    // Pose the body directly (the renderer's setPose does the same through root / slide / body).
    obj.body.matrixAutoUpdate = false;
    obj.root.matrixAutoUpdate = false;
    obj.root.matrix.identity();
    obj.body.matrix.copy(bodyMatrix(track, s, 0));
    obj.root.updateMatrixWorld(true);
    return { id, obj, st: { mode: 'RACING', missing: false }, isGhost: false, fadeV: [false, false], camFade: false, viewFade: false };
  };
  const p1 = mk('p1', 40, 'glint');
  const p2 = mk('p2', 36, 'anvil'); // right on P1's tail
  const cars = [p1, p2];
  const views = [p1, p2].map((car) => {
    const rig = createCameraRig(THREE, track, trackDims(track));
    rig.update({ s: car === p1 ? 40 : 36, d: 0, v: 40, aLong: 0, boosting: false, over: 0, edge: 0 }, { mode: 'chase', aspect: 390 / 422, vTop: 60 }, 0);
    return { car, camera: rig.camera, mode: 'chase' };
  });
  const fades = createViewFades(THREE);
  fades.decide(cars, views, ['chase', 'chase'], 2);
  assert.deepEqual(p2.fadeV, [true, false], 'P2 hides P1 in P1\'s view only');
  assert.deepEqual(p1.fadeV, [false, false]);
  assert.equal(p2.camFade, false, 'not faded in every view: its effects stay');
  fades.apply(cars, 0);
  assert.equal(p2.viewFade, true);
  assert.equal(p2.obj.mesh.visible, false);
  assert.equal(p2.obj.holo.visible, true);
  assert.equal(p2.obj.holo.geometry, p2.obj.mesh.geometry, 'the hologram is the car\'s own LOD0 body');
  assert.ok(p2.obj.holoMaterial.uniforms.uGain.value <= 0.15, 'a faint ghost');
  assert.equal(CAM_FADE.GAIN, p2.obj.holoMaterial.uniforms.uGain.value);
  fades.apply(cars, 1);
  assert.equal(p2.viewFade, false);
  assert.equal(p2.obj.mesh.visible, true, 'solid in its own player\'s view');
  assert.equal(p2.obj.holo.visible, false);
  // A single view (or the grid) never fades in the overhead camera.
  fades.decide(cars, views, ['overhead'], 1);
  assert.deepEqual(p2.fadeV, [false, false]);
  factory.dispose();
});

test('R2-RENDER-01: the fade is a separate layer of the car: ghost, flash and fade restore each other', () => {
  const factory = createCarFactory(THREE);
  const car = factory.build({ carId: 'glint', glow: 'rail.lime' });
  car.setPose({ x: 0, y: 0, z: 0, heading: 0 });
  const gain = () => car.holoMaterial.uniforms.uGain.value;
  car.setGhost(true); // re-slot ghost
  car.setCamFade(CAM_FADE.GAIN);
  assert.equal(gain(), CAM_FADE.GAIN, 'the fade wins while on');
  car.setGhost(false); // ghostEnd while faded: still faded
  assert.equal(car.mesh.visible, false);
  assert.equal(car.holo.visible, true);
  assert.equal(gain(), CAM_FADE.GAIN);
  car.setHoloFlash(3); // the ghostEnd pop does not flash a faded car
  assert.equal(gain(), CAM_FADE.GAIN);
  car.setCamFade(0); // leaves the zone during the pop: solid with the flash over it
  assert.equal(car.mesh.visible, true);
  assert.equal(car.holo.visible, true);
  assert.equal(gain(), 3);
  car.setHoloFlash(0);
  assert.equal(car.holo.visible, false);
  assert.equal(gain(), 1, 'the ghost gain is back to 1 (R1 known gap: it stayed at the fade gain)');
  factory.dispose();
});

// ---- R2-RENDER-05: a 30 Hz frame cap must not walk the governor down the ladder ----

const BEAT = 1000 / 60;
// Feed `seconds` of frames whose interval is `msOf(step)` (vsync-quantised), the way the renderer does.
const drive = (g, seconds, msOf, quantise = true) => {
  const path = [];
  let t = 0;
  while (t < seconds * 1000) {
    const raw = msOf(g.step);
    const ms = quantise ? Math.ceil(raw / BEAT - 1e-6) * BEAT : raw;
    t += ms;
    const fed = governorInterval(ms, Math.min(ms, 250), false);
    const c = fed < 0 ? null : g.sample(fed);
    if (c !== null) path.push(c);
  }
  return path;
};

test('R2-RENDER-05: lockedBeat recognises 2+ frame beats only', () => {
  assert.equal(lockedBeat(16.7), 0, 'the 60 Hz beat is the target, never a cap');
  assert.ok(Math.abs(lockedBeat(33.4) - 2 * BEAT) < 1e-9);
  assert.ok(Math.abs(lockedBeat(50) - 3 * BEAT) < 1e-9);
  assert.equal(lockedBeat(24), 0, 'a mix of 16.7 / 33.3 frames is load, not a cap');
  assert.equal(lockedBeat(40), 0);
});

test('R2-RENDER-05: 33.3 ms intervals with an idle GPU keep the tier (from high) or climb (from med)', () => {
  const capped = () => 2 * BEAT; // every step renders in 10 ms, rAF delivers 33.3 ms
  const hi = createGovernor({ step: 0 });
  drive(hi, 120, capped, false);
  assert.equal(hi.step, 0, `from high it ends at ${JSON.stringify(LADDER[hi.step])}`);
  assert.ok(Math.abs(hi.capMs - 2 * BEAT) < 0.5, `cap learnt: ${hi.capMs}`);
  const med = createGovernor({ step: 3 });
  const path = drive(med, 120, capped, false);
  assert.ok(med.step <= 3, `from med it ends at step ${med.step} (path ${path})`);
  assert.equal(med.step, 0, 'an idle GPU at the cap climbs all the way');
  // The test of the cap visits the bottom step once, then never again.
  assert.equal(path.filter((s) => s === LADDER.length - 1).length, 1, `path ${path}`);
});

test('R2-RENDER-05: a device that is really slow at 30 fps still finds its 60 fps step', () => {
  // Render cost per step (ms): only steps 7 and 8 fit in one 60 Hz beat.
  const cost = [45, 40, 36, 33, 28, 24, 20, 16, 12];
  const g = createGovernor({ step: 3 });
  drive(g, 120, (s) => cost[s]);
  assert.ok(g.step >= 7, `ends at step ${g.step}`);
  assert.equal(g.capMs, 0, 'no cap was learnt');
  // And one whose load is not beat-locked (24 ms) keeps the old one-step-per-window walk.
  const w = createGovernor({ step: 0 });
  const steps = [];
  for (let i = 0; i < 4 * (GOVERNOR.WINDOW + GOVERNOR.WARMUP); i++) { const c = w.sample(24); if (c !== null) steps.push(c); }
  assert.deepEqual(steps, [1, 2, 3, 4]);
});

test('R2-RENDER-05: under a learnt cap, real extra load still steps down; a lifted cap is forgotten', () => {
  const g = createGovernor({ step: 0 });
  drive(g, 40, () => 2 * BEAT, false);
  assert.equal(g.step, 0);
  assert.ok(g.capMs > 0);
  // Heavier scene: 50 ms at steps 0-1, 33 ms from step 2.
  drive(g, 30, (s) => (s < 2 ? 3 * BEAT : 2 * BEAT), false);
  assert.ok(g.step >= 2, `stepped down to ${g.step}`);
  assert.ok(g.capMs > 0, 'the cap is kept');
  // Low-power mode off: 16.7 ms frames. The cap is forgotten and the 60 Hz rules apply again.
  drive(g, 10, () => BEAT, false);
  assert.equal(g.capMs, 0);
});

// ---- R2-RENDER-02: the deslot camera keeps the flying car in sight and large enough to read ----

test('R2-RENDER-02: the deslot camera sees past the deck and its barrier, and frames the car at a readable size', async () => {
  const { createDirector, sightClear, DESLOT_CAM } = await import('../../src/render/cameras.js');
  const { sampleAt } = await import('../../src/core/track/sample.js');
  for (const id of ['lamp_loop', 'twin_mesa', 'skyline_sweep']) {
    const track = getTrack(id);
    const dims = trackDims(track);
    for (const aspect of [390 / 844, 844 / 390]) {
      const corner = track.corners.slice().sort((a, b) => (b.s1 - b.s0) - (a.s1 - a.s0))[0];
      const s0 = corner.s0 + 0.3 * (corner.s1 - corner.s0);
      const k = sampleAt(track, s0, {}).kPhys;
      const side = k > 0 ? -1 : 1; // the sim's rule: the car flies to the outside
      const d0 = ((track.lanes - 1) / 2) * 3 * side; // outer lane
      const p = poseAt(track, s0, d0);
      const rig = createCameraRig(THREE, track, dims);
      rig.update({ s: s0, d: d0, v: 50, aLong: 0, boosting: true, over: 0.3, edge: 0 }, { mode: 'chase', aspect, vTop: 60, time: 0 }, 0);
      const dir = createDirector(THREE, track, dims, {});
      dir.onDeslot(0, rig.camera, { pos: { x: p.x, y: p.y, z: p.z }, tangent: { x: p.tx, y: p.ty, z: 0 }, side, s: s0, v: 50 }, 0, 1.8);
      // The car lands 35 m on, 1.5 m beyond the outer barrier and 1.6 m below the road: behind the deck edge. (The
      // camera of r1 lost it there on all three layouts, 42-48 m away, at 4-5 % of the landscape view width.)
      const land = poseAt(track, s0 + 35, side * (dims.WB + 1.5));
      const root = { position: new THREE.Vector3() };
      const car = { st: { s: s0, d: d0, v: 0, mode: 'DESLOTTED' }, obj: { root }, vTop: 60 };
      const vo = { camera: rig.camera, rotate180: false, tiltGain: 1 };
      let last = null;
      for (let t = 0; t <= 1.0 + 1e-9; t += 1 / 30) {
        const u = Math.min(1, t / 0.7);
        root.position.set(p.x + (land.x - p.x) * u, p.z + 0.5 + 5 * u * (1 - u) + (land.z - p.z - 1.6 - 0.5) * u, -(p.y + (land.y - p.y) * u));
        rig.update(car.st, { mode: 'chase', aspect, vTop: 60, time: t }, 1 / 30);
        last = dir.frame(0, vo, { mode: 'chase', time: t, dt: 1 / 30, realDt: 1 / 30, car, nViews: 1, state: 'RUNNING' });
      }
      const tag = `${id} ${aspect < 1 ? 'portrait' : 'landscape'}`;
      assert.equal(last, 'deslot', tag);
      const c = rig.camera.position;
      const r = root.position;
      assert.ok(sightClear(track, dims, [], c.x, c.y, c.z, r.x, r.y + 0.2, r.z, DESLOT_CAM.SKIP), `${tag}: the car is in sight`);
      // Width of the car (4 m across the view) as a share of the view width.
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rig.camera.quaternion);
      const a = r.clone().project(rig.camera);
      const b = r.clone().addScaledVector(right, 4).project(rig.camera);
      const share = Math.abs(b.x - a.x) / 2;
      assert.ok(Math.abs(a.x) < 0.5 && Math.abs(a.y) < 0.5, `${tag}: near the centre (${a.x.toFixed(2)}, ${a.y.toFixed(2)})`);
      assert.ok(share >= 0.15, `${tag}: the car spans ${(share * 100).toFixed(0)} % of the view width`);
    }
  }
});

// ---- R2-RENDER-04: trackside cuts show the car's body, not the deck from below or a wall of boards ----

test('R2-RENDER-04: frame clutter and the under-the-deck rule', async () => {
  const { frameClutter, siteSeesCar, CLUTTER } = await import('../../src/render/cameras.js');
  // A 12 m long-lens frame on a car 60 m away (landscape): a 1.4 m column 12 m from the camera in the middle of it
  // (27 % of the frame width); a 0.8 m one is 15 %, under CLUTTER.ONE.
  const fov = 2 * Math.atan(6 / 60) * 180 / Math.PI;
  const col = (x, z, r = 0.7) => ({ x, z, r, y0: -10, y1: 10 });
  assert.equal(frameClutter(0, 5, 0, 60, 0.6, 0, fov, 2.16, [col(12, 0)]), true, 'a column in the middle of the frame');
  assert.equal(frameClutter(0, 5, 0, 60, 0.6, 0, fov, 2.16, [col(12, 0, 0.4)]), false, 'a thin one');
  assert.equal(frameClutter(0, 5, 0, 60, 0.6, 0, fov, 2.16, [col(12, 9)]), false, 'well outside the frame');
  assert.equal(frameClutter(0, 5, 0, 60, 0.6, 0, fov, 2.16, [col(70, 0, 2)]), false, 'beyond the car');
  // A row of boards seen edge-on, each under CLUTTER.ONE, together over CLUTTER.ALL.
  const wH = (along) => along * Math.tan(fov * Math.PI / 360) * 2.16;
  const row = [20, 24, 28, 32].map((a) => col(a, 1.5, 0.11 * wH(a)));
  assert.equal(frameClutter(0, 5, 0, 60, 0.6, 0, fov, 2.16, row.slice(0, 1)), false, `one board ${0.11} < ${CLUTTER.ONE}`);
  assert.equal(frameClutter(0, 5, 0, 60, 0.6, 0, fov, 2.16, row), true, 'four in a row');
  // A site 6 m above a road 6 m below the car's deck films the deck from below: rejected; the same spot 9 m up is not.
  const track = getTrack('coin_op_crossover');
  const dims = trackDims(track);
  const p = poseAt(track, track.bridges[0].upper[0] + 10, 0);
  const site = { x: p.x + 40, y: p.z, z: -p.y, road: p.z - 6 };
  assert.equal(siteSeesCar(track, dims, [], [], site, p.x, p.z, -p.y, 0.46), false);
});

test('R2-RENDER-04: over a lap at 40 m/s the live trackside shot sees the car in at least 88 % of frames', async () => {
  const { createDirector, siteSeesCar } = await import('../../src/render/cameras.js');
  const { buildTrackGeometry } = await import('../../src/render/geom/trackGeom.js');
  const { resolveStyle } = await import('../../src/render/sky.js');
  const { TIERS } = await import('../../src/render/quality.js');
  const { VENUE_MODULES } = await import('../../src/render/venues/index.js');
  const { resolveSlot } = await import('../../src/core/track/index.js');
  const shared = () => ({
    uTime: { value: 0 }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0.003 },
    uPoolPos: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) }, uPoolCol: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
    uPoolR: { value: new Array(6).fill(1) }, uHemiSky: { value: new THREE.Color() }, uHemiGround: { value: new THREE.Color() },
    uKeyDir: { value: new THREE.Vector3(0, -1, 0) }, uKeyCol: { value: new THREE.Color() }, uOutMax: { value: 1e4 },
  });
  // (Before r2 the same lap had the car hidden or the frame cluttered in 15-49 % of frames on these layouts.)
  for (const slot of ['T3', 'T8', 'T9', 'T10']) {
    const r = resolveSlot(slot);
    const track = getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror });
    const geom = buildTrackGeometry(track);
    const dims = geom.dims;
    const module = VENUE_MODULES[r.venueId];
    const colliders = module.build({
      THREE, track, geom, style: resolveStyle(module.style), tier: TIERS.high, seed: 1, shared: shared(), patchLit: (m) => m,
      envCube: () => ({ value: null }), groundY: dims.groundY, bounds: geom.bounds, center: geom.center, createGround: () => new THREE.Mesh(),
    }).colliders;
    const clutter = [];
    for (const sp of geom.supports) for (const c of sp.cols) clutter.push({ x: c[0], z: c[1], r: c[2], y0: dims.groundY, y1: c[3] });
    for (const g of geom.signs) clutter.push({ x: g.x, z: g.z, r: g.w / 2 + 0.06, y0: g.y - g.h / 2 - 0.6, y1: g.y + g.h / 2 });
    for (const aspect of [390 / 844, 844 / 390]) {
      const dir = createDirector(THREE, track, dims, { colliders, supports: geom.supports, signs: geom.signs });
      assert.ok(dir.sites.some((x) => x.alt), `${slot}: cluttered corners have a twin across the track`);
      const camera = new THREE.PerspectiveCamera(60, aspect, 0.5, 1800);
      const vo = { camera, rotate180: false, tiltGain: 1 };
      const root = { position: new THREE.Vector3() };
      const car = { st: { s: 0, v: 40, mode: 'RACING' }, obj: { root }, vTop: 60 };
      let bad = 0;
      let n = 0;
      for (let t = 0; t < track.L / 40; t += 0.1) {
        const s = (t * 40) % track.L;
        const p = poseAt(track, s + 1.4, 0);
        root.position.set(p.x, p.z, -p.y);
        car.st.s = s;
        assert.equal(dir.frame(0, vo, { mode: 'trackside', time: t, dt: 0.1, realDt: 0.1, car, nViews: 1, state: 'RUNNING' }), 'trackside');
        const st = dir.state[0];
        const site = { x: camera.position.x, y: camera.position.y, z: camera.position.z, road: st.site >= 0 ? dir.sites[st.site].road : st.dyn.road };
        n++;
        if (!siteSeesCar(track, dims, colliders, clutter, site, p.x, p.z, -p.y, aspect)) bad++;
      }
      assert.ok(bad <= 0.12 * n, `${slot} ${aspect < 1 ? 'portrait' : 'landscape'}: ${bad} / ${n} frames blind or cluttered`);
    }
  }
});

// ---- R2-RENDER-03: slide smoke never sinks into the road ----

test('R2-RENDER-03: a smoke puff\'s quad stays above the road it was spawned on, for its whole life and any camera pitch', async () => {
  const { createCarFrames } = await import('../../src/render/fx/carframe.js');
  const { createEmitters, SMOKE_LIFT } = await import('../../src/render/fx/emitters.js');
  const { SPRITE } = await import('../../src/render/fx/particles.js');
  const { PARTICLE_VERT, PARTICLE_ALPHA_FRAG } = await import('../../src/render/fx/shaders.js');
  const { slotRange } = await import('../../src/render/fx/sched.js');
  const track = getTrack('dry_wash');
  const frames = createCarFrames(track);
  const rows = [];
  const emit = createEmitters({ additive: { spawn() {} }, alpha: { spawn(...a) { rows.push(a); } } });
  emit.configure({ seed: 3, rate: 1, frames, track, WR: 5.5 });
  const st = { s: 200, p: 200, d: 0, v: 40, phi: 16, lcSlope: 0, edge: 0.9, over: 0.4, draft: 0, boosting: false, mode: 'RACING',
    ghost: false, removed: false, missing: false, lane: 1, lc: null, aLong: 0 };
  const cf = { index: 0, c: { st, isGhost: false, color: new THREE.Color(0.1, 0.8, 1), vTop: 56, id: 'c0', obj: {} }, isView: true, rateK: 1,
    sparkCore: [1, 1, 1], sparkTail: [1, 0.58, 0.05], sparkPrism: false, sparkStyle: 'streak', paint: [1, 0.8, 0], paint2: [0.1, 0.1, 0.1],
    trail: null, rearX: -1.25, rearHalf: 0.8, frontX: 1.25, frontHalf: 0.8, tailX: -2, tailY: 0.5, tailHalf: 0.6 };
  const r = { first: 0, last: -1 };
  slotRange(10, 10.5, r);
  emit.continuous(cf, { onStrip: false, onSlick: false }, 10.5, r.first, r.last);
  const puffs = rows.filter((p) => Math.floor(p[21] + 1e-4) === SPRITE.SMOKE);
  assert.ok(puffs.length > 20, `${puffs.length} puffs`);
  // The shader keeps the centre at least lift × size above the spawn point (PARTICLE_VERT; mirrored here).
  assert.ok(PARTICLE_VERT.includes('P.y = max(P.y, aPos.y + lift * size)') && PARTICLE_ALPHA_FRAG.includes('vFloor'));
  for (const p of puffs) {
    const [, py, , , vy, , , life, s0, s1, , , , , , , , , g, k, stretch] = p;
    assert.ok(stretch < 0 && -stretch === SMOKE_LIFT, 'a smoke puff carries the lift');
    // Spawned on the road: its floor is the road height under the rear wheel.
    for (let age = 0; age < life; age += life / 12) {
      const size = s0 + (s1 - s0) * (age / life);
      let y = py + vy * (1 - Math.exp(-k * age)) / k - 4.905 * g * age * age;
      y = Math.max(y, py + -stretch * size);
      for (const pitch of [0, 20, 45, 80]) {
        const bottom = y - 0.5 * size * Math.cos(pitch * Math.PI / 180);
        assert.ok(bottom >= py - 1e-9, `age ${age.toFixed(2)} pitch ${pitch}: bottom ${(bottom - py).toFixed(2)} m above the road`);
      }
    }
  }
});
