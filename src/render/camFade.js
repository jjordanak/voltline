// Voltline render — near-camera fade (R1-RENDER-11, R2-RENDER-01, final round). Split out of cameras.js, which
// re-exports everything here.
//
// A car is drawn as a faint hologram of its own body in a view only when it really hides that view's car. "Hides"
// is measured on screen with the cars' projected outlines: the convex hull of each car's bounding box, clipped to
// the camera's near plane and to the view. The first version compared screen-aligned rectangles; a car turned in a
// corner has a rectangle much bigger than the car, so cars in other lanes faded while covering 0-17 % of the
// player (final-round review: 18 false fades in 362 frames). The hull is the shape the car actually covers.
//
// Everything below is allocation-free per frame (fixed scratch buffers), so it can run for every car in every view.

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * Fade parameters. `ON`: share of the view car's screen outline another car must cover to fade (`OFF` keeps a faded
 * car faded down to that share, so it does not flicker). `DEPTH`: the other car must be at least this much nearer
 * the camera (metres of view depth). `GAIN`: the hologram gain (04 §5.8). `NEAR_W`: the near plane (clip w) the
 * outlines are clipped at.
 * ON 0.2 / OFF 0.1 on the hull share: a car bumper to bumper behind the player covers 0.22-0.45 of it in the chase
 * and far cameras (both orientations and the split-screen aspect); a car in the next lane, even beside the camera
 * in a corner, covers at most 0.17 (`tests/render/review-final.test.mjs` measures both on 4 layouts).
 */
export const CAM_FADE = Object.freeze({ ON: 0.2, OFF: 0.1, DEPTH: 1.0, GAIN: 0.14, NEAR_W: 0.05 });

/** Local bounds of a car body (model space of `car.body`, metres) when its geometry is not at hand. */
export const CAR_BOX = Object.freeze({ x0: -2.1, x1: 2.1, y0: 0, y1: 1.4, z0: -1.0, z1: 1.0 });

// Element (row r, column c) of a · b for column-major 4×4 arrays (element (r, c) is at c * 4 + r).
const mrc = (a, b, r, c) => a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];

/**
 * Screen box of a car (pure, allocation-free): the NDC rectangle of its local bounding box under `vp · world`,
 * clamped to the view, and the view depth (clip w) of the box centre. Corners behind the camera are projected
 * with w = `NEAR_W`; a box wholly behind the camera is empty (`x0 > x1`). Kept for probes and tools: the fade
 * itself uses `carScreenHull`.
 * @param {ArrayLike<number>} vp view-projection matrix, column-major (`THREE.Matrix4.elements`)
 * @param {ArrayLike<number>} world the car body's world matrix, column-major
 * @param {{x0:number, x1:number, y0:number, y1:number, z0:number, z1:number}} box local bounds
 * @param {{x0:number, x1:number, y0:number, y1:number, w:number}} out
 * @returns {{x0:number, x1:number, y0:number, y1:number, w:number}} `out`
 */
export function carScreenBox(vp, world, box, out) {
  const a0 = mrc(vp, world, 0, 0); const a1 = mrc(vp, world, 0, 1); const a2 = mrc(vp, world, 0, 2); const a3 = mrc(vp, world, 0, 3);
  const b0 = mrc(vp, world, 1, 0); const b1 = mrc(vp, world, 1, 1); const b2 = mrc(vp, world, 1, 2); const b3 = mrc(vp, world, 1, 3);
  const w0 = mrc(vp, world, 3, 0); const w1 = mrc(vp, world, 3, 1); const w2 = mrc(vp, world, 3, 2); const w3 = mrc(vp, world, 3, 3);
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  let front = false;
  for (let k = 0; k < 8; k++) {
    const x = k & 1 ? box.x1 : box.x0;
    const y = k & 2 ? box.y1 : box.y0;
    const z = k & 4 ? box.z1 : box.z0;
    const cw = w0 * x + w1 * y + w2 * z + w3;
    if (cw > 0) front = true;
    const iw = 1 / Math.max(cw, CAM_FADE.NEAR_W);
    const nx = (a0 * x + a1 * y + a2 * z + a3) * iw;
    const ny = (b0 * x + b1 * y + b2 * z + b3) * iw;
    if (nx < x0) x0 = nx;
    if (nx > x1) x1 = nx;
    if (ny < y0) y0 = ny;
    if (ny > y1) y1 = ny;
  }
  out.w = w0 * (box.x0 + box.x1) / 2 + w1 * (box.y0 + box.y1) / 2 + w2 * (box.z0 + box.z1) / 2 + w3;
  if (!front) { out.x0 = 1; out.x1 = -1; out.y0 = 1; out.y1 = -1; return out; }
  out.x0 = clamp(x0, -1, 1); out.x1 = clamp(x1, -1, 1);
  out.y0 = clamp(y0, -1, 1); out.y1 = clamp(y1, -1, 1);
  return out;
}

