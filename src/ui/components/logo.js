// Voltline UI — the neon-tube monoline wordmark (04 §2.4), built from polylines so it needs no font.
// Cap height 1, x right, y up; glyph boxes 0.28 apart; the whole word sheared x' = x + 0.21·y.
// Three passes back to front: glow (0.50 wide, 22 % alpha, blurred), tube (0.15), core (0.05 white 90 %).

import { s } from './dom.js';

const GLYPHS = {
  V: { w: 0.70, lines: [[[0, 1], [0.35, 0], [0.70, 1]]] },
  O: { w: 0.70, lines: [[[0.15, 0], [0.55, 0], [0.70, 0.15], [0.70, 0.85], [0.55, 1], [0.15, 1], [0, 0.85], [0, 0.15], [0.15, 0]]] },
  L: { w: 0.50, lines: [[[0, 1], [0, 0], [0.50, 0]]] },
  T: { w: 0.60, lines: [[[0, 1], [0.60, 1]], [[0.30, 1], [0.30, 0]]] },
  I: { w: 0.00, lines: [[[0, 1], [0, 0]]] },
  N: { w: 0.60, lines: [[[0, 0], [0, 1], [0.60, 0], [0.60, 1]]] },
  E: { w: 0.50, lines: [[[0.50, 1], [0, 1], [0, 0], [0.50, 0]], [[0, 0.5], [0.40, 0.5]]] },
};
const WORD = 'VOLTLINE';
const GAP = 0.28;
const SHEAR = 0.21;
const LINE_Y = -0.32;
const LINE_X0 = -0.4;
const LINE_X1 = 6.5;
const DOT_R = 0.09;

let uid = 0;

function pt(x, y) {
  // shear, then flip y for SVG (y down)
  return `${(x + SHEAR * y).toFixed(4)},${(-y).toFixed(4)}`;
}

/**
 * Polylines of the wordmark in logo units, per glyph (for canvas copies: gantry board, showroom wall).
 * @returns {{glyphs:Array<{ch:string, lines:number[][][]}>, line:number[][], dot:number[]}} sheared, y up
 */
export function logoGeometry() {
  let x = 0;
  const glyphs = [];
  for (const ch of WORD) {
    const g = GLYPHS[ch];
    glyphs.push({ ch, lines: g.lines.map((l) => l.map(([gx, gy]) => [x + gx + SHEAR * gy, gy])) });
    x += g.w + GAP;
  }
  return {
    glyphs,
    line: [[LINE_X0 + SHEAR * LINE_Y, LINE_Y], [LINE_X1 + SHEAR * LINE_Y, LINE_Y]],
    dot: [LINE_X1 + SHEAR * LINE_Y, LINE_Y, DOT_R],
  };
}

/**
 * The wordmark as inline SVG.
 * @param {{compact?:boolean, animate?:boolean, cls?:string, title?:string}} [opts]
 *   compact: the V over a short piece of the line with the dot (small sizes);
 *   animate: the 2.4 s power-on (line strokes left to right, then each letter lights with a 2-frame flicker)
 * @returns {SVGElement}
 */
export function logo(opts = {}) {
  const id = `vlg${++uid}`;
  const compact = !!opts.compact;
  const word = compact ? 'V' : WORD;
  const vb = compact ? '-0.45 -1.35 1.65 1.95' : '-0.85 -1.35 7.75 2.0';
  const svg = s('svg', {
    class: `vl-logo ${opts.animate ? 'vl-logo--anim' : ''} ${opts.cls || ''}`.trim(),
    viewBox: vb, role: 'img', 'aria-label': opts.title || 'Voltline', preserveAspectRatio: 'xMidYMid meet',
  });
  svg.appendChild(s('defs', null,
    s('filter', { id: `${id}b`, filterUnits: 'userSpaceOnUse', x: -1.5, y: -2.5, width: 10, height: 4.5 },
      s('feGaussianBlur', { stdDeviation: 0.12 }))));

  const lineX1 = compact ? 1.05 : LINE_X1;
  const line = `M${pt(LINE_X0, LINE_Y)} L${pt(lineX1, LINE_Y)}`;
  const [dx, dy] = pt(lineX1, LINE_Y).split(',').map(Number);

  let x = 0;
  const letters = [];
  for (const ch of word) {
    const g = GLYPHS[ch];
    const d = g.lines.map((l) => `M${l.map(([gx, gy]) => pt(x + gx, gy)).join(' L')}`).join(' ');
    letters.push({ ch, d, volt: ch === 'V' && letters.length === 0 });
    x += g.w + GAP;
  }

  const passes = [
    { w: 0.50, glow: true },
    { w: 0.15 },
    { w: 0.05, core: true },
  ];
  const common = { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  // the line and its dot
  const lineG = s('g', { class: 'vl-logo__line' });
  for (const p of passes) {
    const stroke = p.core ? 'rgba(255,255,255,0.9)' : 'var(--vl-arc)';
    lineG.appendChild(s('path', {
      ...common, d: line, stroke, 'stroke-width': p.w, opacity: p.glow ? 0.22 : null,
      filter: p.glow ? `url(#${id}b)` : null, pathLength: 1, class: 'vl-logo__stroke',
    }));
  }
  lineG.appendChild(s('circle', { cx: dx, cy: dy, r: DOT_R * 2.6, fill: 'var(--vl-volt)', opacity: 0.28, filter: `url(#${id}b)`, class: 'vl-logo__dot' }));
  lineG.appendChild(s('circle', { cx: dx, cy: dy, r: DOT_R, fill: 'var(--vl-volt)', class: 'vl-logo__dot' }));
  svg.appendChild(lineG);

  letters.forEach((l, i) => {
    const g = s('g', { class: 'vl-logo__glyph', style: `--g:${i}` });
    for (const p of passes) {
      let stroke;
      if (p.core) stroke = 'rgba(255,255,255,0.9)';
      else if (p.glow) stroke = l.volt ? 'var(--vl-volt)' : 'var(--vl-arc)';
      else stroke = l.volt ? 'var(--vl-volt)' : 'var(--vl-text)';
      g.appendChild(s('path', {
        ...common, d: l.d, stroke, 'stroke-width': p.w, opacity: p.glow ? 0.4 : null,
        filter: p.glow ? `url(#${id}b)` : null,
      }));
    }
    svg.appendChild(g);
  });
  return svg;
}
