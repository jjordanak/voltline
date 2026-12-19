// Cosmetic params (src/render/cosmetics.js, 02 §7 / 04 §5.7), the deslot tumble (carTumble.js, 04 §8.6) and the
// car factory (cars.js, 04 §5.6–§5.10). Three.js is loaded straight from lib/ (it imports cleanly in Node); the
// 2D canvas is a stub that swallows drawing calls, so the textures are blank here: what is tested is the scene
// graph, the pose tree, the uniforms, the wheel instances and the shader-hook contract. Pictures: tools/preview/car.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { PAINTS, FINISHES, LIVERIES, RAILS, SPARKS, TRAILS, COSMETIC_PARAMS, DEFAULT_LOOKS, SEASON_PAINT_IDS, cosmeticParams,
  defaultLook, resolvePaint, resolveFinish, resolveLivery, resolveGlow, resolveSpark, resolveTrail, evalGlow, hexToRgb, rgbToHex,
  mixHex } from '../../src/render/cosmetics.js';
import { createTumble, tumbleScale } from '../../src/render/carTumble.js';
import { CAR_DEF_IDS, CAR_DEFS } from '../../src/render/geom/carDefs.js';
import { FREE_COSMETICS } from '../../src/meta/save.js';

// ---- a 2D canvas that accepts every call (Node has none) ----
class StubCanvas {
  constructor(w, h) { this.width = w; this.height = h; this.calls = 0; }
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
    return new Proxy(base, {
      get: (t, k) => (k in t ? t[k] : () => { canvas.calls++; }),
      set: (t, k, v) => { t[k] = v; return true; },
    });
  }
}
globalThis.OffscreenCanvas = StubCanvas;
const { createCarFactory, GUIDE_X, REFLECTION_LAYER, WHEEL_BLUR_SPEED, TUMBLE_CENTRE_Y, stepBodyMotion, newBodyMotion } = await import('../../src/render/cars.js');

const HEX = /^#[0-9A-F]{6}$/i;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('catalog: every cosmetic id of 02 §7.2 has render params', () => {
  const paints = ['volt_yellow', 'signal_red', 'cobalt', 'bone_white', 'graphite', 'leaf_green', 'tangerine', 'teal', 'violet', 'hot_pink',
    'sky_blue', 'burgundy', 'mint', 'copper', 'midnight_blue', 'pearl_white', 'workbench_amber', 'neon_fuchsia', 'skyline_indigo',
    'canyon_rust', 'glacier_mint', 'grand_prix_gold', 'champion_black', 'volt_chrome', 'sunrise_coral', 'deep_teal', 'ultraviolet',
    'polar_shift', 'jan_frost', 'feb_rosewood', 'mar_sprout', 'apr_rainfall', 'may_meadow', 'jun_solstice', 'jul_ember', 'aug_dune',
    'sep_harvest', 'oct_smoke', 'nov_slate', 'dec_evergreen'];
  assert.equal(paints.length, 40);
  assert.deepEqual(Object.keys(PAINTS).sort(), paints.map((p) => `paint.${p}`).sort());
  for (const p of Object.values(PAINTS)) {
    assert.match(p.color, HEX);
    assert.ok(p.shiftTo === null || HEX.test(p.shiftTo));
    assert.ok(p.shiftAmt >= 0 && p.shiftAmt <= 1 && p.metal >= 0 && p.metal <= 1);
  }
  assert.equal(new Set(Object.values(PAINTS).map((p) => p.color)).size, 40, 'forty different colours');
  assert.deepEqual(SEASON_PAINT_IDS.length, 12);
  assert.equal(SEASON_PAINT_IDS[0], 'paint.jan_frost');
  assert.equal(SEASON_PAINT_IDS[11], 'paint.dec_evergreen');
  assert.deepEqual(Object.keys(FINISHES), ['gloss', 'matte', 'metallic', 'pearlescent', 'chrome', 'neon_wire'].map((f) => `finish.${f}`));
  const liveries = ['solid', 'centre_stripe', 'twin_stripe', 'side_flash', 'half_split', 'chequer_band', 'bolt', 'fade', 'pinstripe_grid',
    'hazard', 'mesa_bands', 'lightning_fork', 'circuit_trace'];
  for (const l of liveries) assert.ok(Array.isArray(LIVERIES[`livery.${l}`].ops), l);
  for (const id of CAR_DEF_IDS) {
    assert.equal(LIVERIES[`livery.works.${id}`].car, id);
    assert.equal(LIVERIES[`livery.master.${id}`].forcePaint, '#0B0B0E');
    assert.equal(LIVERIES[`livery.master.${id}`].lineColor, '#E8B62A');
  }
  assert.equal(Object.keys(LIVERIES).length, 13 + 2 * 10);
  for (const l of liveries.slice(1)) assert.ok(LIVERIES[`livery.${l}`].ops.length >= 1, `${l} draws something`);
  const rails = ['cyan', 'white', 'magenta', 'orange', 'violet', 'red', 'gold', 'ice_blue', 'lamp_amber', 'rooftop_ultraviolet', 'lime',
    'rainbow_cycle', 'slow_pulse_cyan', 'pulse_white', 'heartbeat_red'];
  assert.deepEqual(Object.keys(RAILS).sort(), rails.map((r) => `rail.${r}`).sort());
  const sparks = ['white_gold', 'blue', 'green', 'pink', 'purple', 'red', 'arcade_magenta', 'glacier_ice', 'ember_orange', 'prismatic',
    'starlight', 'gold_leaf'];
  assert.deepEqual(Object.keys(SPARKS).sort(), sparks.map((r) => `spark.${r}`).sort());
  for (const s of Object.values(SPARKS)) {
    assert.match(s.core, HEX);
    assert.ok(s.tail === null || HEX.test(s.tail));
    assert.ok(['streak', 'star', 'shard', 'ember', 'prism', 'leaf'].includes(s.style));
  }
  assert.equal(Object.keys(TRAILS).length, 8);
  assert.equal(Object.keys(COSMETIC_PARAMS).length, 40 + 6 + 33 + 15 + 12 + 8);
  // Everything the meta core hands out for free or as a fixed reward exists here (docs/DECISIONS.md, meta-core).
  const granted = ['rail.lamp_amber', 'spark.arcade_magenta', 'rail.rooftop_ultraviolet', 'livery.mesa_bands', 'spark.glacier_ice',
    'paint.champion_black', 'paint.workbench_amber', 'paint.neon_fuchsia', 'paint.skyline_indigo', 'paint.canyon_rust',
    'paint.glacier_mint', 'paint.grand_prix_gold'];
  for (const id of [...FREE_COSMETICS.filter((c) => !c.startsWith('title.')), ...granted]) assert.ok(cosmeticParams(id), id);
  assert.equal(cosmeticParams('paint.no_such'), null);
  assert.equal(cosmeticParams('paint.frost'), PAINTS['paint.jan_frost'], 'season paints also answer to the bare month name');
});

