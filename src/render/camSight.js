// Voltline render — camera sites and sight lines (04 §9.5, §9.6), split out of cameras.js (900-line rule). Pure:
// reads the compiled track and the venue's colliders only; no Three.js import, allocation-free where it runs per
// frame. cameras.js re-exports everything here, so callers import from either file.

import { poseAt, sampleAt } from '../core/track/sample.js';


/**
 * Trackside placement and framing (04 §9.6). Metres, seconds, degrees. Deviation: the low cameras stand 6 m above
 * the road, not 2.2 m — the long lens often frames the car 50–80 m away, and from 2.2 m it looked level across the
 * deck: the barrier hid the guide and its sparks and the glowing rails were a one-pixel sliver.
 */
export const TRACKSIDE = Object.freeze({
  CORNER_OUT: 6, HEIGHT: 6, STRAIGHT_MIN: 150, LOW_OUT: 8, CRANE_UP: 11, CRANE_OUT: 14, AHEAD: 80, BEHIND: 20,
  MIN_SHOT: 2.5, FRAME: 12, FOV_MIN: 12, FOV_MAX: 50, TAU: 0.10, TILT: 1.8, OVER_WALL: 1.5, AIM_LOW: 0.16,
  SIGHT_UP: 0.8, // the sight line to the car is tested against this point above its guide (mid body) …
  WHEEL_UP: 0.3, // … and this one (wheels), past the deck and the props but not the near barrier (R2-RENDER-04)
  DECK_BELOW: 2, // a site whose road is this far below the car's road …
  DECK_ABOVE: 1.5, // … must stand this far above the car's road (else it films the upper deck from below)
  BANKED: 0.15, // |tanBank| at the apex above which the corner camera stands in the infield
  MAX_DIST: 130, // a site further than this from the car does not film it (final round: T10's 205 m, 12° shot)
  SOON: 0.8, // … and a site is cut to only if it still sees the car this many seconds on (final round)
  FOV_MAX_PORTRAIT: 80, // a tall view needs a taller frame for the same width (vertical FOV, blended from aspect 1 to 0.5)
});

const wrapHalf = (x, L) => ((x % L) + 1.5 * L) % L - 0.5 * L;

/**
 * Whether a point is clear of the track deck and of the venue's prop colliders.
 * @param {object} track compiled Track
 * @param {{W:number}} dims
 * @param {Array<{x:number, z:number, r:number, y0:number, y1:number}>} colliders venue colliders (Three space)
 * @param {number} x Three world position
 * @param {number} y
 * @param {number} z
 * @param {number} sOwn station whose own stretch of track (± `skip` m) is ignored; NaN checks the whole track
 * @param {number} [skip] metres either side of `sOwn` that are ignored
 * @param {number} [dy] a deck within this height of the point blocks it
 * @returns {boolean}
 */
export function cameraSpotClear(track, dims, colliders, x, y, z, sOwn, skip = 40, dy = 8) {
  const L = track.L;
  const r2 = (dims.W + 2) * (dims.W + 2);
  for (let i = 0; i < track.N; i += 2) {
    if (sOwn === sOwn && Math.abs(wrapHalf(i * track.ds - sOwn, L)) < skip) continue;
    const dx = track.x[i] - x;
    const dz = -track.y[i] - z;
    if (dx * dx + dz * dz < r2 && Math.abs(track.z[i] - y) < dy) return false;
  }
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const dx = c.x - x;
    const dz = c.z - z;
    const r = c.r + 1.5;
    if (dx * dx + dz * dz < r * r && y > c.y0 - 1.5 && y < c.y1 + 1.5) return false;
  }
  return true;
}

/**
 * The camera position of a trackside site (pure): `out` m beyond the barrier on `side` (+1 = left of travel) of
 * station `s`, `up` m above the road, never below the top of that barrier, and high enough to look over it at a
 * car on the far lane.
 * @param {object} track compiled Track
 * @param {{WB:number}} dims
 * @param {number} s station
 * @param {number} side +1 left, −1 right
 * @param {number} out metres beyond the barrier
 * @param {number} up metres above the road
 * @param {{x:number, y:number, z:number, road:number}} spot output (Three space; `road` = road height at `s`)
 * @returns {{x:number, y:number, z:number, road:number}} `spot`
 */
