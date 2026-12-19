// Voltline render — the render parameters (`params`) of every cosmetic id in 02 §7 (values: 04 §5.7).
// Pure data and pure functions: no Three.js, no DOM, importable in Node (src/meta may merge these into its catalog).
//
// Ids are namespaced by kind: paint.*, finish.*, livery.*, rail.*, spark.*, trail.*. Every resolver also accepts a
// raw params object (AI roster looks) and never throws on an unknown id: it returns the kind's default.

import { CAR_DEF_IDS } from './geom/carDefs.js';

const paint = (color, o) => Object.freeze({ color, shiftTo: null, shiftAmt: 0, metal: 0, ...o });

const SEASON = [
  ['jan_frost', '#DCEBFA'], ['feb_rosewood', '#8E3B4F'], ['mar_sprout', '#8FD14F'], ['apr_rainfall', '#5F8FB8'],
  ['may_meadow', '#3FBF6F'], ['jun_solstice', '#FFD447'], ['jul_ember', '#E2471C'], ['aug_dune', '#D8B27A'],
  ['sep_harvest', '#C98A1E'], ['oct_smoke', '#6E6A72'], ['nov_slate', '#4A5568'], ['dec_evergreen', '#1F6B45'],
];

/** Paint params by id: `{ color, shiftTo, shiftAmt, metal }` (40 paints). */
export const PAINTS = Object.freeze({
  // Free
  'paint.volt_yellow': paint('#F4E61E'), 'paint.signal_red': paint('#E3262E'), 'paint.cobalt': paint('#1F4FD8'),
  'paint.bone_white': paint('#EDE8DC'), 'paint.graphite': paint('#3A3E48'), 'paint.leaf_green': paint('#3FA63A'),
  // Coins
  'paint.tangerine': paint('#FF7A1A'), 'paint.teal': paint('#12A5A0'), 'paint.violet': paint('#7A3FE0'),
  'paint.hot_pink': paint('#FF3D9A'), 'paint.sky_blue': paint('#56B8FF'), 'paint.burgundy': paint('#7A1230'),
  'paint.mint': paint('#8EF0C8'), 'paint.copper': paint('#C0703A', { metal: 0.5 }),
  'paint.midnight_blue': paint('#101B4A'), 'paint.pearl_white': paint('#F6F4EE', { shiftTo: '#CFE3FF', shiftAmt: 0.5 }),
  // League mastery
  'paint.workbench_amber': paint('#FFB33A'), 'paint.neon_fuchsia': paint('#F218C8'),
  'paint.skyline_indigo': paint('#3B2FB8'), 'paint.canyon_rust': paint('#B5472A'),
  'paint.glacier_mint': paint('#9FF5E6', { shiftTo: '#BFD8FF', shiftAmt: 0.5 }),
  'paint.grand_prix_gold': paint('#E8B62A', { metal: 0.7 }),
  // Rival 6 / all stars
  'paint.champion_black': paint('#0B0B0E', { metal: 0.2 }), 'paint.volt_chrome': paint('#D9FF3A', { metal: 1.0 }),
  // Streak
  'paint.sunrise_coral': paint('#FF6F61'), 'paint.deep_teal': paint('#0B5D66'),
  'paint.ultraviolet': paint('#5B1FFF', { shiftTo: '#C81FFF', shiftAmt: 0.6 }),
  'paint.polar_shift': paint('#19C8B4', { shiftTo: '#7A3FE0', shiftAmt: 1.0 }),
  // Season, January to December
  ...Object.fromEntries(SEASON.map(([k, c]) => [`paint.${k}`, paint(c)])),
});

/** Season paint ids, January first (02 §8.5 grants `SEASON_PAINT_IDS[month − 1]`). */
export const SEASON_PAINT_IDS = Object.freeze(SEASON.map(([k]) => `paint.${k}`));

