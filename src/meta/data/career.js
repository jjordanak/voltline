// Voltline meta — career data (02 §1.2, §1.7, §2): track slots, leagues, rivals, the 54 events, unlock schedule.
// Tables are copied from the design document; tests check purses, censuses and totals against its numbers.
// BALANCE: the AI level / lead skill of every event (and Rec. PR with it), the rival duel setups and some star
// values are tuned on the real sim by tools/balance.mjs (docs/status/balance.md, DECISIONS 2026-12-13 balance).
// After changing a level, a lap count or a duration, re-run `node tools/ref-laps.mjs` (ref.generated.js).

import { parseStar } from '../objectives.js';

// ---------------------------------------------------------------------------------------------------------------
// Track slots (02 §1.2) bound to the shipped layouts (01 §11).
// `baseLap` is the reference lap of the slot's class reference car at level 0 (01 §11: measured for T1..T3,
// target for the rest). `assumedLap` is 02's planning value behind the nominal seconds and purses.
// `fallback` is the SPEC §2 / 02 §1.2 substitution if the layout is cut.

/**
 * @typedef {Object} SlotDef
 * @property {string} slot 'T1'..'T11'
 * @property {string} trackId layout id in src/core/track
 * @property {string} name
 * @property {string} venue workshop | arcade | rooftop | canyon | icecave | finale
 * @property {number} lanes
 * @property {string} classId class that first races here
 * @property {number} league league that introduces the slot
 * @property {number} baseLap seconds
 * @property {number} assumedLap seconds
 * @property {{trackId:string, reverse:boolean}|null} fallback
 */

/** @type {SlotDef[]} */
export const SLOTS = [
  { slot: 'T1', trackId: 'lamp_loop', name: 'Lamp Loop', venue: 'workshop', lanes: 3, classId: 'C', league: 1,
    baseLap: 18.7, assumedLap: 16, fallback: null },
  { slot: 'T2', trackId: 'sawhorse', name: 'Sawhorse Switchback', venue: 'workshop', lanes: 3, classId: 'C', league: 1,
    baseLap: 22.9, assumedLap: 22, fallback: null },
  { slot: 'T3', trackId: 'coin_op_crossover', name: 'Coin-Op Crossover', venue: 'arcade', lanes: 3, classId: 'C',
    league: 2, baseLap: 28.0, assumedLap: 24, fallback: null },
  { slot: 'T4', trackId: 'bonus_round', name: 'Bonus Round', venue: 'arcade', lanes: 3, classId: 'C', league: 2,
    baseLap: 20, assumedLap: 20, fallback: { trackId: 'lamp_loop', reverse: false } },
  { slot: 'T5', trackId: 'fire_escape', name: 'Fire Escape', venue: 'rooftop', lanes: 3, classId: 'B', league: 3,
    baseLap: 28, assumedLap: 28, fallback: null },
  { slot: 'T6', trackId: 'skyline_sweep', name: 'Skyline Sweep', venue: 'rooftop', lanes: 4, classId: 'B', league: 3,
    baseLap: 25, assumedLap: 25, fallback: null },
  { slot: 'T7', trackId: 'dry_wash', name: 'Dry Wash', venue: 'canyon', lanes: 3, classId: 'B', league: 4,
    baseLap: 30, assumedLap: 30, fallback: { trackId: 'fire_escape', reverse: true } },
  { slot: 'T8', trackId: 'twin_mesa', name: 'Twin Mesa', venue: 'canyon', lanes: 3, classId: 'B', league: 4,
    baseLap: 33, assumedLap: 33, fallback: null },
  { slot: 'T9', trackId: 'cold_snap', name: 'Cold Snap', venue: 'icecave', lanes: 2, classId: 'A', league: 5,
    baseLap: 27, assumedLap: 27, fallback: { trackId: 'glacier_helix', reverse: true } },
  { slot: 'T10', trackId: 'glacier_helix', name: 'Glacier Helix', venue: 'icecave', lanes: 3, classId: 'A', league: 5,
    baseLap: 36, assumedLap: 36, fallback: null },
  { slot: 'T11', trackId: 'grand_volt', name: 'Grand Volt', venue: 'finale', lanes: 4, classId: 'S', league: 6,
    baseLap: 36, assumedLap: 36, fallback: null },
];

const SLOT_BY_ID = Object.fromEntries(SLOTS.map((s) => [s.slot, s]));

