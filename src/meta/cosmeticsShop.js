// Voltline meta — the paint booth (02 §7.3): catalog registration, ownership, unlock texts, buyCosmetic, the shop
// view and the looks handed to the renderer. Equipping itself is `equip` in shop.js (free and unlimited); this
// module only adds the catalog rules around it.
//
// On import this module registers the catalog with save.js (`registerCosmeticCatalog`), so repair and `equip`
// reject ids that do not exist and treat the catalog's free items as implicitly owned.
// Earned cosmetics are granted by whoever owns their source: rival bundles, league mastery and car mastery by the
// core (commit.js), achievement rewards by achievements.js, streak-track items by streak.js, season paints by
// daily.js. All of them end up in `cosmetics.owned`; nothing here grants them.

import { registerCosmeticCatalog, clone, debitCoins, grantCosmetic } from './save.js';
import { runPurchaseHooks, equip } from './shop.js';
import { isUnlocked } from './career.js';
import { carDef } from './data/cars.js';
import { RIVALS, LEAGUES } from './data/career.js';
import { MASTERY_ODO_M } from './data/economy.js';
import { achievementDef, achievementGoal, ACHIEVEMENT_TIER_NUMERALS } from './data/achievements.js';
import { SEASON_MONTH_NAMES, SEASON_MIN_RACES } from './data/missions.js';
import {
  COSMETICS, cosmeticDef, COSMETIC_KINDS, COSMETIC_KIND_NAMES, COSMETIC_KIND_SLOTS, COSMETIC_COIN_TOTAL,
} from './data/cosmetics.js';

registerCosmeticCatalog({
  has: (id) => cosmeticDef(id) !== null,
  isFree: (id) => {
    const def = cosmeticDef(id);
    return def !== null && def.source.type === 'free';
  },
});

const PER_CAR_SLOTS = ['paint', 'paint2', 'finish', 'livery'];
const PROFILE_SLOTS = ['rail', 'spark', 'title'];
const SLOT_KIND = { paint: 'paint', paint2: 'paint', finish: 'finish', livery: 'livery', rail: 'rail', spark: 'spark', title: 'title' };

let paramsLookup = null;

/**
 * Seam to the renderer: give the catalog a function that returns the render parameters of a cosmetic id
 * (src/render/cosmetics.js `cosmeticParams`). src/meta never imports src/render itself.
 * @param {((id:string) => Object|null)|null} fn null removes it
 * @returns {void}
 */
export function registerCosmeticParams(fn) {
  paramsLookup = typeof fn === 'function' ? fn : null;
}

/**
 * A catalog entry in the shape of 02 §7.3: `{ id, kind, name, source, params }`.
 * @param {string} id
 * @returns {{id:string, kind:string, name:string, source:Object, carId:(string|null), hidden:boolean,
 *   params:(Object|null)}|null} `params` is null until `registerCosmeticParams` was called (titles have none)
 */
export function cosmeticEntry(id) {
  const def = cosmeticDef(id);
  if (!def) return null;
  return { ...def, params: paramsLookup ? (paramsLookup(id) || null) : null };
}

/**
 * Whether the player owns a cosmetic (free items are owned by everyone).
 * @param {Object} save
 * @param {string} id
 * @returns {boolean}
 */
export function cosmeticOwned(save, id) {
  const def = cosmeticDef(id);
  if (!def) return false;
  return def.source.type === 'free' || save.cosmetics.owned.includes(id);
}

/**
 * Owned cosmetic items excluding free ones and titles: the `cosmetics.owned` count of the achievement
 * `dressed_to_win` (02 §9).
 * @param {Object} save
 * @returns {number}
 */
export function ownedCosmeticCount(save) {
  let n = 0;
  for (const id of save.cosmetics.owned) {
    const def = cosmeticDef(id);
    if (def && def.kind !== 'title' && def.source.type !== 'free') n++;
  }
  return n;
}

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
 * The exact unlock condition of a cosmetic, for the locked state in the paint booth (02 §7.3).
 * @param {string} id
 * @returns {string} empty string for an unknown id
 */
export function cosmeticUnlockText(id) {
  const def = cosmeticDef(id);
  if (!def) return '';
  const src = def.source;
  switch (src.type) {
    case 'free': return 'Free';
    case 'coins': return `${group(src.price)} coins`;
    case 'rival': {
      const r = RIVALS[src.rival - 1];
      return r ? `Beat ${r.name} (rival ${src.rival})` : `Beat rival ${src.rival}`;
    }
    case 'leagueMastery': {
      const l = LEAGUES[src.league - 1];
      return `Earn all 27 stars in the ${l ? l.name : `league ${src.league}`}`;
    }
    case 'achievement': {
      const a = achievementDef(src.id);
      if (!a) return 'Achievement reward';
      return `${a.name} ${ACHIEVEMENT_TIER_NUMERALS[src.tier]}: ${achievementGoal(src.id, src.tier)}`;
    }
    case 'streak':
      return src.cycle === 1 ? 'Complete a 7-day streak cycle' : `Complete ${src.cycle} 7-day streak cycles`;
    case 'season':
      return `Finish ${SEASON_MIN_RACES} ranked races in ${SEASON_MONTH_NAMES[src.month - 1]} (it returns every year)`;
    case 'carMastery': {
      const car = carDef(src.carId);
      const km = Math.round(MASTERY_ODO_M[src.level - 1] / 1000);
      return `${car ? car.name : src.carId} mastery level ${src.level} (${km} km driven)`;
    }
    default: return '';
  }
}

