// Voltline UI — the garage (02 §3–§5, §7, §15.1): car select, upgrades, tuning, paint booth, mastery, dealership.
// The screen sits over the 3D showroom (SPEC §5 `renderer.showroom` / `showroomFrame`, 04 §9.9): the car stays
// visible in the free area, the controls take the lower half in portrait and the right side in landscape, and a
// drag on the free area turns the car. Without a showroom the free area draws the car flat, from its real profile.
//
//   ui.go('garage', { tab?, carId?, track?, slot? })
//     tab    upgrades | tuning | paint | mastery | dealer ('dealership' is accepted)      default upgrades
//     carId  an owned car to select first, or any car to look at in the dealership
//     track  an upgrade track to open (motor | tires | magnet | brakes | cap | chassis)
//     slot   a track slot key for the tuning tab ('T3'); default: the car's default setup
//     paint  the booth slot to open (paint | paint2 | finish | livery | rail | spark); default paint
//
// Showroom seam (see docs/status/ui-garage.md):
//   look → `app.showroom(look)` if the app has it, else `app.renderer.showroom(look)`, with
//          look = { carId, paint, paint2, finish, livery, glow, spark, focus, reveal, silhouette },
//          whenever the car or its look changes (focus: the upgrade track in view, 'paint' in the booth, else null;
//          silhouette: a dealership car that is still locked, sent with a plain dark look for renderers that ignore it);
//   drag → `app.showroomDrag({ dx, dy, active })` on every pointer move if the app has it, and the same values
//          accumulate for `ui.modes.showroomDrag()`, which the app's loop passes to `renderer.showroomFrame`;
//   rect → `ui.modes.showroomRect()`: the free area in CSS px (null when the garage is closed), so the camera can
//          keep the car clear of the controls.

import { h } from '../components/dom.js';
import { fmtInt } from '../components/format.js';
import { carSilhouette, lockedBody, fill } from './modeKit.js';
import { renderUpgrades } from './garage/upgrades.js';
import { renderTuning } from './garage/tuning.js';
import { renderPaint, PAINT_SLOTS } from './garage/paint.js';
import { renderMastery } from './garage/mastery.js';
import { renderDealer } from './garage/dealer.js';

/** Ids (in `tutorial.tipsSeen`) of the two coach marks of the first garage visit. */
export const GUIDE_MOTOR = 'garage.motor';
export const GUIDE_TIRES = 'garage.tires';

/** Garage tabs in order. */
export const GARAGE_TABS = Object.freeze([
  { id: 'upgrades', label: 'Upgrade' }, { id: 'tuning', label: 'Tune' }, { id: 'paint', label: 'Paint' },
  { id: 'mastery', label: 'Mastery' }, { id: 'dealer', label: 'Dealer' },
]);

const RENDER = { upgrades: renderUpgrades, tuning: renderTuning, paint: renderPaint, mastery: renderMastery, dealer: renderDealer };

/** Pending drag for the app's render loop (see `takeShowroomDrag`). */
const dragBuffer = { dx: 0, dy: 0, active: false };
/** The free area of the garage that is on screen now (null when the garage is closed). */
let stageEl = null;

/**
 * Where the car should be framed: the garage's free area in CSS px, or null when the garage is not open.
 * The showroom camera can keep the car inside it (upper part in portrait, left part in landscape).
 * @returns {{x:number, y:number, width:number, height:number}|null}
 */
export function showroomRect() {
  if (!stageEl || !stageEl.isConnected) return null;
  const r = stageEl.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
}

/**
 * The drag on the garage's free area since the last call, in CSS px; reading it clears it.
 * The app's loop hands this to `renderer.showroomFrame(realDt, drag)`.
 * @returns {{dx:number, dy:number, active:boolean}}
 */
export function takeShowroomDrag() {
  const out = { dx: dragBuffer.dx, dy: dragBuffer.dy, active: dragBuffer.active };
  dragBuffer.dx = 0;
  dragBuffer.dy = 0;
  return out;
}

/**
 * Normalise a tab name from navigation params.
 * @param {string|undefined} tab
 * @returns {string} one of the GARAGE_TABS ids
 */
export function garageTab(tab) {
  if (tab === 'dealership') return 'dealer';
  return GARAGE_TABS.some((t) => t.id === tab) ? tab : 'upgrades';
}

