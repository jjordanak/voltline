// Voltline — layouts T4 … T11 (01-gameplay.md §11 concepts, 02-progression.md §1.2 slots).
//
// T4 is a piece list closed by two "auto" straights (01 §9.3). The others are polygons of waypoints with a
// radius per corner (author.js), in metres, start straight along +x; the helper returns the piece list and a
// name → piece index map (`w.c.<id>` curve, `w.s.<id>` straight leaving that corner) used below to pin
// features and elevation keys to named corners instead of piece numbers.

import { waypointPieces, S, C } from './author.js';

/**
 * Elevation key relative to a piece.
 * @param {number} piece piece index
 * @param {number} at metres into the piece (may be negative or run past it)
 * @param {number} z height, metres
 * @returns {{piece: number, at: number, z: number}}
 */
const key = (piece, at, z) => ({ piece, at, z });

/**
 * Feature relative to a piece.
 * @param {string} type charge | slick | tunnel
 * @param {number} piece piece index
 * @param {number} from metres into the piece
 * @param {number} len metres
 * @param {number} [lane] lane index (not for tunnel)
 * @returns {object}
 */
const feat = (type, piece, from, len, lane) => (type === 'tunnel' ? { type, piece, from, len } : { type, piece, from, len, lane });

// ---- T4 — Bonus Round: rounded 30-60-90 triangle, three corners of 150°, 90°, 120° ---------------------------
const bonusRound = {
  id: 'bonus_round', name: 'Bonus Round', venue: 'arcade', lanes: 3, difficulty: 2, slot: 'T4', layout: 4,
  pieces: [
    S(168),
    C(14, 150),
    S('auto'),
    C(40, 90),
    S('auto'),
    C(24, 120),
    S(50),
  ],
  zones: 'auto',
  // The right lane is the outside of this counter-clockwise loop: the strip pays for the long way round.
  features: [feat('charge', 0, 62, 50, 2)],
};

// ---- T5 — Fire Escape: two stacked hairpins climbing 5 m, blind crest into an r 20 right ----------------------
const fireEscape = (() => {
  const w = waypointPieces({
    points: [
      { id: 'A', x: 150, y: 0, r: 30 },
      { id: 'H1', x: 150, y: -92, r: 12 }, { id: 'H1b', x: 126, y: -92, r: 12 },
      { id: 'H2', x: 126, y: -26, r: 14 }, { id: 'H2b', x: 98, y: -26, r: 14 },
      { id: 'C', x: 98, y: -170, r: 20 },
      { id: 'D', x: 20, y: -170, r: 30 },
      { id: 'E', x: -30, y: -220, r: 30 },
      { id: 'F', x: -100, y: -220, r: 40, bank: 15 },
      { id: 'G', x: -100, y: 0, r: 24 },
    ],
    start: 'G',
  });
  return {
    id: 'fire_escape', name: 'Fire Escape', venue: 'rooftop', lanes: 3, difficulty: 4, slot: 'T5', layout: 5,
    pieces: w.pieces,
    elevation: [
      key(w.c.H1, 0, 0), key(w.s.H2b, 0, 5),          // 5 m up through the two hairpins
      key(w.c.C, -10, 5), key(w.c.C, 35, 2),          // blind crest: 3 m down in 45 m, starting 10 m before the right-hander
      key(w.c.D, 0, 2), key(w.s.E, 0, 0),             // the rest comes off through the esses
    ],
    zones: 'auto',
    features: [
      feat('slick', w.c.H1, 20, 25, 2),               // exit of the lower hairpin, its inside lane
      feat('charge', w.c.H2, 0, 44, 2),               // outside of the upper hairpin
    ],
  };
})();

