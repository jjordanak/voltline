// Camera rig (src/render/cameras.js) against the framing numbers of 04 §9.1–§9.3. Three.js is loaded straight
// from lib/ (it imports cleanly in Node); nothing is rendered.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { getTrack, poseAt } from '../../src/core/track/index.js';
import { trackDims } from '../../src/render/geom/trackGeom.js';
import { createCameraRig, CHASE } from '../../src/render/cameras.js';

const project = (rig, track, s, d, up = 0) => {
  const p = poseAt(track, s, d);
  const v = new THREE.Vector3(p.x, p.z + up, -p.y).project(rig.camera);
  return { x: 0.5 + 0.5 * v.x, y: 0.5 + 0.5 * v.y, z: v.z };
};
const car = (s, d = 0, v = 30) => ({ s, d, v, aLong: 0, boosting: false, over: 0, edge: 0 });

test('chase, portrait: the car sits about 63 % down the view, the camera 11.5 m back and 7 m up', () => {
  const track = getTrack('lamp_loop');
  const rig = createCameraRig(THREE, track, trackDims(track));
  rig.update(car(50), { mode: 'chase', aspect: 390 / 844, vTop: 60, time: 0 }, 0);
  const c = poseAt(track, 50, 0);
  const cam = rig.camera.position;
  assert.ok(Math.abs(Math.hypot(cam.x - c.x, cam.z + c.y) - CHASE.portrait.D0) < 0.05, 'distance behind');
  assert.ok(Math.abs(cam.y - c.z - CHASE.portrait.H0) < 0.05, 'height');
  const p = project(rig, track, 50, 0);
  assert.ok(Math.abs(p.x - 0.5) < 0.01, `car centred (${p.x})`);
  assert.ok(Math.abs((1 - p.y) - 0.63) < 0.05, `car ${((1 - p.y) * 100).toFixed(1)} % down`);
  assert.ok(Math.abs(rig.focus.y - p.y) < 0.03, 'tilt-shift focus follows the car');
  assert.ok(rig.focus.vpy > p.y, 'the vanishing point is above the car');
  assert.equal(rig.camera.fov, CHASE.portrait.fov, 'base FOV below half speed');
});

test('chase, landscape: lower and closer; 4 lanes push the camera back and up', () => {
  const t3 = getTrack('lamp_loop');
  const rig = createCameraRig(THREE, t3, trackDims(t3));
  rig.update(car(50), { mode: 'chase', aspect: 844 / 390, vTop: 60 }, 0);
  const c = poseAt(t3, 50, 0);
  assert.ok(Math.abs(rig.camera.position.y - c.z - CHASE.landscape.H0) < 0.05);
  const p = project(rig, t3, 50, 0);
  assert.ok(Math.abs((1 - p.y) - 0.68) < 0.06, `car ${((1 - p.y) * 100).toFixed(1)} % down`);
  const t4 = getTrack('skyline_sweep');
  const rig4 = createCameraRig(THREE, t4, trackDims(t4));
  rig4.update(car(50), { mode: 'chase', aspect: 390 / 844, vTop: 60 }, 0);
  const c4 = poseAt(t4, 50, 0);
  assert.ok(Math.abs(rig4.camera.position.y - c4.z - (CHASE.portrait.H0 + CHASE.portrait.laneH)) < 0.05);
});

test('far and overhead keep the car in frame at any speed; overhead looks down 78°', () => {
  const track = getTrack('lamp_loop');
  for (const mode of ['far', 'overhead']) {
    for (const aspect of [390 / 844, 844 / 390]) {
      for (const v of [0, 30, 60]) {
        const rig = createCameraRig(THREE, track, trackDims(track));
        rig.update(car(60, 3, v), { mode, aspect, vTop: 60 }, 0);
        const p = project(rig, track, 60, 3);
        assert.ok(p.x > 0.1 && p.x < 0.9 && p.y > 0.08 && p.y < 0.92 && p.z < 1, `${mode} a=${aspect.toFixed(2)} v=${v}: car at ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`);
        if (mode === 'overhead') assert.ok(Math.abs(rig.camera.rotation.x + 78 * Math.PI / 180) < 1e-6);
      }
    }
  }
});

