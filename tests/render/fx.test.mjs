// Effects (src/render/fx.js + fx/), camera director (src/render/cameras.js) and showroom orbit (src/render/showroom.js).
// Nothing is rendered: Three.js is loaded from lib/ for its maths and buffer classes, the canvas is a stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { getTrack, resolveSlot, poseAt, sampleAt } from '../../src/core/track/index.js';
import { trackDims } from '../../src/render/geom/trackGeom.js';
import { getCarDef } from '../../src/render/geom/carDefs.js';
import { resolveStyle } from '../../src/render/sky.js';
import {
  createCameraRig, createDirector, buildTracksideCameras, pickTrackside, buildIntroPath, cameraSpotClear, sightClear,
  CAMERA_MODES, TRACKSIDE, INTRO, DESLOT_CAM,
} from '../../src/render/cameras.js';
import { SLOT_HZ, hash01, slotCount, slotRange, stepKind, boostEnvelope, createStream, PREWARM_S } from '../../src/render/fx/sched.js';
import { createCarFrames, newFrame, GUIDE } from '../../src/render/fx/carframe.js';
import { createEmitters, hueRgb } from '../../src/render/fx/emitters.js';
import { createParticlePool, PARTICLE_BUDGET, PARTICLE_STRIDE, SPRITE } from '../../src/render/fx/particles.js';
import { createSkids, createRibbons, SKID, TRAIL, TRACE } from '../../src/render/fx/ribbons.js';
import { deslotPhase, RESLOT } from '../../src/render/fx/reslot.js';
import { buildTrackExtras, TUNNEL } from '../../src/render/fx/extras.js';
import { createOrbit, presetAim, SHOWROOM, SHOWROOM_PRESETS } from '../../src/render/showroom.js';

const trackOf = (slot) => getTrack(resolveSlot(slot).trackId);
const shared = () => ({
  uTime: { value: 0 }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0.003 },
  uPoolPos: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) }, uPoolCol: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
  uPoolR: { value: [1, 1, 1, 1, 1, 1] }, uHemiSky: { value: new THREE.Color() }, uHemiGround: { value: new THREE.Color() },
  uKeyDir: { value: new THREE.Vector3(0, -1, 0) }, uKeyCol: { value: new THREE.Color() }, uOutMax: { value: 1e4 },
});
// A pool that only records what is spawned.
const recorder = () => {
  const rows = [];
  return { rows, spawn(...a) { rows.push(a); } };
};
const carState = (s, o = {}) => ({
  s, p: s, d: 0, v: 40, phi: 0, lcSlope: 0, edge: 0, over: 0, draft: 0, boosting: false, mode: 'RACING', ghost: false, removed: false,
  missing: false, lane: 1, lc: null, aLong: 0, ...o,
});
const fxCar = (index, st, o = {}) => ({
  index, c: { st, isGhost: false, color: new THREE.Color(0.1, 0.8, 1), vTop: 56, id: `c${index}`, obj: {} }, isView: true, rateK: 1,
  sparkCore: [1, 1, 1], sparkTail: [1, 0.58, 0.05], sparkPrism: false, sparkStyle: 'streak', paint: [1, 0.8, 0], paint2: [0.1, 0.1, 0.1],
  trail: null, rearX: -1.25, rearHalf: 0.8, frontX: 1.25, frontHalf: 0.8, tailX: -2, tailY: 0.5, tailHalf: 0.6, ...o,
});

test('sched: hashes are stable, slot counts average to the rate, windows tile time without gaps or overlaps', () => {
  assert.equal(hash01(1, 2, 3, 4), hash01(1, 2, 3, 4));
  assert.notEqual(hash01(1, 2, 3, 4), hash01(1, 2, 3, 5));
  let n = 0;
  for (let k = 0; k < 12000; k++) n += slotCount(210, 7, 65, k);
  assert.ok(Math.abs(n - 21000) < 300, `210 /s over 100 s gave ${n}`);
  assert.equal(slotCount(0, 1, 1, 1), 0);
  // Any partition of (0, 2] into frames visits every slot exactly once.
  const seen = new Map();
  const r = { first: 0, last: -1 };
  let t = 0;
  const rnd = createStream();
  rnd.seed(99);
  while (t < 2) {
    const next = Math.min(2, t + 0.001 + rnd.next() * 0.06);
    slotRange(t, next, r);
    for (let k = r.first; k <= r.last; k++) seen.set(k, (seen.get(k) || 0) + 1);
    t = next;
  }
  assert.equal(seen.size, 2 * SLOT_HZ);
  for (const [k, c] of seen) assert.equal(c, 1, `slot ${k} visited ${c} times`);
  slotRange(-3, -2.9, r);
  assert.equal(r.last - r.first + 1, 12, 'negative (countdown) times work too');
  assert.equal(stepKind(null, 1), 'first');
  assert.equal(stepKind(2, 1), 'rewind');
  assert.equal(stepKind(1, 2), 'jump');
  assert.equal(stepKind(1, 1), 'pause');
  assert.equal(stepKind(1, 1.016), 'run');
});

test('sched: the boost envelope is 80 ms up, held, 350 ms down, and needs no event after a jump', () => {
  assert.equal(boostEnvelope(10, true, -Infinity, -Infinity), 1, 'boosting with no event seen = fully on');
  assert.ok(Math.abs(boostEnvelope(10.04, true, 10, -Infinity) - 0.5) < 1e-9);
  assert.equal(boostEnvelope(10.5, true, 10, -Infinity), 1);
  assert.ok(Math.abs(boostEnvelope(11.175, false, 10, 11) - 0.5) < 1e-9);
  assert.equal(boostEnvelope(11.4, false, 10, 11), 0);
  assert.equal(boostEnvelope(5, false, -Infinity, -Infinity), 0);
});

test('car frame: guide 1.4 m ahead of the centre, left is left, the outside of a corner is opposite to the slide', () => {
  const track = getTrack('lamp_loop');
  const frames = createCarFrames(track);
  const fr = newFrame();
  frames.at(carState(50), 0, fr);
  const c = poseAt(track, 50, 0);
  const g = poseAt(track, 50 + GUIDE, 0);
  assert.ok(Math.hypot(fr.gx - g.x, fr.gz + g.y) < 1e-9);
  const p = frames.point(fr, 0, 0, 0, [0, 0, 0]);
  assert.ok(Math.hypot(p[0] - c.x, p[2] + c.y) < 0.02, 'body centre is the car station');
  const l = frames.point(fr, 0, 1, 0, [0, 0, 0]);
  assert.ok(Math.abs((l[0] - p[0]) * c.nx + (l[2] - p[2]) * -c.ny - 1) < 1e-6, 'by = +1 is one metre to the left');
  assert.ok(Math.abs(fr.ux * fr.fx + fr.uy * fr.fy + fr.uz * fr.fz) < 1e-9 && fr.uy > 0.9);
  // A second ago at 40 m/s the car was 40 m back.
  frames.at(carState(50), 1, fr);
  const g1 = poseAt(track, 10 + GUIDE, 0);
  assert.ok(Math.hypot(fr.gx - g1.x, fr.gz + g1.y) < 1e-9);
  frames.at(carState(150, { phi: 12 }), 0, fr);
  assert.equal(fr.out, -1, 'nose left (phi > 0) = left turn, outside to the right');
  frames.at(carState(150, { phi: -12 }), 0, fr);
  assert.equal(fr.out, 1);
});

