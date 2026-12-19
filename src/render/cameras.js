// Voltline render — cameras (04 §9). One rig per view. The rig implements chase (§9.1, §9.2 incl. ducking under
// decks and the trauma shake), far and overhead (§9.3). The camera director appended below adds the deslot camera
// (§9.4), the intro fly-in (§9.5) and the trackside cameras (§9.6): it re-poses the rig's camera after `rig.update`.
// The showroom orbit (§9.9) lives in showroom.js.
//
// The rig only reads the track and the interpolated car state; `dt` is the real frame time clamped to 50 ms.
// `rig.snap()` (or the first update) puts every spring on its target, so a screenshot depends only on its inputs.

import { poseAt, sampleAt } from '../core/track/sample.js';
import { rangeDistance } from './geom/ribbon.js';
import { TRACKSIDE, sightClear, cameraSpotClear, buildTracksideCameras, buildIntroPath, pickTrackside, siteSeesCar,
  tracksideFov, placeCrane, clutterClear } from './camSight.js';

export { TRACKSIDE, SIGHT_SAMPLES, cameraSpotClear, buildTracksideCameras, sightClear, pickTrackside, buildIntroPath,
  siteSeesCar, tracksideFov, frameClutter, CLUTTER, placeCrane, siteSpot, clutterClear } from './camSight.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapPi = (a) => {
  let x = (a + Math.PI) % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x - Math.PI;
};
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

/**
 * Camera names a view may ask for. `trackside` (04 §9.6) is posed by the camera director at the end of this file
 * (driven from src/render/fx.js); to the rig itself it is the chase pose.
 */
export const CAMERA_MODES = Object.freeze(['chase', 'far', 'overhead', 'trackside']);

/** Chase parameters at the two ends of the aspect blend (04 §9.1). */
export const CHASE = Object.freeze({
  portrait: Object.freeze({ D0: 11.5, H0: 7.0, pitch: 22, fov: 70, fovSpeed: 6, fovBoost: 8, kd: 0.50, laneD: 1.5, laneH: 1.0 }),
  landscape: Object.freeze({ D0: 8.5, H0: 3.6, pitch: 13, fov: 55, fovSpeed: 5, fovBoost: 7, kd: 0.70, laneD: 0.8, laneH: 0.4 }),
});

// Cheap smooth noise for the shake: a sum of incommensurate sines of render time (deterministic in time).
const shakeNoise = (t, k) => Math.sin(t * (1.0 + 0.37 * k) + k * 1.7) * 0.6 + Math.sin(t * (2.3 + 0.21 * k) + k * 4.1) * 0.4;

/**
 * Create the camera rig of one view.
 * @param {object} THREE the Three.js module
 * @param {object} track compiled Track
 * @param {{W:number, WB:number}} dims from `trackDims`
 * @returns {object} `{ camera, update, snap, addTrauma, focus, mode }`
 */
