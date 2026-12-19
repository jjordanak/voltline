// Venues (src/render/venues/, src/render/geom/propGeom.js): the prop builder, the scatter, and every venue built in
// Node on every layout that uses it (Three.js loads straight from lib/; nothing is rendered). The clearance tests
// drive the real camera rig round each lap and check that no declared collider reaches the deck, its supports or a
// camera, and that nothing stands between a camera and its car.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { getTrack, resolveSlot, poseAt, SLOT_MAP, compileTrack, generateTrackDef } from '../../src/core/track/index.js';
import { buildTrackGeometry } from '../../src/render/geom/trackGeom.js';
import { createCameraRig } from '../../src/render/cameras.js';
import { resolveStyle } from '../../src/render/sky.js';
import { TIERS } from '../../src/render/quality.js';
import { VENUE_MODULES, VENUE_IDS, venueFor, registerVenues } from '../../src/render/venues/index.js';
import { createScatter, SCATTER } from '../../src/render/venues/scatter.js';
import { createPropBuilder, mergeGeoms, lin, hash3 } from '../../src/render/geom/propGeom.js';

// Every slot of the career (02 §1.2) plus the reverse variants League 6 uses.
const SLOTS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T2R', 'T4R', 'T6R', 'T8R', 'T9R', 'T10R'];
// Budgets of 04 §6.1 at High: backdrop 3 + ground 1 + props 14 + landmark 8 + cones 2 draws; 6k + 60k + 12k triangles.
const MAX_DRAWS = 28;
const MAX_TRIANGLES = 78000;
const MAX_INSTANCES = 400;

const trackOf = (slotKey) => {
  const r = resolveSlot(slotKey);
  return { track: getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror }), venueId: r.venueId };
};

const makeShared = () => ({
  uTime: { value: 0 }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0.003 },
  uPoolPos: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
  uPoolCol: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
  uPoolR: { value: new Array(6).fill(1) },
  uHemiSky: { value: new THREE.Color() }, uHemiGround: { value: new THREE.Color() },
  uKeyDir: { value: new THREE.Vector3(0, -1, 0) }, uKeyCol: { value: new THREE.Color() }, uOutMax: { value: 1e4 },
});

const geomCache = new Map();
const geomOf = (track) => {
  if (!geomCache.has(track.key)) geomCache.set(track.key, buildTrackGeometry(track));
  return geomCache.get(track.key);
};

function buildVenue(track, venueId, tier = 'high') {
  const module = VENUE_MODULES[venueId];
  const geom = geomOf(track);
  const shared = makeShared();
  const ctx = {
    THREE, track, geom, style: resolveStyle(module.style), tier: TIERS[tier], seed: 1, shared,
    patchLit: (m) => m, envCube: () => ({ value: null }),
    groundY: geom.dims.groundY, bounds: geom.bounds, center: geom.center,
    createGround: () => new THREE.Mesh(),
  };
  return { instance: module.build(ctx), ctx, geom, shared };
}