/** Most vertices a screen hull can have: 8 corners + 12 near-plane points, then up to 4 more from the view clip. */
const HULL_MAX = 32;

/**
 * A reusable screen-hull record for `carScreenHull`.
 * @returns {{n:number, xs:Float64Array, ys:Float64Array, area:number, w:number}}
 */
export function newScreenHull() {
  return { n: 0, xs: new Float64Array(HULL_MAX), ys: new Float64Array(HULL_MAX), area: 0, w: 0 };
}

// Scratch for carScreenHull / hullOverlap (module-level: everything here is synchronous).
const CW = new Float64Array(8); const CX = new Float64Array(8); const CY = new Float64Array(8);
const PX = new Float64Array(24); const PY = new Float64Array(24); const ORD = new Int32Array(24);
const QX = new Float64Array(64); const QY = new Float64Array(64);
const RX = new Float64Array(64); const RY = new Float64Array(64);
// The 12 edges of a box, as corner-index pairs (corner k: bit 0 → x, bit 1 → y, bit 2 → z).
const EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];

const cross = (ox, oy, ax, ay, bx, by) => (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);

/** Signed area (counter-clockwise positive) of a polygon. */
function polyArea(xs, ys, n) {
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += xs[j] * ys[i] - xs[i] * ys[j];
  return a / 2;
}

/**
 * Clip polygon (sx, sy, n) to the half-plane left of the directed line A→B (Sutherland–Hodgman step) into (dx, dy).
 * @returns {number} vertex count of the result
 */
function clipHalf(sx, sy, n, ax, ay, bx, by, dx, dy) {
  let m = 0;
  if (n === 0) return 0;
  let px = sx[n - 1]; let py = sy[n - 1];
  let pd = cross(ax, ay, bx, by, px, py);
  for (let i = 0; i < n; i++) {
    const qx = sx[i]; const qy = sy[i];
    const qd = cross(ax, ay, bx, by, qx, qy);
    if ((qd >= 0) !== (pd >= 0) && m < 64) {
      // Where segment P→Q crosses the line (signed distances pd, qd have opposite signs).
      const u = pd / (pd - qd);
      dx[m] = px + u * (qx - px); dy[m] = py + u * (qy - py); m++;
    }
    if (qd >= 0 && m < 64) { dx[m] = qx; dy[m] = qy; m++; }
    px = qx; py = qy; pd = qd;
  }
  return m;
}

/**
 * Screen outline of a car (pure, allocation-free): the convex hull, in NDC, of its local bounding box under
 * `vp · world`, clipped to the near plane (clip w ≥ `NEAR_W`) and to the view [-1, 1]². Counter-clockwise; `area`
 * is its NDC area (0 when the car is wholly off screen or behind the camera); `w` the view depth of the box centre.
 * @param {ArrayLike<number>} vp view-projection matrix, column-major
 * @param {ArrayLike<number>} world the car body's world matrix, column-major
 * @param {{x0:number, x1:number, y0:number, y1:number, z0:number, z1:number}} box local bounds
 * @param {{n:number, xs:Float64Array, ys:Float64Array, area:number, w:number}} out from `newScreenHull`
 * @returns {{n:number, xs:Float64Array, ys:Float64Array, area:number, w:number}} `out`
 */
