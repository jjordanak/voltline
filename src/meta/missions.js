// Voltline meta — daily missions (02 §8.2): eligibility, the seeded daily draw, the free reroll, progress from
// committed results and purchases, automatic payout, the all-three bonus.
//
// Hooks registered here (the UI never computes a mission reward):
//   'rollDay'         order 20  `missions.draw`      draws the day's three missions (one Easy, one Medium, one Hard)
//   'commit:missions' order 30  `missions.progress`  adds the finished event to today's missions, pays the ones
//                                                    that complete, and draws the first set the moment the feature
//                                                    unlocks (first finish of L1E2), so day one is never empty
//   'purchase'        order 30  `missions.purchase`  counts upgrade levels for `buy_upgrades`
// A completed mission marks the operation as a streak day (streak.js ticks after these hooks).
//
// Rules worth knowing:
//   - Rewards are stored with the set (EM is read when the set is drawn) and paid at the moment of completion.
//   - Events finished before a mission was drawn or rerolled do not count toward it. Versus never counts.
//   - While the device clock is behind `clock.day`, missions are frozen: no progress, no payout (02 §8.1).
//   - `overtakes_total`, `overtakes_single` and `boost_passes` count passes on opponents; Overtake Rush traffic
//     counts only for `rush_passes` (otherwise one Rush run would finish every overtaking mission).

import { registerHook } from './commit.js';
import { registerRepair, clone, isDayKey, fnv1a } from './save.js';
import { mulberry32 } from '../core/prng.js';
import { isUnlocked, economyMultiplier, eventState, starMask, ownedCarsOfClass } from './career.js';
import { EVENTS, parseSlotKey } from './data/career.js';
import { CLASS_IDS, carDef } from './data/cars.js';
import { UPGRADE_TRACKS, MAX_LEVEL, upgradeCost } from './data/upgrades.js';
import { emCoins } from './data/economy.js';
import { tuneFor } from './stats.js';
import {
  MISSION_DIFFS, MISSION_DIFF_NAMES, MISSION_REWARD_BASE, MISSION_BONUS_BASE, MISSION_TEMPLATES, missionTemplate,
  FIRST_DAY_MISSIONS, missionText,
} from './data/missions.js';
import { qualifyStreak } from './streak.js';

const RACE_MODES = ['RACE', 'ELIM', 'DUEL'];
const EPS = 1e-9;
/** Daily Challenge tier a `daily_tier` mission asks for: Easy = any finish, Medium = Silver, Hard = Gold. */
const DAILY_TIER_NEED = { E: 0, M: 2, H: 3 };
/** `earn_stars` is offered only with at least this many unearned stars in open events. */
const OPEN_STARS_NEEDED = 6;
/** `pb_laps` is offered only when at least this many Time Attack personal bests exist. */
const PBS_NEEDED = 3;

function popcount3(mask) {
  const m = mask & 7;
  return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1);
}

// ---------------------------------------------------------------------------------------------------------------
// Eligibility ("offered only if")

/**
 * How many upgrade levels the player could buy right now, cheapest first, up to `limit`.
 * @param {Object} save
 * @param {number} [limit]
 * @returns {number}
 */
export function affordableUpgradeLevels(save, limit = 2) {
  if (!isUnlocked(save, 'garage')) return 0;
  let coins = save.wallet.coins;
  const levels = {};
  for (const [carId, rec] of Object.entries(save.garage.cars)) levels[carId] = { ...rec.up };
  let count = 0;
  while (count < limit) {
    let best = null;
    for (const carId of Object.keys(levels)) {
      const def = carDef(carId);
      if (!def) continue;
      for (const track of UPGRADE_TRACKS) {
        const next = levels[carId][track] + 1;
        if (next > MAX_LEVEL) continue;
        const price = upgradeCost(track, next, def.classId);
        if (!best || price < best.price) best = { carId, track, price };
      }
    }
    if (!best || best.price > coins) break;
    coins -= best.price;
    levels[best.carId][best.track] += 1;
    count++;
  }
  return count;
}

/**
 * The facts mission eligibility depends on, computed once per draw.
 * @param {Object} save
 * @param {string|null} [today] day key, to look at today's Daily Challenge record
 * @returns {{openStars:number, rushOpen:boolean, edgeOpen:boolean, elimOpen:boolean, ownedClasses:string[],
 *   ownedCars:number, pbs:number, timeAttack:boolean, daily:boolean, ranked:boolean, tuning:boolean,
 *   affordable:number, dailyTier:number}} `dailyTier` is today's best Daily tier, or -1 if not finished today
 */
