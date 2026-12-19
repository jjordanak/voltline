// Voltline render — the per-view road uniforms (04 §4.4 layers 9–12): the cars the road shader lights and shades,
// the halo of the view's car, the armed-lane chevrons and the brake marker. Split out of renderer.js (size rule).
// Allocation-free: the renderer passes one reused argument object.

import { ROAD_MAX_CARS } from './shaders/road.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Write the road shader's per-car and view uniforms for one view.
 * @param {object} u the track view's uniforms (`uCarA`, `uCarB`, `uCarCol`, `uHalo`, `uHaloCar`, `uViewCol`, `uArm`,
 *   `uBrakeMark`)
 * @param {object|null} vc the view's car record (null: no car)
 * @param {object} w `{ cars, order (Int32Array), track, hudOn, curTime, time, brakeMark: {s, d, on} }`; a car record
 *   is `{ index, st, vTop, boostEnv, color, isGhost, viewFade, deniedAt }`
 * @returns {void}
 */
export function writeRoadUniforms(u, vc, w) {
  const { cars, order, track, hudOn, brakeMark } = w;
  const L = track.L;
  // Nearest cars first, so the low tier's 3-entry loop sees the ones that matter to this view.
  let n = 0;
  for (let k = 0; k < cars.length; k++) if (!cars[k].st.missing && n < ROAD_MAX_CARS) order[n++] = cars[k].index;
  if (vc) {
    for (let i = 1; i < n; i++) {
      const ci = order[i];
      const di = Math.abs(((cars[ci].st.s - vc.st.s + 1.5 * L) % L) - 0.5 * L);
      let j = i - 1;
      while (j >= 0 && Math.abs(((cars[order[j]].st.s - vc.st.s + 1.5 * L) % L) - 0.5 * L) > di) { order[j + 1] = order[j]; j--; }
      order[j + 1] = ci;
    }
  }
  let viewSlot = -1;
  for (let i = 0; i < ROAD_MAX_CARS; i++) {
    if (i >= n) { u.uCarA.value[i].w = 0; continue; }
    const c = cars[order[i]];
    const st = c.st;
    const slotted = st.mode !== 'DESLOTTED' && !st.removed && !(st.mode === 'ELIMINATED' && st.v < 0.5);
    u.uCarA.value[i].set(st.s, st.d, st.phi * DEG, slotted ? 1 : 0);
    // A hologram (ghost, intangible, faded in the camera's near field) casts no shadow and only a faint glow.
    u.uCarB.value[i].set(clamp(st.v / c.vTop, 0, 1.5), st.brakeLvl, c.boostEnv, c.isGhost || st.ghost || c.viewFade ? 1 : 0);
    u.uCarCol.value[i].copy(c.color);
    if (c === vc) viewSlot = i;
  }
  if (vc) {
    const st = vc.st;
    const racing = st.mode === 'RACING' || st.mode === 'FINISHED';
    u.uHalo.value.set(st.rho, st.stab, st.edge, st.over);
    u.uHaloCar.value.set(st.s, st.d, hudOn && racing && w.curTime >= 0 && !vc.isGhost ? 1 : 0, viewSlot);
    u.uViewCol.value.copy(vc.color);
    let arm = 0;
    const lc = st.lc;
    const denied = w.time - vc.deniedAt < 0.35;
    if (hudOn && lc && (lc.state === 'ARMED' || denied) && lc.dir) {
      const target = clamp(st.lane + lc.dir, 0, track.lanes - 1);
      let best = null;
      let bestD = Infinity;
      for (let k = 0; k < track.zones.length; k++) {
        const z = track.zones[k];
        const inside = st.s >= z.s0 && st.s <= z.s1;
        const ahead = inside ? 0 : ((z.s0 - st.s) % L + L) % L;
        if (ahead < bestD) { bestD = ahead; best = z; }
      }
      if (best && target !== st.lane) {
        u.uArm.value.set(((track.lanes - 1) / 2 - target) * 3, best.s0, best.s1 - 18, denied ? 2 : 1);
        arm = 1;
      }
    }
    if (!arm) u.uArm.value.w = 0;
  } else {
    u.uHaloCar.value.set(0, 0, 0, -1);
    u.uArm.value.w = 0;
  }
  u.uBrakeMark.value.set(brakeMark.s, brakeMark.d, hudOn ? brakeMark.on : 0, 0);
}