/** The reverse variants the career uses (02 §1.2). Other slots may be reversed in free play if the UI offers it. */
export const CAREER_REVERSE_SLOTS = ['T2R', 'T4R', 'T6R', 'T8R', 'T9R', 'T10R'];

/**
 * Split a slot key such as 'T10R' into its slot and variant.
 * @param {string} slotKey 'T1'..'T11', optionally with a trailing 'R' (reverse)
 * @returns {{slotKey:string, slot:string, variant:'forward'|'reverse', reverse:boolean, def:SlotDef}|null}
 */
export function parseSlotKey(slotKey) {
  const m = /^(T\d{1,2})(R)?$/.exec(String(slotKey));
  if (!m || !SLOT_BY_ID[m[1]]) return null;
  const reverse = m[2] === 'R';
  return { slotKey: m[1] + (reverse ? 'R' : ''), slot: m[1], variant: reverse ? 'reverse' : 'forward', reverse,
    def: SLOT_BY_ID[m[1]] };
}

/**
 * The layout to load for a slot key. `hasTrack` lets the caller apply the fallback mapping when a layout was cut.
 * @param {string} slotKey
 * @param {(trackId:string) => boolean} [hasTrack] predicate over shipped layout ids; default: everything ships
 * @returns {{id:string, reverse:boolean, mirror:boolean, venue:string, lanes:number, substituted:boolean}|null}
 */
export function slotTrack(slotKey, hasTrack) {
  const p = parseSlotKey(slotKey);
  if (!p) return null;
  const def = p.def;
  if (hasTrack && !hasTrack(def.trackId) && def.fallback) {
    // The slot keeps its venue; a reversed request flips the fallback's own direction.
    return { id: def.fallback.trackId, reverse: def.fallback.reverse !== p.reverse, mirror: false, venue: def.venue,
      lanes: def.lanes, substituted: true };
  }
  return { id: def.trackId, reverse: p.reverse, mirror: false, venue: def.venue, lanes: def.lanes, substituted: false };
}

// ---------------------------------------------------------------------------------------------------------------
// Rivals (02 §2.5)

/** The six rivals, with their duel setups and first-win reward bundles. Index = rival number - 1. */
export const RIVALS = [
  { n: 1, id: 'pip', name: 'Pip Tamsin', nick: 'the Tinkerer', eventId: 'L1B',
    style: 'Clean and consistent; brakes early, never bumps',
    carId: 'thimble', level: 3, tune: { gear: 0, magnet: 0 }, skill: 0.64,
    reward: { coins: 500, opensLeague: 2, prizeCar: null, dealer: ['ratchet'], features: ['tuning.gear', 'ranked'],
      cosmetics: ['rail.lamp_amber'] } },
  { n: 2, id: 'roxy', name: 'Roxy Halide', nick: 'the Arcade Kid', eventId: 'L2B',
    style: 'Wild; boosts early, bumps, sometimes deslots herself',
    carId: 'ratchet', level: 5, tune: { gear: -1, magnet: 0 }, skill: 0.885,
    reward: { coins: 800, opensLeague: 3, prizeCar: 'skitter', dealer: ['filament'], features: ['licence.B'],
      cosmetics: ['spark.arcade_magenta'] } },
  { n: 3, id: 'jun', name: 'Jun Okabe', nick: 'the Night Owl', eventId: 'L3B',
    style: 'Late braker; dives for the short lane into hairpins',
    carId: 'filament', level: 4, tune: { gear: -2, magnet: 0 }, skill: 0.915,
    reward: { coins: 1200, opensLeague: 4, prizeCar: null, dealer: ['anvil'], features: ['tuning.magnet'],
      cosmetics: ['rail.rooftop_ultraviolet'] } },
  { n: 4, id: 'sable', name: 'Sable Reyes', nick: 'the Wall', eventId: 'L4B',
    style: 'Blocker; mirrors lane requests at lane-change zones',
    carId: 'anvil', level: 5, tune: { gear: -1, magnet: 4 }, skill: 0.95,
    reward: { coins: 1700, opensLeague: 5, prizeCar: 'glint', dealer: ['cathode'], features: ['licence.A'],
      cosmetics: ['livery.mesa_bands'] } },
  { n: 5, id: 'freya', name: 'Freya Isdal', nick: 'the Metronome', eventId: 'L5B',
    style: 'Near-perfect and almost never deslots; does not defend',
    carId: 'cathode', level: 5, tune: { gear: 1, magnet: 1 }, skill: 0.825,
    reward: { coins: 2400, opensLeague: 6, prizeCar: 'arclight', dealer: [], features: ['licence.S'],
      cosmetics: ['spark.glacier_ice'] } },
  { n: 6, id: 'cas', name: 'Cas Halloran', nick: 'the Champion', eventId: 'L6B',
    style: 'Complete driver; uses every tactic above',
    carId: 'nullpoint', level: 4, tune: { gear: 1, magnet: -1 }, skill: 0.93,
    reward: { coins: 4000, opensLeague: null, prizeCar: 'nullpoint', dealer: [], features: ['credits'],
      cosmetics: ['paint.champion_black', 'title.voltline_champion'] } },
];

