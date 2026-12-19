// Voltline meta — achievements (02 §9): 45 achievements, 143 tiers, progress derived from the save.
//
// Nothing about achievement progress is stored: `achievementValue` reads lifetime counters (`stats.*`, `streak.*`,
// `daily.*`, `ranked.*`, `versus.*`) or computes the value from the save (`career.*`, `garage.*`, `ta.*`,
// `cosmetics.*`). The save holds only the highest paid tier per achievement (`achievements.paid[id]`).
//
// Evaluation runs in the hook `achievements` (order 90, i.e. last) at 'commit:achievements', 'purchase' and
// 'rollDay:after'. Every newly reached tier pays its flat coins, grants its cosmetic and queues a notification;
// tiers are paid in order, and a jump over several thresholds pays all of them. The UI only shows what happened.
// `settleAchievements` does the same outside a hook, for the few mutations that are not commits, purchases or day
// rolls (for example `noteGhostLinkCreated`, an import, the debug grant).

import { registerHook, newBreakdown, makeLedger } from './commit.js';
import { registerRepair, clone, pushToasts, isDayKey } from './save.js';
import { totalStars, rivalsBeaten, leagueStars, masteryLevel, economyMultiplier } from './career.js';
import { LEAGUES } from './data/career.js';
import { UPGRADE_TRACKS, MAX_LEVEL } from './data/upgrades.js';
import {
  ACHIEVEMENTS, achievementDef, achievementGoal, ACHIEVEMENT_TIER_NUMERALS, ACHIEVEMENT_TIER_TOTAL,
  ACHIEVEMENT_COIN_TOTAL,
} from './data/achievements.js';
import { cosmeticDef } from './data/cosmetics.js';
import { ownedCosmeticCount } from './cosmeticsShop.js';

const EPS = 1e-9;

function num(x) {
  return typeof x === 'number' && Number.isFinite(x) ? x : 0;
}

// Forward (slot, class) pairs whose medal index is at least k. Reverse variants keep their own records but are
// not among the 44 pairs (DECISIONS 2026-12-09 meta-core).
function medalPairs(save, k) {
  let n = 0;
  for (const [key, rec] of Object.entries(save.timeAttack)) {
    if (/^T\d{1,2}:[CBAS]$/.test(key) && rec && num(rec.medal) >= k) n++;
  }
  return n;
}

/**
 * The current value of an achievement's stat key (02 §9, column "Counts").
 * Stored counters: `stats.<name>`, `streak.best`, `daily.completedTotal`, `daily.goldTotal`, `ranked.peakTier`,
 * `ranked.races`, `ranked.seasonsPlayed`, `versus.matches`. Derived: `career.stars`, `career.rivalsBeaten`,
 * `career.leaguesMastered`, `ta.medals>=1|3|4`, `garage.owned`, `garage.maxed`, `garage.masteryLevels`,
 * `cosmetics.owned`, `stats.tunedTracks.size`, `stats.distanceKm`.
 * @param {Object} save
 * @param {string} key
 * @returns {number} 0 for an unknown key
 */
export function achievementValue(save, key) {
  switch (key) {
    case 'career.stars': return totalStars(save);
    case 'career.rivalsBeaten': return rivalsBeaten(save);
    case 'career.leaguesMastered': return LEAGUES.filter((l) => leagueStars(save, l.league) === 27).length;
    case 'ta.medals>=1': return medalPairs(save, 1);
    case 'ta.medals>=3': return medalPairs(save, 3);
    case 'ta.medals>=4': return medalPairs(save, 4);
    case 'garage.owned': return Object.keys(save.garage.cars).length;
    case 'garage.maxed':
      return Object.values(save.garage.cars).filter((rec) => UPGRADE_TRACKS.every((t) => rec.up[t] >= MAX_LEVEL)).length;
    case 'garage.masteryLevels': {
      let n = 0;
      for (const rec of Object.values(save.garage.cars)) n += masteryLevel(num(rec.odoM));
      return n;
    }
    case 'cosmetics.owned': return ownedCosmeticCount(save);
    case 'stats.tunedTracks.size': return Array.isArray(save.stats.tunedTracks) ? save.stats.tunedTracks.length : 0;
    case 'stats.distanceKm': return num(save.stats.distanceM) / 1000;
    default: {
      const dot = key.indexOf('.');
      if (dot < 0) return 0;
      const group = key.slice(0, dot);
      const name = key.slice(dot + 1);
      if (!['stats', 'streak', 'daily', 'ranked', 'versus'].includes(group)) return 0;
      const obj = save[group];
      return obj && typeof obj === 'object' ? num(obj[name]) : 0;
    }
  }
}

/**
 * Number of tiers a value reaches.
 * @param {Object} def achievement definition
 * @param {number} value
 * @returns {number} 0 .. def.thresholds.length
 */
export function achievementTierFor(def, value) {
  let tier = 0;
  for (const at of def.thresholds) if (value >= at - EPS) tier++; else break;
  return tier;
}

function paidTier(save, id) {
  const v = save.achievements.paid[id];
  return Number.isInteger(v) && v > 0 ? v : 0;
}