function equippedSlots(save, def, carId) {
  const slots = [];
  if (def.kind === 'rail' || def.kind === 'spark') {
    if (save.cosmetics.equipped[def.kind] === def.id) slots.push(def.kind);
  } else if (def.kind === 'title') {
    if (save.profile.title === def.id) slots.push('title');
  } else {
    const rec = carId ? save.garage.cars[carId] : null;
    if (rec) for (const slot of COSMETIC_KIND_SLOTS[def.kind]) if (rec.look[slot] === def.id) slots.push(slot);
  }
  return slots;
}

/**
 * One paint-booth row: ownership, price, lock state and unlock condition of a cosmetic.
 * @param {Object} save
 * @param {string} id
 * @param {string|null} [carId] the car in the booth (for per-car slots and per-car liveries)
 * @returns {{id:string, kind:string, name:string, source:Object, price:(number|null), owned:boolean, free:boolean,
 *   state:'equipped'|'owned'|'for_sale'|'locked', affordable:boolean, canBuy:boolean, fitsCar:boolean,
 *   equippedSlots:string[], slots:string[], unlock:string, hidden:boolean, carId:(string|null)}|null}
 *   `hidden` rows (the hidden achievement's reward, not yet owned) carry "???" as name and unlock text.
 *   `fitsCar` is false for another car's Works / Master livery
 */
export function cosmeticStatus(save, id, carId = null) {
  const def = cosmeticDef(id);
  if (!def) return null;
  const free = def.source.type === 'free';
  const owned = free || save.cosmetics.owned.includes(id);
  const price = def.source.type === 'coins' ? def.source.price : null;
  const eq = owned ? equippedSlots(save, def, carId) : [];
  const affordable = price !== null && save.wallet.coins >= price;
  const masked = def.hidden && !owned;
  let state;
  if (owned) state = eq.length > 0 ? 'equipped' : 'owned';
  else state = price !== null ? 'for_sale' : 'locked';
  return {
    id, kind: def.kind, name: masked ? '???' : def.name, source: def.source, price, owned, free, state, affordable,
    canBuy: !owned && affordable && isUnlocked(save, 'garage'),
    fitsCar: def.carId === null || carId === null || def.carId === carId,
    equippedSlots: eq, slots: COSMETIC_KIND_SLOTS[def.kind].slice(),
    unlock: masked ? '???' : cosmeticUnlockText(id), hidden: masked, carId: def.carId,
  };
}

/**
 * The paint booth: every catalog item grouped by kind, with what is equipped on the car in the booth.
 * Per-car liveries of other cars are left out.
 * @param {Object} save
 * @param {{carId?:string, kind?:string}} [opts] `carId`: car in the booth (default `garage.current`);
 *   `kind`: only that kind
 * @returns {{carId:string, coins:number, shopUnlocked:boolean, equipped:Object, kinds:Array<{kind:string, name:string,
 *   slots:string[], items:Object[], owned:number, total:number}>, ownedCount:number, forSale:number,
 *   forSaleCoins:number, coinTotal:number}} `ownedCount` excludes free items and titles (achievement count);
 *   `forSale` / `forSaleCoins`: coin items not yet bought and what they cost together
 */
export function cosmeticShopView(save, opts = {}) {
  const carId = carDef(opts.carId) ? opts.carId : save.garage.current;
  const kinds = COSMETIC_KINDS.filter((k) => !opts.kind || opts.kind === k).map((kind) => {
    const items = COSMETICS.filter((c) => c.kind === kind && (c.carId === null || c.carId === carId))
      .map((c) => cosmeticStatus(save, c.id, carId));
    return { kind, name: COSMETIC_KIND_NAMES[kind], slots: COSMETIC_KIND_SLOTS[kind].slice(), items,
      owned: items.filter((i) => i.owned).length, total: items.length };
  });
  let forSale = 0;
  let forSaleCoins = 0;
  for (const c of COSMETICS) {
    if (c.source.type === 'coins' && !save.cosmetics.owned.includes(c.id)) { forSale++; forSaleCoins += c.source.price; }
  }
  return {
    carId, coins: save.wallet.coins, shopUnlocked: isUnlocked(save, 'garage'), equipped: carLook(save, carId), kinds,
    ownedCount: ownedCosmeticCount(save), forSale, forSaleCoins, coinTotal: COSMETIC_COIN_TOTAL,
  };
}