// ---------------------------------------------------------------------------------------------------------------
// Leagues (02 §2.1, §2.6)

/** The six leagues. `gate` is the total-career-star gate of the rival duel. Index = league - 1. */
export const LEAGUES = [
  { league: 1, name: 'Workbench Cup', venue: 'workshop', venueName: 'Workshop table under a lamp', classes: ['C'],
    mult: 1.0, starValue: 60, gate: 12, rivalId: 'pip', masteryCoins: 800, masteryPaint: 'paint.workbench_amber' },
  { league: 2, name: 'Arcade Series', venue: 'arcade', venueName: 'Neon arcade', classes: ['C'],
    mult: 1.3, starValue: 80, gate: 30, rivalId: 'roxy', masteryCoins: 1100, masteryPaint: 'paint.neon_fuchsia' },
  { league: 3, name: 'Rooftop League', venue: 'rooftop', venueName: 'Night city rooftop', classes: ['B'],
    mult: 1.7, starValue: 100, gate: 50, rivalId: 'jun', masteryCoins: 1500, masteryPaint: 'paint.skyline_indigo' },
  { league: 4, name: 'Canyon Trophy', venue: 'canyon', venueName: 'Desert canyon at dusk', classes: ['B'],
    mult: 2.2, starValue: 130, gate: 72, rivalId: 'sable', masteryCoins: 2000, masteryPaint: 'paint.canyon_rust' },
  { league: 5, name: 'Glacier Masters', venue: 'icecave', venueName: 'Ice cave', classes: ['A'],
    mult: 2.8, starValue: 170, gate: 96, rivalId: 'freya', masteryCoins: 2600, masteryPaint: 'paint.glacier_mint' },
  { league: 6, name: 'Voltline Grand Prix', venue: 'finale', venueName: 'All five venues and the finale',
    classes: ['C', 'B', 'A', 'S'],
    mult: 3.5, starValue: 210, gate: 122, rivalId: 'cas', masteryCoins: 4000, masteryPaint: 'paint.grand_prix_gold' },
];

/** Regular events per league, and how many of them need star 1 before the rival duel opens. */
export const REGULAR_EVENTS = 8;
export const RIVAL_NEEDS_PASSED = 6;
/** Stars in the whole career. */
export const MAX_STARS = 162;
/** AI skill step between the k-th and (k+1)-th best driver of a field (02 §1.4). */
export const SKILL_STEP = 0.03;

// ---------------------------------------------------------------------------------------------------------------
// Events (02 §2.4). One row per event:
// [id, name, mode, slotKey, class, length, nominalS, fieldSize, gridPos, level, skill, recPR, purse, star1, star2, star3]
// `length` = laps (RACE / ELIM / DUEL), timed laps (TA) or seconds (EDGE / RUSH). Solo modes have field 1, grid 1.
// Review r2 (R2-META-02 / 03, DECISIONS 2026-12-13): AI levels follow the garage a simulated career really funds
// (tools/balance.mjs CAREER_INCOME: L2E3, L3E3, L4E1, L5E1 one or two levels up); an event whose AI is at level 6 keeps
// its lead skill at or below the league's typical skill (L4E7, L4E8, L6E3 down; L4E1, L4E4, L4E6 up to it); a rival
// never drives a maxed car (Roxy Ratchet 5, Sable Anvil 5 with gear −1 / magnet +4). Seven more lead
// skills moved back into the 45–75 % band on the r2 core and garage (L2E1, L2E6, L3E1, L3E4, L3E7, L5E4, L5E8).
// Final round (R2-META-02, DECISIONS 2026-12-14 final-meta): Roxy 0.90 → 0.885 and Sable 1.00 → 0.95, so a struggling
// player with a maxed car has a way past both (tools/balance-checks.mjs duel floor: 19 % at 0.68, 13 % at 0.74).