export function carScreenHull(vp, world, box, out) {
  const a0 = mrc(vp, world, 0, 0); const a1 = mrc(vp, world, 0, 1); const a2 = mrc(vp, world, 0, 2); const a3 = mrc(vp, world, 0, 3);
  const b0 = mrc(vp, world, 1, 0); const b1 = mrc(vp, world, 1, 1); const b2 = mrc(vp, world, 1, 2); const b3 = mrc(vp, world, 1, 3);
  const w0 = mrc(vp, world, 3, 0); const w1 = mrc(vp, world, 3, 1); const w2 = mrc(vp, world, 3, 2); const w3 = mrc(vp, world, 3, 3);
  const NW = CAM_FADE.NEAR_W;
  for (let k = 0; k < 8; k++) {
    const x = k & 1 ? box.x1 : box.x0;
    const y = k & 2 ? box.y1 : box.y0;
    const z = k & 4 ? box.z1 : box.z0;
    CX[k] = a0 * x + a1 * y + a2 * z + a3;
    CY[k] = b0 * x + b1 * y + b2 * z + b3;
    CW[k] = w0 * x + w1 * y + w2 * z + w3;
  }
  out.w = w0 * (box.x0 + box.x1) / 2 + w1 * (box.y0 + box.y1) / 2 + w2 * (box.z0 + box.z1) / 2 + w3;
  out.n = 0; out.area = 0;
  // Vertices of box ∩ {w ≥ NEAR_W}, projected: the corners in front, plus where edges cross the near plane.
  let np = 0;
  for (let k = 0; k < 8; k++) {
    if (CW[k] >= NW) { PX[np] = CX[k] / CW[k]; PY[np] = CY[k] / CW[k]; np++; }
  }
  if (np === 0) return out;
  if (np < 8) {
    for (let e = 0; e < 24; e += 2) {
      const i = EDGES[e]; const j = EDGES[e + 1];
      if ((CW[i] >= NW) === (CW[j] >= NW)) continue;
      const t = (NW - CW[i]) / (CW[j] - CW[i]);
      PX[np] = (CX[i] + t * (CX[j] - CX[i])) / NW;
      PY[np] = (CY[i] + t * (CY[j] - CY[i])) / NW;
      np++;
    }
  }
  // Convex hull (monotone chain) into QX / QY, counter-clockwise.
  for (let i = 0; i < np; i++) ORD[i] = i;
  for (let i = 1; i < np; i++) {
    const v = ORD[i];
    let j = i - 1;
    while (j >= 0 && (PX[ORD[j]] > PX[v] || (PX[ORD[j]] === PX[v] && PY[ORD[j]] > PY[v]))) { ORD[j + 1] = ORD[j]; j--; }
    ORD[j + 1] = v;
  }
  let h = 0;
  for (let i = 0; i < np; i++) {
    const p = ORD[i];
    while (h >= 2 && cross(QX[h - 2], QY[h - 2], QX[h - 1], QY[h - 1], PX[p], PY[p]) <= 0) h--;
    QX[h] = PX[p]; QY[h] = PY[p]; h++;
  }
  const lower = h + 1;
  for (let i = np - 2; i >= 0; i--) {
    const p = ORD[i];
    while (h >= lower && cross(QX[h - 2], QY[h - 2], QX[h - 1], QY[h - 1], PX[p], PY[p]) <= 0) h--;
    QX[h] = PX[p]; QY[h] = PY[p]; h++;
  }
  h = Math.max(0, h - 1); // the last point repeats the first
  if (h < 3) return out;
  // Clip to the view (four half-planes, counter-clockwise rectangle).
  let n = clipHalf(QX, QY, h, -1, -1, 1, -1, RX, RY);
  n = clipHalf(RX, RY, n, 1, -1, 1, 1, QX, QY);
  n = clipHalf(QX, QY, n, 1, 1, -1, 1, RX, RY);
  n = clipHalf(RX, RY, n, -1, 1, -1, -1, QX, QY);
  if (n < 3) return out;
  n = Math.min(n, HULL_MAX);
  for (let i = 0; i < n; i++) { out.xs[i] = QX[i]; out.ys[i] = QY[i]; }
  out.n = n;
  out.area = Math.max(0, polyArea(out.xs, out.ys, n));
  if (out.area < 1e-9) { out.n = 0; out.area = 0; }
  return out;
}

/**
 * Area of the intersection of two convex counter-clockwise screen hulls (pure, allocation-free).
 * @param {{n:number, xs:Float64Array, ys:Float64Array}} a
 * @param {{n:number, xs:Float64Array, ys:Float64Array}} b
 * @returns {number} NDC area
 */
export function hullOverlap(a, b) {
  if (a.n < 3 || b.n < 3) return 0;
  let n = b.n;
  for (let i = 0; i < n; i++) { QX[i] = b.xs[i]; QY[i] = b.ys[i]; }
  let src = 0; // 0: Q holds the polygon, 1: R does
  for (let i = 0, j = a.n - 1; i < a.n && n > 0; j = i++) {
    const ax = a.xs[j]; const ay = a.ys[j]; const bx = a.xs[i]; const by = a.ys[i];
    n = src === 0 ? clipHalf(QX, QY, n, ax, ay, bx, by, RX, RY) : clipHalf(RX, RY, n, ax, ay, bx, by, QX, QY);
    src = 1 - src;
  }
  if (n < 3) return 0;
  return Math.max(0, src === 0 ? polyArea(QX, QY, n) : polyArea(RX, RY, n));
}

/**
 * Share of the view car's screen outline that another car covers (0 when the other car is not nearer the camera
 * by `CAM_FADE.DEPTH`, i.e. cannot hide it).
 * @param {{n:number, xs:Float64Array, ys:Float64Array, area:number, w:number}} own the view car (`carScreenHull`)
 * @param {{n:number, xs:Float64Array, ys:Float64Array, area:number, w:number}} other another car
 * @returns {number} 0 … 1
 */