test('emitters: the same sim moment gives the same sparks whatever the frame rate; more edge, more sparks', () => {
  const track = getTrack('lamp_loop');
  const frames = createCarFrames(track);
  const run = (cuts, edge, opts = {}) => {
    const add = recorder();
    const alp = recorder();
    const emit = createEmitters({ additive: add, alpha: alp });
    emit.configure({ seed: 5, rate: opts.rate || 1, frames, track, WR: 5.5 });
    const st = carState(0, { edge, phi: 9, v: 40 });
    const cf = fxCar(0, st, opts.cf);
    const r = { first: 0, last: -1 };
    let t0 = 10;
    for (const t1 of cuts) {
      st.s = 120 + 40 * (t1 - 10);
      st.p = st.s;
      slotRange(t0, t1, r);
      emit.continuous(cf, { onStrip: false, onSlick: false }, t1, r.first, r.last);
      t0 = t1;
    }
    return { add: add.rows, alp: alp.rows };
  };
  // (Guide flares live 0.07 s and are not written for slots that are already older than that, so compare what is alive.)
  const alive = (rows) => rows.filter((p) => p[6] + p[7] > 10.5);
  const one = alive(run([10.5], 0.6).add);
  const many = alive(run(Array.from({ length: 30 }, (_, i) => 10 + (i + 1) / 60), 0.6).add);
  const odd = alive(run([10.013, 10.2, 10.21, 10.37, 10.5], 0.6).add);
  assert.ok(one.length > 40, `particles alive after 0.5 s at edge 0.6: ${one.length}`);
  for (const other of [many, odd]) {
    assert.equal(other.length, one.length);
    for (let i = 0; i < one.length; i++) {
      for (let k = 0; k < one[i].length; k++) assert.ok(Math.abs(one[i][k] - other[i][k]) < 1e-6, `particle ${i} field ${k}: ${one[i][k]} vs ${other[i][k]}`);
    }
  }
  // 04 §8.3: 30 + 170·edge per second (× 1.5 for a view's car), plus one guide flare per slot.
  const sparks = (rows) => rows.filter((p) => p[21] === SPRITE.STREAK).length;
  const lo = sparks(run([12], 0.1).add);
  const hi = sparks(run([12], 1.0).add);
  assert.ok(Math.abs(lo - 2 * 47 * 1.5) < 25, `edge 0.1: ${lo}`);
  assert.ok(Math.abs(hi - 2 * 200 * 1.5) < 50, `edge 1.0: ${hi}`);
  assert.equal(run([12], 0).add.length, 0, 'no sparks off the edge');
  const low = sparks(run([12], 1.0, { rate: PARTICLE_BUDGET.low.rate }).add);
  assert.ok(Math.abs(low / hi - 0.35) < 0.05, 'the low tier emits 35 %');
  // Every spark is born at the guide and flies to the outside (phi > 0 → outside is to the right of travel).
  const fr = newFrame();
  for (const p of one.filter((x) => x[21] === SPRITE.STREAK).slice(0, 40)) {
    const age = 10.5 - p[6];
    frames.at(carState(120 + 40 * 0.5, { phi: 9 }), age, fr);
    assert.ok(Math.hypot(p[0] - fr.gx, p[1] - fr.gy, p[2] - fr.gz) < 1.6, 'born on the braid, between the guide and the car centre');
    assert.ok(p[3] * fr.lx + p[4] * fr.ly + p[5] * fr.lz < 0, 'thrown to the right');
    assert.ok(p[7] >= 0.25 && p[7] <= 0.55, 'life 0.25–0.55 s');
  }
  // Spark styles: leaf sends a quarter of the sparks to the alpha pool; prism randomises the tail hue.
  const leaf = run([12], 1.0, { cf: { sparkStyle: 'leaf' } });
  assert.ok(leaf.alp.length > 0.15 * hi && leaf.alp.length < 0.35 * hi, `leaf flakes: ${leaf.alp.length} of ${hi}`);
  const prism = run([11], 1.0, { cf: { sparkPrism: true, sparkStyle: 'prism' } }).add.filter((p) => p[21] === SPRITE.STREAK);
  assert.ok(new Set(prism.map((p) => `${p[14].toFixed(2)},${p[15].toFixed(2)}`)).size > 20, 'prism tails differ');
  assert.deepEqual(hueRgb(0, [0, 0, 0]), [1, 0, 0]);
});

test('emitters: smoke, strip, slick, draft, boost and every burst write finite particles', () => {
  const track = trackOf('T7');
  const frames = createCarFrames(track);
  const add = recorder();
  const alp = recorder();
  const emit = createEmitters({ additive: add, alpha: alp });
  emit.configure({ seed: 3, rate: 1, frames, track, WR: 5.5, dust: true });
  const st = carState(300, { edge: 1, over: 0.3, phi: 30, d: -3, draft: 1, boosting: true });
  const cf = fxCar(0, st);
  const other = fxCar(1, carState(307, { d: -3 }));
  emit.continuous(cf, { onStrip: true, onSlick: true }, 20, 20 * SLOT_HZ - 59, 20 * SLOT_HZ);
  assert.ok(emit.rates.spark > 0 && emit.rates.smoke > 0 && emit.rates.ember === 60 && emit.rates.draft > 0 && emit.rates.strip > 0 && emit.rates.slick > 0);
  assert.equal(emit.rates.scrape, 80, 'outer lane, 30° of slide: the rear corner is on the barrier');
  const smoke = alp.rows.filter((p) => p[21] === SPRITE.SMOKE);
  assert.ok(smoke.length > 20, `smoke and dust puffs: ${smoke.length}`);
  const before = [add.rows.length, alp.rows.length];
  emit.draftPulse(other, 20, 0);
  emit.bump(cf, other, 6, 20, 0.01, [0, 0, 0]);
  emit.deslotBurst(cf, 10, 1, 20, 30, 0, 5, 20);
  emit.bounce(cf, 10, 0, 20, 0.7, 20.4, 1);
  emit.puff(cf, 10, 2, 20, 21);
  emit.reslot(cf, 21.8);
  emit.cellFilled(cf, 20, 0);
  emit.stripEnter(cf, 20, 0);
  emit.launch(cf, 0);
  emit.confetti(cf, 0, 10, 5, frames.road(4, 0, newFrame()), -1, 120, 30, 0);
  emit.confetti(cf, 0, 10, -5, frames.road(4, 0, newFrame()), 1, 120, 30, 1);
  assert.equal(add.rows.length - before[0], 1 + (24 + 1) + (40 + 1) + 8 + 16 + (1 + 24) + (1 + 12) + (1 + 20) + 20, 'additive burst sizes of 04 §8.3 (strip pickup: 1 ring + 20 motes)');
  assert.equal(alp.rows.length - before[1], 12 + 3 + 240, 'debris, bounce flakes, confetti');
  for (const p of [...add.rows, ...alp.rows]) assert.ok(p.every(Number.isFinite), 'finite');
  const conf = alp.rows.slice(-240);
  assert.ok(conf.every((p) => p[7] === 3.5 && p[4] >= 14 && p[4] <= 22), 'confetti: 3.5 s, up 14–22 m/s');
  assert.ok(conf.filter((p) => p[6] >= 30.25).length === 120, 'second volley 0.25 s later');
});

test('particle pool: ring buffer, two upload ranges at the wrap, tier capacities of 04 §8.2', () => {
  const pool = createParticlePool(THREE, { alpha: false, capacity: 16, shared: shared(), sprites: { value: null }, camVel: { value: new THREE.Vector3() } });
  const spawn = (birth) => pool.spawn(0, 0, 0, 0, 0, 0, birth, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0.5);
  for (let i = 0; i < 12; i++) spawn(0);
  const buf = pool.mesh.geometry.getAttribute('aPos').data;
  pool.flush(0.5);
  assert.deepEqual(buf.updateRanges.map((r) => [r.start, r.count]), [[0, 12 * PARTICLE_STRIDE]]);
  assert.equal(pool.mesh.visible, true);
  assert.equal(pool.alive(0.5), 12);
  buf.updateRanges.length = 0;
  for (let i = 0; i < 8; i++) spawn(1.2); // wraps: slots 12–15 and 0–3
  pool.flush(1.3);
  assert.deepEqual(buf.updateRanges.map((r) => [r.start, r.count]), [[0, 4 * PARTICLE_STRIDE], [12 * PARTICLE_STRIDE, 4 * PARTICLE_STRIDE]]);
  assert.equal(pool.alive(1.3), 8, 'the first twelve have died of age');
  pool.flush(2.5);
  assert.equal(pool.mesh.visible, false, 'nothing alive: no draw call');
  pool.setCapacity(8);
  assert.equal(pool.mesh.geometry.instanceCount, 8);
  assert.equal(pool.alive(1.3), 0);
  assert.deepEqual([PARTICLE_BUDGET.high.additive, PARTICLE_BUDGET.med.additive, PARTICLE_BUDGET.low.additive], [1536, 1024, 512]);
  assert.deepEqual([PARTICLE_BUDGET.high.alpha, PARTICLE_BUDGET.med.alpha, PARTICLE_BUDGET.low.alpha], [512, 320, 160]);
  assert.deepEqual([PARTICLE_BUDGET.high.rate, PARTICLE_BUDGET.med.rate, PARTICLE_BUDGET.low.rate], [1, 0.65, 0.35]);
});