export function siteSpot(track, dims, s, side, out, up, spot) {
  const T = TRACKSIDE;
  const d = side * (dims.WB + out);
  poseAt(track, s, 0, SPOT_POSE);
  const P = SPOT_POSE;
  const x = P.x + P.nx * d;
  const z = -(P.y + P.ny * d);
  // Never below the top of the barrier on this side: a banked corner lifts its outer wall above the centreline.
  const barrier = P.z - side * dims.WB * P.tanBank + 0.55;
  const wall = barrier + T.OVER_WALL;
  // And high enough to look over that barrier at a car on the far lane: across a 30° bowl the raised outer wall
  // hid the car completely from 6 m (T1). The sight line must pass 0.3 m above the barrier top.
  const dFar = -side * ((track.lanes - 1) / 2) * 3;
  const yFar = P.z - dFar * P.tanBank + T.SIGHT_UP;
  const f = out / (out + dims.WB + Math.abs(dFar));
  const over = (barrier + 0.3 - yFar * f) / (1 - f);
  spot.x = x; spot.y = Math.max(P.z + up, wall, over); spot.z = z; spot.road = P.z;
  return spot;
}
const SPOT_POSE = {};

/**
 * Trackside camera sites (04 §9.6): one on the outside of every corner at its apex (in the infield when the corner
 * is banked), one at the middle of every straight of 150 m or more (alternately low and "crane"). Every site is
 * high enough to see over its own barrier to the far lane. Sites under or on another deck, or inside a prop, are
 * discarded. With `clutter`, a corner site whose typical views are cluttered by boards or columns gets a twin
 * (`alt: true`) on the other side of the track, listed right after it: the picker takes the twin only while the
 * first site's view is blocked or cluttered (R2-RENDER-04).
 * @param {object} track compiled Track
 * @param {{W:number, WB:number}} dims from `trackDims`
 * @param {object[]} [colliders] the venue instance's `colliders`
 * @param {object[]} [clutter] support columns and barrier-cap boards as vertical cylinders (see `frameClutter`)
 * @returns {Array<{s:number, x:number, y:number, z:number, kind:'corner'|'low'|'crane', road:number, alt?:boolean}>}
 *   sorted by station (`road`: the road height at the site's station)
 */
