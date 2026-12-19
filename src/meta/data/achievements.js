// Voltline meta — the 45 achievements of 02 §9 (143 tiers, 78,550 coins). Pure data; evaluation is in
// achievements.js. Progress is always derived from the save through `key`; only the highest paid tier is stored.

/** Standard coins for tiers I..IV, and for three-tier achievements. Coins are flat (never multiplied by EM). */
const STD4 = Object.freeze([100, 300, 800, 2000]);
const STD3 = Object.freeze([100, 300, 800]);

/** Roman numerals of the tiers, index = tier. */
export const ACHIEVEMENT_TIER_NUMERALS = Object.freeze(['', 'I', 'II', 'III', 'IV']);

/**
 * @typedef {Object} AchievementDef
 * @property {number} n row number in 02 §9
 * @property {string} id
 * @property {string} name
 * @property {string} key stat key the progress is derived from (see `achievementValue` in achievements.js)
 * @property {number[]} thresholds value needed for tier 1, 2, ... (ascending)
 * @property {number[]} coins coins per tier (same length as thresholds)
 * @property {Object<number, string[]>} rewards cosmetic ids granted with a tier (the "Extra reward" column)
 * @property {string} goal player-facing goal with {n} = the tier's threshold
 * @property {string[]} [goals] goal text per tier (overrides `goal`)
 * @property {string|null} one goal text for a tier whose threshold is 1 (singular wording, as missions' `one`)
 * @property {string} unit 'count' | 's' | 'km' | 'tier'
 * @property {boolean} hidden shown as "???" until tier 1 is earned
 */

function ach(n, id, name, key, thresholds, coins, goal, extra = {}) {
  return Object.freeze({
    n, id, name, key,
    thresholds: Object.freeze(thresholds.slice()),
    coins: Object.freeze(coins.slice()),
    rewards: Object.freeze(extra.rewards || {}),
    goal,
    goals: extra.goals ? Object.freeze(extra.goals.slice()) : null,
    one: extra.one || null,
    unit: extra.unit || 'count',
    hidden: extra.hidden === true,
  });
}