/** Finish params by id: `{ roughness, metalness, env, flake, pearl, chrome, wire }` (6 finishes). */
export const FINISHES = Object.freeze({
  'finish.gloss': Object.freeze({ roughness: 0.22, metalness: 0.10, env: 1.0 }),
  'finish.matte': Object.freeze({ roughness: 0.75, metalness: 0.0, env: 0.35 }),
  'finish.metallic': Object.freeze({ roughness: 0.32, metalness: 0.85, env: 1.2, flake: 0.08 }),
  'finish.pearlescent': Object.freeze({ roughness: 0.25, metalness: 0.35, env: 1.1, pearl: 0.7 }),
  'finish.chrome': Object.freeze({ roughness: 0.06, metalness: 1.0, env: 1.6, chrome: 0.30 }),
  'finish.neon_wire': Object.freeze({ roughness: 0.50, metalness: 0.0, env: 0.4, wire: true, albedo: '#07080C' }),
});

const bandZ = (z0, z1) => ({ op: 'bandZ', views: ['top', 'front', 'rear'], z0, z1 });

const FORK = [
  [[1.8, 0.5], [1.25, 0.58], [0.9, 0.46], [0.3, 0.66], [-0.35, 0.56], [-1.15, 0.74]],
  [[1.8, 0.5], [1.1, 0.44], [0.55, 0.52], [-0.1, 0.4], [-0.8, 0.5], [-1.75, 0.42]],
  [[1.8, 0.5], [1.3, 0.36], [0.7, 0.4], [0.2, 0.28], [-0.5, 0.34], [-1.3, 0.24]],
];
const FORK_TOP = [[1.85, 0.06], [1.3, 0.2], [0.95, 0.12], [0.35, 0.34], [-0.4, 0.26], [-1.3, 0.48]];

// Right-angled traces on a 0.15 m grid, each ending in a pad. `[view, points]`; top-view points are [x, z].
const TRACES = [
  ['side', [[-1.65, 0.45], [-1.2, 0.45], [-1.2, 0.6], [-0.75, 0.6]]],
  ['side', [[-1.5, 0.3], [-0.9, 0.3], [-0.9, 0.45], [-0.45, 0.45]]],
  ['side', [[-0.6, 0.75], [-0.15, 0.75], [-0.15, 0.6], [0.45, 0.6]]],
  ['side', [[-0.3, 0.3], [0.3, 0.3], [0.3, 0.45], [0.9, 0.45]]],
  ['side', [[0.6, 0.6], [1.05, 0.6], [1.05, 0.45], [1.5, 0.45]]],
  ['side', [[0.45, 0.3], [1.2, 0.3], [1.2, 0.36], [1.65, 0.36]]],
  ['side', [[-1.8, 0.6], [-1.5, 0.6], [-1.5, 0.75], [-1.05, 0.75]]],
  ['top', [[-1.8, -0.3], [-1.2, -0.3], [-1.2, -0.6], [-0.6, -0.6]]],
  ['top', [[-1.65, 0.15], [-0.9, 0.15], [-0.9, 0.45], [-0.3, 0.45]]],
  ['top', [[-0.45, -0.15], [0.15, -0.15], [0.15, -0.45], [0.75, -0.45]]],
  ['top', [[0.0, 0.3], [0.6, 0.3], [0.6, 0.6], [1.2, 0.6]]],
  ['top', [[0.9, -0.15], [1.35, -0.15], [1.35, -0.45], [1.8, -0.45]]],
  ['top', [[1.05, 0.15], [1.5, 0.15], [1.5, 0.3], [1.85, 0.3]]],
  ['top', [[-1.5, 0.6], [-1.05, 0.6], [-1.05, 0.3], [-0.6, 0.3]]],
];