export function buildTracksideCameras(track, dims, colliders = [], clutter = []) {
  const T = TRACKSIDE;
  const L = track.L;
  const P = {};
  const S = {};
  const sites = [];
  const spot = { x: 0, y: 0, z: 0, road: 0 };
  const place = (s, side, out, up) => siteSpot(track, dims, s, side, out, up, spot);
  const add = (s, side, out, up, kind, alt) => {
    const { x, y, z, road } = place(s, side, out, up);
    if (!cameraSpotClear(track, dims, colliders, x, y, z, s)) return false;
    const site = { s: ((s % L) + L) % L, x, y, z, kind, road };
    if (alt) site.alt = true;
    sites.push(site);
    return true;
  };
  // R2-RENDER-04: a corner camera on the outside stands behind that wall's chevron boards (and, on a raised
  // corner, among its columns); seen edge-on, a row of them filled a quarter of the long-lens frame. Whether any
  // of its typical views (a car on the middle lane 10-70 m before it, phone portrait or landscape) is cluttered.
  const cluttered = (s, side) => {
    const c = place(s, side, T.CORNER_OUT, T.HEIGHT);
    const cx = c.x;
    const cy = c.y;
    const cz = c.z;
    for (let a = 10; a <= 70; a += 10) {
      poseAt(track, s - a, 0, P);
      const dist = Math.hypot(P.x - cx, P.z + 0.6 - cy, -P.y - cz);
      for (const aspect of [390 / 844, 844 / 390]) {
        if (frameClutter(cx, cy, cz, P.x, P.z + 0.6, -P.y, tracksideFov(dist, aspect), aspect, clutter)) return true;
      }
    }
    return false;
  };
  const corners = (track.corners || []).slice().sort((a, b) => a.s0 - b.s0);
  for (const c of corners) {
    const s = c.sApex === undefined ? (c.s0 + c.s1) / 2 : c.sApex;
    const smp = sampleAt(track, s, S);
    const outside = smp.kPhys > 0 ? -1 : 1;
    // A banked corner is filmed from the infield, where the deck tilts toward the camera: from the outside the
    // lens looked at the raised outer wall's face with the cars just showing over it (T1's bowl). Outside if the
    // infield has no room.
    let side = outside;
    if (Math.abs(smp.tanBank) > T.BANKED && add(s, -outside, T.CORNER_OUT, T.HEIGHT, 'corner')) side = -outside;
    else if (!add(s, outside, T.CORNER_OUT, T.HEIGHT, 'corner')) continue;
    if (clutter.length && cluttered(s, side)) add(s, -side, T.CORNER_OUT, T.HEIGHT, 'corner', true);
  }
  let n = 0;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    const gap = corners.length === 1 ? L - (a.s1 - a.s0) : ((b.s0 - a.s1) % L + L) % L;
    if (gap < T.STRAIGHT_MIN) continue;
    const crane = n % 2 === 1;
    add(a.s1 + gap / 2, n % 4 < 2 ? 1 : -1, crane ? T.CRANE_OUT : T.LOW_OUT, crane ? T.CRANE_UP : T.HEIGHT, crane ? 'crane' : 'low');
    n++;
  }
  if (!sites.length) {
    // A track on which every site was discarded still needs one camera: a crane beside the start line.
    poseAt(track, 30, 0, P);
    const d = dims.WB + T.CRANE_OUT;
    sites.push({ s: 30, x: P.x + P.nx * d, y: P.z + T.CRANE_UP, z: -(P.y + P.ny * d), kind: 'crane', road: P.z });
  }
  sites.sort((a, b) => a.s - b.s);
  return sites;
}

/**
 * Whether the straight line between two points (Three space) clears the track's own body: the deck surface
 * (banked about the centreline), the barriers along its edges, the solid plinth under a deck at base level (down
 * to the ground) and the venue's prop colliders. Samples `SIGHT_SAMPLES` points evenly between the two ends, then
 * every `SIGHT_NEAR_STEP` m over the last `SIGHT_NEAR_M` m (a thin deck edge right beside the car fell between the
 * even samples: R2-RENDER-02). The last `skipEnd` m before `to` are not tested (the car's own road). Allocation-free.
 * @param {object} track compiled Track
 * @param {{WR:number, WB:number, baseY:number, groundY:number}} dims from `trackDims`
 * @param {Array<{x:number, z:number, r:number, y0:number, y1:number}>} colliders venue colliders
 * @param {number} ax from (the camera)
 * @param {number} ay
 * @param {number} az
 * @param {number} bx to (a point on the car)
 * @param {number} by
 * @param {number} bz
 * @param {number} [skipEnd] metres before `to` that are not tested (the car's own road; a flying car: less)
 * @param {boolean} [barrier] false: the barriers along the deck edges do not count (a wheel-height line may pass
 *   behind the near barrier; only the deck, the plinth and the props may not hide it)
 * @returns {boolean} true when nothing on the line blocks the view
 */
export function sightClear(track, dims, colliders, ax, ay, az, bx, by, bz, skipEnd = 1.5, barrier = true) {
  const len = Math.hypot(bx - ax, by - ay, bz - az);
  if (len < 2) return true;
  const uMax = 1 - skipEnd / len;
  if (uMax <= 0) return true;
  const nearU = Math.max(0, uMax - SIGHT_NEAR_M / len);
  const nNear = Math.ceil((uMax - nearU) * len / SIGHT_NEAR_STEP);
  const grid = deckGrid(track, dims);
  for (let k = 1; k <= SIGHT_SAMPLES + nNear; k++) {
    const u = k <= SIGHT_SAMPLES ? (k / (SIGHT_SAMPLES + 1)) * uMax : nearU + (uMax - nearU) * ((k - SIGHT_SAMPLES) / nNear);
    const px = ax + (bx - ax) * u;
    const py = ay + (by - ay) * u;
    const pz = az + (bz - az) * u;
    if (inAnyDeck(track, dims, grid, px, py, pz, barrier)) return false;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = c.x - px;
      const dz = c.z - pz;
      if (dx * dx + dz * dz < c.r * c.r && py > c.y0 && py < c.y1) return false;
    }
  }
  return true;
}

