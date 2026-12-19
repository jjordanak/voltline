// Voltline render — the deslot tumble (04 §8.6): a small rigid body integrated at fixed 1/120 s steps from the
// deslot tick, so the flight is identical at any frame rate and reproducible for a screenshot.
// Pure: no Three.js, no DOM. Coordinates are Three world space (Y up, 04 §1.2).
//
// Deviation from 04 §8.6 (final round, R2-RENDER-02): with a `floor` (createDeckFloor), the car collides with the
// track deck it is over — the banked road surface, the barrier tops — and with the venue ground only once it has
// left the deck. 04's rule (the launch point's road plane for 0.25 s, then `groundY`) let a car that had not yet
// cleared the deck fall through it: on T6 it ended 1.9 m inside the plinth, on T8's 20° bank 0.9 m under the raised
// outer half of the road, where no camera could see it.

const STEP = 1 / 120;
const GRAVITY = 22; // deliberately heavy: toys fall fast
const DRAG = 0.4;
const RESTITUTION = 0.35;
const BOUNCE_KEEP = 0.6;
const SLIDE_DECEL = 12;
// With a deck floor: an impact slower than this is a sliding contact (no bounce counted, CONTACT_DECEL friction), so
// grazing the raised half of a bank does not use up the three bounces and stop the car dead on the road.
const BOUNCE_MIN = 1.5;
const CONTACT_DECEL = 6;

/**
 * @typedef {object} TumbleInit
 * @property {number[]} pos start of the car centre `[x, y, z]` (04: the event position + 0.3 m)
 * @property {number[]} quat start orientation `[x, y, z, w]` (the car's pose)
 * @property {number} heading road heading θ at the deslot (radians, CCW from +x in the sim's plan view)
 * @property {number} v speed at the deslot, m/s
 * @property {number} vFrac v / top speed, 0 … 1
 * @property {number} side +1 when the outside of the corner is to the left, −1 to the right
 * @property {number} groundY venue ground height under the track
 * @property {number} [roadY] road height at the launch point (default: `pos[1]`)
 * @property {(x: number, y: number, z: number) => number} [floor] collision floor under the car centre at (x, z)
 *   for a centre at height y (`createDeckFloor`); without it, 04 §8.6's launch plane / ground rule
 * @property {number} r1 uniform draw in [0, 1) from `mulberry32(hash32(raceSeed, carIndex, deslotCount))`
 * @property {number} r2 second draw
 */

/**
 * @typedef {object} TumbleState
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} qx
 * @property {number} qy
 * @property {number} qz
 * @property {number} qw
 * @property {number} bounces bounces so far
 * @property {boolean} atRest true once it has slid to a stop
 */

/**
 * Create a tumble.
 * @param {TumbleInit} init
 * @returns {{advance: (t: number, onBounce?: (strength: number, time: number) => void) => TumbleState, init: TumbleInit}}
 *   `advance(t)` returns the pose `t` seconds after the deslot tick (a pure function of `t`; going back in time
 *   replays from the start). `onBounce(strength 0 … 1, time)` fires once per bounce with impact speed > 2 m/s.
 */