const GLOBAL_LIVERIES = {
  'livery.solid': { ops: [] },
  'livery.centre_stripe': { ops: [bandZ(-0.18, 0.18)] },
  'livery.twin_stripe': { ops: [bandZ(0.10, 0.34), bandZ(-0.34, -0.10)] },
  'livery.side_flash': { ops: [{ op: 'poly', views: ['side'], pts: [[-1.9, 0.30], [1.6, 0.55], [1.9, 0.62], [-1.9, 0.55]] }] },
  'livery.half_split': { ops: [bandZ(0, 1.2), { op: 'fill', views: ['sideR'] }] },
  'livery.chequer_band': { ops: [{ op: 'chequer', views: ['side', 'top'], x0: -1.25, x1: -0.65, size: 0.20 }] },
  'livery.bolt': {
    ops: [
      { op: 'poly', views: ['side'], pts: [[-1.6, 0.75], [-0.3, 0.75], [-0.6, 0.55], [0.9, 0.55], [-0.9, 0.25], [-0.5, 0.48], [-1.9, 0.48]] },
      { op: 'polyTop', views: ['top'], fit: [0.9, 1.9, -0.4, 0.4],
        pts: [[-1.6, 0.75], [-0.3, 0.75], [-0.6, 0.55], [0.9, 0.55], [-0.9, 0.25], [-0.5, 0.48], [-1.9, 0.48]] },
    ],
  },
  'livery.fade': { ops: [{ op: 'fade', views: ['top', 'side', 'front', 'rear'] }] },
  'livery.pinstripe_grid': { ops: [{ op: 'grid', views: ['top', 'side', 'front', 'rear'], step: 0.30, px: 1.5 }] },
  'livery.hazard': { ops: [{ op: 'hazard', views: ['top', 'side', 'rear'], x1: -0.7, on: 0.22, off: 0.22 }] },
  'livery.mesa_bands': { ops: [{ op: 'bandY', views: ['side', 'front', 'rear'], bands: [[0.18, 0.30], [0.36, 0.42], [0.50, 0.64]] }] },
  'livery.lightning_fork': {
    ops: [
      { op: 'lines', views: ['side'], px: 2.5, lines: FORK },
      { op: 'linesTop', views: ['top'], px: 2.5, lines: [FORK_TOP, FORK_TOP.map(([x, z]) => [x, -z])] },
    ],
  },
  'livery.circuit_trace': { ops: [{ op: 'traces', views: ['top', 'side'], px: 2, pad: 5, traces: TRACES }] },
};

const perCar = {};
for (const id of CAR_DEF_IDS) {
  perCar[`livery.works.${id}`] = { car: id, numberScale: 1.3, ops: [{ op: 'works', views: ['side', 'front', 'rear'], y: 0.45, px: 3 }] };
  perCar[`livery.master.${id}`] = {
    car: id, forcePaint: '#0B0B0E', lineColor: '#E8B62A', numberColor: '#E8B62A',
    ops: [{ op: 'master', views: ['side', 'top'], px: 2 }],
  };
}

/** Livery params by id: `{ ops, car?, forcePaint?, lineColor?, numberColor?, numberScale? }` (13 global + 2 per car). */
export const LIVERIES = Object.freeze({ ...GLOBAL_LIVERIES, ...perCar });

const rail = (color, anim = null, period = 0, o) => Object.freeze({ color, anim, period, ...o });

/** Rail-glow params by id: `{ color, anim, period }` (15). */
export const RAILS = Object.freeze({
  'rail.cyan': rail('#2DE2FF'), 'rail.white': rail('#F3F6FF'), 'rail.magenta': rail('#FF3DAE'),
  'rail.orange': rail('#FF8A1F'), 'rail.violet': rail('#9B6CFF'), 'rail.red': rail('#FF3344'),
  'rail.gold': rail('#FFC83D'), 'rail.ice_blue': rail('#A8E8FF'),
  'rail.lamp_amber': rail('#FFB347'), 'rail.rooftop_ultraviolet': rail('#7A3CFF'), 'rail.lime': rail('#B8FF3D'),
  'rail.rainbow_cycle': rail('#FF3D3D', 'rainbow', 4),
  'rail.slow_pulse_cyan': rail('#2DE2FF', 'pulse', 2.4, { lo: 0.55, hi: 0.45 }),
  'rail.pulse_white': rail('#F3F6FF', 'pulse', 1.2, { lo: 0.60, hi: 0.40 }),
  'rail.heartbeat_red': rail('#FF3344', 'heartbeat', 1.1),
});