/** Points tested evenly along a sight line, and the barrier height assumed at the deck edge (HB_HIGH). */
export const SIGHT_SAMPLES = 12;
/** The last metres of a sight line before the car, tested every `SIGHT_NEAR_STEP` m. */
export const SIGHT_NEAR_M = 8;
export const SIGHT_NEAR_STEP = 0.5;
const TRACKSIDE_BARRIER = 0.55;

// Deck lookup grid (final round, R2-RENDER-04 / R3-SE-11): for every 8 m cell of the plan, the centreline samples
// whose cross-section can reach into it. The first version tested only the nearest centreline sample in plan, so
// where two decks overlap in plan (T10's helix, T3's crossover) a sight line through the other deck passed as clear:
// the trackside camera filmed T10's cars from under the next helix turn, and the deslot camera looked down through it.
// Built once per track (cached), so `sightClear` stays allocation-free.
const GRID_CELL = 8;
const GRIDS = new WeakMap();
function deckGrid(track, dims) {
  const cached = GRIDS.get(track);
  if (cached && cached.WB === dims.WB) return cached;
  const n = track.N;
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, track.x[i]); x1 = Math.max(x1, track.x[i]);
    y0 = Math.min(y0, track.y[i]); y1 = Math.max(y1, track.y[i]);
  }
  const reach = dims.WB + 0.3 + track.ds + GRID_CELL * 0.71;
  x0 -= reach; y0 -= reach; x1 += reach; y1 += reach;
  const nx = Math.max(1, Math.ceil((x1 - x0) / GRID_CELL));
  const ny = Math.max(1, Math.ceil((y1 - y0) / GRID_CELL));
  const lists = new Array(nx * ny);
  for (let i = 0; i < n; i++) {
    const cx0 = Math.max(0, Math.floor((track.x[i] - reach - x0) / GRID_CELL));
    const cx1 = Math.min(nx - 1, Math.floor((track.x[i] + reach - x0) / GRID_CELL));
    const cy0 = Math.max(0, Math.floor((track.y[i] - reach - y0) / GRID_CELL));
    const cy1 = Math.min(ny - 1, Math.floor((track.y[i] + reach - y0) / GRID_CELL));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const mx = x0 + (cx + 0.5) * GRID_CELL - track.x[i];
        const my = y0 + (cy + 0.5) * GRID_CELL - track.y[i];
        if (mx * mx + my * my > reach * reach) continue;
        const k = cy * nx + cx;
        (lists[k] || (lists[k] = [])).push(i);
      }
    }
  }
  const start = new Int32Array(nx * ny + 1);
  for (let k = 0; k < nx * ny; k++) start[k + 1] = start[k] + (lists[k] ? lists[k].length : 0);
  const idx = new Int32Array(start[nx * ny]);
  for (let k = 0; k < nx * ny; k++) if (lists[k]) idx.set(lists[k], start[k]);
  const grid = { WB: dims.WB, x0, y0, nx, ny, start, idx };
  GRIDS.set(track, grid);
  return grid;
}

// Whether a Three-space point is inside any deck's cross-section: every centreline sample of its grid cell whose
// cross-section slice (± 0.75 ds along the track, fanning out on the outside of a bend) holds the point.
function inAnyDeck(track, dims, grid, px, py, pz, barrier) {
  const sx = px;
  const sy = -pz;
  const cx = Math.floor((sx - grid.x0) / GRID_CELL);
  const cy = Math.floor((sy - grid.y0) / GRID_CELL);
  if (cx < 0 || cy < 0 || cx >= grid.nx || cy >= grid.ny) return false;
  const k = cy * grid.nx + cx;
  const half = 0.75 * track.ds;
  for (let j = grid.start[k]; j < grid.start[k + 1]; j++) {
    const i = grid.idx[j];
    const dx = sx - track.x[i];
    const dy = sy - track.y[i];
    const h = track.heading[i];
    const c = Math.cos(h);
    const sn = Math.sin(h);
    const d = -dx * sn + dy * c;
    if (Math.abs(d) > dims.WB + 0.3) continue;
    if (Math.abs(dx * c + dy * sn) > half + 0.15 * Math.abs(d)) continue;
    if (inDeck(track, dims, i, px, py, pz, barrier)) return true;
  }
  return false;
}