export function createCameraRig(THREE, track, dims) {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 1800);
  camera.rotation.order = 'YXZ';
  const st = {
    init: false, psi: 0, dCam: 0, yCam: 0, aF: 0, kick: 0, kickV: 0, gradeF: 0, bankF: 0, trauma: 0, q: 0,
    psiO: 0, focusY: 0.4, mode: 'chase', alt: 'far', blend: 0, // blend: 0 chase … 1 the far / overhead pose (`alt`)
  };
  const pose = {};
  const sample = {};
  // fx: how much of the boost / speed screen treatment this camera takes (04 §9.3: the far and overhead cameras
  // must stay readable while boosting): chase 1, far 0.5, overhead 0, following the 0.18 s blend between them.
  const focus = { y: 0.4, vpx: 0.5, vpy: 0.75, fx: 1 };
  const v3 = new THREE.Vector3();
  const flip = new THREE.Matrix4().makeScale(-1, -1, 1);
  const lanesOver3 = Math.max(0, track.lanes - 3);

  const headingAt = (s) => poseAt(track, s, 0, pose).heading;

  const duckAt = (sCam) => {
    let duck = 0;
    let clear = 99;
    for (const b of track.bridges) {
      const dist = rangeDistance(sCam, b.lower[0] - 4, b.lower[1] + 4, track.L);
      const k = 1 - clamp(dist / 25, 0, 1);
      if (k > duck) { duck = k; clear = b.clearance - 1.10; }
    }
    return { duck, clear };
  };

  const rig = {
    camera,
    /** Tilt-shift focus (screen-space y of the car, 0 bottom … 1 top), the boost vanishing point (view uv, kept
     * inside the view) and `fx`, the share of the boost / speed-line treatment this camera takes. */
    focus,
    /** Current camera mode name. */
    get mode() { return st.mode; },

    /** Put every spring on its target at the next update. */
    snap() {
      st.init = false;
    },

    /**
     * Add camera shake (04 §9.2 trauma model).
     * @param {number} amount 0 … 1
     */
    addTrauma(amount) {
      st.trauma = clamp(st.trauma + amount, 0, 1);
    },

    /**
     * Update the camera for this frame.
     * @param {object} car interpolated state: `{ s, d, v, aLong, boosting, over, edge }` (`s` any station)
     * @param {{mode?: string, aspect: number, rotate180?: boolean, vTop?: number, time?: number, shake?: number,
     *   fovKick?: number}} view `aspect` = view width / height; `shake` scales all shake (setting: 1, 0.5, 0)
     * @param {number} dt real frame time, s (clamped to 50 ms here)
     */
    update(car, view, dt) {
      const h = clamp(dt, 0, 0.05);
      const A = view.aspect;
      const qTarget = clamp((A - 0.75) / 0.55, 0, 1);
      const mode = CAMERA_MODES.includes(view.mode) ? view.mode : 'chase';
      const vTop = view.vTop || 60;
      const P = CHASE.portrait;
      const Ls = CHASE.landscape;
      const s = car.s;
      const v = car.v || 0;

      const a = clamp(6 + 0.45 * v, 6, 40);
      const th = headingAt(s);
      const psiT = th + clamp(0.55 * wrapPi(headingAt(s + a) - th), -50 * DEG, 50 * DEG);
      sampleAt(track, s, sample);
      poseAt(track, s, 0, pose);
      const roadY = pose.z;

      if (!st.init) {
        st.init = true;
        st.psi = psiT;
        st.psiO = psiT;
        st.q = qTarget;
        st.yCam = roadY;
        st.aF = car.aLong || 0;
        st.kick = car.boosting ? 1 : 0;
        st.kickV = 0;
        st.gradeF = sample.grade;
        st.bankF = sample.tanBank;
        st.mode = mode;
        st.alt = mode === 'chase' ? 'far' : mode;
        st.blend = mode === 'chase' ? 0 : 1;
        st.dCam = null;
        st.focusY = -1;
      }
      // Orientation / resize: parameters blend over 0.3 s, springs are not reset (04 §9.8).
      st.q += (qTarget - st.q) * ease(h, 0.12);
      const q = st.q;
      const kd = mix(P.kd, Ls.kd, q);
      if (st.dCam === null) st.dCam = kd * car.d;
      st.psi += wrapPi(psiT - st.psi) * ease(h, 0.16);
      st.psiO += wrapPi(psiT - st.psiO) * ease(h, 0.35);
      st.dCam += (kd * car.d - st.dCam) * ease(h, 0.22);
      st.yCam += (roadY - st.yCam) * ease(h, 0.25);
      st.aF += ((car.aLong || 0) - st.aF) * ease(h, 0.25);
      st.gradeF += (sample.grade - st.gradeF) * ease(h, 0.3);
      st.bankF += (sample.tanBank - st.bankF) * ease(h, 0.3);
      // Boost kick: an under-damped spring toward 1 while boosting (ω = 10 rad/s, ζ = 0.55).
      const kt = car.boosting ? 1 : 0;
      const acc = 100 * (kt - st.kick) - 2 * 0.55 * 10 * st.kickV;
      st.kickV += acc * h;
      st.kick += st.kickV * h;
      st.mode = mode;
      if (mode !== 'chase') st.alt = mode;
      st.blend += ((mode === 'chase' ? 0 : 1) - st.blend) * ease(h, 0.18);

      const kickScale = view.fovKick === undefined ? 1 : view.fovKick;
      let D0 = mix(P.D0, Ls.D0, q) + lanesOver3 * mix(P.laneD, Ls.laneD, q);
      let H0 = mix(P.H0, Ls.H0, q) + lanesOver3 * mix(P.laneH, Ls.laneH, q);
      let pitch = mix(P.pitch, Ls.pitch, q) * DEG;
      let fov = mix(P.fov, Ls.fov, q) + mix(P.fovSpeed, Ls.fovSpeed, q) * smooth(0.5, 1.0, v / vTop) * kickScale
        + mix(P.fovBoost, Ls.fovBoost, q) * st.kick * kickScale;
      let shakeK = 1;
      let fxK = 1;
      if (st.alt === 'far' && st.blend > 0.001) {
        const b = st.blend;
        D0 *= mix(1, 1.5, b);
        H0 *= mix(1, 1.7, b);
        pitch = mix(pitch, mix(30, 22, q) * DEG, b);
        fov -= 6 * b + 0.5 * b * (fov - mix(P.fov, Ls.fov, q));
        shakeK = mix(1, 0.5, b);
        fxK = 1 - 0.5 * b;
      }
      let D = D0 + clamp(0.035 * st.aF, -0.5, 1.0) + 1.2 * st.kick;
      // Ducking under decks, measured at the camera's own station.
      const { duck, clear } = duckAt(s - D);
      let H = mix(H0, Math.min(H0, clear - 1.6), duck);
      pitch = mix(pitch, 0.55 * pitch, duck);
      D = mix(D, 0.85 * D, duck);

      const cosP = Math.cos(st.psi);
      const sinP = Math.sin(st.psi);
      // anchor = C(s) + Lh(s)·dCam with y replaced by yCam
      const ax = pose.x + pose.nx * st.dCam;
      const az = -(pose.y + pose.ny * st.dCam);
      let px = ax - cosP * D;
      let py = st.yCam + H;
      let pz = az + sinP * D;
      let yaw = st.psi;
      let pitchAng = -pitch + 0.5 * Math.atan(st.gradeF);
      let roll = 0.25 * Math.atan(st.bankF);

      if (st.alt === 'overhead' && st.blend > 0.001) {
        // Overhead: heading-up, 78° down, above a point ahead of the car; falls back to the chase pose under decks.
        const b = st.blend * (1 - duck);
        // (04 §9.3 asks for 10 + 0.25·v m of lead, which puts the car outside a 50° frame above ~25 m/s.)
        const ahead = clamp(4 + 0.10 * v, 4, 10);
        poseAt(track, s + ahead, car.d * 0.5, pose);
        const HO = mix(38, 30, q) + lanesOver3 * 2;
        const pitchO = 78 * DEG;
        const back = HO / Math.tan(pitchO);
        const ox = pose.x - Math.cos(st.psiO) * back;
        const oz = -pose.y + Math.sin(st.psiO) * back;
        px = mix(px, ox, b);
        py = mix(py, pose.z + HO, b);
        pz = mix(pz, oz, b);
        yaw = st.psi + wrapPi(st.psiO - st.psi) * b;
        pitchAng = mix(pitchAng, -pitchO, b);
        roll *= 1 - b;
        fov = mix(fov, 50, b);
        shakeK = mix(1, 0.25, b);
        fxK = 1 - b;
      }
      focus.fx = fxK;

      // Shake: trauma² · (0.25 m, 1.2°) of smooth noise, plus the 45 Hz edge rumble.
      const shakeSet = view.shake === undefined ? 1 : view.shake;
      st.trauma = Math.max(clamp(st.trauma - 1.6 * h, 0, 1), 0.25 * clamp(car.over || 0, 0, 1));
      const t = view.time || 0;
      const tr = st.trauma * st.trauma * shakeK * shakeSet;
      const rumble = 0.015 * (car.edge || 0) * Math.sin(t * 2 * Math.PI * 45) * shakeSet * shakeK;
      const sx = tr * 0.25 * shakeNoise(t * 22, 1);
      const sy = tr * 0.25 * shakeNoise(t * 22, 2) + rumble;
      roll += tr * 1.2 * DEG * shakeNoise(t * 22, 3);

      camera.position.set(px, py, pz);
      camera.rotation.set(pitchAng, yaw - Math.PI / 2, roll);
      camera.translateX(sx);
      camera.translateY(sy);
      camera.fov = fov;
      camera.aspect = A;
      camera.updateProjectionMatrix();
      if (view.rotate180) camera.projectionMatrix.premultiply(flip);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.updateMatrixWorld(true);

      // Tilt-shift focus and vanishing point, in the view's own upright frame.
      const project = (sAt, dAt, out) => {
        poseAt(track, sAt, dAt, pose);
        v3.set(pose.x, pose.z + 0.5, -pose.y).project(camera);
        const sgn = view.rotate180 ? -1 : 1;
        out.x = 0.5 + 0.5 * v3.x * sgn;
        out.y = 0.5 + 0.5 * v3.y * sgn;
        return out;
      };
      const pt = { x: 0, y: 0 };
      project(s, car.d, pt);
      const fy = clamp(pt.y, 0.05, 0.95);
      st.focusY = st.focusY < 0 ? fy : st.focusY + (fy - st.focusY) * ease(h, 0.2);
      focus.y = st.focusY;
      // The boost blur and speed lines radiate from here. An off-screen point (far / overhead, tight corners) made
      // the blur offsets huge (stepped ghost copies) and the polar speed lines fat bars: keep it inside the view.
      project(s + 60, car.d, pt);
      focus.vpx = clamp(pt.x, 0, 1);
      focus.vpy = clamp(pt.y, 0, 1);
    },
  };
  return rig;
}

