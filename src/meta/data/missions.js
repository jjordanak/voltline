// Voltline meta — data of the daily systems (02 §8): the 33 mission templates, mission rewards, the streak table
// and streak track, the Daily Challenge constants and the season constants. Pure data; logic is in missions.js,
// streak.js and daily.js. Every tuning knob of 02 §15.2 for these systems lives here.

// ---------------------------------------------------------------------------------------------------------------
// Missions (02 §8.2)

/** Difficulty codes in slot order: one Easy, one Medium, one Hard mission per day. */
export const MISSION_DIFFS = Object.freeze(['E', 'M', 'H']);
/** Display names of the difficulties. */
export const MISSION_DIFF_NAMES = Object.freeze({ E: 'Easy', M: 'Medium', H: 'Hard' });
/** Reward base by difficulty; paid as round10(base x EM), with EM read when the set is drawn. */
export const MISSION_REWARD_BASE = Object.freeze({ E: 80, M: 120, H: 180 });
/** Bonus base for completing all three missions of a day (x EM). */
export const MISSION_BONUS_BASE = 120;
/** The ten mission categories; a day's three missions are always of three different categories. */
export const MISSION_CATEGORIES = Object.freeze([
  'volume', 'results', 'overtaking', 'edge', 'clean', 'boost', 'draft', 'pace', 'modes', 'garage',
]);

/**
 * @typedef {Object} MissionTemplate
 * @property {number} n row number in 02 §8.2
 * @property {string} id template id
 * @property {string} category one of MISSION_CATEGORIES
 * @property {'day'|'single'} scope `day` accumulates over the day's events; `single` must be reached in one event
 * @property {{E:(number|null), M:(number|null), H:(number|null)}} targets null = not offered at that difficulty
 * @property {string} text player-facing text; {n} = target, {X} = param
 * @property {string} [one] text used when the target is 1
 * @property {{E?:string, M?:string, H?:string}} [textBy] text per difficulty (overrides `text`)
 * @property {string} needs eligibility rule id, evaluated in missions.js ("offered only if")
 * @property {string} unit 'count' | 'km' | 's' | 'pct' (how progress and target are shown)
 */

function tpl(n, id, category, scope, e, m, h, needs, unit, text, extra = {}) {
  return Object.freeze({ n, id, category, scope, targets: Object.freeze({ E: e, M: m, H: h }), needs, unit, text, ...extra });
}