test('default looks use free items only and exist for all ten cars (04 §5.7)', () => {
  for (const id of CAR_DEF_IDS) {
    const d = defaultLook(id);
    assert.equal(d, DEFAULT_LOOKS[id]);
    for (const k of ['paint', 'paint2', 'finish', 'livery']) assert.ok(FREE_COSMETICS.includes(d[k]), `${id} ${k} ${d[k]} is free`);
    assert.notEqual(d.paint, d.paint2);
  }
  assert.equal(defaultLook('nib').paint, 'paint.volt_yellow');
  assert.equal(defaultLook('nullpoint').paint2, 'paint.volt_yellow');
});

test('resolvers: ids, bare names, hex strings, raw params; unknown values fall back and never throw', () => {
  assert.equal(resolvePaint('paint.copper').metal, 0.5);
  assert.equal(resolvePaint('copper').color, '#C0703A');
  assert.equal(resolvePaint('#123456').color, '#123456');
  assert.deepEqual(resolvePaint({ color: '#ABCDEF' }), { color: '#ABCDEF', shiftTo: null, shiftAmt: 0, metal: 0 });
  assert.equal(resolvePaint('nope', 'paint.cobalt').color, '#1F4FD8');
  assert.equal(resolvePaint(undefined).color, '#F4E61E');
  assert.equal(resolveFinish('matte').roughness, 0.75);
  assert.equal(resolveFinish(null), FINISHES['finish.gloss']);
  assert.equal(resolveFinish('finish.neon_wire').wire, true);
  assert.equal(resolveLivery('bolt').ops.length, 2);
  assert.equal(resolveLivery('livery.works.glint', 'glint').car, 'glint');
  assert.equal(resolveLivery('livery.works.glint', 'nib'), LIVERIES['livery.solid'], 'a per-car livery only fits its own car');
  assert.equal(resolveLivery('master', 'anvil'), LIVERIES['livery.master.anvil']);
  assert.equal(resolveGlow(undefined), RAILS['rail.cyan']);
  assert.equal(resolveGlow('#FF00FF').color, '#FF00FF');
  assert.equal(resolveGlow('heartbeat_red').anim, 'heartbeat');
  assert.equal(resolveSpark('nope'), SPARKS['spark.white_gold']);
  assert.equal(resolveSpark('spark.prismatic').tail, null);
  assert.equal(resolveTrail(null), null);
  assert.equal(resolveTrail('volt').color, '#D9FF3A');
  assert.deepEqual(hexToRgb('#FF8000').map((v) => Math.round(v * 255)), [255, 128, 0]);
  assert.equal(rgbToHex(1, 0.5019, 0), '#FF8000');
  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
});