const spark = (core, tail, style) => Object.freeze({ core, tail, style });

/** Spark params by id: `{ core, tail, style }` (12). `tail: null` means a random hue per particle. */
export const SPARKS = Object.freeze({
  'spark.white_gold': spark('#FFFFFF', '#FFC83D', 'streak'),
  'spark.blue': spark('#E8F6FF', '#3D8BFF', 'streak'), 'spark.green': spark('#F0FFE8', '#3DFF6A', 'streak'),
  'spark.pink': spark('#FFF0F8', '#FF4FB0', 'streak'), 'spark.purple': spark('#F6EEFF', '#9B4DFF', 'streak'),
  'spark.red': spark('#FFEDE8', '#FF3322', 'streak'),
  'spark.arcade_magenta': spark('#FFE8FF', '#FF2FE0', 'star'),
  'spark.glacier_ice': spark('#FFFFFF', '#8FE9FF', 'shard'),
  'spark.ember_orange': spark('#FFF2D8', '#FF6A1F', 'ember'),
  'spark.prismatic': spark('#FFFFFF', null, 'prism'),
  'spark.starlight': spark('#FFFFFF', '#CFE0FF', 'star'),
  'spark.gold_leaf': spark('#FFF6D0', '#E8B62A', 'leaf'),
});

/** Boost-trail params by id (stretch slot): `{ color }` (8). */
export const TRAILS = Object.freeze({
  'trail.cyan': Object.freeze({ color: '#2DE2FF' }), 'trail.white': Object.freeze({ color: '#F3F6FF' }),
  'trail.magenta': Object.freeze({ color: '#FF3DAE' }), 'trail.volt': Object.freeze({ color: '#D9FF3A' }),
  'trail.amber': Object.freeze({ color: '#FFAA1F' }), 'trail.violet': Object.freeze({ color: '#9B6CFF' }),
  'trail.red': Object.freeze({ color: '#FF4258' }), 'trail.ice': Object.freeze({ color: '#A8E8FF' }),
});

/** Every cosmetic id that has render params, mapped to them (titles have none). */
export const COSMETIC_PARAMS = Object.freeze({ ...PAINTS, ...FINISHES, ...LIVERIES, ...RAILS, ...SPARKS, ...TRAILS });

// Tolerated spellings: the month's plain name or number for season paints.
const ALIASES = {};
SEASON.forEach(([k], i) => {
  ALIASES[`paint.${k.slice(4)}`] = `paint.${k}`;
  ALIASES[`paint.season_${i + 1}`] = `paint.${k}`;
  ALIASES[`paint.season_${String(i + 1).padStart(2, '0')}`] = `paint.${k}`;
});

/**
 * Render params of a cosmetic id.
 * @param {string} id e.g. `paint.copper`, `livery.works.nib`
 * @returns {object|null} the frozen params, or null for an unknown id
 */
export function cosmeticParams(id) {
  return COSMETIC_PARAMS[id] || COSMETIC_PARAMS[ALIASES[id]] || null;
}

