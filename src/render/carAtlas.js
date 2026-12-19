// Voltline render — canvas-drawn car textures (04 §5.6, §5.7) and the wheel atlas (04 §5.10).
// Needs a 2D canvas (browser only); no Three.js here: cars.js wraps the canvases in textures.
//
// Per car: albedo 512² (paint, livery, shading, panel lines, number, swatches), ORM 256² (R = paint mask for the
// pearl shift, G = roughness, B = metalness) and light mask 256² (R = head, G = strip, B = tail).

import { ATLAS, SWATCHES, carProfile } from './geom/carGeom.js';
import { hexToRgb, mixHex } from './cosmetics.js';
import { mulberry32, hash32 } from '../core/prng.js';

const GLASS = '#101B2E';
const TRIM = '#101216';
const CHROME = '#D8DCE4';
const INK = '#0A0E1A';
const LENS = { head: '#E9E2CF', strip: '#DADDE6', tail: '#7A0F18' };
const NUMBER_FONT = '900 italic 44px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';

/**
 * Create a canvas (DOM canvas when there is a document, OffscreenCanvas otherwise).
 * @param {number} w
 * @param {number} h
 * @returns {HTMLCanvasElement|OffscreenCanvas}
 */
export function makeCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

const RECT = { top: ATLAS.top, sideL: ATLAS.left, sideR: ATLAS.right, front: ATLAS.front, rear: ATLAS.rear };
const ALL_VIEWS = ['top', 'sideL', 'sideR', 'front', 'rear'];

function expandViews(views) {
  const out = [];
  for (const v of views) {
    if (v === 'side') out.push('sideL', 'sideR');
    else out.push(v);
  }
  return out;
}

// Set a transform that maps (a, b) in car metres to canvas pixels of one view, clipped to the view's region.
// top: (x, z); sides: (x, y); front / rear: (z, y). `s` = canvas size / 512.
function enterView(ctx, view, s) {
  const [x0, y0, x1, y1] = RECT[view];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0 * s, y0 * s, (x1 - x0) * s, (y1 - y0) * s);
  ctx.clip();
  const w = (x1 - x0) * s;
  const h = (y1 - y0) * s;
  if (view === 'top') ctx.transform(w / 4.2, 0, 0, h / 2, x0 * s + w / 2, y0 * s + h / 2);
  else if (view === 'front' || view === 'rear') ctx.transform(w / 2, 0, 0, -h / ATLAS.yMax, x0 * s + w / 2, y1 * s);
  else ctx.transform(w / 4.2, 0, 0, -h / ATLAS.yMax, x0 * s + w / 2, y1 * s);
}

// Stroke the current path with a width in pixels of the 512 px atlas (the metric transform is not uniform).
function strokePx(ctx, px, s) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineWidth = Math.max(1, px * s);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

function polyPath(ctx, pts) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
}

function curvePath(ctx, xs, ys, sign = 1) {
  ctx.beginPath();
  for (let i = 0; i < xs.length; i++) (i ? ctx.lineTo(xs[i], sign * ys[i]) : ctx.moveTo(xs[i], sign * ys[i]));
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// Livery `fade`: paint at the nose, second colour at the tail, 2 px ordered dither.
function fadeRegion(ctx, view, s, rgb2) {
  const [x0, y0, x1, y1] = RECT[view];
  const w = Math.round((x1 - x0) * s);
  const h = Math.round((y1 - y0) * s);
  const img = ctx.getImageData(Math.round(x0 * s), Math.round(y0 * s), w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let t;
      if (view === 'front') t = 0;
      else if (view === 'rear') t = 1;
      else t = Math.min(1, Math.max(0, (2 - ((x + 0.5) / w * 4.2 - 2.1)) / 4));
      const thr = (BAYER[((y >> 1) & 3) * 4 + ((x >> 1) & 3)] + 0.5) / 16;
      if (t > thr) {
        const i = (y * w + x) * 4;
        d[i] = rgb2[0]; d[i + 1] = rgb2[1]; d[i + 2] = rgb2[2];
      }
    }
  }
  ctx.putImageData(img, Math.round(x0 * s), Math.round(y0 * s));
}