test('evalGlow: static colours, rainbow, pulse and heartbeat envelopes (04 §5.7)', () => {
  let g = evalGlow(RAILS['rail.magenta'], 12.3);
  assert.deepEqual([g.r, g.g, g.b, g.k].map((v) => +v.toFixed(4)), [1, +(0x3d / 255).toFixed(4), +(0xae / 255).toFixed(4), 1]);
  g = evalGlow(RAILS['rail.rainbow_cycle'], 0);
  assert.deepEqual([g.r, g.g, g.b].map((v) => +v.toFixed(3)), [1, 0.1, 0.1], 'hue 0 at t = 0, S 0.9');
  g = evalGlow(RAILS['rail.rainbow_cycle'], 4 / 3);
  assert.deepEqual([g.r, g.g, g.b].map((v) => +v.toFixed(3)), [0.1, 1, 0.1], 'hue 120° a third of the way through the 4 s cycle');
  assert.deepEqual({ ...evalGlow(RAILS['rail.rainbow_cycle'], 5.0) }, { ...evalGlow(RAILS['rail.rainbow_cycle'], 1.0) }, 'period 4 s');
  near(evalGlow(RAILS['rail.slow_pulse_cyan'], 0.6).k, 1.0, 1e-9, 'slow pulse peak');
  near(evalGlow(RAILS['rail.slow_pulse_cyan'], 1.8).k, 0.10, 1e-9, 'slow pulse trough');
  near(evalGlow(RAILS['rail.pulse_white'], 0.3).k, 1.0, 1e-9, 'pulse white peak');
  near(evalGlow(RAILS['rail.pulse_white'], 0.9).k, 0.2, 1e-9, 'pulse white trough');
  const hb = RAILS['rail.heartbeat_red'];
  near(evalGlow(hb, 0).k, 1, 1e-9, 'first beat');
  near(evalGlow(hb, 0.12).k, 0.35, 1e-9, 'decayed in 0.12 s');
  near(evalGlow(hb, 0.2201).k, 1, 1e-3, 'second beat at 0.22 s');
  near(evalGlow(hb, 0.34).k, 0.35, 1e-6, 'and its decay');
  near(evalGlow(hb, 0.8).k, 0.35, 1e-9, 'rest');
  near(evalGlow(hb, 1.1 + 0.2201).k, 1, 1e-3, 'period 1.1 s');
  const out = { r: 0, g: 0, b: 0, k: 0 };
  assert.equal(evalGlow(RAILS['rail.cyan'], 0, out), out, 'writes into the caller-supplied object');
});

test('tumble (04 §8.6): launch velocity, heavy gravity, three bounces then a slide to rest, deterministic in t', () => {
  const init = { pos: [10, 1.3, -5], quat: [0, 0, 0, 1], heading: 0, v: 40, vFrac: 0.5, side: 1, groundY: 0, roadY: 1.0, r1: 0.25, r2: 0.75 };
  const a = createTumble(init);
  const p0 = { ...a.advance(0) };
  near(p0.x, 10, 1e-9, 'starts at pos');
  near(p0.y, 1.3, 1e-9, 'starts at pos');
  // After 0.1 s: forward 0.75·v, left (−Z at heading 0) 4 + 6·vFrac = 7 m/s, up 5 + 5·vFrac = 7.5 m/s less gravity.
  const p1 = { ...a.advance(0.1) };
  near(p1.x - 10, 0.75 * 40 * 0.1, 0.1, 'forward travel');
  near(p1.z + 5, -7 * 0.1, 0.03, 'thrown to the outside (left)');
  near(p1.y - 1.3, 7.5 * 0.1 - 0.5 * 22 * 0.01, 0.03, 'ballistic rise');
  const right = createTumble({ ...init, side: -1 }).advance(0.1);
  assert.ok(right.z > -5, 'side −1 throws it to the right');
  // Pure function of t: stepping finely, coarsely or backwards gives the same pose.
  const b = createTumble(init);
  for (let t = 0; t <= 1.2; t += 1 / 37) b.advance(t);
  const fine = { ...b.advance(1.2) };
  const coarse = { ...createTumble(init).advance(1.2) };
  assert.deepEqual(fine, coarse);
  b.advance(2.5);
  assert.deepEqual({ ...b.advance(1.2) }, coarse, 'going back in time replays');
  // Bounces: each reported once, strength 0 … 1, and the car ends at rest on groundY + 0.5.
  const hits = [];
  const c = createTumble(init);
  let end = null;
  for (let t = 0; t <= 6; t += 1 / 60) end = c.advance(t, (strength, time) => hits.push([strength, time]));
  assert.ok(hits.length >= 1 && hits.length <= 3, `bounce events ${hits.length}`);
  for (const [s] of hits) assert.ok(s > 0 && s <= 1);
  assert.equal(end.bounces, 3);
  assert.equal(end.atRest, true);
  near(end.y, 0.5, 1e-6, 'resting height');
  near(Math.hypot(end.qx, end.qy, end.qz, end.qw), 1, 1e-6, 'unit quaternion');
  for (let t = 0; t <= 6; t += 1 / 60) c.advance(t, () => hits.push('again'));
  assert.ok(!hits.includes('again'), 'replaying does not fire the bounce callback twice');
  // During the first 0.25 s the road plane (roadY + 0.5) also collides.
  const low = createTumble({ ...init, pos: [0, 1.55, 0], v: 0, vFrac: 0, roadY: 1.0 });
  let minY = Infinity;
  for (let t = 0; t <= 0.24; t += 1 / 120) minY = Math.min(minY, low.advance(t).y);
  assert.ok(minY >= 1.5 - 1e-6, `stays above the road at first (${minY})`);
  // Timeline: full size until T − 0.55, gone by T − 0.40; never shorter than 0.25 s.
  assert.equal(tumbleScale(1.2, 1.8), 1);
  assert.equal(tumbleScale(1.25, 1.8), 1);
  near(tumbleScale(1.325, 1.8), 0.5, 1e-9, 'half way through the shrink');
  assert.equal(tumbleScale(1.4, 1.8), 0);
  assert.equal(tumbleScale(0.2, 0.8), 1, 'the shakedown still shows 0.25 s of tumble');
  assert.equal(tumbleScale(0.4, 0.8), 0);
});