/** Default look of a new car (04 §5.7): free items only. */
export const DEFAULT_LOOKS = Object.freeze({
  nib: Object.freeze({ paint: 'paint.volt_yellow', paint2: 'paint.graphite', finish: 'finish.gloss', livery: 'livery.centre_stripe' }),
  thimble: Object.freeze({ paint: 'paint.leaf_green', paint2: 'paint.bone_white', finish: 'finish.gloss', livery: 'livery.solid' }),
  ratchet: Object.freeze({ paint: 'paint.signal_red', paint2: 'paint.graphite', finish: 'finish.gloss', livery: 'livery.solid' }),
  skitter: Object.freeze({ paint: 'paint.cobalt', paint2: 'paint.bone_white', finish: 'finish.gloss', livery: 'livery.centre_stripe' }),
  filament: Object.freeze({ paint: 'paint.bone_white', paint2: 'paint.cobalt', finish: 'finish.gloss', livery: 'livery.solid' }),
  anvil: Object.freeze({ paint: 'paint.graphite', paint2: 'paint.signal_red', finish: 'finish.gloss', livery: 'livery.centre_stripe' }),
  glint: Object.freeze({ paint: 'paint.signal_red', paint2: 'paint.graphite', finish: 'finish.gloss', livery: 'livery.solid' }),
  cathode: Object.freeze({ paint: 'paint.cobalt', paint2: 'paint.volt_yellow', finish: 'finish.gloss', livery: 'livery.solid' }),
  arclight: Object.freeze({ paint: 'paint.bone_white', paint2: 'paint.signal_red', finish: 'finish.gloss', livery: 'livery.centre_stripe' }),
  nullpoint: Object.freeze({ paint: 'paint.graphite', paint2: 'paint.volt_yellow', finish: 'finish.gloss', livery: 'livery.solid' }),
});

/**
 * Default look of a car.
 * @param {string} carId
 * @returns {{paint:string, paint2:string, finish:string, livery:string}}
 */
export function defaultLook(carId) {
  return DEFAULT_LOOKS[carId] || DEFAULT_LOOKS.nib;
}

const isHex = (s) => typeof s === 'string' && /^#[0-9a-fA-F]{6}$/.test(s);

function resolve(table, prefix, value, fallbackId) {
  if (value && typeof value === 'object') return value;
  if (typeof value === 'string') {
    const id = value.includes('.') ? value : `${prefix}.${value}`;
    const p = table[id] || table[ALIASES[id]];
    if (p) return p;
  }
  return table[fallbackId];
}

/**
 * Paint params from an id (`paint.copper` or `copper`), a `#RRGGBB` string, or a params object.
 * @param {string|object|null|undefined} value
 * @param {string} [fallbackId]
 * @returns {{color:string, shiftTo:string|null, shiftAmt:number, metal:number}}
 */
export function resolvePaint(value, fallbackId = 'paint.volt_yellow') {
  if (isHex(value)) return paint(value);
  const p = resolve(PAINTS, 'paint', value, fallbackId);
  return { color: p.color || '#F4E61E', shiftTo: p.shiftTo ?? null, shiftAmt: p.shiftAmt ?? 0, metal: p.metal ?? 0 };
}

/**
 * Finish params from an id or a params object.
 * @param {string|object|null|undefined} value
 * @returns {{roughness:number, metalness:number, env:number, flake?:number, pearl?:number, chrome?:number, wire?:boolean, albedo?:string}}
 */
export function resolveFinish(value) {
  return resolve(FINISHES, 'finish', value, 'finish.gloss');
}

/**
 * Livery params from an id or a params object. A per-car livery asked for on another car resolves to `solid`.
 * @param {string|object|null|undefined} value
 * @param {string} [carId]
 * @returns {{ops:object[], car?:string, forcePaint?:string, lineColor?:string, numberColor?:string, numberScale?:number}}
 */
export function resolveLivery(value, carId) {
  let v = value;
  if (v === 'livery.works' || v === 'works') v = `livery.works.${carId}`;
  if (v === 'livery.master' || v === 'master') v = `livery.master.${carId}`;
  const p = resolve(LIVERIES, 'livery', v, 'livery.solid');
  if (p.car && carId && p.car !== carId) return LIVERIES['livery.solid'];
  return p;
}

/**
 * Rail-glow params from an id, a `#RRGGBB` string, or a params object.
 * @param {string|object|null|undefined} value
 * @returns {{color:string, anim:string|null, period:number, lo?:number, hi?:number}}
 */
