// Voltline HUD — createHud(root) → { show(config), update(cur, events, extra), hide() } (SPEC §5).
//
// The root element is the play surface: it covers the canvas, it is the throttle surface for src/ui/input.js,
// and it holds one view per human (one, or two in Versus: 01 §8.4 / 03 §7.4, the top half rotated 180° in
// portrait). All logic is in the pure modules next to this file (gaps, cues, banners, timing); the views only
// copy numbers to the DOM. Styles: styles/hud.css.
//
//   const hud = createHud(document.getElementById('hud'));
//   hud.show({ race, cars: [{ id, name, color }], medals, pb, input, onPause });
//   each rendered frame:  hud.update(race.snapshot(), eventsSinceLastFrame, { ghost: { delta }, chip });
//   hud.hide();

import { makeStats } from '../../core/index.js';
import { layoutFor, playerAtSeam } from '../input.js';
import { el, icon, bind, text, domStats } from './dom.js';
import * as gaps from './gaps.js';
import { fallbackName, shortName } from './format.js';
import { createView } from './view.js';
import { ICONS } from './widgets.js';

/** Hold time of the versus pause button on the divider (01 §8.4), ms. */
export const PAUSE_HOLD_MS = 300;
/** A rear-end hit at this closing speed (m/s) or more buzzes (R1-UI-17); scrapes and pushes do not. */
export const BUZZ_BUMP_MS = 1.5;

const AI_COLORS = ['#2DE2FF', '#FFAA1F', '#9B6CFF', '#3DFF9A', '#FF6A3D', '#8FB8FF', '#CBD5E6', '#FF3DAE'];
const HUMAN_COLORS = ['#D9FF3A', '#FF3DAE'];
const SAFE = {
  t: 'var(--safe-t, env(safe-area-inset-top, 0px))',
  r: 'var(--safe-r, env(safe-area-inset-right, 0px))',
  b: 'var(--safe-b, env(safe-area-inset-bottom, 0px))',
  l: 'var(--safe-l, env(safe-area-inset-left, 0px))',
};

function isHuman(driver) {
  return String(driver || '').indexOf('human') === 0;
}

/**
 * Create the race HUD inside `root`.
 * @param {HTMLElement} root an element that covers the race canvas; it gets the class `vl-hud`
 * @returns {{
 *   show: (config: object) => void, update: (cur: object, events?: object[], extra?: object) => void, hide: () => void,
 *   banner: (o: { text: string, sub?: string, tone?: string, duration?: number, note?: boolean }, player?: number) => void,
 *   layout: () => object, brakePoint: (car: object, player?: number) => number, resize: () => void, destroy: () => void,
 *   stats: { frames: number, writes: number, lastWrites: number, maxWrites: number }, root: HTMLElement,
 * }}
 */
