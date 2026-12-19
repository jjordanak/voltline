// Voltline render — what happens between a deslot and the end of the re-slot ghost (04 §8.6, §5.8): the tumbling
// car shrinks away in a puff, a beam stands at the re-slot point, the hologram descends in it, touches down on
// `reslot`, and flashes back to solid on `ghostEnd`. The core starts and ends the tumble itself; this module only
// reads the car objects' public API. Three.js is injected.

import { BEAM_VERT, BEAM_FRAG } from './shaders.js';
import { newFrame } from './carframe.js';

const MAX_CARS = 8;
/** Height of the rigid-body centre above the road in tumble mode (cars.js `TUMBLE_CENTRE_Y`). */
const CENTRE_Y = 0.45;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (u) => { const t = clamp(u, 0, 1); return t * t * (3 - 2 * t); };

/** Timeline constants of 04 §8.6 (seconds, metres). */
export const RESLOT = Object.freeze({
  SHRINK_BEFORE: 0.55, BEAM_BEFORE: 0.40, LAND_BEFORE: 0.10, BEAM_IN: 0.08, BEAM_OUT: 0.15, BEAM_R: 1.3, BEAM_H: 16,
  DROP_FROM: 3.0, HOVER: 0.6, TOUCHDOWN: 0.10, MIN_TUMBLE: 0.25, POP_S: 0.15, POP_SCALE: 1.06,
});

/**
 * Phase of the deslot timeline at `t` seconds after the deslot tick.
 * @param {number} t seconds since the deslot
 * @param {number} T rules.deslotTime
 * @param {object} [out] record to fill (a new one is made if omitted)
 * @returns {{phase: 'tumble'|'shrink'|'beam', scale: number, height: number, beam: number}} `scale` of the tumbling
 *   car, `height` of the hologram above the road in the beam, `beam` radius factor 0 … 1
 */
export function deslotPhase(t, T, out = { phase: 'tumble', scale: 1, height: RESLOT.DROP_FROM, beam: 0 }) {
  const shrinkAt = Math.max(RESLOT.MIN_TUMBLE, T - RESLOT.SHRINK_BEFORE);
  const beamAt = Math.max(shrinkAt + 0.15, T - RESLOT.BEAM_BEFORE);
  if (t < shrinkAt) {
    out.phase = 'tumble'; out.scale = 1; out.height = RESLOT.DROP_FROM; out.beam = 0;
  } else if (t < beamAt) {
    out.phase = 'shrink'; out.scale = 1 - smooth((t - shrinkAt) / 0.15); out.height = RESLOT.DROP_FROM; out.beam = 0;
  } else {
    const landAt = Math.max(beamAt + 0.05, T - RESLOT.LAND_BEFORE);
    const u = clamp((t - beamAt) / (landAt - beamAt), 0, 1);
    out.phase = 'beam';
    out.scale = 0;
    out.height = RESLOT.HOVER + (RESLOT.DROP_FROM - RESLOT.HOVER) * (1 - u) * (1 - u); // ease-out
    out.beam = clamp((t - beamAt) / RESLOT.BEAM_IN, 0, 1);
    // Blocked re-slot (01 §3.6): hover and pulse at 3 Hz until the event arrives.
    if (t > T) out.beam *= 0.7 + 0.3 * Math.sin(t * Math.PI * 6);
  }
  return out;
}

/**
 * Create the re-slot sequencer and its beam mesh.
 * @param {object} THREE the Three.js module
 * @param {object} shared the renderer's shared uniform objects
 * @returns {object} `{ beams, load, reset, onDeslot, onReslot, onGhostEnd, update, flush, dispose }`
 */