/**
 * How far to scroll the garage panel (added to scrollTop) to keep a tapped paint swatch in place after the redraw:
 * back to its screen top before the tap, then below the pick card when that card is stuck over it, then inside the
 * panel. Pure (rects in, pixels out); used by the screen's `holdSwatch` and by the tests (R3-SE-07).
 * @param {{top:number, bottom:number}} sw the swatch's rect after the redraw
 * @param {number|null} top its top before the tap (null: no position to restore)
 * @param {{top:number, bottom:number}} panel the scrolling panel's rect
 * @param {{getBoundingClientRect: Function}|{top:number, bottom:number}|null} card the pick card (sticky) or its rect
 * @returns {number}
 */
export function holdDelta(sw, top, panel, card) {
  const GAP = 6;
  let d = Number.isFinite(top) ? sw.top - top : 0;
  const s = { top: sw.top - d, bottom: sw.bottom - d };
  const c = card && typeof card.getBoundingClientRect === 'function' ? card.getBoundingClientRect() : card;
  // the card sits at its own place or stuck at the panel's top; after the scroll it is at least at the panel's top
  const cardBottom = c ? Math.max(panel.top, c.top - d) + (c.bottom - c.top) : panel.top;
  if (s.top < cardBottom + GAP) d -= cardBottom + GAP - s.top;
  else if (s.bottom > panel.bottom - GAP) d += Math.min(s.bottom - (panel.bottom - GAP), s.top - (cardBottom + GAP));
  return d;
}

/**
 * What the stage should show for a garage state: the car and its look (with an unsaved preview on top).
 * Pure; used by the screen and by the tests.
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {{tab:string, dealerCar?:string|null, preview?:Object|null, upTrack?:string|null}} state
 * @returns {{carId:string, look:Object, owned:boolean, locked:boolean, previewing:boolean, focus:(string|null)}}
 *   `locked`: a car that is not on sale yet or is a prize still to be won; it is shown as a silhouette (02 §3.4)
 */
export function stageView(M, save, state) {
  const current = save.garage.current;
  const carId = state.tab === 'dealer' && state.dealerCar && M.carDef(state.dealerCar) ? state.dealerCar : current;
  const owned = !!save.garage.cars[carId];
  const status = owned ? null : M.carStatus(save, carId);
  const locked = !!status && (status.state === 'locked' || status.state === 'prize');
  const base = locked ? { ...M.carLook(save, carId), paint: 'paint.graphite', paint2: 'paint.graphite', finish: 'finish.matte', livery: 'livery.solid' } : M.carLook(save, carId);
  let look = base;
  let previewing = false;
  if (state.tab === 'paint' && state.preview && owned) {
    const p = M.previewLook(save, carId, state.preview);
    if (p.ok) { look = p.look; previewing = Object.keys(state.preview).some((k) => p.look[k] !== base[k]); }
  }
  const focus = state.tab === 'upgrades' ? (state.upTrack || null) : (state.tab === 'paint' ? 'paint' : null);
  return { carId, look, owned, locked, previewing, focus };
}