export function createHud(root) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  root.classList.add('vl-hud');
  root.hidden = true;
  const stats = { frames: 0, writes: 0, lastWrites: 0, maxWrites: 0 };
  let cfg = null;
  let views = [];
  let humans = [];
  let humanIds = [];       // car ids of the human cars (a demo race focuses an AI car, which never buzzes)
  let tracker = null;
  let layout = layoutFor(1, 1, 1);
  let bar = null;
  let observer = null;
  let visible = false;
  let seriesKey = '';
  let holdTimer = 0;

  function carTable(config) {
    const race = config.race || null;
    const rc = race ? race.config.cars : [];
    const ids = race ? race.carIds : (config.cars || []).map((c) => c.id);
    const info = new Map();
    for (const c of config.cars || []) info.set(c.id, c);
    const out = [];
    let h = 0;
    let a = 0;
    const driverOf = (i) => {
      const more = info.get(ids[i]) || {};
      return more.driver || (rc[i] ? rc[i].driver : (race ? 'traffic' : 'ai')) || 'traffic';
    };
    let humanCount = 0;
    for (let i = 0; i < ids.length; i++) if (isHuman(driverOf(i))) humanCount++;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const base = rc[i] || null;
      const more = info.get(id) || {};
      const driver = driverOf(i);
      const human = isHuman(driver);
      const traffic = !base && !!race;
      const name = more.name || (human && humanCount > 1 ? `P${h + 1}` : fallbackName({ id, driver: traffic ? 'traffic' : driver }, human ? h : -1));
      out.push({
        id, index: i, driver, human, traffic,
        name: shortName(name, 10),
        color: more.color || more.glow || (human ? HUMAN_COLORS[h % 2] : AI_COLORS[a % AI_COLORS.length]),
        rival: !!more.rival,
      });
      if (human) h++; else a++;
    }
    return out;
  }

  function applyLayout() {
    if (!cfg) return;
    const r = root.getBoundingClientRect();
    const w = r.width || 1;
    const h = r.height || 1;
    layout = layoutFor(w, h, views.length);
    const dpr = win.devicePixelRatio || 1;
    root.setAttribute('data-split', layout.split || 'none');
    for (let i = 0; i < views.length; i++) {
      const v = layout.views[i];
      const s = views[i].el.style;
      s.left = `${v.x}px`;
      s.top = `${v.y}px`;
      s.width = `${v.w}px`;
      s.height = `${v.h}px`;
      s.transform = v.rotate180 ? 'rotate(180deg)' : '';
      const half = `${layout.bar ? layout.bar.h / 2 : 0}px`;
      const halfW = `${layout.bar ? layout.bar.w / 2 : 0}px`;
      let st = SAFE.t;
      let sr = SAFE.r;
      let sb = SAFE.b;
      let sl = SAFE.l;
      if (layout.split === 'portrait') {
        st = half;                                 // both halves have the divider at their own top
        if (i === 1) {
          sb = SAFE.t;
          sl = SAFE.r;
          sr = SAFE.l;
        }
      } else if (layout.split === 'landscape') {
        if (i === 0) sr = halfW; else sl = halfW;
      }
      s.setProperty('--st', st);
      s.setProperty('--sr', sr);
      s.setProperty('--sb', sb);
      s.setProperty('--sl', sl);
      views[i].resize(v.w, v.h, dpr);
    }
    if (bar) {
      const b = layout.bar;
      bar.el.hidden = !b;
      if (b) {
        const s = bar.el.style;
        s.left = `${b.x}px`;
        s.top = `${b.y}px`;
        s.width = `${b.w}px`;
        s.height = `${b.h}px`;
      }
    }
    if (cfg.input && cfg.input.setLayout) cfg.input.setLayout(layout);
  }

  function buildBar() {
    const aEl = el(doc, 'span.vl-hud__score.vl-hud__score--p1');
    const bEl = el(doc, 'span.vl-hud__score.vl-hud__score--p2');
    const pause = el(doc, 'button.vl-hud__barpause', { type: 'button', 'aria-label': 'Pause (hold)', 'data-vl-skip': true },
      icon(doc, ICONS.pause));
    const node = el(doc, 'div.vl-hud__bar', { 'data-vl-skip': true }, aEl, pause, bEl);
    const hPause = bind(pause);
    const cancel = () => {
      if (holdTimer) win.clearTimeout(holdTimer);
      holdTimer = 0;
      hPause.cls('is-holding', false);
    };
    pause.addEventListener('pointerdown', (e) => {
      if (e.cancelable) e.preventDefault();
      cancel();
      hPause.cls('is-holding', true);
      // the pause sheet faces whoever holds the button: the side of the seam the finger is on (R1-UI-06)
      const r = root.getBoundingClientRect();
      const who = playerAtSeam(layout, Number(e.clientX) - (r.left || 0), Number(e.clientY) - (r.top || 0));
      holdTimer = win.setTimeout(() => {
        cancel();
        if (cfg && cfg.onPause) cfg.onPause(who);
      }, PAUSE_HOLD_MS);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) pause.addEventListener(type, cancel);
    return { el: node, a: text(doc, aEl, ''), b: text(doc, bEl, '') };
  }

  function setSeries(series) {
    if (!bar || !series) return;
    const key = `${series[0]}:${series[1]}`;
    if (key === seriesKey) return;
    seriesKey = key;
    bar.a.set(`${series[0]} : ${series[1]}`);
    bar.b.set(`${series[1]} : ${series[0]}`);
  }

  function teardown() {
    if (observer) observer.disconnect();
    observer = null;
    if (holdTimer) win.clearTimeout(holdTimer);
    holdTimer = 0;
    if (cfg && cfg.input && cfg.input.unmountButtons) cfg.input.unmountButtons();
    for (const v of views) v.destroy();
    views = [];
    if (bar) bar.el.remove();
    bar = null;
    seriesKey = '';
    cfg = null;
    tracker = null;
  }

  /**
   * Build the HUD for a race and show it.
   * @param {{
   *   race?: object, track?: object, mode?: string, cars?: object[], players?: (number|string)[], focus?: number|string,
   *   medals?: object, pb?: number, ghostLabel?: string, chip?: object, series?: number[], input?: object,
   *   onPause?: () => void,
   *   settings?: { touchButtons?: boolean, leftHanded?: boolean, reduceFlash?: boolean, highContrast?: boolean, brakeCue?: boolean },
   *   versusHud?: 'far'|'near',
   * }} config
   *   race: the object from createRace (gives track, mode, car ids, drivers and CarStats); without it pass
   *     `track`, `mode` and `cars: [{ id, driver }]`;
   *   cars: display data by car id, any of `{ id, name, color, rival }` (names default to the driver tag);
   *   players: car ids or indices of the humans on this device, in player order (default: every car whose
   *     driver starts with "human"; with none, `focus` or car 0 is shown, for all-AI demo races);
   *   medals: Time Attack thresholds `{ bronze, silver, gold, volt }` in seconds; pb: stored best lap;
   *   chip: `{ label, value, tone }` for the ranked / daily chip (also settable per frame through `extra.chip`);
   *   series: versus score `[p1, p2]` for the divider; input: the createInput() object (the HUD then gives it
   *     the layout and mounts the on-screen buttons when `settings.touchButtons` is on);
   *   versusHud: which edge of each half carries the versus HUD, 'far' (next to the divider, default) or 'near'
   * @returns {void}
   */
  function show(config) {
    teardown();
    cfg = config || {};
    const race = cfg.race || null;
    const track = cfg.track || (race ? race.track : null);
    if (!track) throw new Error('hud.show needs { race } or { track, mode, cars }');
    const mode = cfg.mode || (race ? race.mode : 'RACE');
    const cars = carTable(cfg);
    const indexOf = (id) => {
      for (let i = 0; i < cars.length; i++) if (cars[i].id === id) return i;
      return -1;
    };
    humans = [];
    if (cfg.players && cfg.players.length) {
      for (const p of cfg.players) {
        const i = typeof p === 'number' ? p : indexOf(p);
        if (i >= 0 && humans.length < 2) humans.push(i);
      }
    } else {
      for (const c of cars) if (c.human && humans.length < 2) humans.push(c.index);
    }
    if (humans.length === 0) {
      const f = typeof cfg.focus === 'number' ? cfg.focus : indexOf(cfg.focus);
      humans.push(f >= 0 ? f : 0);
    }
    // only real human cars buzz (a demo race focuses an AI car)
    humanIds = humans.filter((i) => cars[i] && cars[i].human).map((i) => cars[i].id);
    const field = cars.filter((c) => !c.traffic).length;
    const names = cars.map((c) => c.name);
    const colors = cars.map((c) => c.color);
    let rival = -1;
    if (mode === 'DUEL') {
      rival = cars.findIndex((c) => c.rival);
      if (rival < 0) rival = cars.findIndex((c) => !c.human && !c.traffic);
    }
    tracker = gaps.create();
    const settings = cfg.settings || {};
    root.classList.toggle('vl-hud--steady', !!settings.reduceFlash);
    root.classList.toggle('vl-hud--contrast', !!settings.highContrast);
    root.setAttribute('data-mode', mode);
    const compact = humans.length > 1;
    for (let k = 0; k < humans.length; k++) {
      const ci = humans[k];
      const view = createView(doc, {
        track, mode, me: ci, other: compact ? humans[1 - k] : -1, compact, names, colors,
        stats: race && race.stats ? race.stats[ci] : makeStats({}),
        medals: cfg.medals || null, pb: cfg.pb || 0, gaps: tracker, field, lanes: track.lanes,
        reduceFlash: !!settings.reduceFlash, brakeCue: settings.brakeCue !== false, onPause: () => { if (cfg && cfg.onPause) cfg.onPause(); },
        indexOf, ghostLabel: cfg.ghostLabel, rival,
      });
      view.el.setAttribute('data-player', String(k + 1));
      if (compact) view.el.setAttribute('data-vs', cfg.versusHud === 'near' ? 'near' : 'far');
      if (settings.leftHanded) view.el.classList.add('vh--lefty');
      if (settings.touchButtons && cfg.input) view.el.classList.add('vh--btns');
      root.appendChild(view.el);
      views.push(view);
      if (cfg.chip) view.setChip(cfg.chip);
    }
    if (compact) {
      bar = buildBar();
      root.appendChild(bar.el);
      setSeries(cfg.series || [0, 0]);
    }
    if (cfg.input) {
      if (cfg.input.setOptions) cfg.input.setOptions({ players: humans.length, buttons: !!settings.touchButtons, leftHanded: !!settings.leftHanded });
      if (cfg.input.mountButtons) {
        for (let k = 0; k < views.length; k++) cfg.input.mountButtons(k, views[k].buttonHost, { spread: compact });
      }
    }
    root.hidden = false;
    visible = true;
    applyLayout();
    if (win.ResizeObserver) {
      observer = new win.ResizeObserver(() => applyLayout());
      observer.observe(root);
    }
    stats.frames = 0;
    stats.writes = 0;
    stats.maxWrites = 0;
  }

  /**
   * Copy one frame to the HUD. Call once per rendered frame.
   * @param {object} cur the current snapshot (race.snapshot())
   * @param {object[]} [events] every event drained since the previous call
   * @param {{ ghost?: { delta?: number|null, label?: string, cars?: { s: number, d?: number }[] }, chip?: object|null,
   *   series?: number[] }} [extra]
   *   ghost.delta: seconds against the ghost at the player's station (03 §4.4; negative = ahead), shown instead
   *   of the delta against the session's best lap; ghost.cars: ghost positions for the minimap;
   *   chip: replaces the ranked / daily chip (null hides it); series: versus score
   * @returns {void}
   */
  function update(cur, events, extra) {
    if (!visible || !cfg || !cur) return;
    const before = domStats.writes;
    const ev = events || [];
    tracker.update(cur);
    if (cfg.input && cfg.input.setRaceState) cfg.input.setRaceState(cur.state);
    if (extra && extra.series) setSeries(extra.series);
    for (let i = 0; i < views.length; i++) views[i].render(cur, ev, extra || null);
    if (cfg.input && cfg.input.pulse && ev.length) buzzFor(ev);
    const n = domStats.writes - before;
    stats.frames++;
    stats.writes += n;
    stats.lastWrites = n;
    if (n > stats.maxWrites) stats.maxWrites = n;
  }

  // A short vibration for the player's own deslot, hard bump or boost (R1-UI-17); the input module checks the
  // haptics setting and support. No allocation: a plain loop over the frame's events.
  function buzzFor(ev) {
    let kind = '';
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      if (e.type === 'deslot' && isMineId(e.car)) { kind = 'deslot'; break; }
      if (e.type === 'boostFire' && isMineId(e.car)) kind = 'boost';
      else if (e.type === 'bump' && e.kind === 'bump' && !kind && (e.closing || 0) >= BUZZ_BUMP_MS && (isMineId(e.rear) || isMineId(e.front))) kind = 'bump';
    }
    if (kind) cfg.input.pulse(kind);
  }
  function isMineId(id) {
    for (let k = 0; k < humanIds.length; k++) if (humanIds[k] === id) return true;
    return false;
  }

  function hide() {
    visible = false;
    root.hidden = true;
    teardown();
  }

  return {
    show,
    update,
    hide,
    banner(o, player) {
      if (typeof player === 'number') {
        if (views[player]) views[player].banner(o);
      } else {
        for (const v of views) v.banner(o);
      }
    },
    /**
     * The layout in use: `{ split, line, views: [{ x, y, w, h, rotate180, car }], bar }` in CSS px relative to
     * the root. The renderer's `views[i].rect` and the input router use the same rectangles.
     * @returns {object}
     */
    layout() {
      return {
        split: layout.split, line: layout.line, bar: layout.bar,
        views: layout.views.map((v, i) => ({ ...v, car: humans[i] })),
      };
    },
    /**
     * Station where the player's car, at its present speed, meets its braking curve (for the renderer's
     * diegetic brake marker, `renderer.setBrakeMarker({ s, d: car.d })`); −1 if none within 400 m.
     * @param {object} car snapshot car of that player
     * @param {number} [player]
     * @returns {number}
     */
    brakePoint(car, player = 0) {
      return views[player] ? views[player].cue.brakePoint(car) : -1;
    },
    resize: applyLayout,
    destroy() {
      teardown();
      root.classList.remove('vl-hud');
    },
    stats,
    root,
  };
}
