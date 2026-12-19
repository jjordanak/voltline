// Voltline — who is on the grid (03-competitive.md §1.18, §7.5): the AI field of a career event, a Daily
// Challenge or a Versus match, with skills, cars and grid slots. Pure functions of their context; a retry of
// an event meets the same faces.

import { mulberry32, hash32 } from '../prng.js';
import { ROSTER, getDriver, leaguePool } from './roster.js';
import { ASSIST_BY_LEAGUE, FIELD_SKILL_STEP, SKILL_MIN, SKILL_MAX } from './constants.js';

/** Car models per class (02 §3.2); the first is the class reference car. */
export const FIELD_CARS = Object.freeze({
  C: Object.freeze(['nib', 'thimble', 'ratchet']),
  B: Object.freeze(['filament', 'skitter', 'anvil']),
  A: Object.freeze(['glint', 'cathode']),
  S: Object.freeze(['arclight', 'nullpoint']),
});

const RIVAL_EVENT_INDEX = { 1: [4, 6, 8], 2: [6, 7, 8], 3: [6, 7, 8], 4: [6, 7, 8], 5: [6, 7, 8], 6: [3, 6, 8] };
const LEAGUE_RIVAL = ['', 'pip', 'roxy', 'jun', 'sable', 'freya', 'cas'];

/**
 * The regular events of a league in which its rival takes part (rule 1 of 1.18): the last three RACE or ELIM
 * events before the duel.
 * @param {number} league 1..6
 * @returns {string[]} event ids
 */
export function rivalEvents(league) {
  const idx = RIVAL_EVENT_INDEX[league] || [];
  return idx.map((i) => `L${league}E${i}`);
}

/**
 * Pack-assist strength for a context (1.14): career RACE and ELIM of leagues 1–4 only.
 * @param {{ kind?: string, league?: number, mode?: string, packAssist?: boolean }} context
 * @returns {number} 0 … 1
 */
export function assistStrength(context) {
  const c = context || {};
  if ((c.kind || 'career') !== 'career' || c.packAssist === false) return 0;
  if (c.mode !== 'RACE' && c.mode !== 'ELIM') return 0;
  return ASSIST_BY_LEAGUE[c.league] || 0;
}

function parseEvent(id) {
  const m = /^L(\d)(?:E(\d)|B)$/.exec(String(id || ''));
  if (!m) return null;
  return { league: Number(m[1]), index: m[2] === undefined ? 9 : Number(m[2]), duel: m[2] === undefined };
}

function clampSkill(x) {
  return x < SKILL_MIN ? SKILL_MIN : (x > SKILL_MAX ? SKILL_MAX : x);
}

/**
 * Build the AI field for a race.
 *
 * @param {object} context
 * @param {'career'|'daily'|'versus'|'custom'} [context.kind] default 'career'
 * @param {string} [context.eventId] career event id ('L3E6', 'L3B'); seeds the draw and locates the rival
 * @param {number} [context.league] 1..6 (default: from eventId)
 * @param {string} context.classId 'C' | 'B' | 'A' | 'S'
 * @param {string} [context.mode] RACE | ELIM | DUEL | VERSUS (pack assist, duel rule)
 * @param {number} context.fieldSize cars on the grid including the human(s)
 * @param {number} [context.gridPos] the player's grid position, 1-based (career default: last)
 * @param {{ level?: number, skill: number, skillStep?: number, rivalId?: string|null, rivalCar?: string|null,
 *   rivalTune?: object|null }} context.ai 02 §1.4 / §2.7: level and lead skill; rival block for a duel
 * @param {string} [context.playerCarId] counted for the three-of-a-model rule
 * @param {string} [context.dayKey] daily: seeds the draw
 * @param {number} [context.seed] versus / custom: seeds the draw
 * @param {number} [context.humans] versus: 2 (the humans take the front row, AI start on slot 2 and up)
 * @param {string[]} [context.drivers] custom: explicit driver ids (best first is not required)
 * @param {boolean} [context.packAssist] false = the player switched pack assist off
 * @returns {{ driverId: string, name: string, skill: number, carId: string, level: number, tune: object|null,
 *   gridSlot: number, isRival: boolean, assist: number, hue: number, rating: number }[]} best driver first.
 *   `gridSlot` is the 0-based slot of 01 §9.6; the player's slot is `gridPos − 1` and is not in the list
 */