test('propGeom: primitives, transform stack, merge', () => {
  const g = createPropBuilder();
  g.box(0, 0.5, 0, 2, 1, 4, [1, 0, 0]);
  assert.equal(g.vertexCount, 24);
  assert.equal(g.triangleCount, 12);
  g.push().translate(10, 0, 0).rotateY(Math.PI / 2);
  g.cyl(1, 1, 0, 2, 8, [0, 1, 0]);
  g.pop();
  const a = g.finish();
  assert.equal(a.indices.length, a.triangles * 3);
  assert.ok(Math.abs(a.bounds.r - 11) < 1e-5, `bounds.r ${a.bounds.r}`);
  assert.equal(a.bounds.y0, 0);
  assert.equal(a.bounds.y1, 2);
  for (let i = 0; i < a.normals.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(a.normals[i], a.normals[i + 1], a.normals[i + 2]) - 1) < 1e-4, 'unit normals');
  }
  // Every triangle faces the way its vertex normals point (winding survives the transform stack, mirrors included).
  const check = (geom, label) => {
    const p = geom.positions;
    const n = geom.normals;
    for (let t = 0; t < geom.indices.length; t += 3) {
      const [i0, i1, i2] = [geom.indices[t] * 3, geom.indices[t + 1] * 3, geom.indices[t + 2] * 3];
      const ux = p[i1] - p[i0];
      const uy = p[i1 + 1] - p[i0 + 1];
      const uz = p[i1 + 2] - p[i0 + 2];
      const vx = p[i2] - p[i0];
      const vy = p[i2 + 1] - p[i0 + 1];
      const vz = p[i2 + 2] - p[i0 + 2];
      const fx = uy * vz - uz * vy;
      const fy = uz * vx - ux * vz;
      const fz = ux * vy - uy * vx;
      const len = Math.hypot(fx, fy, fz);
      if (len < 1e-9) continue;
      const dot = (fx * (n[i0] + n[i1] + n[i2]) + fy * (n[i0 + 1] + n[i1 + 1] + n[i2 + 1]) + fz * (n[i0 + 2] + n[i1 + 2] + n[i2 + 2])) / len;
      assert.ok(dot > 0, `${label}: triangle ${t / 3} faces away from its normals`);
    }
  };
  check(a, 'box + cylinder');
  const m = createPropBuilder();
  m.scale(-1, 1, 1);
  m.box(0, 0, 0, 1, 2, 3, [1, 1, 1]);
  m.sphere(1, 8, 5, [1, 1, 1]);
  m.torus(3, 0.5, 8, 5, [1, 1, 1]);
  m.ico(1, 1, [1, 1, 1], { jitter: 0.2, seed: 4 });
  m.lathe([[1, 0], [1.2, 1], [0.6, 2]], 8, [1, 1, 1]);
  check(m.finish(), 'mirrored primitives');
  // rotateY(+90°) turns local +X toward −Z, as in Three.js.
  const r = createPropBuilder();
  r.rotateY(Math.PI / 2);
  r.vertex(1, 0, 0, 0, 1, 0, [1, 1, 1]);
  const rp = r.finish().positions;
  assert.ok(Math.abs(rp[0]) < 1e-6 && Math.abs(rp[2] + 1) < 1e-6);
  // aim: local +Y runs from a to b.
  const b = createPropBuilder();
  const len = b.aim([1, 2, 3], [1, 2, 8]);
  b.vertex(0, len, 0, 0, 1, 0, [1, 1, 1]);
  const bp = b.finish().positions;
  assert.ok(Math.abs(len - 5) < 1e-9 && Math.abs(bp[0] - 1) < 1e-6 && Math.abs(bp[1] - 2) < 1e-6 && Math.abs(bp[2] - 8) < 1e-6);
  const fxb = createPropBuilder({ fx: true });
  fxb.fx(4, 0, 0, 2).quad([0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [1, 1, 1], undefined, true);
  const f = fxb.finish();
  assert.deepEqual(Array.from(f.fx.slice(8, 12)), [4, 1, 1, 2]);
  const { geom, starts } = mergeGeoms([a, a]);
  assert.equal(geom.vertexCount, 2 * a.vertexCount);
  assert.deepEqual(starts, [0, a.indices.length]);
  assert.equal(geom.indices[a.indices.length], a.indices[0] + a.vertexCount);
  assert.deepEqual(lin('#FFFFFF').map((v) => Math.round(v * 1000)), [1000, 1000, 1000]);
  assert.ok(hash3(1, 2, 3) >= 0 && hash3(1, 2, 3) < 1 && hash3(1, 2, 3) === hash3(1, 2, 3));
});