test('body motion (04 §5.9): critically damped, clamped lean / dive / lift', () => {
  const m = newBodyMotion();
  for (let i = 0; i < 240; i++) stepBodyMotion(m, 1 / 120, { v: 30, kappa: 1 / 40, aLong: -20, load: 0.4 });
  near(m.roll, Math.min(0.07, 30 * 30 / 40 * 0.0022), 1e-3, 'leans out of the turn');
  near(m.pitch, -0.032, 1e-3, 'dives under braking');
  near(m.lift, 0.22 * 0.6, 1e-3, 'tail lifts over a crest');
  for (let i = 0; i < 240; i++) stepBodyMotion(m, 1 / 120, { v: 80, kappa: -1 / 20, aLong: 60, load: 1 });
  near(m.roll, -0.07, 1e-3, 'roll clamp');
  near(m.pitch, 0.04, 1e-3, 'squat clamp');
  near(m.lift, 0, 1e-3, 'planted');
  const s = newBodyMotion();
  let peak = 0;
  for (let i = 0; i < 600; i++) { stepBodyMotion(s, 1 / 120, { v: 20, kappa: 1 / 30, aLong: 0, load: 1 }); peak = Math.max(peak, s.roll); }
  assert.ok(peak <= 20 * 20 / 30 * 0.0022 * 1.02, 'no overshoot to speak of');
  stepBodyMotion(s, 10, { v: 0, kappa: 0, aLong: 0, load: 1 });
  assert.ok(Number.isFinite(s.roll) && Math.abs(s.roll) < 0.1, 'a huge frame time is clamped');
});

// ---- the factory ----
const world = (car, x, y, z) => car.body.localToWorld(new THREE.Vector3(x, y, z));
const meshes = (root) => { const out = []; root.traverse((o) => { if (o.isMesh) out.push(o); }); return out; };
const wheelPos = (factory, slot) => {
  const m = new THREE.Matrix4();
  factory.wheels.getMatrixAt(slot, m);
  return { m, p: new THREE.Vector3().setFromMatrixPosition(m), s: new THREE.Vector3().setFromMatrixScale(m) };
};

test('factory: ten cars, one body mesh each, four wheel instances each in one InstancedMesh', () => {
  const factory = createCarFactory(THREE, { maxWheels: 48 });
  assert.ok(factory.wheels.isInstancedMesh);
  assert.equal(factory.wheels.material.name, 'M_WHEEL');
  assert.equal(factory.wheels.count, 0);
  const scene = new THREE.Scene();
  const cars = CAR_DEF_IDS.map((carId, i) => {
    const car = factory.build({ carId, number: i + 1 });
    scene.add(car.root);
    return car;
  });
  assert.equal(factory.wheels.count, 40);
  for (const car of cars) {
    const list = meshes(car.root);
    assert.equal(list.length, 1, `${car.carId}: one draw call for the body`);
    assert.equal(list[0], car.mesh);
    assert.equal(car.material.name, 'M_CAR');
    assert.ok(car.material.isMeshStandardMaterial && car.material.map && car.material.roughnessMap && car.material.metalnessMap);
    assert.equal(car.material.map.colorSpace, THREE.SRGBColorSpace);
    assert.equal(car.material.roughnessMap.colorSpace, THREE.NoColorSpace);
    assert.equal(car.material.map.image.width, 512);
    assert.equal(car.material.roughnessMap.image.width, 256);
    assert.equal(car.root.rotation.order, 'YZX');
    assert.equal(car.spec.length, 4.0);
    assert.equal(car.spec.guideX, GUIDE_X);
    const tri = factory.triangles(car.carId);
    assert.deepEqual(car.triangles, { lod0: tri.lod0, lod1: tri.lod1 });
    assert.equal(car.mesh.geometry.index.count, tri.lod0 * 3);
    assert.ok(tri.lod0 <= 1500 && tri.lod1 <= 450 && tri.wheel === 224);
    assert.ok(car.mesh.geometry.boundingSphere.radius > 1.9 && car.mesh.geometry.boundingSphere.radius < 2.6, 'culling sphere');
  }
  // Same car twice shares geometry (one upload), not textures.
  const twin = factory.build({ carId: 'nib' });
  assert.equal(twin.mesh.geometry, cars[0].mesh.geometry);
  assert.notEqual(twin.material.map, cars[0].material.map);
  twin.dispose();
  assert.equal(factory.wheels.count, 40);
  // An unknown car id falls back to the Nib instead of throwing.
  const odd = factory.build({ carId: 'mystery' });
  assert.equal(odd.carId, 'nib');
  odd.dispose();
  // Running out of wheel slots must not throw: the car is built without wheels.
  const small = createCarFactory(THREE, { maxWheels: 4 });
  small.build({ carId: 'glint' });
  const noWheels = small.build({ carId: 'anvil' });
  noWheels.setPose({ x: 0, y: 0, z: 0, heading: 0 });
  assert.equal(small.wheels.count, 4);
  small.dispose();
  for (const car of cars) car.dispose();
  assert.equal(factory.wheels.count, 0);
  assert.equal(scene.children.length, 0, 'dispose detaches the car');
  factory.dispose();
});