const ROWS = [
  // League 1 — Workbench Cup (Class C)
  ['L1E1', 'Switch On', 'RACE', 'T1', 'C', 3, 51, 4, 3, 0, 0.60, 200, 80, 'pos<=3', 'pos=1', 'deslots=0'],
  ['L1E2', 'Table Stakes', 'RACE', 'T1', 'C', 5, 83, 6, 6, 0, 0.79, 200, 120, 'pos<=3', 'pos=1', 'pos<=3 + boosts>=3'],
  ['L1E3', 'Lamp Light Laps', 'TA', 'T2', 'C', 4, 106, 1, 1, 0, null, 200, 160,
    'medal>=bronze', 'medal>=silver', 'lapsUnder>=2@silver'],
  ['L1E4', 'Solder Sprint', 'RACE', 'T2', 'C', 4, 91, 6, 6, 3, 0.55, 225, 140, 'pos<=3', 'pos<=2 + deslots=0', 'pos=1'],
  ['L1E5', 'Edge of the Desk', 'EDGE', 'T1', 'C', 60, 60, 1, 1, 0, null, 200, 90,
    'score>=bronze', 'score>=silver', 'score>=gold + deslots=0'],
  ['L1E6', 'Last Car Standing', 'ELIM', 'T2', 'C', 5, 113, 6, 6, 3, 0.561, 225, 170, 'pos<=3', 'pos=1', 'ledLaps>=3'],
  ['L1E7', 'Rush Hour', 'RUSH', 'T1', 'C', 75, 75, 1, 1, 3, null, 225, 110,
    'passes>=bronze', 'passes>=silver', 'passes>=gold + hitsGiven=0'],
  ['L1E8', 'Workbench Final', 'RACE', 'T2', 'C', 6, 135, 6, 6, 3, 0.57, 225, 200, 'pos<=3', 'pos=1', 'time<=1.08P'],
  ['L1B', 'Rival: Pip Tamsin', 'DUEL', 'T2', 'C', 5, 113, 2, 2, 3, 0.64, 231, 170,
    'win', 'win + margin>=2.0s', 'win + deslots=0'],

  // League 2 — Arcade Series (Class C)
  ['L2E1', 'Insert Coin', 'RACE', 'T3', 'C', 4, 99, 6, 6, 5, 0.615, 243, 190, 'pos<=3', 'pos=1', 'passes>=6'],
  ['L2E2', 'Crossover', 'TA', 'T3', 'C', 4, 115, 1, 1, 3, null, 225, 220, 'medal>=bronze', 'medal>=silver', 'medal>=gold'],
  ['L2E3', 'Charge Lane', 'RACE', 'T4', 'C', 5, 103, 6, 6, 6, 0.62, 251, 200,
    'pos<=3', 'pos<=3 + boosts>=5', 'pos=1 + deslots=0'],
  ['L2E4', 'Neon Drift', 'EDGE', 'T4', 'C', 70, 70, 1, 1, 3, null, 225, 140, 'score>=bronze', 'score>=silver', 'score>=gold'],
  ['L2E5', 'High Score', 'RUSH', 'T3', 'C', 80, 80, 1, 1, 6, null, 251, 160,
    'passes>=bronze', 'passes>=silver', 'passes>=gold'],
  ['L2E6', 'Sudden Death', 'ELIM', 'T4', 'C', 5, 103, 6, 6, 6, 0.72, 251, 200, 'pos<=3', 'pos=1', 'pos=1 + boosts=0'],
  ['L2E7', 'Keep Right', 'RACE', 'T3', 'C', 5, 123, 6, 6, 6, 0.75, 251, 240, 'pos<=3', 'pos=1', 'pos<=2 + avoidLane(1)'],
  ['L2E8', 'Arcade Final', 'RACE', 'T4', 'C', 7, 143, 6, 6, 6, 0.70, 251, 280, 'pos<=3', 'pos=1', 'bestLap<=1.05PL'],
  ['L2B', 'Rival: Roxy Halide', 'DUEL', 'T3', 'C', 5, 123, 2, 2, 5, 0.885, 240, 240,
    'win', 'win + deslots=0', 'win + ledLaps>=4'],

  // League 3 — Rooftop League (Class B)
  ['L3E1', 'Skyline Opener', 'RACE', 'T6', 'B', 4, 102, 6, 6, 3, 0.745, 258, 260, 'pos<=3', 'pos=1', 'pos<=3 + draft>=25s'],
  ['L3E2', 'Hairpin Heights', 'TA', 'T5', 'B', 3, 105, 1, 1, 0, null, 229, 270,
    'medal>=silver', 'lapsUnder>=3@silver', 'medal>=gold'],
  ['L3E3', 'Updraft', 'RUSH', 'T6', 'B', 80, 80, 1, 1, 4, null, 268, 200,
    'passes>=bronze', 'passes>=silver', 'passes>=gold + deslots=0'],
  ['L3E4', 'Rooftop Run', 'RACE', 'T5', 'B', 4, 113, 6, 6, 4, 0.79, 268, 290, 'pos<=3', 'pos=1', 'pos=1 + laneChanges<=3'],
  ['L3E5', 'Ledge Walk', 'EDGE', 'T5', 'B', 75, 75, 1, 1, 1, null, 239, 190,
    'score>=bronze', 'score>=silver', 'score>=gold + deslots<=1'],
  ['L3E6', 'Penthouse Knockout', 'ELIM', 'T6', 'B', 5, 127, 6, 6, 4, 0.78, 268, 320,
    'pos<=3', 'pos=1', 'pos=1 + hitsGiven=0'],
  ['L3E7', 'Night Shift', 'RACE', 'T6', 'B', 5, 127, 6, 6, 4, 0.785, 268, 320, 'pos<=3', 'pos=1 + deslots=0', 'time<=1.06P'],
  ['L3E8', 'Rooftop Final', 'RACE', 'T5', 'B', 5, 141, 6, 6, 4, 0.85, 268, 360, 'pos<=3', 'pos=1', 'pos<=3 + edge>=0.65RE'],
  ['L3B', 'Rival: Jun Okabe', 'DUEL', 'T5', 'B', 4, 113, 2, 2, 4, 0.915, 268, 290,
    'win', 'win + margin>=3.0s', 'win + boosts<=2'],

  // League 4 — Canyon Trophy (Class B)
  ['L4E1', 'Dust Devil', 'RACE', 'T7', 'B', 4, 124, 6, 6, 6, 0.825, 288, 410, 'pos<=3', 'pos=1', 'pos<=3 + draft>=30s'],
  ['L4E2', 'Crest Control', 'EDGE', 'T7', 'B', 80, 80, 1, 1, 2, null, 248, 260,
    'score>=bronze', 'score>=silver', 'score>=gold'],
  ['L4E3', 'Switchback Sprint', 'TA', 'T8', 'B', 3, 126, 1, 1, 4, null, 268, 420,
    'medal>=bronze', 'medal>=gold', 'lapsUnder>=2@gold'],
  ['L4E4', 'Squeeze Play', 'RACE', 'T8', 'B', 4, 135, 6, 6, 6, 0.79, 288, 450, 'pos<=3', 'pos=1', 'pos=1 + hitsGiven=0'],
  ['L4E5', 'Stampede', 'RUSH', 'T8', 'B', 90, 90, 1, 1, 6, null, 288, 300, 'passes>=bronze', 'passes>=silver', 'passes>=gold'],
  ['L4E6', 'Canyon Cull', 'ELIM', 'T7', 'B', 5, 155, 6, 6, 6, 0.84, 288, 510, 'pos<=3', 'pos=1', 'pos=1 + deslots=0'],
  ['L4E7', 'Long Shadow', 'RACE', 'T7', 'B', 5, 155, 6, 6, 6, 0.84, 288, 510,
    'pos<=3', 'pos=1', 'pos=1 + laneShare(3)>=0.60'],
  ['L4E8', 'Canyon Final', 'RACE', 'T8', 'B', 5, 169, 6, 6, 6, 0.84, 288, 560, 'pos<=3', 'pos=1', 'time<=1.03P'],
  ['L4B', 'Rival: Sable Reyes', 'DUEL', 'T8', 'B', 4, 135, 2, 2, 5, 0.95, 274, 450,
    'win', 'win + deslots=0', 'win + margin>=2.5s'],

  // League 5 — Glacier Masters (Class A)
  ['L5E1', 'Cold Start', 'RACE', 'T9', 'A', 4, 112, 4, 4, 4, 0.68, 305, 470, 'pos<=2', 'pos=1', 'pos=1 + deslots=0'],
  ['L5E2', 'Black Ice', 'TA', 'T9', 'A', 3, 103, 1, 1, 3, null, 294, 430, 'medal>=bronze', 'medal>=silver', 'medal>=gold'],
  ['L5E3', 'Glacier Glide', 'EDGE', 'T10', 'A', 90, 90, 1, 1, 1, null, 272, 380,
    'score>=bronze', 'score>=silver', 'score>=gold + deslots=0'],
  ['L5E4', 'Whiteout', 'RACE', 'T10', 'A', 3, 110, 6, 6, 4, 0.70, 305, 460, 'pos<=3', 'pos=1', 'passes>=6'],
  ['L5E5', 'Avalanche', 'RUSH', 'T9', 'A', 90, 90, 1, 1, 4, null, 305, 380,
    'passes>=bronze', 'passes>=silver', 'passes>=gold + hitsGiven=0'],
  ['L5E6', 'Thin Ice', 'ELIM', 'T10', 'A', 5, 181, 6, 6, 5, 0.688, 317, 760, 'pos<=3', 'pos=1', 'ledLaps>=4'],
  ['L5E7', 'Deep Freeze', 'RACE', 'T9', 'A', 6, 166, 4, 4, 5, 0.65, 317, 700, 'pos<=2', 'pos=1', 'pos<=2 + laneChanges<=2'],
  ['L5E8', 'Glacier Final', 'RACE', 'T10', 'A', 4, 146, 6, 6, 5, 0.675, 317, 610, 'pos<=3', 'pos=1 + deslots=0', 'time<=1.03P'],
  ['L5B', 'Rival: Freya Isdal', 'DUEL', 'T10', 'A', 4, 146, 2, 2, 5, 0.825, 323, 610,
    'win', 'win + deslots=0', 'win + bestLap<=1.00PL'],

  // League 6 — Voltline Grand Prix (Classes C, B, A, S)
  ['L6E1', 'Homecoming', 'RACE', 'T2R', 'C', 6, 135, 6, 6, 6, 0.816, 251, 710, 'pos<=3', 'pos=1', 'pos<=3 + edge>=0.90RE'],
  ['L6E2', 'Arcade Encore', 'ELIM', 'T4R', 'C', 5, 103, 6, 6, 6, 0.83, 251, 540, 'pos<=3', 'pos=1', 'ledLaps>=4'],
  ['L6E3', 'Skyline Reversed', 'RACE', 'T6R', 'B', 5, 127, 6, 6, 6, 0.855, 288, 670, 'pos<=3', 'pos=1', 'time<=1.04P'],
  ['L6E4', 'Canyon Stampede', 'RUSH', 'T8R', 'B', 90, 90, 1, 1, 6, null, 288, 470,
    'passes>=bronze', 'passes>=silver', 'passes>=gold'],
  ['L6E5', 'Glacier Record', 'TA', 'T10R', 'A', 3, 136, 1, 1, 5, null, 317, 710,
    'medal>=silver', 'medal>=gold', 'lapsUnder>=2@gold'],
  ['L6E6', 'Tunnel Vision', 'RACE', 'T9R', 'A', 6, 166, 4, 4, 6, 0.74, 328, 870, 'pos<=2', 'pos=1', 'pos<=2 + edge>=0.85RE'],
  ['L6E7', 'Live Wire', 'EDGE', 'T11', 'S', 100, 100, 1, 1, 2, null, 328, 530, 'score>=bronze', 'score>=silver', 'score>=gold'],
  ['L6E8', 'The Grand Prix', 'RACE', 'T11', 'S', 4, 145, 6, 6, 3, 0.865, 341, 760,
    'pos<=3', 'pos=1', 'pos=1 + deslots=0 + hitsGiven=0'],
  ['L6B', 'Champion: Cas Halloran', 'DUEL', 'T11', 'S', 5, 181, 2, 2, 4, 0.93, 353, 950,
    'win', 'win + deslots=0', 'win + margin>=3.0s'],
];