export function missionFacts(save, today = null) {
  let openStars = 0;
  const openModes = new Set();
  for (const e of EVENTS) {
    if (eventState(save, e.id) === 'locked') continue;
    openModes.add(e.mode);
    openStars += 3 - popcount3(starMask(save, e.id));
  }
  let pbs = 0;
  for (const rec of Object.values(save.timeAttack)) if (rec && rec.bestLap > 0) pbs++;
  const dailyRec = isDayKey(today) ? save.daily.records[today] : null;
  return {
    openStars,
    rushOpen: openModes.has('RUSH'),
    edgeOpen: openModes.has('EDGE'),
    elimOpen: openModes.has('ELIM'),
    ownedClasses: CLASS_IDS.filter((cls) => ownedCarsOfClass(save, cls).length > 0),
    ownedCars: Object.keys(save.garage.cars).length,
    pbs,
    timeAttack: isUnlocked(save, 'timeAttack'),
    daily: isUnlocked(save, 'dailyChallenge'),
    ranked: isUnlocked(save, 'ranked'),
    tuning: isUnlocked(save, 'tuning.gear'),
    affordable: affordableUpgradeLevels(save, 2),
    dailyTier: dailyRec && dailyRec.finishes > 0 ? dailyRec.tier : -1,
  };
}

/**
 * Whether a template can be offered at a difficulty (02 §8.2, columns "Easy / Medium / Hard" and "Offered only if").
 * @param {Object} tpl a MissionTemplate
 * @param {'E'|'M'|'H'} diff
 * @param {Object} facts from `missionFacts`
 * @returns {boolean}
 */