test('registry: six venues with complete styles; venueFor follows 04 §6.10', () => {
  assert.deepEqual(Object.keys(VENUE_MODULES).sort(), VENUE_IDS.slice().sort());
  for (const id of VENUE_IDS) {
    const m = VENUE_MODULES[id];
    assert.equal(m.style.id, id);
    assert.equal(typeof m.build, 'function');
    assert.equal(m.style.rails.length, 4);
    for (const k of ['sky', 'fog', 'hemi', 'key', 'road', 'slick', 'support', 'grade', 'bloom']) assert.ok(m.style[k], `${id}.${k}`);
    assert.ok(/^#[0-9A-F]{6}$/i.test(m.style.fog.color));
  }
  const got = [];
  registerVenues({ registerVenue: (id, mod) => got.push([id, mod]) });
  assert.equal(got.length, 6);
  for (const slot of Object.keys(SLOT_MAP)) assert.ok(VENUE_IDS.includes(SLOT_MAP[slot].venueId), `${slot} → ${SLOT_MAP[slot].venueId}`);
  assert.equal(venueFor({ venue: 'canyon' }, 3), 'canyon');
  assert.equal(venueFor({}, 0), 'workshop');
  assert.equal(venueFor({}, 9), 'icecave');
  assert.equal(venueFor({}, -1), 'icecave');
});

test('scatter: deterministic, never on the track band, classes keep their distance bands', () => {
  for (const slot of ['T1', 'T3', 'T8', 'T10', 'T11']) {
    const { track } = trackOf(slot);
    const geom = geomOf(track);
    const run = () => {
      const sc = createScatter(track, geom.dims, geom.bounds, 'test');
      const near = sc.place({ count: 60, r: 0.6, h: 0.5, band: [0.5, 30] });
      const mid = sc.place({ count: 20, r: 3, h: 12, band: [26, 90] });
      const far = sc.place({ count: 8, r: 6, h: 30, outside: [90, 160] });
      const line = sc.place({ count: 4, r: 1, len: 12, h: 1.5, band: [8, 80] });
      return { sc, near, mid, far, line };
    };
    const a = run();
    const b = run();
    assert.deepEqual(a.near, b.near, `${slot}: same seed, same placement`);
    assert.deepEqual(a.mid, b.mid);
    assert.ok(a.near.length >= 50, `${slot}: near props found room (${a.near.length})`);
    assert.ok(a.mid.length >= 12, `${slot}: mid props found room (${a.mid.length})`);
    const edge = geom.dims.W + SCATTER.PAD;
    for (const p of a.near) {
      const d = a.sc.exactDist(p.x, p.z);
      assert.ok(d - 0.6 * p.scale >= edge - 0.01, `${slot}: near prop ${d.toFixed(2)} m from the centreline`);
      assert.ok(d < edge + 30 + 6, `${slot}: near prop inside its band (${d.toFixed(1)})`);
    }
    for (const p of a.mid) {
      const d = a.sc.exactDist(p.x, p.z);
      assert.ok(d - 3 * p.scale >= SCATTER.CAM_LATERAL, `${slot}: tall prop ${d.toFixed(1)} m from the centreline`);
    }
    for (const p of a.far) assert.ok(a.sc.outside(p.x, p.z) >= 90 - 1e-6 && a.sc.outside(p.x, p.z) <= 160 + 1e-6);
    for (const p of a.line) {
      for (let u = -12 * p.scale; u <= 12 * p.scale; u += 2) {
        const d = a.sc.exactDist(p.x + Math.cos(p.yaw) * u, p.z - Math.sin(p.yaw) * u);
        assert.ok(d - p.scale >= edge - 0.01, `${slot}: line prop reaches the track band (${d.toFixed(2)})`);
      }
    }
    // Nothing placed twice on the same ground.
    const all = a.mid.concat(a.far);
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        assert.ok(Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z) > 3, `${slot}: props ${i} and ${j} overlap`);
      }
    }
    const st = a.sc.straights();
    assert.ok(st.length >= 1 && st[0].len >= st[st.length - 1].len);
    assert.ok(st.some((s) => s.isStart), `${slot}: the start straight is flagged`);
  }
});

// The camera stations of one layout: every 5 m, three lane / speed cases, three modes, two aspects.
function cameraSamples(track, geom) {
  const out = [];
  const dMax = ((track.lanes - 1) / 2) * 3.0;
  const cases = [{ d: -dMax, v: 0, boosting: false }, { d: dMax, v: 70, boosting: true }, { d: 0, v: 35, boosting: false }];
  const pose = {};
  for (const mode of ['chase', 'far', 'overhead']) {
    for (const aspect of [390 / 844, 844 / 390]) {
      const rig = createCameraRig(THREE, track, geom.dims);
      for (let s = 0; s < track.L; s += 5) {
        for (const c of cases) {
          rig.snap();
          rig.update({ s, d: c.d, v: c.v, aLong: 0, boosting: c.boosting, over: 0, edge: 0 }, { mode, aspect, vTop: 70, time: 0, shake: 0 }, 0);
          const p = rig.camera.position;
          const car = poseAt(track, s, c.d, pose);
          out.push({ mode, aspect, s, x: p.x, y: p.y, z: p.z, cx: car.x, cy: car.z + 0.8, cz: -car.y });
        }
      }
    }
  }
  return out;
}