// ---- T6 — Skyline Sweep: four lanes, banked sweepers, 335 m back straight into an r 14 hairpin --------------
const skylineSweep = (() => {
  const w = waypointPieces({
    points: [
      { id: 'T1', x: 250, y: 0, r: 60, bank: 20 },
      { id: 'T2', x: 250, y: 225, r: 45, bank: 15 },
      { id: 'H', x: -144, y: 225, r: 14 }, { id: 'Hb', x: -144, y: 197, r: 14 },
      { id: 'S1', x: -5, y: 197, r: 50 },
      { id: 'S2', x: -5, y: 0, r: 45 },
    ],
    start: 'S2',
  });
  return {
    id: 'skyline_sweep', name: 'Skyline Sweep', venue: 'rooftop', lanes: 4, difficulty: 3, slot: 'T6', layout: 6,
    pieces: w.pieces,
    // A long, gentle 4 m rise to the far end and back down the back straight into the hairpin.
    elevation: [key(w.c.T1, 0, 0), key(w.c.T2, 0, 4), key(w.s.T2, 100, 4), key(w.c.H, 0, 0)],
    zones: 'auto',
    features: [
      feat('charge', w.c.T1, 20, 55, 3),              // outside lane of the first bowl
      feat('charge', w.c.S1, 12, 55, 0),              // outside lane of the right-hand sweeper
    ],
  };
})();

// ---- T7 — Dry Wash: 8 m hill, esses down the wash, dip-loaded hairpin, three crests --------------------------
const dryWash = (() => {
  const w = waypointPieces({
    points: [
      { id: 'T1', x: 260, y: 0, r: 40, bank: 15 },
      { id: 'T2', x: 260, y: -150, r: 24 },
      { id: 'E1', x: 190, y: -150, r: 30 },
      { id: 'E2', x: 140, y: -200, r: 24 },
      { id: 'E3', x: 90, y: -150, r: 30 },
      { id: 'E4', x: 40, y: -200, r: 40 },
      { id: 'H', x: -130, y: -200, r: 14 }, { id: 'Hb', x: -130, y: -172, r: 14 },
      { id: 'K', x: -70, y: -172, r: 20 },
      { id: 'Z', x: -70, y: 0, r: 30 },
    ],
    start: 'Z',
  });
  return {
    id: 'dry_wash', name: 'Dry Wash', venue: 'canyon', lanes: 3, difficulty: 4, slot: 'T7', layout: 7,
    pieces: w.pieces,
    elevation: [
      key(w.c.T1, 0, 0), key(w.c.T2, -36, 5.5), key(w.c.T2, 6, 8),   // climb; crest 1 on the way into T2
      key(w.c.E2, 14, 8), key(w.c.E2, 74, 4),                        // crest 2 in the middle of E2, first step down
      key(w.c.H, -30, 4), key(w.c.H, 30, 0),                         // second step bottoms out in the hairpin (dip)
      key(w.c.Z, -53, 0), key(w.c.Z, -8, 3), key(w.c.Z, 37, 0),      // crest 3: a hump into the last corner
    ],
    zones: 'auto',
    features: [
      feat('slick', w.c.E3, 10, 25, 0),               // "sand" on the inside of the one long left-hander
      feat('charge', w.c.H, 0, 44, 0),                // outside of the hairpin
    ],
  };
})();

