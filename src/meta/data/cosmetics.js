// Voltline meta — the cosmetics catalog of 02 §7.2: ids, kinds, names, sources and prices. The render parameters
// (`params`) of every id are owned by src/render/cosmetics.js and are looked up by id; see cosmeticsShop.js for the
// seam. 131 items: 40 paints, 6 finishes, 33 liveries (13 global + 2 per car), 15 rail glows, 12 sparks, 25 titles.
// 30 of them are sold for coins (32,400 in total); 62 non-title items are earned. Boost trails are a cut stretch
// item and are not in the catalog.
//
// Source shapes (exactly one per item):
//   { type: 'free' }                               owned by everyone
//   { type: 'coins', price }                       bought in the paint booth
//   { type: 'rival', rival }                       first win against rival 1..6 (granted by the core)
//   { type: 'leagueMastery', league }              all 27 stars of league 1..6 (granted by the core)
//   { type: 'achievement', id, tier }              granted with that achievement tier
//   { type: 'streak', cycle }                      streak track item of lifetime cycle 1..12
//   { type: 'season', month }                      settling a ranked season of that calendar month (1..12)
//   { type: 'carMastery', carId, level }           car mastery level 2 or 5 of that car (granted by the core)

import { CARS } from './cars.js';

/** Cosmetic kinds = id namespaces, in paint-booth order. */
export const COSMETIC_KINDS = Object.freeze(['paint', 'finish', 'livery', 'rail', 'spark', 'title']);
/** Display names of the kinds. */
export const COSMETIC_KIND_NAMES = Object.freeze({
  paint: 'Paint', finish: 'Finish', livery: 'Livery', rail: 'Rail glow', spark: 'Spark', title: 'Title',
});
/** Equip slots each kind can go into (per car: paint, paint2, finish, livery; profile: rail, spark, title). */
export const COSMETIC_KIND_SLOTS = Object.freeze({
  paint: Object.freeze(['paint', 'paint2']), finish: Object.freeze(['finish']), livery: Object.freeze(['livery']),
  rail: Object.freeze(['rail']), spark: Object.freeze(['spark']), title: Object.freeze(['title']),
});
/** Source types of 02 §7.3. */
export const COSMETIC_SOURCE_TYPES = Object.freeze([
  'free', 'coins', 'rival', 'leagueMastery', 'achievement', 'streak', 'season', 'carMastery',
]);

const FREE = Object.freeze({ type: 'free' });
const coins = (price) => Object.freeze({ type: 'coins', price });
const rival = (n) => Object.freeze({ type: 'rival', rival: n });
const league = (n) => Object.freeze({ type: 'leagueMastery', league: n });
const achievement = (id, tier) => Object.freeze({ type: 'achievement', id, tier });
const streak = (cycle) => Object.freeze({ type: 'streak', cycle });
const season = (month) => Object.freeze({ type: 'season', month });
const mastery = (carId, level) => Object.freeze({ type: 'carMastery', carId, level });

function item(kind, key, name, source, extra = {}) {
  return Object.freeze({ id: `${kind}.${key}`, kind, name, source, carId: null, hidden: false, ...extra });
}

