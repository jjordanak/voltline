// Voltline meta — purchases and garage settings (02 §3.4, §4.4, §5.3, §7.3): buyUpgrade, buyCar, setTuning, equip.
// Pure functions: the input save is never mutated. Each returns { ok: true, save, ... } or a typed refusal
// { ok: false, reason } with reason in: 'not_enough_coins' | 'locked' | 'max_level' | 'already_owned' |
// 'not_owned' | 'unknown' | 'invalid'. A purchase is refused, never partially applied (02 §6.5).

import { clone, debitCoins, grantCar, pushToasts, cosmeticUsable, COSMETIC_SLOTS, isDayKey, PROFILE_NAME_MAX } from './save.js';
import { safeName } from '../core/ghost/index.js';
import { carDef } from './data/cars.js';
import { UPGRADE_TRACKS, MAX_LEVEL, upgradeCost, TUNE_MIN, TUNE_MAX, UPGRADE_INFO, LEVEL_NAMES } from './data/upgrades.js';
import { parseSlotKey } from './data/career.js';
import { isUnlocked, carStatus, economyMultiplier, unlockIds } from './career.js';
import { effectiveStatsFor, performanceRating, NEUTRAL_TUNE } from './stats.js';
import { runHooks, newBreakdown, makeLedger } from './commit.js';

function refuse(reason, extra = {}) {
  return { ok: false, reason, ...extra };
}

/**
 * Run the 'purchase' hooks on a draft after a successful purchase (achievements are evaluated after every
 * purchase, 02 §9). Exported so that purchase functions in other modules (buyCosmetic) behave the same way.
 * @param {Object} before the save before the purchase
 * @param {Object} draft the mutated copy (coins already deducted, item granted)
 * @param {Object} purchase { type: 'upgrade' | 'car' | 'cosmetic', ...details, price }
 * @param {{today?:string, hooks?:boolean}} [opts]
 * @returns {{rewards:Object, notifications:Object[]}} `rewards` is a RewardBreakdown of what the hooks paid
 */
export function runPurchaseHooks(before, draft, purchase, opts = {}) {
  const notifications = [];
  const breakdown = newBreakdown({ context: `purchase:${purchase.type}` });
  const today = isDayKey(opts.today) ? opts.today : draft.clock.day;
  const unlockedBefore = new Set(unlockIds(before));
  if (opts.hooks !== false) {
    runHooks('purchase', {
      point: 'purchase', save: draft, before, purchase, today, dated: today === draft.clock.day,
      em: economyMultiplier(before), extra: opts.extra || {}, breakdown, notifications,
      ...makeLedger(draft, breakdown, notifications),
    });
  }
  for (const id of unlockIds(draft)) {
    if (!unlockedBefore.has(id)) { breakdown.unlocks.push(id); notifications.push({ type: 'unlock', id }); }
  }
  pushToasts(draft, notifications);
  return { rewards: breakdown, notifications };
}

/**
 * What the next level of an upgrade track would cost and change (garage card, 02 §4.4).
 * @param {Object} save
 * @param {string} carId an owned car
 * @param {string} track one of UPGRADE_TRACKS
 * @returns {{track:string, name:string, level:number, nextLevel:number|null, levelName:string|null, price:number|null,
 *   affordable:boolean, maxed:boolean, locked:boolean, pr:number, prAfter:number, stats:Object, statsAfter:Object}|null}
 */
export function upgradeOffer(save, carId, track) {
  const rec = save.garage.cars[carId];
  const def = carDef(carId);
  if (!rec || !def || !UPGRADE_TRACKS.includes(track)) return null;
  const level = rec.up[track];
  const maxed = level >= MAX_LEVEL;
  const stats = effectiveStatsFor(carId, rec.up, NEUTRAL_TUNE);
  const statsAfter = maxed ? stats : effectiveStatsFor(carId, { ...rec.up, [track]: level + 1 }, NEUTRAL_TUNE);
  const price = maxed ? null : upgradeCost(track, level + 1, def.classId);
  return {
    track, name: UPGRADE_INFO[track].name, level, nextLevel: maxed ? null : level + 1,
    levelName: maxed ? null : LEVEL_NAMES[level],
    price, affordable: !maxed && save.wallet.coins >= price, maxed, locked: !isUnlocked(save, 'garage'),
    pr: performanceRating(stats), prAfter: performanceRating(statsAfter), stats, statsAfter,
  };
}

/**
 * Offers for all six tracks of a car.
 * @param {Object} save
 * @param {string} carId
 * @returns {Object[]} `upgradeOffer` rows in UPGRADE_TRACKS order (empty if the car is not owned)
 */