test('setPose (04 §1.2, §5.9): the guide point is the pivot; yaw, pitch, roll and slide follow the conventions', () => {
  const factory = createCarFactory(THREE);
  const car = factory.build({ carId: 'filament' });
  const G = [12, 3, -7];
  car.setPose({ x: G[0], y: G[1], z: G[2], heading: 0 });
  let g = world(car, GUIDE_X, 0, 0);
  near(g.x, 12, 1e-6, 'guide x'); near(g.y, 3, 1e-6, 'guide y'); near(g.z, -7, 1e-6, 'guide z');
  let nose = world(car, 2, 0, 0);
  near(nose.x - g.x, 0.6, 1e-6, 'heading 0 = +X');
  for (const heading of [0.7, -2.1, Math.PI]) {
    for (const slide of [0, 0.3, -0.5]) {
      car.setPose({ x: G[0], y: G[1], z: G[2], heading, slide });
      g = world(car, GUIDE_X, 0, 0);
      near(g.distanceTo(new THREE.Vector3(...G)), 0, 1e-6, `the guide stays put (heading ${heading}, slide ${slide})`);
      // Forward of the body = (cos ψ, 0, −sin ψ) with ψ = heading + slide: positive slide turns the nose left.
      const f = world(car, GUIDE_X + 1, 0, 0).sub(g);
      near(f.x, Math.cos(heading + slide), 1e-6, 'forward x');
      near(f.z, -Math.sin(heading + slide), 1e-6, 'forward z');
      near(f.y, 0, 1e-6, 'flat');
      // The car centre trails 1.4 m behind the guide along that direction.
      const c = world(car, 0, 0, 0);
      near(c.x, G[0] - GUIDE_X * Math.cos(heading + slide), 1e-6, 'centre x');
      near(c.z, G[2] + GUIDE_X * Math.sin(heading + slide), 1e-6, 'centre z');
    }
  }
  car.setPose({ x: 0, y: 0, z: 0, heading: 0, pitch: 0.1 });
  nose = world(car, GUIDE_X + 1, 0, 0);
  near(nose.y, Math.sin(0.1), 1e-6, 'positive pitch = nose up');
  car.setPose({ x: 0, y: 0, z: 0, heading: 0, roll: 0.2 });
  near(world(car, GUIDE_X, 0, 1).y, -Math.sin(0.2), 1e-6, 'positive roll lowers the right side');
  near(world(car, GUIDE_X, 0, 0).length(), 0, 1e-6, 'roll is about the guide');
  // Body motion acts on the body, not on the guide: the lean moves the roof, the lift raises the tail.
  car.setPose({ x: 0, y: 0, z: 0, heading: 0, bodyRoll: 0.07 });
  assert.ok(world(car, 0, 1, 0).z > 0.05, 'bodyRoll leans the roof to the right for a left turn');
  car.setPose({ x: 0, y: 0, z: 0, heading: 0, lift: 0.22 });
  near(world(car, GUIDE_X - 2.8, 0, 0).y, 0.22 * Math.cos(Math.atan(0.22 / 2.8)), 2e-3, 'tail lift at 2.8 m behind the guide');
  near(world(car, GUIDE_X, 0, 0).y, 0, 1e-6, 'the guide stays in the slot');
  factory.dispose();
});

test('wheels: instance matrices follow the body, spin with distance travelled, blur above 28 m/s, glow on the right styles', () => {
  const factory = createCarFactory(THREE);
  const car = factory.build({ carId: 'anvil', glow: 'rail.magenta' });
  const def = CAR_DEFS.anvil;
  car.setPose({ x: 5, y: 1, z: 2, heading: 0.4, slide: 0.1, travel: 0, speed: 10 });
  const expected = [[def.wheels.front, 1], [def.wheels.front, -1], [def.wheels.rear, 1], [def.wheels.rear, -1]];
  expected.forEach(([ax, sign], i) => {
    const w = wheelPos(factory, i);
    const want = world(car, ax.x, ax.r, sign * ax.track / 2);
    near(w.p.distanceTo(want), 0, 1e-5, `wheel ${i} position`);
    near(w.s.x, ax.r, 1e-5, 'radius'); near(w.s.y, ax.r, 1e-5, 'radius'); near(w.s.z, ax.width, 1e-5, 'width');
    // The wheel's outer face (+Z of the unit wheel) points away from the car on both sides.
    const out = new THREE.Vector3(0, 0, 0.5).applyMatrix4(w.m).sub(w.p);
    const side = world(car, ax.x, ax.r, sign * (ax.track / 2 + 1)).sub(want);
    assert.ok(out.dot(side) > 0, `wheel ${i} faces outward`);
    assert.ok(w.m.determinant() > 0, `wheel ${i} is not mirrored (the winding stays outward)`);
  });
  assert.equal(factory.wheels.geometry.getAttribute('aCell').array[0], 4, 'deepdish5 is atlas cell 4');
  // One full turn of the front wheel = 2πr of travel: the matrix repeats; half a turn flips the spoke direction.
  const m0 = wheelPos(factory, 0).m.clone();
  car.setPose({ x: 5, y: 1, z: 2, heading: 0.4, slide: 0.1, travel: 2 * Math.PI * def.wheels.front.r });
  wheelPos(factory, 0).m.elements.forEach((v, k) => near(v, m0.elements[k], 1e-5, 'full turn'));
  car.setPose({ x: 5, y: 1, z: 2, heading: 0.4, slide: 0.1, travel: Math.PI * def.wheels.front.r });
  near(wheelPos(factory, 0).m.elements[0], -m0.elements[0], 1e-5, 'half turn');
  // Rolling forward: the top of the wheel moves forward (rotation about −Z of the body for +travel).
  car.setPose({ x: 0, y: 0, z: 0, heading: 0, travel: 0.05 });
  const top = new THREE.Vector3(0, 1, 0).applyMatrix4(wheelPos(factory, 0).m);
  near(top.x, def.wheels.front.x - GUIDE_X + def.wheels.front.r * Math.sin(0.05 / def.wheels.front.r), 1e-5, 'the top of the wheel moves forward');
  const topLeft = new THREE.Vector3(0, 1, 0).applyMatrix4(wheelPos(factory, 1).m);
  near(topLeft.x, top.x, 1e-5, 'left and right wheels turn the same way');
  car.setPose({ x: 0, y: 0, z: 0, heading: 0, speed: WHEEL_BLUR_SPEED + 1 });
  assert.equal(factory.wheels.geometry.getAttribute('aCell').array[0], 12, 'blurred row of the atlas at speed');
  // Rim tint: paint2 for deepdish5; no rim glow on this style.
  const tint = factory.wheels.geometry.getAttribute('aTint').array;
  const red = new THREE.Color('#E3262E');
  near(tint[0], red.r, 1e-5, 'rim tint r'); near(tint[1], red.g, 1e-5, 'rim tint g');
  assert.equal(factory.wheels.geometry.getAttribute('aGlow').array[0], 0);
  const open = factory.build({ carId: 'arclight', glow: 'rail.magenta' });
  open.setPose({ x: 0, y: 0, z: 0, heading: 0 });
  const glow = factory.wheels.geometry.getAttribute('aGlow').array;
  assert.ok(glow[4 * 3] > 1 && glow[4 * 3 + 1] < glow[4 * 3], 'the slick style glows in the rail colour');
  // Hidden cars and holograms have no wheels on screen.
  car.setVisible(false);
  assert.equal(wheelPos(factory, 0).s.x, 0);
  car.setVisible(true);
  assert.ok(wheelPos(factory, 0).s.x > 0.3);
  factory.dispose();
});