test('skid marks: laid every 0.6 m of travel while sliding 8° or more, independent of the frame rate', () => {
  const track = getTrack('lamp_loop');
  const frames = createCarFrames(track);
  const lay = (fps) => {
    const skids = createSkids(THREE, shared());
    skids.load(frames);
    const st = carState(100, { phi: 0 });
    const cf = fxCar(0, st);
    const n = Math.round(1.5 * fps);
    for (let i = 0; i <= n; i++) {
      const t = i / fps;
      st.p = 100 + 40 * t;
      st.s = st.p;
      st.phi = t > 0.5 && t < 1.2 ? 18 : 0; // slides from 120 m to 148 m
      skids.update(cf, t, false);
    }
    skids.flush(1.5);
    return { skids, pos: skids.mesh.geometry.getAttribute('position').array, att: skids.mesh.geometry.getAttribute('aSkid').array };
  };
  const a = lay(60);
  const b = lay(24);
  const expected = Math.round((148 - 120) / SKID.STEP);
  assert.ok(Math.abs(a.skids.stats.segments - expected) <= 4, `segments: ${a.skids.stats.segments} (about ${expected})`);
  assert.ok(Math.abs(a.skids.stats.segments - b.skids.stats.segments) <= 4);
  // The cross-sections sit on the same 0.6 m grid of travel at both frame rates.
  const grid = (r) => { const q = poseAt(track, 0, 0); return r.pos[6 * 4 * 3]; };
  assert.ok(Math.abs(grid(a) - grid(b)) < 0.7);
  assert.equal(a.skids.mesh.visible, true);
  // Each segment is 0.6 m long, 0.24 m (or a little more, sideways) wide, 3 cm above the road, under a rear wheel.
  const seg = 5 * 4 * 3;
  const len = Math.hypot(a.pos[seg + 6] - a.pos[seg], a.pos[seg + 8] - a.pos[seg + 2]);
  const wid = Math.hypot(a.pos[seg + 3] - a.pos[seg], a.pos[seg + 5] - a.pos[seg + 2]);
  assert.ok(Math.abs(len - SKID.STEP) < 0.05, `length ${len}`);
  assert.ok(wid >= SKID.WIDTH && wid < SKID.WIDTH * 1.7, `width ${wid}`);
  assert.ok(a.att[0] === 0 && a.att[6] > 0, 'a run starts from zero alpha');
  assert.ok(a.att[seg + 6] >= 0.15 && a.att[seg + 6] <= 0.6, 'alpha clamp((phi − 8) / 20, 0.15, 0.6)');
  a.skids.flush(40);
  assert.equal(a.skids.mesh.visible, false, 'faded after 12 s: no draw call');
  // After a jump in time the last metres are back-filled from the current slide.
  const j = createSkids(THREE, shared());
  j.load(frames);
  j.update(fxCar(0, carState(300, { phi: 20, p: 300 })), 50, true);
  assert.ok(j.stats.segments >= Math.floor(SKID.BACKFILL_M / SKID.STEP) - 1);
});

test('ribbons: the boost trail tapers and fades from the tail lights; the lane trace follows the switch curve', () => {
  const track = getTrack('lamp_loop');
  const frames = createCarFrames(track);
  const rib = createRibbons(THREE, shared());
  rib.load(frames, track);
  const st = carState(40, { p: 40, lc: { state: 'CHANGING', u: 0.25, from: 1, to: 0 } });
  const cf = fxCar(0, st);
  rib.trail(cf, 1, 5);
  rib.update(1);
  assert.equal(rib.mesh.visible, true);
  assert.equal(rib.stats.trails, 1);
  const pos = rib.mesh.geometry.getAttribute('position').array;
  const col = rib.mesh.geometry.getAttribute('aCol').array;
  const w = (i) => Math.hypot(pos[i * 6 + 3] - pos[i * 6], pos[i * 6 + 4] - pos[i * 6 + 1], pos[i * 6 + 5] - pos[i * 6 + 2]);
  assert.ok(Math.abs(w(0) - TRAIL.W0) < 1e-3 && Math.abs(w(TRAIL.SEGMENTS) - TRAIL.W1) < 1e-3, 'width 0.32 → 0.05 m');
  assert.ok(col[5] > 1 && col[TRAIL.SEGMENTS * 8 + 1] === 0, 'HDR at the car, zero at the tail');
  const tail = frames.point(frames.at(st, 0, newFrame()), -2.05, 0.6, 0.5, [0, 0, 0]);
  assert.ok(Math.hypot((pos[0] + pos[3]) / 2 - tail[0], (pos[2] + pos[5]) / 2 - tail[2]) < 1e-3, 'starts at the left tail light');
  const far = frames.point(frames.at(st, TRAIL.SPAN_S, newFrame()), -2.05, 0.6, 0.5, [0, 0, 0]);
  const e = TRAIL.SEGMENTS * 6;
  assert.ok(Math.hypot((pos[e] + pos[e + 3]) / 2 - far[0], (pos[e + 2] + pos[e + 5]) / 2 - far[2]) < 1e-3, 'ends where the car was 0.26 s ago');
  rib.trail(cf, 0, 5);
  rib.update(1.1);
  assert.equal(rib.stats.trails, 0);

  // Lane change from lane 1 to lane 0 (to the left), a quarter done: the trace is laid over the 18 m of the switch.
  rib.laneStart(cf, 1, 0, 2);
  rib.update(2);
  assert.equal(rib.stats.traces, 1);
  assert.equal(rib.stats.blades, 1);
  assert.equal(rib.blades.visible, true);
  const base = 8 * 2 * (TRAIL.SEGMENTS + 1) * 2;
  const p0 = 40 - 0.25 * TRACE.LEN;
  for (const i of [0, 6, 12]) {
    const u = i / TRACE.SEGMENTS;
    const q = u * u * u * (u * (6 * u - 15) + 10);
    const want = poseAt(track, p0 + u * TRACE.LEN, track.offsets[1] + (track.offsets[0] - track.offsets[1]) * q);
    const v = (base + i * 2) * 3;
    assert.ok(Math.hypot((pos[v] + pos[v + 3]) / 2 - want.x, (pos[v + 2] + pos[v + 5]) / 2 + want.y) < 1e-3, `trace section ${i}`);
  }
  const cv = (i) => col[(base + i * 2) * 4 + 1];
  assert.ok(cv(2) > 0 && cv(8) === 0, 'revealed only up to the car');
  st.p = 40 + 0.75 * TRACE.LEN;
  rib.laneEnd(cf, false, 2.4);
  rib.update(2.4);
  assert.ok(cv(11) > 0, 'fully revealed at the end');
  rib.update(2.4 + TRACE.FADE_S + 0.01);
  assert.equal(rib.stats.traces, 0, 'gone 0.6 s after laneEnd');
  assert.equal(rib.stats.blades, 0, 'the blade folded away');
  assert.equal(rib.mesh.visible, false);
});

test('deslot timeline of 04 §8.6: tumble, shrink at T − 0.55, beam at T − 0.40, hover and pulse when blocked', () => {
  const T = 1.8;
  assert.deepEqual(deslotPhase(0.5, T), { phase: 'tumble', scale: 1, height: RESLOT.DROP_FROM, beam: 0 });
  const mid = deslotPhase(T - 0.475, T);
  assert.equal(mid.phase, 'shrink');
  assert.ok(Math.abs(mid.scale - 0.5) < 1e-9);
  const b0 = deslotPhase(T - 0.36, T);
  assert.equal(b0.phase, 'beam');
  assert.ok(Math.abs(b0.beam - 0.5) < 1e-6 && b0.height > 2.4, 'the beam comes in over 80 ms, the hologram starts 3 m up');
  const land = deslotPhase(T - 0.1, T);
  assert.ok(Math.abs(land.height - RESLOT.HOVER) < 1e-9 && land.beam === 1, 'down to 0.6 m by T − 0.10');
  const blocked = [0, 1, 2, 3, 4, 5].map((i) => deslotPhase(T + 0.2 + i / 18, T).beam);
  assert.ok(Math.max(...blocked) > 0.9 && Math.min(...blocked) < 0.5, 'pulsing at 3 Hz while the re-slot is blocked');
  // The shakedown (T = 0.8): the tumble is shown for at least 0.25 s.
  assert.equal(deslotPhase(0.24, 0.8).phase, 'tumble');
  assert.equal(deslotPhase(0.3, 0.8).phase, 'shrink');
  assert.equal(deslotPhase(0.45, 0.8).phase, 'beam');
});