test('the camera envelope the scatter relies on (measured with the real rig on all layouts)', (t) => {
  let latChase = 0;
  let latOver = 0;
  let lowChase = Infinity;
  let highOver = 0;
  for (const slot of SLOTS.slice(0, 11)) {
    const { track } = trackOf(slot);
    const geom = geomOf(track);
    const sc = createScatter(track, geom.dims, geom.bounds, 'probe');
    for (const c of cameraSamples(track, geom)) {
      const d = sc.exactDist(c.x, c.z);
      if (c.mode === 'overhead') {
        latOver = Math.max(latOver, d);
        highOver = Math.max(highOver, c.y - poseAt(track, c.s, 0).z);
      } else {
        latChase = Math.max(latChase, d);
        lowChase = Math.min(lowChase, c.y - geom.dims.groundY);
      }
    }
  }
  t.diagnostic(`chase / far: within ${latChase.toFixed(1)} m of the centreline, at least ${lowChase.toFixed(1)} m above the ground`);
  t.diagnostic(`overhead: within ${latOver.toFixed(1)} m of the centreline, at most ${highOver.toFixed(1)} m above the road`);
  assert.ok(latChase <= SCATTER.CAM_LATERAL - 1.5, `chase / far lateral ${latChase}`);
  assert.ok(lowChase >= SCATTER.LOW_HEIGHT + 0.8, `chase / far height above the ground ${lowChase}`);
  assert.ok(latOver <= SCATTER.CAM_LATERAL - 1.5, `overhead lateral ${latOver}`);
  assert.ok(highOver <= SCATTER.OVERHEAD_CLEAR - 3, `overhead height ${highOver}`);
});

/** Clearance of one built venue: colliders against the deck and its furniture, cameras against colliders. */
function assertClear(track, geom, instance, label) {
  const dims = geom.dims;
  const N = track.N;
  const need = dims.WB + 3.0; // supports reach WB + 1.6, gantry posts WB + 1.1
  for (const c of instance.colliders) {
    assert.ok([c.x, c.z, c.r, c.y0, c.y1].every(Number.isFinite) && c.y1 >= c.y0, `${label} ${c.name}: numbers`);
    let worst = Infinity;
    let roadAt = 0;
    for (let i = 0; i < N; i++) {
      const d = Math.hypot(track.x[i] - c.x, -track.y[i] - c.z) - c.r;
      if (d < need && c.y0 < track.z[i] + SCATTER.OVERHEAD_CLEAR) {
        if (d < worst) { worst = d; roadAt = track.z[i]; }
      }
    }
    assert.ok(worst === Infinity, `${label}: ${c.name} at (${c.x.toFixed(1)}, ${c.z.toFixed(1)}) r ${c.r.toFixed(1)} y ${(c.y0 - dims.groundY).toFixed(1)}…${(c.y1 - dims.groundY).toFixed(1)} comes within ${worst.toFixed(2)} m of the deck (road ${(roadAt - dims.groundY).toFixed(1)} m up)`);
  }
  const hit = (x, y, z, pad) => {
    for (const c of instance.colliders) {
      if (y < c.y0 - pad || y > c.y1 + pad) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const rr = c.r + pad;
      if (dx * dx + dz * dz < rr * rr) return c;
    }
    return null;
  };
  for (const c of cameraSamples(track, geom)) {
    const inside = hit(c.x, c.y, c.z, 1.5);
    assert.ok(!inside, `${label}: ${c.mode} camera (aspect ${c.aspect.toFixed(2)}) at s=${c.s} is inside ${inside && inside.name}`);
    for (let k = 1; k <= 6; k++) {
      const f = k / 7;
      const blocker = hit(c.x + (c.cx - c.x) * f, c.y + (c.cy - c.y) * f, c.z + (c.cz - c.z) * f, 0.2);
      assert.ok(!blocker, `${label}: ${c.mode} camera at s=${c.s}: ${blocker && blocker.name} stands between the camera and the car`);
    }
  }
}