/** The 33 templates of 02 §8.2, in table order. */
export const MISSION_TEMPLATES = Object.freeze([
  tpl(1, 'finish_events', 'volume', 'day', 3, 5, 8, 'always', 'count', 'Finish {n} events'),
  tpl(2, 'drive_km', 'volume', 'day', 10, 20, 35, 'always', 'km', 'Drive {n} km'),
  tpl(3, 'win_events', 'results', 'day', 1, 2, 4, 'always', 'count', 'Win {n} events against opponents',
    { one: 'Win an event against opponents' }),
  tpl(4, 'podiums', 'results', 'day', 2, 4, 6, 'always', 'count', 'Finish in the top 3 against opponents {n} times'),
  tpl(5, 'earn_stars', 'results', 'day', 1, 2, 3, 'open_stars', 'count', 'Earn {n} new career stars',
    { one: 'Earn a new career star' }),
  tpl(6, 'lead_laps', 'results', 'day', 3, 6, 10, 'always', 'count', 'Lead {n} laps'),
  tpl(7, 'comeback', 'results', 'single', null, 1, 1, 'always', 'count', 'Come back from last at the end of lap 1', {
    textBy: Object.freeze({
      M: 'Finish in the top 3 after being last at the end of lap 1',
      H: 'Win after being last at the end of lap 1',
    }),
  }),
  tpl(8, 'overtakes_total', 'overtaking', 'day', 10, 20, 35, 'always', 'count', 'Make {n} overtakes'),
  tpl(9, 'overtakes_single', 'overtaking', 'single', 4, 6, 8, 'always', 'count', 'Make {n} overtakes in one event'),
  tpl(10, 'boost_passes', 'overtaking', 'day', 2, 4, 7, 'always', 'count', 'Overtake {n} cars while boosting'),
  tpl(11, 'rush_passes', 'overtaking', 'day', 15, 30, 50, 'rush_open', 'count', 'Pass {n} cars in Overtake Rush'),
  tpl(12, 'edge_time', 'edge', 'day', 30, 60, 100, 'always', 's', 'Spend {n} seconds on the edge'),
  tpl(13, 'edge_share', 'edge', 'single', 15, 20, 25, 'always', 'pct', 'Spend at least {n}% of one event on the edge'),
  tpl(14, 'edge_chain', 'edge', 'single', 2, 3, 4, 'always', 's', 'Hold one edge slide for {n} seconds'),
  tpl(15, 'edge_medal', 'edge', 'day', 1, 2, 3, 'edge_open', 'count', 'Score Silver or better in {n} Edge Run events',
    { one: 'Score Silver or better in an Edge Run event' }),
  tpl(16, 'clean_events', 'clean', 'day', 1, 3, 5, 'always', 'count', 'Finish {n} events without deslotting',
    { one: 'Finish an event without deslotting' }),
  tpl(17, 'clean_laps', 'clean', 'day', 5, 10, 18, 'always', 'count', 'Complete {n} clean laps (no deslot, no contact)'),
  tpl(18, 'no_contact', 'clean', 'day', 1, 2, 4, 'always', 'count', 'Finish {n} races without rear-ending anyone',
    { one: 'Finish a race without rear-ending anyone' }),
  tpl(19, 'near_saves', 'clean', 'day', 2, 4, 7, 'always', 'count', 'Save {n} near-deslots'),
  tpl(20, 'boosts_fired', 'boost', 'day', 5, 10, 18, 'always', 'count', 'Fire boost {n} times'),
  tpl(21, 'no_boost_win', 'boost', 'day', null, 1, 2, 'always', 'count', 'Win {n} events against opponents without boosting',
    { one: 'Win an event against opponents without boosting' }),
  tpl(22, 'draft_time', 'draft', 'day', 15, 30, 50, 'always', 's', 'Draft for {n} seconds'),
  tpl(23, 'slingshots', 'draft', 'day', 1, 3, 5, 'always', 'count', 'Make {n} slingshot passes',
    { one: 'Make a slingshot pass' }),
  tpl(24, 'fastest_laps', 'pace', 'day', 1, 2, 3, 'always', 'count', 'Set the fastest lap in {n} races',
    { one: 'Set the fastest lap in a race' }),
  tpl(25, 'pb_laps', 'pace', 'day', 1, 2, 3, 'ta_pbs', 'count', 'Beat {n} of your Time Attack personal bests',
    { one: 'Beat one of your Time Attack personal bests' }),
  tpl(26, 'daily_tier', 'modes', 'day', 1, 1, 1, 'daily', 'count', 'Daily Challenge', {
    textBy: Object.freeze({
      E: 'Finish the Daily Challenge',
      M: 'Reach Silver in the Daily Challenge',
      H: 'Reach Gold in the Daily Challenge',
    }),
  }),
  tpl(27, 'ranked_finish', 'modes', 'day', 1, 2, 4, 'ranked', 'count', 'Finish {n} ranked races',
    { one: 'Finish a ranked race' }),
  tpl(28, 'ranked_top2', 'modes', 'day', 1, 2, 3, 'ranked', 'count', 'Finish in the top 2 in {n} ranked races',
    { one: 'Finish in the top 2 in a ranked race' }),
  tpl(29, 'elim_final', 'modes', 'day', 1, 2, 3, 'elim_open', 'count', 'Reach the final two in {n} Elimination events',
    { one: 'Reach the final two in an Elimination event' }),
  tpl(30, 'class_events', 'garage', 'day', 2, 4, 6, 'owned_class', 'count', 'Finish {n} events in a Class {X} car'),
  tpl(31, 'car_variety', 'garage', 'day', 2, 3, 4, 'owned_cars', 'count', 'Finish events in {n} different cars'),
  tpl(32, 'buy_upgrades', 'garage', 'day', 1, 2, null, 'affordable_upgrades', 'count', 'Buy {n} upgrade levels',
    { one: 'Buy an upgrade level' }),
  tpl(33, 'tuned_win', 'garage', 'day', 1, 2, null, 'tuning', 'count', 'Win {n} events with non-neutral tuning',
    { one: 'Win an event with non-neutral tuning' }),
]);