const TIMED_MODES = ['EDGE', 'RUSH'];

function buildEvent(row) {
  const [id, name, mode, slotKey, classId, length, nominalS, fieldSize, gridPos, level, skill, recPR, purse, s1, s2, s3] = row;
  const m = /^L(\d)(?:E(\d)|B)$/.exec(id);
  const league = Number(m[1]);
  const isRival = m[2] === undefined;
  const index = isRival ? 9 : Number(m[2]);
  const p = parseSlotKey(slotKey);
  const rival = isRival ? RIVALS[league - 1] : null;
  const timed = TIMED_MODES.includes(mode);
  const stars = [parseStar(s1), parseStar(s2), parseStar(s3)];
  // 02 §2.2 rule 9: an avoidLane objective puts the player's grid slot in an allowed lane (code lane index, 0-based).
  let gridLane = null;
  for (const star of stars) {
    for (const c of star.all) if (c.k === 'avoidLane') gridLane = c.lane - 1 === 1 ? 2 : 1;
  }
  return {
    id, league, index, name, mode,
    trackSlot: p.slot, variant: p.variant, slotKey: p.slotKey, classId,
    laps: timed ? null : length, durationS: timed ? length : null, nominalS,
    fieldSize, gridPos, gridLane,
    ai: { level, skill, skillStep: SKILL_STEP, rivalId: rival ? rival.id : null, rivalCar: rival ? rival.carId : null,
      rivalTune: rival ? { ...rival.tune } : null },
    recPR, purse, isRival,
    stars, starText: [s1, s2, s3],
  };
}

