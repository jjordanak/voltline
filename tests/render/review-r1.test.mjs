// Regression tests for the render fixes of review r1 (docs/review/r1-triage.md, R1-RENDER-*). Pure parts only:
// nothing is rendered (Three.js is loaded from lib/ where a camera is needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../../lib/three.module.js';
import { getTrack, poseAt } from '../../src/core/track/index.js';
import { trackDims } from '../../src/render/geom/trackGeom.js';
import { createCameraRig, nearCameraFade, carScreenHull, newScreenHull, CAR_BOX, CAM_FADE } from '../../src/render/cameras.js';
import { interpolateCar } from '../../src/render/interp.js';
import { createGhostSet } from '../../src/app/ghosts.js';
import { createGovernor, governorInterval, LADDER, GOVERNOR } from '../../src/render/quality.js';

const car = (s, d = 0, v = 30) => ({ s, d, v, aLong: 0, boosting: true, over: 0, edge: 0 });

test('R1-RENDER-01: the camera rig scales the boost treatment (chase 1, far 0.5, overhead 0) and keeps the vanishing point in the view', () => {
  // Lamp Loop has no bridge; under a deck (T3) the overhead camera drops to the chase pose and takes the chase share.
  for (const id of ['lamp_loop', 'coin_op_crossover']) {
    const track = getTrack(id);
    for (const aspect of [390 / 844, 844 / 390]) {
      for (const [mode, k] of [['chase', 1], ['far', 0.5], ['overhead', 0]]) {
        for (let s = 0; s < track.L; s += 37) {
          const rig = createCameraRig(THREE, track, trackDims(track));
          rig.update(car(s, 3, 55), { mode, aspect, vTop: 60, time: 0 }, 0);
          if (!track.bridges.length) assert.ok(Math.abs(rig.focus.fx - k) < 1e-9, `${id} ${mode}: fx ${rig.focus.fx}`);
          else assert.ok(rig.focus.fx >= k - 1e-9 && rig.focus.fx <= 1, `${id} ${mode}: fx ${rig.focus.fx}`);
          const { vpx, vpy } = rig.focus;
          assert.ok(vpx >= 0 && vpx <= 1 && vpy >= 0 && vpy <= 1, `${id} ${mode} s=${s}: vanishing point (${vpx.toFixed(2)}, ${vpy.toFixed(2)}) inside the view`);
        }
      }
    }
  }
  const track = getTrack('lamp_loop');
  // Switching camera blends the scale with the pose (no pop).
  const rig = createCameraRig(THREE, track, trackDims(track));
  rig.update(car(100), { mode: 'chase', aspect: 0.46, vTop: 60 }, 0);
  rig.update(car(100), { mode: 'overhead', aspect: 0.46, vTop: 60 }, 0.05);
  assert.ok(rig.focus.fx > 0.5 && rig.focus.fx < 1, `blending: ${rig.focus.fx}`);
});

test('R1-RENDER-05: a car whose warp counter changed is drawn where it is now, never half-way', () => {
  const L = 649;
  const a = { id: 'c1', p: 281.8, d: 0, v: 30, phi: 0, aLong: 0, rho: 0, edge: 0, over: 0, stab: 1, load: 1, draft: 0, cu: 0, brakeLvl: 0, motor: 1, warp: 0, mode: 'RACING', lane: 1 };
  const b = { ...a, p: 609.0, warp: 1 };
  const st = {};
  assert.equal(interpolateCar(st, a, b, 0.5, L), true);
  assert.equal(st.p, 609.0);
  assert.ok(Math.abs(st.s - 609.0) < 1e-9);
  // Same warp: plain interpolation.
  const c = { ...a, p: 282.3 };
  assert.equal(interpolateCar(st, a, c, 0.5, L), false);
  assert.ok(Math.abs(st.p - 282.05) < 1e-9);
  // No previous car (or another car in that slot): the current one.
  assert.equal(interpolateCar(st, null, c, 0.5, L), false);
  assert.equal(st.p, 282.3);
  assert.equal(interpolateCar(st, { ...a, id: 'other', p: 0 }, c, 0.5, L), false);
  assert.equal(st.p, 282.3);
});

test('R1-RENDER-05: a Time Attack ghost bumps its warp counter every time it restarts at the line', () => {
  const track = getTrack('lamp_loop');
  const L = track.L;
  // A stand-in player: one lap at 36 m/s from the line.
  const player = {
    lapTime: L / 36,
    poseAt(t, out) {
      Object.assign(out, { visible: true, started: t >= 0, deslotted: false, p: Math.min(L, Math.max(0, t) * 36), lane: 1, d: 0, v: 36, rho: 0, edge: 0, over: 0, stab: 1, phi: 0, brake: false, boosting: false, boostT: 0, slope: 0, changing: false });
      out.s = out.p % L;
      return out;
    },
  };
  const set = createGhostSet(track, [{ slot: 'a', kind: 'fixed', carId: 'nib', player }]);
  const snap = (time, p) => ({ time, cars: [{ id: 'me', p, finished: false }] });
  const ghostOf = (sn) => set.view(sn).cars.find((x) => x.id === 'ghost:a');
  const s1 = snap(0, 0);
  set.tick(s1, [{ type: 'lap', ci: 0, car: 'me', at: 0, simTime: 0 }], 0);
  const w0 = ghostOf(s1).warp;
  const s2 = snap(L / 36 - 0.01, L - 0.3);
  set.tick(s2, [], 0);
  assert.equal(ghostOf(s2).warp, w0, 'no restart, no warp');
  assert.ok(ghostOf(s2).p > L - 2, 'the ghost is at the end of its lap');
  const s3 = snap(L / 36, L + 0.1);
  set.tick(s3, [{ type: 'lap', ci: 0, car: 'me', at: L / 36, simTime: L / 36 }], 0);
  const g3 = ghostOf(s3);
  assert.equal(g3.warp, w0 + 1, 'restart at the line bumps warp');
  const st = {};
  assert.equal(interpolateCar(st, ghostOf(s2), g3, 0.5, L), true, 'the renderer sees the warp');
  assert.ok(st.p < 5, `drawn at the line, not half a lap away (${st.p.toFixed(1)})`);
});