export function createReslot(THREE, shared) {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
  geo.translate(0, 0.5, 0);
  const material = new THREE.ShaderMaterial({
    name: 'M_CONE(beam)', vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: { ...shared },
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const beams = new THREE.InstancedMesh(geo, material, MAX_CARS);
  beams.name = 'fx-beams';
  beams.frustumCulled = false;
  beams.renderOrder = 9;
  beams.visible = false;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const mat4 = new THREE.Matrix4();
  const colTmp = new THREE.Color();
  for (let i = 0; i < MAX_CARS; i++) { beams.setMatrixAt(i, zero); beams.setColorAt(i, colTmp.setRGB(0, 0, 0)); }

  const fr = newFrame();
  const c3 = [0, 0, 0];
  const ph = { phase: 'tumble', scale: 1, height: 3, beam: 0 };
  const holoArg = { gain: 1 };
  const elimArg = { color: '#FF2030', gain: 1 };
  let frames = null;
  let hooks = null;
  let live = 0;
  let dirty = false;
  const shown = new Uint8Array(MAX_CARS);

  const setBeam = (ci, x, y, z, radius, gain, color) => {
    shown[ci] = 1;
    mat4.set(radius, 0, 0, x, 0, RESLOT.BEAM_H, 0, y, 0, 0, radius, z, 0, 0, 0, 1);
    beams.setMatrixAt(ci, mat4);
    beams.setColorAt(ci, colTmp.setRGB(color.r * 2 * gain, color.g * 2 * gain, color.b * 2 * gain));
    dirty = true;
    live++;
  };

  return {
    beams,

    /**
     * Bind to a race.
     * @param {object} carFrames from `createCarFrames(track)`
     * @param {object} h callbacks: `{ puff(cf,x,y,z,at), bounce(cf,x,y,z,strength,at,n), touchdown(cf,at), trauma(cf, amount) }`
     * @returns {void}
     */
    load(carFrames, h) {
      frames = carFrames;
      hooks = h;
      for (let i = 0; i < MAX_CARS; i++) beams.setMatrixAt(i, zero);
      shown.fill(0);
      beams.instanceMatrix.needsUpdate = true;
      beams.visible = false;
    },

    /**
     * Clear a car's timeline state (load, rewind).
     * @param {object} cf fx record
     * @returns {void}
     */
    reset(cf) {
      cf.deslotAt = -1; cf.reslotAt = -1e9; cf.ghostEndAt = -1e9; cf.puffDone = false; cf.holoOn = false;
      cf.bounces = 0; cf.tumY = 0; cf.tumVy = 0; cf.tumVyPrev = 0; cf.tumT = -1; cf.popOn = false; cf.elimAt = -1;
      cf.elimDone = false; cf.deslotT = 1.8;
    },

    /**
     * `deslot` event.
     * @param {object} cf fx record
     * @param {number} at event time
     * @param {number} T rules.deslotTime
     * @returns {void}
     */
    onDeslot(cf, at, T) {
      cf.deslotAt = at;
      cf.deslotT = T;
      cf.puffDone = false;
      cf.bounces = 0;
      cf.tumT = -1;
      cf.tumVy = 0;
      cf.tumVyPrev = 0;
      cf.reslotAt = -1e9;
    },

    /**
     * `reslot` event.
     * @param {object} cf fx record
     * @param {number} at event time
     * @returns {void}
     */
    onReslot(cf, at) {
      cf.reslotAt = at;
      cf.deslotAt = -1;
      cf.holoOn = false; // from here the core's own ghost tracking owns the hologram
    },

    /**
     * `ghostEnd` event: the flash and the 1.06 → 1.0 pop of 04 §5.8.
     * @param {object} cf fx record
     * @param {number} at event time
     * @returns {void}
     */
    onGhostEnd(cf, at) {
      cf.ghostEndAt = at;
      cf.popOn = true;
    },

    /** Start of a frame: no beam is live yet. */
    begin() {
      live = 0;
    },

    /**
     * Advance one car's timeline. Call after the core has posed the cars.
     * @param {object} cf fx record
     * @param {number} time render time
     * @returns {void}
     */
    update(cf, time) {
      const c = cf.c;
      const obj = c.obj;
      const st = c.st;
      const ci = cf.index;
      if (st.missing || ci >= MAX_CARS) return;
      let beamR = 0;
      let beamGain = 1;
      let haveFrame = false;

      if (cf.deslotAt >= 0 && st.mode === 'DESLOTTED') {
        const t = time - cf.deslotAt;
        deslotPhase(t, cf.deslotT, ph);
        if (obj.tumbling && obj.updateTumble) {
          // Bounces: the core already advanced the tumble to `t`; asking again only reads the state.
          const s = obj.updateTumble(t);
          if (s) {
            const dtT = cf.tumT >= 0 ? t - cf.tumT : 0;
            if (dtT > 0) cf.tumVy = (s.y - cf.tumY) / dtT;
            if (s.bounces > cf.bounces && ph.phase === 'tumble') {
              // Speed of the fall just before the hit: the last interval's mean plus half an interval of gravity.
              const impact = cf.tumVyPrev < 0 ? -cf.tumVyPrev + 11 * dtT : 0;
              if (impact > 2) {
                const strength = clamp(impact / 12, 0, 1);
                hooks.bounce(cf, s.x, s.y - CENTRE_Y, s.z, strength, time, s.bounces);
                hooks.trauma(cf, 0.3 * strength);
              }
            }
            cf.bounces = s.bounces;
            cf.tumVyPrev = cf.tumVy;
            cf.tumY = s.y;
            cf.tumT = t;
          }
          if (ph.phase !== 'beam') {
            if (ph.scale < 1 && obj.body && obj.setBodyScale) {
              obj.body.position.set(0, -CENTRE_Y * ph.scale, 0);
              obj.setBodyScale(Math.max(ph.scale, 0.001));
            }
            if (ph.phase === 'shrink' && !cf.puffDone) {
              cf.puffDone = true;
              hooks.puff(cf, obj.root.position.x, obj.root.position.y, obj.root.position.z, time);
            }
          } else {
            // The hologram descends in the beam at the re-slot pose.
            frames.at(st, 0, fr);
            haveFrame = true;
            if (!cf.puffDone) { cf.puffDone = true; hooks.puff(cf, obj.root.position.x, obj.root.position.y, obj.root.position.z, time); }
            if (!cf.holoOn && obj.setGhost) { obj.setGhost(true); cf.holoOn = true; }
            frames.point(fr, 0, 0, CENTRE_Y + ph.height, c3);
            obj.root.position.set(c3[0], c3[1], c3[2]);
            obj.root.rotation.set(Math.atan2(fr.ly, Math.hypot(fr.lx, fr.lz)), Math.atan2(-fr.fz, fr.fx), Math.asin(clamp(fr.fy, -1, 1)));
            if (obj.body && obj.setBodyScale) {
              obj.body.position.set(0, -CENTRE_Y, 0);
              obj.setBodyScale(1);
            }
          }
        }
        if (ph.phase === 'beam') {
          beamR = RESLOT.BEAM_R * ph.beam;
          if (!haveFrame) { frames.at(st, 0, fr); haveFrame = true; }
        }
      } else if (cf.deslotAt >= 0) {
        // Left DESLOTTED without a `reslot` event reaching us.
        cf.deslotAt = -1;
      }
      if (cf.holoOn && st.mode !== 'DESLOTTED') {
        // (The near-camera fade is a separate layer of the car: ending the ghost does not unfade it.)
        if (!st.ghost && obj.setGhost) obj.setGhost(false);
        cf.holoOn = false;
      }

      // Touchdown: the last 0.6 m in 100 ms, the beam closes in 150 ms.
      const since = time - cf.reslotAt;
      if (since >= 0 && since < RESLOT.BEAM_OUT && st.mode !== 'DESLOTTED') {
        frames.at(st, 0, fr);
        haveFrame = true;
        beamR = RESLOT.BEAM_R * (1 - since / RESLOT.BEAM_OUT);
        beamGain = 1.5;
        if (since < RESLOT.TOUCHDOWN && !obj.tumbling) {
          const h = RESLOT.HOVER * (1 - since / RESLOT.TOUCHDOWN) * (1 - since / RESLOT.TOUCHDOWN);
          obj.root.position.x += fr.ux * h; obj.root.position.y += fr.uy * h; obj.root.position.z += fr.uz * h;
        }
      }

      // ghostEnd: 150 ms hologram flash over the solid car, body scale 1.06 → 1.0.
      if (cf.popOn) {
        const u = (time - cf.ghostEndAt) / RESLOT.POP_S;
        const holo = obj.holo;
        if (u >= 0 && u < 1 && !st.ghost && st.mode !== 'DESLOTTED') {
          if (obj.setHoloFlash) obj.setHoloFlash(3 * (1 - u));
          else if (holo) { holo.visible = true; if (obj.setHolo) { holoArg.gain = 3 * (1 - u); obj.setHolo(holoArg); } }
          if (obj.setBodyScale) obj.setBodyScale(1 + (RESLOT.POP_SCALE - 1) * (1 - u));
        } else {
          cf.popOn = false;
          if (obj.setHoloFlash) {
            obj.setHoloFlash(0);
          } else {
            if (obj.setHolo) { holoArg.gain = 1; obj.setHolo(holoArg); }
            if (holo && !st.ghost && st.mode !== 'DESLOTTED' && !c.isGhost) holo.visible = false;
          }
          if (obj.setBodyScale && !obj.tumbling) obj.setBodyScale(1);
        }
      }

      // Elimination (04 §8.8): a red hologram from 0.5 s to 2 s after the event.
      if (cf.elimAt >= 0 && !cf.elimDone && time - cf.elimAt >= 0.5) {
        cf.elimDone = true;
        if (obj.setGhost && !c.isGhost) obj.setGhost(true, elimArg);
      }

      if (beamR > 0.001 && haveFrame) {
        frames.point(fr, 0, 0, 0, c3);
        setBeam(ci, c3[0], c3[1], c3[2], beamR, beamGain, c.color);
      } else if (shown[ci]) {
        shown[ci] = 0;
        beams.setMatrixAt(ci, zero);
        dirty = true;
      }
    },

    /** End of a frame: upload instance data, set visibility. */
    flush() {
      if (dirty) {
        beams.instanceMatrix.needsUpdate = true;
        if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
        dirty = false;
      }
      beams.visible = live > 0;
    },

    /** Free the geometry and the material. */
    dispose() {
      geo.dispose();
      material.dispose();
      beams.dispose();
    },
  };
}
