// Voltline HUD — minimap. The track outline is drawn once into an offscreen canvas (corners tinted by
// severity, a tick at the start line); every update only blits that layer and draws the car dots, so the
// minimap never touches layout. `projectTrack` is pure and Node-testable.

const SEV = ['#3DFF9A', '#B8FF3D', '#FFD23D', '#FF8A2A', '#FF4258'];

/**
 * Fit the track centreline into a box. The plan is turned by 90° when that fills the box better.
 * @param {object} track compiled Track
 * @param {number} w box width, px
 * @param {number} h box height, px
 * @param {number} [pad] padding, px
 * @returns {{ pts: Float32Array, step: number, n: number, at: (s: number, d: number, out: number[]) => number[],
 *   rotated: boolean, scale: number }}
 *   pts: x0, y0, x1, y1, … one point every `step` samples; at(s, d, out): box position of station s, lateral
 *   offset d (metres left of the centreline)
 */
export function projectTrack(track, w, h, pad = 6) {
  const N = track.N;
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < N; i++) {
    const x = track.x[i];
    const y = track.y[i];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const spanX = Math.max(1, x1 - x0);
  const spanY = Math.max(1, y1 - y0);
  const iw = Math.max(1, w - 2 * pad);
  const ih = Math.max(1, h - 2 * pad);
  const plain = Math.min(iw / spanX, ih / spanY);
  const turned = Math.min(iw / spanY, ih / spanX);
  const rotated = turned > plain * 1.15;
  const scale = rotated ? turned : plain;
  const cx = 0.5 * (x0 + x1);
  const cy = 0.5 * (y0 + y1);
  // Sim axes: x east, y north. Screen: x right, y down. Rotated: north points right.
  const map = (x, y, out) => {
    const dx = x - cx;
    const dy = y - cy;
    if (rotated) {
      out[0] = w / 2 + dy * scale;
      out[1] = h / 2 + dx * scale;
    } else {
      out[0] = w / 2 + dx * scale;
      out[1] = h / 2 - dy * scale;
    }
    return out;
  };
  const step = Math.max(1, Math.round(3 / track.ds));
  const n = Math.ceil(N / step);
  const pts = new Float32Array(n * 2);
  const tmp = [0, 0];
  for (let k = 0; k < n; k++) {
    const i = Math.min(N - 1, k * step);
    map(track.x[i], track.y[i], tmp);
    pts[k * 2] = tmp[0];
    pts[k * 2 + 1] = tmp[1];
  }
  const at = (s, d, out) => {
    const L = track.L;
    let u = (s - Math.floor(s / L) * L) / track.ds;
    let i = Math.floor(u);
    if (i >= N) i = N - 1;
    const f = u - i;
    const j = i + 1 === N ? 0 : i + 1;
    let x = track.x[i] + (track.x[j] - track.x[i]) * f;
    let y = track.y[i] + (track.y[j] - track.y[i]) * f;
    if (d) {
      // Left normal from the chord to the next sample (no trigonometry needed at this scale).
      const tx = track.x[j] - track.x[i];
      const ty = track.y[j] - track.y[i];
      const len = Math.sqrt(tx * tx + ty * ty) || 1;
      x -= (ty / len) * d;
      y += (tx / len) * d;
    }
    return map(x, y, out);
  };
  return { pts, step, n, at, rotated, scale };
}

/**
 * Create the minimap on a canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {object} track compiled Track
 * @param {{ size?: number, dpr?: number, colors?: string[], lineColor?: string }} [opts]
 *   size: CSS px of the square; colors: dot colour per car index
 * @returns {{ draw: (cur: object, focus: number, blink: boolean, ghosts?: object[]) => void, resize: (size: number, dpr: number) => void,
 *   draws: number }}
 *   draw(cur, focus, blink, ghosts): cur = snapshot, focus = car index of this view's player, blink = phase of
 *   the deslot blink, ghosts = optional [{ s, d }] drawn as hollow dots
 */
