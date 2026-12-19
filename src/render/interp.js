// Voltline render — interpolation of one car's state between two sim snapshots (04 §1.5). Pure; no Three.js.
// The renderer calls it for every car every frame; tests call it directly.

/** Snapshot fields that are interpolated linearly between `prev` and `cur`. */
export const LERPED = Object.freeze(['p', 'd', 'v', 'phi', 'aLong', 'rho', 'edge', 'over', 'stab', 'load', 'draft', 'cu', 'brakeLvl', 'motor']);

/**
 * Interpolate one car into the renderer's per-car state. A car whose `warp` counter changed between the two
 * snapshots teleported (Rush re-placement, a Time Attack ghost restarting at the line): it is drawn where it is
 * now, never between the two places.
 * @param {object} st the renderer's car state (written: every LERPED field, `s`, `boosting`, `mode`, `ghost`,
 *   `removed`, `lane`, `lc`, `lcSlope`, `missing`)
 * @param {object|null} a the car in the previous snapshot (null / another car = use `b`)
 * @param {object} b the car in the current snapshot
 * @param {number} alpha interpolation factor in [0, 1]
 * @param {number} L track length
 * @returns {boolean} true when the car warped between the two snapshots
 */
export function interpolateCar(st, a, b, alpha, L) {
  let from = a && a.id === b.id ? a : b;
  const warped = from !== b && (from.warp || 0) !== (b.warp || 0);
  if (warped) from = b;
  st.missing = false;
  for (let i = 0; i < LERPED.length; i++) {
    const k = LERPED[i];
    st[k] = from[k] + (b[k] - from[k]) * alpha;
  }
  st.s = ((st.p % L) + L) % L;
  st.boosting = !!b.boosting;
  st.mode = b.mode;
  st.ghost = !!b.ghost;
  st.removed = !!b.removed;
  st.lane = b.lane;
  st.lc = b.lc || null;
  const sa = from.lc ? from.lc.slope || 0 : 0;
  const sb = b.lc ? b.lc.slope || 0 : 0;
  st.lcSlope = sa + (sb - sa) * alpha;
  return warped;
}