export function createTumble(init) {
  const side = init.side >= 0 ? 1 : -1;
  const vFrac = Math.min(1, Math.max(0, init.vFrac || 0));
  const ch = Math.cos(init.heading);
  const sh = Math.sin(init.heading);
  const F = [ch, 0, -sh]; // forward
  const L = [-sh, 0, -ch]; // left
  const lat = side * (4 + 6 * vFrac);
  const roadY = init.roadY === undefined ? init.pos[1] : init.roadY;
  const s = { p: [0, 0, 0], v: [0, 0, 0], q: [0, 0, 0, 1], w: [0, 0, 0], bounces: 0, rest: false };
  const prev = { p: [0, 0, 0], q: [0, 0, 0, 1] };
  let step = 0; // number of steps integrated: `s` is the state at step·STEP, `prev` one step earlier
  let firedTo = 0; // bounce callbacks have fired for steps ≤ this
  const out = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, bounces: 0, atRest: false };

  const reset = () => {
    s.p[0] = init.pos[0]; s.p[1] = init.pos[1]; s.p[2] = init.pos[2];
    s.v[0] = F[0] * 0.75 * init.v + L[0] * lat;
    s.v[1] = 5 + 5 * vFrac;
    s.v[2] = F[2] * 0.75 * init.v + L[2] * lat;
    s.q[0] = init.quat[0]; s.q[1] = init.quat[1]; s.q[2] = init.quat[2]; s.q[3] = init.quat[3];
    // Body axes: roll about X, yaw about Y, pitch about Z.
    s.w[0] = -side * (6 + 6 * vFrac);
    s.w[1] = side * (2 + 3 * init.r1);
    s.w[2] = (init.r2 - 0.5) * 4;
    s.bounces = 0;
    s.rest = false;
    step = 0;
    prev.p[0] = s.p[0]; prev.p[1] = s.p[1]; prev.p[2] = s.p[2];
    prev.q[0] = s.q[0]; prev.q[1] = s.q[1]; prev.q[2] = s.q[2]; prev.q[3] = s.q[3];
  };

  const spin = (dt) => {
    const wx = s.w[0];
    const wy = s.w[1];
    const wz = s.w[2];
    const len = Math.sqrt(wx * wx + wy * wy + wz * wz);
    if (len < 1e-6) return;
    const half = len * dt / 2;
    const k = Math.sin(half) / len;
    const dx = wx * k;
    const dy = wy * k;
    const dz = wz * k;
    const dw = Math.cos(half);
    const [qx, qy, qz, qw] = s.q;
    // q ← q ⊗ dq (the angular velocity is in body axes)
    s.q[0] = qw * dx + qx * dw + qy * dz - qz * dy;
    s.q[1] = qw * dy - qx * dz + qy * dw + qz * dx;
    s.q[2] = qw * dz + qx * dy - qy * dx + qz * dw;
    s.q[3] = qw * dw - qx * dx - qy * dy - qz * dz;
    const n = Math.sqrt(s.q[0] * s.q[0] + s.q[1] * s.q[1] + s.q[2] * s.q[2] + s.q[3] * s.q[3]);
    s.q[0] /= n; s.q[1] /= n; s.q[2] /= n; s.q[3] /= n;
  };

  const integrate = (onBounce) => {
    prev.p[0] = s.p[0]; prev.p[1] = s.p[1]; prev.p[2] = s.p[2];
    prev.q[0] = s.q[0]; prev.q[1] = s.q[1]; prev.q[2] = s.q[2]; prev.q[3] = s.q[3];
    step++;
    const t = step * STEP;
    if (s.rest) return;
    const plane = (init.floor ? init.floor(s.p[0], s.p[1], s.p[2]) : t <= 0.25 ? Math.max(init.groundY, roadY) : init.groundY) + 0.5;
    if (s.bounces >= 3 && s.p[1] <= plane + 0.02) {
      // Sliding to rest on the floor (it falls again if it slides off a deck edge: see below).
      const sp = Math.sqrt(s.v[0] * s.v[0] + s.v[2] * s.v[2]);
      const ns = Math.max(0, sp - SLIDE_DECEL * STEP);
      const k = sp > 1e-6 ? ns / sp : 0;
      s.v[0] *= k; s.v[2] *= k; s.v[1] = 0;
      s.p[0] += s.v[0] * STEP; s.p[2] += s.v[2] * STEP; s.p[1] = plane;
      const damp = Math.max(0, 1 - 8 * STEP);
      s.w[0] *= damp; s.w[1] *= damp; s.w[2] *= damp;
      spin(STEP);
      if (ns <= 0) s.rest = true;
      return;
    }
    s.v[1] -= GRAVITY * STEP;
    const drag = 1 - DRAG * STEP;
    s.v[0] *= drag; s.v[1] *= drag; s.v[2] *= drag;
    s.p[0] += s.v[0] * STEP; s.p[1] += s.v[1] * STEP; s.p[2] += s.v[2] * STEP;
    spin(STEP);
    if (s.p[1] < plane && (s.v[1] < 0 || init.floor)) {
      const impact = -s.v[1];
      if (impact > (init.floor ? BOUNCE_MIN : 0)) {
        s.v[1] = impact * RESTITUTION;
        s.v[0] *= BOUNCE_KEEP; s.v[2] *= BOUNCE_KEEP;
        s.w[0] *= BOUNCE_KEEP; s.w[1] *= BOUNCE_KEEP; s.w[2] *= BOUNCE_KEEP;
        s.bounces++;
        if (impact > 2 && onBounce && step > firedTo) onBounce(Math.min(1, impact / 12), t);
      } else {
        // Deck floor only: a sliding contact, or a floor that steps up under the car (the raised half of a bank, a
        // barrier top) lifting it.
        s.v[1] = Math.max(0, s.v[1]);
        const sp = Math.sqrt(s.v[0] * s.v[0] + s.v[2] * s.v[2]);
        const k = sp > 1e-6 ? Math.max(0, sp - CONTACT_DECEL * STEP) / sp : 0;
        s.v[0] *= k; s.v[2] *= k;
      }
      s.p[1] = plane;
    }
  };

  reset();

  const advance = (time, onBounce) => {
    const t = Math.max(0, time);
    const target = Math.floor(t / STEP) + 1; // integrate one step past t, then interpolate back
    if (target < step) reset();
    while (step < target) integrate(onBounce);
    if (step > firedTo) firedTo = step;
    const f = Math.min(1, Math.max(0, t / STEP - (step - 1)));
    out.x = prev.p[0] + (s.p[0] - prev.p[0]) * f;
    out.y = prev.p[1] + (s.p[1] - prev.p[1]) * f;
    out.z = prev.p[2] + (s.p[2] - prev.p[2]) * f;
    // nlerp (the step rotation is small)
    const dot = prev.q[0] * s.q[0] + prev.q[1] * s.q[1] + prev.q[2] * s.q[2] + prev.q[3] * s.q[3];
    const sg = dot < 0 ? -1 : 1;
    let qx = prev.q[0] + (sg * s.q[0] - prev.q[0]) * f;
    let qy = prev.q[1] + (sg * s.q[1] - prev.q[1]) * f;
    let qz = prev.q[2] + (sg * s.q[2] - prev.q[2]) * f;
    let qw = prev.q[3] + (sg * s.q[3] - prev.q[3]) * f;
    const n = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1;
    qx /= n; qy /= n; qz /= n; qw /= n;
    out.qx = qx; out.qy = qy; out.qz = qz; out.qw = qw;
    out.bounces = s.bounces;
    out.atRest = s.rest;
    return out;
  };

  return { advance, init };
}