// ---- T8 — Twin Mesa: three lobes in a row, two bridges, a pinch ----------------------------------------------
const twinMesa = (() => {
  // Lobes are 90 m tall; the passes swap sides on 60° diagonals that cross at X1 = (−109, 0) and X2 = (109, 0).
  const k = 90 / Math.sqrt(3);
  const w = waypointPieces({
    points: [
      { id: 'P1', x: -83, y: -45, r: 30 },
      { id: 'P2', x: -83 - k, y: 45, r: 40 },
      { id: 'P3', x: -247, y: 45, r: 45, bank: 20 }, { id: 'P4', x: -247, y: -45, r: 45, bank: 20 },
      { id: 'P5', x: -83 - k, y: -45, r: 40 },
      { id: 'P6', x: -83, y: 45, r: 40 },
      { id: 'P7', x: 83, y: 45, r: 40 },
      { id: 'P8', x: 83 + k, y: -45, r: 40 },
      { id: 'P9', x: 250, y: -45, r: 24 }, { id: 'P10', x: 250, y: 45, r: 24 },
      { id: 'P11', x: 83 + k, y: 45, r: 40 },
      { id: 'P12', x: 83, y: -45, r: 30 },
    ],
    start: 'P12',
  });
  const x1 = w.len(w.s.P5) / 2;   // crossing 1: middle of the diagonal after P5 (upper pass)
  const x2 = w.len(w.s.P7) / 2;   // crossing 2: middle of the diagonal after P7 (upper pass)
  return {
    id: 'twin_mesa', name: 'Twin Mesa', venue: 'canyon', lanes: 3, difficulty: 4, slot: 'T8', layout: 8,
    pieces: w.pieces,
    elevation: [
      key(w.s.P5, x1 - 110, 0), key(w.s.P5, x1 - 20, 6), key(w.s.P5, x1 + 20, 6),   // first mesa
      key(w.s.P6, w.len(w.s.P6) / 2, 3.5),                                          // saddle between the mesas
      key(w.s.P7, x2 - 20, 6), key(w.s.P7, x2 + 20, 6), key(w.s.P7, x2 + 110, 0),   // second mesa
    ],
    zones: 'auto',
    features: [
      feat('charge', w.c.P3, 40, 55, 2),              // outside of the banked west bowl
      feat('charge', w.s.P6, 35, 50, 0),              // across the saddle, on the long way round
      feat('slick', w.c.P9, 0, 30, 0),                // pinch: the middle lane is the only clean one
      feat('slick', w.c.P9, 0, 30, 2),
    ],
  };
})();

// ---- T9 — Cold Snap: two lanes, serpentine, slicks alternating between the lanes -----------------------------
const coldSnap = (() => {
  const w = waypointPieces({
    points: [
      { id: 'T1', x: 190, y: 0, r: 30 },
      { id: 'T2', x: 190, y: 80, r: 20 },
      { id: 'T3', x: 41, y: 80, r: 14 }, { id: 'T3b', x: 41, y: 108, r: 14 },
      { id: 'T4', x: 190, y: 108, r: 16 }, { id: 'T4b', x: 190, y: 140, r: 16 },
      { id: 'T5', x: -70, y: 140, r: 50 },
      { id: 'T6', x: -70, y: 0, r: 30 },
    ],
    start: 'T6',
    chicanes: { T4b: { at: 64, side: -1 } },
  });
  return {
    id: 'cold_snap', name: 'Cold Snap', venue: 'icecave', lanes: 2, trackGrip: 0.9, difficulty: 5, slot: 'T9', layout: 9,
    pieces: w.pieces,
    elevation: [
      key(w.s.T2, 0, 0), key(w.c.T3, 0, 4),           // climb along the first serpentine straight
      key(w.s.T4b, 0, 4), key(w.s.T5, 0, 0),          // long fall through the chicane and the sweeper
    ],
    zones: 'auto',
    features: [
      feat('slick', w.c.T2, 6, 20, 1),
      feat('slick', w.c.T3, 10, 25, 0),
      feat('slick', w.c.T4, 12, 25, 1),
      feat('slick', w.c.T5, 20, 30, 0),
      feat('slick', w.c.T6, 10, 22, 1),
      feat('charge', w.s.T3b, 35, 50, 0),
      feat('tunnel', w.c.T3, 0, 200),
    ],
  };
})();

