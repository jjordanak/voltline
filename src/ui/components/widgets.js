// Voltline UI — the component set ("instrument glass", 04 §2.3). Every screen is built from these.
// All builders return plain DOM elements; styling lives in styles/components.css under the same class names.

import { h, reducedMotion } from './dom.js';
import { icon, MODE_ICONS } from './icons.js';
import { numCells, setNumCells, fmtInt, MODE_TAGS, MEDAL_LABELS } from './format.js';
import { TIER_NAMES } from './labels.js';

/**
 * Parallelogram button. Primary = volt fill (56u), secondary = outline (48u), ghost = no border,
 * danger = red outline. Label counter-skewed so the net slant is −8°.
 * @param {{label:string|Node, kind?:'primary'|'secondary'|'ghost'|'danger', icon?:string, iconAfter?:string,
 *   onClick?:Function, disabled?:boolean, sub?:string, price?:number, cls?:string, attrs?:Object, wide?:boolean}} o
 *   sub: a second, smaller label after a divider; price: a coin amount shown the same way (buy buttons)
 * @returns {HTMLButtonElement}
 */
export function button(o) {
  const kind = o.kind || 'primary';
  const el = h('button', {
    type: 'button', class: ['vl-btn', `vl-btn--${kind}`, o.wide ? 'vl-btn--wide' : '', o.cls || ''],
    disabled: !!o.disabled, ...(o.attrs || {}),
  }, h('span.vl-btn__in', null,
    o.icon ? icon(o.icon, { cls: 'vl-btn__icon' }) : null,
    h('span.vl-btn__label', null, o.label),
    o.sub ? h('span.vl-btn__sub', null, o.sub) : null,
    Number.isFinite(o.price) ? h('span.vl-btn__price', null, icon('coin'), fmtInt(o.price)) : null,
    o.iconAfter ? icon(o.iconAfter, { cls: 'vl-btn__icon' }) : null));
  if (o.onClick) el.addEventListener('click', (e) => { if (!el.disabled) o.onClick(e); });
  return el;
}

/**
 * Square icon button (44+ px target) with an accessible label and an optional dot badge.
 * @param {{icon:string, label:string, onClick?:Function, badge?:boolean|string, cls?:string}} o
 * @returns {HTMLButtonElement}
 */
export function iconButton(o) {
  const el = h('button', { type: 'button', class: `vl-iconbtn ${o.cls || ''}`.trim(), 'aria-label': o.label, title: o.label },
    icon(o.icon), o.badge ? h('span.vl-dot', { 'aria-hidden': 'true' }, typeof o.badge === 'string' ? o.badge : '') : null);
  if (o.onClick) el.addEventListener('click', o.onClick);
  return el;
}

/**
 * Chamfered glass panel with the glowing accent rail on its left edge.
 * @param {{accent?:string, cls?:string, tag?:string, attrs?:Object}} o accent: a CSS colour or var()
 * @param {...*} kids
 * @returns {HTMLElement}
 */
export function panel(o, ...kids) {
  const opts = o || {};
  return h(opts.tag || 'section', {
    class: ['vl-panel', opts.cls || ''], style: opts.accent ? { '--accent': opts.accent } : null, ...(opts.attrs || {}),
  }, ...kids);
}

/**
 * Parallelogram pips (upgrade levels, laps, cells).
 * @param {{total:number, filled:number, pending?:number, accent?:string, label?:string}} o
 * @returns {HTMLElement}
 */
export function pips(o) {
  const el = h('span', { class: 'vl-pips', role: 'img', 'aria-label': o.label || `${o.filled} of ${o.total}`,
    style: o.accent ? { '--accent': o.accent } : null });
  for (let i = 0; i < o.total; i++) {
    const cls = i < o.filled ? 'is-on' : (i < (o.pending || 0) ? 'is-pending' : '');
    el.appendChild(h('i', { class: cls }));
  }
  return el;
}

/**
 * Progress bar: ink-3 track, accent fill, a brighter 2u head; `pending` is a second 50 %-alpha fill.
 * @param {{value:number, pending?:number, accent?:string, label?:string, cls?:string}} o values 0..1
 * @returns {HTMLElement}
 */
export function bar(o) {
  const v = Math.max(0, Math.min(1, o.value || 0));
  const p = Math.max(v, Math.min(1, o.pending || 0));
  return h('span', {
    class: ['vl-bar', o.cls || ''], role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100,
    'aria-valuenow': Math.round(v * 100), 'aria-label': o.label || null,
    style: { '--v': v.toFixed(4), '--p': p.toFixed(4), ...(o.accent ? { '--accent': o.accent } : {}) },
  }, h('i.vl-bar__pend'), h('i.vl-bar__fill'));
}

