// Voltline UI — the circuit outline of a real layout as a neon line (hub hero, event card, league header, results).
// Geometry comes from the compiled track (src/core, cached there); the simplified outline is cached here per variant.
// Strokes use `vector-effect: non-scaling-stroke`, so the tube is the same thickness at every size.

import { getTrack } from '../../core/index.js';
import { s } from './dom.js';

const cache = new Map();
const SIZE = 100;         // the longer side of the outline, in viewBox units
const PAD = 7;            // room for the glow stroke, the start tick and the arrow

function fx(n) {
  return (Math.round(n * 10) / 10).toString();
}

function pathOf(pts, close) {
  if (pts.length < 2) return '';
  let d = `M${fx(pts[0][0])} ${fx(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) d += `L${fx(pts[i][0])} ${fx(pts[i][1])}`;
  return close ? `${d}Z` : d;
}

/**
 * The simplified outline of a layout, in viewBox units (y down), cached per variant.
 * @param {{id:string, reverse?:boolean, mirror?:boolean}} ref as in `eventConfig(id).track` / `meta.slotTrack(slotKey)`
 * @returns {{w:number, h:number, d:string, corners:Array<{d:string, severity:number}>,
 *   bridges:Array<{d:string}>, start:{x:number, y:number, tx:number, ty:number}, lengthM:number, lanes:number,
 *   maxSeverity:number}|null} null when the layout does not exist
 */
export function trackOutline(ref) {
  if (!ref || !ref.id) return null;
  const key = `${ref.id}:${ref.reverse ? 'r' : ''}${ref.mirror ? 'm' : ''}`;
  if (cache.has(key)) return cache.get(key);
  let out = null;
  try {
    const t = getTrack(ref.id, { reverse: !!ref.reverse, mirror: !!ref.mirror });
    const b = t.bounds;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanY = Math.max(1, b.maxY - b.minY);
    const k = SIZE / Math.max(spanX, spanY);
    const at = (i) => {
      const j = ((i % t.N) + t.N) % t.N;
      return [(t.x[j] - b.minX) * k, (b.maxY - t.y[j]) * k];
    };
    const idx = (st) => Math.round(st / t.ds);
    const run = (s0, s1, step) => {
      let i0 = idx(s0);
      let i1 = idx(s1);
      if (i1 <= i0) i1 += t.N;
      const pts = [];
      for (let i = i0; i < i1; i += step) pts.push(at(i));
      pts.push(at(i1));
      return pts;
    };
    const step = Math.max(2, Math.round(t.N / 150));
    const all = [];
    for (let i = 0; i < t.N; i += step) all.push(at(i));
    const p0 = at(0);
    const p1 = at(Math.max(2, Math.round(4 / t.ds)));
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
    let maxSeverity = 0;
    const corners = (t.corners || []).map((c) => {
      maxSeverity = Math.max(maxSeverity, c.severity || 0);
      return { d: pathOf(run(c.s0, c.s1, Math.max(1, step >> 1)), false), severity: c.severity || 1 };
    });
    const bridges = (t.bridges || []).map((br) => {
      const mid = Number.isFinite(br.sUpper) ? br.sUpper : (br.upper[0] + br.upper[1]) / 2;
      return { d: pathOf(run(mid - 16, mid + 16, 2), false) };
    });
    out = {
      w: spanX * k, h: spanY * k, d: pathOf(all, true), corners, bridges,
      start: { x: p0[0], y: p0[1], tx: (p1[0] - p0[0]) / len, ty: (p1[1] - p0[1]) / len },
      lengthM: t.L, lanes: t.lanes, maxSeverity,
    };
  } catch (e) {
    out = null;
  }
  cache.set(key, out);
  return out;
}

/**
 * The circuit as inline SVG: glow, tube, optional severity-coloured corners, bridge over / under, start line and a
 * direction arrow. Colour comes from `--accent` (CSS), severity colours from the `--vl-sev-n` tokens.
 * @param {{id:string, reverse?:boolean, mirror?:boolean}} ref
 * @param {{detail?:boolean, cls?:string, label?:string}} [o] detail: colour the corners by severity 1–5
 * @returns {SVGElement|null} null when the layout is unknown (callers simply leave the map out)
 */
export function trackMap(ref, o = {}) {
  const g = trackOutline(ref);
  if (!g) return null;
  const svg = s('svg', {
    class: `vl-tmap ${o.detail ? 'vl-tmap--detail' : ''} ${o.cls || ''}`.trim(),
    viewBox: `${-PAD} ${-PAD} ${fx(g.w + 2 * PAD)} ${fx(g.h + 2 * PAD)}`,
    preserveAspectRatio: 'xMidYMid meet', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    role: o.label ? 'img' : null, 'aria-label': o.label || null, 'aria-hidden': o.label ? null : 'true', focusable: 'false',
  });
  svg.appendChild(s('path', { class: 'vl-tmap__glow', d: g.d }));
  svg.appendChild(s('path', { class: 'vl-tmap__line', d: g.d }));
  if (o.detail) for (const c of g.corners) svg.appendChild(s('path', { class: `vl-tmap__c vl-tmap__c${c.severity}`, d: c.d }));
  for (const br of g.bridges) {
    svg.appendChild(s('path', { class: 'vl-tmap__gap', d: br.d }));
    svg.appendChild(s('path', { class: 'vl-tmap__line', d: br.d }));
  }
  // start / finish tick across the track and a chevron pointing the way round
  const { x, y, tx, ty } = g.start;
  const nx = -ty;
  const ny = tx;
  const tick = 4.2;
  svg.appendChild(s('path', { class: 'vl-tmap__start', d: `M${fx(x - nx * tick)} ${fx(y - ny * tick)}L${fx(x + nx * tick)} ${fx(y + ny * tick)}` }));
  const ax = x + tx * 9;
  const ay = y + ty * 9;
  const a = 3.4;
  svg.appendChild(s('path', {
    class: 'vl-tmap__dir',
    d: `M${fx(ax - tx * a + nx * a)} ${fx(ay - ty * a + ny * a)}L${fx(ax + tx * a)} ${fx(ay + ty * a)}L${fx(ax - tx * a - nx * a)} ${fx(ay - ty * a - ny * a)}`,
  }));
  return svg;
}