for (const slot of SLOTS) {
  test(`${slot}: venue builds within budget, clear of the track, its supports and every camera path`, (t) => {
    const { track, venueId } = trackOf(slot);
    const { instance, geom, shared } = buildVenue(track, venueId);
    const dims = geom.dims;
    const st = instance.stats();
    t.diagnostic(`${slot} ${track.id} · ${venueId}: ${st.draws} draws, ${st.triangles} triangles, ${st.instances} instances, ${st.shadows} shadows, ${st.colliders} colliders, ${instance.pools.length} pools`);
    assert.ok(st.draws <= MAX_DRAWS, `draws ${st.draws}`);
    assert.ok(st.triangles <= MAX_TRIANGLES, `triangles ${st.triangles}`);
    assert.ok(st.instances <= MAX_INSTANCES, `instances ${st.instances}`);
    assert.ok(instance.pools.length >= 1 && instance.pools.length <= 4, `pools ${instance.pools.length}`);
    for (const p of instance.pools) {
      assert.ok([p.x, p.y, p.z, p.r, p.intensity].every(Number.isFinite) && p.r > 5, 'pool numbers');
      assert.equal(p.y, dims.groundY);
    }
    assert.ok(instance.colliders.length > 20, 'colliders declared');

    // Every vertex of every mesh and every instance matrix is finite.
    instance.group.traverse((m) => {
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.array.length; i++) assert.ok(Number.isFinite(pos.array[i]), `${m.name}: vertex data`);
      if (m.isInstancedMesh) for (let i = 0; i < m.instanceMatrix.array.length; i++) assert.ok(Number.isFinite(m.instanceMatrix.array[i]), `${m.name}: matrices`);
    });

    assertClear(track, geom, instance, slot);

    // Tiers: fewer instances and triangles on low, same structure; the update and the pools stay finite.
    const high = instance.stats();
    instance.setTier(TIERS.low);
    const low = instance.stats();
    assert.ok(low.instances < high.instances || high.instances === 0, `low tier draws fewer instances (${low.instances} / ${high.instances})`);
    assert.ok(low.triangles < high.triangles, `low tier draws fewer triangles (${low.triangles} / ${high.triangles})`);
    assert.ok(low.instances <= Math.ceil(high.instances * 0.3) + 12, 'low tier ≈ 30 % of the instances');
    instance.setTier(TIERS.high);
    assert.deepEqual(instance.stats(), high);
    for (const time of [0, 0.37, 12.5]) instance.update(time, 1 / 60);
    for (const v of shared.uPoolCol.value) assert.ok(Number.isFinite(v.x + v.y + v.z));

    // Determinism: the same race builds the same venue.
    const again = buildVenue(track, venueId).instance;
    assert.deepEqual(again.colliders, instance.colliders);
    assert.deepEqual(again.pools, instance.pools);
    again.dispose();
    instance.dispose();
  });
}

test('generated tracks (daily challenge): each of the five venues stays clear on tracks nobody has seen', (t) => {
  let built = 0;
  for (let seed = 1; seed <= 15; seed++) {
    const tier = 1 + (seed * 3) % 10;
    const def = generateTrackDef({ seed: seed * 7919, tier, vTopRef: 46 + (seed % 5) * 9 });
    const track = compileTrack(def);
    const venueId = venueFor(track, seed);
    const { instance, geom } = buildVenue(track, venueId);
    const st = instance.stats();
    assert.ok(st.draws <= MAX_DRAWS && st.triangles <= MAX_TRIANGLES && st.instances <= MAX_INSTANCES, `seed ${seed} ${venueId}: budget`);
    assert.ok(instance.pools.length >= 1 && instance.pools.length <= 4, `seed ${seed} ${venueId}: pools`);
    assertClear(track, geom, instance, `generated seed ${seed} tier ${tier} (${venueId}, ${track.lanes} lanes, ${Math.round(track.L)} m)`);
    instance.dispose();
    built++;
  }
  t.diagnostic(`${built} generated tracks, three per venue`);
});

test('every venue builds on a track it was not made for (generated tracks pick any of the five)', () => {
  const { track } = trackOf('T5');
  for (const id of VENUE_IDS) {
    const { instance } = buildVenue(track, id, 'med');
    assert.ok(instance.group.children.length >= 4, id);
    assert.ok(instance.stats().draws <= MAX_DRAWS);
    instance.dispose();
  }
});