// Whether a point is inside the deck cross-section at centreline sample `i`: the (banked) road surface, the
// barrier along each edge, and the plinth down to the ground at base level / a 1.2 m slab when raised.
function inDeck(track, dims, i, px, py, pz, barrier) {
  const h = track.heading[i];
  const d = (px - track.x[i]) * -Math.sin(h) + (-pz - track.y[i]) * Math.cos(h);
  const ad = Math.abs(d);
  if (ad > dims.WB + 0.3) return false;
  const surf = track.z[i] - Math.max(-dims.WB, Math.min(dims.WB, d)) * track.tanBank[i];
  const top = surf + (barrier && ad > dims.WR - 0.2 ? TRACKSIDE_BARRIER : 0) + 0.15;
  const bottom = track.z[i] - dims.baseY < 1.5 ? dims.groundY : surf - 1.2;
  return py < top && py > bottom;
}

/** Foreground clutter (R2-RENDER-04): columns or props nearer than the car and inside the frame reject a trackside
 * view when one of them is wider than `ONE` of the frame width, or all of them together wider than `ALL` (a row of
 * columns seen end-on: the stair-steps of T9 / T10). */
export const CLUTTER = Object.freeze({ ONE: 0.2, ALL: 0.35 });

/**
 * Whether vertical objects (support columns, prop colliders) nearer than the target clutter the frame of a camera
 * at `a` looking at `b` (see `CLUTTER`; widths are shares of the frame width at each object's distance). Pure,
 * allocation-free.
 * @param {number} ax camera
 * @param {number} ay
 * @param {number} az
 * @param {number} bx look-at point (the car)
 * @param {number} by
 * @param {number} bz
 * @param {number} fovDeg vertical FOV of the shot
 * @param {number} aspect view width / height
 * @param {Array<{x:number, z:number, r:number, y0:number, y1:number}>} objs vertical cylinders
 * @returns {boolean} true when the frame is cluttered
 */
export function frameClutter(ax, ay, az, bx, by, bz, fovDeg, aspect, objs) {
  const fx = bx - ax;
  const fz = bz - az;
  const plan = Math.hypot(fx, fz);
  if (plan < 1) return false;
  const ux = fx / plan;
  const uz = fz / plan;
  const tv = Math.tan((fovDeg * Math.PI) / 360);
  const th = tv * Math.max(aspect, 1e-3);
  let sum = 0;
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    const ox = o.x - ax;
    const oz = o.z - az;
    const along = ox * ux + oz * uz;
    if (along < 0.5 || along > plan - 2) continue;
    const lateral = Math.abs(ox * uz - oz * ux);
    const wH = along * th;
    if (lateral - o.r > wH) continue;
    const yAxis = ay + (by - ay) * (along / plan);
    const vOff = yAxis < o.y0 ? o.y0 - yAxis : yAxis > o.y1 ? yAxis - o.y1 : 0;
    if (vOff > along * tv) continue;
    const fill = o.r / wH; // the object's width over the frame width (2r / 2wH)
    if (fill > CLUTTER.ONE) return true;
    sum += fill;
  }
  return sum > CLUTTER.ALL;
}

/**
 * Whether the segment from a (the camera) to b (a point on the car) passes clear of a set of vertical cylinders
 * (support columns, the boards on the barrier cap): exact in plan, with the segment's height where it is inside a
 * cylinder tested against the cylinder's height range. The last `skipEnd` m before b are not tested. Pure,
 * allocation-free. (sightClear samples its line; a 1.6 m board falls between its samples.)
 * @param {Array<{x:number, z:number, r:number, y0:number, y1:number}>} objs vertical cylinders (Three space)
 * @param {number} ax
 * @param {number} ay
 * @param {number} az
 * @param {number} bx
 * @param {number} by
 * @param {number} bz
 * @param {number} [skipEnd] metres before b that are not tested
 * @returns {boolean} true when no cylinder blocks the segment
 */
