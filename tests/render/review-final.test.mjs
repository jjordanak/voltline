// Regression tests for the final-round render fixes (docs/review/leftovers.json: R2-RENDER-01, 02, 04, 06, R3-SE-11).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { getTrack, resolveSlot, poseAt } from '../../src/core/track/index.js';
import { sampleAt } from '../../src/core/track/sample.js';
import { buildTrackGeometry, trackDims } from '../../src/render/geom/trackGeom.js';
import { createTumble, createDeckFloor } from '../../src/render/carTumble.js';
import {
  createCameraRig, createDirector, carScreenHull, carScreenBox, newScreenHull, hullOverlap, hullCover, nearCameraFade,
  CAR_BOX, CAM_FADE,
} from '../../src/render/cameras.js';

const slotTrack = (slot) => {
  const r = resolveSlot(slot);
  return getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror });
};

// World matrix of a car body at station s, offset d (the guide is 1.4 m ahead of the body centre).
const bodyMatrix = (track, s, d, out = new THREE.Matrix4()) => {
  const p = poseAt(track, s + 1.4, d);
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.heading);
  return out.compose(new THREE.Vector3(p.x - 1.4 * Math.cos(p.heading), p.z, -(p.y - 1.4 * Math.sin(p.heading))), q, new THREE.Vector3(1, 1, 1));
};

const viewProj = (track, s, mode, aspect) => {
  const rig = createCameraRig(THREE, track, trackDims(track));
  rig.update({ s, d: 0, v: 45, aLong: 0, boosting: false, over: 0, edge: 0 }, { mode, aspect, vTop: 60 }, 0);
  rig.camera.updateMatrixWorld(true);
  return new THREE.Matrix4().multiplyMatrices(rig.camera.projectionMatrix, rig.camera.matrixWorldInverse);
};

// ---- R2-RENDER-01 (final): the fade is decided on the cars' projected outlines, not their screen rectangles ----

