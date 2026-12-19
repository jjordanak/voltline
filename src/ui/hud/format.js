// Voltline HUD — number formatting. Pure; every string the HUD shows is built here so that widths are stable
// (the digit cells of 04 §2.2 need strings whose length does not jitter).

const MINUS = '−';

/**
 * Running clock to tenths: "0:42.3", "12:05.1". Negative and non-finite values show as zero.
 * @param {number} t seconds
 * @returns {string}
 */
export function fmtClock(t) {
  let ds = Number.isFinite(t) && t > 0 ? Math.floor(t * 10 + 1e-6) : 0;
  const m = Math.floor(ds / 600);
  ds -= m * 600;
  const s = Math.floor(ds / 10);
  return `${m}:${s < 10 ? '0' : ''}${s}.${ds - s * 10}`;
}

/**
 * Lap or race time to hundredths: "18.42", "1:04.82". Zero, negative or non-finite gives "--.--".
 * @param {number} t seconds
 * @param {boolean} [running] true for a running timer (truncates instead of rounding, so it never shows a time
 *   that has not been reached)
 * @returns {string}
 */
export function fmtLap(t, running) {
  if (!Number.isFinite(t) || t <= 0) return '--.--';
  let cs = running ? Math.floor(t * 100 + 1e-6) : Math.round(t * 100);
  const m = Math.floor(cs / 6000);
  cs -= m * 6000;
  const s = Math.floor(cs / 100);
  const h = cs - s * 100;
  const hh = h < 10 ? `0${h}` : String(h);
  if (m > 0) return `${m}:${s < 10 ? '0' : ''}${s}.${hh}`;
  return `${s < 10 ? ' ' : ''}${s}.${hh}`;
}

/**
 * Gap in seconds as 03 §8.3 shows it: to 0.01 s below 1.00 s, to 0.1 s above; no sign.
 * @param {number} g seconds (the absolute value is used)
 * @returns {string}
 */
export function fmtGapAbs(g) {
  const a = Math.abs(g);
  if (!Number.isFinite(a)) return '--';
  if (a < 0.995) return a.toFixed(2);
  if (a < 99.95) return a.toFixed(1);
  return String(Math.round(a));
}

/**
 * Signed gap: the car ahead is shown as "−0.84", the car behind as "+0.31" (03 §8.2).
 * @param {number} g seconds
 * @param {number} sign −1 for the car ahead, +1 for the car behind
 * @returns {string}
 */
export function fmtGap(g, sign) {
  return (sign < 0 ? MINUS : '+') + fmtGapAbs(g);
}

/**
 * Lap delta to hundredths with a sign: "+0.12", "−1.30"; null gives an empty string.
 * @param {number|null} d seconds, negative = faster
 * @returns {string}
 */
export function fmtDelta(d) {
  if (d === null || d === undefined || !Number.isFinite(d)) return '';
  const a = Math.abs(d);
  const txt = a < 9.995 ? a.toFixed(2) : a.toFixed(1);
  return (d < 0 ? MINUS : '+') + txt;
}

/**
 * English ordinal suffix in capitals: 1 → "ST", 2 → "ND", 3 → "RD", 11 → "TH".
 * @param {number} n
 * @returns {string}
 */
export function ordinal(n) {
  const k = n % 100;
  if (k >= 11 && k <= 13) return 'TH';
  const d = n % 10;
  return d === 1 ? 'ST' : d === 2 ? 'ND' : d === 3 ? 'RD' : 'TH';
}

/**
 * Whole number with thin thousands separators ("12,480").
 * @param {number} n
 * @returns {string}
 */
export function fmtInt(n) {
  const v = Math.max(0, Math.floor(Number(n) || 0));
  const s = String(v);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return out;
}

/**
 * Chain multiplier of Edge Run: "×1.0" … "×5.0".
 * @param {number} m
 * @returns {string}
 */
export function fmtMult(m) {
  return `×${(Math.round(m * 10) / 10).toFixed(1)}`;
}

/**
 * Short display name for chips: the first word in capitals, at most `max` characters.
 * @param {string} name
 * @param {number} [max]
 * @returns {string}
 */
export function shortName(name, max = 9) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  return first.slice(0, max).toUpperCase();
}

/**
 * The tag a gap chip shows: three letters, broadcast style ("BENNY" → "BEN", "SUNNIVA" → "SUN"; "YOU", "P2" and
 * other names of three or fewer stay whole). The chip is 96 u wide (DECISIONS 2026-12-11 hud) and the gap value
 * takes most of it: a fourth letter was cut mid-glyph ("WREI", "DARI(") in both orientations (R1-UI-04).
 * @param {string} name display name (already upper case from `shortName`, any case works)
 * @returns {string}
 */
export function chipTag(name) {
  const s = String(name || '').trim().split(/\s+/)[0].toUpperCase();
  return s.length <= 3 ? s : s.slice(0, 3);
}

/**
 * Display name of a car when the session gave none: from the sim's driver tag ("ai:jun" → "JUN").
 * @param {{ id: string, driver?: string }} car snapshot car
 * @param {number} humanIndex 0-based index among the humans, or −1
 * @returns {string}
 */
export function fallbackName(car, humanIndex) {
  const tag = String(car.driver || '');
  if (tag.indexOf('human') === 0) return humanIndex > 0 ? `P${humanIndex + 1}` : 'YOU';
  if (tag === 'traffic') return 'TRAFFIC';
  const i = tag.indexOf(':');
  const base = i >= 0 ? tag.slice(i + 1) : (tag || car.id);
  return base.replace(/[_-]+/g, ' ');
}