export function clutterClear(objs, ax, ay, az, bx, by, bz, skipEnd = 0) {
  const dx = bx - ax;
  const dz = bz - az;
  const dy = by - ay;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  const uMax = 1 - skipEnd / len;
  if (uMax <= 0) return true;
  const a = dx * dx + dz * dz;
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    const ox = ax - o.x;
    const oz = az - o.z;
    const c = ox * ox + oz * oz - o.r * o.r;
    let u0;
    let u1;
    if (a < 1e-9) {
      if (c > 0) continue;
      u0 = 0; u1 = uMax; // a vertical segment inside the cylinder
    } else {
      const bq = 2 * (ox * dx + oz * dz);
      const disc = bq * bq - 4 * a * c;
      if (disc <= 0) continue;
      const sq = Math.sqrt(disc);
      u0 = Math.max(0, (-bq - sq) / (2 * a));
      u1 = Math.min(uMax, (-bq + sq) / (2 * a));
      if (u1 <= u0) continue;
    }
    // Inside the cylinder in plan for u0 … u1: the segment's height there against the cylinder's height range.
    const y0 = ay + dy * u0;
    const y1 = ay + dy * u1;
    if (Math.max(y0, y1) > o.y0 && Math.min(y0, y1) < o.y1) return false;
  }
  return true;
}

/**
 * Which trackside camera should be live (04 §9.6): the one nearest ahead of the car within [−20, +80] m, held
 * for at least 2.5 s. Pure. With `visible`, a site whose view of the car is blocked is skipped (the live one is
 * left after 0.8 s once it is blocked); if no site can see the car, the rules above apply unchanged.
 * @param {Array<{s:number}>} sites from `buildTracksideCameras`
 * @param {number} L track length
 * @param {number} sCar station of the target car
 * @param {number} current index of the live camera, or −1
 * @param {number} sinceCut seconds since the last cut
 * @param {(i:number) => boolean} [visible] whether site i can see the car now
 * @returns {number} index of the camera to use
 */
export function pickTrackside(sites, L, sCar, current, sinceCut, visible) {
  const n = sites.length;
  if (!n) return -1;
  const hasCur = current >= 0 && current < n;
  const curOk = hasCur && (!visible || visible(current));
  let ahead = -1;
  let aheadD = Infinity;
  let behind = -1;
  let behindD = -Infinity;
  for (let i = 0; i < n; i++) {
    const d = wrapHalf(sites[i].s - sCar, L);
    const inAhead = d >= 0 && d <= TRACKSIDE.AHEAD && d < aheadD;
    const inBehind = d < 0 && d >= -TRACKSIDE.BEHIND && d > behindD;
    if (!inAhead && !inBehind) continue;
    if (!siteOk(i, current, curOk, visible)) continue;
    if (inAhead) { ahead = i; aheadD = d; } else { behind = i; behindD = d; }
  }
  let want = ahead >= 0 ? ahead : behind;
  if (!hasCur) {
    if (want >= 0) return want;
    const nx = nextVisibleSite(sites, L, sCar, current, curOk, visible);
    return nx >= 0 ? nx : visible ? pickTrackside(sites, L, sCar, current, sinceCut) : -1;
  }
  if (!curOk) {
    // The live site lost sight of the car: leave it (after a short minimum) for one that can see it.
    if (sinceCut < 0.8) return current;
    if (want >= 0) return want;
    const nx = nextVisibleSite(sites, L, sCar, current, curOk, visible);
    return nx >= 0 ? nx : current;
  }
  if (want < 0) {
    // Nothing in the window: keep the shot until the car is well past this camera, then go to the next one ahead.
    const dc = wrapHalf(sites[current].s - sCar, L);
    if (dc < -(TRACKSIDE.BEHIND + 60) || dc > 250) {
      const nx = nextVisibleSite(sites, L, sCar, current, curOk, visible);
      want = nx >= 0 ? nx : current;
    } else {
      want = current;
    }
  }
  return want !== current && sinceCut < TRACKSIDE.MIN_SHOT ? current : want;
}