function createStage(ctx) {
  const { app } = ctx;
  // the app may take the look itself (`app.showroom(look)`), else it goes straight to the renderer (SPEC §5)
  const show3d = typeof app.showroom === 'function' ? (look) => app.showroom(look)
    : (app.renderer && typeof app.renderer.showroom === 'function' ? (look) => app.renderer.showroom(look) : null);
  const has3d = !!show3d;
  const flat = has3d ? null : h('div.vm-stage__flat', { 'aria-hidden': 'true' }, h('div.vm-stage__table'), h('div.vm-stage__car'));
  const idBox = h('div.vm-stage__id');
  const hint = h('div.vm-stage__hint.vl-caption', { 'aria-hidden': 'true' }, 'Drag to turn');
  const el = h('div', { class: ['vm-stage', has3d ? 'vm-stage--3d' : 'vm-stage--flat'], tabindex: 0, role: 'application',
    'aria-label': 'Car view. Drag, or use the arrow keys, to turn the car.' }, flat, idBox, hint);
  let sig = '';
  let last = null;
  let turned = 0;
  let facing = 1;

  function push(dx, dy, active) {
    dragBuffer.dx += dx;
    dragBuffer.dy += dy;
    dragBuffer.active = active;
    if (typeof app.showroomDrag === 'function') { try { app.showroomDrag({ dx, dy, active }); } catch (e) { console.error(e); } }
    if (flat && dx) {
      // the flat stand-in has no camera to orbit: a drag past 70 px turns the car to face the other way
      turned += dx;
      if (Math.abs(turned) > 70) { facing = -facing; turned = 0; flat.style.setProperty('--face', String(facing)); }
    }
    if (dx || dy) el.classList.add('is-dragged');
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button > 0) return;
    last = { x: e.clientX, y: e.clientY, id: e.pointerId };
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events have no capture */ }
    push(0, 0, true);
  });
  el.addEventListener('pointermove', (e) => {
    if (!last || e.pointerId !== last.id) return;
    push(e.clientX - last.x, e.clientY - last.y, true);
    last.x = e.clientX;
    last.y = e.clientY;
  });
  const end = (e) => { if (last && e.pointerId === last.id) { last = null; push(0, 0, false); } };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-48, 0], ArrowRight: [48, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] }[e.key];
    if (!step) return;
    e.preventDefault();
    push(step[0], step[1], true);
    push(0, 0, false);
  });

  return {
    el, has3d,
    /**
     * Put the showroom back on a car's saved look (when the garage closes on an unsaved preview or a dealer car).
     * @param {string} carId
     * @param {Object} look
     */
    restore(carId, look) {
      const next = JSON.stringify([carId, look.paint, look.paint2, look.finish, look.livery, look.glow, look.spark, null, false]);
      if (!has3d || next === sig) return;
      sig = next;
      try {
        show3d({ carId, paint: look.paint, paint2: look.paint2, finish: look.finish, livery: look.livery, glow: look.glow, spark: look.spark,
          focus: null, reveal: false, silhouette: false });
      } catch (e) { console.error(e); }
    },
    /**
     * Show a car and a look on the stage.
     * @param {{carId:string, look:Object, owned:boolean, previewing:boolean, focus:(string|null)}} view
     * @param {{pr:number, classId:string, name:string, reveal?:boolean}} info
     */
    show(view, info) {
      const L = view.look;
      const next = JSON.stringify([view.carId, L.paint, L.paint2, L.finish, L.livery, L.glow, L.spark, view.focus, !!view.locked]);
      if (next !== sig) {
        const carChanged = !sig || JSON.parse(sig)[0] !== view.carId;
        sig = next;
        if (has3d) {
          try {
            show3d({ carId: view.carId, paint: L.paint, paint2: L.paint2, finish: L.finish, livery: L.livery,
              glow: L.glow, spark: L.spark, focus: view.focus, reveal: !!info.reveal, silhouette: !!view.locked });
          } catch (e) { console.error(e); }
        } else {
          const svg = carSilhouette(view.carId, { paint: L.paint, paint2: L.paint2, finish: L.finish, livery: L.livery, glow: L.glow, locked: !!view.locked });
          const holder = flat.querySelector('.vm-stage__car');
          fill(holder, svg || '');
          if (carChanged) { holder.classList.remove('is-in'); requestAnimationFrame(() => holder.classList.add('is-in')); }
        }
      }
      fill(idBox,
        h('div.vm-stage__name', null, ctx.c.classBadge(info.classId), ctx.c.title(info.name, ctx.c.sizeFor(info.name, 9, 'vl-d-l', 'vl-d-m'), 'h2')),
        h('div.vm-stage__pr', null, h('span.vl-caption', null, 'PR'), h('b.vl-num', null, fmtInt(info.pr)),
          view.previewing ? ctx.c.chip('Preview', { accent: 'var(--vl-amber)', icon: 'palette', cls: 'vm-chip--warn' }) : null,
          !view.owned ? ctx.c.chip(view.locked ? 'Locked' : 'Not owned', { icon: 'lock' }) : null));
    },
  };
}

/**
 * Register the 'garage' screen and its hub tile.
 * @param {Object} ui
 * @returns {void}
 */
