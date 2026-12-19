// Voltline meta — public surface of the core meta game (02 §1.8): cars, upgrades, tuning, career, economy, save.
// No DOM, no Three.js; importable in Node.
//
// EXTENSION MODULES (missions, achievements, cosmetics, streak, daily, ranked, dailyx, versus) plug in by calling
// `registerHook` / `registerSaveDefaults` / `registerRepair` / `registerCosmeticCatalog` when they are imported.
// Add one `export * from './<module>.js';` line per extension module in the block at the end of this file so
// that importing src/meta/index.js loads (and therefore registers) all of them.

// Data
export {
  PURSE_RATE, LEAGUE_MULT, CLASS_PURSE_MULT, RANKED_TIER_MULT, REWARD_MULT, COIN_MAX, round10, round10Ratio, emCoins,
  POSITION_PCT, DUEL_PCT, TIER_PCT, STYLE_BONUSES, STAR_VALUE, RIVAL_BONUS, LEAGUE_MASTERY_BONUS, TUTORIAL_REWARD,
  MEDAL_BASE, MEDAL_NAMES, medalCoins, MEDAL_FACTORS, EDGE_TIER_FACTORS, RUSH_TIER_FACTORS, MASTERY_ODO_M,
  masteryCoins, RANKED_PROMO, SEASON_REWARD, GHOST_LINK_BASE, GHOST_LINKS_PER_DAY, careerPurse, freePlayPurse,
  rankedPurse, purseCoins, PACING_MODEL,
} from './data/economy.js';
export {
  UPGRADE_TRACKS, MAX_LEVEL, UPGRADE_INFO, LEVEL_NAMES, LEVEL_BASE, TRACK_WEIGHT, CLASS_MULT, PRICE_LIST,
  upgradeCost, upgradeCostFormula, costToUniform, TUNE_MIN, TUNE_MAX, GEAR_COEF, MAGNET_COEF,
} from './data/upgrades.js';
export { CLASS_IDS, CLASSES, CARS, CAR_IDS, STARTER_CAR, carDef, carsOfClass } from './data/cars.js';
export {
  SLOTS, CAREER_REVERSE_SLOTS, parseSlotKey, slotTrack, RIVALS, LEAGUES, EVENTS, EVENT_IDS, eventDef, leagueEvents,
  rivalEventId, UNLOCK_SCHEDULE, CORE_GRANTED_COSMETICS, masteryCosmetics, MAX_STARS, SKILL_STEP,
} from './data/career.js';
export {
  REF_INFO, refProblems, eventRef, refLaps, medalTimes, medalTimesFromLaps, scoreThresholds, medalForLap,
  tierForScore, buildRefTables, estimateLap, estimateEventRef, ceilLap2, lapLimit, REF_LAP_ROUNDING_S, lapWithin,
} from './data/ref.js';

// Stats and objectives
export {
  NEUTRAL_TUNE, effectiveStats, effectiveStatsFor, performanceRating, ratingRaw, ratingFor, carRating, tuneFor,
  normaliseLevels, normaliseTune, meanLevel, levelArray, lapLevel, LAP_LEVEL_WEIGHTS,
} from './stats.js';
export {
  CLAUSE_KINDS, TIER_NAMES, tierIndex, parseClause, parseStar, evalClause, evalStar, evalStars, clausePending,
  starPending, describeClause, describeStar, starToText, formatTime,
} from './objectives.js';

// Save
export {
  SCHEMA, APP_VERSION, SAVE_KEYS, GHOST_PREFIX, GHOST_RX_PREFIX, GHOST_DAILY_KEY, clone, fnv1a, fnv1aHex, isDayKey,
  dayKeyOf, dayDiff, FREE_COSMETICS, DEFAULT_EQUIPPED, DEFAULT_TITLE, COSMETIC_SLOTS, registerCosmeticCatalog,
  cosmeticKnown, cosmeticFree, cosmeticUsable, newCarRecord, newEventRecord, newTimeAttackRecord,
  registerSaveDefaults, registerRepair, defaultSave, mergeDefaults, MIGRATIONS, migrateSave, repairSave,
  normaliseSave, softUpgrade, creditCoins, debitCoins, grantCosmetic, grantCar, grantRivalBundles, pushToasts,
  countStars, PROFILE_NAME_MAX, cleanProfileName, CLOCK_AHEAD_DAYS, rewindCalendar,
} from './save.js';
export { encodeSlot, decodeSlot, exportSave, parseExport, memoryStorage, createStore } from './store.js';

// Career
export {
  eventConfig, starMask, eventPlays, totalStars, leagueStars, rivalBeaten, rivalsBeaten, leagueUnlocked,
  highestLeague, economyMultiplier, eventStatus, eventState, ownedCarsOfClass, canEnterEvent, isUnlocked,
  carStatus, unlocks, unlockIds, careerView, dealershipView, masteryLevel, masteryProgress, cheapestUpgrade,
  upgradeHint, completion, timeAttackPair, timeAttackView, debugGrant,
} from './career.js';

// Commit, day roll, hooks, tutorial flags
export {
  HOOK_POINTS, registerHook, unregisterHook, listHooks, runHooks, newBreakdown, makeLedger, parseContext,
  sanitiseResult, commitResult, payCarMastery, rollDay, datedRewardsAllowed, completeTutorial, skipTutorial,
  setTutorialStep, markTipSeen, markSeen, clearToasts, noteGhostLinkCreated,
} from './commit.js';

// Shop and garage
export {
  runPurchaseHooks, upgradeOffer, upgradeOffers, buyUpgrade, buyCar, setTuning, resetTuning, useTuningForAll,
  equip, selectCar, setProfileName,
} from './shop.js';

// ---- extension modules: add `export * from './<module>.js';` lines below this line ----
// meta-daily: missions, streak, Daily Challenge + seasons, achievements, cosmetics shop, car mastery (docs/status/meta-daily.md)
export * from './data/missions.js';
export * from './data/achievements.js';
export * from './data/cosmetics.js';
export * from './cosmeticsShop.js';
export * from './streak.js';
export * from './missions.js';
export * from './daily.js';
export * from './achievements.js';
export * from './mastery.js';
// competitive-meta: ranked ladder, Daily conditions / points / share text, local versus (docs/status/competitive-meta.md)
export * from './ranked.js';
export * from './dailyx.js';
export * from './versus.js';