test('track extras: tunnel ribs on T9 leave the camera corridor open, pinch arrows on T8 / T11 lie on the road', () => {
  const look = { neonL: [1, 0, 1], neonR: [0, 1, 1], dark: [0.02, 0.02, 0.03], warn: [1, 0.6, 0] };
  assert.equal(buildTrackExtras(getTrack('lamp_loop'), trackDims(getTrack('lamp_loop')), look), null);
  const t9 = trackOf('T9');
  const d9 = trackDims(t9);
  const g = buildTrackExtras(t9, d9, look);
  assert.equal(g.tunnels, 1);
  assert.ok(g.ribs >= 20 && g.triangles > 2000 && g.triangles < 6000, `${g.ribs} ribs, ${g.triangles} triangles`);
  assert.ok(g.positions.every(Number.isFinite));
  assert.ok(Math.max(...g.indices) < g.positions.length / 3);
  // No camera of any mode comes near a rib while its car drives through the tunnel.
  const f = t9.features.find((x) => x.type === 'tunnel');
  let nearest = Infinity;
  for (const mode of ['chase', 'far']) {
    for (const aspect of [390 / 844, 844 / 390]) {
      for (const d of t9.offsets) {
        const rig = createCameraRig(THREE, t9, d9);
        for (let s = f.s0 - 10; s <= f.s1 + 30; s += 3) {
          rig.snap();
          rig.update({ s, d, v: 45, aLong: 0, boosting: false, over: 0, edge: 0 }, { mode, aspect, vTop: 56, time: 0 }, 0);
          const c = rig.camera.position;
          for (let i = 0; i < g.positions.length; i += 3) {
            const dist = Math.hypot(g.positions[i] - c.x, g.positions[i + 1] - c.y, g.positions[i + 2] - c.z);
            if (dist < nearest) nearest = dist;
          }
        }
      }
    }
  }
  assert.ok(nearest > 0.9, `closest rib vertex to a camera: ${nearest.toFixed(2)} m`);
  assert.ok(TUNNEL.GAP >= 2.2);
  for (const slot of ['T8', 'T11']) {
    const t = trackOf(slot);
    const dims = trackDims(t);
    const e = buildTrackExtras(t, dims, look);
    assert.equal(e.pinches, 1);
    const pz = t.hazards.find((h) => h.type === 'pinch');
    const arrows = (t.lanes - 1) * 3;
    assert.equal(e.triangles, arrows * 3 + 4 * 8, `${slot}: three arrows per slick lane, four beacons`);
    // Arrow vertices (pulse kind 1, on the road) sit a few centimetres above the banked surface inside the deck.
    let n = 0;
    for (let i = 0; i < e.positions.length / 3 && n < arrows * 7; i++, n++) {
      let best = Infinity;
      for (let s = pz.s0 - 50; s <= pz.s0; s += 0.5) {
        for (const d of [-4.5, -3, -1.5, 0, 1.5, 3, 4.5]) {
          const p = poseAt(t, s, d);
          const dd = Math.hypot(p.x - e.positions[i * 3], p.y + e.positions[i * 3 + 2]);
          if (dd < best && dd < 1.2) best = Math.abs(p.z - e.positions[i * 3 + 1]);
        }
      }
      assert.ok(best < 0.3, `${slot} arrow vertex ${i} is ${best.toFixed(2)} m off the road`);
    }
  }
});

test('trackside cameras (04 §9.6): beside every corner (infield when banked), clear of every deck, cut by the rules', () => {
  assert.ok(CAMERA_MODES.includes('trackside'));
  for (const slot of ['T1', 'T2', 'T3', 'T5', 'T6', 'T8', 'T9', 'T10', 'T11']) {
    const track = trackOf(slot);
    const dims = trackDims(track);
    const sites = buildTracksideCameras(track, dims, []);
    assert.ok(sites.length >= Math.min(4, track.corners.length), `${slot}: ${sites.length} sites`);
    for (const c of sites) {
      // Not on, under or over any part of the deck.
      assert.ok(cameraSpotClear(track, dims, [], c.x, c.y, c.z, c.s), `${slot} site at ${c.s.toFixed(0)}`);
      const p = poseAt(track, c.s, 0);
      const off = Math.hypot(c.x - p.x, c.z + p.y);
      assert.ok(off >= dims.WB + TRACKSIDE.CORNER_OUT - 0.01 && off <= dims.WB + TRACKSIDE.CRANE_OUT + 0.01, `${slot}: ${off.toFixed(1)} m from the centreline`);
      assert.ok(c.y >= p.z + TRACKSIDE.HEIGHT - 1e-6);
    }
    for (let i = 1; i < sites.length; i++) assert.ok(sites[i].s >= sites[i - 1].s);
  }
  // A prop standing on a site removes it; on a banked corner the camera then falls back to the outside.
  const t1 = getTrack('lamp_loop');
  const d1 = trackDims(t1);
  const all = buildTracksideCameras(t1, d1, []);
  const bankOf = (c) => Math.abs(poseAt(t1, c.s, 0).tanBank);
  const flat = all.find((c) => c.kind === 'corner' && bankOf(c) <= TRACKSIDE.BANKED);
  const bowl = all.find((c) => c.kind === 'corner' && bankOf(c) > TRACKSIDE.BANKED);
  assert.ok(flat && bowl, 'Lamp Loop has a flat and a banked corner');
  const blocked = buildTracksideCameras(t1, d1, [{ name: 'tower', x: flat.x, z: flat.z, r: 3, y0: -5, y1: 40 }]);
  assert.equal(blocked.length, all.length - 1);
  // The bowl's camera is on the inside of the turn (k > 0 = left turn = +d side), the fallback on the outside.
  const side = (c) => { const p = poseAt(t1, c.s, 0); return Math.sign((c.x - p.x) * p.nx + (-c.z - p.y) * p.ny); };
  const k = sampleAt(t1, bowl.s).kPhys;
  assert.equal(side(bowl), Math.sign(k), 'banked corner: infield');
  const fallback = buildTracksideCameras(t1, d1, [{ name: 'tower', x: bowl.x, z: bowl.z, r: 3, y0: -5, y1: 40 }]);
  assert.equal(fallback.length, all.length);
  const out = fallback.find((c) => Math.abs(c.s - bowl.s) < 1);
  assert.equal(side(out), -Math.sign(k), 'no room in the infield: outside');
  // Every site sees over its own barrier: the 30° bowl's raised outer wall forced the outside camera up.
  const pOut = poseAt(t1, out.s, 0);
  assert.ok(out.y > pOut.z + TRACKSIDE.HEIGHT + 1, `outside bowl camera raised to ${(out.y - pOut.z).toFixed(1)} m`);
  for (let ds = -80; ds <= 20; ds += 5) {
    for (const d of [-3, 0, 3]) {
      const c = poseAt(t1, ((bowl.s + ds) % t1.L + t1.L) % t1.L, d);
      assert.ok(sightClear(t1, d1, [], bowl.x, bowl.y, bowl.z, c.x, c.z + TRACKSIDE.SIGHT_UP, -c.y), `bowl camera sees a car ${ds} m away in lane d=${d}`);
    }
  }
  // From the old outside spot at 6 m the bowl's wall hides a car at the apex: the sight test says so.
  const cOld = poseAt(t1, bowl.s, -side(bowl) * (d1.WB + TRACKSIDE.CORNER_OUT));
  const car0 = poseAt(t1, bowl.s, 0);
  assert.equal(sightClear(t1, d1, [], cOld.x, car0.z + TRACKSIDE.HEIGHT, -cOld.y, car0.x, car0.z + TRACKSIDE.SIGHT_UP, -car0.y), false);
  // Switching: nearest ahead within [−20, +80] m, never before 2.5 s.
  const sites = [{ s: 100 }, { s: 150 }, { s: 400 }];
  assert.equal(pickTrackside(sites, 600, 60, -1, 99), 0);
  assert.equal(pickTrackside(sites, 600, 101, 0, 1), 0, 'held: the shot is only 1 s old');
  assert.equal(pickTrackside(sites, 600, 101, 0, 3), 1, 'next camera ahead');
  assert.equal(pickTrackside(sites, 600, 165, 1, 3), 1, 'just passed, nothing ahead within 80 m: stay');
  assert.equal(pickTrackside(sites, 600, 260, 1, 3), 2, 'well past: go to the next one ahead');
  assert.equal(pickTrackside(sites, 600, 590, 2, 3), 0, 'wraps round the lap');
  // Visibility: a site that cannot see the car is skipped; a blocked live shot is left after 0.8 s; when no site
  // can see the car the plain rules apply.
  const blind = new Set([0]);
  const vis = (i) => !blind.has(i);
  assert.equal(pickTrackside(sites, 600, 60, -1, 99, vis), 1, 'site 0 is blocked: the next one that sees the car');
  assert.equal(pickTrackside(sites, 600, 90, 0, 0.5, vis), 0, 'blocked, but the shot is only 0.5 s old');
  assert.equal(pickTrackside(sites, 600, 90, 0, 1, vis), 1, 'blocked live shot: cut early');
  assert.equal(pickTrackside(sites, 600, 60, -1, 99, () => false), 0, 'nobody sees it: plain rules');
  assert.equal(pickTrackside(sites, 600, 101, 0, 3, () => true), 1, 'all visible: same as without the test');
});

