// Voltline meta — per-car mastery (02 §3.5, §10): the one XP-like system. Each car's mastery level is derived from
// its odometer (metres driven in finished events in every mode except Versus); nothing but `odoM` and the highest
// paid level (`masteryPaid`) is stored.
//
// The core pays the levels as part of `commitResult` (commit.js `payCarMastery`, step 6 of 02 §6.2.8). This module
// adds the reward table as data, the garage views, and a safety net: the hook `mastery.settle` ('rollDay:after',
// order 80) pays any level an odometer has crossed without being paid (an imported or repaired save), so a reward
// can never be stranded. Mastery never changes performance.

import { registerHook, payCarMastery } from './commit.js';
import { masteryLevel } from './career.js';
import { CARS, carDef } from './data/cars.js';
import { masteryCosmetics } from './data/career.js';
import { MASTERY_ODO_M, masteryCoins } from './data/economy.js';
import { cosmeticDef } from './data/cosmetics.js';

/** Highest mastery level. */
export const MASTERY_MAX_LEVEL = MASTERY_ODO_M.length;

/** Names of the mastery levels, index = level. */
export const MASTERY_LEVEL_NAMES = Object.freeze(['Unproven', 'Run-in', 'Works driver', 'Seasoned', 'Veteran', 'Master']);

function cosmeticRows(ids) {
  return ids.map((id) => {
    const def = cosmeticDef(id);
    return { id, kind: def ? def.kind : null, name: def ? def.name : id };
  });
}

/**
 * The five mastery levels of a car with their rewards (02 §3.5): coins at levels 1, 3 and 4 (100 / 300 / 600 x RM
 * of the car's class), the "Works" livery at level 2, the "Master" livery and the "<Car> Master" title at level 5.
 * @param {string} carId
 * @returns {Array<{level:number, name:string, odoM:number, km:number, coins:number, cosmetics:Object[]}>|null}
 *   null for an unknown car
 */
export function masteryRewards(carId) {
  const def = carDef(carId);
  if (!def) return null;
  const mc = masteryCosmetics(carId);
  return MASTERY_ODO_M.map((odoM, i) => {
    const level = i + 1;
    const ids = level === 2 ? [mc.works] : (level === 5 ? [mc.master, mc.title] : []);
    return { level, name: MASTERY_LEVEL_NAMES[level], odoM, km: odoM / 1000, coins: masteryCoins(def.classId, level),
      cosmetics: cosmeticRows(ids) };
  });
}

/**
 * Mastery card of one car for the garage.
 * @param {Object} save
 * @param {string} carId
 * @returns {{carId:string, name:string, classId:string, owned:boolean, level:number, levelName:string, maxLevel:number,
 *   complete:boolean, odoM:number, km:number, paid:number, levelStartM:number, nextAtM:(number|null),
 *   toNextM:number, fraction:number, next:(Object|null), levels:Object[], events:number, wins:number,
 *   coinsEarned:number, coinsTotal:number}|null} null for an unknown car. `fraction` is the progress inside the
 *   current level (1 at level 5); `next` is the reward row of the next level; `levels` are `masteryRewards` rows
 *   with `reached` and `paid` flags. A car that is not owned reads level 0
 */
export function masteryView(save, carId) {
  const def = carDef(carId);
  if (!def) return null;
  const rec = save.garage.cars[carId] || null;
  const odoM = rec ? Math.max(0, Number(rec.odoM) || 0) : 0;
  const level = masteryLevel(odoM);
  const paid = rec ? Math.min(MASTERY_MAX_LEVEL, Math.max(0, Math.floor(Number(rec.masteryPaid) || 0))) : 0;
  const complete = level >= MASTERY_MAX_LEVEL;
  const levelStartM = level > 0 ? MASTERY_ODO_M[level - 1] : 0;
  const nextAtM = complete ? null : MASTERY_ODO_M[level];
  const levels = masteryRewards(carId).map((row) => ({ ...row, reached: row.level <= level, paid: row.level <= paid }));
  let coinsEarned = 0;
  let coinsTotal = 0;
  for (const row of levels) { coinsTotal += row.coins; if (row.paid) coinsEarned += row.coins; }
  return {
    carId, name: def.name, classId: def.classId, owned: !!rec, level, levelName: MASTERY_LEVEL_NAMES[level],
    maxLevel: MASTERY_MAX_LEVEL, complete, odoM, km: Math.floor(odoM / 100) / 10, paid, levelStartM, nextAtM,
    toNextM: complete ? 0 : Math.max(0, nextAtM - odoM),
    fraction: complete ? 1 : Math.max(0, Math.min(1, (odoM - levelStartM) / (nextAtM - levelStartM))),
    next: complete ? null : levels[level], levels,
    events: rec ? rec.events : 0, wins: rec ? rec.wins : 0, coinsEarned, coinsTotal,
  };
}

/**
 * Mastery of the whole garage: one `masteryView` row per roster car, plus totals (the profile's "always something
 * filling up", 02 §10).
 * @param {Object} save
 * @returns {{cars:Object[], totalLevels:number, maxLevels:number, coinsEarned:number, coinsTotal:number}}
 *   `totalLevels` is the stat of the achievement `car_whisperer`; `coinsTotal` is 17,900 over all ten cars
 */
export function masteryOverview(save) {
  const cars = CARS.map((c) => masteryView(save, c.id));
  return {
    cars,
    totalLevels: cars.reduce((n, c) => n + (c.owned ? c.level : 0), 0),
    maxLevels: CARS.length * MASTERY_MAX_LEVEL,
    coinsEarned: cars.reduce((n, c) => n + c.coinsEarned, 0),
    coinsTotal: cars.reduce((n, c) => n + c.coinsTotal, 0),
  };
}

// Safety net: a level crossed but never paid (possible only for a save that did not earn it through commitResult)
// is paid at the next day roll, before achievements are evaluated.
registerHook('rollDay:after', (ctx) => {
  for (const carId of Object.keys(ctx.save.garage.cars)) {
    const rec = ctx.save.garage.cars[carId];
    if (rec && masteryLevel(Number(rec.odoM) || 0) > (Number(rec.masteryPaid) || 0)) {
      payCarMastery(ctx.save, carId, ctx, ctx.notifications);
    }
  }
}, { id: 'mastery.settle', order: 80 });