const TEMPLATE_BY_ID = Object.freeze(Object.fromEntries(MISSION_TEMPLATES.map((t) => [t.id, t])));

/**
 * Look up a mission template.
 * @param {string} id
 * @returns {MissionTemplate|null}
 */
export function missionTemplate(id) {
  return Object.prototype.hasOwnProperty.call(TEMPLATE_BY_ID, id) ? TEMPLATE_BY_ID[id] : null;
}

/** The fixed set of the first day (02 §8.2): it teaches finishing, boosting and edge riding. */
export const FIRST_DAY_MISSIONS = Object.freeze([
  Object.freeze({ tpl: 'finish_events', diff: 'E' }),
  Object.freeze({ tpl: 'boosts_fired', diff: 'M' }),
  Object.freeze({ tpl: 'edge_time', diff: 'H' }),
]);

/**
 * Player-facing text of a mission.
 * @param {string} tplId template id
 * @param {'E'|'M'|'H'} diff
 * @param {number} target
 * @param {string|null} [param] the class for `class_events`
 * @returns {string} empty string for an unknown template
 */
export function missionText(tplId, diff, target, param = null) {
  const t = missionTemplate(tplId);
  if (!t) return '';
  let text = t.text;
  if (t.textBy && t.textBy[diff]) text = t.textBy[diff];
  else if (target === 1 && t.one) text = t.one;
  return text.replace('{n}', String(target)).replace('{X}', param === null || param === undefined ? '' : String(param));
}

// ---------------------------------------------------------------------------------------------------------------
// Streak (02 §8.4)

/** Coins (x EM) for cycle day 1..7. One cycle pays 1,100 x EM. */
export const STREAK_COINS = Object.freeze([50, 70, 100, 130, 150, 200, 400]);
/** Days in a streak cycle. */
export const STREAK_CYCLE_DAYS = 7;
/** Shields held by a new player, and the most that can be held. Shields cannot be bought. */
export const STREAK_SHIELD_START = 1;
export const STREAK_SHIELD_MAX = 2;
/** Streak track: the item granted when lifetime cycle number k (1-based) is completed. */
export const STREAK_TRACK = Object.freeze([
  'spark.ember_orange', 'paint.sunrise_coral', 'rail.lime', 'livery.lightning_fork', 'spark.prismatic',
  'paint.deep_teal', 'rail.rainbow_cycle', 'livery.circuit_trace', 'paint.ultraviolet', 'spark.starlight',
  'rail.slow_pulse_cyan', 'paint.polar_shift',
]);
/** From cycle 13 on a completed cycle pays round10(this x EM) instead of an item. */
export const STREAK_OVERFLOW_BASE = 1000;

// ---------------------------------------------------------------------------------------------------------------
// Daily Challenge (02 §8.3; the conditions of 03 §6.1 come from dailyx.js)