/**
 * Scale of the tumbling car on the timeline of 04 §8.6: 1 until `T − 0.55`, 0 from `T − 0.40`.
 * @param {number} t seconds since the deslot tick
 * @param {number} T rules.deslotTime
 * @returns {number} 0 … 1
 */
export function tumbleScale(t, T) {
  const start = Math.max(0.25, T - 0.55); // minimum tumble display 0.25 s
  const u = Math.min(1, Math.max(0, (t - start) / 0.15));
  return 1 - u * u * (3 - 2 * u);
}

/** Deck floor (final round): barrier height on the deck edges, a deck surface up to this far above the car centre
 * still counts as under it (the raised half of a bank), and the radius of the plan search around a query. */
export const DECK_FLOOR = Object.freeze({ BARRIER: 0.55, ABOVE: 0.25, RADIUS: 40 });

/**
 * The collision floor of a tumbling car over a track (pure, allocation-free per query): the highest deck surface
 * under (x, z) that is not above the car — the banked road surface across the deck, the barrier top on its edges —
 * or the venue ground where no deck is under it (beside the deck, or under a raised one). Overlapping decks
 * (crossovers, the helix) each count. Track samples near the query are gathered once per `RADIUS / 2` m of travel.
 * @param {{N:number, ds:number, x:ArrayLike<number>, y:ArrayLike<number>, z:ArrayLike<number>,
 *   heading:ArrayLike<number>, tanBank:ArrayLike<number>}} track compiled Track (sim plan x, y; height z)
 * @param {{WR:number, WB:number, groundY:number}} dims from `trackDims`
 * @returns {(x: number, y: number, z: number) => number} floor height (Three Y) at Three-space (x, z) for a car
 *   centre at height y
 */
export function createDeckFloor(track, dims) {
  const F = DECK_FLOOR;
  const N = track.N;
  const idx = new Int32Array(N);
  let n = 0;
  let gx = NaN;
  let gz = NaN;
  const reach = F.RADIUS + dims.WB;
  const gather = (x, z) => {
    n = 0; gx = x; gz = z;
    for (let i = 0; i < N; i++) {
      const dx = track.x[i] - x;
      const dy = track.y[i] + z;
      if (dx * dx + dy * dy < reach * reach) idx[n++] = i;
    }
  };
  const halfStep = 0.75 * track.ds;
  return (x, y, z) => {
    if (!(Math.abs(x - gx) < F.RADIUS / 2 && Math.abs(z - gz) < F.RADIUS / 2)) gather(x, z);
    let best = dims.groundY;
    for (let k = 0; k < n; k++) {
      const i = idx[k];
      const dx = x - track.x[i];
      const dy = -z - track.y[i];
      const h = track.heading[i];
      const c = Math.cos(h);
      const sn = Math.sin(h);
      const d = -dx * sn + dy * c;
      const ad = Math.abs(d);
      if (ad > dims.WB + 0.3) continue;
      // The cross-sections fan out on the outside of a bend: accept a little more along the track there.
      if (Math.abs(dx * c + dy * sn) > halfStep + 0.15 * ad) continue;
      const surf = track.z[i] - Math.max(-dims.WB, Math.min(dims.WB, d)) * track.tanBank[i];
      const top = surf + (ad > dims.WR - 0.2 ? F.BARRIER : 0);
      if (top > best && top <= y + F.ABOVE) best = top;
    }
    return best;
  };
}