/**
 * Three stars; earned ones filled. Never colour alone: filled vs outlined shape, plus a text label.
 * @param {{flags:boolean[], fresh?:boolean[], size?:'s'|'m'|'l', label?:boolean}} o
 * @returns {HTMLElement}
 */
export function stars(o) {
  const n = o.flags.filter(Boolean).length;
  const el = h('span', { class: `vl-stars vl-stars--${o.size || 'm'}`, role: 'img', 'aria-label': `${n} of 3 stars` });
  o.flags.forEach((f, i) => {
    el.appendChild(h('span', { class: ['vl-star', f ? 'is-on' : '', o.fresh && o.fresh[i] ? 'is-fresh' : ''] },
      icon(f ? 'star' : 'star-empty')));
  });
  return el;
}

/**
 * Medal disc with its letter inside (B / S / G / V); tier 0 draws an empty ring with a dash.
 * @param {number} tier 0..4
 * @param {{size?:'s'|'m'|'l'}} [o]
 * @returns {HTMLElement}
 */
export function medal(tier, o = {}) {
  const t = Math.max(0, Math.min(4, tier | 0));
  return h('span', { class: `vl-medal vl-medal--${t} vl-medal--${o.size || 'm'}`, role: 'img', 'aria-label': `${MEDAL_LABELS[t]} medal` },
    h('b', null, t === 0 ? '–' : MEDAL_LABELS[t][0]));
}

/**
 * Car class chip (C / B / A / S) in its class colour.
 * @param {string} classId
 * @returns {HTMLElement}
 */
export function classBadge(classId) {
  return h('span', { class: 'vl-class', style: { '--accent': `var(--vl-class-${classId})` }, 'aria-label': `Class ${classId}` },
    h('b', null, classId));
}

/**
 * Mode chip: icon + short tag.
 * @param {string} mode RACE | ELIM | DUEL | TA | EDGE | RUSH
 * @returns {HTMLElement}
 */
export function modeChip(mode) {
  return h('span', { class: `vl-chip vl-chip--mode vl-mode-${mode}` }, icon(MODE_ICONS[mode] || 'flag'), h('span', null, MODE_TAGS[mode] || mode));
}

/**
 * A small text chip.
 * @param {string|Node} text
 * @param {{accent?:string, icon?:string, cls?:string}} [o]
 * @returns {HTMLElement}
 */
export function chip(text, o = {}) {
  return h('span', { class: ['vl-chip', o.cls || ''], style: o.accent ? { '--accent': o.accent } : null },
    o.icon ? icon(o.icon) : null, h('span', null, text));
}

/** "NEW" tag in volt. @returns {HTMLElement} */
export function newTag() {
  return h('span.vl-new', null, 'New');
}

/**
 * Coin amount: coin icon + fixed-cell number. The number element is `el.num` (for count-ups).
 * @param {number} n
 * @param {{size?:'s'|'m'|'l', signed?:boolean}} [o]
 * @returns {HTMLElement & {num:HTMLElement}}
 */
export function coins(n, o = {}) {
  const num = numCells((o.signed && n > 0 ? '+' : '') + fmtInt(n));
  const el = h('span', { class: `vl-coins vl-coins--${o.size || 'm'}` }, icon('coin', { cls: 'vl-coins__icon' }), num);
  el.num = num;
  return el;
}

/**
 * Star total: star icon + "37" (or "37 / 162").
 * @param {number} n
 * @param {number} [max]
 * @returns {HTMLElement}
 */
export function starTotal(n, max) {
  return h('span', { class: 'vl-startotal', 'aria-label': `${n}${max ? ` of ${max}` : ''} stars` }, icon('star'),
    numCells(fmtInt(n)), max ? h('span.vl-startotal__max', null, `/${fmtInt(max)}`) : null);
}

/**
 * Tab row with a sliding 3u volt underline (160 ms).
 * @param {{items:Array<{id:string, label:string, badge?:boolean}>, active:string, onChange:Function, cls?:string}} o
 * @returns {HTMLElement & {setActive:Function}}
 */