export function buildField(context) {
  const c = context || {};
  const kind = c.kind || 'career';
  const classId = c.classId || 'C';
  const ai = c.ai || {};
  const lead = typeof ai.skill === 'number' ? ai.skill : 0.75;
  const step = typeof ai.skillStep === 'number' ? ai.skillStep : FIELD_SKILL_STEP;
  const level = typeof ai.level === 'number' ? ai.level : 0;
  const humans = kind === 'versus' ? (c.humans || 2) : 1;
  const count = Math.max(0, (c.fieldSize || 6) - humans);
  const ev = parseEvent(c.eventId);
  const league = c.league || (ev ? ev.league : 0);
  const assist = assistStrength({ kind, league, mode: c.mode, packAssist: c.packAssist });
  const models = FIELD_CARS[classId] || FIELD_CARS.C;

  // ---- who ---------------------------------------------------------------------------------------------------
  let chosen = [];
  let rival = null;
  if (kind === 'career' && (c.mode === 'DUEL' || (ev && ev.duel))) {
    rival = getDriver(ai.rivalId || LEAGUE_RIVAL[league]);
    chosen = rival ? [rival] : [];
  } else if (kind === 'custom' && Array.isArray(c.drivers)) {
    chosen = c.drivers.map((id) => getDriver(id)).filter(Boolean).slice(0, count);
  } else {
    let pool;
    let seedText;
    if (kind === 'career') {
      pool = leaguePool(league);
      seedText = `field:${c.eventId}`;
      const rid = LEAGUE_RIVAL[league];
      if (ev && rivalEvents(league).indexOf(c.eventId) >= 0) rival = getDriver(rid);
      // The league's own rival is not a regular; earlier rivals in league 6's pool are.
      pool = pool.filter((d) => d.id !== rid);
    } else if (kind === 'daily') {
      pool = ROSTER.slice();
      seedText = `field:daily:${c.dayKey}`;
    } else {
      pool = ROSTER.slice();
      seedText = null;
    }
    const rng = mulberry32(seedText === null ? (c.seed === undefined ? 1 : c.seed) >>> 0 : hash32(seedText));
    rng.shuffle(pool);
    const need = rival ? count - 1 : count;
    chosen = pool.slice(0, Math.max(0, need));
    chosen.sort((a, b) => b.rating - a.rating);
    if (rival && count > 0) chosen.unshift(rival);            // the rival takes the top skill slot
  }

  // ---- skills, cars ------------------------------------------------------------------------------------------------
  const out = [];
  for (let k = 0; k < chosen.length; k++) {
    const d = chosen[k];
    const isRival = !!rival && d.id === rival.id;
    const duel = isRival && chosen.length === 1 && (c.mode === 'DUEL' || (ev && ev.duel));
    out.push({
      driverId: d.id,
      name: d.name,
      skill: clampSkill(lead - step * k),
      carId: duel && ai.rivalCar ? ai.rivalCar : (d.cars[classId] || models[0]),
      level,
      tune: duel && ai.rivalTune ? { ...ai.rivalTune } : null,
      gridSlot: 0,
      isRival,
      assist,
      hue: d.hue,
      rating: d.rating,
    });
  }
  // At most three cars of one model: from the fourth on, the lowest-rated driver of that model takes another.
  const tally = {};
  for (const m of models) tally[m] = 0;
  if (c.playerCarId && tally[c.playerCarId] !== undefined) tally[c.playerCarId]++;
  for (const e of out) tally[e.carId] = (tally[e.carId] || 0) + 1;
  for (const m of models) {
    while (tally[m] > 3) {
      let low = -1;
      for (let k = 0; k < out.length; k++) {
        if (out[k].carId !== m || (out[k].isRival && out.length === 1)) continue;
        if (low < 0 || out[k].rating < out[low].rating) low = k;
      }
      if (low < 0) break;
      let alt = null;
      for (const m2 of models) if (m2 !== m && (alt === null || tally[m2] < tally[alt])) alt = m2;
      if (alt === null) break;
      out[low].carId = alt;
      tally[m]--;
      tally[alt]++;
    }
  }

  // ---- grid: AI fill the free slots in skill order, best AI on pole (rule 5) -----------------------------------------
  const size = out.length + humans;
  const taken = new Array(Math.max(size, 6)).fill(false);
  if (kind === 'versus') {
    for (let h = 0; h < humans; h++) taken[h] = true;         // the humans start side by side at the front
  } else if (c.mode === 'DUEL' || (ev && ev.duel)) {
    taken[1] = true;                                          // side by side; the sim puts the rival on the best lane
  } else {
    let gp = typeof c.gridPos === 'number' ? Math.round(c.gridPos) : size;
    if (gp < 1) gp = 1; else if (gp > size) gp = size;
    taken[gp - 1] = true;
  }
  let slot = 0;
  for (const e of out) {
    while (taken[slot]) slot++;
    e.gridSlot = slot;
    taken[slot] = true;
  }
  return out;
}
