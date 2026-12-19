// Voltline UI — createUI({ meta, app }): owns every DOM menu screen, the screen router, sheets, toasts, the
// tutorial prompt layer and the settings store. The in-race HUD (src/ui/hud) and input are separate modules.
//
//   const ui = createUI({ meta, app });        meta = src/meta/index.js namespace, app = the interface below
//   ui.showTitle();                            boot
//   ui.showHud() / ui.showResults(payload) / ui.showMenus() / ui.pause()      called by the app around a race
//
// What the UI calls on `app` (only getSave is required; everything else is optional and checked before use):
//   getSave() -> save                          setSave(save) -> written save (store.write)      today() -> 'YYYY-MM-DD'
//   startEvent(spec) -> Promise<boolean>       spec = { kind: 'tutorial' } | { kind: 'career', eventId, carId } | ...
//   pauseRace() resumeRace() restartRace() quitRace()
//   setBackdrop(name, params)                  'attract' | 'showroom' | 'track' (what the 3D canvas shows behind)
//   getSettings() / setSettings(all)           or applySettings(all) when the UI keeps them in localStorage itself
//   qualityTier() -> 'low'|'med'|'high'        inputMode() -> 'touch'|'keys'      renderer.info      audio.ui / .stinger
// The full contract (router API, component set, tokens, results payload, registration points for other screens)
// is in docs/status/ui-shell.md.

import { h, clear, stagger } from './components/dom.js';
import * as fmt from './components/format.js';
import * as c from './components/widgets.js';
import { icon } from './components/icons.js';
import * as labels from './components/labels.js';
import { trackMap, trackOutline } from './components/trackMap.js';
import { logo } from './components/logo.js';
import { registerTitle } from './screens/title.js';
import { registerHome, registerDefaultHubTiles } from './screens/home.js';
import { registerCareer } from './screens/career.js';
import { registerEventCard } from './screens/eventCard.js';
import { registerResults } from './screens/results.js';
import { registerPause } from './screens/pause.js';
import { registerSettings } from './screens/settings.js';
import { createToasts } from './screens/toast.js';
import { createTutorial } from './screens/tutorial.js';
import { registerModeScreens } from './screens/modeScreens.js';   // UI engineer B: garage and every mode screen
import { createBackGuard, createTapGuard } from './nav.js';

/** localStorage key of the settings when the app does not store them itself. */
export const SETTINGS_KEY = 'voltline.settings';

/** Defaults of every setting the UI knows. Unknown keys from storage are kept. */
export const DEFAULT_SETTINGS = Object.freeze({
  master: 0.9, music: 0.7, sfx: 0.9,
  quality: 'auto',            // auto | low | med | high
  reduceMotion: false,
  reduceFlash: false,      // 03 §8.5: pulses become steady tints (HUD)
  highContrast: false,
  touchButtons: true,         // on-screen lane / boost buttons
  leftHanded: false,          // mirror the on-screen buttons
  haptics: true,
  showFps: false,
  sensitivity: 1,             // flick sensitivity of 01 §8: 0.75 | 1 | 1.5
  brakeCue: true,             // the HUD's brake cue (03 §8.5)
});

function loadSettings(app) {
  let stored = null;
  try {
    if (app.getSettings) stored = app.getSettings();
    else if (typeof localStorage !== 'undefined') stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
  } catch (e) { stored = null; }
  return { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? stored : {}) };
}

function todayKey() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Create the DOM UI.
 * @param {{meta:Object, app:Object, root?:HTMLElement}} o
 *   meta: the src/meta/index.js namespace (pure functions);
 *   app: the app interface (docs/status/ui-shell.md §App interface); root: where to mount (default document.body)
 * @returns {Object} the ui object (see docs/status/ui-shell.md §Router API)
 */