// Pay every tier that is reached and not yet paid. Rewards can feed other achievements (a granted cosmetic counts
// for `dressed_to_win`), so the table is walked until nothing changes.
function evaluate(ctx) {
  const draft = ctx.save;
  let paidAny = 0;
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const a of ACHIEVEMENTS) {
      const paid = paidTier(draft, a.id);
      const reached = achievementTierFor(a, achievementValue(draft, a.key));
      for (let t = paid + 1; t <= reached; t++) {
        const cosmetics = (a.rewards[t] || []).slice();
        const coins = ctx.pay('achievements', a.coins[t - 1], { id: a.id, tier: t, name: a.name });
        for (const id of cosmetics) ctx.grant(id, 'achievement');
        ctx.notify({ type: 'achievement', id: a.id, tier: t, numeral: ACHIEVEMENT_TIER_NUMERALS[t], name: a.name,
          goal: achievementGoal(a.id, t), coins, cosmetics, hidden: a.hidden });
        draft.achievements.paid[a.id] = t;
        changed = true;
        paidAny++;
      }
    }
    if (!changed) break;
  }
  return paidAny;
}

registerHook('commit:achievements', evaluate, { id: 'achievements', order: 90 });
registerHook('purchase', evaluate, { id: 'achievements', order: 90 });
registerHook('rollDay:after', evaluate, { id: 'achievements', order: 90 });

/**
 * Evaluate and pay achievements outside a commit, purchase or day roll (pure). Call it after a mutation that can
 * move an achievement but runs no hook: `noteGhostLinkCreated`, an import, `debugGrant`.
 * @param {Object} save
 * @param {{today?:string}} [opts]
 * @returns {{save:Object, changed:boolean, rewards:Object, notifications:Object[]}} `save` is the input object
 *   when nothing was due; `rewards` is a RewardBreakdown whose `achievements` line lists what was paid
 */
export function settleAchievements(save, opts = {}) {
  const draft = clone(save);
  const notifications = [];
  const breakdown = newBreakdown({ context: 'achievements' });
  const today = isDayKey(opts.today) ? opts.today : save.clock.day;
  const ctx = {
    point: 'settle', save: draft, before: save, today, dated: today === save.clock.day, em: economyMultiplier(save),
    extra: {}, breakdown, notifications, ...makeLedger(draft, breakdown, notifications),
  };
  if (evaluate(ctx) === 0) return { save, changed: false, rewards: breakdown, notifications: [] };
  pushToasts(draft, notifications);
  return { save: draft, changed: true, rewards: breakdown, notifications };
}

function rewardRows(ids) {
  return ids.map((id) => {
    const def = cosmeticDef(id);
    return { id, kind: def ? def.kind : null, name: def ? def.name : id };
  });
}

/**
 * Progress of one achievement, for the achievements list (02 §9).
 * @param {Object} save
 * @param {string} id
 * @returns {{id:string, n:number, name:string, hidden:boolean, unit:string, value:number, paid:number, reached:number,
 *   maxTier:number, complete:boolean, nextAt:(number|null), fraction:number, coinsPaid:number, coinsTotal:number,
 *   tiers:Array<{tier:number, numeral:string, threshold:number, coins:number, goal:string, rewards:Object[],
 *   paid:boolean}>, next:Object|null}|null}
 *   `hidden` is true while the hidden achievement is unearned: then `name`, the goals and the rewards read "???".
 *   `value` is the derived stat (seconds, km, counts); `fraction` is the progress toward `nextAt` (1 when complete)
 */
export function achievementProgress(save, id) {
  const a = achievementDef(id);
  if (!a) return null;
  const value = achievementValue(save, a.key);
  const paid = Math.min(paidTier(save, id), a.thresholds.length);
  const reached = achievementTierFor(a, value);
  const masked = a.hidden && paid === 0;
  const tiers = a.thresholds.map((threshold, i) => ({
    tier: i + 1, numeral: ACHIEVEMENT_TIER_NUMERALS[i + 1], threshold, coins: a.coins[i],
    goal: masked ? '???' : achievementGoal(id, i + 1),
    rewards: masked ? [] : rewardRows(a.rewards[i + 1] || []),
    paid: i < paid,
  }));
  const complete = paid >= a.thresholds.length;
  const nextAt = complete ? null : a.thresholds[paid];
  let coinsPaid = 0;
  for (let i = 0; i < paid; i++) coinsPaid += a.coins[i];
  return {
    id, n: a.n, name: masked ? '???' : a.name, hidden: masked, unit: a.unit, value, paid, reached,
    maxTier: a.thresholds.length, complete, nextAt,
    fraction: complete ? 1 : Math.max(0, Math.min(1, nextAt > 0 ? value / nextAt : 0)),
    coinsPaid, coinsTotal: a.coins.reduce((x, y) => x + y, 0),
    tiers, next: complete ? null : tiers[paid],
  };
}

/**
 * The achievements screen: every achievement with its progress, plus totals.
 * @param {Object} save
 * @returns {{list:Object[], tiersPaid:number, tiersTotal:number, coinsPaid:number, coinsTotal:number,
 *   completed:number, count:number}} `list` holds `achievementProgress` rows in table order
 */
export function achievementsView(save) {
  const list = ACHIEVEMENTS.map((a) => achievementProgress(save, a.id));
  return {
    list,
    tiersPaid: list.reduce((n, a) => n + a.paid, 0), tiersTotal: ACHIEVEMENT_TIER_TOTAL,
    coinsPaid: list.reduce((n, a) => n + a.coinsPaid, 0), coinsTotal: ACHIEVEMENT_COIN_TOTAL,
    completed: list.filter((a) => a.complete).length, count: list.length,
  };
}

registerRepair((save, fixes) => {
  const paid = save.achievements.paid;
  let touched = false;
  for (const id of Object.keys(paid)) {
    const a = achievementDef(id);
    const v = paid[id];
    if (!a || !Number.isInteger(v) || v < 0) { delete paid[id]; touched = true; continue; }
    if (v > a.thresholds.length) { paid[id] = a.thresholds.length; touched = true; }
  }
  if (touched) fixes.push('achievements.paid cleaned');
});