function wheelsOf(def) {
  const w = def.wheels;
  return w ? [w.front, w.rear] : [];
}

// Run one livery op in one view. Shapes are filled / stroked with the context's current fillStyle / strokeStyle.
function runOp(ctx, op, view, s, env) {
  const side = view === 'sideL' || view === 'sideR';
  const top = view === 'top';
  switch (op.op) {
    case 'fill':
      ctx.fillRect(-3, -3, 6, 6);
      break;
    case 'bandZ':
      if (top) ctx.fillRect(-2.2, op.z0, 4.4, op.z1 - op.z0);
      else ctx.fillRect(op.z0, 0, op.z1 - op.z0, 2);
      break;
    case 'bandY':
      for (const [a, b] of op.bands) ctx.fillRect(-2.2, a, 4.4, b - a);
      break;
    case 'poly':
      polyPath(ctx, op.pts);
      ctx.fill();
      break;
    case 'polyTop': {
      let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
      for (const [x, y] of op.pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
      const [fx0, fx1, fz0, fz1] = op.fit;
      polyPath(ctx, op.pts.map(([x, y]) => [fx0 + (x - minX) / (maxX - minX) * (fx1 - fx0), fz1 - (y - minY) / (maxY - minY) * (fz1 - fz0)]));
      ctx.fill();
      break;
    }
    case 'chequer': {
      const n = Math.round((op.x1 - op.x0) / op.size);
      const b0 = top ? -1 : 0;
      const rows = Math.ceil((top ? 2 : 1.7) / op.size);
      for (let i = 0; i < n; i++) for (let j = 0; j < rows; j++) if ((i + j) % 2 === 0) ctx.fillRect(op.x0 + i * op.size, b0 + j * op.size, op.size, op.size);
      break;
    }
    case 'fade':
      env.fade(view);
      break;
    case 'grid': {
      ctx.beginPath();
      const a0 = side || top ? -2.1 : -0.9;
      const a1 = side || top ? 2.1 : 0.9;
      const b0 = top ? -0.9 : 0;
      const b1 = top ? 0.9 : 1.65;
      for (let a = Math.ceil(a0 / op.step) * op.step; a <= a1; a += op.step) { ctx.moveTo(a, b0 - 1); ctx.lineTo(a, b1 + 1); }
      for (let b = Math.ceil(b0 / op.step) * op.step; b <= b1; b += op.step) { ctx.moveTo(a0 - 1, b); ctx.lineTo(a1 + 1, b); }
      strokePx(ctx, op.px, s);
      break;
    }
    case 'hazard': {
      ctx.save();
      if (view !== 'rear') { ctx.beginPath(); ctx.rect(-2.2, -1.2, op.x1 + 2.2, 3.2); ctx.clip(); }
      const pitch = (op.on + op.off) * Math.SQRT2;
      const wide = op.on * Math.SQRT2;
      for (let a = -6; a < 4; a += pitch) {
        ctx.beginPath();
        ctx.moveTo(a, -1.2); ctx.lineTo(a + wide, -1.2); ctx.lineTo(a + wide + 3.2, 2.0); ctx.lineTo(a + 3.2, 2.0);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case 'lines':
    case 'linesTop':
      for (const line of op.lines) { polyPath(ctx, line); strokePx(ctx, op.px, s); }
      break;
    case 'traces':
      for (const [where, pts] of op.traces) {
        if ((where === 'side') !== side || (where === 'top') !== top) continue;
        polyPath(ctx, pts);
        strokePx(ctx, op.px, s);
        const end = pts[pts.length - 1];
        const start = pts[0];
        for (const p of [start, end]) {
          const m = ctx.getTransform();
          const cx = m.a * p[0] + m.c * p[1] + m.e;
          const cy = m.b * p[0] + m.d * p[1] + m.f;
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.beginPath();
          ctx.arc(cx, cy, op.pad / 2 * s, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      break;
    case 'works':
      ctx.fillRect(-2.2, 0, 4.4, op.y);
      ctx.beginPath();
      ctx.moveTo(-2.2, op.y + 0.09); ctx.lineTo(2.2, op.y + 0.09);
      strokePx(ctx, op.px, s);
      break;
    case 'master': {
      const pr = env.profile;
      if (side) {
        curvePath(ctx, pr.x, pr.ys); strokePx(ctx, op.px, s);
        curvePath(ctx, pr.x, pr.yb); strokePx(ctx, op.px, s);
        for (const w of wheelsOf(env.def)) {
          ctx.beginPath();
          ctx.arc(w.x, w.r, w.r + 0.09, 0, Math.PI * 2);
          strokePx(ctx, op.px, s);
        }
      } else if (top) {
        curvePath(ctx, pr.x, pr.wr, 1); strokePx(ctx, op.px, s);
        curvePath(ctx, pr.x, pr.wr, -1); strokePx(ctx, op.px, s);
      }
      break;
    }
    case 'rect':
      if (top) ctx.fillRect(op.x0, op.z0, op.x1 - op.x0, op.z1 - op.z0);
      else ctx.fillRect(op.x0, op.y0, op.x1 - op.x0, op.y1 - op.y0);
      break;
    case 'ribs':
      ctx.beginPath();
      for (const z of op.zs) { ctx.moveTo(op.x0, z); ctx.lineTo(op.x1, z); }
      strokePx(ctx, op.px || 2, s);
      break;
    default:
      break;
  }
}

function runOps(ctx, ops, s, env, only) {
  for (const op of ops) {
    for (const view of expandViews(op.views || [op.view === 'T' ? 'top' : 'side'])) {
      if (only && !only.includes(view)) continue;
      enterView(ctx, view, s);
      runOp(ctx, op, view, s, env);
      ctx.restore();
    }
  }
}

// A number roundel drawn once on a small square canvas, then stretched into each view.
function drawRoundel(number, disc, ink) {
  const c = makeCanvas(64, 64);
  const g = c.getContext('2d');
  g.fillStyle = disc;
  g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
  g.strokeStyle = ink;
  g.lineWidth = 3;
  g.beginPath(); g.arc(32, 32, 29, 0, Math.PI * 2); g.stroke();
  const text = String(number);
  g.fillStyle = ink;
  g.font = NUMBER_FONT;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(text).width;
  g.save();
  g.translate(31, 34);
  if (w > 40) g.scale(40 / w, 1);
  g.fillText(text, 0, 0);
  g.restore();
  return c;
}

function placeRoundels(ctx, def, s, scale, draw) {
  const num = def.number || {};
  const sideDef = num.side === undefined ? [-0.2, 0.5, 0.26] : num.side;
  const topDef = num.top === undefined ? [1.1, 0, 0.30] : num.top;
  if (sideDef) {
    const [x, y, r0] = sideDef;
    const r = r0 * scale;
    for (const view of ['sideL', 'sideR']) {
      enterView(ctx, view, s);
      // The left side is seen mirrored (nose to the viewer's left), so flip the roundel there.
      if (view === 'sideL') { ctx.translate(x, y); ctx.scale(-1, -1); } else { ctx.translate(x, y); ctx.scale(1, -1); }
      draw(ctx, -r, -r, 2 * r, 2 * r);
      ctx.restore();
    }
  }
  if (topDef) {
    const [x, z, r0] = topDef;
    const r = r0 * scale;
    enterView(ctx, 'top', s);
    // Text reads from behind the car: its "up" points to the nose (+x), its reading direction to the right (+z).
    ctx.transform(0, 1, -1, 0, x, z);
    draw(ctx, -r, -r, 2 * r, 2 * r);
    ctx.restore();
  }
}

function ormStyle(rough, metal, paintMask) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return `rgb(${paintMask ? 255 : 0},${c(rough)},${c(metal)})`;
}

/**
 * Paint the three canvases of one car.
 * @param {object} o
 * @param {object} o.def car definition (carDefs.js)
 * @param {{color:string, shiftTo:string|null, shiftAmt:number, metal:number}} o.paint
 * @param {{color:string}} o.paint2 second colour (livery, `paint2` parts)
 * @param {object} o.finish finish params (cosmetics.js)
 * @param {object} o.livery livery params (cosmetics.js)
 * @param {number|string|null} [o.number] race number; none when null
 * @param {{albedo:*, orm:*, mask:*}} [o.into] canvases to repaint (created when omitted)
 * @returns {{albedo:HTMLCanvasElement, orm:HTMLCanvasElement, mask:HTMLCanvasElement, paintHex:string, paint2Hex:string}}
 */
export function paintCarTextures(o) {
  const { def, finish, livery } = o;
  const out = o.into || { albedo: makeCanvas(512, 512), orm: makeCanvas(256, 256), mask: makeCanvas(256, 256) };
  const profile = carProfile(def, 64);
  let paintHex = livery.forcePaint || o.paint.color;
  let paint2Hex = livery.lineColor || o.paint2.color;
  if (finish.chrome) { paintHex = mixHex(CHROME, paintHex, finish.chrome); paint2Hex = mixHex(CHROME, paint2Hex, finish.chrome); }
  if (finish.wire) { paintHex = finish.albedo || '#07080C'; paint2Hex = '#0E1016'; }
  const metal = Math.min(1, finish.metalness + (o.paint.metal || 0));
  const wheels = wheelsOf(def);
  const screens = (def.lofts[0].screens || []).slice().sort((a, b) => a[0] - b[0]);

  // ---- albedo ----
  let ctx = out.albedo.getContext('2d', { willReadFrequently: true });
  let s = out.albedo.width / 512;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = paintHex;
  ctx.fillRect(0, 0, out.albedo.width, out.albedo.height);
  const env = { def, profile, fade: null };
  if (!finish.wire) {
    const rgb2 = hexToRgb(paint2Hex).map((v) => Math.round(v * 255));
    env.fade = (view) => {
      // Called inside enterView: leave the clip, edit pixels, and let the caller restore.
      fadeRegion(ctx, view, s, rgb2);
    };
    ctx.fillStyle = paint2Hex;
    ctx.strokeStyle = paint2Hex;
    runOps(ctx, livery.ops || [], s, env);
  }
  for (const op of def.paintOps || []) {
    const col = op.color === 'trim' ? TRIM : op.color === 'paint2' ? paint2Hex : op.color;
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    runOps(ctx, [op], s, env);
  }
  // Soft shading: the lowest 0.25 m of the sides and ends, and round each wheel.
  for (const view of ['sideL', 'sideR', 'front', 'rear']) {
    enterView(ctx, view, s);
    const g = ctx.createLinearGradient(0, 0.14, 0, 0.46);
    g.addColorStop(0, 'rgba(0,0,0,0.30)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-2.2, 0, 4.4, 0.46);
    if (view === 'sideL' || view === 'sideR') {
      for (const w of wheels) {
        if (w.arch === false) continue;
        const g2 = ctx.createRadialGradient(w.x, w.r, w.r * 0.9, w.x, w.r, w.r * 1.55);
        g2.addColorStop(0, 'rgba(0,0,0,0.34)');
        g2.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g2;
        ctx.fillRect(w.x - 1, 0, 2, 1.2);
      }
    }
    ctx.restore();
  }
  // Panel lines: door cuts at the cabin ends, bonnet and boot shut lines.
  ctx.strokeStyle = finish.wire ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.22)';
  if (def.doors) {
    for (const view of ['sideL', 'sideR']) {
      enterView(ctx, view, s);
      for (const x of def.doors) {
        const i = Math.max(0, Math.min(63, Math.round((x + 2) / 4 * 63)));
        ctx.beginPath();
        ctx.moveTo(x, profile.yb[i] + 0.10);
        ctx.lineTo(x, profile.ys[i] - 0.03);
        strokePx(ctx, 1, s);
      }
      ctx.restore();
    }
  }
  if (screens.length) {
    enterView(ctx, 'top', s);
    const front = screens[screens.length - 1][1] + 0.05;
    const rear = screens[0][0] - 0.05;
    for (const x of [front, rear]) {
      if (x < -1.85 || x > 1.85) continue;
      const i = Math.max(0, Math.min(63, Math.round((x + 2) / 4 * 63)));
      ctx.beginPath();
      ctx.moveTo(x, -profile.w[i] * 0.86);
      ctx.lineTo(x, profile.w[i] * 0.86);
      strokePx(ctx, 1, s);
    }
    ctx.restore();
  }
  // Race number.
  const hasNumber = o.number !== null && o.number !== undefined && o.number !== '';
  const nScale = livery.numberScale || 1;
  if (hasNumber) {
    const img = livery.numberColor ? drawRoundel(o.number, '#0B0B0E', livery.numberColor) : drawRoundel(o.number, '#FFFFFF', INK);
    placeRoundels(ctx, def, s, nScale, (c, x, y, w, h) => c.drawImage(img, x, y, w, h));
  }
  // Swatches.
  const sw = { paint: paintHex, paint2: paint2Hex, glass: GLASS, trim: TRIM, chrome: CHROME, head: LENS.head, strip: LENS.strip, tail: LENS.tail };
  SWATCHES.forEach((name, i) => {
    ctx.fillStyle = sw[name];
    ctx.fillRect((256 + 32 * i) * s, 448 * s, 32 * s, 64 * s);
  });

  // ---- ORM ----
  ctx = out.orm.getContext('2d', { willReadFrequently: true });
  s = out.orm.width / 512;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = ormStyle(finish.roughness, metal, true);
  ctx.fillRect(0, 0, out.orm.width, out.orm.height);
  if (finish.flake) {
    const h = Math.round(448 * s);
    const img = ctx.getImageData(0, 0, out.orm.width, h);
    const rng = mulberry32(hash32(`flake:${def.id}`));
    const d = img.data;
    // Flake: per-texel roughness noise. One ORM texel is two pixels of the 512 px atlas (about 1.6 cm of car).
    for (let i = 1; i < d.length; i += 4) {
      d[i] = Math.max(0, Math.min(255, Math.round((finish.roughness + (rng.next() * 2 - 1) * finish.flake) * 255)));
    }
    ctx.putImageData(img, 0, 0);
  }
  for (const op of def.paintOps || []) {
    if (op.color !== 'trim') continue;
    ctx.fillStyle = ormStyle(0.6, 0, false);
    runOps(ctx, [op], s, env);
  }
  if (hasNumber) {
    ctx.fillStyle = ormStyle(0.4, 0, false);
    placeRoundels(ctx, def, s, nScale, (c, x, y, w, h) => { c.beginPath(); c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); c.fill(); });
  }
  const so = {
    paint: ormStyle(finish.roughness, metal, true), paint2: ormStyle(finish.roughness, metal, true),
    glass: ormStyle(0.05, 0.9, false), trim: ormStyle(0.6, 0, false), chrome: ormStyle(0.08, 1, false),
    head: ormStyle(0.15, 0, false), strip: ormStyle(0.2, 0, false), tail: ormStyle(0.15, 0, false),
  };
  SWATCHES.forEach((name, i) => {
    ctx.fillStyle = so[name];
    ctx.fillRect((256 + 32 * i) * s, 448 * s, 32 * s, 64 * s);
  });

  // ---- light mask ----
  ctx = out.mask.getContext('2d');
  s = out.mask.width / 512;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, out.mask.width, out.mask.height);
  if (finish.wire) {
    // Neon Wire: the car's construction lines glow (G channel), 3 px wide in this canvas.
    ctx.strokeStyle = '#00FF00';
    const px = 3 / s;
    for (const view of ['sideL', 'sideR']) {
      enterView(ctx, view, s);
      for (const k of ['yb', 'ys', 'yr']) { curvePath(ctx, profile.x, profile[k]); strokePx(ctx, px, s); }
      for (const w of wheels) { ctx.beginPath(); ctx.arc(w.x, w.r, w.r + 0.08, 0, Math.PI * 2); strokePx(ctx, px, s); }
      ctx.restore();
    }
    enterView(ctx, 'top', s);
    for (const k of ['w', 'wr']) for (const sign of [1, -1]) { curvePath(ctx, profile.x, profile[k].map((v) => v * 0.97), sign); strokePx(ctx, px, s); }
    ctx.restore();
    for (const view of ['front', 'rear']) {
      enterView(ctx, view, s);
      const i = view === 'front' ? 63 : 0;
      ctx.beginPath();
      ctx.rect(-profile.w[i] * 0.9, profile.yb[i] + 0.04, profile.w[i] * 1.8, Math.max(0.05, profile.ys[i] - profile.yb[i] - 0.08));
      strokePx(ctx, px, s);
      ctx.restore();
    }
  }
  const sm = { head: '#FF0000', strip: '#00FF00', tail: '#0000FF' };
  SWATCHES.forEach((name, i) => {
    ctx.fillStyle = sm[name] || '#000000';
    ctx.fillRect((256 + 32 * i) * s, 448 * s, 32 * s, 64 * s);
  });
  return { albedo: out.albedo, orm: out.orm, mask: out.mask, paintHex, paint2Hex };
}

// ---------------------------------------------------------------------------------------------------------------
// Wheel atlas (04 §5.10): 4 × 4 cells; rows 0–1 the eight spoke styles, rows 2–3 the same styles spin-blurred.
// ---------------------------------------------------------------------------------------------------------------

/** Spoke styles in atlas-cell order. */
export const WHEEL_STYLES = Object.freeze(['disc5', 'steel8', 'rally6', 'turbine10', 'deepdish5', 'blade7', 'aero', 'slick']);

/** Styles whose rim ring glows in the rail colour. */
export const WHEEL_GLOW_STYLES = Object.freeze(['aero', 'slick']);

const WHEEL_K = 0.94; // wheel radius 1 ↔ this fraction of the half cell (matches WHEEL_UV_SCALE in wheelGeom.js)

// Draw one wheel face. kind 'albedo' paints colours; kind 'orm' paints R = glow ring, G = roughness, B = metalness.
function drawWheelFace(g, style, R, kind) {
  const alb = kind === 'albedo';
  const tyre = alb ? '#14161B' : ormStyle(0.9, 0, false);
  const metalC = alb ? '#F2F4F8' : ormStyle(0.32, 0.9, false);
  const darkC = alb ? '#0A0B0E' : ormStyle(0.8, 0, false);
  const glowC = alb ? '#1A1C22' : 'rgb(255,90,0)';
  const ring = (r0, r1, col) => {
    g.fillStyle = col;
    g.beginPath();
    g.arc(0, 0, r1 * R, 0, Math.PI * 2);
    g.arc(0, 0, r0 * R, 0, Math.PI * 2, true);
    g.fill();
  };
  const discC = (r, col) => { g.fillStyle = col; g.beginPath(); g.arc(0, 0, r * R, 0, Math.PI * 2); g.fill(); };
  const spokes = (n, w0, w1, r0, r1, col, skew = 0) => {
    g.fillStyle = col;
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      g.save();
      g.rotate(a);
      g.beginPath();
      g.moveTo(r0 * R, -w0 * R);
      g.lineTo(r1 * R, -w1 * R + skew * R);
      g.lineTo(r1 * R, w1 * R + skew * R);
      g.lineTo(r0 * R, w0 * R);
      g.closePath();
      g.fill();
      g.restore();
    }
  };
  const holes = (n, rc, rh, col) => {
    g.fillStyle = col;
    for (let i = 0; i < n; i++) {
      const a = (i + 0.5) / n * Math.PI * 2;
      g.beginPath();
      g.arc(Math.cos(a) * rc * R, Math.sin(a) * rc * R, rh * R, 0, Math.PI * 2);
      g.fill();
    }
  };
  g.fillStyle = tyre;
  g.fillRect(-R / WHEEL_K - 1, -R / WHEEL_K - 1, 2 * R / WHEEL_K + 2, 2 * R / WHEEL_K + 2);
  if (alb) { ring(0.76, 0.79, '#1F2229'); }
  let lip = 0.70;
  switch (style) {
    case 'disc5':
      discC(lip, metalC); holes(5, 0.40, 0.115, darkC); ring(0.60, 0.635, alb ? '#C9CED8' : metalC); discC(0.15, alb ? '#DADDE4' : metalC);
      break;
    case 'steel8':
      discC(lip, metalC); ring(0.36, 0.56, alb ? '#D6DAE2' : metalC);
      g.fillStyle = darkC;
      for (let i = 0; i < 8; i++) { g.save(); g.rotate(i / 8 * Math.PI * 2); g.fillRect(0.40 * R, -0.045 * R, 0.13 * R, 0.09 * R); g.restore(); }
      discC(0.22, alb ? '#BFC4CE' : metalC); discC(0.08, darkC);
      break;
    case 'rally6':
      discC(lip, darkC); ring(0.60, lip, metalC); spokes(6, 0.10, 0.085, 0.10, 0.62, metalC); discC(0.20, metalC); discC(0.07, darkC);
      break;
    case 'turbine10':
      discC(lip, darkC); ring(0.62, lip, metalC); spokes(10, 0.045, 0.05, 0.16, 0.64, metalC, 0.14); discC(0.19, metalC);
      break;
    case 'deepdish5':
      discC(lip, metalC); discC(0.50, darkC); spokes(5, 0.12, 0.09, 0.08, 0.52, metalC); discC(0.17, metalC); discC(0.06, darkC);
      if (alb) ring(0.50, 0.53, '#B9BEC8');
      break;
    case 'blade7':
      discC(lip, darkC); ring(0.63, lip, metalC); spokes(7, 0.03, 0.075, 0.12, 0.65, metalC, -0.10); discC(0.14, metalC);
      break;
    case 'aero':
      discC(lip, metalC); ring(0.58, 0.655, glowC);
      g.fillStyle = darkC;
      for (let i = 0; i < 12; i++) { g.save(); g.rotate(i / 12 * Math.PI * 2); g.fillRect(0.30 * R, -0.02 * R, 0.20 * R, 0.04 * R); g.restore(); }
      discC(0.13, darkC);
      break;
    default: // slick
      lip = 0.62;
      discC(0.66, tyre); discC(lip, darkC); ring(0.545, lip, glowC); spokes(5, 0.07, 0.05, 0.10, 0.55, metalC); discC(0.20, metalC); discC(0.10, darkC);
      if (alb) { g.fillStyle = '#E94B4B'; g.beginPath(); g.arc(0, 0, 0.055 * R, 0, Math.PI * 2); g.fill(); }
      break;
  }
}

/**
 * Paint the wheel atlas: albedo (sRGB) and ORM-like data (R = glow ring, G = roughness, B = metalness and tint mask).
 * @param {number} [size] atlas edge in pixels (default 512: 128 px cells)
 * @returns {{albedo: HTMLCanvasElement, orm: HTMLCanvasElement}}
 */
export function paintWheelAtlas(size = 512) {
  const out = { albedo: makeCanvas(size, size), orm: makeCanvas(size, size) };
  const cell = size / 4;
  const R = cell / 2 * WHEEL_K;
  for (const kind of ['albedo', 'orm']) {
    const ctx = out[kind].getContext('2d');
    ctx.fillStyle = kind === 'albedo' ? '#14161B' : ormStyle(0.9, 0, false);
    ctx.fillRect(0, 0, size, size);
    WHEEL_STYLES.forEach((style, i) => {
      const tile = makeCanvas(cell, cell);
      const g = tile.getContext('2d');
      g.translate(cell / 2, cell / 2);
      drawWheelFace(g, style, R, kind);
      const cx = (i % 4) * cell;
      const cy = Math.floor(i / 4) * cell;
      ctx.drawImage(tile, cx, cy);
      // Spin blur: the sharp face averaged over a 30° sweep.
      const blur = makeCanvas(cell, cell);
      const b = blur.getContext('2d');
      const steps = 12;
      for (let k = 0; k < steps; k++) {
        b.save();
        b.globalAlpha = 1 / (k + 1);
        b.translate(cell / 2, cell / 2);
        b.rotate(k / steps * Math.PI / 6);
        b.drawImage(tile, -cell / 2, -cell / 2);
        b.restore();
      }
      ctx.drawImage(blur, cx, cy + 2 * cell);
    });
  }
  return out;
}