export function createUI({ meta, app, root = document.body }) {
  if (!meta || !app || typeof app.getSave !== 'function') throw new Error('createUI needs { meta, app } with app.getSave()');
  const screens = new Map();          // name -> { factory, opts }
  const hubTiles = new Map();         // id -> tile
  const resultsPanels = [];           // { id, order, fn }
  const listeners = new Map();        // event -> Set<fn>
  const stack = [];                   // [{ name, params, inst, el, scroll }]
  const sheets = [];                  // [{ name, params, inst, el, resolve }]
  let mode = 'menu';                  // menu | race | results
  let settings = loadSettings(app);
  let lastStart = null;

  // ---- DOM layers ----
  const el = h('div.vl-ui', { 'data-mode': 'menu' });
  const screenLayer = h('div.vl-layer.vl-layer--screen');
  const sheetLayer = h('div.vl-layer.vl-layer--sheet');
  const tutorialLayer = h('div.vl-layer.vl-layer--tutorial', { 'aria-live': 'polite' });
  const toastLayer = h('div.vl-layer.vl-layer--toast', { 'aria-live': 'polite' });
  const veil = h('div.vl-veil', { 'aria-hidden': 'true' }, h('div.vl-veil__spin'), h('div.vl-veil__text.vl-caption'));
  el.append(screenLayer, sheetLayer, tutorialLayer, toastLayer, veil);
  root.appendChild(el);

  const emit = (evt, data) => { for (const fn of listeners.get(evt) || []) { try { fn(data); } catch (e) { console.error(e); } } };

  /**
   * Play an interface sound (src/audio/uisfx.js names). Options reach the sound: { index } for results.row,
   * { dir, step } for rank.tick, { n } for coin and star, and so on.
   */
  function sound(name, opts) {
    try { if (app.audio && app.audio.ui) app.audio.ui(name, opts || {}); } catch (e) { /* audio is optional */ }
  }
  /** Play a reward stinger with its options ({ tier } medal / achievementTier, { day } streakDay, { n } starEarned). */
  function stinger(name, opts) {
    try { if (name && app.audio && app.audio.stinger) app.audio.stinger(name, opts || {}); } catch (e) { /* optional */ }
  }

  function applySettingsClasses() {
    const de = document.documentElement;
    de.classList.toggle('vl-reduce-motion', !!settings.reduceMotion);
    de.classList.toggle('vl-high-contrast', !!settings.highContrast);
    const tier = app.qualityTier ? app.qualityTier() : settings.quality;
    de.classList.toggle('vl-glass-blur', tier === 'high');
  }

  // ---- the ui object ----
  const ui = {
    el, meta, app, fmt, c, icon, labels, h, trackMap, trackOutline, logo,
    get mode() { return mode; },

    /** @returns {Object} the current save (from app.getSave()) */
    save() { return app.getSave(); },

    /**
     * Apply a pure save transform, persist it through the app and refresh the visible screens.
     * @param {(save:Object)=>Object} fn returns a new save (or the same object for "no change")
     * @returns {Object} the save after the write
     */
    update(fn) {
      const before = app.getSave();
      const next = fn(before);
      if (!next || next === before) return before;
      const written = app.setSave ? (app.setSave(next) || next) : next;
      emit('save', written);
      ui.refresh();
      return written;
    },

    /** @returns {string} today's day key (app.today() or the device's local date) */
    today() { return app.today ? app.today() : todayKey(); },

    /** @returns {Object} current settings */
    settings() { return { ...settings }; },

    /**
     * Change settings, persist them and apply the UI-side effects (reduce motion, contrast, blur).
     * @param {Object} patch
     * @returns {Object} the new settings
     */
    setSettings(patch) {
      settings = { ...settings, ...patch };
      try {
        if (app.setSettings) app.setSettings({ ...settings });
        else if (typeof localStorage !== 'undefined') localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      } catch (e) { /* storage full or blocked: settings still apply for this session */ }
      if (!app.setSettings && app.applySettings) app.applySettings({ ...settings });
      applySettingsClasses();
      emit('settings', { ...settings });
      return { ...settings };
    },

    sound, stinger,

    /**
     * Register (or replace) a screen.
     * @param {string} name
     * @param {(ctx:Object, params:Object)=>{el:HTMLElement, onEnter?:Function, onLeave?:Function,
     *   refresh?:Function, onBack?:()=>boolean, destroy?:Function}} factory
     * @param {{backdrop?:string|null, sheet?:boolean}} [opts] backdrop: passed to app.setBackdrop(name, params) each
     *   time the screen is shown ('attract' | 'showroom' | 'track' | your own; null or omitted = leave it as it is);
     *   sheet: open as a sheet by default when navigated to with go()
     * @returns {void}
     */
    registerScreen(name, factory, opts = {}) { screens.set(name, { factory, opts }); },

    /** @param {string} name @returns {boolean} */
    hasScreen(name) { return screens.has(name); },

    /**
     * Register (or replace, by id) a tile on the hub.
     * @param {{id:string, label:string, icon:string, screen?:string, params?:Object, feature?:string|null,
     *   order?:number, size?:'wide'|'normal', accent?:string, sub?:(save:Object, ui:Object)=>string|null,
     *   badge?:(save:Object, ui:Object)=>boolean|string, onOpen?:(ui:Object)=>void}} tile
     * @returns {void}
     */
    registerHubTile(tile) { hubTiles.set(tile.id, { order: 50, size: 'normal', feature: null, ...hubTiles.get(tile.id), ...tile }); },

    /** @returns {Object[]} hub tiles sorted by order */
    hubTiles() { return [...hubTiles.values()].sort((a, b) => a.order - b.order); },

    /**
     * Add a block to the results screen after the reward breakdown (ranked rating panel, ghost "send it back",
     * daily share...). fn returns an element or null when it does not apply to this payload.
     * @param {string} id
     * @param {(payload:Object, ui:Object)=>HTMLElement|null} fn
     * @param {{order?:number}} [opts]
     * @returns {void}
     */
    registerResultsPanel(id, fn, opts = {}) {
      const i = resultsPanels.findIndex((p) => p.id === id);
      if (i >= 0) resultsPanels.splice(i, 1);
      resultsPanels.push({ id, fn, order: opts.order ?? 50 });
      resultsPanels.sort((a, b) => a.order - b.order);
    },
    resultsPanels() { return resultsPanels.slice(); },

    /**
     * Navigate to a screen (push). Opens as a sheet if the screen was registered with { sheet: true }.
     * @param {string} name
     * @param {Object} [params]
     * @param {{replace?:boolean, root?:boolean, under?:string, asScreen?:boolean}} [opts] replace: swap the top entry;
     *   root: clear the stack first (under: with that screen beneath, so Back has somewhere to go);
     *   asScreen: open a sheet-registered screen as a full screen
     * @returns {void}
     */
    go(name, params = {}, opts = {}) {
      const reg = screens.get(name);
      if (reg && reg.opts.sheet && !opts.asScreen) { ui.openSheet(name, params); return; }
      closeAllSheets();
      const top = stack[stack.length - 1];
      if (top && top.el) { top.scroll = scrollOf(top.el); leave(top); }
      if (opts.root) {
        stack.length = 0;
        if (opts.under && opts.under !== name) stack.push({ name: opts.under, params: {}, inst: null, el: null, scroll: 0 });
      } else if (opts.replace && stack.length) stack.pop();
      // never two of the same screen in a row: the new one takes the old one's place
      if (stack.length && stack[stack.length - 1].name === name) stack.pop();
      stack.push({ name, params, inst: null, el: null, scroll: 0 });
      mount(stack[stack.length - 1], true);
      taps.mark();
      sound('nav');
    },

    /**
     * Back: close the top sheet, else let the screen handle it, else pop the stack.
     * @returns {boolean} true if something happened
     */
    back() {
      if (tutorial.blocking()) return true;
      if (sheets.length) {
        const top = sheets[sheets.length - 1];
        if (top.inst && top.inst.onBack && top.inst.onBack()) return true;
        ui.closeSheet();
        return true;
      }
      if (mode === 'race') { ui.pause(); return true; }
      const top = stack[stack.length - 1];
      if (top && top.inst && top.inst.onBack && top.inst.onBack()) return true;
      if (stack.length <= 1) return false;
      leave(stack.pop());
      tutorial.unpoint();
      mount(stack[stack.length - 1], false);
      taps.mark();
      sound('back');
      return true;
    },

    /** @returns {{name:string, params:Object}|null} top screen */
    current() {
      const top = stack[stack.length - 1];
      return top ? { name: top.name, params: top.params } : null;
    },

    /**
     * Open a registered screen as a sheet (bottom sheet in portrait, centred dialog elsewhere).
     * @param {string} name
     * @param {Object} [params]
     * @param {{silent?:boolean}} [opts] silent: no 'open' sound, for a caller that plays its own (pause, R2-UI-16)
     * @returns {Promise<*>} resolves with the value passed to closeSheet(value)
     */
    openSheet(name, params = {}, opts = {}) {
      return new Promise((resolve) => {
        const entry = { name, params, inst: null, el: null, resolve };
        sheets.push(entry);
        mountSheet(entry);
        if (!opts.silent) sound('open');
      });
    },

    /**
     * Close the top sheet.
     * @param {*} [value] resolves the openSheet promise
     * @param {{silent?:boolean}} [opts] silent: no 'close' sound, for a caller that plays its own (resume, R2-UI-16)
     * @returns {void}
     */
    closeSheet(value, opts = {}) {
      const top = sheets.pop();
      if (!top) return;
      if (top.inst && top.inst.onLeave) top.inst.onLeave();
      if (top.inst && top.inst.destroy) top.inst.destroy();
      top.el.remove();
      sheetLayer.classList.toggle('is-on', sheets.length > 0);
      syncInert();
      taps.mark();
      top.resolve(value);
      if (!opts.silent) sound('close');
    },

    /**
     * Confirmation dialog.
     * @param {{title:string, text?:string, ok?:string, cancel?:string, danger?:boolean}} o
     * @returns {Promise<boolean>}
     */
    confirm(o) { return ui.openSheet('_confirm', o).then((v) => v === true); },

    /**
     * Re-render the visible screen and sheets from the current save (after any outside save change).
     * @returns {void}
     */
    refresh() {
      const top = stack[stack.length - 1];
      if (top && top.inst) {
        if (top.inst.refresh) top.inst.refresh();
        else { top.scroll = scrollOf(top.el); leave(top); mount(top, false); }
      }
      for (const s of sheets) if (s.inst && s.inst.refresh) s.inst.refresh();
    },

    on(evt, fn) {
      if (!listeners.has(evt)) listeners.set(evt, new Set());
      listeners.get(evt).add(fn);
      return () => listeners.get(evt).delete(fn);
    },

    // ---- flow entry points (called by the app or by screens) ----

    /** Show the title screen (boot). @returns {void} */
    showTitle() { setMode('menu'); ui.go('title', {}, { root: true }); },

    /** Show the hub. @returns {void} */
    showHome() { setMode('menu'); ui.go('home', {}, { root: true }); },

    /**
     * A race is on screen: hide the menus, keep the screen stack for afterwards. Called by the app.
     * @returns {void}
     */
    showHud() {
      hideVeil(); closeAllSheets(); tutorial.unpoint();
      // a results screen from the previous run is stale once a new run starts
      while (stack.length && stack[stack.length - 1].name === 'results') leave(stack.pop());
      setMode('race');
    },

    /**
     * Back to the menus without results (after quit, or a failed start). Refreshes the top screen.
     * @returns {void}
     */
    showMenus() {
      hideVeil(); closeAllSheets(); tutorial.hide(); setMode('menu');
      const top = stack[stack.length - 1];
      if (!top) ui.go('home', {}, { root: true });
      else if (!top.inst) mount(top, false);
      else ui.refresh();
    },

    /**
     * Start something through the app with a loading veil. Remembered for Retry.
     * @param {Object} spec e.g. { kind:'career', eventId, carId } (see status note)
     * @returns {Promise<boolean>} false if the app refused or failed
     */
    async startEvent(spec) {
      lastStart = spec;
      showVeil('Loading');
      sound('select');
      try {
        const ok = await app.startEvent(spec);
        if (ok === false) { hideVeil(); return false; }
        return true;
      } catch (e) {
        console.error(e);
        hideVeil();
        toasts.push({ icon: 'info', accent: 'var(--vl-red)', title: 'Could not start', sub: String(e && e.message || e), coins: 0 });
        return false;
      }
    },
    lastStart() { return lastStart; },

    /** Start the shakedown tutorial. @returns {Promise<boolean>} */
    startTutorial() { return ui.startEvent({ kind: 'tutorial' }); },

    /**
     * The app's results hand-off: show the results sequence. See the status note for the payload shape.
     * @param {Object} payload { result, commit, field, event, spec, kind, ... }
     * @returns {void}
     */
    showResults(payload) {
      hideVeil(); closeAllSheets(); tutorial.hide(); setMode('results');
      ui.go('results', payload || {});
    },

    /**
     * Pause the race: tells the app, then opens the pause sheet. No-op outside a race.
     * @returns {void}
     */
    pause() {
      if (mode !== 'race' || sheets.some((s) => s.name === 'pause')) return;
      // FIX(review-app) R2-APP-01: false = nothing to pause (a scored race in its finish hold: the app shows its results)
      if (app.pauseRace && app.pauseRace() === false) return;
      // one sound per action: 'pause' is the sheet's sound, not 'pause' and 'open' together (R2-UI-16)
      sound('pause');
      ui.openSheet('pause', {}, { silent: true });
    },

    /**
     * Queue toasts for meta notifications (or ready-made toast objects).
     * @param {Object|Object[]} notes
     * @returns {void}
     */
    notify(notes) {
      for (const n of [].concat(notes || [])) {
        const t = n && n.title ? n : labels.describeNote(n, meta);
        if (t) toasts.push(t);
      }
    },

    /** Drain `save.ui.toasts` into toasts and clear them in the save. @returns {void} */
    flushSavedToasts() {
      const s = app.getSave();
      if (!s.ui || !s.ui.toasts || !s.ui.toasts.length) return;
      ui.notify(s.ui.toasts);
      ui.update((x) => meta.clearToasts(x));
    },

    showVeil, hideVeil,

    /** Remove the UI from the page. @returns {void} */
    destroy() {
      window.removeEventListener('keydown', onKey);
      backGuard.destroy();
      taps.destroy();
      closeAllSheets();
      while (stack.length) leave(stack.pop());
      toasts.destroy();
      tutorial.destroy();
      el.remove();
    },
  };

  function setMode(m) {
    if (mode === m) return;
    mode = m;
    el.dataset.mode = m;
    emit('mode', m);
  }

  function showVeil(text) {
    veil.querySelector('.vl-veil__text').textContent = text || '';
    veil.classList.add('is-on');
  }
  function hideVeil() { veil.classList.remove('is-on'); }

  function scrollOf(node) {
    const sc = node && node.querySelector('.vl-scroll');
    return sc ? sc.scrollTop : 0;
  }

  function ctxFor() {
    return ui;
  }

  function leave(entry) {
    if (!entry || !entry.inst) return;
    tutorial.unpoint();
    if (entry.inst.onLeave) entry.inst.onLeave();
    if (entry.inst.destroy) entry.inst.destroy();
    entry.el.remove();
    entry.inst = null;
    entry.el = null;
  }

  function build(name, params) {
    const reg = screens.get(name) || screens.get('_missing');
    const inst = reg.factory(ctxFor(), { ...params, _name: name });
    return { inst, reg };
  }

  function mount(entry, animate) {
    const { inst, reg } = build(entry.name, entry.params);
    entry.inst = inst;
    entry.el = h('div', { class: ['vl-screen', `vl-screen--${entry.name}`, animate ? 'is-entering' : ''], dataset: { screen: entry.name } }, inst.el);
    clear(screenLayer).appendChild(entry.el);
    if (animate) setTimeout(() => entry.el && entry.el.classList.remove('is-entering'), 600);
    if (entry.scroll) { const sc = entry.el.querySelector('.vl-scroll'); if (sc) sc.scrollTop = entry.scroll; }
    if (mode !== 'race') setMode(entry.name === 'results' ? 'results' : 'menu');
    const bd = inst.backdrop !== undefined ? inst.backdrop : reg.opts.backdrop;
    if (bd !== undefined && bd !== null && app.setBackdrop) { try { app.setBackdrop(bd, entry.params); } catch (e) { console.error(e); } }
    if (inst.onEnter) inst.onEnter();
    emit('screen', { name: entry.name, params: entry.params });
    focusFirst(entry.el);
  }

  function mountSheet(entry) {
    const { inst } = build(entry.name, entry.params);
    entry.inst = inst;
    const scrim = h('div.vl-sheet__scrim', { onclick: () => { if (sheets[sheets.length - 1] === entry && !inst.modal) ui.back(); } });
    const box = h('div', { class: ['vl-sheet', `vl-sheet--${entry.name}`], role: 'dialog', 'aria-modal': 'true' }, inst.el);
    entry.el = h('div.vl-sheet__wrap', null, scrim, box);
    sheetLayer.appendChild(entry.el);
    sheetLayer.classList.add('is-on');
    syncInert();
    taps.mark();
    if (inst.onEnter) inst.onEnter();
    focusFirst(box);
  }

  function closeAllSheets() { while (sheets.length) ui.closeSheet(); }

  // While a sheet is open the screen under it (and any sheet under the top one) is inert: no Tab stops, no taps.
  function syncInert() {
    screenLayer.inert = sheets.length > 0;
    sheets.forEach((s, i) => { if (s.el) s.el.inert = i < sheets.length - 1; });
  }

  function focusFirst(node) {
    // Keyboard users land on the first control; touch users never see focus rings (:focus-visible).
    const f = node.querySelector('[data-autofocus]') || null;
    if (f) f.focus({ preventScroll: true });
  }

  function onKey(e) {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      if (ui.back()) e.preventDefault();
    }
  }
  window.addEventListener('keydown', onKey);

  // A burst of taps must not fall through onto a screen or sheet that has just appeared (R1-UI-19).
  const taps = createTapGuard(el);
  // The system Back button walks the router instead of leaving the app (R1-UI-01): close the top sheet, go back a
  // screen, pause a live race (the ranked or versus variant: never a forfeit); at the hub or title it does nothing.
  const backGuard = createBackGuard({
    win: window,
    onBack: () => { if (!veil.classList.contains('is-on')) ui.back(); },
  });

  // ---- built-in screens ----
  screens.set('_missing', {
    opts: {},
    factory: (ui2, params) => ({
      el: h('div.vl-page', null,
        c.topBar({ title: params._name || 'Screen', onBack: () => ui2.back() }),
        h('div.vl-scroll', null, h('div.vl-wrap', null,
          c.emptyState({ icon: 'wrench', title: 'Not built yet', text: `The "${params._name}" screen is not registered in this build.` })))),
    }),
  });
  screens.set('_confirm', {
    opts: {},
    factory: (ui2, p) => ({
      modal: false,
      el: h('div.vl-dialog', null,
        h('h2.vl-display.vl-d-m.vl-slant', null, p.title || 'Are you sure?'),
        p.text ? h('p.vl-body-m.vl-t2', null, p.text) : null,
        h('div.vl-dialog__actions', null,
          // a destructive dialog puts the keyboard focus on the way out, so a stray Enter cannot confirm it
          c.button({ label: p.cancel || 'Cancel', kind: 'secondary', onClick: () => ui2.closeSheet(false), attrs: p.danger ? { 'data-autofocus': '' } : {} }),
          c.button({ label: p.ok || 'OK', kind: p.danger ? 'danger' : 'primary', onClick: () => ui2.closeSheet(true), attrs: p.danger ? {} : { 'data-autofocus': '' } }))),
    }),
  });

  const toasts = createToasts(ui, toastLayer);
  const tutorial = createTutorial(ui, tutorialLayer);
  ui.toasts = toasts;
  ui.tutorial = tutorial;
  ui.taps = taps;               // the tap guard (R1-UI-19), for tools: ui.taps.fresh()
  ui.stagger = stagger;

  registerTitle(ui);
  registerHome(ui);
  registerDefaultHubTiles(ui);
  registerCareer(ui);
  registerEventCard(ui);
  registerResults(ui);
  registerPause(ui);
  registerSettings(ui);
  registerModeScreens(ui);   // UI engineer B (registration line; see docs/status/ui-garage.md)

  applySettingsClasses();
  if (typeof matchMedia === 'function') {
    const mq = matchMedia('(orientation: landscape) and (max-height: 540px)');
    const upd = () => document.documentElement.classList.toggle('vl-landscape-short', mq.matches);
    upd();
    if (mq.addEventListener) mq.addEventListener('change', upd);
  }
  return ui;
}