const viewOf = (rig) => ({ camera: rig.camera, rig, focusY: 0.4, tiltGain: 1, rotate180: false, boostFx: 0, speedFx: 0 });
const forward = (cam) => new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);

test('director: the trackside camera frames the car with a long lens; the intro ends exactly on the chase pose', () => {
  const track = getTrack('lamp_loop');
  const dims = trackDims(track);
  const dir = createDirector(THREE, track, dims, {});
  const rig = createCameraRig(THREE, track, dims);
  const st = carState(120, { mode: 'RACING' });
  const pose = poseAt(track, 120 + GUIDE, 0);
  const car = { st, obj: { root: { position: new THREE.Vector3(pose.x, pose.z, -pose.y) } }, vTop: 56 };
  const args = { mode: 'trackside', time: 5, dt: 1 / 60, realDt: 1 / 60, car, nViews: 1, state: 'RUNNING', autoIntro: true };
  // Landscape: a constant 12 m vertical frame, aimed AIM_LOW of the frame below the car (car in the upper part).
  rig.update(st, { mode: 'trackside', aspect: 844 / 390, vTop: 56, time: 5 }, 0);
  const vo = viewOf(rig);
  assert.equal(dir.frame(0, vo, args), 'trackside');
  const site = dir.sites[dir.state[0].site];
  assert.ok(rig.camera.position.distanceTo(new THREE.Vector3(site.x, site.y, site.z)) < 1e-9);
  // The aim is the body centre (final round): 1.4 m behind the root (the guide point) along the track, 0.6 m up.
  const tg = poseAt(track, 120, 0);
  const body = car.obj.root.position.clone().add(new THREE.Vector3(-1.4 * tg.tx, 0.6, 1.4 * tg.ty));
  const to = body.clone().sub(rig.camera.position);
  const fov = 2 * Math.atan(6 / to.length()) * 180 / Math.PI;
  const fovC = Math.min(50, Math.max(12, fov));
  assert.ok(Math.abs(rig.camera.fov - fovC) < 1e-6, 'a constant 12 m frame, clamped to 12°–50°');
  const aim = to.clone().add(new THREE.Vector3(0, -TRACKSIDE.AIM_LOW * 2 * to.length() * Math.tan(fovC * Math.PI / 360), 0));
  assert.ok(forward(rig.camera).angleTo(aim) < 1e-3, 'looks just below the car');
  assert.ok(vo.focusY > 0.6 && vo.focusY < 0.75, `tilt-shift focus on the car, above the centre (${vo.focusY})`);
  assert.equal(vo.tiltGain, TRACKSIDE.TILT);
  // Portrait: 12 m across the narrow (horizontal) side, so the frame is 12 / aspect m tall, up to 80°; the car is
  // centred (the landscape offset filled half a phone screen with near deck).
  const dirP = createDirector(THREE, track, dims, {});
  rig.update(st, { mode: 'trackside', aspect: 0.46, vTop: 56, time: 5 }, 0);
  const voP = viewOf(rig);
  assert.equal(dirP.frame(0, voP, args), 'trackside');
  const toP = body.clone().sub(rig.camera.position);
  const fovP = Math.min(TRACKSIDE.FOV_MAX_PORTRAIT, Math.max(12, 2 * Math.atan(6 / 0.46 / toP.length()) * 180 / Math.PI));
  assert.ok(Math.abs(rig.camera.fov - fovP) < 1e-6, `portrait frame ${rig.camera.fov.toFixed(1)}° vs ${fovP.toFixed(1)}°`);
  const wide = 2 * toP.length() * Math.tan(fovP * Math.PI / 360) * 0.46;
  assert.ok(wide >= Math.min(12, 2 * toP.length() * Math.tan(TRACKSIDE.FOV_MAX_PORTRAIT * Math.PI / 360) * 0.46) - 1e-6 && wide > 5.5, `portrait frame ${wide.toFixed(1)} m wide at the car`);
  assert.ok(forward(rig.camera).angleTo(toP) < 1e-3, 'portrait: looks straight at the car');
  assert.ok(Math.abs(voP.focusY - 0.5) < 0.02, `portrait: the car is centred (${voP.focusY})`);

  // Intro: over the countdown, from the key pose to the chase pose with no jump at the end.
  const intro = buildIntroPath(track, dims, []);
  assert.equal(intro.ok, true);
  const grid = carState(-6, { mode: 'GRID', v: 0 });
  const g = poseAt(track, -6 + GUIDE, 0);
  const gridCar = { st: grid, obj: { root: { position: new THREE.Vector3(g.x, g.z, -g.y) } }, vTop: 56 };
  const shot = (time) => {
    rig.snap();
    rig.update(grid, { mode: 'chase', aspect: 0.46, vTop: 56, time }, 0);
    const chase = { p: rig.camera.position.clone(), q: rig.camera.quaternion.clone(), fov: rig.camera.fov };
    const v = viewOf(rig);
    const which = dir.frame(0, v, { mode: 'chase', time, dt: 1 / 60, realDt: 1 / 60, car: gridCar, nViews: 1, state: 'COUNTDOWN', autoIntro: true });
    return { which, chase, p: rig.camera.position.clone(), q: rig.camera.quaternion.clone(), fov: rig.camera.fov };
  };
  const a = shot(INTRO.START);
  assert.equal(a.which, 'intro');
  assert.ok(a.p.distanceTo(new THREE.Vector3(...intro.k0)) < 1e-6 && Math.abs(a.fov - INTRO.FOV) < 1e-6, 'starts on K0 at 40°');
  const end = shot(INTRO.START + INTRO.COUNTDOWN - 0.004);
  assert.equal(end.which, 'intro');
  assert.ok(end.p.distanceTo(end.chase.p) < 0.01 && end.q.angleTo(end.chase.q) < 0.002 && Math.abs(end.fov - end.chase.fov) < 0.01, 'lands on the chase pose');
  assert.equal(shot(INTRO.START + INTRO.COUNTDOWN + 0.01).which, 'none', 'done well before GO');
  assert.ok(INTRO.START + INTRO.COUNTDOWN <= -0.8);
  let last = a.p;
  for (let t = INTRO.START; t < INTRO.START + INTRO.COUNTDOWN; t += 1 / 30) {
    const s = shot(t);
    assert.ok(s.p.distanceTo(last) < 6, `no jump along the path at ${t.toFixed(2)}`);
    assert.ok(s.p.y > g.z + 3, 'never dips to the road');
    last = s.p;
  }
  dir.skipIntro();
  assert.equal(shot(-2.5).which, 'none', 'a tap skips it');
  dir.reset();
  assert.equal(dir.frame(0, viewOf(rig), { mode: 'chase', time: -2.5, dt: 0, realDt: 0, car: gridCar, nViews: 2, state: 'COUNTDOWN', autoIntro: true }), 'none', 'no intro in split-screen');
});