export function hullCover(own, other) {
  if (!(other.w < own.w - CAM_FADE.DEPTH)) return 0;
  if (!(own.area > 1e-6) || other.n < 3) return 0;
  return Math.min(1, hullOverlap(own, other) / own.area);
}

/**
 * Whether a car should be faded in a view (pure): it covers at least `CAM_FADE.ON` of the view car's screen
 * outline (`OFF` while it was faded last frame) and is nearer the camera.
 * @param {{n:number, xs:Float64Array, ys:Float64Array, area:number, w:number}} own screen hull of the view's car
 * @param {{n:number, xs:Float64Array, ys:Float64Array, area:number, w:number}} other screen hull of the other car
 * @param {boolean} wasOn it was faded in this view last frame (hysteresis)
 * @returns {boolean}
 */
export function nearCameraFade(own, other, wasOn) {
  const cover = hullCover(own, other);
  return cover > 0 && cover >= (wasOn ? CAM_FADE.OFF : CAM_FADE.ON);
}

/**
 * Local bounds of a car's body for `carScreenHull`, from its LOD0 geometry when it has one.
 * @param {object} obj a car from the car factory (`mesh`, `body`)
 * @returns {{x0:number, x1:number, y0:number, y1:number, z0:number, z1:number}}
 */
export function carLocalBox(obj) {
  const g = obj && obj.mesh && obj.mesh.geometry;
  if (!g || !g.computeBoundingBox) return CAR_BOX;
  if (!g.boundingBox) g.computeBoundingBox();
  const b = g.boundingBox;
  return { x0: b.min.x, x1: b.max.x, y0: b.min.y, y1: b.max.y, z0: b.min.z, z1: b.max.z };
}

/**
 * The near-camera fade of a race's cars, per view (R2-RENDER-01). `decide` runs once a frame on the final cameras
 * (after the camera director); `apply` sets every car's fade for one view just before that view's passes (only
 * flags change between the passes). After `decide`, `c.camFade` is true for a car faded in every view (the
 * effects drop its boost trail); `apply` sets `c.viewFade` for the view being drawn (the road uniforms read it).
 * @param {object} THREE the Three.js module
 * @returns {{decide: Function, apply: Function}}
 */
export function createViewFades(THREE) {
  const vp = new THREE.Matrix4();
  const own = newScreenHull();
  const other = newScreenHull();
  const hullOf = (c, out) => {
    const node = c.obj.body || c.obj.root;
    node.updateWorldMatrix(true, false);
    return carScreenHull(vp.elements, node.matrixWorld.elements, c.fadeBox || CAR_BOX, out);
  };
  return {
    /**
     * Decide which cars are faded in which view.
     * @param {object[]} cars the renderer's car records (`obj`, `st`, `isGhost`, `fadeV`, `fadeBox`)
     * @param {object[]} views per-view records (`car`, `camera`)
     * @param {string[]|object[]} modes per view: the rig (its `mode`) or the mode name
     * @param {number} nViews
     * @returns {void}
     */
    decide(cars, views, modes, nViews) {
      for (let vi = 0; vi < 2; vi++) {
        const vo = vi < nViews ? views[vi] : null;
        const vc = vo ? vo.car : null;
        const m = vo ? (typeof modes[vi] === 'string' ? modes[vi] : modes[vi].mode) : '';
        let ok = !!(vc && vo.camera && !vc.st.missing && (m === 'chase' || m === 'far'));
        if (ok) {
          vp.multiplyMatrices(vo.camera.projectionMatrix, vo.camera.matrixWorldInverse);
          ok = hullOf(vc, own).area > 1e-6;
        }
        for (const c of cars) {
          const st = c.st;
          let fade = false;
          // Never on the grid (the start shot keeps its field) and never a Time Attack ghost (already a hologram).
          if (ok && c !== vc && !c.isGhost && !st.missing && c.obj.setCamFade && (st.mode === 'RACING' || st.mode === 'FINISHED')) {
            fade = nearCameraFade(own, hullOf(c, other), !!c.fadeV[vi]);
          }
          c.fadeV[vi] = fade;
        }
      }
      for (const c of cars) c.camFade = nViews > 0 && c.fadeV[0] && (nViews < 2 || c.fadeV[1]);
    },

    /**
     * Put every car in its fade state for one view.
     * @param {object[]} cars
     * @param {number} vi view index
     * @returns {void}
     */
    apply(cars, vi) {
      for (const c of cars) {
        const on = !!c.fadeV[vi];
        c.viewFade = on;
        if (c.obj.setCamFade) c.obj.setCamFade(on ? CAM_FADE.GAIN : 0);
      }
    },
  };
}