test('final R2-RENDER-01: screen-hull geometry — overlap of convex outlines, near-plane clipping, view clipping', () => {
  const quad = (x0, x1, y0, y1, w = 10) => {
    const h = newScreenHull();
    h.n = 4; h.xs.set([x0, x1, x1, x0]); h.ys.set([y0, y0, y1, y1]); h.area = (x1 - x0) * (y1 - y0); h.w = w;
    return h;
  };
  assert.ok(Math.abs(hullOverlap(quad(0, 1, 0, 1), quad(0.5, 1.5, 0.5, 1.5)) - 0.25) < 1e-12);
  assert.equal(hullOverlap(quad(0, 1, 0, 1), quad(2, 3, 0, 1)), 0);
  // A diamond inside a unit square covers half of it.
  const dia = newScreenHull();
  dia.n = 4; dia.xs.set([0.5, 1, 0.5, 0]); dia.ys.set([0, 0.5, 1, 0.5]); dia.area = 0.5; dia.w = 5;
  assert.ok(Math.abs(hullCover(quad(0, 1, 0, 1), dia) - 0.5) < 1e-12);
  assert.equal(hullCover(quad(0, 1, 0, 1, 5), quad(0, 1, 0, 1, 10)), 0, 'a car further from the camera hides nothing');

  // Against an independent estimate: a dense grid of points inside the view car's outline, each tested against the
  // other car's 12 projected box faces' hull by brute force (any point inside the convex hull of the 8 projected
  // corners). Random cars around a chase camera, all in front of it.
  const track = getTrack('lamp_loop');
  const vp = viewProj(track, 160, 'chase', 390 / 844);
  const corners = (m) => {
    const out = [];
    for (let k = 0; k < 8; k++) {
      const v = new THREE.Vector4(k & 1 ? CAR_BOX.x1 : CAR_BOX.x0, k & 2 ? CAR_BOX.y1 : CAR_BOX.y0, k & 4 ? CAR_BOX.z1 : CAR_BOX.z0, 1)
        .applyMatrix4(new THREE.Matrix4().multiplyMatrices(vp, m));
      out.push([v.x / v.w, v.y / v.w]);
    }
    return out;
  };
  const inHull = (pts, x, y) => {
    // Inside the convex hull of pts iff no line through (x, y) has every point strictly on one side: test 180 angles.
    for (let a = 0; a < 180; a++) {
      const c = Math.cos(a * Math.PI / 180); const sn = Math.sin(a * Math.PI / 180);
      let pos = false; let neg = false;
      for (const [px, py] of pts) { const d = (px - x) * c + (py - y) * sn; if (d > 0) pos = true; else neg = true; }
      if (!pos || !neg) return false;
    }
    return true;
  };
  let checked = 0;
  for (const [s, d] of [[156, 0], [157, 3], [155, -3], [158, 1.5], [154, 2.5]]) {
    const me = bodyMatrix(track, 160, 0);
    const other = bodyMatrix(track, s, d);
    const hm = carScreenHull(vp.elements, me.elements, CAR_BOX, newScreenHull());
    const ho = carScreenHull(vp.elements, other.elements, CAR_BOX, newScreenHull());
    const cm = corners(me); const co = corners(other);
    let inside = 0; let both = 0;
    for (let i = 0; i < 70; i++) {
      for (let j = 0; j < 70; j++) {
        const x = -1 + (i + 0.5) / 35; const y = -1 + (j + 0.5) / 35;
        if (!inHull(cm, x, y)) continue;
        inside++;
        if (inHull(co, x, y)) both++;
      }
    }
    const brute = inside ? both / inside : 0;
    const mine = hullOverlap(hm, ho) / hm.area;
    assert.ok(Math.abs(brute - mine) < 0.04, `s ${s} d ${d}: hull cover ${mine.toFixed(3)} vs brute force ${brute.toFixed(3)}`);
    checked++;
  }
  assert.equal(checked, 5);

  // A car beside and partly behind the camera: its outline is clipped at the near plane, not blown up to the edge.
  const cam = new THREE.PerspectiveCamera(60, 0.5, 0.5, 1000);
  cam.position.set(0, 3, 0); cam.lookAt(0, 0, -20); cam.updateMatrixWorld(true);
  const vp2 = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  // Lengthwise along the view axis, 1.2 m to the right: from 3.1 m in front of the camera to 1.1 m behind it.
  const beside = new THREE.Matrix4().makeTranslation(1.2, 0, -1).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
  const hb = carScreenHull(vp2.elements, beside.elements, CAR_BOX, newScreenHull());
  assert.ok(hb.n >= 3 && hb.area > 0 && hb.area <= 4 + 1e-9, 'clipped to the view');
  for (let i = 0; i < hb.n; i++) assert.ok(Math.abs(hb.xs[i]) <= 1 + 1e-9 && Math.abs(hb.ys[i]) <= 1 + 1e-9);
  const behind = new THREE.Matrix4().makeTranslation(0, 0, 12);
  assert.equal(carScreenHull(vp2.elements, behind.elements, CAR_BOX, newScreenHull()).area, 0, 'wholly behind: empty');
});