/** Seed string prefix: the PRNG is mulberry32(fnv1a("voltline-daily-" + dayKey)). */
export const DAILY_SEED_PREFIX = 'voltline-daily-';
/** Class draw weights in percent (draw 2). */
export const DAILY_CLASS_WEIGHTS = Object.freeze([['C', 25], ['B', 30], ['A', 30], ['S', 15]]);
/** Mode by weekday, Monday first. */
export const DAILY_MODE_BY_WEEKDAY = Object.freeze(['TA', 'RACE', 'EDGE', 'RUSH', 'ELIM', 'RACE', 'TA']);
/** Weekday ids, Monday first. */
export const DAILY_WEEKDAYS = Object.freeze(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
/** Uniform upgrade level of the loaner and of the AI field. */
export const DAILY_LEVEL = 3;
/** Skill of the best AI driver in a RACE / ELIM Daily; the k-th best has skill - 0.03 x (k - 1). */
export const DAILY_LEAD_SKILL = 0.82;
export const DAILY_SKILL_STEP = 0.03;
/** Field size on a track with three or more lanes, and on a two-lane track. */
export const DAILY_FIELD = Object.freeze({ size: 6, sizeTwoLane: 4 });
/** Event lengths: RACE round(nominal / PL) laps clamped; TA timed laps; EDGE and RUSH seconds. */
export const DAILY_LENGTH = Object.freeze({ raceNominalS: 100, raceMinLaps: 2, raceMaxLaps: 8, taLaps: 3, edgeS: 75, rushS: 80 });
/**
 * Time Attack tier factors over PL of the loaner itself at level 3 (bronze, silver, gold). R2-META-04 (lead ruling on
 * 02 §8.3's 1.08 / 1.03 / 1.00): the loaner gets no garage help, so a REF-equal gold was never reached (0 golds in 54
 * tries at skill 0.9 over 18 TA days, while RACE / ELIM gave gold in 58 %); at 1.03 skill 0.9 gets gold in 37 % of
 * single tries (67 % of days in three tries), skill 0.75 silver in 15 %. Career medals (MEDAL_FACTORS) are unchanged.
 */
export const DAILY_TA_FACTORS = Object.freeze({ bronze: 1.08, silver: 1.05, gold: 1.03 });
/**
 * Overtake Rush tier factors of the Daily over the REF's pass count (R2-META-04): gold = the REF's own count. The
 * career's RUSH_TIER_FACTORS (0.55 / 0.75 / 0.95) gave the weakest player gold on 42 % of Daily Rush tries.
 * Final round (24 Thursdays x 4 single tries, real session): bronze 0.75 → 0.80; single-try bronze+ / silver+ / gold
 * at skill 0.6: 41 / 13 / 3 %, 0.75: 69 / 31 / 16 %, 0.9: 94 / 73 / 40 % (TA / RACE / ELIM average 21 / 0 / 0,
 * 84 / 15 / 0, 100 / 92 / 66 %). No factor set does better: Rush passes depend little on skill in this sim (0.6 → 0.9
 * adds about 2.5 passes to 12–15, per-try spread 1–1.5), and a robust REF count would not help either (DECISIONS
 * 2026-12-14 final-meta). Career Rush events keep RUSH_TIER_FACTORS.
 */
export const DAILY_RUSH_TIER_FACTORS = Object.freeze({ bronze: 0.80, silver: 0.90, gold: 1.0 });
/** Tier reward bases (x EM): bronze, then the extra for silver, then the extra for gold. Gold directly pays all. */
export const DAILY_TIER_BASE = Object.freeze([100, 100, 150]);
/** Tier names by index. */
export const DAILY_MEDAL_NAMES = Object.freeze(['No medal', 'Bronze', 'Silver', 'Gold']);
/** Generator difficulty tier by class (03 §6.1). */
export const DAILY_GENERATOR_TIER = Object.freeze({ C: 3, B: 5, A: 7, S: 9 });
/** Daily records kept (the core prunes older ones at the day roll). */
export const DAILY_RECORD_DAYS = 60;

// ---------------------------------------------------------------------------------------------------------------
// Seasons (02 §8.5; the coin table SEASON_REWARD is in economy.js)

/** Ranked races a season needs before it pays its reward and counts for `ranked.seasonsPlayed`. */
export const SEASON_MIN_RACES = 5;
/** Season paint by calendar month, January first. The same month's paint returns every year. */
export const SEASON_PAINTS = Object.freeze([
  'paint.jan_frost', 'paint.feb_rosewood', 'paint.mar_sprout', 'paint.apr_rainfall', 'paint.may_meadow',
  'paint.jun_solstice', 'paint.jul_ember', 'paint.aug_dune', 'paint.sep_harvest', 'paint.oct_smoke',
  'paint.nov_slate', 'paint.dec_evergreen',
]);
/** Month names, January first. */
export const SEASON_MONTH_NAMES = Object.freeze([
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November',
  'December',
]);
/** Ranked tier names by index (03 §3.2), for season and achievement texts. */
export const SEASON_TIER_NAMES = Object.freeze(['Spark', 'Current', 'Surge', 'Arc', 'Storm', 'Volt']);