export function missionEligible(tpl, diff, facts) {
  const target = tpl.targets[diff];
  if (target === null || target === undefined) return false;
  switch (tpl.needs) {
    case 'always': return true;
    case 'open_stars': return facts.openStars >= OPEN_STARS_NEEDED;
    case 'rush_open': return facts.rushOpen;
    case 'edge_open': return facts.edgeOpen;
    case 'elim_open': return facts.elimOpen;
    case 'ta_pbs': return facts.timeAttack && facts.pbs >= PBS_NEEDED;
    // Not offered (on a reroll) once today's Daily already meets it: -1 = not finished yet, so Easy needs < 0.
    case 'daily': return facts.daily && facts.dailyTier < DAILY_TIER_NEED[diff];
    case 'ranked': return facts.ranked;
    case 'owned_class': return facts.ownedClasses.length > 0;
    case 'owned_cars': return facts.ownedCars >= target;
    case 'affordable_upgrades': return facts.affordable >= target;
    case 'tuning': return facts.tuning;
    default: return false;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Drawing

function pickTemplate(rng, diff, facts, exclude, prevTpls, usedCategories) {
  const base = MISSION_TEMPLATES.filter((t) => missionEligible(t, diff, facts) && !exclude.includes(t.id));
  let list = base.filter((t) => !usedCategories.includes(t.category) && !prevTpls.includes(t.id));
  if (list.length === 0) list = base.filter((t) => !usedCategories.includes(t.category)); // drop "not yesterday"
  if (list.length === 0) list = base;                                                   // then the category filter
  if (list.length === 0) return null;
  return list[rng.int(list.length)];
}

function makeSlot(tpl, diff, facts, rng, em) {
  let param = null;
  if (tpl.id === 'class_events') param = facts.ownedClasses[rng.int(facts.ownedClasses.length)];
  return {
    tpl: tpl.id, diff, target: tpl.targets[diff], param, progress: 0,
    reward: emCoins(MISSION_REWARD_BASE[diff], em), done: false,
  };
}

/**
 * Draw a day's three missions (02 §8.2 "Drawing"): one Easy, one Medium, one Hard, of three different categories,
 * avoiding yesterday's templates where possible. Deterministic for (save.seed, dayKey) and the save's state.
 * Pure: returns the slots, changes nothing.
 * @param {Object} save
 * @param {string} dayKey
 * @param {{first?:boolean, prevTpls?:string[], em?:number}} [opts] `first`: the fixed first-day set;
 *   `prevTpls`: yesterday's templates (default: `save.missions.prevTpls`); `em`: multiplier stored with the set
 * @returns {Array<{tpl:string, diff:string, target:number, param:(string|null), progress:number, reward:number,
 *   done:boolean}>}
 */
export function drawMissionSet(save, dayKey, opts = {}) {
  const em = Number.isFinite(opts.em) ? opts.em : economyMultiplier(save);
  const facts = missionFacts(save, dayKey);
  const rng = mulberry32(fnv1a(`${save.seed >>> 0}:${dayKey}`));
  if (opts.first) {
    return FIRST_DAY_MISSIONS.map((f) => makeSlot(missionTemplate(f.tpl), f.diff, facts, rng, em));
  }
  const prevTpls = Array.isArray(opts.prevTpls) ? opts.prevTpls : save.missions.prevTpls;
  const slots = [];
  const shown = [];
  const usedCategories = [];
  for (const diff of MISSION_DIFFS) {
    const tpl = pickTemplate(rng, diff, facts, shown, prevTpls, usedCategories);
    if (!tpl) continue; // cannot happen: three always-eligible templates of three categories exist at every difficulty
    slots.push(makeSlot(tpl, diff, facts, rng, em));
    shown.push(tpl.id);
    usedCategories.push(tpl.category);
  }
  return slots;
}

// Replace the stored set with a fresh draw for `dayKey` (mutates the draft).
function applyDraw(draft, dayKey) {
  const m = draft.missions;
  const first = m.day === null; // never drawn: the fixed set that teaches (02 §8.2 "First day")
  const prevTpls = m.slots.map((s) => s.tpl);
  const em = economyMultiplier(draft);
  m.slots = drawMissionSet(draft, dayKey, { first, prevTpls, em });
  m.day = dayKey;
  m.em = em;
  m.rerolled = false;
  m.bonusPaid = false;
  m.prevTpls = prevTpls;
  m.scratch = { cars: [] };
  return first;
}

function drawnNote(draft, dayKey, first) {
  return { type: 'missionsDrawn', day: dayKey, first, slots: draft.missions.slots.map((s) => ({ tpl: s.tpl, diff: s.diff })) };
}

registerHook('rollDay', (ctx) => {
  if (!isUnlocked(ctx.save, 'missions')) return;
  const first = applyDraw(ctx.save, ctx.today);
  ctx.notify(drawnNote(ctx.save, ctx.today, first));
}, { id: 'missions.draw', order: 20 });

/**
 * Make sure today's mission set exists (pure). The day roll and `commitResult` already do this; the function is
 * for flows that unlock missions without a commit (the debug grant) and for tests.
 * @param {Object} save
 * @param {string} today day key; must equal `clock.day` (roll the day first)
 * @returns {{ok:boolean, reason?:'locked'|'stale', save:Object, drawn:boolean}}
 */
export function ensureMissions(save, today) {
  if (!isUnlocked(save, 'missions')) return { ok: false, reason: 'locked', save, drawn: false };
  if (!isDayKey(today) || save.clock.day !== today) return { ok: false, reason: 'stale', save, drawn: false };
  if (save.missions.day === today) return { ok: true, save, drawn: false };
  const draft = clone(save);
  applyDraw(draft, today);
  return { ok: true, save: draft, drawn: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Progress and payout

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

// What one finished result is worth to each template. `add` templates accumulate over the day; `best` templates
// (scope `single`) keep the best single-event value.
function resultValues(ctx) {
  const r = ctx.result;
  const kind = ctx.kind;
  const mode = r.mode;
  const raceType = RACE_MODES.includes(mode) && r.fieldSize >= 2;
  const win = raceType && r.position === 1;
  const bigField = r.fieldSize >= 4;
  const lastAfterLap1 = raceType && bigField && r.positionAtLapEnd.length > 0 && r.positionAtLapEnd[0] === r.fieldSize;
  const racePasses = mode === 'RUSH' ? 0 : r.overtakes;
  const daily = kind === 'daily' && ctx.breakdown.daily && !ctx.breakdown.daily.skipped ? ctx.breakdown.daily : null;
  const runTier = kind === 'daily' ? (daily ? daily.tier : 0) : (ctx.breakdown.tier || 0);
  const car = carDef(r.carId);
  let tunedWin = false;
  if (win && kind !== 'daily' && kind !== 'ghost' && ctx.before.garage.cars[r.carId]) {
    const parsed = parseSlotKey(kind === 'career' && ctx.event ? ctx.event.trackSlot : r.trackSlot);
    const tune = tuneFor(ctx.before, r.carId, parsed ? parsed.slot : null);
    tunedWin = tune.gear !== 0 || tune.magnet !== 0;
  }
  const pbDelta = Math.max(0, (ctx.save.stats.pbImproved || 0) - (ctx.before.stats.pbImproved || 0));
  return {
    carId: typeof r.carId === 'string' ? r.carId : null,
    classId: car ? car.classId : null,
    dailyFinished: !!daily,
    dailyTier: daily ? daily.tier : 0,
    add: {
      finish_events: 1,
      drive_km: r.distanceM / 1000,
      win_events: win ? 1 : 0,
      podiums: raceType && bigField && r.position <= 3 ? 1 : 0,
      earn_stars: Array.isArray(ctx.breakdown.newStars) ? ctx.breakdown.newStars.length : 0,
      lead_laps: raceType ? r.ledLaps : 0,
      overtakes_total: racePasses,
      boost_passes: mode === 'RUSH' ? 0 : r.boostOvertakes,
      rush_passes: mode === 'RUSH' ? r.overtakes : 0,
      edge_time: r.edgeTime,
      edge_medal: mode === 'EDGE' && runTier >= 2 ? 1 : 0,
      clean_events: r.deslots === 0 ? 1 : 0,
      clean_laps: r.cleanLaps,
      no_contact: raceType && r.hitsGiven === 0 ? 1 : 0,
      near_saves: r.nearSaves,
      boosts_fired: r.boostsFired,
      no_boost_win: win && r.boostsFired === 0 ? 1 : 0,
      draft_time: r.draftTime,
      slingshots: r.draftOvertakes,
      fastest_laps: raceType && r.fastestLapOfRace ? 1 : 0,
      pb_laps: pbDelta,
      ranked_finish: kind === 'ranked' ? 1 : 0,
      ranked_top2: kind === 'ranked' && r.position <= 2 ? 1 : 0,
      elim_final: mode === 'ELIM' && r.fieldSize >= 3 && r.position <= 2 ? 1 : 0,
      tuned_win: tunedWin ? 1 : 0,
    },
    best: {
      overtakes_single: racePasses,
      edge_share: r.totalTime > 0 ? Math.min(100, 100 * r.edgeTime / r.totalTime) : 0,
      edge_chain: r.longestEdgeChain,
    },
    comeback: { M: lastAfterLap1 && r.position <= 3, H: lastAfterLap1 && r.position === 1 },
  };
}

function slotProgressAfter(slot, values, scratch) {
  const id = slot.tpl;
  if (id === 'comeback') return values.comeback[slot.diff] ? 1 : slot.progress;
  if (id === 'daily_tier') {
    return values.dailyFinished && values.dailyTier >= DAILY_TIER_NEED[slot.diff] ? 1 : slot.progress;
  }
  if (id === 'class_events') return slot.progress + (values.classId !== null && values.classId === slot.param ? 1 : 0);
  if (id === 'car_variety') {
    if (values.carId && !scratch.cars.includes(values.carId)) scratch.cars.push(values.carId);
    return scratch.cars.length;
  }
  if (Object.prototype.hasOwnProperty.call(values.best, id)) return Math.max(slot.progress, round3(values.best[id]));
  if (Object.prototype.hasOwnProperty.call(values.add, id)) return round3(slot.progress + values.add[id]);
  return slot.progress; // buy_upgrades: purchases only
}

// Pay every mission that has just reached its target, then the all-three bonus. Shared by commit and purchase.
function settle(ctx) {
  const m = ctx.save.missions;
  m.slots.forEach((slot, index) => {
    if (slot.done || !(slot.progress >= slot.target - EPS)) return;
    slot.done = true;
    ctx.save.stats.missionsCompleted = (Number(ctx.save.stats.missionsCompleted) || 0) + 1;
    const coins = ctx.pay('missions', slot.reward, { tpl: slot.tpl, diff: slot.diff, index });
    ctx.notify({ type: 'mission', index, tpl: slot.tpl, diff: slot.diff, coins,
      text: missionText(slot.tpl, slot.diff, slot.target, slot.param) });
    qualifyStreak(ctx, 'mission');
  });
  if (m.slots.length === MISSION_DIFFS.length && m.slots.every((s) => s.done) && !m.bonusPaid) {
    m.bonusPaid = true;
    const coins = ctx.pay('missions', emCoins(MISSION_BONUS_BASE, m.em), { tpl: 'all_three', bonus: true });
    ctx.notify({ type: 'missionBonus', coins });
  }
}

function progressLine(slot, index, before) {
  return { index, tpl: slot.tpl, diff: slot.diff, before, after: slot.progress, target: slot.target, done: slot.done,
    completedNow: slot.done && before < slot.target - EPS };
}

registerHook('commit:missions', (ctx) => {
  if (ctx.kind === 'versus') return;
  if (!ctx.dated || !isDayKey(ctx.today)) return;
  const draft = ctx.save;
  const m = draft.missions;
  if (m.day === ctx.today && m.slots.length > 0) {
    const values = resultValues(ctx);
    if (!m.scratch || !Array.isArray(m.scratch.cars)) m.scratch = { ...(m.scratch || {}), cars: [] };
    const lines = [];
    m.slots.forEach((slot, index) => {
      const before = slot.progress;
      if (!slot.done) slot.progress = slotProgressAfter(slot, values, m.scratch);
      lines.push([slot, index, before]);
    });
    settle(ctx);
    ctx.breakdown.missionProgress = lines.map(([slot, index, before]) => progressLine(slot, index, before));
  }
  // The feature has just unlocked (or the set is not today's): draw now. This result does not count toward it.
  if (m.day !== ctx.today && isUnlocked(draft, 'missions')) {
    const first = applyDraw(draft, ctx.today);
    ctx.notify(drawnNote(draft, ctx.today, first));
  }
}, { id: 'missions.progress', order: 30 });

registerHook('purchase', (ctx) => {
  if (!ctx.purchase || ctx.purchase.type !== 'upgrade') return;
  if (!ctx.dated || !isDayKey(ctx.today)) return;
  const m = ctx.save.missions;
  if (m.day !== ctx.today) return;
  let touched = false;
  for (const slot of m.slots) {
    if (slot.tpl === 'buy_upgrades' && !slot.done) { slot.progress += 1; touched = true; }
  }
  if (touched) settle(ctx);
}, { id: 'missions.purchase', order: 30 });

// ---------------------------------------------------------------------------------------------------------------
// Reroll

/**
 * The free daily reroll (02 §8.2): replace one uncompleted mission with another of the same difficulty, drawn with
 * the same filters and never one of the three currently shown. Its progress starts at 0. Once per day.
 * @param {Object} save
 * @param {number} index slot index 0..2
 * @param {{today?:string}} [opts] device day key (default `clock.day`)
 * @returns {{ok:true, save:Object, index:number, slot:Object, replaced:string}
 *   |{ok:false, reason:'locked'|'stale'|'invalid'|'already_rerolled'|'already_done'|'no_alternative'}}
 *   `stale`: the stored set is not today's (roll the day first, or the device clock was moved back)
 */
export function rerollMission(save, index, opts = {}) {
  const m = save.missions;
  if (!isUnlocked(save, 'missions') || m.day === null || m.slots.length === 0) return { ok: false, reason: 'locked' };
  const today = isDayKey(opts.today) ? opts.today : save.clock.day;
  if (m.day !== today || save.clock.day !== today) return { ok: false, reason: 'stale' };
  if (!Number.isInteger(index) || index < 0 || index >= m.slots.length) return { ok: false, reason: 'invalid' };
  if (m.rerolled) return { ok: false, reason: 'already_rerolled' };
  const old = m.slots[index];
  if (old.done) return { ok: false, reason: 'already_done' };
  const facts = missionFacts(save, today);
  const rng = mulberry32(fnv1a(`${save.seed >>> 0}:${today}:reroll:${index}`));
  const usedCategories = m.slots.filter((_, i) => i !== index).map((s) => {
    const t = missionTemplate(s.tpl);
    return t ? t.category : '';
  });
  const tpl = pickTemplate(rng, old.diff, facts, m.slots.map((s) => s.tpl), m.prevTpls, usedCategories);
  if (!tpl) return { ok: false, reason: 'no_alternative' };
  const draft = clone(save);
  const slot = makeSlot(tpl, old.diff, facts, rng, m.em);
  draft.missions.slots[index] = slot;
  draft.missions.rerolled = true;
  if (tpl.id === 'car_variety') draft.missions.scratch = { ...(draft.missions.scratch || {}), cars: [] };
  return { ok: true, save: draft, index, slot: { ...slot }, replaced: old.tpl };
}

// ---------------------------------------------------------------------------------------------------------------
// View

function shownAmount(x, unit) {
  if (unit === 'count') return Math.floor(x + EPS);
  return Math.floor(x * 10 + EPS) / 10;
}

/**
 * The missions panel (02 §8.2). Pure; changes nothing.
 * @param {Object} save
 * @param {string|null} [today] device day key (default `clock.day`)
 * @returns {{unlocked:boolean, day:(string|null), current:boolean, em:number, slots:Object[], completed:number,
 *   total:number, rerollAvailable:boolean, bonus:{coins:number, paid:boolean}, earned:number, available:number}}
 *   `current` is false when the stored set is not today's (it will be replaced at the next roll or commit).
 *   slot: { index, tpl, diff, diffName, category, scope, unit, text, target, progress, shown, fraction, reward,
 *   done, param }; `shown` is the progress clamped to the target and rounded down for display.
 *   `earned` / `available`: coins already paid by today's set / still to be had (bonus included)
 */
export function missionsView(save, today = null) {
  const m = save.missions;
  const unlocked = isUnlocked(save, 'missions');
  const day = isDayKey(today) ? today : save.clock.day;
  const current = unlocked && m.day !== null && m.day === day && save.clock.day === day;
  const slots = !current ? [] : m.slots.map((s, index) => {
    const t = missionTemplate(s.tpl);
    const unit = t ? t.unit : 'count';
    const progress = Math.min(s.progress, s.target);
    return {
      index, tpl: s.tpl, diff: s.diff, diffName: MISSION_DIFF_NAMES[s.diff] || s.diff,
      category: t ? t.category : null, scope: t ? t.scope : 'day', unit,
      text: missionText(s.tpl, s.diff, s.target, s.param),
      target: s.target, progress: s.progress, shown: s.done ? s.target : shownAmount(progress, unit),
      fraction: s.done ? 1 : Math.max(0, Math.min(1, s.target > 0 ? progress / s.target : 0)),
      reward: s.reward, done: s.done === true, param: s.param,
    };
  });
  const bonusCoins = emCoins(MISSION_BONUS_BASE, m.em);
  const completed = slots.filter((s) => s.done).length;
  let earned = 0;
  let available = 0;
  for (const s of slots) { if (s.done) earned += s.reward; else available += s.reward; }
  if (current) { if (m.bonusPaid) earned += bonusCoins; else available += bonusCoins; }
  return {
    unlocked, day: m.day, current, em: m.em, slots, completed, total: slots.length,
    rerollAvailable: current && !m.rerolled && slots.some((s) => !s.done),
    bonus: { coins: bonusCoins, paid: current && m.bonusPaid === true },
    earned, available,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Repair (02 §11.4): a set that cannot be trusted is dropped; it is drawn again at the next roll or commit.

function validSlot(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  const t = missionTemplate(s.tpl);
  if (!t || !MISSION_DIFFS.includes(s.diff)) return false;
  const num = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  if (!num(s.target) || s.target <= 0 || !num(s.progress) || !num(s.reward)) return false;
  if (typeof s.done !== 'boolean') return false;
  if (s.tpl === 'class_events' && !CLASS_IDS.includes(s.param)) return false;
  return true;
}

registerRepair((save, fixes) => {
  const m = save.missions;
  let bad = false;
  if (m.day !== null && !isDayKey(m.day)) bad = true;
  if (!Array.isArray(m.slots) || m.slots.length > MISSION_DIFFS.length || !m.slots.every(validSlot)) bad = true;
  if (m.day === null && Array.isArray(m.slots) && m.slots.length > 0) bad = true;
  if (bad) {
    m.day = null;
    m.slots = [];
    m.rerolled = false;
    m.bonusPaid = false;
    fixes.push('missions reset');
  }
  if (!(typeof m.em === 'number' && m.em >= 1 && m.em <= 4)) { m.em = 1; fixes.push('missions.em reset'); }
  const prev = Array.isArray(m.prevTpls) ? m.prevTpls.filter((id) => typeof id === 'string' && missionTemplate(id)) : [];
  if (!Array.isArray(m.prevTpls) || prev.length !== m.prevTpls.length) {
    m.prevTpls = prev;
    fixes.push('missions.prevTpls cleaned');
  }
  if (!m.scratch || typeof m.scratch !== 'object' || Array.isArray(m.scratch)) {
    m.scratch = {};
    fixes.push('missions.scratch reset');
  }
  if (m.scratch.cars !== undefined) {
    const cars = Array.isArray(m.scratch.cars) ? m.scratch.cars.filter((id) => typeof id === 'string' && carDef(id)) : [];
    if (!Array.isArray(m.scratch.cars) || cars.length !== m.scratch.cars.length) {
      m.scratch.cars = cars;
      fixes.push('missions.scratch.cars cleaned');
    }
  }
});