test('final R2-RENDER-01: a car in another lane whose screen rectangle covers the player stays solid; a car on the tail fades', () => {
  // The verifier's case: in corners the screen-aligned rectangle of a turned car is much bigger than the car, so
  // next-lane cars covering 0-17 % of the player faded at rectangle covers of 0.25-0.60.
  let rectOnly = 0;
  let tails = 0;
  for (const slot of ['T1', 'T2', 'T7', 'T11']) {
    const track = slotTrack(slot);
    for (const mode of ['chase', 'far']) {
      for (const aspect of [390 / 844, 844 / 390]) {
        for (let s = 30; s < track.L - 30; s += 9) {
          const vp = viewProj(track, s, mode, aspect);
          const me = bodyMatrix(track, s, 0);
          const hMe = carScreenHull(vp.elements, me.elements, CAR_BOX, newScreenHull());
          const bMe = carScreenBox(vp.elements, me.elements, CAR_BOX, {});
          const bArea = (bMe.x1 - bMe.x0) * (bMe.y1 - bMe.y0);
          for (const d of [3, -3]) {
            for (const back of [1, 3, 5, 7, 9]) {
              const m = bodyMatrix(track, s - back, d);
              const h = carScreenHull(vp.elements, m.elements, CAR_BOX, newScreenHull());
              const b = carScreenBox(vp.elements, m.elements, CAR_BOX, {});
              const ix = Math.min(bMe.x1, b.x1) - Math.max(bMe.x0, b.x0);
              const iy = Math.min(bMe.y1, b.y1) - Math.max(bMe.y0, b.y0);
              const rect = ix > 0 && iy > 0 && b.w < bMe.w - CAM_FADE.DEPTH ? (ix * iy) / bArea : 0;
              const cover = hullCover(hMe, h);
              assert.equal(nearCameraFade(hMe, h, false), cover >= CAM_FADE.ON, 'the rule is the outline cover');
              if (rect >= 0.3 && cover < 0.15) {
                rectOnly++;
                assert.equal(nearCameraFade(hMe, h, false), false, `${slot} ${mode} s ${s}: next lane, rectangle ${rect.toFixed(2)}, outline ${cover.toFixed(2)}`);
              }
            }
          }
          // Bumper to bumper behind the player on a straight-ish stretch: fades in most frames (checked below too).
          const t = carScreenHull(vp.elements, bodyMatrix(track, s - 4.2, 0).elements, CAR_BOX, newScreenHull());
          if (nearCameraFade(hMe, t, false)) tails++;
        }
      }
    }
  }
  assert.ok(rectOnly >= 20, `the old false-fade geometry occurs (${rectOnly} cases) and none of them fades`);
  assert.ok(tails > 0);
  // Split-screen (the verifier's preview: T2 s = 120, P2 4.2 m behind P1): P2 covers 0.23 / 0.26 of P1 and fades in
  // P1's view, portrait halves (390 × 422) and landscape halves (422 × 390), chase and far.
  const t2 = slotTrack('T2');
  for (const aspect of [390 / 422, 422 / 390]) {
    for (const mode of ['chase', 'far']) {
      const vp = viewProj(t2, 120, mode, aspect);
      const p1 = carScreenHull(vp.elements, bodyMatrix(t2, 120, 0).elements, CAR_BOX, newScreenHull());
      const p2 = carScreenHull(vp.elements, bodyMatrix(t2, 120 - 4.2, 0).elements, CAR_BOX, newScreenHull());
      assert.equal(nearCameraFade(p1, p2, false), true, `${mode} aspect ${aspect.toFixed(2)}: cover ${hullCover(p1, p2).toFixed(2)}`);
    }
  }
});

// ---- R2-RENDER-02 (final): the tumbling car never sinks into the deck, and the deslot camera keeps it in sight ----