/** The 45 achievements in table order. */
export const ACHIEVEMENTS = Object.freeze([
  ach(1, 'star_collector', 'Star Collector', 'career.stars', [20, 60, 110, 162], STD4, 'Earn {n} career stars',
    { rewards: { 4: ['paint.volt_chrome'] } }),
  ach(2, 'rival_slayer', 'Rival Slayer', 'career.rivalsBeaten', [1, 3, 6], STD3, 'Beat {n} rivals',
    { rewards: { 3: ['title.rival_slayer'] }, goals: ['Beat a rival', 'Beat 3 rivals', 'Beat all 6 rivals'] }),
  ach(3, 'clean_sweep', 'Clean Sweep', 'career.leaguesMastered', [1, 3, 6], STD3, 'Earn all 27 stars in {n} leagues',
    { rewards: { 3: ['title.completionist'] }, goals: ['Earn all 27 stars in a league', 'Earn all 27 stars in 3 leagues',
      'Earn all 27 stars in all 6 leagues'] }),
  ach(4, 'podium_regular', 'Podium Regular', 'stats.podiums', [3, 30, 100, 250], STD4,
    'Finish in the top 3 against opponents {n} times'),
  ach(5, 'winners_circle', 'Winner\'s Circle', 'stats.wins', [1, 15, 60, 150], STD4, 'Win {n} events against opponents',
    { rewards: { 4: ['title.serial_winner'] }, goals: ['Win an event against opponents', 'Win 15 events against opponents',
      'Win 60 events against opponents', 'Win 150 events against opponents'] }),
  ach(6, 'underdog', 'Underdog', 'stats.underdogWins', [1, 5, 20], STD3,
    'Win {n} career events in a car at least 8 PR below the recommendation', { rewards: { 3: ['title.underdog'] },
      one: 'Win a career event in a car at least 8 PR below the recommendation' }),
  ach(7, 'edge_dweller', 'Edge Dweller', 'stats.edgeTime', [60, 1000, 4000, 12000], STD4, 'Spend {n} seconds on the edge',
    { rewards: { 3: ['spark.gold_leaf'] }, unit: 's' }),
  ach(8, 'tightrope', 'Tightrope', 'stats.bestEdgeChain', [2, 4, 6], STD3, 'Hold one edge slide for {n} seconds',
    { unit: 's' }),
  ach(9, 'clean_sheet', 'Clean Sheet', 'stats.cleanEvents', [3, 30, 120, 250], STD4, 'Finish {n} events without deslotting'),
  ach(10, 'untouchable', 'Untouchable', 'stats.bestCleanStreak', [3, 8, 15], STD3,
    'Finish {n} events in a row without deslotting', { rewards: { 3: ['title.untouchable'] } }),
  ach(11, 'flying_lessons', 'Flying Lessons', 'stats.deslots', [10, 100, 500], [50, 100, 200], 'Deslot {n} times',
    { rewards: { 3: ['title.frequent_flyer'] } }),
  ach(12, 'saved_it', 'Saved It', 'stats.nearSaves', [10, 100, 500], STD3, 'Save {n} near-deslots'),
  ach(13, 'full_send', 'Full Send', 'stats.boostsFired', [10, 250, 1500], STD3, 'Fire boost {n} times'),
  ach(14, 'battery_saver', 'Battery Saver', 'stats.noBoostWins', [1, 10, 30], STD3,
    'Win {n} events against opponents without boosting', { one: 'Win an event against opponents without boosting' }),
  ach(15, 'air_mail', 'Air Mail', 'stats.airMail', [1], [200], 'Deslot at 95% of your car\'s top speed or more',
    { rewards: { 1: ['title.air_mail'] }, hidden: true }),
  ach(16, 'overtaker', 'Overtaker', 'stats.overtakes', [25, 300, 1500, 4000], STD4, 'Make {n} overtakes',
    { rewards: { 4: ['title.overtaker'] } }),
  ach(17, 'slipstreamer', 'Slipstreamer', 'stats.draftTime', [60, 600, 3000], STD3, 'Draft for {n} seconds', { unit: 's' }),
  ach(18, 'slingshot', 'Slingshot', 'stats.draftOvertakes', [5, 50, 250], STD3, 'Make {n} slingshot passes'),
  ach(19, 'comeback_kid', 'Comeback Kid', 'stats.comebackWins', [1, 5, 20], STD3,
    'Win {n} races after being last at the end of lap 1', { one: 'Win a race after being last at the end of lap 1' }),
  ach(20, 'photo_finish', 'Photo Finish', 'stats.photoFinishes', [1, 5, 15], STD3, 'Win {n} races by less than 0.20 s',
    { one: 'Win a race by less than 0.20 s' }),
  ach(21, 'lights_to_flag', 'Lights to Flag', 'stats.lightsToFlag', [1, 8, 25], STD3,
    'Win {n} races of 4 laps or more leading at the end of every lap',
    { one: 'Win a race of 4 laps or more leading at the end of every lap' }),
  ach(22, 'paint_intact', 'Paint Intact', 'stats.noContactWins', [3, 20, 60], STD3, 'Win {n} races without any contact'),
  ach(23, 'last_one_standing', 'Last One Standing', 'stats.elimWins', [1, 8, 25], STD3, 'Win {n} Elimination events',
    { one: 'Win an Elimination event' }),
  ach(24, 'rush_royalty', 'Rush Royalty', 'stats.rushPasses', [50, 500, 2000], STD3, 'Pass {n} cars in Overtake Rush'),
  ach(25, 'medal_cabinet', 'Medal Cabinet', 'ta.medals>=1', [5, 20, 44], STD3, 'Hold a Time Attack medal on {n} track and class pairs'),
  ach(26, 'gold_standard', 'Gold Standard', 'ta.medals>=3', [3, 15, 44], STD3, 'Hold a Gold or Volt medal on {n} track and class pairs',
    { rewards: { 3: ['title.gold_standard'] } }),
  ach(27, 'volt_hunter', 'Volt Hunter', 'ta.medals>=4', [1, 11, 44], [300, 1200, 4000], 'Hold a Volt medal on {n} track and class pairs',
    { rewards: { 2: ['finish.neon_wire'], 3: ['title.voltmaster'] }, one: 'Hold a Volt medal on a track and class pair' }),
  ach(28, 'ghostbuster', 'Ghostbuster', 'stats.pbImproved', [5, 40, 120], STD3, 'Beat your own Time Attack best {n} times'),
  ach(29, 'challenger', 'Challenger', 'stats.ghostLinksBeaten', [1, 5, 20], STD3, 'Beat {n} ghost challenge links from friends',
    { one: 'Beat a ghost challenge link from a friend' }),
  ach(30, 'gauntlet_thrown', 'Gauntlet Thrown', 'stats.ghostLinksCreated', [1, 10], [100, 300], 'Create {n} ghost challenge links',
    { one: 'Create a ghost challenge link' }),
  ach(31, 'garage_builder', 'Garage Builder', 'garage.owned', [3, 6, 10], STD3, 'Own {n} cars'),
  ach(32, 'wrench_time', 'Wrench Time', 'stats.upgradesBought', [6, 60, 180, 360], STD4, 'Buy {n} upgrade levels',
    { rewards: { 4: ['title.chief_mechanic'] } }),
  ach(33, 'maxed_out', 'Maxed Out', 'garage.maxed', [1, 4, 10], STD3, 'Fully upgrade {n} cars',
    { rewards: { 2: ['finish.chrome'] }, one: 'Fully upgrade a car' }),
  ach(34, 'car_whisperer', 'Car Whisperer', 'garage.masteryLevels', [5, 20, 50], STD3, 'Reach {n} car mastery levels in total'),
  ach(35, 'setup_artist', 'Setup Artist', 'stats.tunedTracks.size', [3, 11], [100, 300],
    'Win on {n} different tracks with non-neutral tuning'),
  ach(36, 'dressed_to_win', 'Dressed to Win', 'cosmetics.owned', [10, 30, 60], STD3, 'Own {n} cosmetic items'),
  ach(37, 'regular', 'Regular', 'streak.best', [3, 7, 30, 100], STD4, 'Reach a daily streak of {n} days',
    { rewards: { 3: ['title.regular'], 4: ['rail.heartbeat_red'] } }),
  ach(38, 'mission_control', 'Mission Control', 'stats.missionsCompleted', [9, 60, 200, 500], STD4, 'Complete {n} daily missions'),
  ach(39, 'daily_driver', 'Daily Driver', 'daily.completedTotal', [3, 30, 100, 200], STD4, 'Finish {n} Daily Challenges',
    { rewards: { 4: ['title.daily_driver'] } }),
  ach(40, 'daily_gold', 'Daily Gold', 'daily.goldTotal', [3, 20, 60], STD3, 'Earn Gold in {n} Daily Challenges'),
  ach(41, 'odometer', 'Odometer', 'stats.distanceKm', [50, 500, 1500, 3000], STD4, 'Drive {n} km', { unit: 'km' }),
  ach(42, 'climber', 'Climber', 'ranked.peakTier', [1, 2, 4, 5], STD4, 'Reach ranked tier {n}',
    { rewards: { 3: ['rail.pulse_white'] }, unit: 'tier',
      goals: ['Reach the Current tier in Ranked', 'Reach the Surge tier in Ranked', 'Reach the Storm tier in Ranked',
        'Reach the Volt tier in Ranked'] }),
  ach(43, 'ranked_veteran', 'Ranked Veteran', 'ranked.races', [10, 100, 300], STD3, 'Finish {n} ranked races'),
  ach(44, 'season_ticket', 'Season Ticket', 'ranked.seasonsPlayed', [1, 3, 12], STD3,
    'Play {n} ranked seasons with 5 races or more', { one: 'Play a ranked season with 5 races or more' }),
  ach(45, 'house_rules', 'House Rules', 'versus.matches', [1, 10, 50], [100, 300, 500], 'Finish {n} local Versus matches',
    { one: 'Finish a local Versus match' }),
]);