export function tabs(o) {
  const el = h('div', { class: ['vl-tabs', o.cls || ''], role: 'tablist' });
  const ink = h('i.vl-tabs__ink');
  const btns = o.items.map((it) => {
    const b = h('button', { type: 'button', role: 'tab', class: 'vl-tab', 'aria-selected': String(it.id === o.active), dataset: { id: it.id } },
      h('span.vl-slant', null, it.label), it.badge ? h('span.vl-dot', { 'aria-hidden': 'true' }) : null);
    b.addEventListener('click', () => { if (it.id !== el.active) { setActive(it.id); o.onChange(it.id); } });
    return b;
  });
  for (const b of btns) el.appendChild(b);
  el.appendChild(ink);
  function setActive(id) {
    el.active = id;
    btns.forEach((b, i) => {
      const on = b.dataset.id === id;
      b.setAttribute('aria-selected', String(on));
      if (on) { el.style.setProperty('--tab-i', String(i)); }
    });
  }
  el.style.setProperty('--tab-n', String(o.items.length));
  setActive(o.active);
  el.setActive = setActive;
  return el;
}

/**
 * On / off switch row.
 * @param {{label:string, sub?:string, checked:boolean, onChange:(on:boolean)=>void}} o
 * @returns {HTMLElement}
 */
export function toggle(o) {
  const btn = h('button', { type: 'button', role: 'switch', class: 'vl-switch', 'aria-checked': String(!!o.checked), 'aria-label': o.label },
    h('i.vl-switch__knob'));
  btn.addEventListener('click', () => {
    const on = btn.getAttribute('aria-checked') !== 'true';
    btn.setAttribute('aria-checked', String(on));
    o.onChange(on);
  });
  return h('div.vl-field', null, h('div.vl-field__text', null, h('span.vl-field__label', null, o.label), o.sub ? h('span.vl-field__sub', null, o.sub) : null), btn);
}

/**
 * Slider row (range input styled as a bar with a parallelogram thumb).
 * @param {{label:string, value:number, min?:number, max?:number, step?:number, format?:(v:number)=>string,
 *   onInput:(v:number)=>void, onChange?:(v:number)=>void}} o
 * @returns {HTMLElement}
 */
export function slider(o) {
  const min = o.min ?? 0;
  const max = o.max ?? 1;
  const fmt = o.format || ((v) => `${Math.round(v * 100)}%`);
  const out = h('output.vl-field__value', null, fmt(o.value));
  const input = h('input', { type: 'range', class: 'vl-range', min, max, step: o.step ?? 0.05, value: o.value, 'aria-label': o.label });
  const paint = () => input.style.setProperty('--v', String((Number(input.value) - min) / (max - min || 1)));
  paint();
  input.addEventListener('input', () => { paint(); out.textContent = fmt(Number(input.value)); o.onInput(Number(input.value)); });
  if (o.onChange) input.addEventListener('change', () => o.onChange(Number(input.value)));
  return h('div.vl-field.vl-field--stack', null, h('div.vl-field__row', null, h('span.vl-field__label', null, o.label), out), input);
}

/**
 * Segmented control (a row of mutually exclusive options).
 * @param {{label?:string, options:Array<{id:string, label:string}>, value:string, onChange:(id:string)=>void}} o
 * @returns {HTMLElement}
 */
export function segmented(o) {
  const row = h('div', { class: 'vl-seg', role: 'radiogroup', 'aria-label': o.label || null });
  const btns = o.options.map((opt) => {
    const b = h('button', { type: 'button', role: 'radio', class: 'vl-seg__opt', 'aria-checked': String(opt.id === o.value) },
      h('span.vl-slant', null, opt.label));
    b.addEventListener('click', () => {
      for (const x of btns) x.setAttribute('aria-checked', String(x === b));
      o.onChange(opt.id);
    });
    return b;
  });
  for (const b of btns) row.appendChild(b);
  return o.label ? h('div.vl-field.vl-field--stack', null, h('span.vl-field__label', null, o.label), row) : row;
}

/**
 * Screen header: back button, slanted display title with the rail-and-dot underline, right-hand slot.
 * @param {{title:string, sub?:string, onBack?:Function, right?:Node|Node[], backIcon?:string}} o
 * @returns {HTMLElement}
 */
export function topBar(o) {
  return h('header.vl-top', null,
    o.onBack ? iconButton({ icon: o.backIcon || 'back', label: 'Back', onClick: o.onBack, cls: 'vl-top__back' }) : h('span.vl-top__pad'),
    h('div.vl-top__title', null,
      h('h1.vl-display.vl-d-m.vl-1l', null, o.title),
      o.sub ? h('div.vl-caption', null, o.sub) : null),
    h('div.vl-top__right', null, o.right || null));
}

