// Voltline UI — number, time and label formatting. Every number shown by the UI goes through here.

import { h } from './dom.js';

const MINUS = '−';
let intFmt = null;
let dec1Fmt = null;

function nf() {
  if (!intFmt) {
    try {
      intFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
      dec1Fmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    } catch (e) {
      intFmt = { format: (n) => String(Math.round(n)) };
      dec1Fmt = { format: (n) => n.toFixed(1) };
    }
  }
  return intFmt;
}

/**
 * Whole number with grouping ("1,270"); a typographic minus for negatives.
 * @param {number} n
 * @returns {string}
 */
export function fmtInt(n) {
  const v = Math.round(Number(n) || 0);
  const s = nf().format(Math.abs(v));
  return v < 0 ? MINUS + s : s;
}

/**
 * Number with one decimal ("27.4").
 * @param {number} n
 * @returns {string}
 */
export function fmtDec1(n) {
  nf();
  const v = Number(n) || 0;
  const s = dec1Fmt.format(Math.abs(v));
  return v < 0 ? MINUS + s : s;
}

/**
 * Signed whole number ("+15", "−14", "0").
 * @param {number} n
 * @returns {string}
 */
export function fmtSigned(n) {
  const v = Math.round(Number(n) || 0);
  return v > 0 ? `+${fmtInt(v)}` : fmtInt(v);
}

/**
 * Race time: "18.70", "1:04.82" (hundredths). Null or non-finite gives an em dash.
 * @param {number|null} t seconds
 * @returns {string}
 */
export function fmtTime(t) {
  if (t === null || t === undefined || !Number.isFinite(t) || t <= 0) return '—';
  const cs = Math.round(t * 100);
  const m = Math.floor(cs / 6000);
  const rest = cs - m * 6000;
  const sec = Math.floor(rest / 100);
  const hund = rest - sec * 100;
  const ss = m > 0 ? String(sec).padStart(2, '0') : String(sec);
  return `${m > 0 ? `${m}:` : ''}${ss}.${String(hund).padStart(2, '0')}`;
}

/**
 * Gap to the winner: "+1.34", "+1:02.10".
 * @param {number} t seconds (positive)
 * @returns {string}
 */
export function fmtGap(t) {
  return `+${fmtTime(Math.abs(t))}`;
}

/**
 * Seconds with one decimal and a unit: "27.4 s".
 * @param {number} t
 * @returns {string}
 */
export function fmtSeconds(t) {
  return `${fmtDec1(t)} s`;
}

/**
 * Distance: "870 m", "4.7 km".
 * @param {number} m metres
 * @returns {string}
 */
export function fmtDistance(m) {
  const v = Number(m) || 0;
  return v < 1000 ? `${fmtInt(v)} m` : `${fmtDec1(v / 1000)} km`;
}

/**
 * Percentage: "75%".
 * @param {number} frac 0..1
 * @returns {string}
 */
export function fmtPct(frac) {
  return `${fmtInt((Number(frac) || 0) * 100)}%`;
}

/**
 * Ordinal: 1st, 2nd, 3rd, 4th, 11th, 21st.
 * @param {number} n
 * @returns {string}
 */
export function ordinal(n) {
  const v = Math.round(n);
  const t = v % 100;
  if (t >= 11 && t <= 13) return `${v}th`;
  return `${v}${['th', 'st', 'nd', 'rd'][v % 10] || 'th'}`;
}

/**
 * Fixed-cell numeral (04 §2.2): every character in its own cell so the width never changes as digits do.
 * @param {string|number} text already formatted
 * @param {string} [cls] extra classes
 * @returns {HTMLElement}
 */
export function numCells(text, cls = '') {
  const el = h('span', { class: `vl-num ${cls}`.trim(), 'aria-label': String(text) });
  setNumCells(el, text);
  return el;
}

/**
 * Replace the characters of a fixed-cell numeral in place.
 * @param {HTMLElement} el created by numCells
 * @param {string|number} text
 * @returns {void}
 */
export function setNumCells(el, text) {
  const str = String(text);
  el.setAttribute('aria-label', str);
  const kids = el.children;
  // Reuse cells to avoid layout work during count-ups.
  while (kids.length > str.length) el.removeChild(el.lastChild);
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    let cell = kids[i];
    if (!cell) { cell = document.createElement('i'); cell.setAttribute('aria-hidden', 'true'); el.appendChild(cell); }
    const cls = /[0-9]/.test(ch) ? '' : (/[.,:   ]/.test(ch) ? 'p' : 'w');
    if (cell.className !== cls) cell.className = cls;
    if (cell.textContent !== ch) cell.textContent = ch;
  }
}

/** Player-facing mode names. */
export const MODE_NAMES = Object.freeze({
  RACE: 'Race', ELIM: 'Elimination', DUEL: 'Rival duel', TA: 'Time Attack', EDGE: 'Edge Run', RUSH: 'Overtake Rush',
});

/** Short mode tags for chips. */
export const MODE_TAGS = Object.freeze({
  RACE: 'Race', ELIM: 'Elim', DUEL: 'Duel', TA: 'Time', EDGE: 'Edge', RUSH: 'Rush',
});

/** Medal names by index 1..4. */
export const MEDAL_LABELS = Object.freeze(['None', 'Bronze', 'Silver', 'Gold', 'Volt']);

/**
 * Length of an event as players read it: "5 laps", "60 s", "4 timed laps".
 * @param {{mode:string, laps:number|null, durationS:number|null}} ev
 * @returns {string}
 */
export function fmtLength(ev) {
  if (ev.durationS) return `${fmtInt(ev.durationS)} s`;
  const n = ev.laps || 0;
  if (ev.mode === 'TA') return `${n} timed lap${n === 1 ? '' : 's'}`;
  return `${n} lap${n === 1 ? '' : 's'}`;
}
