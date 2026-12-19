// Voltline UI — the icon set (04 §2.3): inline SVG on a 24 grid, 2 px round-capped strokes, no fills except state
// dots (and the filled star, which is a state). The 22 required icons plus the extras the screens need.

import { s } from './dom.js';

// Each entry: list of [tag, attrs]. Paths are stroked unless the attrs say fill.
const P = (d) => ['path', { d }];
const C = (cx, cy, r, fill = false) => ['circle', { cx, cy, r, ...(fill ? { fill: 'currentColor', stroke: 'none' } : {}) }];
const STAR_D = 'M12 3.2l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.5l6-.8z';

const ICONS = {
  // ---- the 22 of 04 §2.3 ----
  play: [P('M8 4.8v14.4L19.5 12z')],
  pause: [P('M9 5v14M15 5v14')],
  back: [P('M15 4.5L7.5 12l7.5 7.5')],
  close: [P('M6 6l12 12M18 6L6 18')],
  gear: [C(12, 12, 3), P('M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8'), C(12, 12, 6.6)],
  coin: [C(12, 12, 9), P('M8.6 8.6L12 15.6l3.4-7')],
  star: [['path', { d: STAR_D, fill: 'currentColor' }]],
  'star-empty': [P(STAR_D)],
  lock: [['rect', { x: 5, y: 10.5, width: 14, height: 10, rx: 1.5 }], P('M8 10.5V8a4 4 0 0 1 8 0v2.5'), C(12, 15.5, 1.3, true)],
  bolt: [P('M13.5 2.5L5 13.5h6l-1 8 8.5-11h-6z')],
  'lane-left': [P('M9.5 6.5L4 12l5.5 5.5M4 12h11.5M20 4.5v15')],
  'lane-right': [P('M14.5 6.5L20 12l-5.5 5.5M20 12H8.5M4 4.5v15')],
  flag: [P('M5.5 21V3.5M5.5 4.5h12l-2.5 4 2.5 4h-12')],
  stopwatch: [C(12, 13.5, 7.5), P('M12 13.5V9.5M9.5 2.5h5M12 2.5v3.5M18.2 6.6l1.6-1.6')],
  trophy: [P('M7.5 3.5h9V9a4.5 4.5 0 0 1-9 0zM7.5 5.5H4.5a3.5 3.5 0 0 0 3.6 4.4M16.5 5.5h3a3.5 3.5 0 0 1-3.6 4.4M12 13.5V17M8 21h8M9.5 17h5v4h-5z')],
  wrench: [P('M14.6 5.2a4.2 4.2 0 0 0-5.3 5.5L3.8 16.2l3.9 3.9 5.5-5.5a4.2 4.2 0 0 0 5.5-5.3l-2.7 2.7-2.6-.6-.6-2.6z')],
  palette: [P('M12 3a9 9 0 1 0 0 18c1.2 0 1.7-.9 1.3-1.8-.5-1.1.2-2.6 1.7-2.6H17a4 4 0 0 0 4-4C21 7.3 17 3 12 3z'), C(7.5, 11.5, 1.3, true), C(10.2, 7.4, 1.3, true), C(15, 7.4, 1.3, true)],
  sliders: [P('M4 7h9.5M18.5 7H20M4 17h3.5M12.5 17H20'), C(16, 7, 2.5), C(10, 17, 2.5)],
  calendar: [['rect', { x: 3.5, y: 5, width: 17, height: 15.5, rx: 1.5 }], P('M3.5 10h17M8 3v4M16 3v4'), C(12, 15, 1.4, true)],
  flame: [P('M12 2.8c.8 4 6.5 6 6.5 11.2a6.5 6.5 0 0 1-13 0c0-3 1.8-4.4 2.3-6.6 1.5 1.1 2.2 2.6 2.2 4.4 1.8-1.8 2.7-5.2 2-9z')],
  shield: [P('M12 2.8l8 3.2v6c0 5-3.4 8.2-8 9.4-4.6-1.2-8-4.4-8-9.4V6z')],
  share: [C(6, 12, 2.6), C(18, 5.5, 2.6), C(18, 18.5, 2.6), P('M8.3 10.8l7.4-4M8.3 13.2l7.4 4')],
  // ---- extras ----
  home: [P('M3.5 11.5L12 4l8.5 7.5M6 9.5V20h12V9.5'), P('M10 20v-5h4v5')],
  chevron: [P('M9 4.5l7.5 7.5L9 19.5')],
  check: [P('M4.5 12.5l5 5L19.5 7')],
  retry: [P('M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4h4')],
  map: [P('M3.5 6l5.5-2.5 6 2.5 5.5-2.5V18l-5.5 2.5-6-2.5-5.5 2.5zM9 3.5v14.5M15 6v14.5')],
  car: [P('M3 15.5v-3l2.5-1 2.5-4h7.5l3 4 2.5.8v3.2zM3 15.5h18'), C(7.5, 16, 2), C(16.5, 16, 2)],
  ghost: [P('M5.5 20.5V11a6.5 6.5 0 0 1 13 0v9.5l-2.2-1.6-2.1 1.6-2.2-1.6-2.2 1.6-2.1-1.6z'), C(9.8, 11, 1.2, true), C(14.2, 11, 1.2, true)],
  users: [C(8.5, 8, 3.2), C(16.5, 9, 2.6), P('M2.8 20c.6-3.6 3-5.5 5.7-5.5s5.1 1.9 5.7 5.5M14.8 14.6c3 0 5.6 1.6 6.4 5.4')],
  user: [C(12, 8, 4), P('M4.5 20.5c1-4.4 3.9-6.3 7.5-6.3s6.5 1.9 7.5 6.3')],
  target: [C(12, 12, 8.5), C(12, 12, 4.5), C(12, 12, 1.2, true)],
  info: [C(12, 12, 9), P('M12 11v6'), C(12, 7.6, 1.2, true)],
  sound: [P('M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11')],
  elim: [P('M5 5l7 6 7-6M5 12l7 6 7-6')],
  duel: [P('M3.5 8h13l-3-3M20.5 16h-13l3 3')],
  rush: [P('M4.5 6l6 6-6 6M12.5 6l6 6-6 6')],
  edge: [P('M3 15c3 0 4-7 7-7s3 7 6 7 3-4 5-4'), C(19, 6, 1.4, true), C(15.5, 4, 1, true)],
  grid: [['rect', { x: 4, y: 4, width: 6.5, height: 6.5 }], ['rect', { x: 13.5, y: 4, width: 6.5, height: 6.5 }], ['rect', { x: 4, y: 13.5, width: 6.5, height: 6.5 }], ['rect', { x: 13.5, y: 13.5, width: 6.5, height: 6.5 }]],
  medal: [C(12, 15, 5.5), P('M8.5 3.5l2.2 6.8M15.5 3.5l-2.2 6.8M7 3.5h10')],
  rank: [P('M12 3l8 4.5v9L12 21l-8-4.5v-9z'), P('M8.5 13.5L12 10l3.5 3.5')],
  spark: [P('M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M6 18l3-3M15 9l3-3')],
  plus: [P('M12 5v14M5 12h14')],
  minus: [P('M5 12h14')],
};