test('R1-RENDER-06: the governor sees the measured interval, so a very slow device reaches the bottom in seconds', () => {
  // 400 ms frames; the app's loop clamps realDt to 250 ms.
  const g = createGovernor({ step: 0, min: 0, max: LADDER.length - 1, enabled: true });
  let frames = 0;
  while (g.step < LADDER.length - 1 && frames < 1000) {
    const ms = governorInterval(400, 250, false);
    assert.equal(ms, 400);
    g.sample(ms);
    frames++;
  }
  assert.ok(frames <= 25, `step 0 → ${LADDER.length - 1} in ${frames} frames (${(frames * 0.4).toFixed(1)} s)`);
  // Ordinary frames pass through unchanged, slow or fast.
  assert.equal(governorInterval(16.7, 16.7, false), 16.7);
  assert.equal(governorInterval(24, 16.7, false), 24, 'jitter of a few ms is load, not throttling');
  assert.equal(governorInterval(100, 100, false), 100);
  assert.equal(governorInterval(30, 0, false), 30, 'no realDt from the caller (tools): the measured interval');
  // Not fed: idle frames, throttled redraws, resumes after the race was not drawn, the first frame.
  assert.equal(governorInterval(16.7, 16.7, true), -1);
  assert.equal(governorInterval(66.7, 16.7, false), -1, 'paused: drawn every 4th beat');
  assert.equal(governorInterval(33.4, 16.7, false), -1, 'menu backdrop at half rate');
  assert.equal(governorInterval(GOVERNOR.RESUME_MS + 1, 16.7, false), -1);
  assert.equal(governorInterval(-1, 16.7, false), -1);
});

test('R1-RENDER-06: a long pause neither raises nor lowers the tier', () => {
  for (const start of [0, 4, 8]) {
    const g = createGovernor({ step: start, min: 0, max: LADDER.length - 1, enabled: true });
    // 150 s paused on a 60 Hz display: the session draws every 4th beat and marks those frames idle.
    for (let i = 0; i < 150 * 15; i++) {
      for (const idle of [true, false]) {
        const ms = governorInterval(66.7, 16.7, idle);
        if (ms >= 0) g.sample(ms);
      }
    }
    assert.equal(g.step, start, `from step ${start}`);
  }
});

test('R1-RENDER-11: a car in the chase camera\'s near field fades; a car racing alongside the player does not', () => {
  // R2-RENDER-01 replaced the distance rule by a screen-box rule, the final round by a screen-hull rule (camFade.js
  // `nearCameraFade`); the intent holds.
  const track = getTrack('lamp_loop');
  const vp = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const box = (s, d) => {
    const p = poseAt(track, s + 1.4, d);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.heading);
    world.compose(new THREE.Vector3(p.x - 1.4 * Math.cos(p.heading), p.z, -(p.y - 1.4 * Math.sin(p.heading))), q, new THREE.Vector3(1, 1, 1));
    return carScreenHull(vp.elements, world.elements, CAR_BOX, newScreenHull());
  };
  for (const aspect of [390 / 844, 844 / 390]) {
    const rig = createCameraRig(THREE, track, trackDims(track));
    rig.update({ s: 40, d: 0, v: 40, aLong: 0, boosting: false, over: 0, edge: 0 }, { mode: 'chase', aspect, vTop: 60 }, 0);
    vp.multiplyMatrices(rig.camera.projectionMatrix, rig.camera.matrixWorldInverse);
    const me = box(40, 0);
    const tag = aspect < 1 ? 'portrait' : 'landscape';
    assert.equal(nearCameraFade(me, box(36, 0), false), true, `${tag}: a drafter on the player's tail in the same lane`);
    // (A drafter 6 m back sits under the player on screen, covering at most a fifth of it: it stays solid now.)
    assert.equal(nearCameraFade(me, box(38, 3), false), false, `${tag}: alongside in the next lane`);
    assert.equal(nearCameraFade(me, box(55, 0), false), false, `${tag}: ahead of the player`);
    assert.equal(nearCameraFade(me, box(-20, 0), false), false, `${tag}: far behind the camera`);
  }
  // Hysteresis: between OFF and ON a faded car stays faded, a solid one stays solid.
  const quad = (x0, x1, y0, y1, w) => {
    const h = newScreenHull();
    h.n = 4; h.xs.set([x0, x1, x1, x0]); h.ys.set([y0, y0, y1, y1]); h.area = (x1 - x0) * (y1 - y0); h.w = w;
    return h;
  };
  const own = quad(-0.2, 0.2, -0.2, 0.2, 12);
  // `mid` covers a share of `own` half-way between OFF and ON.
  const mid = quad(0.2 - 0.4 * (CAM_FADE.ON + CAM_FADE.OFF) / 2, 0.6, -0.6, 0.6, 6);
  assert.equal(nearCameraFade(own, mid, false), false);
  assert.equal(nearCameraFade(own, mid, true), true);
});