test('lights (04 §5.6): tail from brakeLvl, strip from edge / boost / over, rail colour from the glow, pearl and neon wire', () => {
  const factory = createCarFactory(THREE);
  const car = factory.build({ carId: 'nib', glow: 'rail.orange' });
  let shader = null;
  const compile = (material) => {
    shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    material.onBeforeCompile(shader);
    return shader;
  };
  const u = compile(car.material).uniforms;
  car.setPose({ heading: 0 });
  assert.equal(u.uHead.value, 2.2);
  assert.equal(u.uTail.value, 0.5);
  near(u.uStrip.value, 1.4, 1e-9, 'idle strip');
  const orange = new THREE.Color('#FF8A1F');
  near(u.uStripCol.value.r, orange.r, 1e-6, 'strip colour = rail glow (linear)');
  near(car.light.color.g, orange.g, 1e-6, 'light.color for the road shader');
  car.setPose({ heading: 0, brake: 1 });
  near(u.uTail.value, 4.0, 1e-9, 'full brake');
  near(car.light.tail, 4.0, 1e-9, 'light.tail hook');
  car.setPose({ heading: 0, brake: 0.05 });
  near(u.uTail.value, 0.5, 1e-9, 'below the 0.05 threshold');
  car.setPose({ heading: 0, edge: 1, boost: 1 });
  near(u.uStrip.value, 1.4 + 0.8 + 2.6, 1e-9, 'edge + boost');
  car.setPose({ heading: 0, over: 0.3, time: Math.PI / 80 });
  near(u.uStrip.value, 1.4 * (0.6 + 0.4), 1e-9, 'flicker peak while over the limit');
  car.setPose({ heading: 0, over: 0.3, time: 3 * Math.PI / 80 });
  near(u.uStrip.value, 1.4 * 0.2, 1e-9, 'flicker trough');
  const tint = new THREE.Color(0.2, 0.4, 0.6);
  car.setPose({ heading: 0, railTint: tint });
  assert.deepEqual(u.uRailTint.value.toArray(), tint.toArray());
  car.setGlow('rail.pulse_white');
  car.setPose({ heading: 0, time: 0.9 });
  near(car.light.color.r, new THREE.Color('#F3F6FF').r * 0.2, 1e-6, 'animated glow envelope');
  // Finishes and paints that shift.
  assert.equal(u.uShiftAmt.value, 0);
  car.setLook({ finish: 'finish.pearlescent' });
  near(u.uShiftAmt.value, 0.7, 1e-9, 'pearlescent shifts at least 0.7');
  near(u.uShiftCol.value.r, new THREE.Color('#3A3E48').r, 1e-6, 'toward the second colour when the paint has no shiftTo');
  assert.equal(car.material.envMapIntensity, 1.1);
  car.setLook({ paint: 'paint.polar_shift', finish: 'finish.gloss' });
  assert.equal(u.uShiftAmt.value, 1.0);
  near(u.uShiftCol.value.b, new THREE.Color('#7A3FE0').b, 1e-6, 'polar shift target');
  car.setLook({ finish: 'finish.neon_wire', paint: 'paint.hot_pink' });
  assert.equal(u.uShiftAmt.value, 0, 'no shift on a neon wire body');
  car.setGlow('rail.cyan');
  car.setPose({ heading: 0 });
  near(u.uStripCol.value.r, new THREE.Color('#FF3D9A').r, 1e-6, 'neon wire: the strips take the paint colour');
  near(car.light.color.r, new THREE.Color('#2DE2FF').r, 1e-6, 'the rail colour itself is unchanged');
  assert.equal(car.material.envMapIntensity, 0.4);
  car.setLook({ finish: 'finish.gloss', livery: 'livery.master.nib' });
  assert.equal(u.uShiftAmt.value, 0);
  factory.dispose();
});