test('director: the deslot camera holds, tracks the tumbling car, and hands back to the chase pose (04 §9.4)', () => {
  const track = getTrack('lamp_loop');
  const dims = trackDims(track);
  const dir = createDirector(THREE, track, dims, {});
  const rig = createCameraRig(THREE, track, dims);
  const st = carState(150, { mode: 'RACING', v: 45 });
  rig.update(st, { mode: 'chase', aspect: 0.46, vTop: 56, time: 9 }, 0);
  const hold = rig.camera.position.clone();
  const p = poseAt(track, 150, 0);
  const e = { type: 'deslot', pos: { x: p.x, y: p.y, z: p.z }, tangent: { x: p.tx, y: p.ty, z: 0 }, v: 45 };
  dir.onDeslot(0, rig.camera, e, 9, 1.8);
  const root = { position: new THREE.Vector3(p.x, p.z + 0.5, -p.y) };
  const car = { st: { ...st, mode: 'DESLOTTED', v: 0 }, obj: { root }, vTop: 56 };
  const at = (t, nViews = 1) => {
    // The car flies off to the right and comes down; the rig sits on the re-slot point.
    root.position.set(p.x + p.tx * 30 * t + p.nx * -8 * t, p.z + 0.5 + 6 * t - 4 * t * t, -(p.y + p.ty * 30 * t + p.ny * -8 * t));
    rig.snap();
    rig.update(car.st, { mode: 'chase', aspect: 0.46, vTop: 56, time: 9 + t }, 0);
    const chase = { p: rig.camera.position.clone(), q: rig.camera.quaternion.clone(), fov: rig.camera.fov };
    const which = dir.frame(0, viewOf(rig), { mode: 'chase', time: 9 + t, dt: 1 / 60, realDt: 1 / 60, car, nViews, state: 'RUNNING', autoIntro: true });
    return { which, chase, cam: rig.camera };
  };
  const h = at(0.1);
  assert.equal(h.which, 'deslot');
  assert.ok(h.cam.position.distanceTo(hold) < 1e-6, 'hold: position frozen for 0.15 s');
  const tr = at(0.9);
  // 04's spot, 9 m back and 7 m up, pulled along toward the car once it is further than FOLLOW m in plan (R2-RENDER-02).
  const want = new THREE.Vector3(p.x - p.tx * 9, p.z + 7, -(p.y - p.ty * 9));
  const toCar = new THREE.Vector3(root.position.x - want.x, 0, root.position.z - want.z);
  if (toCar.length() > DESLOT_CAM.FOLLOW) want.addScaledVector(toCar, 1 - DESLOT_CAM.FOLLOW / toCar.length());
  assert.ok(tr.cam.position.distanceTo(want) < hold.distanceTo(want), 'track: easing to 9 m back, 7 m up (pulled along)');
  assert.ok(forward(tr.cam).angleTo(root.position.clone().sub(tr.cam.position)) < 0.01, 'looking at the tumbling car');
  assert.ok(tr.cam.fov < tr.chase.fov - 6, 'zooming in');
  // (Checked at T − 0.05 itself: since R2-RENDER-02 the camera may follow the car 30-40 m away, and 10 ms before the
  // end of the smoothstep it is still a few centimetres off.)
  const ret = at(1.8 - 0.05);
  assert.equal(ret.which, 'deslot');
  assert.ok(ret.cam.position.distanceTo(ret.chase.p) < 0.01 && ret.cam.quaternion.angleTo(ret.chase.q) < 0.01, 'return: back on the chase pose by T − 0.05');
  // Versus: the chase position, looking half-way toward the car.
  dir.onDeslot(0, rig.camera, e, 9, 1.8);
  const vs = at(0.9, 2);
  assert.ok(vs.cam.position.distanceTo(vs.chase.p) < 1e-6);
  const full = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(vs.cam.position, root.position, new THREE.Vector3(0, 1, 0)));
  assert.ok(Math.abs(vs.cam.quaternion.angleTo(vs.chase.q) - 0.5 * full.angleTo(vs.chase.q)) < 0.02);
  car.st.mode = 'RACING';
  assert.equal(at(1.0).which, 'none', 'over as soon as the car is back on the track');
});

test('showroom orbit (04 §9.9): idle turn, drag with inertia, presets with a 0.5 s ease, the reveal', () => {
  const o = createOrbit();
  const run = (s, drag) => { for (let i = 0; i < Math.round(s * 60); i++) o.update(1 / 60, drag || null); };
  run(1);
  const az0 = o.az;
  run(1);
  assert.ok(Math.abs(((o.az - az0 + 540) % 360 - 180) - SHOWROOM.idleSpeed) < 0.2, 'idle: 12° per second');
  assert.equal(o.el, SHOWROOM.idleEl);
  // Drag: 100 px to the left turns the car, vertical drag is clamped to 6°–35°.
  const before = o.az;
  o.update(1 / 60, { dx: -100, dy: 500, active: true });
  assert.ok(Math.abs(((o.az - before + 540) % 360 - 180) - 100 * SHOWROOM.dragAz) < 1e-6);
  assert.equal(o.el, SHOWROOM.elMax);
  o.update(1 / 60, { dx: 0, dy: -5000, active: true });
  assert.equal(o.el, SHOWROOM.elMin);
  // Released: it coasts and slows, and the idle turn is back after 3 s.
  const a1 = o.az;
  run(0.5);
  const coast = Math.abs((o.az - a1 + 540) % 360 - 180);
  assert.ok(coast > 1, `inertia carried it ${coast.toFixed(1)}°`);
  run(4.5);
  const a2 = o.az;
  run(1);
  assert.ok(Math.abs(((o.az - a2 + 540) % 360 - 180) - SHOWROOM.idleSpeed) < 0.5, 'idle rotation resumed');
  // Presets: angles, distance, the look-at point on the part of the car (per car) and the framing width.
  const def = getCarDef('glint');
  for (const name of Object.keys(SHOWROOM_PRESETS)) {
    const p = SHOWROOM_PRESETS[name];
    const aim = presetAim(p.aim, def);
    o.setPreset(name, aim);
    run(0.25);
    run(0.3);
    assert.ok(Math.abs(((o.az - p.az + 540) % 360) - 180) < 1e-6 && Math.abs(o.el - p.el) < 1e-6, `${name} reached in 0.5 s`);
    assert.ok(Math.abs(o.dist - p.dist) < 1e-6);
    assert.ok(Math.abs(o.tx - aim[0]) < 1e-9 && Math.abs(o.ty - aim[1]) < 1e-9 && Math.abs(o.tz - aim[2]) < 1e-9 && o.frame === p.frame, `${name} aims at ${p.aim}`);
    run(1);
    assert.ok(Math.abs(((o.az - p.az + 540) % 360) - 180) < 1e-6, 'held');
  }
  // The wheel close-up looks at this car's front wheel on the camera's (+Z) side.
  assert.deepEqual(presetAim('wheel', def), [def.wheels.front.x, def.wheels.front.r * 1.1, def.wheels.front.track / 2]);
  o.setPreset('capacitor');
  assert.equal(o.preset, SHOWROOM_PRESETS.cap);
  o.update(1 / 60, { dx: 10, dy: 0, active: true });
  assert.equal(o.preset, null, 'a drag cancels the preset');
  run(3);
  assert.ok(Math.abs(o.tx - SHOWROOM.target[0]) < 0.01 && Math.abs(o.frame - SHOWROOM.fitWidth) < 0.01, 'after a cancelled preset the camera glides back to the whole car');
  // Reveal: az 200° → 35° in 2 s while the lights come up.
  o.reveal();
  o.update(0, null);
  assert.ok(Math.abs(o.az - 200) < 1e-6 && o.light === 0);
  run(1);
  assert.ok(o.light > 0.5 && o.az < 200 && o.az > 35);
  run(1.05);
  assert.ok(Math.abs(o.az - 35) < 2 && o.light === 1);
  o.pin(90, 10, 6);
  run(2);
  assert.equal(o.az, 90, 'pinned for stills');
});

// ---------------------------------------------------------------------------------------------------------------------
// The whole system against a scripted race, with a stub canvas (the sprite atlas is painted on a 2D canvas).

const stubCanvas = () => {
  const grad = { addColorStop() {} };
  const g = new Proxy({}, { get: (t, k) => (k === 'createRadialGradient' || k === 'createLinearGradient' ? () => grad : () => {}), set: () => true });
  return { width: 0, height: 0, getContext: () => g };
};