/** Names of every icon in the set. */
export const ICON_NAMES = Object.freeze(Object.keys(ICONS));

/**
 * An icon as inline SVG.
 * @param {string} name one of ICON_NAMES (unknown names draw an empty box)
 * @param {{size?:number|string, cls?:string, title?:string}} [opts] size in CSS units (default 1em)
 * @returns {SVGElement}
 */
export function icon(name, opts = {}) {
  const parts = ICONS[name] || [['rect', { x: 5, y: 5, width: 14, height: 14 }]];
  const size = opts.size === undefined ? '1em' : (typeof opts.size === 'number' ? `${opts.size}px` : opts.size);
  const svg = s('svg', {
    class: `vl-icon ${opts.cls || ''}`.trim(), viewBox: '0 0 24 24', width: size, height: size,
    fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': opts.title ? null : 'true', role: opts.title ? 'img' : null, focusable: 'false',
  });
  if (opts.title) svg.appendChild(s('title', null, opts.title));
  for (const [tag, attrs] of parts) svg.appendChild(s(tag, attrs));
  return svg;
}

/** Icon per event mode. */
export const MODE_ICONS = Object.freeze({
  RACE: 'flag', ELIM: 'elim', DUEL: 'duel', TA: 'stopwatch', EDGE: 'edge', RUSH: 'rush',
});