/** All 54 events in career order (league by league; E1..E8, then the rival duel). Records lack `ref`; see career.js. */
export const EVENTS = ROWS.map(buildEvent);

/** Event ids in career order. */
export const EVENT_IDS = EVENTS.map((e) => e.id);

const EVENT_BY_ID = Object.fromEntries(EVENTS.map((e) => [e.id, e]));

/**
 * Raw event row (no ref block, thresholds or medals). Most callers want `eventConfig` from career.js instead.
 * @param {string} eventId
 * @returns {Object|null}
 */
export function eventDef(eventId) {
  return Object.prototype.hasOwnProperty.call(EVENT_BY_ID, eventId) ? EVENT_BY_ID[eventId] : null;
}

/**
 * Events of one league in order (8 regular, then the rival duel).
 * @param {number} league 1..6
 * @returns {Object[]}
 */
export function leagueEvents(league) {
  return EVENTS.filter((e) => e.league === league);
}

/**
 * Id of a league's rival duel.
 * @param {number} league 1..6
 * @returns {string}
 */
export function rivalEventId(league) {
  return `L${league}B`;
}

// ---------------------------------------------------------------------------------------------------------------
// Feature unlock schedule (02 §1.7). Conditions: { tutorial: true } | { finished: eventId } | { rival: n }.