const PAINTS = [
  // Free from the start (6)
  item('paint', 'volt_yellow', 'Volt Yellow', FREE), item('paint', 'signal_red', 'Signal Red', FREE),
  item('paint', 'cobalt', 'Cobalt', FREE), item('paint', 'bone_white', 'Bone White', FREE),
  item('paint', 'graphite', 'Graphite', FREE), item('paint', 'leaf_green', 'Leaf Green', FREE),
  // Coins (10, total 6,000)
  item('paint', 'tangerine', 'Tangerine', coins(300)), item('paint', 'teal', 'Teal', coins(300)),
  item('paint', 'violet', 'Violet', coins(400)), item('paint', 'hot_pink', 'Hot Pink', coins(400)),
  item('paint', 'sky_blue', 'Sky Blue', coins(500)), item('paint', 'burgundy', 'Burgundy', coins(500)),
  item('paint', 'mint', 'Mint', coins(600)), item('paint', 'copper', 'Copper', coins(800)),
  item('paint', 'midnight_blue', 'Midnight Blue', coins(1000)), item('paint', 'pearl_white', 'Pearl White', coins(1200)),
  // League mastery (6)
  item('paint', 'workbench_amber', 'Workbench Amber', league(1)), item('paint', 'neon_fuchsia', 'Neon Fuchsia', league(2)),
  item('paint', 'skyline_indigo', 'Skyline Indigo', league(3)), item('paint', 'canyon_rust', 'Canyon Rust', league(4)),
  item('paint', 'glacier_mint', 'Glacier Mint', league(5)), item('paint', 'grand_prix_gold', 'Grand Prix Gold', league(6)),
  // Rival 6 / all 162 stars (2)
  item('paint', 'champion_black', 'Champion Black', rival(6)),
  item('paint', 'volt_chrome', 'Volt Chrome', achievement('star_collector', 4)),
  // Streak track (4)
  item('paint', 'sunrise_coral', 'Sunrise Coral', streak(2)), item('paint', 'deep_teal', 'Deep Teal', streak(6)),
  item('paint', 'ultraviolet', 'Ultraviolet', streak(9)), item('paint', 'polar_shift', 'Polar Shift', streak(12)),
  // Season (12, one per calendar month)
  item('paint', 'jan_frost', 'Jan Frost', season(1)), item('paint', 'feb_rosewood', 'Feb Rosewood', season(2)),
  item('paint', 'mar_sprout', 'Mar Sprout', season(3)), item('paint', 'apr_rainfall', 'Apr Rainfall', season(4)),
  item('paint', 'may_meadow', 'May Meadow', season(5)), item('paint', 'jun_solstice', 'Jun Solstice', season(6)),
  item('paint', 'jul_ember', 'Jul Ember', season(7)), item('paint', 'aug_dune', 'Aug Dune', season(8)),
  item('paint', 'sep_harvest', 'Sep Harvest', season(9)), item('paint', 'oct_smoke', 'Oct Smoke', season(10)),
  item('paint', 'nov_slate', 'Nov Slate', season(11)), item('paint', 'dec_evergreen', 'Dec Evergreen', season(12)),
];

const FINISHES = [
  item('finish', 'gloss', 'Gloss', FREE),
  item('finish', 'matte', 'Matte', coins(1500)), item('finish', 'metallic', 'Metallic', coins(2500)),
  item('finish', 'pearlescent', 'Pearlescent', coins(4000)),
  item('finish', 'chrome', 'Chrome', achievement('maxed_out', 2)),
  item('finish', 'neon_wire', 'Neon Wire', achievement('volt_hunter', 2)),
];

const LIVERIES = [
  item('livery', 'solid', 'Solid', FREE), item('livery', 'centre_stripe', 'Centre Stripe', FREE),
  item('livery', 'twin_stripe', 'Twin Stripe', coins(400)), item('livery', 'side_flash', 'Side Flash', coins(400)),
  item('livery', 'half_split', 'Half Split', coins(600)), item('livery', 'chequer_band', 'Chequer Band', coins(800)),
  item('livery', 'bolt', 'Bolt', coins(1000)), item('livery', 'fade', 'Fade', coins(1200)),
  item('livery', 'pinstripe_grid', 'Pinstripe Grid', coins(1500)), item('livery', 'hazard', 'Hazard', coins(1800)),
  item('livery', 'mesa_bands', 'Mesa Bands', rival(4)),
  item('livery', 'lightning_fork', 'Lightning Fork', streak(4)), item('livery', 'circuit_trace', 'Circuit Trace', streak(8)),
  // "Works" (mastery 2) and "Master" (mastery 5) for each car, usable only on that car
  ...CARS.flatMap((c) => [
    item('livery', `works.${c.id}`, `${c.name} Works`, mastery(c.id, 2), { carId: c.id }),
    item('livery', `master.${c.id}`, `${c.name} Master`, mastery(c.id, 5), { carId: c.id }),
  ]),
];

const RAILS = [
  item('rail', 'cyan', 'Cyan', FREE), item('rail', 'white', 'White', FREE), item('rail', 'magenta', 'Magenta', FREE),
  item('rail', 'orange', 'Orange', coins(800)), item('rail', 'violet', 'Violet', coins(800)),
  item('rail', 'red', 'Red', coins(1200)), item('rail', 'gold', 'Gold', coins(1800)),
  item('rail', 'ice_blue', 'Ice Blue', coins(2400)),
  item('rail', 'lamp_amber', 'Lamp Amber', rival(1)), item('rail', 'rooftop_ultraviolet', 'Rooftop Ultraviolet', rival(3)),
  item('rail', 'lime', 'Lime', streak(3)), item('rail', 'rainbow_cycle', 'Rainbow Cycle', streak(7)),
  item('rail', 'slow_pulse_cyan', 'Slow Pulse Cyan', streak(11)),
  item('rail', 'pulse_white', 'Pulse White', achievement('climber', 3)),
  item('rail', 'heartbeat_red', 'Heartbeat Red', achievement('regular', 4)),
];

