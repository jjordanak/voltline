// Voltline UI — registration of UI engineer B's screens: garage, missions, daily, ranked, ghosts, timeAttack,
// versus, achievements, profile (plus their sheets and results panels). Called once by createUI (src/ui/ui.js).
//
// After the call `ui.modes` holds the entry points the app uses (docs/status/ui-garage.md, "App seams"):
//   showroomDrag() → { dx, dy, active }        drag on the garage's free area, for renderer.showroomFrame
//   showroomRect() → { x, y, width, height }   where the showroom car is framed, in CSS px: the garage's free area,
//                                               the hub's car slot, else parked below the screen (R2-UI-15)
//   ghosts                                      the ghost payload store (voltline.ghost.*)
//   receiveLink(text, { fromLocation })         a #g= / ?g= challenge link or a #d= Daily link (boot, paste)
//   shareLap(payload, { reply })                share a lap as a challenge link
//   rankedNotice({ action, summary })           a forfeit / no contest to show on the next visit to Ranked
//   versusReady({ series, config }) → Promise<boolean>         the two-halves READY screen
//   versusResult({ series, race }) → Promise<'next'|'rematch'|'setup'|'exit'>
//   versusPause(player)                         pause from the divider button (0 | 1: whose side the menu faces)
//   pauseVariants                               { ranked, versus }: the pause sheet of those modes (03 §3.4, §7.6)

import { ensureStyles, ghostStore } from './modeKit.js';
import { registerShareSheet } from '../share.js';
import { registerGarage, takeShowroomDrag, showroomRect } from './garage.js';
import { registerMissions } from './missions.js';
import { registerDaily } from './daily.js';
import { registerRanked } from './ranked.js';
import { registerGhosts } from './ghosts.js';
import { registerTimeAttack } from './timeAttack.js';
import { registerVersus } from './versus.js';
import { registerAchievements } from './achievements.js';
import { registerProfile } from './profile.js';
import { registerPause } from './pause.js';
import { hubShowroomRect } from './home.js';

/**
 * Ranked and versus need their own pause menu (no restart in ranked, two players in versus). The 'pause' sheet is
 * registered again through engineer A's `registerScreen`: it shows the mode's variant when the running event has
 * one and A's own sheet, untouched, for everything else.
 * @param {Object} ui
 * @returns {void}
 */
function registerPauseVariants(ui) {
  let base = null;
  registerPause({ registerScreen: (name, factory, opts) => { base = { factory, opts }; } });
  if (!base) return;
  ui.registerScreen('pause', (ctx, params) => {
    const spec = ctx.lastStart() || {};
    const variant = ui.modes.pauseVariants[spec.kind];
    return variant ? variant(ctx, params, spec) : base.factory(ctx, params);
  }, base.opts);
}

/**
 * Where the showroom car waits while a screen without a car slot is on top (R2-UI-15): screens with no backdrop of
 * their own (Time Attack, Settings, Ranked, …) keep the showroom behind them, and the career screen has no free
 * area for the car. The rect is a band just below the bottom edge, so the car is parked out of view and the menu
 * glass sits on the calm floor and backdrop, as the hub keeps it clear of its cards (R1-UI-14).
 * @param {{innerWidth?:number, innerHeight?:number}} [win] the window (injected for tests)
 * @returns {{x:number, y:number, width:number, height:number}}
 */
export function parkedShowroomRect(win = typeof window !== 'undefined' ? window : {}) {
  const w = Number(win.innerWidth) > 0 ? win.innerWidth : 390;
  const hgt = Number(win.innerHeight) > 0 ? win.innerHeight : 844;
  return { x: 0, y: Math.round(hgt * 1.2), width: w, height: Math.round(hgt * 0.3) };
}

/**
 * Register every screen of the garage and the modes on a UI created by `createUI`.
 * @param {Object} ui
 * @returns {void}
 */
export function registerModeScreens(ui) {
  ensureStyles();
  // the showroom car is framed in the garage's stage, else in the hub's car slot (R1-UI-14), else parked (R2-UI-15)
  ui.modes = { showroomDrag: takeShowroomDrag, showroomRect: () => showroomRect() || hubShowroomRect() || parkedShowroomRect(), ghosts: ghostStore(ui.app), pauseVariants: {} };
  registerShareSheet(ui);
  registerGarage(ui);
  registerMissions(ui);
  registerDaily(ui);
  registerRanked(ui);
  registerGhosts(ui);
  registerTimeAttack(ui);
  registerVersus(ui);
  registerAchievements(ui);
  registerProfile(ui);
  registerPauseVariants(ui);
}