/** Feature id -> what unlocks it. `overdrive` is the cut stretch item and never unlocks in v1. */
export const UNLOCK_SCHEDULE = {
  career: { tutorial: true },
  garage: { finished: 'L1E1' },
  versus: { finished: 'L1E1' },
  missions: { finished: 'L1E2' },
  timeAttack: { finished: 'L1E3' },
  ghostLinks: { finished: 'L1E3' },
  dailyChallenge: { finished: 'L1E3' },
  streak: { finished: 'L1E3' },
  ranked: { rival: 1 },
  'tuning.gear': { rival: 1 },
  'tuning.magnet': { rival: 3 },
  'licence.B': { rival: 2 },
  'licence.A': { rival: 4 },
  'licence.S': { rival: 5 },
  credits: { rival: 6 },
};

/** Every cosmetic id the core grants by itself (rival bundles, league mastery). Car mastery ids are per car. */
export const CORE_GRANTED_COSMETICS = [
  ...RIVALS.flatMap((r) => r.reward.cosmetics),
  ...LEAGUES.map((l) => l.masteryPaint),
];

/**
 * Cosmetic ids granted by car mastery for one car: level 2 "Works" livery, level 5 "Master" livery and title.
 * @param {string} carId
 * @returns {{works:string, master:string, title:string}}
 */
export function masteryCosmetics(carId) {
  return { works: `livery.works.${carId}`, master: `livery.master.${carId}`, title: `title.master.${carId}` };
}