export function registerGarage(ui) {
  const M = ui.meta;
  ui.registerScreen('garage', (ctx, params) => {
    const { c } = ctx;
    const state = {
      tab: garageTab(params.tab), upTrack: M.UPGRADE_TRACKS.includes(params.track) ? params.track : null,
      tuneSlot: params.slot && M.parseSlotKey(params.slot) ? M.parseSlotKey(params.slot).slot : null,
      paintSlot: PAINT_SLOTS.some((x) => x.slot === params.paint) ? params.paint : 'paint', paintPick: null, preview: null, dealerCar: null, reveal: false,
    };
    // an owned car named in the params becomes the current car; any other car is opened in the dealership
    if (params.carId && M.carDef(params.carId)) {
      const s0 = ctx.save();
      if (s0.garage.cars[params.carId]) {
        if (s0.garage.current !== params.carId) ctx.update((x) => { const r = M.selectCar(x, params.carId); return r.ok ? r.save : x; });
      } else { state.dealerCar = params.carId; state.tab = 'dealer'; }
    }
    // "Garage, guided once" (02 §12): the first visit opens on the motor and points at its Buy button; the purchase
    // then points at the tires (upgrades.js). Each mark shows once per save.
    const firstVisit = () => {
      const sv = ctx.save();
      return M.isUnlocked(sv, 'garage') && (sv.stats.upgradesBought || 0) === 0 && !sv.tutorial.tipsSeen.includes(GUIDE_MOTOR);
    };
    if (state.tab === 'upgrades' && !state.upTrack && firstVisit()) state.upTrack = 'motor';
    const root = h('div.vl-page.vm-garage');
    const stage = createStage(ctx);
    const strip = h('div.vm-carstrip', { role: 'radiogroup', 'aria-label': 'Your cars' });
    const body = h('div.vm-tabbody');
    const scroll = h('div.vl-scroll.vm-garage__scroll', null, body);
    const tabs = c.tabs({ items: GARAGE_TABS, active: state.tab, cls: 'vm-garage__tabs',
      onChange: (id) => { g.set({ tab: id, preview: null, paintPick: null }); scroll.scrollTop = 0; ctx.sound('nav'); } });
    const wallet = h('div.vm-garage__wallet');
    root.append(
      c.topBar({ title: 'Garage', onBack: () => ctx.back(), right: wallet }),
      h('div.vm-garage__body', null, stage.el, h('div.vm-garage__panel', null, strip, tabs, scroll)));

    const g = {
      ui: ctx, M, c, state,
      /** @returns {Object} the current save */
      save: () => ctx.save(),
      /** @returns {string} the car the tabs work on */
      carId: () => ctx.save().garage.current,
      /** Merge state and redraw. @param {Object} patch @returns {void} */
      set(patch) { Object.assign(state, patch); render(); },
      /** Scroll the panel just far enough to show a control. @param {string} selector @returns {void} */
      reveal(selector) {
        const node = root.isConnected ? body.querySelector(selector) : null;
        if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
      },
      /**
       * After a paint pick redraws the panel: put the tapped swatch back where it was on screen (the pick card above
       * the swatches changes height with the pick: a note comes or goes), then clear of the sticky pick card and inside
       * the panel (R3-SE-07: scrolling up to the card took the swatch out of view).
       * @param {string} id the swatch's item id (`data-id`)
       * @param {number|null} top the swatch's screen top before the tap (null: only keep it clear and in view)
       * @returns {void}
       */
      holdSwatch(id, top) {
        if (!root.isConnected) return;
        const sw = [...body.querySelectorAll('.vm-sw')].find((x) => x.dataset && x.dataset.id === id);
        if (!sw) return;
        scroll.scrollTop = Math.max(0, scroll.scrollTop + holdDelta(sw.getBoundingClientRect(), top, scroll.getBoundingClientRect(),
          body.querySelector('.vm-pick')));
      },
      /**
       * The garage guide (R1-UI-13): show the whole upgrade detail, its name and stat rows included, and room under
       * the Buy button for the coach caption. Whole tiles leave the view rather than half of them.
       * @returns {void}
       */
      revealGuide() {
        const up = root.isConnected ? body.querySelector('.vm-up') : null;
        const btn = up && up.querySelector('.vm-up__buy');
        if (!btn) return;
        const sr = scroll.getBoundingClientRect();
        const ur = up.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        if (!sr.height) return;
        const ROOM = 54;
        if (ur.top >= sr.top && br.bottom + ROOM <= sr.bottom) return;
        let delta = ur.top - sr.top - 6;
        if (br.bottom - delta + ROOM > sr.bottom) delta = br.bottom + ROOM - sr.bottom;
        scroll.scrollTop = Math.max(0, scroll.scrollTop + delta);
      },
      render: () => render(),
    };

    function renderStrip(save) {
      const owned = M.CAR_IDS.filter((id) => save.garage.cars[id]);
      fill(strip, ...owned.map((id) => {
        const d = M.carDef(id);
        const on = id === save.garage.current && !(state.tab === 'dealer' && state.dealerCar && state.dealerCar !== id);
        const b = h('button', { type: 'button', role: 'radio', class: 'vm-carchip', 'aria-checked': String(on), dataset: { car: id },
          style: { '--accent': `var(--vl-class-${d.classId})` }, 'aria-label': `${d.name}, class ${d.classId}, PR ${M.carRating(save, id)}` },
        h('span.vm-carchip__cls', null, d.classId),
        h('span.vm-carchip__name.vl-display.vl-1l', null, d.name),
        h('span.vm-carchip__pr', null, `PR ${fmtInt(M.carRating(save, id))}`));
        b.addEventListener('click', () => {
          if (id !== ctx.save().garage.current) ctx.update((x) => { const r = M.selectCar(x, id); return r.ok ? r.save : x; });
          state.dealerCar = state.tab === 'dealer' ? id : null;
          state.preview = null;
          state.paintPick = null;
          ctx.sound('select');
          render();
        });
        return b;
      }));
      const on = strip.querySelector('[aria-checked="true"]');
      if (on && on.scrollIntoView && strip.scrollWidth > strip.clientWidth) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    // the booth's slot row scrolls sideways: keep its position over a redraw and the chosen slot in view
    function revealSlot(keepX) {
      const slots = body.querySelector('.vm-slots');
      const on = slots && slots.querySelector('[aria-selected="true"]');
      if (!on || !root.isConnected) return;
      if (keepX !== undefined) slots.scrollLeft = keepX;
      const a = on.getBoundingClientRect();
      const b = slots.getBoundingClientRect();
      if (a.left < b.left + 8 || a.right > b.right - 8) slots.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
    }

    function render() {
      const save = ctx.save();
      root.dataset.tab = state.tab;
      fill(wallet, c.walletChip({ coins: save.wallet.coins }));
      if (!M.isUnlocked(save, 'garage')) {
        fill(strip);
        tabs.style.display = 'none';
        fill(body, lockedBody(ctx, 'garage', 'Upgrades, tuning and paint for your car live here.'));
      } else {
        tabs.style.display = '';
        tabs.setActive(state.tab);
        renderStrip(save);
        const keep = scroll.scrollTop;
        const slots0 = body.querySelector('.vm-slots');
        const keepX = slots0 ? slots0.scrollLeft : 0;
        fill(body, RENDER[state.tab](g));
        scroll.scrollTop = keep;
        revealSlot(keepX);
      }
      const view = stageView(M, save, state);
      const def = M.carDef(view.carId);
      stage.show(view, { name: def.name, classId: def.classId, pr: view.owned ? M.carRating(save, view.carId) : M.ratingFor(view.carId, 0), reveal: state.reveal });
      state.reveal = false;
    }
    render();
    return {
      el: root, refresh: render, backdrop: 'showroom',
      onEnter: () => {
        stageEl = stage.el;
        revealSlot();
        if (state.tab === 'upgrades' && state.upTrack === 'motor' && firstVisit()) {
          const offer = M.upgradeOffer(ctx.save(), ctx.save().garage.current, 'motor');
          if (offer && !offer.maxed && offer.affordable && ctx.tutorial) {
            g.set({ guide: 'motor' });
            ctx.tutorial.point('.vm-up__buy', { text: 'Motor first', id: GUIDE_MOTOR, place: 'below' });
            // the panel's final size is known only after the screen has entered: reveal again once it has settled
            g.revealGuide();
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => g.revealGuide());
            setTimeout(() => g.revealGuide(), 260);
          }
        }
      },
      onLeave: () => {
        dragBuffer.dx = 0; dragBuffer.dy = 0; dragBuffer.active = false;
        if (stageEl === stage.el) stageEl = null;
        // the hub shares the showroom: leave it on the car the player drives, in its saved look
        const sv = ctx.save();
        stage.restore(sv.garage.current, M.carLook(sv, sv.garage.current));
      },
    };
  }, { backdrop: 'showroom' });

  ui.registerHubTile({
    id: 'garage',
    // a dot when an upgrade for the current car is affordable (02 §12 "always something to spend on")
    badge: (save) => { try { return !!M.cheapestUpgrade(save, save.garage.current); } catch (e) { return false; } },
  });
}