/**
 * Buy a coin-priced cosmetic (02 §7.3). Refused, never partially applied: `unknown` (not in the catalog),
 * `already_owned` (owned or free), `locked` (an earned item, which cannot be bought; or the paint booth is not open
 * yet: first finish of L1E1), `not_enough_coins`. With `opts.equip` the item is also equipped in the same step.
 * Runs the 'purchase' hooks (achievements).
 * @param {Object} save
 * @param {string} id
 * @param {{today?:string, hooks?:boolean, equip?:{slot:string, carId?:string}}} [opts]
 * @returns {{ok:true, save:Object, id:string, price:number, equipped:boolean, rewards:Object, notifications:Object[]}
 *   |{ok:false, reason:string, price?:number, unlock?:string}}
 */
export function buyCosmetic(save, id, opts = {}) {
  const def = cosmeticDef(id);
  if (!def) return { ok: false, reason: 'unknown' };
  if (def.source.type === 'free' || save.cosmetics.owned.includes(id)) return { ok: false, reason: 'already_owned' };
  if (def.source.type !== 'coins') return { ok: false, reason: 'locked', unlock: cosmeticUnlockText(id) };
  if (!isUnlocked(save, 'garage')) return { ok: false, reason: 'locked' };
  const price = def.source.price;
  if (save.wallet.coins < price) return { ok: false, reason: 'not_enough_coins', price };
  let draft = clone(save);
  if (!debitCoins(draft, price)) return { ok: false, reason: 'not_enough_coins', price };
  grantCosmetic(draft, id);
  let equipped = false;
  if (opts.equip && typeof opts.equip === 'object') {
    const e = equip(draft, { slot: opts.equip.slot, id, carId: opts.equip.carId });
    if (!e.ok) return { ok: false, reason: e.reason === 'locked' ? 'invalid' : e.reason };
    draft = e.save;
    equipped = true;
  }
  const hooked = runPurchaseHooks(save, draft, { type: 'cosmetic', id, kind: def.kind, price }, opts);
  return { ok: true, save: draft, id, price, equipped, rewards: hooked.rewards, notifications: hooked.notifications };
}

/**
 * The look of a car as the renderer wants it (`loadRace` cars, `showroom`): the car's own paint, second colour,
 * finish and livery plus the profile-wide rail glow and spark. A car the player does not own (a Daily Challenge
 * loaner) gets its default paint with the player's rail glow and spark (02 §7.3).
 * @param {Object} save
 * @param {string} carId
 * @returns {{carId:string, paint:string, paint2:string, finish:string, livery:string, rail:string, glow:string,
 *   spark:string, trail:(string|null), title:string, loaner:boolean}|null} null for an unknown car.
 *   `glow` repeats `rail` under the renderer's name for it
 */
export function carLook(save, carId) {
  const def = carDef(carId);
  if (!def) return null;
  const rec = save.garage.cars[carId];
  const look = rec ? rec.look : def.look;
  const eq = save.cosmetics.equipped;
  return {
    carId, paint: look.paint, paint2: look.paint2, finish: look.finish, livery: look.livery,
    rail: eq.rail, glow: eq.rail, spark: eq.spark, trail: eq.trail === undefined ? null : eq.trail,
    title: save.profile.title, loaner: !rec,
  };
}

/**
 * Preview: the car's look with some slots swapped, whether or not the items are owned (02 §7.3: anything can be
 * previewed before buying). Nothing is saved.
 * @param {Object} save
 * @param {string} carId
 * @param {Object<string, string>} changes slot -> cosmetic id, slots: paint, paint2, finish, livery, rail, spark, title
 * @returns {{ok:true, look:Object, owned:Object<string, boolean>, allOwned:boolean, cost:number}
 *   |{ok:false, reason:'unknown'|'invalid'}} `cost` is the coin price of the previewed items not yet owned
 *   (earned items count 0); `invalid`: a slot name, a kind mismatch, or another car's Works / Master livery
 */
export function previewLook(save, carId, changes = {}) {
  const look = carLook(save, carId);
  if (!look) return { ok: false, reason: 'unknown' };
  const owned = {};
  let cost = 0;
  const priced = [];
  for (const [slot, id] of Object.entries(changes || {})) {
    if (!PER_CAR_SLOTS.includes(slot) && !PROFILE_SLOTS.includes(slot)) return { ok: false, reason: 'invalid' };
    const def = cosmeticDef(id);
    if (!def) return { ok: false, reason: 'unknown' };
    if (def.kind !== SLOT_KIND[slot] || (def.carId !== null && def.carId !== carId)) return { ok: false, reason: 'invalid' };
    look[slot] = id;
    if (slot === 'rail') look.glow = id;
    owned[slot] = cosmeticOwned(save, id);
    if (!owned[slot] && def.source.type === 'coins' && !priced.includes(id)) { priced.push(id); cost += def.source.price; }
  }
  return { ok: true, look, owned, allOwned: Object.values(owned).every((x) => x), cost };
}