// ---- T10 — Glacier Helix: banked 540° helix climbing over itself, long descent through two chicanes ----------
const glacierHelix = (() => {
  const w = waypointPieces({
    points: [
      { id: 'V1', x: 40, y: 0, r: 40, bank: 10 },
      { id: 'V2', x: 40, y: 80, r: 40, bank: 10, turns: 1 },
      { id: 'B', x: -170, y: 80, r: 30 },
      { id: 'C', x: -170, y: 240, r: 30 },
      { id: 'D', x: -380, y: 240, r: 40 },
      { id: 'E', x: -380, y: 0, r: 24 },
    ],
    start: 'E',
    chicanes: { V2: { at: 55, side: 1 }, D: { at: 60, side: 1 } },
  });
  const h = w.c.V1;                 // first of the two 270° pieces; `at` runs on into the second
  const arc = (deg) => 40 * deg * 0.017453292519943295;
  return {
    id: 'glacier_helix', name: 'Glacier Helix', venue: 'icecave', lanes: 3, trackGrip: 0.9, difficulty: 5, slot: 'T10', layout: 10,
    pieces: w.pieces,
    elevation: [
      // Slow start (the exit straight passes over the first half turn), steeper middle (the first turn must
      // clear the entry straight by 310°), then at least 6 m above itself all the way round.
      key(h, 0, 0), key(h, arc(225), 3.5), key(h, arc(312), 6.3), key(h, arc(540), 10),
      key(w.s.V2, 35, 10),
      key(w.c.B, 0, 5.5), key(w.c.D, 0, 2.2), key(w.c.E, 0, 0),
    ],
    zones: 'auto',
    features: [
      feat('charge', h, 40, 60, 2),                   // outside lane, lower turn
      feat('charge', h, 280, 60, 2),                  // outside lane, upper turn
      feat('slick', h, 150, 30, 0),                   // inside lane, half-way round the lower turn
    ],
  };
})();

// ---- T11 — Grand Volt: one of everything ---------------------------------------------------------------------
const grandVolt = (() => {
  const w = waypointPieces({
    points: [
      { id: 'B1', x: 350, y: 0, r: 60, bank: 25 }, { id: 'B2', x: 350, y: 120, r: 60, bank: 25 },
      { id: 'G', x: 160, y: 120, r: 45 },
      { id: 'F', x: 160, y: -220, r: 24, bank: -8 },
      { id: 'H', x: -114, y: -220, r: 14 }, { id: 'Hb', x: -114, y: -192, r: 14 },
      { id: 'U1', x: 30, y: -192, r: 40 }, { id: 'U2', x: 30, y: -60, r: 40 },
      { id: 'R1', x: -90, y: -60, r: 20 },
      { id: 'R2', x: -90, y: 0, r: 40 },
    ],
    start: 'R2',
    chicanes: { F: { at: 60, side: 1 } },
  });
  const X = 75;                     // crossing: metres into the straight after G (it passes over the main straight)
  return {
    id: 'grand_volt', name: 'Grand Volt', venue: 'finale', lanes: 4, difficulty: 5, slot: 'T11', layout: 11,
    pieces: w.pieces,
    elevation: [
      key(w.s.G, X - 110, 0), key(w.s.G, X - 20, 6), key(w.s.G, X + 20, 6), key(w.s.G, X + 110, 0),   // bridge
      key(w.c.H, -23, 0), key(w.c.H, 22, 3), key(w.c.H, 67, 0),                                         // crest hairpin
    ],
    zones: 'auto',
    features: [
      feat('charge', w.c.B1, 60, 50, 3),              // outside of the bowl
      feat('charge', w.s.G, X - 20, 40, 1),           // the bridge deck
      feat('charge', w.c.H, 0, 44, 0),                // outside of the crest hairpin
      feat('slick', w.c.U1, 5, 30, 0),                // pinch: lane 2 is the only clean one
      feat('slick', w.c.U1, 5, 30, 1),
      feat('slick', w.c.U1, 5, 30, 3),
    ],
  };
})();

/** Layouts 4 … 11 in slot order. */
export const LAYOUTS_B = [bonusRound, fireEscape, skylineSweep, dryWash, twinMesa, coldSnap, glacierHelix, grandVolt];