const siteOk = (i, current, curOk, visible) => (i === current ? curOk : !visible || visible(i));

// The nearest site ahead of the car (any distance) that can see it; -1 when none can.
function nextVisibleSite(sites, L, sCar, current, curOk, visible) {
  const n = sites.length;
  let first = 0;
  let firstD = Infinity;
  for (let i = 0; i < n; i++) {
    const fwd = ((sites[i].s - sCar) % L + L) % L;
    if (fwd < firstD) { firstD = fwd; first = i; }
  }
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n;
    if (siteOk(i, current, curOk, visible)) return i;
  }
  return -1;
}

/**
 * Key poses of the intro fly-in (04 §9.5). The camera starts high behind and beside the grid looking down the
 * start straight at the gantry (the venue landmark stands in that line of sight), cranes to a point above and
 * behind the grid, and settles into the chase pose (`K2`, supplied per frame).
 * Deviation from 04: K0 is not beside the landmark, which would need a 180° pan and a flight of hundreds of metres.
 * @param {object} track compiled Track
 * @param {{W:number, WB:number}} dims
 * @param {object[]} [colliders] venue colliders
 * @returns {{ok:boolean, k0:number[], k1:number[], l0:number[], l1:number[]}} positions and look-at points (Three space)
 */
export function buildIntroPath(track, dims, colliders = []) {
  const P = {};
  poseAt(track, 0, 0, P);
  const fx = P.tx;
  const fz = -P.ty;
  const lx = P.nx;
  const lz = -P.ny;
  const x0 = P.x;
  const y0 = P.z;
  const z0 = -P.y;
  const at = (fwd, left, up) => [x0 + fx * fwd + lx * left, y0 + up, z0 + fz * fwd + lz * left];
  const free = (p) => cameraSpotClear(track, dims, colliders, p[0], p[1], p[2], NaN, 0, 5);
  const out = { ok: false, k0: at(-105, 26, 24), k1: at(-70, 0, 16), l0: at(4, 0, 5), l1: at(24, 0, 1.5) };
  for (const scale of [1, 0.75, 1.35]) {
    for (const left of [26, -26, 13, -13, 0]) {
      const k0 = at(-105 * scale, left, 24 * scale);
      const k1 = at(-70 * scale, left * 0.15, 16 * scale);
      const k2 = at(-24, 0, 7);
      let ok = free(k0) && free(k1);
      // Walk the two legs: no point of the path may be inside a prop or a deck.
      for (let i = 1; ok && i < 8; i++) {
        const u = i / 8;
        ok = free([k0[0] + (k1[0] - k0[0]) * u, k0[1] + (k1[1] - k0[1]) * u, k0[2] + (k1[2] - k0[2]) * u])
          && free([k1[0] + (k2[0] - k1[0]) * u, k1[1] + (k2[1] - k1[1]) * u, k1[2] + (k2[2] - k1[2]) * u]);
      }
      if (ok) {
        out.ok = true;
        out.k0 = k0;
        out.k1 = k1;
        return out;
      }
    }
  }
  return out;
}

/**
 * Vertical FOV of a trackside shot (04 §9.6): `FRAME` m across the narrower side of the view at `dist`.
 * @param {number} dist camera to car, m
 * @param {number} aspect view width / height
 * @returns {number} degrees
 */
export function tracksideFov(dist, aspect) {
  const T = TRACKSIDE;
  const a = aspect > 0 ? aspect : 1;
  const frameV = T.FRAME / Math.min(1, a);
  const fovMax = T.FOV_MAX + (T.FOV_MAX_PORTRAIT - T.FOV_MAX) * Math.min(1, Math.max(0, (1 - a) / 0.5));
  const fov = (2 * Math.atan(frameV / 2 / Math.max(1, dist)) * 180) / Math.PI;
  return Math.min(fovMax, Math.max(T.FOV_MIN, fov));
}