export function upgradeOffers(save, carId) {
  return UPGRADE_TRACKS.map((t) => upgradeOffer(save, carId, t)).filter((o) => o !== null);
}

/**
 * Buy the next level of an upgrade track (02 §4.4). No level gates: the only requirements are owning the car,
 * the garage being unlocked (first finish of L1E1) and having the coins.
 * @param {Object} save
 * @param {string} carId
 * @param {string} track one of UPGRADE_TRACKS
 * @param {{today?:string, hooks?:boolean}} [opts]
 * @returns {{ok:true, save:Object, carId:string, track:string, level:number, price:number, pr:number, prBefore:number,
 *   rewards:Object, notifications:Object[]}|{ok:false, reason:string, price?:number}}
 */
export function buyUpgrade(save, carId, track, opts = {}) {
  const def = carDef(carId);
  if (!def || !UPGRADE_TRACKS.includes(track)) return refuse('unknown');
  const rec = save.garage.cars[carId];
  if (!rec) return refuse('not_owned');
  if (!isUnlocked(save, 'garage')) return refuse('locked');
  const level = rec.up[track] + 1;
  if (level > MAX_LEVEL) return refuse('max_level');
  const price = upgradeCost(track, level, def.classId);
  if (save.wallet.coins < price) return refuse('not_enough_coins', { price });
  const draft = clone(save);
  if (!debitCoins(draft, price)) return refuse('not_enough_coins', { price });
  const prBefore = performanceRating(effectiveStatsFor(carId, rec.up, NEUTRAL_TUNE));
  draft.garage.cars[carId].up[track] = level;
  draft.stats.upgradesBought += 1;
  const hooked = runPurchaseHooks(save, draft, { type: 'upgrade', carId, track, level, price }, opts);
  return {
    ok: true, save: draft, carId, track, level, price, prBefore,
    pr: performanceRating(effectiveStatsFor(carId, draft.garage.cars[carId].up, NEUTRAL_TUNE)),
    rewards: hooked.rewards, notifications: hooked.notifications,
  };
}

/**
 * Buy a car from the dealership (02 §3.4). Prize cars cannot be bought. The car arrives stock.
 * @param {Object} save
 * @param {string} carId
 * @param {{today?:string, hooks?:boolean}} [opts]
 * @returns {{ok:true, save:Object, carId:string, price:number, rewards:Object, notifications:Object[]}
 *   |{ok:false, reason:string, price?:number, needsRival?:number}}
 */
export function buyCar(save, carId, opts = {}) {
  const st = carStatus(save, carId);
  if (!st) return refuse('unknown');
  if (st.owned) return refuse('already_owned');
  if (st.state !== 'for_sale') return refuse('locked', { needsRival: st.needsRival });
  if (save.wallet.coins < st.price) return refuse('not_enough_coins', { price: st.price });
  const draft = clone(save);
  if (!debitCoins(draft, st.price)) return refuse('not_enough_coins', { price: st.price });
  const today = isDayKey(opts.today) ? opts.today : draft.clock.day;
  grantCar(draft, carId, today);
  const hooked = runPurchaseHooks(save, draft, { type: 'car', carId, price: st.price }, opts);
  return { ok: true, save: draft, carId, price: st.price, rewards: hooked.rewards, notifications: hooked.notifications };
}

function validStep(x) {
  return Number.isInteger(x) && x >= TUNE_MIN && x <= TUNE_MAX;
}

/**
 * Set tuning for an owned car (02 §5.3). With `trackSlot` the setup is stored for that slot (reverse variants share
 * their slot's setup); with null it becomes the car's default. A slider that is still locked may only be set to 0.
 * @param {Object} save
 * @param {string} carId
 * @param {string|null} trackSlot 'T1'..'T11' or null for the default setup
 * @param {{gear?:number, magnet?:number}} tune integer steps -4..+4; an omitted slider keeps its value
 * @returns {{ok:true, save:Object, tune:{gear:number, magnet:number}}|{ok:false, reason:string}}
 */
export function setTuning(save, carId, trackSlot, tune) {
  const rec = save.garage.cars[carId];
  if (!carDef(carId)) return refuse('unknown');
  if (!rec) return refuse('not_owned');
  let slot = null;
  if (trackSlot !== null && trackSlot !== undefined) {
    const p = parseSlotKey(trackSlot);
    if (!p) return refuse('invalid');
    slot = p.slot;
  }
  const cur = (slot && rec.tune.byTrack[slot]) || rec.tune.def;
  const next = { gear: cur.gear, magnet: cur.magnet };
  for (const k of ['gear', 'magnet']) {
    if (!tune || tune[k] === undefined) continue;
    if (!validStep(tune[k])) return refuse('invalid');
    if (tune[k] !== 0 && !isUnlocked(save, `tuning.${k}`)) return refuse('locked');
    next[k] = tune[k];
  }
  const draft = clone(save);
  if (slot) draft.garage.cars[carId].tune.byTrack[slot] = next;
  else draft.garage.cars[carId].tune.def = next;
  return { ok: true, save: draft, tune: next };
}