// The track deck as it is drawn (road + barriers / plinth / slabs from geom/trackGeom.js), cropped around a point.
const deckMeshes = new Map();
const deckMesh = (slot, track, cx, cz) => {
  if (!deckMeshes.has(slot)) deckMeshes.set(slot, buildTrackGeometry(track));
  const geo = deckMeshes.get(slot);
  const group = new THREE.Group();
  for (const part of [geo.road, geo.body]) {
    const P = part.positions;
    const I = part.indices;
    const keep = [];
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3;
      if ((P[a] - cx) ** 2 + (P[a + 2] - cz) ** 2 < 120 * 120) keep.push(I[t], I[t + 1], I[t + 2]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setIndex(keep);
    group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
  }
  group.updateMatrixWorld(true);
  return group;
};

// One deslot: the flight with the renderer's deck floor, the chase rig on the re-slot point, the director; each
// frame from 0.2 s to the shrink (T − 0.55), three rays from the camera to the car's upper body (centre and both
// ends, 0.35 m up) against the drawn deck. Returns the frames in which at least two rays reach the car.
const raycaster = new THREE.Raycaster();
function deslotSight(slot, s0, lane, v, aspect) {
  const track = slotTrack(slot);
  const dims = trackDims(track);
  const side = sampleAt(track, s0, {}).kPhys > 0 ? -1 : 1; // the sim's rule: the car flies to the outside
  const d0 = lane * side;
  const p = poseAt(track, s0, d0);
  const mesh = deckMesh(slot, track, p.x, -p.y);
  const rig = createCameraRig(THREE, track, dims);
  const st = { s: s0, d: d0, v, aLong: 0, boosting: true, over: 0.3, edge: 0, mode: 'RACING' };
  rig.update(st, { mode: 'chase', aspect, vTop: 60, time: 0 }, 0);
  const dir = createDirector(THREE, track, dims, {});
  dir.onDeslot(0, rig.camera, { pos: { x: p.x, y: p.y, z: p.z }, tangent: { x: p.tx, y: p.ty, z: 0 }, side, s: s0, v }, 0, 1.8);
  const init = {
    pos: [p.x, p.z + 0.45, -p.y], quat: [0, Math.sin(p.heading / 2), 0, Math.cos(p.heading / 2)], heading: p.heading,
    v, vFrac: v / 60, side, groundY: dims.groundY, roadY: p.z, r1: 0.3, r2: 0.6, floor: createDeckFloor(track, dims),
  };
  const flight = createTumble(init);
  const peek = createTumble(init);
  let now = 0;
  const root = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  const car = {
    st: { ...st, v: 0, mode: 'DESLOTTED' }, vTop: 60,
    obj: { root, peekTumble(dt, out) { const q = peek.advance(now + dt); out.x = q.x; out.y = q.y; out.z = q.z; return out; } },
  };
  const vo = { camera: rig.camera, rotate180: false, tiltGain: 1 };
  let frames = 0;
  let seen = 0;
  const shares = [];
  for (let t = 0; t <= 1.25 + 1e-9; t += 1 / 30) {
    now = t;
    const q = flight.advance(t);
    root.position.set(q.x, q.y, q.z);
    root.quaternion.set(q.qx, q.qy, q.qz, q.qw);
    rig.update(car.st, { mode: 'chase', aspect, vTop: 60, time: t }, 1 / 30);
    assert.equal(dir.frame(0, vo, { mode: 'chase', time: t, dt: 1 / 30, realDt: 1 / 30, car, nViews: 1, state: 'RUNNING' }), 'deslot');
    if (t < 0.2) continue;
    const cam = rig.camera.position;
    const ends = new THREE.Vector3(1.5, 0, 0).applyQuaternion(root.quaternion);
    const c = root.position.clone().add(new THREE.Vector3(0, 0.35, 0));
    let n = 0;
    for (const pt of [c, c.clone().add(ends), c.clone().sub(ends)]) {
      const dirV = pt.clone().sub(cam);
      const len = dirV.length();
      raycaster.set(cam, dirV.normalize());
      raycaster.near = 0.05;
      raycaster.far = len - 0.3;
      if (!raycaster.intersectObject(mesh, true).length) n++;
    }
    frames++;
    if (n >= 2) seen++;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rig.camera.quaternion);
    const a = root.position.clone().project(rig.camera);
    const b = root.position.clone().addScaledVector(right, 4).project(rig.camera);
    shares.push(Math.abs(b.x - a.x) / 2);
  }
  return { frames, seen, shares };
}

test('final R2-RENDER-02: the tumbling car collides with the deck it is over and leaves it only past the edge', () => {
  // The verifier's two deslots (T6 s ≈ 722, flat; T8 s ≈ 284 on a 20° bank) and a raised corner (T8 s ≈ 460, deck
  // 4.4 m up): with 04's rule the car sank 1.9 m into T6's plinth and 0.9 m under T8's raised bank.
  for (const [slot, s0] of [['T6', 722], ['T8', 284], ['T8', 460], ['T1', 120]]) {
    const track = slotTrack(slot);
    const dims = trackDims(track);
    const floor = createDeckFloor(track, dims);
    for (const side of [1, -1]) {
      for (const lane of [-3, 0, 3]) {
        const p = poseAt(track, s0, lane);
        const fl = createTumble({
          pos: [p.x, p.z + 0.45, -p.y], quat: [0, Math.sin(p.heading / 2), 0, Math.cos(p.heading / 2)], heading: p.heading,
          v: 45, vFrac: 0.75, side, groundY: dims.groundY, roadY: p.z, r1: 0.4, r2: 0.3, floor,
        });
        let left = false;
        for (let t = 0; t <= 1.6; t += 1 / 60) {
          const q = fl.advance(t);
          // Lateral offset and road surface at the nearest centreline sample.
          let best = 0; let bd = Infinity;
          for (let i = 0; i < track.N; i++) { const dd = (track.x[i] - q.x) ** 2 + (track.y[i] + q.z) ** 2; if (dd < bd) { bd = dd; best = i; } }
          const h = track.heading[best];
          const d = (q.x - track.x[best]) * -Math.sin(h) + (-q.z - track.y[best]) * Math.cos(h);
          if (Math.abs(d) > dims.WB + 0.3) { left = true; continue; }
          const surf = track.z[best] - Math.max(-dims.WB, Math.min(dims.WB, d)) * track.tanBank[best];
          // Over the deck (and not already fallen below it beside a raised one) the centre stays on or above the road.
          if (!left) assert.ok(q.y >= surf + 0.4, `${slot} s ${s0} side ${side} lane ${lane} t ${t.toFixed(2)}: centre ${q.y.toFixed(2)} vs road ${surf.toFixed(2)}`);
        }
      }
    }
  }
  // Without a floor the tumble keeps 04's rule (the existing behaviour for callers that pass none).
  const plain = createTumble({ pos: [0, 1.55, 0], quat: [0, 0, 0, 1], heading: 0, v: 0, vFrac: 0, side: 1, groundY: -3, roadY: 1, r1: 0, r2: 0 });
  assert.ok(plain.advance(1.2).y < 1.0, 'no floor: falls to the ground after 0.25 s');
});