/**
 * Wallet readout for top bars: coins and total stars.
 * @param {{coins:number, stars?:number}} o
 * @returns {HTMLElement}
 */
export function walletChip(o) {
  return h('div.vl-wallet', null, coins(o.coins, { size: 's' }), o.stars !== undefined ? starTotal(o.stars) : null);
}

/**
 * Count a fixed-cell number from one value to another over `ms` with an ease-out (instant with reduced motion).
 * @param {HTMLElement} numEl created by numCells
 * @param {number} from
 * @param {number} to
 * @param {{ms?:number, format?:(v:number)=>string, onTick?:(v:number)=>void}} [o]
 * @returns {{done:Promise<void>, finish:Function}} finish() jumps to the end
 */
export function countUp(numEl, from, to, o = {}) {
  const fmt = o.format || ((v) => fmtInt(v));
  const ms = reducedMotion() ? 0 : (o.ms ?? 600);
  let raf = 0;
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let last = null;
  const set = (v) => {
    const r = Math.round(v);
    if (r === last) return;
    last = r;
    setNumCells(numEl, fmt(r));
    if (o.onTick) o.onTick(r);
  };
  const finish = () => { cancelAnimationFrame(raf); set(to); resolve(); };
  if (ms <= 0 || from === to) { finish(); return { done, finish }; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms);
    const e = 1 - (1 - k) * (1 - k) * (1 - k);
    set(from + (to - from) * e);
    if (k < 1) raf = requestAnimationFrame(step); else resolve();
  };
  set(from);
  raf = requestAnimationFrame(step);
  return { done, finish };
}

/**
 * The rail-and-dot divider (the logo's line).
 * @param {string} [accent]
 * @returns {HTMLElement}
 */
export function railRule(accent) {
  return h('i', { class: 'vl-rule', 'aria-hidden': 'true', style: accent ? { '--accent': accent } : null });
}

/**
 * Empty / locked message block.
 * @param {{icon?:string, title:string, text?:string}} o
 * @returns {HTMLElement}
 */
export function emptyState(o) {
  return h('div.vl-empty', null, icon(o.icon || 'lock', { cls: 'vl-empty__icon' }),
    h('div.vl-display.vl-d-s', null, h('span.vl-slant', null, o.title)), o.text ? h('p.vl-body-s.vl-t2', null, o.text) : null);
}

/**
 * Ranked tier badge: a hexagon in the tier colour with the tier's initial (never colour alone).
 * @param {number} tier 0..5 (Spark, Current, Surge, Arc, Storm, Volt)
 * @param {{size?:'s'|'m'|'l'}} [o]
 * @returns {HTMLElement}
 */
export function tierBadge(tier, o = {}) {
  const t = Math.max(0, Math.min(5, tier | 0));
  return h('span', { class: `vl-tier vl-tier--${o.size || 'm'}`, style: { '--accent': `var(--vl-tier-${t})` }, role: 'img', 'aria-label': `${TIER_NAMES[t]} tier` },
    h('b', null, TIER_MARKS[t]));
}

/** Two-letter tier marks: one letter could not tell Spark, Surge and Storm apart, and C read as class C (R1-UI-08). */
export const TIER_MARKS = Object.freeze(['Sp', 'Cu', 'Su', 'Ar', 'St', 'Vo']);

/**
 * Labelled stat bar: caption on the left, value on the right, bar underneath (garage stats, progress rows).
 * @param {{label:string, text:string|Node, value:number, pending?:number, accent?:string, delta?:string}} o
 *   value / pending 0..1; delta: a small green "+4" style note after the value
 * @returns {HTMLElement}
 */
export function meter(o) {
  return h('div.vl-meter', null,
    h('div.vl-meter__row', null, h('span.vl-caption', null, o.label),
      h('span.vl-meter__v', null, o.text, o.delta ? h('span.vl-meter__d', null, o.delta) : null)),
    bar({ value: o.value, pending: o.pending, accent: o.accent, label: o.label }));
}

/**
 * Rec. PR against yours as an instrument: a ruled scale centred on the recommendation, a notch at the
 * recommended value and a pointer at the player's. The verdict is also in words (never colour alone).
 * @param {{rec:number, yours:number|null, span?:number}} o span: half-width of the scale in PR points (default 30)
 * @returns {HTMLElement}
 */