export function resolveGlow(value) {
  if (isHex(value)) return rail(value);
  return resolve(RAILS, 'rail', value, 'rail.cyan');
}

/**
 * Spark params from an id or a params object.
 * @param {string|object|null|undefined} value
 * @returns {{core:string, tail:string|null, style:string}}
 */
export function resolveSpark(value) {
  return resolve(SPARKS, 'spark', value, 'spark.white_gold');
}

/**
 * Boost-trail params from an id or a params object; null when no trail is equipped (use the rail colour).
 * @param {string|object|null|undefined} value
 * @returns {{color:string}|null}
 */
export function resolveTrail(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  return TRAILS[value] || TRAILS[`trail.${value}`] || null;
}

/**
 * `#RRGGBB` to sRGB components in 0 … 1.
 * @param {string} hex
 * @param {number[]} [out]
 * @returns {number[]} `[r, g, b]`
 */
export function hexToRgb(hex, out = [0, 0, 0]) {
  const n = parseInt(hex.slice(1), 16);
  out[0] = ((n >> 16) & 255) / 255;
  out[1] = ((n >> 8) & 255) / 255;
  out[2] = (n & 255) / 255;
  return out;
}

/**
 * sRGB components in 0 … 1 to `#RRGGBB`.
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {string}
 */
export function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

/**
 * Mix two `#RRGGBB` colours in sRGB space.
 * @param {string} a
 * @param {string} b
 * @param {number} t 0 = a, 1 = b
 * @returns {string}
 */
export function mixHex(a, b, t) {
  const p = hexToRgb(a);
  const q = hexToRgb(b);
  return rgbToHex(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t);
}

const TAU = Math.PI * 2;

/**
 * Evaluate a rail glow at render time `t` (04 §5.7): the colour of the car's strips, lit rail, trails and traces.
 * @param {{color:string, anim:string|null, period:number, lo?:number, hi?:number}} params
 * @param {number} t renderTime in seconds
 * @param {{r:number, g:number, b:number, k:number}} [out] sRGB colour in 0 … 1 and the brightness envelope `k`
 * @returns {{r:number, g:number, b:number, k:number}} multiply the linearised colour by `k`
 */
export function evalGlow(params, t, out = { r: 0, g: 0, b: 0, k: 1 }) {
  const n = parseInt(params.color.slice(1), 16);
  out.r = ((n >> 16) & 255) / 255;
  out.g = ((n >> 8) & 255) / 255;
  out.b = (n & 255) / 255;
  out.k = 1;
  const period = params.period || 1;
  if (params.anim === 'rainbow') {
    // hue = 360° · fract(t / period), S 0.9, V 1
    const h = (((t / period) % 1) + 1) % 1 * 6;
    const f = h - Math.floor(h);
    const p = 0.1;
    const q = 1 - 0.9 * f;
    const u = 1 - 0.9 * (1 - f);
    switch (Math.floor(h) % 6) {
      case 0: out.r = 1; out.g = u; out.b = p; break;
      case 1: out.r = q; out.g = 1; out.b = p; break;
      case 2: out.r = p; out.g = 1; out.b = u; break;
      case 3: out.r = p; out.g = q; out.b = 1; break;
      case 4: out.r = u; out.g = p; out.b = 1; break;
      default: out.r = 1; out.g = p; out.b = q; break;
    }
  } else if (params.anim === 'pulse') {
    out.k = (params.lo ?? 0.6) + (params.hi ?? 0.4) * Math.sin(TAU * t / period);
  } else if (params.anim === 'heartbeat') {
    // Peaks of 1.0 at 0 s and 0.22 s, each decaying to 0.35 in 0.12 s.
    const u = ((t % period) + period) % period;
    const since = u < 0.22 ? u : u - 0.22;
    out.k = 0.35 + 0.65 * Math.max(0, 1 - since / 0.12);
  }
  return out;
}