// The near-camera fade (R1-RENDER-11, R2-RENDER-01) lives in camFade.js and is re-exported here.
export { CAM_FADE, CAR_BOX, carScreenBox, carScreenHull, newScreenHull, hullOverlap, hullCover, nearCameraFade,
  carLocalBox, createViewFades } from './camFade.js';

// =====================================================================================================================
// Camera director (04 §9.4 deslot camera, §9.5 intro fly-in, §9.6 trackside cameras).
//
// The rig above always computes the chase / far / overhead pose. The director runs after it (from the effects
// system, src/render/fx.js) and, when one of its cameras is on, replaces the pose of the rig's camera — blended
// with the rig's pose where 04 asks for a blend, so control returns to the rig without a jump.
// Everything is a function of render time and of poses captured at an event, so a frame is reproducible.

/** Deslot camera (04 §9.4). */
export const DESLOT_CAM = Object.freeze({
  HOLD: 0.15, BACK: 9, UP: 7, TAU: 0.5, LOOK_TAU: 0.08, ZOOM: 12, RETURN: 0.50, END: 0.05,
  // R2-RENDER-02: the camera never trails the car by more than FOLLOW m in plan and stays CLEAR m above it; every
  // frame its sight line to the car is tested, and it rises (LIFTS) and / or moves out to the car's side of the
  // deck until the line is clear (offsets ease with OFF_TAU). The FOV frames FRAME m across the view's width in
  // portrait (the car about a quarter of it), FRAME_WIDE m in landscape (at least FRAME_MIN m tall), between FOV_MIN
  // and the 04 zoom.
  FOLLOW: 26, CLEAR: 4, LIFTS: Object.freeze([0, 4, 9, 15]), OFF_TAU: 0.3, FRAME: 16, FRAME_WIDE: 20, FRAME_MIN: 8,
  FOV_MIN: 9, SKIP: 0.6,
  // Final round: candidates are graded on sight lines to the car's centre + UPPER and + LOWER (m), now and AHEAD s on
  // its flight (`car.obj.peekTumble`); a move to another candidate through blind space is a cut.
  UPPER: 0.3, LOWER: -0.2, AHEAD: 0.35,
});
/** `state[vi].site` of the last-resort trackside crane, and the picker's answer for a new crane shot. */
const DYN = -2;
const DYN_NEW = -3;
/** Intro fly-in (04 §9.5). `COUNTDOWN`: length when it is played over the start lights; `START`: race time it begins. */
export const INTRO = Object.freeze({ DURATION: 3.2, COUNTDOWN: 2.1, START: -3.0, FOV: 40 });


