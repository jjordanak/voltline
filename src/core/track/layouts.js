// Voltline — the shipped layouts (01-gameplay.md §10, §11) and the slot map of 02-progression.md §1.2.
// T1–T3 are the worked tracks of §10, piece for piece. T4–T11 are built here with the authoring helper.

import { compileTrack } from './compile.js';
import { LAYOUTS_B } from './layouts-b.js';

/** Venue ids (render owns the look; 04 §6). */
export const VENUES = Object.freeze(['workshop', 'arcade', 'rooftop', 'canyon', 'icecave', 'finale']);

// ---- T1 — Lamp Loop (01 §10.1) -----------------------------------------------------------------------------------
const lampLoop = {
  id: 'lamp_loop', name: 'Lamp Loop', venue: 'workshop', lanes: 3, difficulty: 1, slot: 'T1', layout: 1,
  pieces: [
    { t: 'S', len: 100 },
    { t: 'C', r: 60, a: 90, bank: 30 },
    { t: 'S', len: 30 },
    { t: 'C', r: 40, a: 90 },
    { t: 'S', len: 160 },
    { t: 'C', r: 24, a: 90 },
    { t: 'S', len: 92 },
    { t: 'C', r: 14, a: 90 },
    { t: 'S', len: 50 },
  ],
  zones: 'auto',
  features: [{ type: 'charge', piece: 4, from: 30, len: 50, lane: 2 }],
};

// ---- T2 — Sawhorse Switchback (01 §10.2) -----------------------------------------------------------------------
const sawhorse = {
  id: 'sawhorse', name: 'Sawhorse Switchback', venue: 'workshop', lanes: 3, difficulty: 2, slot: 'T2', layout: 2,
  pieces: [
    { t: 'S', len: 80 },
    { t: 'C', r: 20, a: 30 }, { t: 'C', r: 20, a: -30 }, { t: 'C', r: 20, a: -30 }, { t: 'C', r: 20, a: 30 },
    { t: 'S', len: 30 },
    { t: 'C', r: 30, a: -45 },
    { t: 'S', len: 28.284271247461902 },
    { t: 'C', r: 30, a: -45 },
    { t: 'S', len: 40 },
    { t: 'C', r: 14, a: -180 },
    { t: 'S', len: 22 },
    { t: 'C', r: 20, a: 90 },
    { t: 'S', len: 197 },
    { t: 'C', r: 24, a: -180, bank: 20 },
    { t: 'S', len: 45 },
  ],
  zones: 'auto',
  features: [
    { type: 'charge', piece: 10, from: 0, len: 43, lane: 0 },
    { type: 'slick', piece: 12, from: 5, len: 22, lane: 2 },
  ],
};

// ---- T3 — Coin-Op Crossover (01 §10.3) -------------------------------------------------------------------------
const coinOp = {
  id: 'coin_op_crossover', name: 'Coin-Op Crossover', venue: 'arcade', lanes: 3, difficulty: 2, slot: 'T3', layout: 3,
  pieces: [
    { t: 'S', len: 160 },
    { t: 'C', r: 40, a: 90, bank: 20 },
    { t: 'S', len: 30 },
    { t: 'C', r: 24, a: 90 },
    { t: 'S', len: 36 },
    { t: 'C', r: 30, a: 90 },
    { t: 'S', len: 44 },
    { t: 'S', len: 40 },
    { t: 'S', len: 60 },
    { t: 'C', r: 20, a: -90 },
    { t: 'S', len: 30 },
    { t: 'C', r: 20, a: 30 }, { t: 'C', r: 20, a: -30 }, { t: 'C', r: 20, a: -30 }, { t: 'C', r: 20, a: 30 },
    { t: 'S', len: 80 },
    { t: 'C', r: 20, a: -90 },
    { t: 'S', len: 50 },
    { t: 'C', r: 30, a: -90 },
    { t: 'S', len: 50 },
  ],
  elevation: [
    { piece: 5, at: 0, z: 0 }, { piece: 7, at: 0, z: 6 }, { piece: 8, at: 0, z: 6 }, { piece: 10, at: 0, z: 0 },
  ],
  zones: 'auto',
  features: [
    { type: 'charge', piece: 7, from: 0, len: 40, lane: 1 },
    { type: 'slick', piece: 3, from: 8, len: 22, lane: 0 },
  ],
};

/** Every shipped layout in slot order (index + 1 is the layout number of 01 §11). */
export const LAYOUT_LIST = Object.freeze([lampLoop, sawhorse, coinOp, ...LAYOUTS_B]);

/** Layouts by id. */
export const LAYOUTS = Object.freeze(Object.fromEntries(LAYOUT_LIST.map((d) => [d.id, d])));

/**
 * Career slot → track (02 §1.2). Reverse variants are written `T2R`, mirrored `T2M` (see resolveSlot).
 * @type {Object<string, { trackId: string, venueId: string, lanes: number }>}
 */
export const SLOT_MAP = Object.freeze(Object.fromEntries(
  LAYOUT_LIST.map((d) => [d.slot, Object.freeze({ trackId: d.id, venueId: d.venue, lanes: d.lanes })]),
));

/**
 * TrackDef of a shipped layout.
 * @param {string} id track id, e.g. "lamp_loop"
 * @returns {object} TrackDef (do not mutate)
 */
export function getTrackDef(id) {
  const d = LAYOUTS[id];
  if (!d) throw new Error(`unknown track id "${id}"`);
  return d;
}

const cache = new Map();

/**
 * Compiled shipped layout, cached per variant. The returned Track is shared: treat it as read-only
 * (`par` is the one field the reference tool may fill).
 * @param {string} id track id
 * @param {{ reverse?: boolean, mirror?: boolean }} [variant]
 * @returns {object} Track
 */
export function getTrack(id, variant = {}) {
  const key = id + (variant.reverse ? ':r' : '') + (variant.mirror ? ':m' : '');
  let t = cache.get(key);
  if (!t) {
    t = compileTrack(getTrackDef(id), { reverse: !!variant.reverse, mirror: !!variant.mirror });
    cache.set(key, t);
  }
  return t;
}

/**
 * Resolve a slot key of 02 (`T1` … `T11`, with an optional `R` for reverse and / or `M` for mirror).
 * @param {string} slotKey e.g. "T2", "T6R", "T4M"
 * @returns {{ slot: string, trackId: string, venueId: string, lanes: number, reverse: boolean, mirror: boolean }}
 */
export function resolveSlot(slotKey) {
  const m = /^(T\d+)([RM]*)$/.exec(slotKey);
  const entry = m && SLOT_MAP[m[1]];
  if (!entry) throw new Error(`unknown track slot "${slotKey}"`);
  return {
    slot: m[1],
    trackId: entry.trackId,
    venueId: entry.venueId,
    lanes: entry.lanes,
    reverse: m[2].indexOf('R') >= 0,
    mirror: m[2].indexOf('M') >= 0,
  };
}

/**
 * Compiled track for a slot key (cached).
 * @param {string} slotKey e.g. "T2R"
 * @returns {object} Track
 */
export function compileSlot(slotKey) {
  const r = resolveSlot(slotKey);
  return getTrack(r.trackId, { reverse: r.reverse, mirror: r.mirror });
}