/**
 * "Reset": neutral tuning for this car on this track (or for the default setup when `trackSlot` is null).
 * @param {Object} save
 * @param {string} carId
 * @param {string|null} trackSlot
 * @returns {{ok:true, save:Object, tune:Object}|{ok:false, reason:string}}
 */
export function resetTuning(save, carId, trackSlot) {
  return setTuning(save, carId, trackSlot, { gear: 0, magnet: 0 });
}

/**
 * "Use for all tracks": copy a slot's setup to the default and clear every per-track setup (02 §5.3).
 * @param {Object} save
 * @param {string} carId
 * @param {string|null} trackSlot the slot whose setup is copied (null keeps the current default)
 * @returns {{ok:true, save:Object, tune:Object}|{ok:false, reason:string}}
 */
export function useTuningForAll(save, carId, trackSlot) {
  const rec = save.garage.cars[carId];
  if (!carDef(carId)) return refuse('unknown');
  if (!rec) return refuse('not_owned');
  let slot = null;
  if (trackSlot !== null && trackSlot !== undefined) {
    const p = parseSlotKey(trackSlot);
    if (!p) return refuse('invalid');
    slot = p.slot;
  }
  const src = (slot && rec.tune.byTrack[slot]) || rec.tune.def;
  const draft = clone(save);
  draft.garage.cars[carId].tune.def = { gear: src.gear, magnet: src.magnet };
  draft.garage.cars[carId].tune.byTrack = {};
  return { ok: true, save: draft, tune: { gear: src.gear, magnet: src.magnet } };
}

/**
 * Equip a cosmetic (02 §7.3: free and unlimited). Per-car slots (`paint`, `paint2`, `finish`, `livery`) need
 * `carId`; profile slots are `rail`, `spark`, `trail` and `title`. The item must be free or owned; "Works" and
 * "Master" liveries only fit their own car. `trail` accepts null (off).
 * @param {Object} save
 * @param {{slot:string, id:string|null, carId?:string}} what
 * @returns {{ok:true, save:Object}|{ok:false, reason:'invalid'|'not_owned'|'locked'|'unknown'}}
 */
export function equip(save, what) {
  const slot = what && what.slot;
  const id = what ? what.id : undefined;
  const kind = COSMETIC_SLOTS[slot];
  if (!kind) return refuse('invalid');
  const perCar = slot === 'paint' || slot === 'paint2' || slot === 'finish' || slot === 'livery';
  if (id === null) {
    if (slot !== 'trail') return refuse('invalid');
  } else {
    if (typeof id !== 'string' || !id.startsWith(`${kind}.`)) return refuse('invalid');
  }
  if (perCar) {
    if (!carDef(what.carId)) return refuse('unknown');
    if (!save.garage.cars[what.carId]) return refuse('not_owned');
    if (!cosmeticUsable(save, id, what.carId)) return refuse('locked');
    const draft = clone(save);
    draft.garage.cars[what.carId].look[slot] = id;
    return { ok: true, save: draft };
  }
  if (id !== null && !cosmeticUsable(save, id)) return refuse('locked');
  const draft = clone(save);
  if (slot === 'title') draft.profile.title = id;
  else draft.cosmetics.equipped[slot] = id;
  return { ok: true, save: draft };
}

/**
 * Choose the car shown in the garage and preselected for events of its class.
 * @param {Object} save
 * @param {string} carId
 * @returns {{ok:true, save:Object}|{ok:false, reason:'unknown'|'not_owned'}}
 */
export function selectCar(save, carId) {
  const def = carDef(carId);
  if (!def) return refuse('unknown');
  if (!save.garage.cars[carId]) return refuse('not_owned');
  const draft = clone(save);
  draft.garage.current = carId;
  draft.garage.lastByClass[def.classId] = carId;
  return { ok: true, save: draft };
}

/**
 * Set the profile name (1 to 12 characters after trimming).
 * @param {Object} save
 * @param {string} name
 * @returns {{ok:true, save:Object}|{ok:false, reason:'invalid'}}
 */
export function setProfileName(save, name) {
  // R2-META-05: the codec's safeName first, so control, zero-width and bidi characters never reach the save.
  const text = typeof name === 'string' ? safeName(name).trim() : '';
  if (text.length < 1 || text.length > PROFILE_NAME_MAX) return refuse('invalid');
  const draft = clone(save);
  draft.profile.name = text;
  return { ok: true, save: draft };
}