/**
 * Create the camera director of a race.
 * @param {object} THREE the Three.js module
 * @param {object} track compiled Track
 * @param {{W:number, WB:number}} dims from `trackDims`
 * @param {{colliders?: object[], supports?: object[], signs?: object[]}} [opts] the venue instance's colliders, the
 *   track geometry's support list (`cols`) and sign list (trackside frame clutter)
 * @returns {object} `{ sites, intro, frame, onDeslot, playIntro, skipIntro, reset, state }`
 */
export function createDirector(THREE, track, dims, opts = {}) {
  const colliders = opts.colliders || [];
  // Foreground clutter of the trackside frame (R2-RENDER-04) as vertical cylinders: the support columns, and the
  // corner chevron boards and zone-gate signs on the barrier cap (a row of boards seen edge-on from the corner
  // camera behind them was the "stair-step" block of T9 / T10).
  const clutter = [];
  for (const sp of opts.supports || []) {
    for (const c of sp.cols || []) clutter.push({ x: c[0], z: c[1], r: c[2], y0: dims.groundY, y1: c[3] });
  }
  for (const g of opts.signs || []) clutter.push({ x: g.x, z: g.z, r: g.w / 2 + 0.06, y0: g.y - g.h / 2 - 0.6, y1: g.y + g.h / 2 });
  const sites = buildTracksideCameras(track, dims, colliders, clutter);
  const intro = buildIntroPath(track, dims, colliders);
  const L = track.L;
  const flip = new THREE.Matrix4().makeScale(-1, -1, 1);
  const m4 = new THREE.Matrix4();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const chasePos = new THREE.Vector3();
  const chaseQuat = new THREE.Quaternion();
  const quat = new THREE.Quaternion();
  const cineQuat = new THREE.Quaternion();
  const newView = () => ({
    // trackside
    site: -1, cutAt: -1e9, lookInit: false, lx: 0, ly: 0, lz: 0, wasTrackside: false,
    dyn: { s: 0, x: 0, y: 0, z: 0, road: 0, kind: 'crane' }, craneAt: -1e9, // the last-resort crane (`site` === DYN)
    // deslot
    dOn: false, dAt: 0, dT: 1.8, hx: 0, hy: 0, hz: 0, tx: 0, ty: 0, tz: 0, l0x: 0, l0y: 0, l0z: 0, fov0: 60,
    sx: 0, sz: 0, sOwn: 0, cand: 0, oLat: 0, oUp: 0, grades: new Int8Array(2 * DESLOT_CAM.LIFTS.length),
    // intro
    introSkip: false, introClock: -1, introDur: INTRO.DURATION,
    // what the director did this frame
    active: 'none',
  });
  const views = [newView(), newView()];

  const lookQuat = (from, to, out) => {
    m4.lookAt(from, to, up);
    return out.setFromRotationMatrix(m4);
  };
  const apply = (vo, camera, fov, rotate180, focusAt) => {
    camera.position.copy(pos);
    camera.quaternion.copy(quat);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    if (rotate180) camera.projectionMatrix.premultiply(flip);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld(true);
    if (focusAt) {
      tmp.copy(focusAt).project(camera);
      const y = 0.5 + 0.5 * tmp.y * (rotate180 ? -1 : 1);
      vo.focusY = clamp(y, 0.05, 0.95);
    }
  };
  // Catmull-Rom through a, b, c on u ∈ [0, 1] (b at 0.5), with the end tangents of a clamped spline.
  const spline = (a, b, c, u, out) => {
    const seg = u < 0.5 ? 0 : 1;
    const t = seg === 0 ? u * 2 : u * 2 - 1;
    const t2 = t * t;
    const t3 = t2 * t;
    for (let i = 0; i < 3; i++) {
      const p0 = a[i];
      const p1 = seg === 0 ? a[i] : b[i];
      const p2 = seg === 0 ? b[i] : c[i];
      const p3 = c[i];
      out[i] = 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
    }
    return out;
  };
  const a3 = [0, 0, 0];
  const k2 = [0, 0, 0];
  const l2 = [0, 0, 0];
  const pose = {};
  // The target car's guide point and the view's aspect, for the trackside site tests (set before each pick).
  const sight = { x: 0, y: 0, z: 0, aspect: 1 };
  // (Memoised per pick: the picker asks about the same sites several times; `pickStamp` changes every frame.)
  const memoNow = new Int32Array(sites.length).fill(-1);
  const memoSoon = new Int32Array(sites.length).fill(-1);
  let pickStamp = 0;
  const memo = (arr, i, f) => {
    const m = arr[i];
    if (m >= 0 && m >> 1 === pickStamp) return (m & 1) === 1;
    const ok = f(i);
    arr[i] = (pickStamp << 1) | (ok ? 1 : 0);
    return ok;
  };
  const seesNow = (i) => siteSeesCar(track, dims, colliders, clutter, sites[i], sight.x, sight.y, sight.z, sight.aspect);
  const siteVisible = (i) => memo(memoNow, i, seesNow);
  // Final round: a site is cut to only if it will still see the car `TRACKSIDE.SOON` s later (where its station and
  // speed put it), and a live site that is about to lose the car counts as lost: a site picked while it could see
  // the car lost it a moment later on T10's helix and stayed blind through the 0.8 s minimum shot.
  const soon = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }]; // SOON / 2 and SOON s on
  const soonPose = {};
  const siteSeesAt = (i, p) => siteSeesCar(track, dims, colliders, clutter, sites[i], p.x, p.y, p.z, sight.aspect);
  const seesSoon = (i) => siteSeesAt(i, soon[0]) && siteSeesAt(i, soon[1]);
  const siteVisibleSoon = (i) => siteVisible(i) && memo(memoSoon, i, seesSoon);
  // Which shot the trackside camera takes this frame (R2-RENDER-04): the picker's site, or — when the site it
  // picked cannot film the car at a cut (or a live one has been blind for 0.8 s) — a crane placed ahead of the
  // car (`DYN`), held like a site until a site can film the car again after the minimum shot.
  // (A failed search is not repeated for 0.2 s: it tests up to 16 spots. It was 0.5 s, a blind half second on T10.)
  const crane = (v, st, time) => {
    if (time - v.craneAt < 0.2 && time >= v.craneAt) return false;
    v.craneAt = time;
    return placeCrane(track, dims, colliders, clutter, st.s, sight.x, sight.y, sight.z, sight.aspect, v.dyn) !== null;
  };
  const tracksidePick = (v, st, time) => {
    const since = time - v.cutAt;
    const live = v.wasTrackside ? v.site : -1;
    if (live === DYN) {
      const passed = wrapHalfL(v.dyn.s - st.s) < -TRACKSIDE.BEHIND;
      const dynOk = !passed && siteSeesCar(track, dims, colliders, clutter, v.dyn, sight.x, sight.y, sight.z, sight.aspect);
      const fixed = pickTrackside(sites, L, st.s, -1, since, siteVisibleSoon);
      const fixedOk = fixed >= 0 && siteVisibleSoon(fixed);
      if (fixedOk && (since >= TRACKSIDE.MIN_SHOT || (!dynOk && since >= 0.8))) return fixed;
      if (!dynOk && since >= 0.8 && crane(v, st, time)) return DYN_NEW;
      return DYN;
    }
    const pick = pickTrackside(sites, L, st.s, live, since, siteVisibleSoon);
    const blind = pick < 0 || !siteVisible(pick);
    if (blind && (pick !== live || since >= 0.8) && crane(v, st, time)) return DYN_NEW;
    return pick;
  };
  const wrapHalfL = (x) => ((x % L) + 1.5 * L) % L - 0.5 * L;
  // Deslot camera position (04 §9.4 track phase, R2-RENDER-02) into `pos`: from the hold pose toward 04's spot (9 m
  // back along the exit tangent, 7 m up), kept within FOLLOW m of the flying car and CLEAR m above it, plus the
  // eased offset of the best candidate (side of the deck × lift).
  // Final round: a candidate is graded on what it sees of the car — its centre, its lower half — now, and from where
  // it will be AHEAD s later, where the car will be then (its flight is deterministic), so the camera moves before
  // the car drops behind the deck edge, not after; a move that would pass through blind space is a cut.
  const latOf = (k) => (k & 1 ? 2 * dims.WB + 4 : 0);
  const upOf = (k) => DESLOT_CAM.LIFTS[k >> 1];
  const nCand = 2 * DESLOT_CAM.LIFTS.length;
  const ahead = { x: 0, y: 0, z: 0 };
  const baseNow = { x: 0, y: 0, z: 0 };
  const baseNext = { x: 0, y: 0, z: 0 };
  // (Also clear of the support columns and the barrier-cap boards: T10's chevron row hid the car for 5 frames.)
  const seesAt = (x, y, z, p, dy) => sightClear(track, dims, colliders, x, y, z, p.x, p.y + dy, p.z, DESLOT_CAM.SKIP)
    && clutterClear(clutter, x, y, z, p.x, p.y + dy, p.z, DESLOT_CAM.SKIP);
  // The eased base point at `kp` for a car at `target`: 04's spot pulled within FOLLOW m (plan) of the car, at least
  // CLEAR m above it, blended from the hold pose.
  const deslotBase = (v, kp, target, out) => {
    const D = DESLOT_CAM;
    let bx = v.tx;
    let bz = v.tz;
    const dx = target.x - bx;
    const dz = target.z - bz;
    const dh = Math.hypot(dx, dz);
    if (dh > D.FOLLOW) { bx += dx * (1 - D.FOLLOW / dh); bz += dz * (1 - D.FOLLOW / dh); }
    const by = Math.max(v.ty, target.y + D.CLEAR);
    out.x = v.hx + (bx - v.hx) * kp; out.y = v.hy + (by - v.hy) * kp; out.z = v.hz + (bz - v.hz) * kp;
    return out;
  };
  // Whether candidate k, offset from base point b, is a free spot that sees all of the car at p (centre + UPPER and
  // + LOWER), or (`partial`) at least its centre.
  const candSees = (v, k, b, p, partial) => {
    const x = b.x + v.sx * latOf(k);
    const y = b.y + upOf(k);
    const z = b.z + v.sz * latOf(k);
    if (!cameraSpotClear(track, dims, colliders, x, y, z, v.sOwn, 40, 4)) return 0;
    if (!seesAt(x, y, z, p, DESLOT_CAM.UPPER)) return 0;
    return partial || seesAt(x, y, z, p, DESLOT_CAM.LOWER) ? 2 : 1;
  };
  // 0: blind or not a free spot; 1: the car's centre; 2: all of it; +2: from where the candidate will be AHEAD s from
  // now (the base point follows the car), all of the car where it will be then.
  const deslotGrade = (v, k, now, target, next, nextBase) => {
    const g = candSees(v, k, now, target, false);
    if (g === 2 && next && candSees(v, k, nextBase, next, false) === 2) return 4;
    return g;
  };
  const deslotPosition = (v, t, target, dt, next) => {
    const D = DESLOT_CAM;
    const kpAt = (tt) => (tt <= D.HOLD ? 0 : 1 - Math.exp(-(tt - D.HOLD) / D.TAU));
    const b = deslotBase(v, kpAt(t), target, baseNow);
    if (t > D.HOLD) {
      const nb = next ? deslotBase(v, kpAt(t + D.AHEAD), next, baseNext) : null;
      // Keep the current candidate while it sees all of the car now and ahead (no hunting); otherwise the best
      // graded one, the first in candidate order on a tie.
      v.grades.fill(-1);
      v.grades[v.cand] = deslotGrade(v, v.cand, b, target, next, nb);
      if (v.grades[v.cand] < 4) {
        let best = v.cand;
        let bestG = v.grades[v.cand];
        for (let k = 0; k < nCand; k++) {
          if (k === v.cand) continue;
          const g = v.grades[k] = deslotGrade(v, k, b, target, next, nb);
          if (g > bestG || (g === bestG && g > 0 && k < best)) { best = k; bestG = g; }
        }
        v.cand = best;
      }
      // Ease toward the candidate. A move whose half-way point is blind, or one that starts from where the camera
      // has already lost the car, is a cut: easing there crossed the deck (T10's stacked helix: 3 blind frames).
      const tLat = latOf(v.cand);
      const tUp = upOf(v.cand);
      if (Math.abs(tLat - v.oLat) + Math.abs(tUp - v.oUp) > 0.5) {
        const mLat = (v.oLat + tLat) / 2;
        const mUp = (v.oUp + tUp) / 2;
        const lost = !seesAt(b.x + v.sx * v.oLat, b.y + v.oUp, b.z + v.sz * v.oLat, target, D.UPPER)
          || !seesAt(b.x + v.sx * mLat, b.y + mUp, b.z + v.sz * mLat, target, D.UPPER);
        if (lost && v.grades[v.cand] >= 2) { v.oLat = tLat; v.oUp = tUp; }
      }
      const e = 1 - Math.exp(-clamp(dt, 0, 0.05) / D.OFF_TAU);
      v.oLat += (tLat - v.oLat) * e;
      v.oUp += (tUp - v.oUp) * e;
    }
    pos.set(b.x + v.sx * v.oLat, b.y + v.oUp, b.z + v.sz * v.oLat);
  };

  return {
    /** Trackside camera sites. */
    sites,
    /** Intro key poses (`ok` false = no clear path on this track; the intro is skipped). */
    intro,
    /** Per-view state (`active`: 'none' | 'trackside' | 'deslot' | 'intro'). */
    state: views,

    /** Forget everything (race load, time rewind). */
    reset() {
      for (let i = 0; i < views.length; i++) Object.assign(views[i], newView());
    },

    /**
     * The view's own car left the track: capture the camera for the deslot shot (04 §9.4). Call when the `deslot`
     * event arrives, after the rig was updated.
     * @param {number} vi view index
     * @param {object} camera the rig's camera (its pose at the deslot is the hold pose)
     * @param {object} e the `deslot` event (`pos`, `tangent` in sim axes)
     * @param {number} time event time
     * @param {number} T rules.deslotTime
     * @returns {void}
     */
    onDeslot(vi, camera, e, time, T) {
      const v = views[vi];
      if (!v || !e.pos) return;
      v.dOn = true;
      v.dAt = time;
      v.dT = T;
      v.hx = camera.position.x; v.hy = camera.position.y; v.hz = camera.position.z;
      v.fov0 = camera.fov;
      tmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
      v.l0x = v.hx + tmp.x * 14; v.l0y = v.hy + tmp.y * 14; v.l0z = v.hz + tmp.z * 14;
      const tg = e.tangent || { x: 1, y: 0 };
      v.tx = e.pos.x - tg.x * DESLOT_CAM.BACK;
      v.ty = e.pos.z + DESLOT_CAM.UP;
      v.tz = -(e.pos.y - tg.y * DESLOT_CAM.BACK);
      // The car's side of the deck (Three space): `side` = +1 when the outside, where the car flies, is to the left.
      const side = e.side === -1 ? -1 : 1;
      const tl = Math.hypot(tg.x, tg.y) || 1;
      v.sx = side * (-tg.y / tl);
      v.sz = side * (-tg.x / tl);
      v.sOwn = Number.isFinite(e.s) ? e.s : NaN;
      v.cand = 0; v.oLat = 0; v.oUp = 0;
    },

    /**
     * Play the intro in real time from now (for a caller that holds the race on the grid): 04 §9.5.
     * @param {number} [seconds] default 3.2 (1.2 for restarts and retries)
     * @param {number} [vi] view index
     * @returns {void}
     */
    playIntro(seconds = INTRO.DURATION, vi = 0) {
      views[vi].introClock = 0;
      views[vi].introDur = Math.max(0.2, seconds);
      views[vi].introSkip = false;
    },

    /**
     * Skip the intro of this race (a tap).
     * @param {number} [vi] view index
     * @returns {void}
     */
    skipIntro(vi = 0) {
      views[vi].introSkip = true;
      views[vi].introClock = -1;
    },

    /**
     * Pose one view's camera. Call once per frame after `rig.update`.
     * @param {number} vi view index
     * @param {object} vo the renderer's per-view record (`camera`, `focusY`, `tiltGain`, `rotate180` are read / written)
     * @param {object} a
     * @param {string} a.mode the view's camera mode (`rig.mode`)
     * @param {number} a.time render time
     * @param {number} a.dt real frame time, s
     * @param {object|null} a.car the view's car record (`st`, `obj.root.position`)
     * @param {number} a.nViews number of views (the deslot camera is reduced in Versus, the intro is off)
     * @param {string} a.state race state of the current snapshot
     * @param {boolean} a.autoIntro play the fly-in over the countdown
     * @returns {string} which camera was applied: 'none' | 'trackside' | 'deslot' | 'intro'
     */
    frame(vi, vo, a) {
      const v = views[vi];
      const camera = vo.camera;
      const car = a.car;
      v.active = 'none';
      if (!camera || !car) return v.active;
      const st = car.st;
      const rot = !!vo.rotate180;
      const target = car.obj && car.obj.root ? car.obj.root.position : null;

      // ---- trackside (04 §9.6) ----
      if (a.mode === 'trackside' && target && sites.length) {
        sight.x = target.x; sight.y = target.y; sight.z = target.z; sight.aspect = camera.aspect > 0 ? camera.aspect : 1;
        pickStamp = (pickStamp + 1) & 0x3fffffff;
        // (The guide point, 1.4 m ahead of the body, where the car will be SOON / 2 and SOON s from now.)
        for (let j = 0; j < 2; j++) {
          poseAt(track, st.s + 1.4 + Math.max(0, st.v || 0) * TRACKSIDE.SOON * (j + 1) / 2, st.d || 0, soonPose);
          soon[j].x = soonPose.x; soon[j].y = soonPose.z; soon[j].z = -soonPose.y;
        }
        const got = tracksidePick(v, st, a.time);
        const pick = got === DYN_NEW ? DYN : got;
        const cut = got === DYN_NEW || pick !== v.site || !v.wasTrackside;
        if (cut) { v.site = pick; v.cutAt = a.time; }
        v.wasTrackside = true;
        const site = v.site === DYN ? v.dyn : sites[v.site];
        // The look eases on the real frame time (exponential smoothing is stable at any step): clamped to 50 ms like
        // the rig's springs, a 5 fps frame caught up only 39 % of the way and left a passing car half out of the
        // long-lens frame (final round, T10 cut 8).
        const rdt = a.realDt === undefined ? a.dt : a.realDt;
        const k = cut || !v.lookInit ? 1 : 1 - Math.exp(-clamp(rdt, 0, 0.25) / TRACKSIDE.TAU);
        v.lookInit = true;
        // Aim ahead of the car by the smoothing's own lag, so a fast car stays centred: for this discrete filter the
        // steady lag behind a target moving at v is v·dt·(1 − k)/k (≈ v·TAU at 60 fps, a third of that at 5 fps).
        poseAt(track, st.s, 0, pose);
        const leadM = cut || k >= 1 ? 0 : (st.v || 0) * clamp(rdt, 0, 0.25) * (1 - k) / Math.max(k, 1e-3);
        // (The car's root is its guide point, 1.4 m ahead of the body centre: aim at the body.)
        const aimM = leadM - 1.4;
        v.lx += (target.x + pose.tx * aimM - v.lx) * k; v.ly += (target.y + 0.6 - v.ly) * k; v.lz += (target.z - pose.ty * aimM - v.lz) * k;
        pos.set(site.x, site.y, site.z);
        look.set(v.lx, v.ly, v.lz);
        const dist = Math.max(1, pos.distanceTo(look));
        // FRAME metres across the narrower side of the view: in portrait the vertical frame grows so the car's
        // length still fits across (a fixed 12 m vertical frame was 5.5 m wide on a phone and cut the car off).
        const aspect = camera.aspect > 0 ? camera.aspect : 1;
        const fov = tracksideFov(dist, aspect);
        // Landscape: aim a little below the car so it sits in the upper part of the frame over the road it is
        // driving on (centred, half the long-lens frame was empty sky above the deck). Portrait keeps it centred:
        // there the same offset filled half the frame with near deck. Tilt-shift stays focused on the car.
        tmp.copy(look);
        look.y -= TRACKSIDE.AIM_LOW * clamp((aspect - 0.8) / 0.2, 0, 1) * 2 * dist * Math.tan(fov * DEG / 2);
        lookQuat(pos, look, quat);
        apply(vo, camera, fov, rot, tmp);
        vo.tiltGain = (vo.tiltGain === undefined ? 1 : vo.tiltGain) * TRACKSIDE.TILT;
        vo.boostFx = 0;
        vo.speedFx = 0;
        v.dOn = false;
        v.active = 'trackside';
        return v.active;
      }
      v.wasTrackside = false;
      v.lookInit = false;

      // ---- deslot (04 §9.4) ----
      if (v.dOn && target && a.mode !== 'overhead') {
        const t = a.time - v.dAt;
        const T = v.dT;
        if (t < 0 || t >= Math.max(T, DESLOT_CAM.HOLD + 0.2) + 0.05 || (st.mode !== 'DESLOTTED' && t > DESLOT_CAM.HOLD)) {
          v.dOn = false;
        } else {
          const D = DESLOT_CAM;
          chasePos.copy(camera.position);
          chaseQuat.copy(camera.quaternion);
          const kl = 1 - Math.exp(-t / D.LOOK_TAU);
          look.set(v.l0x + (target.x - v.l0x) * kl, v.l0y + (target.y - v.l0y) * kl, v.l0z + (target.z - v.l0z) * kl);
          const back = Math.max(D.HOLD + 0.1, T - D.RETURN);
          const w = 1 - smooth(back, Math.max(back + 0.1, T - D.END), t);
          if (a.nViews > 1) {
            // Versus: the chase pose at the re-slot point, looking half-way toward the tumbling car.
            pos.copy(chasePos);
            lookQuat(pos, look, cineQuat);
            quat.slerpQuaternions(chaseQuat, cineQuat, 0.5 * w * smooth(0, D.HOLD, t));
            apply(vo, camera, camera.fov, rot, null);
          } else {
            const next = car.obj.peekTumble ? car.obj.peekTumble(D.AHEAD, ahead) : null;
            deslotPosition(v, t, target, a.dt, next);
            lookQuat(pos, look, cineQuat);
            // FOV from distance (R2-RENDER-02): a frame FRAME (portrait) … FRAME_WIDE (landscape) m wide, never wider
            // than the 04 zoom.
            const aspect = camera.aspect > 0 ? camera.aspect : 1;
            const dist = Math.max(1, pos.distanceTo(target));
            const frameV = Math.max(D.FRAME_MIN, mix(D.FRAME, D.FRAME_WIDE, clamp(aspect - 1, 0, 1)) / aspect);
            const fovZoom = camera.fov - D.ZOOM;
            const fovDist = clamp(2 * Math.atan(frameV / 2 / dist) / DEG, D.FOV_MIN, Math.max(D.FOV_MIN, fovZoom));
            // The zoom eases twice as fast as the position (the car is flying away from the camera).
            const kf = t <= D.HOLD ? 0 : 1 - Math.exp(-(t - D.HOLD) / (0.5 * D.TAU));
            const fovCine = v.fov0 + (fovDist - v.fov0) * kf;
            pos.lerpVectors(chasePos, pos, w);
            quat.slerpQuaternions(chaseQuat, cineQuat, w); // (never pass `quat` itself as the second argument: it is overwritten first)
            apply(vo, camera, camera.fov + (fovCine - camera.fov) * w, rot, w > 0.5 ? look : null);
          }
          v.active = 'deslot';
          return v.active;
        }
      }

      // ---- intro fly-in (04 §9.5) ----
      if (intro.ok && a.nViews === 1 && !v.introSkip && a.mode !== 'overhead') {
        let u = 1;
        if (v.introClock >= 0) {
          v.introClock += Math.min(a.realDt === undefined ? a.dt : a.realDt, 1 / 30);
          u = v.introClock / v.introDur;
          if (u >= 1) v.introClock = -1;
        } else if (a.autoIntro && (a.state === 'GRID' || a.state === 'COUNTDOWN')) {
          u = (a.time - INTRO.START) / INTRO.COUNTDOWN;
        }
        if (u < 1) {
          u = clamp(u, 0, 1);
          const e = u * u * u * (u * (6 * u - 15) + 10);
          chasePos.copy(camera.position);
          chaseQuat.copy(camera.quaternion);
          k2[0] = chasePos.x; k2[1] = chasePos.y; k2[2] = chasePos.z;
          tmp.set(0, 0, -1).applyQuaternion(chaseQuat);
          l2[0] = chasePos.x + tmp.x * 30; l2[1] = chasePos.y + tmp.y * 30; l2[2] = chasePos.z + tmp.z * 30;
          spline(intro.k0, intro.k1, k2, e, a3);
          pos.set(a3[0], a3[1], a3[2]);
          spline(intro.l0, intro.l1, l2, e, a3);
          look.set(a3[0], a3[1], a3[2]);
          lookQuat(pos, look, quat);
          quat.slerpQuaternions(quat, chaseQuat, smooth(0.6, 1, e));
          apply(vo, camera, INTRO.FOV + (camera.fov - INTRO.FOV) * smooth(0.25, 1, e), rot, target);
          vo.tiltGain = (vo.tiltGain === undefined ? 1 : vo.tiltGain) * (0.35 + 0.65 * e);
          v.active = 'intro';
          return v.active;
        }
      }
      return v.active;
    },
  };
}