/** Achievement ids in table order. */
export const ACHIEVEMENT_IDS = Object.freeze(ACHIEVEMENTS.map((a) => a.id));

const BY_ID = Object.freeze(Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a])));

/**
 * Look up an achievement definition.
 * @param {string} id
 * @returns {AchievementDef|null}
 */
export function achievementDef(id) {
  return Object.prototype.hasOwnProperty.call(BY_ID, id) ? BY_ID[id] : null;
}

/** Total number of tiers (143) and of coins (78,550) over all achievements, computed from the table. */
export const ACHIEVEMENT_TIER_TOTAL = ACHIEVEMENTS.reduce((n, a) => n + a.thresholds.length, 0);
export const ACHIEVEMENT_COIN_TOTAL = ACHIEVEMENTS.reduce((n, a) => n + a.coins.reduce((x, y) => x + y, 0), 0);

function group(n) {
  const s = String(Math.round(n));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ',';
    out += s[i];
  }
  return out;
}

/**
 * Player-facing goal of one tier, e.g. "Make 300 overtakes".
 * @param {string} id achievement id
 * @param {number} tier 1-based
 * @returns {string} empty string for an unknown achievement or tier
 */
export function achievementGoal(id, tier) {
  const a = achievementDef(id);
  if (!a || tier < 1 || tier > a.thresholds.length) return '';
  if (a.goals && a.goals[tier - 1]) return a.goals[tier - 1];
  if (a.thresholds[tier - 1] === 1 && a.one) return a.one;
  return a.goal.replace('{n}', group(a.thresholds[tier - 1]));
}