test('shader hook: markers and varyings the render core patches against exist in M_CAR, M_WHEEL and M_HOLO', () => {
  const factory = createCarFactory(THREE);
  const car = factory.build({ carId: 'cathode' });
  const ghost = factory.build({ carId: 'cathode', isGhost: true });
  const seen = [];
  factory.setShaderHook((shader, kind, material) => {
    seen.push([kind, material.name]);
    shader.uniforms.uTestPool = { value: 1 };
    shader.fragmentShader = shader.fragmentShader.replace('//<vl_pars>', '//<vl_pars>\nuniform float uTestPool;');
  }, 'pools-7');
  const std = () => ({ uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader });
  const body = std();
  car.material.onBeforeCompile(body);
  for (const marker of ['//<vl_pars>', '//<vl_irradiance>', '//<vl_output>', 'varying vec3 vVlWorld;', 'uniform sampler2D uMask;', 'uniform float uTestPool;']) {
    assert.ok(body.fragmentShader.includes(marker), `M_CAR fragment has ${marker}`);
  }
  assert.ok(body.fragmentShader.indexOf('//<vl_irradiance>') > body.fragmentShader.indexOf('#include <lights_fragment_begin>'));
  assert.ok(body.fragmentShader.indexOf('//<vl_output>') < body.fragmentShader.indexOf('#include <opaque_fragment>'));
  assert.ok(!body.fragmentShader.includes('#include <emissivemap_fragment>'), 'the emissive chunk is replaced by the light groups');
  assert.ok(body.vertexShader.includes('vVlWorld = ( modelMatrix * vlW ).xyz;'));
  for (const name of ['uMask', 'uHeadCol', 'uHead', 'uTailCol', 'uTail', 'uStripCol', 'uStrip', 'uRimCol', 'uRailTint', 'uShiftCol', 'uShiftAmt', 'uEmGain', 'uOutGain', 'uTestPool']) {
    assert.ok(body.uniforms[name], `uniform ${name}`);
  }
  const wheel = std();
  factory.wheels.material.onBeforeCompile(wheel);
  for (const marker of ['//<vl_pars>', '//<vl_irradiance>', '//<vl_output>', 'varying vec3 vVlWorld;', 'uniform float uTestPool;']) {
    assert.ok(wheel.fragmentShader.includes(marker), `M_WHEEL fragment has ${marker}`);
  }
  assert.ok(wheel.vertexShader.includes('attribute float aCell;') && wheel.vertexShader.includes('instanceMatrix * vlW'));
  const holo = { uniforms: ghost.holoMaterial.uniforms, vertexShader: ghost.holoMaterial.vertexShader, fragmentShader: ghost.holoMaterial.fragmentShader };
  ghost.holoMaterial.onBeforeCompile(holo);
  for (const marker of ['//<vl_pars>', '//<vl_output>', 'varying vec3 vVlWorld;']) assert.ok(holo.fragmentShader.includes(marker), `M_HOLO has ${marker}`);
  assert.deepEqual(seen, [['car', 'M_CAR'], ['wheel', 'M_WHEEL'], ['holo', 'M_HOLO']]);
  assert.ok(car.material.customProgramCacheKey().includes('pools-7'));
  assert.ok(factory.wheels.material.customProgramCacheKey().includes('pools-7'));
  const before = car.material.version;
  factory.setShaderHook(null);
  assert.ok(car.material.version > before, 'live materials recompile when the hook changes');
  assert.ok(!car.material.customProgramCacheKey().includes('pools-7'));
  // The venue rim colour is one shared uniform object.
  factory.setRimColor('#102030');
  const again = std();
  car.material.onBeforeCompile(again);
  near(again.uniforms.uRimCol.value.b, new THREE.Color('#102030').b, 1e-9, 'rim colour');
  assert.equal(again.uniforms.uRimCol, body.uniforms.uRimCol);
  factory.dispose();
});

test('holograms: ghost cars are LOD1 + M_HOLO without wheels; solid cars switch both ways', () => {
  const factory = createCarFactory(THREE);
  const ghost = factory.build({ carId: 'glint', isGhost: true, ghostColor: '#FF3DAE' });
  assert.equal(factory.wheels.count, 0, 'a ghost takes no wheel slots');
  assert.equal(ghost.mesh, null);
  assert.equal(ghost.holo.material.name, 'M_HOLO');
  assert.equal(ghost.holo.geometry.index.count, factory.triangles('glint').lod1 * 3);
  const m = ghost.holoMaterial;
  assert.equal(m.blending, THREE.AdditiveBlending);
  assert.equal(m.depthWrite, false);
  assert.equal(m.depthTest, true);
  near(m.uniforms.uColor.value.g, new THREE.Color('#FF3DAE').g, 1e-9, 'ghost colour');
  ghost.setPose({ x: 1, y: 0, z: 0, heading: 0, time: 2.5 });
  assert.equal(m.uniforms.uTime.value, 2.5);
  near(m.uniforms.uColor.value.g, new THREE.Color('#FF3DAE').g, 1e-9, 'a fixed ghost colour is not overwritten by the rail colour');
  ghost.setHolo({ gain: 0.6 });
  assert.equal(m.uniforms.uGain.value, 0.6);
  assert.equal(ghost.getReflectionProxy(), null, 'holograms are not mirrored');

  const car = factory.build({ carId: 'glint', glow: 'rail.lime' });
  car.setPose({ x: 0, y: 0, z: 0, heading: 0 });
  assert.equal(car.holo, null, 'no hologram material until it is needed');
  car.setGhost(true);
  assert.equal(car.mesh.visible, false);
  assert.equal(car.holo.visible, true);
  assert.equal(wheelPos(factory, 0).s.x, 0, 'wheels hidden while a hologram');
  car.setPose({ x: 0, y: 0, z: 0, heading: 0 });
  near(car.holoMaterial.uniforms.uColor.value.g, new THREE.Color('#B8FF3D').g, 1e-6, 're-slot ghost = the rail colour');
  car.setGhost(true, { gain: 3 });
  assert.equal(car.holoMaterial.uniforms.uGain.value, 3);
  car.setGhost(false);
  assert.equal(car.mesh.visible, true);
  assert.equal(car.holo.visible, false);
  assert.ok(wheelPos(factory, 0).s.x > 0.25);
  car.setBodyScale(1.06);
  near(wheelPos(factory, 0).s.x, CAR_DEFS.glint.wheels.front.r * 1.06, 1e-5, 'wheels follow the body scale');
  factory.dispose();
});

