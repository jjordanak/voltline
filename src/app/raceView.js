// Voltline app — what a plan looks like on screen: the car list for renderer.loadRace, the HUD configuration and
// the per-frame view rectangles (one view, or two for split-screen versus). Pure helpers used by session.js.

import { vTopOf } from './plans.js';

/**
 * The race camera under the "Reduce motion" setting ("No sliding screens or camera shake"): no shake at all, a
 * third of the speed / boost FOV kick (renderer view `fovKick`), a third of the top-speed lines (fx option).
 */
export const REDUCED_MOTION = Object.freeze({ shake: 0, fovKick: 0.3, topSpeedLines: 0.3 });

/** Look of sim-made Overtake Rush traffic: anonymous, dark, cool lights. */
const TRAFFIC_LOOK = Object.freeze({ paint: '#39425A', paint2: '#161B2A', finish: 'finish.matte', livery: 'livery.solid', glow: '#8FB8FF' });

/**
 * Car specs for `renderer.loadRace({ cars })`, in snapshot order, followed by the ghost cars.
 * @param {object} plan
 * @param {object} race from createRace
 * @param {{ renderCars: () => object[] }|null} ghostSet
 * @returns {object[]} at most 8 entries
 */
export function renderCarsFor(plan, race, ghostSet) {
  const byId = new Map(plan.cars.map((c) => [c.id, c]));
  const out = [];
  race.carIds.forEach((id, i) => {
    const e = byId.get(id);
    const vTop = race.stats[i] ? race.stats[i].vTop : vTopOf(null);
    if (e) {
      const l = e.look || {};
      out.push({ id, carId: e.carId, paint: l.paint, paint2: l.paint2, finish: l.finish, livery: l.livery, glow: l.glow, spark: l.spark, number: i + 1, vTop });
    } else {
      out.push({ id, carId: (plan.traffic && plan.traffic.carId) || 'nib', ...TRAFFIC_LOOK, number: 0, vTop });
    }
  });
  if (ghostSet) for (const g of ghostSet.renderCars()) out.push(g);
  return out.slice(0, 8);
}

/**
 * The `hud.show(config)` object of a plan.
 * @param {object} plan
 * @param {object} race
 * @param {object} o { input, settings, onPause }
 * @returns {object}
 */
export function hudConfigFor(plan, race, o) {
  const s = o.settings || {};
  const hud = plan.hud || {};
  const cfg = {
    race,
    cars: plan.cars.map((c) => ({ id: c.id, name: c.name, color: c.look && c.look.color ? c.look.color : undefined, rival: !!c.isRival })),
    medals: hud.medals || undefined, pb: hud.pb || 0, chip: hud.chip || undefined, series: hud.series || undefined,
    ghostLabel: hud.ghostLabel || undefined, input: o.input || undefined, onPause: o.onPause,
    settings: {
      touchButtons: s.touchButtons !== false, leftHanded: !!s.leftHanded, reduceFlash: !!s.reduceFlash,
      highContrast: !!s.highContrast, brakeCue: s.brakeCue !== false,
    },
  };
  if (hud.focus !== undefined) cfg.focus = hud.focus;
  return cfg;
}

/**
 * Create the reusable view list of a run.
 * @param {number} n 1 or 2
 * @param {string[]} carIds car id per view
 * @param {string} camera initial camera name
 * @param {{ reduceMotion?: boolean }} [o] settings that shape the camera
 * @returns {object[]}
 */
export function makeViews(n, carIds, camera, o = {}) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ carId: carIds[i], camera, rect: undefined, rotate180: false, shake: 1, fovKick: 1 });
  applyMotion(out, !!o.reduceMotion);
  return out;
}

/**
 * Camera shake and FOV kick of the views for the "Reduce motion" setting (read by the renderer every frame, so a
 * change applies at once).
 * @param {object[]} views from makeViews
 * @param {boolean} reduce
 * @returns {void}
 */
export function applyMotion(views, reduce) {
  for (const v of views) {
    v.shake = reduce ? REDUCED_MOTION.shake : 1;
    v.fovKick = reduce ? REDUCED_MOTION.fovKick : 1;
  }
}

/**
 * Copy the HUD's layout (the one source of the split rectangles, src/ui/input.js `layoutFor`) into the views.
 * @param {object[]} views from makeViews
 * @param {object} layout `hud.layout()`
 * @param {string[]} carIds race.carIds
 * @returns {void}
 */
export function applyLayout(views, layout, carIds) {
  if (!layout || !layout.views) return;
  for (let i = 0; i < views.length && i < layout.views.length; i++) {
    const lv = layout.views[i];
    const v = views[i];
    if (typeof lv.car === 'number' && carIds[lv.car]) v.carId = carIds[lv.car];
    v.rotate180 = !!lv.rotate180;
    if (layout.split) {
      if (!v.rect) v.rect = { x: 0, y: 0, w: 0, h: 0 };
      v.rect.x = lv.x; v.rect.y = lv.y; v.rect.w = lv.w; v.rect.h = lv.h;
    } else v.rect = undefined;
  }
}
