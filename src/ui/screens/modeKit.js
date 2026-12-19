// Voltline UI — shared kit of the garage and the mode screens (UI engineer B): the stylesheet hook, player-facing
// stat rows, plain-word refusal reasons, cosmetic swatches, a side-view car drawing made from the real car
// definitions (the flat stand-in when the 3D showroom is absent, and the dealership silhouettes), the outline of
// any compiled track (generated ranked / Daily tracks), and the ghost payload store (`voltline.ghost.*`).
// Built on engineer A's components and tokens; classes defined here start with `vm-` (styles/modes.css).

import { h, s } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { fmtInt } from '../components/format.js';
import { FEATURE_NAMES, featureLockText } from '../components/labels.js';
import { getCarDef } from '../../render/geom/carDefs.js';
import { carProfile } from '../../render/geom/carGeom.js';
import { cosmeticParams } from '../../render/cosmetics.js';

// ---------------------------------------------------------------------------------------------------------------
// Stylesheet

/**
 * Make sure styles/modes.css is on the page (index.html may link it itself; then nothing happens).
 * @returns {void}
 */
export function ensureStyles() {
  if (typeof document === 'undefined' || document.querySelector('link[href*="modes.css"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('../../../styles/modes.css', import.meta.url).href;
  link.dataset.vl = 'modes';
  document.head.appendChild(link);
}

// ---------------------------------------------------------------------------------------------------------------
// Stats as the player reads them (02 §4.1 "what the player feels"). Index 100 = a stock Nib.

/**
 * Player-facing stats derived from EffectiveStats. `max` is the end of the bar: just above the largest value any
 * car reaches fully built with the most extreme tuning (measured in tests/ui/modes.test.mjs: acceleration 3.35,
 * top speed 1.98, grip 1.90, stability 1.52, recovery 1.30, braking 1.95, boost length 1.97, boost charge 1.39).
 */
export const STATS = Object.freeze([
  { id: 'accel', label: 'Acceleration', max: 3.4, of: (x) => x.motor / x.mass },
  { id: 'top', label: 'Top speed', max: 2.0, of: (x) => x.topSpeed },
  { id: 'grip', label: 'Grip', max: 1.95, of: (x) => x.grip },
  { id: 'stab', label: 'Stability', max: 1.6, of: (x) => x.stability },
  { id: 'recov', label: 'Recovery', max: 1.35, of: (x) => x.stabilityRecovery },
  { id: 'brake', label: 'Braking', max: 2.0, of: (x) => x.braking },
  { id: 'boost', label: 'Boost length', max: 2.0, of: (x) => x.boostCap },
  { id: 'charge', label: 'Boost charge', max: 1.45, of: (x) => x.boostCharge },
]);

/** Which stats each upgrade track moves (02 §4.1). */
export const TRACK_STATS = Object.freeze({
  motor: ['accel', 'top'], tires: ['grip'], magnet: ['stab', 'recov'], brakes: ['brake'], cap: ['boost', 'charge'],
  chassis: ['accel', 'top'],
});

/** Icon per upgrade track. */
export const TRACK_ICONS = Object.freeze({
  motor: 'bolt', tires: 'target', magnet: 'shield', brakes: 'pause', cap: 'spark', chassis: 'car',
});

const STAT_FLOOR = 0.7;

/**
 * The index a stat is shown as (100 = stock Nib).
 * @param {{of:Function}} def one of STATS
 * @param {Object} stats EffectiveStats
 * @returns {number}
 */
export function statIndex(def, stats) {
  return Math.round(def.of(stats) * 100);
}

/**
 * Before → after rows for a list of stats, as data (testable without a DOM).
 * @param {Object} before EffectiveStats
 * @param {Object} after EffectiveStats
 * @param {string[]} [ids] stat ids (default: all eight)
 * @returns {Array<{id:string, label:string, before:number, after:number, delta:number, lo:number, hi:number}>}
 *   before / after are indices; lo / hi are bar fractions 0..1 of the smaller and the larger value
 */
export function statDeltas(before, after, ids = null) {
  const list = ids ? STATS.filter((d) => ids.includes(d.id)) : STATS;
  return list.map((d) => {
    const a = d.of(before);
    const b = d.of(after);
    const f = (v) => Math.max(0.02, Math.min(1, (v - STAT_FLOOR) / (d.max - STAT_FLOOR)));
    return { id: d.id, label: d.label, before: Math.round(a * 100), after: Math.round(b * 100),
      delta: Math.round(b * 100) - Math.round(a * 100), lo: f(Math.min(a, b)), hi: f(Math.max(a, b)) };
  });
}

/**
 * Stat bars with before → after numbers. A gain shows the new part as a lighter extension in green, a loss shows
 * the lost part in red; both also say it in numbers ("107 → 111 +4"), never by colour alone.
 * @param {Object} ui
 * @param {Object} before EffectiveStats
 * @param {Object} after EffectiveStats (pass the same object for a plain readout)
 * @param {{ids?:string[], cls?:string}} [o]
 * @returns {HTMLElement}
 */
export function statBars(ui, before, after, o = {}) {
  const rows = statDeltas(before, after, o.ids || null);
  return h('div', { class: `vm-stats ${o.cls || ''}`.trim() }, ...rows.map((r) => {
    const up = r.delta > 0;
    const down = r.delta < 0;
    const text = r.delta === 0 ? fmtInt(r.after) : [h('span.vm-stat__was', null, fmtInt(r.before)), ' → ', h('b', null, fmtInt(r.after))];
    return h('div', { class: ['vm-stat', up ? 'is-up' : '', down ? 'is-down' : ''], role: 'group',
      'aria-label': `${r.label}: ${r.delta === 0 ? r.after : `${r.before} to ${r.after}`}` },
    h('span.vm-stat__label', null, r.label),
    h('span.vm-stat__v', null, text, r.delta !== 0 ? h('span.vm-stat__d', null, `${up ? '+' : '−'}${fmtInt(Math.abs(r.delta))}`) : null),
    ui.c.bar({ value: r.lo, pending: r.hi, accent: down ? 'var(--vl-red)' : (up ? 'var(--vl-green)' : 'var(--vl-arc)'), label: r.label }));
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// Words

/**
 * "Pip Tamsin (League 1 rival)".
 * @param {Object} M meta namespace
 * @param {number} n rival number 1..6
 * @returns {string}
 */
export function rivalLabel(M, n) {
  const r = M.RIVALS && M.RIVALS[n - 1];
  return r ? `${r.name} (League ${n} rival)` : `rival ${n}`;
}

/**
 * Why there are not enough coins, with the numbers.
 * @param {Object} save
 * @param {number} price
 * @returns {string}
 */
export function coinReason(save, price) {
  const have = save.wallet.coins;
  return `You need ${fmtInt(Math.max(0, price - have))} more coins: it costs ${fmtInt(price)} and you have ${fmtInt(have)}.`;
}

/**
 * A refusal of a meta purchase or setting, in plain words.
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {string} reason refusal reason from src/meta (not_enough_coins | locked | max_level | already_owned |
 *   not_owned | not_for_sale | unknown | invalid | ...)
 * @param {{price?:number, what?:string, needsRival?:number, unlock?:string, feature?:string}} [x] details
 * @returns {string}
 */
export function refusalText(M, save, reason, x = {}) {
  switch (reason) {
    case 'not_enough_coins': return coinReason(save, x.price || 0);
    case 'max_level': return 'This part is already at its top level. There is nothing more to buy here.';
    case 'already_owned': return 'You already own this.';
    case 'not_owned': return 'You do not own this car yet. Buy or win it first.';
    case 'not_for_sale': return x.unlock ? `This cannot be bought. ${x.unlock}.` : 'This is earned, not bought.';
    case 'locked':
      if (x.needsRival) return `Beat ${rivalLabel(M, x.needsRival)} first.`;
      if (x.unlock) return `Locked. ${x.unlock}.`;
      if (x.feature) return `${featureLockText(x.feature, M)} to unlock ${String(FEATURE_NAMES[x.feature] || 'this').toLowerCase()}.`;
      return 'This is still locked.';
    case 'already_rerolled': return 'You have used today\'s free swap. A new one arrives tomorrow.';
    case 'already_done': return 'This mission is already complete.';
    case 'no_alternative': return 'No other mission of this difficulty fits right now.';
    case 'stale': return 'These are an earlier day\'s missions. Go back to the home screen to get today\'s.';
    case 'clock_back': return 'The device date is earlier than the last day you played. Dated rewards wait until it catches up.';
    default: return 'That did not work. Nothing was changed and nothing was spent.';
  }
}

/**
 * A toast that explains a refusal (red, with the lock icon) and the error sound.
 * @param {Object} ui
 * @param {string} title
 * @param {string} text
 * @returns {void}
 */
export function explain(ui, title, text) {
  ui.sound('error');
  // the error sound is this toast's sound: no 'toast' blip on top of it (R2-UI-08)
  ui.toasts.push({ icon: 'info', accent: 'var(--vl-red)', title, sub: text, coins: 0, silent: true });
}

/**
 * A plain confirmation toast.
 * @param {Object} ui
 * @param {string} title
 * @param {string} [sub]
 * @param {{icon?:string, accent?:string, stinger?:string, silent?:boolean}} [o] silent: no 'toast' blip (the action
 *   already played its own sound, R2-UI-08)
 * @returns {void}
 */
export function confirmToast(ui, title, sub = '', o = {}) {
  ui.toasts.push({ icon: o.icon || 'check', accent: o.accent || 'var(--vl-green)', title, sub, coins: 0, stinger: o.stinger || null, silent: !!o.silent });
}

/**
 * Apply a meta call of the form `(save) => { ok, save, reason, notifications }` through the UI: on success the save
 * is written, saved toasts (achievements, unlocks) are shown; on refusal nothing changes.
 * @param {Object} ui
 * @param {(save:Object)=>Object} fn
 * @returns {Object} the meta result
 */
export function applyMeta(ui, fn) {
  const out = fn(ui.save());
  if (out && out.ok && out.save) {
    ui.update(() => out.save);
    ui.flushSavedToasts();
  }
  return out;
}

/**
 * The standard body of a screen whose feature is still locked: the lock, and exactly what opens it.
 * @param {Object} ui
 * @param {string} featureId id of the unlock schedule (02 §1.7)
 * @param {string} [blurb] what the feature is
 * @returns {HTMLElement}
 */
export function lockedBody(ui, featureId, blurb = '') {
  const what = featureLockText(featureId, ui.meta);
  return ui.c.emptyState({ icon: 'lock', title: `${FEATURE_NAMES[featureId] || 'This'}: locked`,
    text: `${what} to unlock it.${blurb ? ` ${blurb}` : ''}` });
}

/**
 * Replace the children of an element, skipping null / undefined / false (the native `replaceChildren` would print
 * them as text).
 * @param {Element} el
 * @param {...*} kids nodes, strings, or arrays of them
 * @returns {Element} the same element
 */
export function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(2).filter((k) => k !== null && k !== undefined && k !== false && k !== true));
  return el;
}

/**
 * A small section heading with an optional right-hand note.
 * @param {string} text
 * @param {string|Node|null} [right]
 * @returns {HTMLElement}
 */
export function sectionHead(text, right = null) {
  return h('div.vm-sec', null, h('h2.vl-caption', null, text), right ? h('span.vm-sec__r', null, right) : null);
}

/**
 * An inline note: icon + text (reasons, hints, "this never changes performance").
 * @param {string} iconName
 * @param {string|Node|Array} text
 * @param {string} [kind] '' | 'warn' | 'bad' | 'good'
 * @returns {HTMLElement}
 */
export function note(iconName, text, kind = '') {
  return h('p', { class: `vm-note ${kind ? `is-${kind}` : ''}`.trim() }, icon(iconName), h('span', null, text));
}

// ---------------------------------------------------------------------------------------------------------------
// Page skeleton and small words shared by the mode screens

/** Venue names as players read them. */
export const VENUE_NAMES = Object.freeze({
  workshop: 'Workshop', arcade: 'Arcade', rooftop: 'Rooftop', canyon: 'Canyon', icecave: 'Ice cave', finale: 'Grand Prix',
});

/**
 * The standard page of a mode screen: top bar, scrolling body, optional fixed foot. The screen re-renders into
 * `wrap` (and `foot`, `right`) so scroll position and focus survive `ui.refresh()`.
 * @param {Object} ui
 * @param {{title:string, cls?:string, onBack?:Function}} o
 * @returns {{root:HTMLElement, wrap:HTMLElement, foot:HTMLElement, right:HTMLElement, scroll:HTMLElement}}
 */
export function pageShell(ui, o) {
  const wrap = h('div.vl-wrap');
  const scroll = h('div.vl-scroll', null, wrap);
  const foot = h('div.vm-footslot');
  const right = h('div.vm-topright');
  const root = h('div', { class: `vl-page vm-page ${o.cls || ''}`.trim() },
    ui.c.topBar({ title: o.title, onBack: o.onBack || (() => ui.back()), right }), scroll, foot);
  return { root, wrap, foot, right, scroll };
}

/**
 * "Friday 11 December" for a day key, without depending on the device locale's order.
 * @param {string} dayKey YYYY-MM-DD
 * @param {{short?:boolean}} [o] short: "Fri 11 Dec"
 * @returns {string}
 */
export function dayLabel(dayKey, o = {}) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey));
  if (!m) return String(dayKey || '');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const wd = days[d.getUTCDay()];
  const mo = months[d.getUTCMonth()];
  return o.short ? `${wd.slice(0, 3)} ${d.getUTCDate()} ${mo.slice(0, 3)}` : `${wd} ${d.getUTCDate()} ${mo}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Cosmetic swatches

function paintCss(p) {
  if (!p) return '#3A3E48';
  if (p.shiftTo) return `linear-gradient(135deg, ${p.color} 20%, ${p.shiftTo} 80%)`;
  if (p.metal > 0.4) return `linear-gradient(135deg, ${p.color} 0 38%, #ffffff 50%, ${p.color} 62% 100%)`;
  return p.color;
}

const FINISH_CSS = {
  'finish.gloss': 'radial-gradient(circle at 30% 25%, #ffffff 0 8%, #8fa3c8 22%, #2B3760 70%)',
  'finish.matte': 'linear-gradient(#4a5372, #4a5372)',
  'finish.metallic': 'repeating-linear-gradient(60deg, #7f8db3 0 2px, #57648c 2px 4px)',
  'finish.pearlescent': 'linear-gradient(135deg, #cfe3ff, #f6d9ff 45%, #d8fff1)',
  'finish.chrome': 'linear-gradient(180deg, #f3f6ff 0 30%, #55607f 48%, #d7def2 52%, #8a94b3 100%)',
  'finish.neon_wire': 'linear-gradient(#07080C, #07080C)',
};

const LIVERY_CSS = {
  'livery.solid': 'none',
  'livery.centre_stripe': 'linear-gradient(90deg, transparent 38%, var(--c2) 38% 62%, transparent 62%)',
  'livery.twin_stripe': 'linear-gradient(90deg, transparent 24%, var(--c2) 24% 40%, transparent 40% 60%, var(--c2) 60% 76%, transparent 76%)',
  'livery.side_flash': 'linear-gradient(165deg, transparent 46%, var(--c2) 46% 64%, transparent 64%)',
  'livery.half_split': 'linear-gradient(90deg, transparent 50%, var(--c2) 50%)',
  'livery.chequer_band': 'conic-gradient(var(--c2) 25%, transparent 0 50%, var(--c2) 0 75%, transparent 0) 0 0 / 12px 12px',
  'livery.bolt': 'linear-gradient(115deg, transparent 40%, var(--c2) 40% 52%, transparent 52% 56%, var(--c2) 56% 66%, transparent 66%)',
  'livery.fade': 'linear-gradient(90deg, transparent 10%, var(--c2) 90%)',
  'livery.pinstripe_grid': 'repeating-linear-gradient(0deg, var(--c2) 0 1px, transparent 1px 9px), repeating-linear-gradient(90deg, var(--c2) 0 1px, transparent 1px 9px)',
  'livery.hazard': 'repeating-linear-gradient(-45deg, var(--c2) 0 6px, transparent 6px 12px)',
  'livery.mesa_bands': 'linear-gradient(180deg, transparent 22%, var(--c2) 22% 36%, transparent 36% 46%, var(--c2) 46% 52%, transparent 52% 64%, var(--c2) 64% 80%, transparent 80%)',
  'livery.lightning_fork': 'linear-gradient(100deg, transparent 44%, var(--c2) 44% 49%, transparent 49%), linear-gradient(70deg, transparent 52%, var(--c2) 52% 56%, transparent 56%)',
  'livery.circuit_trace': 'linear-gradient(var(--c2), var(--c2)) 20% 30% / 55% 2px no-repeat, linear-gradient(var(--c2), var(--c2)) 74% 30% / 2px 40% no-repeat, linear-gradient(var(--c2), var(--c2)) 60% 70% / 40% 2px no-repeat',
};

/**
 * Inline style of a cosmetic's swatch (what the item looks like, as CSS backgrounds).
 * @param {string} id cosmetic id
 * @param {{paint?:string, paint2?:string}} [look] the car's colours, so a livery swatch shows them
 * @returns {Object} style object for `h()`
 */
export function swatchStyle(id, look = {}) {
  const kind = String(id).split('.')[0];
  const p = cosmeticParams(id);
  if (kind === 'paint') return { background: paintCss(p) };
  if (kind === 'finish') {
    return { background: FINISH_CSS[id] || FINISH_CSS['finish.gloss'], boxShadow: id === 'finish.neon_wire' ? 'inset 0 0 0 2px var(--vl-arc), inset 0 0 10px var(--vl-arc)' : null };
  }
  if (kind === 'livery') {
    const c1 = paintCss(cosmeticParams(look.paint || 'paint.graphite'));
    const c2p = cosmeticParams(look.paint2 || 'paint.bone_white');
    if (id.startsWith('livery.works.')) return { '--c2': c2p ? c2p.color : '#EDE8DC', background: `linear-gradient(180deg, transparent 55%, var(--c2) 55% 70%, transparent 70%), ${c1}` };
    if (id.startsWith('livery.master.')) return { background: 'linear-gradient(180deg, transparent 58%, #E8B62A 58% 64%, transparent 64%), #0B0B0E' };
    const pat = LIVERY_CSS[id];
    return { '--c2': c2p ? c2p.color : '#EDE8DC', background: pat && pat !== 'none' ? `${pat}, ${c1}` : c1 };
  }
  if (kind === 'rail') {
    if (p && p.anim === 'rainbow') return { background: 'linear-gradient(90deg, #FF3D3D, #FFC83D, #3DFF9A, #2DE2FF, #9B6CFF, #FF3DAE)' };
    const col = p ? p.color : '#2DE2FF';
    return { background: `linear-gradient(180deg, #0A0E1A 0 40%, ${col} 40% 60%, #0A0E1A 60%)`, boxShadow: `inset 0 0 12px ${col}` };
  }
  if (kind === 'spark') {
    const core = p ? p.core : '#fff';
    const tail = p && p.tail ? p.tail : null;
    return { background: tail ? `radial-gradient(circle at 50% 50%, ${core} 0 12%, ${tail} 30%, #0A0E1A 72%)`
      : `radial-gradient(circle at 50% 50%, ${core} 0 12%, transparent 30%), conic-gradient(#FF3D3D, #FFC83D, #3DFF9A, #2DE2FF, #9B6CFF, #FF3DAE, #FF3D3D)` };
  }
  return { background: 'var(--vl-ink-3)' };
}

/**
 * The plain colour of a paint or rail id (for the flat car drawing).
 * @param {string} id
 * @param {string} fallback hex
 * @returns {string}
 */
export function colourOf(id, fallback) {
  const p = cosmeticParams(id);
  return p && p.color ? p.color : fallback;
}

// ---------------------------------------------------------------------------------------------------------------
// Side-view car drawing from the real car definition (src/render/geom/carDefs.js)

const profileCache = new Map();

function carShape(carId) {
  if (profileCache.has(carId)) return profileCache.get(carId);
  const def = getCarDef(carId);
  let out = null;
  if (def) {
    const f = (n) => (Math.round(n * 1000) / 1000).toString();
    const lofts = def.lofts.map((loft) => {
      const p = carProfile({ ...def, lofts: [loft] }, 36);
      const n = p.x.length;
      let body = '';
      for (let i = 0; i < n; i++) body += `${i ? 'L' : 'M'}${f(p.x[i])} ${f(-p.yr[i])}`;
      for (let i = n - 1; i >= 0; i--) body += `L${f(p.x[i])} ${f(-p.yb[i])}`;
      body += 'Z';
      let upper = '';
      for (let i = 0; i < n; i++) upper += `${i ? 'L' : 'M'}${f(p.x[i])} ${f(-p.yr[i])}`;
      for (let i = n - 1; i >= 0; i--) upper += `L${f(p.x[i])} ${f(-p.ys[i])}`;
      upper += 'Z';
      let glass = '';
      let band = '';
      if (loft.sideGlass) {
        const [g0, g1] = loft.sideGlass;
        const top = [];
        const bot = [];
        for (let i = 0; i < n; i++) {
          if (p.x[i] < g0 || p.x[i] > g1 || p.yr[i] - p.ys[i] < 0.16) continue;
          top.push([p.x[i], -(p.yr[i] - 0.07)]);
          bot.push([p.x[i], -(p.ys[i] + 0.03)]);
        }
        if (top.length > 2) glass = `M${top.map((q) => `${f(q[0])} ${f(q[1])}`).join('L')}L${bot.reverse().map((q) => `${f(q[0])} ${f(q[1])}`).join('L')}Z`;
      }
      const b0 = [];
      const b1 = [];
      for (let i = 2; i < n - 2; i++) {
        const mid = p.yb[i] + (p.ys[i] - p.yb[i]) * 0.62;
        b0.push([p.x[i], -(mid + 0.05)]);
        b1.push([p.x[i], -(mid - 0.05)]);
      }
      if (b0.length > 2) band = `M${b0.map((q) => `${f(q[0])} ${f(q[1])}`).join('L')}L${b1.reverse().map((q) => `${f(q[0])} ${f(q[1])}`).join('L')}Z`;
      return { body, upper, glass, band };
    });
    const boxes = [];
    for (const part of def.parts || []) {
      if (part.t !== 'box' || !part.c || !part.s) continue;
      if (part.s[0] < 0.03 || part.s[1] < 0.02) continue;
      boxes.push({ x: part.c[0] - part.s[0] / 2, y: -(part.c[1] + part.s[1] / 2), w: part.s[0], h: part.s[1], mat: part.mat });
    }
    const wheels = [def.wheels.rear, def.wheels.front].map((w) => ({ x: w.x, r: w.r }));
    out = { lofts, boxes, wheels, name: def.name };
  }
  profileCache.set(carId, out);
  return out;
}

const MAT_FILL = { trim: '#1C2540', chrome: '#CBD5E6', head: '#F3F6FF', tail: '#FF4258', glass: '#0A0E1A' };

/**
 * A car in side view, nose to the right, drawn from its real definition. Used as the flat stand-in for the 3D
 * showroom and as the dealership picture; `locked` draws the bare silhouette (02 §3.4).
 * @param {string} carId
 * @param {{paint?:string, paint2?:string, finish?:string, livery?:string, glow?:string, locked?:boolean, cls?:string,
 *   label?:string}} [o] cosmetic ids of the look
 * @returns {SVGElement|null} null for an unknown car
 */
export function carSilhouette(carId, o = {}) {
  const shape = carShape(carId);
  if (!shape) return null;
  const master = String(o.livery || '').startsWith('livery.master.');
  const wire = o.finish === 'finish.neon_wire';
  const glow = colourOf(o.glow, '#2DE2FF');
  const body = master ? '#0B0B0E' : (wire ? '#07080C' : colourOf(o.paint, '#F4E61E'));
  const second = master ? '#E8B62A' : colourOf(o.paint2, '#3A3E48');
  const striped = o.livery && o.livery !== 'livery.solid';
  const svg = s('svg', {
    class: `vm-car ${o.locked ? 'is-locked' : ''} ${o.cls || ''}`.trim(), viewBox: '-2.5 -1.82 5 2.0', preserveAspectRatio: 'xMidYMax meet',
    role: 'img', 'aria-label': o.label || `${shape.name}${o.locked ? ', silhouette' : ''}`, focusable: 'false',
    style: `--car-glow:${glow}`,
  });
  if (!o.locked) svg.appendChild(s('ellipse', { class: 'vm-car__glow', cx: 0, cy: 0.04, rx: 2.05, ry: 0.1, fill: glow }));
  for (const l of shape.lofts) {
    svg.appendChild(s('path', { class: 'vm-car__body', d: l.body, fill: body, stroke: wire ? glow : null, 'stroke-width': wire ? 0.03 : null }));
    if (!o.locked) {
      svg.appendChild(s('path', { class: 'vm-car__upper', d: l.upper, fill: o.finish === 'finish.matte' ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.13)' }));
      if (striped && l.band) svg.appendChild(s('path', { class: 'vm-car__band', d: l.band, fill: second }));
      if (l.glass) svg.appendChild(s('path', { class: 'vm-car__glass', d: l.glass, fill: '#0A0E1A' }));
    }
  }
  for (const b of shape.boxes) {
    const fill = b.mat === 'paint' ? body : (b.mat === 'paint2' ? second : (b.mat === 'strip' ? glow : (MAT_FILL[b.mat] || '#1C2540')));
    svg.appendChild(s('rect', { class: `vm-car__part vm-car__part--${b.mat}`, x: b.x, y: b.y, width: b.w, height: b.h, fill }));
  }
  for (const w of shape.wheels) {
    svg.appendChild(s('circle', { class: 'vm-car__tyre', cx: w.x, cy: -w.r, r: w.r, fill: '#05070D' }));
    if (!o.locked) svg.appendChild(s('circle', { class: 'vm-car__rim', cx: w.x, cy: -w.r, r: w.r * 0.52, fill: 'none', stroke: '#A9B4D0', 'stroke-width': 0.05 }));
  }
  return svg;
}

// ---------------------------------------------------------------------------------------------------------------
// Outline of any compiled track (engineer A's trackMap takes layout ids only; generated tracks need this)

const outlineCache = new WeakMap();

/**
 * The circuit of a compiled Track as inline SVG, in engineer A's track-map style (`.vl-tmap` classes).
 * @param {Object|null} track compiled Track (x, y, N, ds, bounds)
 * @param {{cls?:string, label?:string}} [o]
 * @returns {SVGElement|null}
 */
export function compiledTrackMap(track, o = {}) {
  if (!track || !track.x || !track.bounds) return null;
  let g = outlineCache.get(track);
  if (!g) {
    const b = track.bounds;
    const spanX = Math.max(1, b.maxX - b.minX);
    const spanY = Math.max(1, b.maxY - b.minY);
    const k = 100 / Math.max(spanX, spanY);
    const f = (n) => (Math.round(n * 10) / 10).toString();
    const at = (i) => { const j = ((i % track.N) + track.N) % track.N; return [(track.x[j] - b.minX) * k, (b.maxY - track.y[j]) * k]; };
    const step = Math.max(2, Math.round(track.N / 150));
    let d = '';
    for (let i = 0; i < track.N; i += step) { const p = at(i); d += `${d ? 'L' : 'M'}${f(p[0])} ${f(p[1])}`; }
    const p0 = at(0);
    const p1 = at(Math.max(2, Math.round(4 / track.ds)));
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
    const tx = (p1[0] - p0[0]) / len;
    const ty = (p1[1] - p0[1]) / len;
    g = { w: spanX * k, h: spanY * k, d: `${d}Z`, tick: `M${f(p0[0] + ty * 4.2)} ${f(p0[1] - tx * 4.2)}L${f(p0[0] - ty * 4.2)} ${f(p0[1] + tx * 4.2)}` };
    outlineCache.set(track, g);
  }
  const pad = 7;
  const svg = s('svg', {
    class: `vl-tmap ${o.cls || ''}`.trim(), viewBox: `${-pad} ${-pad} ${Math.round(g.w + 2 * pad)} ${Math.round(g.h + 2 * pad)}`,
    preserveAspectRatio: 'xMidYMid meet', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    role: o.label ? 'img' : null, 'aria-label': o.label || null, 'aria-hidden': o.label ? null : 'true', focusable: 'false',
  });
  svg.appendChild(s('path', { class: 'vl-tmap__glow', d: g.d }));
  svg.appendChild(s('path', { class: 'vl-tmap__line', d: g.d }));
  svg.appendChild(s('path', { class: 'vl-tmap__start', d: g.tick }));
  return svg;
}

// ---------------------------------------------------------------------------------------------------------------
// Ghost payload store (02 §11.1, 03 §4.2, §5.7): voltline.ghost.<slotKey>.<class>, .daily, .rx.<id>

const GHOST_PREFIX = 'voltline.ghost.';
const RX_PREFIX = 'voltline.ghost.rx.';
const RX_ORDER_KEY = 'voltline.ghost.rx.order';
const DAILY_KEY = 'voltline.ghost.daily';
/** Received links kept (03 §5.7: the 10 most recently used). */
export const RX_KEEP = 10;

function storageOf(app) {
  if (app && app.storage) return app.storage;
  try { if (typeof localStorage !== 'undefined') return localStorage; } catch (e) { /* blocked */ }
  return null;
}

function keysOf(st) {
  if (!st) return [];
  if (typeof st.keys === 'function') return st.keys();
  const out = [];
  for (let i = 0; i < st.length; i++) out.push(st.key(i));
  return out;
}

/**
 * The stored ghost payloads. Storage is `app.storage` when the app provides one, else localStorage; every call is
 * safe when storage is blocked (reads give nothing, writes report false).
 * @param {Object} app
 * @returns {{pb:Function, pbPut:Function, pbs:Function, daily:Function, dailyPut:Function, rx:Function, rxGet:Function,
 *   rxPut:Function, rxTouch:Function, rxRemove:Function}}
 */
export function ghostStore(app) {
  const st = storageOf(app);
  const get = (k) => { try { return st ? st.getItem(k) : null; } catch (e) { return null; } };
  const set = (k, v) => { try { if (!st) return false; st.setItem(k, v); return true; } catch (e) { return false; } };
  const del = (k) => { try { if (st) st.removeItem(k); } catch (e) { /* nothing to do */ } };
  const order = () => { try { const a = JSON.parse(get(RX_ORDER_KEY) || '[]'); return Array.isArray(a) ? a.filter((x) => /^[0-9a-f]{8}$/.test(x)) : []; } catch (e) { return []; } };
  const store = {
    /** @param {string} slotKey @param {string} classId @returns {string|null} personal-best payload */
    pb: (slotKey, classId) => get(`${GHOST_PREFIX}${slotKey}.${classId}`),
    /** Store a new personal-best lap (the session calls this after a PB). @param {string} slotKey @param {string} classId @param {string} payload @returns {boolean} */
    pbPut: (slotKey, classId, payload) => /^T\d{1,2}R?$/.test(String(slotKey)) && /^[CBAS]$/.test(String(classId)) && !!payload && set(`${GHOST_PREFIX}${slotKey}.${classId}`, String(payload)),
    /** Store today's best Daily lap (TA days, 03 §6.3). @param {string} payload @returns {boolean} */
    dailyPut: (payload) => !!payload && set(DAILY_KEY, String(payload)),
    /** @returns {Array<{slotKey:string, classId:string, payload:string}>} every stored personal-best ghost */
    pbs: () => keysOf(st).filter((k) => k && k.startsWith(GHOST_PREFIX) && !k.startsWith(RX_PREFIX) && k !== DAILY_KEY)
      .map((k) => { const [slotKey, classId] = k.slice(GHOST_PREFIX.length).split('.'); return { slotKey, classId, payload: get(k) }; })
      .filter((x) => x.payload && x.classId).sort((a, b) => (a.slotKey + a.classId).localeCompare(b.slotKey + b.classId, undefined, { numeric: true })),
    /** @returns {string|null} today's Daily best-lap payload */
    daily: () => get(DAILY_KEY),
    /** @returns {Array<{id:string, payload:string}>} received links, most recently used first */
    rx: () => {
      const ids = order();
      for (const k of keysOf(st)) {
        if (!k || !k.startsWith(RX_PREFIX)) continue;
        const id = k.slice(RX_PREFIX.length);
        if (/^[0-9a-f]{8}$/.test(id) && !ids.includes(id)) ids.push(id);
      }
      return ids.map((id) => ({ id, payload: get(RX_PREFIX + id) })).filter((x) => x.payload);
    },
    /** @param {string} id @returns {string|null} */
    rxGet: (id) => get(RX_PREFIX + id),
    /** Store a received payload and keep the ten most recently used. @param {string} id @param {string} payload @returns {boolean} */
    rxPut: (id, payload) => {
      const ok = set(RX_PREFIX + id, payload);
      if (ok) store.rxTouch(id);
      return ok;
    },
    /** Mark a received link as just used. @param {string} id @returns {void} */
    rxTouch: (id) => {
      const ids = [id, ...order().filter((x) => x !== id)];
      for (const old of ids.slice(RX_KEEP)) del(RX_PREFIX + old);
      set(RX_ORDER_KEY, JSON.stringify(ids.slice(0, RX_KEEP)));
    },
    /** @param {string} id @returns {void} */
    rxRemove: (id) => { del(RX_PREFIX + id); set(RX_ORDER_KEY, JSON.stringify(order().filter((x) => x !== id))); },
  };
  return store;
}

/**
 * The game's own URL without query or fragment (for links the player shares).
 * @param {Object} app
 * @returns {string}
 */
export function siteUrl(app) {
  if (app && typeof app.siteUrl === 'function') return app.siteUrl();
  if (typeof location === 'undefined') return '';
  return `${location.origin}${location.pathname}`;
}

/**
 * A lap time to the millisecond: "17.853", "1:04.820" (ghost links carry milliseconds, 03 §5).
 * @param {number} ms
 * @returns {string}
 */
export function fmtLapMs(ms) {
  const v = Math.max(0, Math.round(Number(ms) || 0));
  const m = Math.floor(v / 60000);
  const sec = (v - m * 60000) / 1000;
  return m > 0 ? `${m}:${sec.toFixed(3).padStart(6, '0')}` : sec.toFixed(3);
}
