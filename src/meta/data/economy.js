// Voltline meta — economy constants (02 §1.1, §6). Every coin table lives here.
// All coin amounts are integers; every multiplied amount goes through round10 (halves up, minimum 10).
// Multipliers are also kept as integers x10 so that halves round identically on every engine.

/** First-place coins per 100 s of event at multiplier 1.0. */
export const PURSE_RATE = 150;

/** League economy multiplier M[L], index = league - 1. */
export const LEAGUE_MULT = [1.0, 1.3, 1.7, 2.2, 2.8, 3.5];
/** The same multipliers x10, for exact integer arithmetic. */
export const LEAGUE_MULT_X10 = [10, 13, 17, 22, 28, 35];

/** Class multiplier KM for non-career purses (Time Attack free play). */
export const CLASS_PURSE_MULT = { C: 1.0, B: 1.7, A: 2.8, S: 3.5 };
export const CLASS_PURSE_MULT_X10 = { C: 10, B: 17, A: 28, S: 35 };

/** Ranked tier multiplier TM, tier index 0..5 (Spark, Current, Surge, Arc, Storm, Volt). */
export const RANKED_TIER_MULT = [1.2, 1.7, 2.2, 2.8, 3.4, 4.0];
export const RANKED_TIER_MULT_X10 = [12, 17, 22, 28, 34, 40];

/** One-time reward multiplier RM by class (medals, car mastery). */
export const REWARD_MULT = { C: 1.0, B: 1.5, A: 2.2, S: 3.0 };
export const REWARD_MULT_X10 = { C: 10, B: 15, A: 22, S: 30 };

/** Wallet clamp (02 §6.5). */
export const COIN_MAX = 9999999;

/** Number of committed result ids remembered for idempotency (02 §6.5). */
export const COMMIT_MEMORY = 20;

/**
 * Round to the nearest 10, halves up, minimum 10 (02 §1.1).
 * A 1e-9 nudge absorbs binary floating point error so that 104.99999999999999 counts as 105.
 * @param {number} x
 * @returns {number} a multiple of 10, at least 10
 */
export function round10(x) {
  if (!Number.isFinite(x)) return 10;
  return Math.max(10, Math.floor(x / 10 + 0.5 + 1e-9) * 10);
}

/**
 * Exact round10 of the fraction num / den for non-negative integers (den > 0). Used for every shipped table.
 * @param {number} num integer numerator
 * @param {number} den integer denominator
 * @returns {number}
 */
export function round10Ratio(num, den) {
  return Math.max(10, Math.floor((num + 5 * den) / (10 * den)) * 10);
}

/**
 * round10(base x EM) for an economy multiplier with one decimal (1.0 .. 4.0).
 * @param {number} base integer coin amount at multiplier 1.0
 * @param {number} em economy multiplier, e.g. 1.7
 * @returns {number}
 */
export function emCoins(base, em) {
  return round10Ratio(Math.round(base) * Math.round(em * 10), 10);
}

/** Payout fraction (percent) by final position, RACE / ELIM / Ranked. Positions past 6 pay the last entry. */
export const POSITION_PCT = [100, 75, 55, 40, 30, 20];
/** Payout fraction (percent) in a DUEL. */
export const DUEL_PCT = { win: 100, loss: 35 };
/** Payout fraction (percent) by medal tier reached in this run (index 0 none .. 4 volt), TA / EDGE / RUSH. */
export const TIER_PCT = [25, 50, 70, 100, 100];

/** Style bonuses (02 §6.2.2): percent of the purse added to the payout fraction on finished runs. */
export const STYLE_BONUSES = [
  { id: 'clean_run', name: 'Clean run', pct: 15, modes: ['RACE', 'ELIM', 'DUEL', 'TA', 'EDGE', 'RUSH'] },
  { id: 'fastest_lap', name: 'Fastest lap', pct: 10, modes: ['RACE', 'ELIM', 'DUEL'] },
  { id: 'edge_rider', name: 'Edge rider', pct: 10, modes: ['RACE', 'ELIM', 'DUEL', 'TA', 'EDGE', 'RUSH'] },
  { id: 'hard_charger', name: 'Hard charger', pct: 10, modes: ['RACE', 'ELIM'] },
  { id: 'personal_best', name: 'Personal best', pct: 10, modes: ['TA', 'EDGE', 'RUSH'] },
];
/** Edge rider needs edgeTime >= this share of totalTime. */
export const EDGE_RIDER_SHARE = 0.15;
/** Hard charger needs at least this many overtakes. */
export const HARD_CHARGER_PASSES = 5;

/** Coins per career star by league (index = league - 1). Total available 20,250. */
export const STAR_VALUE = [60, 80, 100, 130, 170, 210];
/** First win against each rival (index = rival - 1). Total 10,600. */
export const RIVAL_BONUS = [500, 800, 1200, 1700, 2400, 4000];
/** League mastery (all 27 stars), index = league - 1. Total 12,000. */
export const LEAGUE_MASTERY_BONUS = [800, 1100, 1500, 2000, 2600, 4000];
/** Shakedown tutorial completed. */
export const TUTORIAL_REWARD = 150;

/** Time Attack medal base coins (bronze, silver, gold, volt) at RM 1.0 (02 §6.2.4). */
export const MEDAL_BASE = [30, 60, 120, 250];
export const MEDAL_NAMES = ['none', 'bronze', 'silver', 'gold', 'volt'];

/**
 * One-time coins for reaching a Time Attack medal tier.
 * @param {string} classId 'C' | 'B' | 'A' | 'S'
 * @param {number} tier medal index 1..4
 * @returns {number}
 */
export function medalCoins(classId, tier) {
  if (tier < 1 || tier > 4) return 0;
  return round10Ratio(MEDAL_BASE[tier - 1] * REWARD_MULT_X10[classId], 10);
}