test('final R2-RENDER-02: the deslot camera keeps the car in sight of the drawn deck, at a readable size', () => {
  // Every corner of T6 and T8 and the T10 helix (stacked decks), outer lane, both orientations. The check is
  // independent of the director's own sight model: rays against the deck geometry the renderer draws.
  let frames = 0;
  let seen = 0;
  const worst = [];
  const portrait = [];
  for (const slot of ['T6', 'T8', 'T10']) {
    const track = slotTrack(slot);
    const outer = ((track.lanes - 1) / 2) * 3;
    for (const c of track.corners) {
      const s0 = c.s0 + 0.4 * (c.s1 - c.s0);
      for (const aspect of [390 / 844, 844 / 390]) {
        const r = deslotSight(slot, s0, outer, 45, aspect);
        frames += r.frames;
        seen += r.seen;
        worst.push([r.seen / r.frames, `${slot} s ${s0.toFixed(0)} ${aspect < 1 ? 'portrait' : 'landscape'}`]);
        if (aspect < 1) portrait.push(...r.shares.slice(9));
      }
    }
  }
  worst.sort((a, b) => a[0] - b[0]);
  assert.ok(seen / frames >= 0.98, `in sight in ${seen} of ${frames} frames`);
  assert.ok(worst[0][0] >= 0.75, `worst deslot: ${worst[0][1]} in sight ${(worst[0][0] * 100).toFixed(0)} % of its frames`);
  // Portrait, from 0.5 s on: the 4 m car spans at least a fifth of the view width (no speck).
  assert.ok(Math.min(...portrait) >= 0.2, `smallest portrait share ${Math.min(...portrait).toFixed(2)}`);
});

// ---- R2-RENDER-04 / R3-SE-11 (final): trackside shots of stacked decks, far sites, and a slow frame rate ----

