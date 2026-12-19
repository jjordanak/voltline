// Voltline meta — the daily streak (02 §8.4): 7-day reward cycle, shields, the streak track.
//
// A streak day is any day on which the player completes at least one mission or finishes the Daily Challenge once.
// The modules that see those actions (missions.js, daily.js) call `qualifyStreak(ctx, cause)` inside their hooks;
// the tick itself runs once per commit or purchase in the hook `streak.tick` ('commit:missions' and 'purchase',
// order 60: after mission progress, as 02 §6.2.8 step 5 orders it). Nothing here is called by the UI except
// `streakView`: the UI never computes a streak reward.
//
// The tick is lazy, as specified: a missed day changes nothing in the save until the next qualifying action, which
// then spends shields or restarts the count. `streakView` previews that outcome for the menu.

import { registerHook } from './commit.js';
import { registerRepair, isDayKey, dayDiff } from './save.js';
import { isUnlocked, economyMultiplier } from './career.js';
import { emCoins } from './data/economy.js';
import {
  STREAK_COINS, STREAK_CYCLE_DAYS, STREAK_SHIELD_MAX, STREAK_TRACK, STREAK_OVERFLOW_BASE,
} from './data/missions.js';
import { cosmeticDef } from './data/cosmetics.js';

/**
 * Mark the running commit (or purchase) as a streak day. Called by missions.js when a mission completes and by
 * daily.js when a Daily Challenge attempt is finished. The first cause wins; the tick happens later in the same
 * operation and at most once per day.
 * @param {Object} ctx hook context
 * @param {'mission'|'daily'} cause
 * @returns {void}
 */
export function qualifyStreak(ctx, cause) {
  if (ctx && !ctx.streakCause) ctx.streakCause = cause;
}

/**
 * What a qualifying action on `day` does to a streak record (02 §8.4), without paying anything.
 * @param {{current:number, best:number, lastDay:(string|null), shields:number, cycles:number}} streak
 * @param {string} day day key of the qualifying action
 * @returns {{streak:Object, gap:number, first:boolean, shieldsUsed:number, broken:boolean, cycleDay:number,
 *   cycleCompleted:boolean, shieldGained:boolean, item:(string|null), overflow:boolean}|null}
 *   null when nothing ticks: the day is already counted, or lies before `lastDay`.
 *   `streak` is the new record; `item` is the streak-track cosmetic of the completed cycle (cycles 1..12),
 *   `overflow` is true from cycle 13 on (coins instead of an item)
 */
export function streakStep(streak, day) {
  if (!isDayKey(day)) return null;
  const last = isDayKey(streak.lastDay) ? streak.lastDay : null;
  if (last !== null && day <= last) return null;
  const first = last === null;
  const gap = first ? 0 : dayDiff(last, day);
  let current = streak.current;
  let shields = streak.shields;
  let shieldsUsed = 0;
  let broken = false;
  if (first || gap === 1) {
    current += 1;
  } else if (gap - 1 <= shields) {
    shieldsUsed = gap - 1;
    shields -= shieldsUsed;
    current += 1;
  } else {
    broken = current > 0;
    current = 1;
  }
  const cycleDay = ((current - 1) % STREAK_CYCLE_DAYS) + 1;
  let cycles = streak.cycles;
  let item = null;
  let overflow = false;
  let shieldGained = false;
  const cycleCompleted = cycleDay === STREAK_CYCLE_DAYS;
  if (cycleCompleted) {
    cycles += 1;
    if (cycles <= STREAK_TRACK.length) item = STREAK_TRACK[cycles - 1];
    else overflow = true;
    shieldGained = shields < STREAK_SHIELD_MAX;
    shields = Math.min(STREAK_SHIELD_MAX, shields + 1);
  }
  return {
    streak: { ...streak, current, best: Math.max(streak.best, current), lastDay: day, shields, cycles },
    gap, first, shieldsUsed, broken, cycleDay, cycleCompleted, shieldGained, item, overflow,
  };
}

/**
 * Coins for a cycle day at an economy multiplier: round10(STREAK[cycleDay] x EM).
 * @param {number} cycleDay 1..7
 * @param {number} em economy multiplier
 * @returns {number}
 */
export function streakCoins(cycleDay, em) {
  const base = STREAK_COINS[cycleDay - 1];
  return base ? emCoins(base, em) : 0;
}

function tickHook(ctx) {
  if (!ctx.streakCause) return;
  if (!ctx.dated || !isDayKey(ctx.today)) return; // clock moved back: no date-keyed reward (02 §8.1)
  const draft = ctx.save;
  if (!isUnlocked(draft, 'streak')) return;
  const step = streakStep(draft.streak, ctx.today);
  if (!step) return;
  draft.streak = step.streak;
  let coins = ctx.pay('streakCoins', streakCoins(step.cycleDay, ctx.em));
  let bonusCoins = 0;
  if (step.item) ctx.grant(step.item, 'streak');
  if (step.overflow) {
    bonusCoins = ctx.pay('streakCoins', emCoins(STREAK_OVERFLOW_BASE, ctx.em));
    coins += bonusCoins;
  }
  const summary = {
    day: ctx.today, cause: ctx.streakCause, current: step.streak.current, best: step.streak.best,
    cycleDay: step.cycleDay, coins, bonusCoins, shields: step.streak.shields, shieldsUsed: step.shieldsUsed,
    shieldGained: step.shieldGained, broken: step.broken, cycleCompleted: step.cycleCompleted,
    cycles: step.streak.cycles, item: step.item,
  };
  ctx.breakdown.streak = summary;
  ctx.notify({ type: 'streak', ...summary });
}

registerHook('commit:missions', tickHook, { id: 'streak.tick', order: 60 });
registerHook('purchase', tickHook, { id: 'streak.tick', order: 60 });