async function makeSystem(track, nCars = 3) {
  if (!globalThis.document) globalThis.document = { createElement: stubCanvas };
  const { createFx } = await import('../../src/render/fx.js');
  const renderer = { THREE, shared: shared() };
  const sys = createFx(renderer);
  const dims = trackDims(track);
  const rig = createCameraRig(THREE, track, dims);
  const cars = Array.from({ length: nCars }, (_, i) => {
    const obj = {
      root: new THREE.Group(), body: new THREE.Group(), def: getCarDef(['nib', 'glint', 'anvil'][i % 3]), spec: { tail: [[-2, 0.5, 0.6], [-2, 0.5, -0.6]] },
      tumbling: false, tumbleBounces: 0, ghost: 0, scale: 1, holo: { visible: false }, light: { color: new THREE.Color(0.2, 0.9, 0.3) },
      updateTumble(t) { return { x: this.root.position.x, y: 6 * Math.abs(Math.cos(t * 5)), z: this.root.position.z, bounces: Math.floor(t * 5 / Math.PI + 0.5), atRest: false }; },
      setGhost(on) { this.ghost = on ? 1 : 0; }, setBodyScale(s) { this.scale = s; }, setHolo() {},
    };
    return {
      id: `car${i}`, index: i, snapIndex: i, spec: { carId: obj.def.id, spark: i === 1 ? 'spark.prismatic' : undefined }, obj, isGhost: false, vTop: 56,
      color: new THREE.Color(0.2, 0.9, 0.3), st: carState(-6 - 7 * i, { lane: 1, mode: 'GRID', v: 0 }),
    };
  });
  const gantry = poseAt(track, 4, 0);
  const scene = new THREE.Scene();
  const ctx = {
    THREE, track, geom: { dims, gantry: { s: 4, cannons: [[gantry.x, gantry.z + 10, -gantry.y + 6], [gantry.x, gantry.z + 10, -gantry.y - 6]] } },
    style: resolveStyle({}), tier: { name: 'high' }, seed: 7, cars, venue: { colliders: [] }, scene,
  };
  sys.load(ctx);
  const vo = () => ({ camera: rig.camera, rig, car: cars[0], boostFx: 0, speedFx: 0, tint: [1, 1, 1], tintAmt: 0, flash: [1, 1, 1], flashAmt: 0, tiltGain: 1, dim: 0, focusY: 0.4, rotate180: false });
  const views = [vo(), vo()];
  // One frame of the scripted race at time t; `ev` are the events of that frame.
  const frame = (t, ev = [], dt = 1 / 30, mode = 'chase') => {
    const snapCars = cars.map((c, i) => {
      const st = c.st;
      if (t >= 0 && st.mode === 'GRID') st.mode = 'RACING';
      st.v = t < 0 ? 0 : 40;
      st.p = (t < 0 ? 0 : 40 * t) - 6 - 12 * i;
      st.s = ((st.p % track.L) + track.L) % track.L;
      if (i === 0) {
        st.edge = t > 3 && t < 5 ? 0.8 : 0;
        st.phi = t > 3 && t < 5 ? 14 : 0;
        st.boosting = t >= 5 && t < 6.5;
        st.lc = t >= 7 && t < 7.45 ? { state: 'CHANGING', u: (t - 7) / 0.45, from: 1, to: 2 } : null;
        if (t >= 9 && t < 10.8) { st.mode = 'DESLOTTED'; st.v = 0; c.obj.tumbling = true; } else if (st.mode === 'DESLOTTED') { st.mode = 'RACING'; c.obj.tumbling = false; }
        st.ghost = t >= 10.8 && t < 12;
      }
      // 1 s < t < 2.5 s: car 1 pulls 12 m ahead of car 0 (the view's car), which sits in its draft. The draft
      // indicator (streaks, wake) is drawn for a view's car only.
      const drafting = t > 1 && t < 2.5;
      if (i === 1 && drafting) { st.p += 24; st.s = ((st.p % track.L) + track.L) % track.L; }
      if (i === 0) st.draft = drafting ? 1 : 0;
      const pose = poseAt(track, st.s + GUIDE, st.d);
      c.obj.root.position.set(pose.x, pose.z, -pose.y);
      return { id: c.id, onStrip: i === 0 && t > 12.5 && t < 12.8, onSlick: false, draftTarget: i === 0 && st.draft > 0 ? 'car1' : null };
    });
    const state = t < 0 ? 'COUNTDOWN' : 'RUNNING';
    rig.update(cars[0].st, { mode, aspect: 0.46, vTop: 56, time: t }, dt);
    for (const v of views) { v.dim = 0; v.flashAmt = 0; v.boostFx = 0; v.tiltGain = 1; }
    const cur = { state, time: t, deslotTime: 1.8, cars: snapCars };
    sys.frame({ time: t, dt, realDt: dt, events: ev.map((e) => ({ time: t, car: 'car0', ci: 0, ...e })), cars, views, nViews: 1, cur, prev: cur, alpha: 1 });
    return views[0];
  };
  return { sys, renderer, cars, frame, scene, ctx };
}

const p0 = (track) => { const p = poseAt(track, 360, 0); return { pos: { x: p.x, y: p.y, z: p.z }, tangent: { x: p.tx, y: p.ty, z: 0 }, v: 40, vFrac: 0.7, side: 1 }; };
const SCRIPT = (track) => [
  [5, { type: 'boostFire' }], [6.5, { type: 'boostEnd' }], [7, { type: 'laneStart', from: 1, to: 2 }], [7.45, { type: 'laneEnd', lane: 2, aborted: false }],
  [8, { type: 'bump', rear: 'car1', front: 'car0', closing: 7, kind: 'bump' }], [9, { type: 'deslot', ...p0(track) }], [10.8, { type: 'reslot' }],
  [12, { type: 'ghostEnd' }], [12.5, { type: 'stripEnter' }], [12.6, { type: 'cellFilled', cells: 1 }], [12.7, { type: 'launch', kind: 'PERFECT' }],
  [13, { type: 'lap', lap: 1 }], [13, { type: 'finish', pos: 1 }], [13.2, { type: 'eliminated', car: 'car2', ci: 2 }], [13.3, { type: 'sideRub' }],
];

async function playRace(fps) {
  const track = getTrack('lamp_loop');
  const m = await makeSystem(track);
  const script = SCRIPT(track);
  const seen = { intro: 0, deslot: 0, dim: 0, boost: 0, pool: 0, sparkPool: 0, maxDraws: 0, traces: 0, blades: 0, trails: 0, wakes: 0, skids: 0, bounced: 0 };
  let next = 0;
  for (let i = 0, t = -3; t <= 14.2; i++, t = -3 + i / fps) {
    const ev = [];
    while (next < script.length && script[next][0] <= t + 1e-9) ev.push(script[next++][1]);
    const vo = m.frame(t, ev, 1 / fps);
    const info = m.sys.info;
    if (info.camera[0] === 'intro') seen.intro++;
    if (info.camera[0] === 'deslot') seen.deslot++;
    if (t < 0 && vo.dim === 0.25) seen.dim++;
    if (t > 5.2 && t < 6.4 && vo.boostFx === 1 && vo.speedFx === 1) seen.boost++;
    if (t > 5.2 && t < 6.4 && m.renderer.shared.uPoolCol.value[5].y > 0.5) seen.pool++;
    const pc = m.renderer.shared.uPoolCol.value[5];
    if (t > 3.2 && t < 4.8 && pc.x > 0.2 && pc.x > pc.y && pc.y > pc.z) seen.sparkPool++; // warm glow of the guide sparks
    seen.maxDraws = Math.max(seen.maxDraws, info.draws);
    seen.traces = Math.max(seen.traces, info.traces);
    seen.blades = Math.max(seen.blades, info.blades);
    seen.trails = Math.max(seen.trails, info.trails);
    seen.wakes = Math.max(seen.wakes, info.wakes);
    seen.skids = Math.max(seen.skids, info.skidSegments);
    assert.ok(info.draws <= info.maxDraws);
  }
  return { ...m, seen };
}

test('fx system: a whole scripted race (countdown to finish) drives every effect; it replays identically', async () => {
  const a = await playRace(30);
  const s = a.seen;
  assert.ok(s.intro > 30 && s.deslot > 30, `intro ${s.intro} frames, deslot camera ${s.deslot} frames`);
  assert.ok(s.dim >= 80, 'final-pass dim 0.25 during the countdown');
  assert.ok(s.boost > 25 && s.pool > 25, 'boost screen treatment and light pool');
  assert.ok(s.sparkPool > 40, `the guide sparks light the road (${s.sparkPool} frames)`);
  assert.deepEqual([s.traces, s.blades, s.trails, s.wakes], [1, 1, 1, 1]);
  assert.ok(s.skids > 100, `skid segments: ${s.skids}`);
  assert.ok(s.maxDraws >= 4 && s.maxDraws <= 6, `at most ${s.maxDraws} extra draw calls at once`);
  const st = a.sys.stats(14.2);
  assert.ok(st.additive.spawned > 800 && st.additive.overwritten === 0, `additive: ${JSON.stringify(st.additive)}`);
  // 240 pieces of confetti in all (the last roadside volley is still to come 1.2 s after the finish), debris, flakes.
  assert.ok(st.alpha.spawned >= 240 + 12 && st.alpha.alive >= 150, `alpha (confetti in the air): ${JSON.stringify(st.alpha)}`);
  assert.equal(a.cars[0].obj.scale, 1, 'body scale back to 1 after the ghostEnd pop');
  assert.equal(a.cars[2].obj.ghost, 1, 'the eliminated car turned into a hologram');
  assert.equal(a.sys.group.parent, a.scene);
  // Same frames, same particles (bit for bit), on a second system.
  const b = await playRace(30);
  const buf = (m, which) => m.sys.parts.particles[which].mesh.geometry.getAttribute('aPos').data.array;
  assert.deepEqual(buf(a, 'additive'), buf(b, 'additive'));
  assert.deepEqual(buf(a, 'alpha'), buf(b, 'alpha'));
  a.sys.unload();
  assert.equal(a.sys.group.parent, null);
  a.sys.dispose();
  b.sys.dispose();
});