/**
 * Whether a trackside site films a car well (R2-RENDER-04): not from below the car's deck, not from further than
 * `MAX_DIST`, with clear sight lines to its mid body (over the barrier) and to its wheels (past the deck, the plinth
 * and the props), and with no column, board or prop nearer than the car cluttering the long-lens frame. Pure.
 * @param {object} track compiled Track
 * @param {object} dims from `trackDims`
 * @param {object[]} colliders venue prop colliders
 * @param {object[]} clutter support columns, boards and signs as vertical cylinders `{ x, z, r, y0, y1 }`
 * @param {{x:number, y:number, z:number, road:number}} site from `buildTracksideCameras`
 * @param {number} cx the car's guide point on the road (Three space)
 * @param {number} cy
 * @param {number} cz
 * @param {number} aspect view width / height
 * @returns {boolean}
 */
export function siteSeesCar(track, dims, colliders, clutter, site, cx, cy, cz, aspect) {
  const T = TRACKSIDE;
  if (site.road !== undefined && site.road < cy - T.DECK_BELOW && site.y < cy + T.DECK_ABOVE) return false;
  // Not from further than MAX_DIST (final round): the picker's "next site that can see the car, any distance"
  // fallback chose a twin 205 m away on T10, 1.8 m above the car's deck, whose 12° frame showed two roofs over the
  // deck's side behind a row of columns. Without a near site the crane takes the shot.
  const dist = Math.hypot(cx - site.x, cy + 0.6 - site.y, cz - site.z);
  if (dist > T.MAX_DIST) return false;
  if (!sightClear(track, dims, colliders, site.x, site.y, site.z, cx, cy + T.SIGHT_UP, cz)) return false;
  if (!sightClear(track, dims, colliders, site.x, site.y, site.z, cx, cy + T.WHEEL_UP, cz, 1.5, false)) return false;
  const fov = tracksideFov(dist, aspect);
  return !frameClutter(site.x, site.y, site.z, cx, cy + 0.6, cz, fov, aspect, clutter)
    && !frameClutter(site.x, site.y, site.z, cx, cy + 0.6, cz, fov, aspect, colliders);
}

/** Last-resort crane (R2-RENDER-04): stations ahead of the car, sides and heights tried, in this order. */
export const CRANE_TRY = Object.freeze({ AHEAD: Object.freeze([35, 20, 55, 75]), UP: Object.freeze([0, 8]) });

/**
 * A crane camera placed ahead of the car when no trackside site can film it (R2-RENDER-04): the first spot of
 * `CRANE_TRY` (`CRANE_OUT` m beyond either barrier, `CRANE_UP` m up or more) that is clear of decks and props and
 * passes `siteSeesCar`. Pure.
 * @param {object} track compiled Track
 * @param {object} dims from `trackDims`
 * @param {object[]} colliders venue prop colliders
 * @param {object[]} clutter columns, boards and signs (see `siteSeesCar`)
 * @param {number} sCar the car's station
 * @param {number} cx the car's guide point (Three space)
 * @param {number} cy
 * @param {number} cz
 * @param {number} aspect view width / height
 * @param {object} out site record to fill (`s, x, y, z, road, kind`)
 * @returns {object|null} `out`, or null when no spot works
 */
export function placeCrane(track, dims, colliders, clutter, sCar, cx, cy, cz, aspect, out) {
  const T = TRACKSIDE;
  const L = track.L;
  for (const ahead of CRANE_TRY.AHEAD) {
    const s = (((sCar + ahead) % L) + L) % L;
    for (const side of [1, -1]) {
      for (const lift of CRANE_TRY.UP) {
        siteSpot(track, dims, s, side, T.CRANE_OUT, T.CRANE_UP + lift, out);
        if (!cameraSpotClear(track, dims, colliders, out.x, out.y, out.z, s)) continue;
        if (!siteSeesCar(track, dims, colliders, clutter, out, cx, cy, cz, aspect)) continue;
        out.s = s;
        out.kind = 'crane';
        return out;
      }
    }
  }
  return null;
}