// The drawn deck (road + barriers / slabs / furniture) of a whole track, split into 40 m cells so a ray only tests the
// cells it passes near.
const cellDecks = new Map();
const cellDeck = (slot) => {
  if (cellDecks.has(slot)) return cellDecks.get(slot);
  const geo = buildTrackGeometry(slotTrack(slot));
  const group = new THREE.Group();
  for (const part of [geo.road, geo.body]) {
    const P = part.positions;
    const I = part.indices;
    const cells = new Map();
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3;
      const key = `${Math.floor(P[a] / 40)},${Math.floor(P[a + 2] / 40)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(I[t], I[t + 1], I[t + 2]);
    }
    for (const list of cells.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setIndex(list);
      g.computeBoundingSphere();
      group.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
    }
  }
  group.updateMatrixWorld(true);
  const out = { geo, group };
  cellDecks.set(slot, out);
  return out;
};

test('final R2-RENDER-04: a sight line through another deck stacked over the car is blocked (T10 helix)', async () => {
  const { sightClear, siteSeesCar, TRACKSIDE } = await import('../../src/render/cameras.js');
  const track = slotTrack('T10');
  const dims = trackDims(track);
  // Find a station whose plan position another turn of the helix passes over, at least 4 m higher.
  let found = null;
  for (let i = 0; i < track.N && !found; i += 4) {
    for (let j = 0; j < track.N; j += 2) {
      const dz = track.z[j] - track.z[i];
      if (dz > 4 && (track.x[i] - track.x[j]) ** 2 + (track.y[i] - track.y[j]) ** 2 < 1) { found = [i, j]; break; }
    }
  }
  assert.ok(found, 'the helix stacks two turns');
  const [lo, hi] = found;
  const car = { x: track.x[lo], y: track.z[lo] + 0.8, z: -track.y[lo] };
  // A camera 20 m above the upper turn, straight over it, looking down at the car below it.
  const cam = { x: track.x[hi], y: track.z[hi] + 20, z: -track.y[hi] };
  assert.equal(sightClear(track, dims, [], cam.x, cam.y, cam.z, car.x, car.y, car.z), false,
    'the upper deck hides the car (the nearest-sample model tested only one of the two decks)');
  // And from beside the helix, level with the car, 30 m out: clear.
  const h = track.heading[lo];
  const side = { x: car.x - 30 * Math.sin(h), y: car.y + 1, z: car.z - 30 * Math.cos(h) };
  const sideClear = sightClear(track, dims, [], side.x, side.y, side.z, car.x, car.y, car.z) || sightClear(track, dims, [], car.x + 30 * Math.sin(h), side.y, car.z + 30 * Math.cos(h), car.x, car.y, car.z);
  assert.ok(sideClear, 'from beside the helix the car is in sight');
  // A site beyond MAX_DIST never films the car, however clear the line (T10 cut 7 used one 205 m away).
  const far = { x: car.x, y: car.y + 40, z: car.z + TRACKSIDE.MAX_DIST + 10, road: car.y - 0.8 };
  assert.equal(siteSeesCar(track, dims, [], [], far, car.x, car.y - 0.8, car.z, 0.46), false);
});

test('final R2-RENDER-04 / R3-SE-11: over a lap of T10 the trackside shots keep the car in sight of the drawn deck, at 10 and 5 fps', () => {
  const { group, geo } = cellDeck('T10');
  const track = slotTrack('T10');
  const dims = trackDims(track);
  const raycaster2 = new THREE.Raycaster();
  for (const [hz, aspect] of [[10, 390 / 844], [10, 844 / 390], [5, 390 / 844]]) {
    const dir = createDirector(THREE, track, dims, { supports: geo.supports, signs: geo.signs });
    const rig = createCameraRig(THREE, track, dims);
    const root = { position: new THREE.Vector3() };
    const st = { s: 0, d: 0, v: 40, aLong: 0, boosting: false, over: 0, edge: 0, mode: 'RACING', lane: 1 };
    const car = { st, obj: { root }, vTop: 60 };
    const vo = { camera: rig.camera, rotate180: false, tiltGain: 1 };
    let frames = 0;
    let blind = 0;
    let out = 0;
    let far = 0;
    for (let t = 0; t * 40 < track.L; t += 1 / hz) {
      st.s = (5 + t * 40) % track.L;
      const p = poseAt(track, st.s + 1.4, 0);
      root.position.set(p.x, p.z, -p.y);
      rig.update(st, { mode: 'trackside', aspect, vTop: 60, time: t }, 1 / hz);
      dir.frame(0, vo, { mode: 'trackside', time: t, dt: Math.min(1 / hz, 0.05), realDt: 1 / hz, car, nViews: 1, state: 'RUNNING' });
      if (t < 0.5) continue;
      frames++;
      const cam = rig.camera.position;
      const c = new THREE.Vector3(p.x - 1.4 * Math.cos(p.heading), p.z + 0.6, -(p.y - 1.4 * Math.sin(p.heading)));
      const f = new THREE.Vector3(1.6 * Math.cos(p.heading), 0, -1.6 * Math.sin(p.heading));
      let n = 0;
      for (const q of [c, c.clone().add(f), c.clone().sub(f)]) {
        const d = q.clone().sub(cam);
        const len = d.length();
        raycaster2.set(cam, d.normalize());
        raycaster2.near = 0.05;
        raycaster2.far = len - 1.2;
        if (!raycaster2.intersectObject(group, true).length) n++;
      }
      if (n < 2) blind++;
      const pr = c.clone().project(rig.camera);
      if (!(Math.abs(pr.x) < 0.9 && Math.abs(pr.y) < 0.9 && pr.z < 1)) out++;
      if (cam.distanceTo(c) > 140) far++;
    }
    const tag = `${hz} fps ${aspect < 1 ? 'portrait' : 'landscape'}`;
    assert.ok(blind <= frames * 0.02, `${tag}: the deck hides the car in ${blind} of ${frames} frames`);
    assert.equal(out, 0, `${tag}: the car leaves the frame in ${out} frames`);
    assert.equal(far, 0, `${tag}: ${far} frames filmed from further than 140 m`);
  }
});

// ---- R2-RENDER-06 (final): the boost blur streaks a chequered line smoothly, with no stipple and no colour lines ----

test('final R2-RENDER-06: the boost radial blur has no per-pixel jitter, gap-free taps and a fringe as smooth as the streak', async () => {
  const { FINAL_FRAG } = await import('../../src/render/shaders/post.js');
  const block = FINAL_FRAG.slice(FINAL_FRAG.indexOf('#if RADIAL > 0'), FINAL_FRAG.indexOf('#endif', FINAL_FRAG.indexOf('#if RADIAL > 0')));
  assert.ok(block.length > 200, 'the radial block is there');
  assert.ok(!/ign\(/.test(block) && !/hash12\(/.test(block), 'no per-pixel noise in the tap positions (it was the screen-door stipple)');
  const loop = block.match(/for \(int i = 0; i < (\d+); i\+\+\)/);
  const tap = block.match(/toVp \* \(([\d.]+) \+ ([\d.]+) \* float\(i\)\) \* fx\.x/);
  assert.ok(loop && tap, 'one loop of taps along the ray');
  const n = Number(loop[1]);
  const spacing = Number(tap[2]);
  // The longest ray (|vp − uv| is capped at 0.8 view heights) on an 844 px tall phone at full boost: taps at most
  // 2.5 px apart, so bilinear filtering joins them into one streak (six taps 4.5 px apart, jittered, were stipple).
  assert.ok(n >= 8, `${n} taps`);
  assert.ok(spacing * 0.8 * 844 <= 2.5, `taps ${(spacing * 0.8 * 844).toFixed(1)} px apart`);
  // The fringe reads only streak sums (no single unblurred tap far out: the red line under every chequer row).
  const fringe = block.slice(block.indexOf('float fk'));
  assert.ok(!/texture2D/.test(fringe), 'the fringe takes no extra unblurred taps');
  assert.ok(/accOut\.r/.test(fringe) && /accIn\.b/.test(fringe), 'red from the streak shifted out, blue from it shifted in');

  // The same arithmetic on a synthetic chequered line (bilinear 8 px squares, 0 / 1), straight below the vanishing
  // point at full boost: neighbouring pixels across a row differ only by the chequer itself, never by a dither, and
  // red and blue differ from green by at most the fringe weight of a smooth streak.
  const sq = 8;
  const tex = (x, y) => {
    const x0 = Math.floor(x - 0.5); const y0 = Math.floor(y - 0.5);
    const fx = x - 0.5 - x0; const fy = y - 0.5 - y0;
    const v = (px, py) => ((Math.floor(px / sq) + Math.floor(py / sq)) & 1);
    return (v(x0, y0) * (1 - fx) + v(x0 + 1, y0) * fx) * (1 - fy) + (v(x0, y0 + 1) * (1 - fx) + v(x0 + 1, y0 + 1) * fx) * fy;
  };
  const H = 844;
  const off0 = Number(tap[1]);
  const shade = (px, py) => {
    // vp straight up the screen, 0.5 view heights away (the chequer 19-35 % up from the bottom in T2).
    const toVp = 0.5;
    let acc = 0; let out = 0; let inn = 0;
    for (let i = 0; i < n; i++) {
      const s = tex(px, py - toVp * (off0 + spacing * i) * H);
      acc += s; if (i < n - 2) out += s; if (i > 1) inn += s;
    }
    return { g: acc / n, r: out / (n - 2), b: inn / (n - 2) };
  };
  for (let py = 300.5; py < 340; py += 1) {
    // Inside one chequer row, the blurred value changes only at square edges: pixels 1 .. 6 of a square are equal.
    const row = [];
    for (let px = 0.5; px < 64; px += 1) row.push(shade(px, py).g);
    for (let s0 = 0; s0 < 64; s0 += sq) {
      for (let k = s0 + 2; k < s0 + 6; k++) assert.ok(Math.abs(row[k] - row[k + 1]) < 1e-9, `row ${py}: smooth inside a square`);
    }
    const c = shade(20.5, py);
    assert.ok(Math.abs(c.r - c.g) <= 0.34 && Math.abs(c.b - c.g) <= 0.34, `row ${py}: a soft fringe (${(c.r - c.g).toFixed(2)}, ${(c.b - c.g).toFixed(2)})`);
  }
});