/** Medal factors over REF laps (02 §1.3). */
export const MEDAL_FACTORS = { bronze: 1.08, silver: 1.03, gold: 1.0, volt: 0.985 };
/** Edge Run score tiers as a share of ref.edgeScore (rounded to 10 points). */
export const EDGE_TIER_FACTORS = { bronze: 0.5, silver: 0.72, gold: 0.92 };
/** Overtake Rush tiers as a share of ref.rushCount (rounded, forced strictly increasing). */
export const RUSH_TIER_FACTORS = { bronze: 0.55, silver: 0.75, gold: 0.95 };

/** Car mastery (02 §3.5): odometer thresholds in metres for levels 1..5. */
export const MASTERY_ODO_M = [15000, 40000, 90000, 180000, 320000];
/** Coin base per mastery level (x RM); 0 = that level pays a cosmetic instead. Total over all cars 17,900. */
export const MASTERY_COIN_BASE = [100, 0, 300, 600, 0];

/**
 * Coins paid when a car reaches a mastery level.
 * @param {string} classId
 * @param {number} level 1..5
 * @returns {number} 0 for the cosmetic levels (2 and 5)
 */
export function masteryCoins(classId, level) {
  const base = MASTERY_COIN_BASE[level - 1] || 0;
  return base > 0 ? round10Ratio(base * REWARD_MULT_X10[classId], 10) : 0;
}

/** Ranked: one-time coins the first time tier index 1..5 is reached (index 0 unused). Total 9,200. */
export const RANKED_PROMO = [0, 400, 800, 1500, 2500, 4000];
/** Ranked: season reward by the season's peak tier 0..5 (02 §8.5). */
export const SEASON_REWARD = [200, 400, 800, 1400, 2200, 3200];

/** Ghost challenge links: base coins (x EM) and the daily cap of paid links (02 §6.2.5). */
export const GHOST_LINK_BASE = 100;
export const GHOST_LINKS_PER_DAY = 3;
/** Remembered link hashes per list. */
export const GHOST_LINK_MEMORY = 50;

/**
 * Career purse literal check: round10(150 x M[league] x nominalS / 100), in integer arithmetic.
 * @param {number} league 1..6
 * @param {number} nominalS whole seconds
 * @returns {number}
 */
export function careerPurse(league, nominalS) {
  return round10Ratio(PURSE_RATE * LEAGUE_MULT_X10[league - 1] * Math.round(nominalS), 1000);
}

/**
 * Time Attack free play purse: round10(150 x KM[class] x 3.8 x PL0 / 100) (02 §6.2.5).
 * @param {string} classId
 * @param {number} pl0 REF lap at level 0 for the pair, seconds
 * @returns {number}
 */
export function freePlayPurse(classId, pl0) {
  const ms = Math.round(pl0 * 1000); // laps are stored to 0.001 s
  return round10Ratio(PURSE_RATE * CLASS_PURSE_MULT_X10[classId] * 38 * ms, 10 * 10 * 100 * 1000);
}

/**
 * Ranked purse: round10(150 x TM[tier] x nominalSeconds / 100) (02 §6.2.6).
 * @param {number} tier 0..5
 * @param {number} nominalS whole seconds
 * @returns {number}
 */
export function rankedPurse(tier, nominalS) {
  const t = Math.min(5, Math.max(0, Math.floor(tier) || 0));
  return round10Ratio(PURSE_RATE * RANKED_TIER_MULT_X10[t] * Math.max(0, Math.round(nominalS)), 1000);
}

/**
 * Coins paid for one run: round10(purse x (payoutPct + bonusPct) / 100). Zero when there is no purse.
 * @param {number} purse first-place coins
 * @param {number} payoutPct integer percent
 * @param {number} bonusPct integer percent
 * @returns {number}
 */
export function purseCoins(purse, payoutPct, bonusPct) {
  if (!(purse > 0)) return 0;
  return round10Ratio(Math.round(purse) * (payoutPct + bonusPct), 100);
}

/**
 * The median-player pacing model of 02 §6.4, as data, so tests and tools can re-derive the numbers.
 * `expected` rows are 02's own results per league.
 */
export const PACING_MODEL = {
  overheadS: 40,
  garagePct: 12,
  sidePct: 15,
  rivalAttemptFactor: 1.5,
  avgBonusPct: 15,
  topUpAttemptsPerStar: 1.6,
  median: {
    attempts: [1.3, 1.5, 1.7, 1.9, 2.1, 2.3],
    payout: [0.80, 0.75, 0.70, 0.68, 0.66, 0.64],
    stars: [2.2, 2.1, 2.0, 1.9, 1.9, 1.8],
  },
  expected: [
    { league: 1, minutes: 35, purses: 1837, starsRival: 1688, dailies: 924, achievements: 1800, total: 6250, parity: 890 },
    { league: 2, minutes: 45, purses: 3020, starsRival: 2312, dailies: 1537, achievements: 1500, total: 8369, parity: 6520 },
    { league: 3, minutes: 52, purses: 4314, starsRival: 3000, dailies: 2308, achievements: 2000, total: 11623, parity: 10990 },
    { league: 4, minutes: 67, purses: 7349, starsRival: 3936, dailies: 3835, achievements: 2500, total: 17621, parity: 22150 },
    { league: 5, minutes: 111, purses: 15808, starsRival: 6480, dailies: 8149, achievements: 3000, total: 33437, parity: 40170 },
    { league: 6, minutes: 137, purses: 24030, starsRival: 9439, dailies: 12540, achievements: 3500, total: 49509, parity: 81750 },
  ],
  expectedHours: 7.4,
  expectedCoins: 126807,
};