test('deslot tumble and reflection proxy', () => {
  const factory = createCarFactory(THREE);
  const scene = new THREE.Scene();
  const car = factory.build({ carId: 'skitter' });
  scene.add(car.root);
  car.setPose({ x: 20, y: 2, z: -3, heading: 0.5, slide: 0.2, travel: 3 });
  const centre = world(car, 0, TUMBLE_CENTRE_Y, 0);
  const nose0 = world(car, 2, TUMBLE_CENTRE_Y, 0);
  assert.equal(car.tumbling, false);
  assert.equal(car.updateTumble(0.1), null);
  car.startTumble({ v: 40, vFrac: 0.6, side: 1, groundY: -1, r1: 0.3, r2: 0.6, T: 1.8 });
  assert.equal(car.tumbling, true);
  near(world(car, 0, TUMBLE_CENTRE_Y, 0).distanceTo(centre), 0, 1e-5, 'the tumble starts exactly where the car was');
  near(world(car, 2, TUMBLE_CENTRE_Y, 0).distanceTo(nose0), 0, 1e-5, 'and with its orientation');
  const s = car.updateTumble(0.5);
  assert.ok(s && !s.atRest);
  const moved = world(car, 0, TUMBLE_CENTRE_Y, 0);
  assert.ok(moved.distanceTo(centre) > 8, 'it flies');
  const w = wheelPos(factory, 0);
  near(w.p.distanceTo(world(car, CAR_DEFS.skitter.wheels.front.x, CAR_DEFS.skitter.wheels.front.r, CAR_DEFS.skitter.wheels.front.track / 2)), 0, 1e-5, 'wheels stay attached');
  car.setPose({ x: 0, y: 0, z: 0, heading: 0, brake: 1 });
  near(world(car, 0, TUMBLE_CENTRE_Y, 0).distanceTo(moved), 0, 1e-6, 'setPose does not move a tumbling car (lights still update)');
  near(car.light.tail, 4, 1e-9, 'lights update during the tumble');
  // Same inputs, same flight.
  const twin = factory.build({ carId: 'skitter' });
  twin.setPose({ x: 20, y: 2, z: -3, heading: 0.5, slide: 0.2, travel: 3 });
  twin.startTumble({ v: 40, vFrac: 0.6, side: 1, groundY: -1, r1: 0.3, r2: 0.6, T: 1.8 });
  twin.updateTumble(0.2);
  twin.updateTumble(0.5);
  near(world(twin, 1, 0.3, 0.4).distanceTo(world(car, 1, 0.3, 0.4)), 0, 1e-6, 'deterministic');
  car.updateTumble(1.33);
  assert.ok(car.body.scale.x > 0.3 && car.body.scale.x < 0.7, 'shrinking between T − 0.55 and T − 0.40');
  car.updateTumble(1.5);
  assert.equal(car.body.scale.x, 0);
  car.endTumble();
  assert.equal(car.tumbling, false);
  car.setPose({ x: 1, y: 2, z: 3, heading: 0 });
  assert.equal(car.body.scale.x, 1);
  near(world(car, GUIDE_X, 0, 0).distanceTo(new THREE.Vector3(1, 2, 3)), 0, 1e-6, 'back on the guide after the tumble');
  near(car.root.quaternion.angleTo(new THREE.Quaternion()), 0, 1e-6, 'upright again');

  const proxy = car.getReflectionProxy();
  assert.equal(car.getReflectionProxy(), proxy, 'created once');
  assert.equal(proxy.material.name, 'M_CAR(reflection)');
  assert.ok(proxy.layers.isEnabled(REFLECTION_LAYER) && !proxy.layers.isEnabled(0), 'only on the reflection layer');
  assert.equal(proxy.geometry.index.count, factory.triangles('skitter').lod1 * 3);
  car.setPose({ x: 0, y: 0, z: 0, heading: 0.3 });
  scene.updateMatrixWorld(true);
  const roof = new THREE.Vector3(0, 1.2, 0).applyMatrix4(proxy.matrixWorld);
  near(roof.y, -1.2, 1e-6, 'mirrored in the road plane');
  near(roof.x, world(car, 0, 1.2, 0).x, 1e-6, 'directly under the body');
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  proxy.material.onBeforeCompile(sh);
  assert.equal(sh.uniforms.uEmGain.value, 1.5);
  assert.equal(sh.uniforms.uOutGain.value, 0.5);
  car.setGhost(true);
  assert.equal(proxy.parent.visible, false, 'no reflection of a hologram');
  factory.dispose();
});