const SPARKS = [
  item('spark', 'white_gold', 'White-Gold', FREE), item('spark', 'blue', 'Blue', FREE),
  item('spark', 'green', 'Green', coins(600)), item('spark', 'pink', 'Pink', coins(600)),
  item('spark', 'purple', 'Purple', coins(1000)), item('spark', 'red', 'Red', coins(1500)),
  item('spark', 'arcade_magenta', 'Arcade Magenta', rival(2)), item('spark', 'glacier_ice', 'Glacier Ice', rival(5)),
  item('spark', 'ember_orange', 'Ember Orange', streak(1)), item('spark', 'prismatic', 'Prismatic', streak(5)),
  item('spark', 'starlight', 'Starlight', streak(10)),
  item('spark', 'gold_leaf', 'Gold Leaf', achievement('edge_dweller', 3)),
];

const TITLES = [
  item('title', 'rookie', 'Rookie', FREE),
  // 13 from achievements (02 §9, "Extra reward")
  item('title', 'rival_slayer', 'Rival Slayer', achievement('rival_slayer', 3)),
  item('title', 'completionist', 'Completionist', achievement('clean_sweep', 3)),
  item('title', 'serial_winner', 'Serial Winner', achievement('winners_circle', 4)),
  item('title', 'underdog', 'Underdog', achievement('underdog', 3)),
  item('title', 'untouchable', 'Untouchable', achievement('untouchable', 3)),
  item('title', 'frequent_flyer', 'Frequent Flyer', achievement('flying_lessons', 3)),
  item('title', 'air_mail', 'Air Mail', achievement('air_mail', 1), { hidden: true }),
  item('title', 'overtaker', 'Overtaker', achievement('overtaker', 4)),
  item('title', 'gold_standard', 'Gold Standard', achievement('gold_standard', 3)),
  item('title', 'voltmaster', 'Voltmaster', achievement('volt_hunter', 3)),
  item('title', 'chief_mechanic', 'Chief Mechanic', achievement('wrench_time', 4)),
  item('title', 'regular', 'Regular', achievement('regular', 3)),
  item('title', 'daily_driver', 'Daily Driver', achievement('daily_driver', 4)),
  // Rival 6, and one per car at mastery 5
  item('title', 'voltline_champion', 'Voltline Champion', rival(6)),
  ...CARS.map((c) => item('title', `master.${c.id}`, `${c.name} Master`, mastery(c.id, 5))),
];

/** The whole catalog, grouped by kind in paint-booth order. */
export const COSMETICS = Object.freeze([...PAINTS, ...FINISHES, ...LIVERIES, ...RAILS, ...SPARKS, ...TITLES]);

/** Every catalog id. */
export const COSMETIC_IDS = Object.freeze(COSMETICS.map((c) => c.id));

const BY_ID = Object.freeze(Object.fromEntries(COSMETICS.map((c) => [c.id, c])));

/**
 * Look up a catalog entry.
 * @param {string} id
 * @returns {{id:string, kind:string, name:string, source:Object, carId:(string|null), hidden:boolean}|null}
 *   `carId` is set for per-car liveries (usable only on that car); `hidden` marks the reward of the hidden
 *   achievement (shown as "???" until owned)
 */
export function cosmeticDef(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(BY_ID, id) ? BY_ID[id] : null;
}

/**
 * Catalog entries of one kind, in catalog order.
 * @param {string} kind one of COSMETIC_KINDS
 * @returns {Object[]}
 */
export function cosmeticsOfKind(kind) {
  return COSMETICS.filter((c) => c.kind === kind);
}

/** Total price of the 30 coin-priced items (32,400), computed from the table. */
export const COSMETIC_COIN_TOTAL = COSMETICS.reduce((n, c) => n + (c.source.type === 'coins' ? c.source.price : 0), 0);