export function prGauge(o) {
  const span = o.span || 30;
  const has = Number.isFinite(o.yours) && o.yours > 0;
  const diff = has ? o.yours - o.rec : 0;
  const pos = has ? Math.max(0.03, Math.min(0.97, 0.5 + diff / (2 * span))) : 0.5;
  const state = !has ? 'none' : (diff >= 0 ? 'ok' : (diff >= -8 ? 'near' : 'low'));
  const verdict = { none: 'No car of this class', ok: diff === 0 ? 'On the recommendation' : `${fmtInt(diff)} above`, near: `${fmtInt(-diff)} below: winnable`, low: `${fmtInt(-diff)} below: upgrade first` }[state];
  return h('div', { class: `vl-gauge is-${state}`, role: 'img', 'aria-label': `Recommended PR ${o.rec}, yours ${has ? o.yours : 'none'}. ${verdict}` },
    h('div.vl-gauge__nums', null,
      h('span.vl-gauge__n', null, h('span.vl-caption', null, 'Rec. PR'), h('b', null, fmtInt(o.rec))),
      h('span.vl-gauge__verdict', null, icon(state === 'ok' ? 'check' : 'info'), h('span', null, verdict)),
      h('span.vl-gauge__n.vl-gauge__n--you', null, h('span.vl-caption', null, 'Yours'), h('b', null, has ? fmtInt(o.yours) : '—'))),
    h('div.vl-gauge__scale', { style: { '--pos': pos.toFixed(4) } },
      h('i.vl-gauge__rec'), has ? h('i.vl-gauge__you') : null));
}

/**
 * Generic list row: icon block, title, sub line, right-hand slot, optional chevron. A button when onClick is given.
 * @param {{icon?:string, title:string|Node, sub?:string|Node, cap?:string, right?:Node|Node[], accent?:string,
 *   onClick?:Function, chevron?:boolean, cls?:string, disabled?:boolean, label?:string}} o
 * @returns {HTMLElement}
 */
export function row(o) {
  const el = h(o.onClick ? 'button' : 'div', {
    type: o.onClick ? 'button' : null, class: ['vl-row', o.cls || '', o.disabled ? 'is-disabled' : ''],
    style: o.accent ? { '--accent': o.accent } : null, 'aria-label': o.label || null, 'aria-disabled': o.disabled ? 'true' : null,
  },
  o.icon ? h('span.vl-row__icon', null, icon(o.icon)) : null,
  h('span.vl-row__main', null,
    o.cap ? h('span.vl-caption', null, o.cap) : null,
    h('span.vl-row__title', null, o.title),
    o.sub ? h('span.vl-row__sub', null, o.sub) : null),
  o.right ? h('span.vl-row__right', null, o.right) : null,
  o.chevron ? icon('chevron', { cls: 'vl-row__chev' }) : null);
  if (o.onClick) el.addEventListener('click', (e) => { if (!o.disabled) o.onClick(e); });
  return el;
}

/**
 * Single-line text input with a caption (profile name, import box).
 * @param {{label:string, value?:string, maxLength?:number, placeholder?:string, onInput?:(v:string)=>void,
 *   onChange?:(v:string)=>void}} o
 * @returns {HTMLElement & {input:HTMLInputElement}}
 */
export function textInput(o) {
  const input = h('input', { type: 'text', class: 'vl-input', value: o.value || '', maxlength: o.maxLength || null,
    placeholder: o.placeholder || null, 'aria-label': o.label, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  if (o.onInput) input.addEventListener('input', () => o.onInput(input.value));
  if (o.onChange) input.addEventListener('change', () => o.onChange(input.value));
  const el = h('label.vl-field.vl-field--stack', null, h('span.vl-field__label', null, o.label), input);
  el.input = input;
  return el;
}

/**
 * Slanted display text on one line that truncates with an ellipsis instead of overflowing.
 * @param {string} text
 * @param {string} [cls] size classes, e.g. 'vl-d-m'
 * @param {string} [tag] element name (default span)
 * @returns {HTMLElement}
 */
export function title(text, cls = 'vl-d-s', tag = 'span') {
  return h(tag, { class: `vl-display ${cls} vl-1l`, title: text }, text);
}

/**
 * Pick a display size class by text length, so long names step down a size instead of being cut.
 * @param {string} text
 * @param {number} limit characters that fit at the big size
 * @param {string} [big] class for short text (default 'vl-d-l')
 * @param {string} [small] class for long text (default 'vl-d-m')
 * @returns {string}
 */
export function sizeFor(text, limit, big = 'vl-d-l', small = 'vl-d-m') {
  return String(text).length <= limit ? big : small;
}