test('fx system: one frame after a jump in time already shows the sparks, smoke and skid marks of that moment', async () => {
  const track = getTrack('lamp_loop');
  const shots = [];
  for (let k = 0; k < 2; k++) {
    const m = await makeSystem(track);
    m.cars[0].st.mode = 'RACING';
    m.frame(4.0);
    const st = m.sys.stats(4.0);
    assert.ok(st.additive.alive > 60, `sparks alive on the very first frame: ${st.additive.alive}`);
    assert.ok(st.alpha.alive > 10, `smoke alive: ${st.alpha.alive}`);
    assert.ok(st.skidSegments >= 15, `back-filled skid segments: ${st.skidSegments}`);
    assert.equal(m.sys.info.prewarms, 1);
    shots.push(Array.from(m.sys.parts.particles.additive.mesh.geometry.getAttribute('aPos').data.array.slice(0, 22 * 200)));
    // A paused sim (same time again) emits nothing more; a rewind clears everything.
    const before = st.additive.spawned;
    m.frame(4.0);
    assert.equal(m.sys.stats(4.0).additive.spawned, before);
    m.frame(1.0);
    assert.equal(m.sys.stats(0.99).additive.alive, 0, 'particles from the future are gone after a rewind');
    // Low tier: smaller pools, 35 % of the rate.
    m.sys.setTier({ name: 'low' });
    m.frame(4.0);
    const low = m.sys.stats(4.0);
    assert.equal(low.additive.capacity, 512);
    assert.ok(low.additive.alive < 0.6 * st.additive.alive && low.additive.alive > 10);
    m.sys.dispose();
  }
  assert.deepEqual(shots[0], shots[1], 'same snapshot, same picture');
});

test('fx system: lap and finish effects start at simTime, not at the lap / total time the event carries (R1-RENDER-04)', async () => {
  const track = getTrack('lamp_loop');
  const m = await makeSystem(track);
  m.frame(36.6);
  m.frame(36.65);
  // Lap 2 of a Time Attack: `time` is the lap time (17.86 s), the step time is 36.70 s.
  const vo = m.frame(36.7, [{ type: 'lap', lap: 2, time: 17.86, simTime: 36.7 }]);
  assert.ok(vo.flashAmt > 0.04, `lap flash on lap 2 (${vo.flashAmt})`);
  const pool = m.renderer.shared.uPoolCol.value[5];
  assert.ok(pool.x > 0.5 && pool.y > 0.5 && pool.z > 0.5, 'the white pool on the line');
  // A bump fired in the same frame as an older event keeps its pool (one dynamic slot: the newest wins).
  m.frame(37.0, [{ type: 'bump', rear: 'car1', front: 'car0', closing: 8, kind: 'bump', simTime: 37.0 }, { type: 'lap', lap: 2, time: 17.9, simTime: 36.9 }]);
  assert.ok(pool.x > 0.5 && pool.z < 0.7 * pool.x, `the bump's warm pool survives an older event (${pool.x.toFixed(2)}, ${pool.z.toFixed(2)})`);
  // A Time Attack finish: `time` is the total time (53.54 s), the step time 72.38 s. The confetti is alive after it.
  m.frame(72.3);
  m.frame(72.38, [{ type: 'finish', pos: 1, time: 53.54, simTime: 72.38 }]);
  m.frame(72.9);
  const st = m.sys.stats(72.9);
  assert.ok(st.alpha.alive >= 40, `confetti in the air 0.5 s after a TA finish: ${st.alpha.alive}`);
  // Events without simTime (older producers, tools) still use `time`.
  const vo2 = m.frame(80, [{ type: 'lap', lap: 3, time: 80 }]);
  assert.ok(vo2.flashAmt > 0.04, 'fallback to e.time');
  m.sys.dispose();
});

test('fx system: the boost screen treatment is full on chase, half on far, off on overhead (R1-RENDER-01)', async () => {
  const track = getTrack('lamp_loop');
  const out = {};
  for (const mode of ['chase', 'far', 'overhead']) {
    const m = await makeSystem(track);
    m.frame(4.9, [], 1 / 30, mode);
    m.frame(5.0, [{ type: 'boostFire' }], 1 / 30, mode);
    let vo = null;
    for (let t = 5.1; t < 5.6; t += 0.1) vo = m.frame(t, [], 0.1, mode);
    out[mode] = { boost: vo.boostFx, speed: vo.speedFx };
    m.sys.dispose();
  }
  assert.ok(Math.abs(out.chase.boost - 1) < 1e-6 && Math.abs(out.chase.speed - 1) < 1e-6, JSON.stringify(out.chase));
  assert.ok(Math.abs(out.far.boost - 0.5) < 0.01 && Math.abs(out.far.speed - 0.5) < 0.01, JSON.stringify(out.far));
  assert.ok(out.overhead.boost < 0.01 && out.overhead.speed < 0.01, JSON.stringify(out.overhead));
  // Top-speed lines (no boost) follow the same scale.
  const m = await makeSystem(track);
  m.cars[0].vTop = 40; // the scripted car runs at 40 m/s: top speed
  for (const [mode, t0] of [['chase', 2], ['overhead', 2.6]]) {
    let vo = null;
    for (let t = t0; t < t0 + 1.2; t += 0.05) vo = m.frame(t, [], 0.05, mode); // the rig blends cameras over 0.18 s
    if (mode === 'chase') assert.ok(Math.abs(vo.speedFx - m.sys.options.topSpeedLines) < 1e-6, `top-speed lines on chase: ${vo.speedFx}`);
    else assert.ok(vo.speedFx < 0.01, `none on overhead: ${vo.speedFx}`);
  }
  m.sys.dispose();
});

test('emitters: boost embers are jittered streaks, not a row of evenly spaced dots (R1-RENDER-14)', () => {
  const track = getTrack('lamp_loop');
  const frames = createCarFrames(track);
  const add = recorder();
  const emit = createEmitters({ additive: add, alpha: recorder() });
  emit.configure({ seed: 9, rate: 1, frames, track, WR: 5.5 });
  const st = carState(200, { edge: 0, over: 0, phi: 0, v: 50, boosting: true });
  const cf = fxCar(0, st);
  emit.continuous(cf, { onStrip: false, onSlick: false }, 20, 20 * SLOT_HZ - 119, 20 * SLOT_HZ);
  const embers = add.rows;
  assert.ok(embers.length > 40, `embers in 1 s: ${embers.length}`);
  assert.ok(embers.every((p) => p[21] === SPRITE.STREAK && p[20] > 0.3), 'streaks stretched along their velocity');
  // Spacing along the track between consecutive embers of one row (one side): no longer constant.
  const fr = newFrame();
  frames.at(st, 0, fr);
  for (const side of [1, -1]) {
    const along = embers.filter((p) => Math.sign((p[0] - fr.gx) * fr.lx + (p[2] - fr.gz) * fr.lz) === side)
      .map((p) => p[0] * fr.fx + p[2] * fr.fz + 50 * (20 - p[6])).sort((a, b) => a - b);
    const gaps = along.slice(1).map((x, i) => x - along[i]);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) * (b - mean), 0) / gaps.length);
    assert.ok(sd / mean > 0.3, `side ${side}: spacing varies (cv ${(sd / mean).toFixed(2)})`);
  }
});

test('fx: "Reduce flashing" reaches the renderer\'s own GO / boost flashes (R1-RENDER-10)', async () => {
  if (!globalThis.document) globalThis.document = { createElement: stubCanvas };
  const { createFx } = await import('../../src/render/fx.js');
  const got = [];
  const renderer = { THREE, shared: shared(), setFlashScale: (k) => got.push(k) };
  const sys = createFx(renderer, { flash: 0.3 });
  sys.setOptions({ flash: 1 });
  sys.setOptions({ intro: false });
  sys.setOptions({ flash: 0.3 });
  assert.deepEqual(got, [0.3, 1, 0.3]);
  sys.dispose();
});