test('springs: a snapped rig is deterministic; lateral follow and boost kick ease in', () => {
  const track = getTrack('sawhorse');
  const dims = trackDims(track);
  const a = createCameraRig(THREE, track, dims);
  const b = createCameraRig(THREE, track, dims);
  a.update(car(200, 3, 40), { mode: 'chase', aspect: 0.46, vTop: 60, time: 5 }, 0);
  b.update(car(10, -3, 10), { mode: 'chase', aspect: 0.46, vTop: 60, time: 1 }, 0.016);
  b.snap();
  b.update(car(200, 3, 40), { mode: 'chase', aspect: 0.46, vTop: 60, time: 5 }, 0.016);
  assert.ok(a.camera.position.distanceTo(b.camera.position) < 1e-9, 'same inputs after snap → same pose');
  // Lane change: the camera follows 50 % of the lateral move, with a lag.
  const x0 = a.camera.position.clone();
  a.update(car(200, 0, 40), { mode: 'chase', aspect: 0.46, vTop: 60, time: 5 }, 0.016);
  const moved1 = a.camera.position.distanceTo(x0);
  for (let i = 0; i < 200; i++) a.update(car(200, 0, 40), { mode: 'chase', aspect: 0.46, vTop: 60, time: 5 }, 0.016);
  const moved2 = a.camera.position.distanceTo(x0);
  assert.ok(moved1 > 0.01 && moved1 < 0.3, `first frame moves a little (${moved1})`);
  assert.ok(Math.abs(moved2 - 1.5) < 0.05, `settles at kd · Δd = 1.5 m (${moved2})`);
  const fov0 = a.camera.fov;
  const boosted = { ...car(200, 0, 40), boosting: true };
  let peak = 0;
  for (let i = 0; i < 120; i++) { a.update(boosted, { mode: 'chase', aspect: 0.46, vTop: 60, time: 5 }, 0.016); peak = Math.max(peak, a.camera.fov); }
  assert.ok(peak > fov0 + 8 && peak < fov0 + 10.5, `boost kick overshoots once (${(peak - fov0).toFixed(2)}°)`);
  assert.ok(Math.abs(a.camera.fov - fov0 - 8) < 0.3, 'and settles at +8°');
});

test('ducking: under a bridge the camera drops below the deck above', () => {
  const track = getTrack('coin_op_crossover');
  const rig = createCameraRig(THREE, track, trackDims(track));
  const br = track.bridges[0];
  const mid = (br.lower[0] + br.lower[1]) / 2;
  rig.update(car(mid + CHASE.portrait.D0, 0, 30), { mode: 'chase', aspect: 0.46, vTop: 60 }, 0);
  const road = poseAt(track, mid, 0).z;
  const underside = road + br.clearance - 1.10;
  assert.ok(rig.camera.position.y < underside - 1.0, `camera ${rig.camera.position.y.toFixed(2)} below the deck underside ${underside.toFixed(2)}`);
  const open = createCameraRig(THREE, track, trackDims(track));
  open.update(car(mid - 80, 0, 30), { mode: 'chase', aspect: 0.46, vTop: 60 }, 0);
  assert.ok(Math.abs(open.camera.position.y - poseAt(track, mid - 80, 0).z - CHASE.portrait.H0) < 0.05, 'full height in the open');
});

test('rotate180 turns the picture upside down without touching the canvas', () => {
  const track = getTrack('lamp_loop');
  const up = createCameraRig(THREE, track, trackDims(track));
  const down = createCameraRig(THREE, track, trackDims(track));
  up.update(car(50, 2), { mode: 'chase', aspect: 0.92, vTop: 60 }, 0);
  down.update(car(50, 2), { mode: 'chase', aspect: 0.92, vTop: 60, rotate180: true }, 0);
  const a = project(up, track, 70, -3);
  const b = project(down, track, 70, -3);
  assert.ok(Math.abs(a.x + b.x - 1) < 1e-6 && Math.abs(a.y + b.y - 1) < 1e-6);
  assert.ok(Math.abs(up.focus.y - down.focus.y) < 1e-6, 'focus is reported in the view’s own upright frame');
});