export function createMinimap(canvas, track, opts = {}) {
  const doc = canvas.ownerDocument;
  const colors = opts.colors || [];
  let size = opts.size || 84;
  let dpr = opts.dpr || 1;
  let proj = null;
  let layer = null;
  let ctx = null;
  const p = [0, 0];
  const api = { draw, resize, draws: 0 };

  function build() {
    const px = Math.max(8, Math.round(size * dpr));
    canvas.width = px;
    canvas.height = px;
    ctx = canvas.getContext ? canvas.getContext('2d') : null;
    proj = projectTrack(track, px, px, Math.round(7 * dpr));
    if (!ctx) return;
    layer = doc.createElement('canvas');
    layer.width = px;
    layer.height = px;
    const g = layer.getContext('2d');
    const pts = proj.pts;
    const path = () => {
      g.beginPath();
      g.moveTo(pts[0], pts[1]);
      for (let k = 1; k < proj.n; k++) g.lineTo(pts[k * 2], pts[k * 2 + 1]);
      g.closePath();
    };
    g.lineJoin = 'round';
    g.lineCap = 'round';
    path();
    g.strokeStyle = 'rgba(5, 7, 13, 0.85)';
    g.lineWidth = 6.5 * dpr;
    g.stroke();
    path();
    g.strokeStyle = opts.lineColor || '#A9B4D0';
    g.lineWidth = 2.6 * dpr;
    g.stroke();
    // Corners of severity 3 and up in their severity colour (04 §2.1); the sign next to the map carries the digit.
    for (const c of track.corners || []) {
      if (c.severity < 3) continue;
      g.beginPath();
      const k0 = Math.floor(c.s0 / track.ds / proj.step);
      const k1 = Math.min(proj.n - 1, Math.ceil(c.s1 / track.ds / proj.step));
      g.moveTo(pts[k0 * 2], pts[k0 * 2 + 1]);
      for (let k = k0 + 1; k <= k1; k++) g.lineTo(pts[k * 2], pts[k * 2 + 1]);
      g.strokeStyle = SEV[c.severity - 1];
      g.lineWidth = 2.6 * dpr;
      g.stroke();
    }
    // Start line: a short tick across the track.
    const a = proj.at(0, 5, [0, 0]);
    const b = proj.at(0, -5, [0, 0]);
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.lineTo(b[0], b[1]);
    g.strokeStyle = '#F3F6FF';
    g.lineWidth = 2 * dpr;
    g.stroke();
  }

  function resize(nextSize, nextDpr) {
    if (nextSize === size && nextDpr === dpr && proj) return;
    size = nextSize;
    dpr = nextDpr;
    build();
  }

  function dot(x, y, r, fill, ring) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.2832);
    ctx.fillStyle = fill;
    ctx.fill();
    if (ring) {
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = ring;
      ctx.stroke();
    }
  }

  function draw(cur, focus, blink, ghosts) {
    if (!ctx || !layer) return;
    api.draws++;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(layer, 0, 0);
    const cars = cur.cars;
    for (let i = 0; i < cars.length; i++) {
      if (i === focus) continue;
      const c = cars[i];
      if (c.removed || c.mode === 'ELIMINATED') continue;
      if (c.mode === 'DESLOTTED' && blink) continue;
      proj.at(c.s, c.d, p);
      dot(p[0], p[1], 2.6 * dpr, colors[i] || '#FF3DAE', 'rgba(5, 7, 13, 0.9)');
    }
    if (ghosts) {
      for (let i = 0; i < ghosts.length; i++) {
        const gh = ghosts[i];
        if (!gh || !(gh.s === gh.s)) continue;
        proj.at(gh.s, gh.d || 0, p);
        ctx.beginPath();
        ctx.arc(p[0], p[1], 3 * dpr, 0, 6.2832);
        ctx.lineWidth = 1.5 * dpr;
        ctx.strokeStyle = '#2DE2FF';
        ctx.stroke();
      }
    }
    const me = cars[focus];
    if (me && !(me.mode === 'DESLOTTED' && blink)) {
      proj.at(me.s, me.d, p);
      dot(p[0], p[1], 4 * dpr, colors[focus] || '#D9FF3A', '#05070D');
    }
  }

  build();
  return api;
}