function trackItem(cycle) {
  const id = cycle >= 1 && cycle <= STREAK_TRACK.length ? STREAK_TRACK[cycle - 1] : null;
  const def = id ? cosmeticDef(id) : null;
  return id ? { cycle, id, name: def ? def.name : id, kind: def ? def.kind : null } : null;
}

/**
 * Everything the menu and the streak panel show (02 §8.4). Pure; changes nothing.
 * @param {Object} save
 * @param {string|null} [today] device day key; defaults to `clock.day`
 * @returns {{unlocked:boolean, state:'locked'|'new'|'ticked'|'due'|'shield'|'broken'|'clock_back', current:number,
 *   effective:number, best:number, shields:number, shieldsMax:number, shieldsNeeded:number, cycles:number,
 *   lastDay:(string|null), tickedToday:boolean, cycleDay:number,
 *   next:{cycleDay:number, coins:number, item:Object|null, overflowCoins:number, shield:boolean}|null,
 *   week:Array<{cycleDay:number, coins:number, done:boolean, today:boolean, item:Object|null, overflowCoins:number,
 *   shield:boolean}>,
 *   track:Array<{cycle:number, id:string, name:string, kind:string, earned:boolean}>, nextItem:Object|null}}
 *   `state` before today's tick: 'due' = "play today to keep your streak", 'shield' = "a shield will cover
 *   yesterday" (`shieldsNeeded` of them), 'broken' = the count restarts at 1, 'new' = no streak yet.
 *   `effective` is the streak length as the player should see it now: the stored count once ticked today or
 *   while it can still be kept, 0 when it is already broken. `next` is what the next tick pays (null if ticked).
 *   `week` is the 7-day cycle with the days already collected in the current pass
 */
export function streakView(save, today = null) {
  const st = save.streak;
  const em = economyMultiplier(save);
  const day = isDayKey(today) ? today : save.clock.day;
  const unlocked = isUnlocked(save, 'streak');
  const tickedToday = isDayKey(day) && st.lastDay === day;
  const step = isDayKey(day) ? streakStep(st, day) : null;
  let state;
  if (!unlocked) state = 'locked';
  else if (tickedToday) state = 'ticked';
  else if (isDayKey(day) && isDayKey(st.lastDay) && day < st.lastDay) state = 'clock_back';
  else if (!step || step.first || st.current === 0) state = 'new';
  else if (step.broken) state = 'broken';
  else if (step.shieldsUsed > 0) state = 'shield';
  else state = 'due';
  const effective = state === 'broken' ? 0 : st.current;
  const doneDay = st.current > 0 ? ((st.current - 1) % STREAK_CYCLE_DAYS) + 1 : 0; // cycle day of the last tick
  const nextDay = step ? step.cycleDay : 0;
  // Days already collected in the running pass of the cycle: up to the last tick while the streak is alive.
  const alive = state === 'ticked' || state === 'due' || state === 'shield' || state === 'clock_back';
  const collected = alive ? (doneDay === STREAK_CYCLE_DAYS && !tickedToday ? 0 : doneDay) : 0;
  const week = STREAK_COINS.map((base, i) => {
    const cycleDay = i + 1;
    const last = cycleDay === STREAK_CYCLE_DAYS;
    // The cycle this pass completes: already counted in `cycles` if day 7 was collected today.
    const cycle = st.cycles + (tickedToday && doneDay === STREAK_CYCLE_DAYS ? 0 : 1);
    return {
      cycleDay, coins: emCoins(base, em), done: cycleDay <= collected,
      today: tickedToday ? cycleDay === doneDay : cycleDay === nextDay,
      item: last ? trackItem(cycle) : null,
      overflowCoins: last && cycle > STREAK_TRACK.length ? emCoins(STREAK_OVERFLOW_BASE, em) : 0,
      shield: last,
    };
  });
  let next = null;
  if (step && unlocked && state !== 'clock_back') {
    next = {
      cycleDay: step.cycleDay, coins: streakCoins(step.cycleDay, em),
      item: step.item ? trackItem(step.streak.cycles) : null,
      overflowCoins: step.overflow ? emCoins(STREAK_OVERFLOW_BASE, em) : 0,
      shield: step.shieldGained,
    };
  }
  const track = STREAK_TRACK.map((id, i) => ({ ...trackItem(i + 1), earned: st.cycles >= i + 1 }));
  return {
    unlocked, state, current: st.current, effective, best: st.best, shields: st.shields, shieldsMax: STREAK_SHIELD_MAX,
    shieldsNeeded: step && !step.broken ? step.shieldsUsed : 0, cycles: st.cycles, lastDay: st.lastDay, tickedToday,
    cycleDay: tickedToday ? doneDay : nextDay, next, week, track,
    nextItem: st.cycles < STREAK_TRACK.length ? trackItem(st.cycles + 1) : null,
  };
}

function whole(x, lo, hi, dflt) {
  const n = Math.floor(Number(x));
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

registerRepair((save, fixes) => {
  const st = save.streak;
  const before = JSON.stringify(st);
  st.current = whole(st.current, 0, Number.MAX_SAFE_INTEGER, 0);
  st.best = whole(st.best, 0, Number.MAX_SAFE_INTEGER, 0);
  st.shields = whole(st.shields, 0, STREAK_SHIELD_MAX, 0);
  st.cycles = whole(st.cycles, 0, Number.MAX_SAFE_INTEGER, 0);
  if (st.lastDay !== null && !isDayKey(st.lastDay)) st.lastDay = null;
  if (st.lastDay === null) st.current = 0;
  if (st.best < st.current) st.best = st.current;
  if (JSON.stringify(st) !== before) fixes.push('streak repaired');
});
