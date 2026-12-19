// Voltline — player input (01-gameplay.md §8): one CarInput per human car per sim tick.
//
// Three layers:
//   createGesture()   pure recogniser for ONE player: pointer samples in, { throttle, lane, boost } out (§8.1, §8.2)
//   createKeyboard()  pure key map and key state for one or two players (§8.3)
//   createInput()     DOM binding: pointer events on the play surface, split-screen ownership (§8.4), keyboard
//                     listeners and the optional on-screen lane / boost buttons
// The first two take explicit timestamps in milliseconds and touch no DOM, so they run under `node --test`.
//
// Usage (the session, once per sim tick and per human):  inputs[carIndex] = input.sample(player);
// The object returned by sample() is reused; `lane` and `boost` are edge events that are non-zero for exactly
// one call. A second flick that arrives before the next tick is queued and delivered on the tick after.

import {
  FLICK_LANE_PX, FLICK_BOOST_PX, FLICK_WINDOW_MS, FLICK_DOMINANCE, FLICK_REFRACTORY_MS, FLICK_REFRACTORY_BOOST_MS,
  FLICK_GESTURE_ONLY_MS, FLICK_HOLD_PX, FLICK_HOLD_MS,
} from '../core/index.js';

/** Pointer-downs closer than this to the split divider are ignored (01 §8.4), CSS px. */
export const DIVIDER_DEAD_PX = 8;
/** Thickness of the versus divider bar (03 §7.4), CSS px. It overlays the seam, half on each side. */
export const DIVIDER_BAR_PX = 40;
/** Hold time of the R key before a restart is requested (01 §8.3), ms. */
export const RESTART_HOLD_MS = 600;
/** The sensitivity settings of 01 §8: measured flick distances are multiplied by this before the thresholds. */
export const SENSITIVITIES = Object.freeze([0.75, 1.0, 1.5]);

const RING = 64;          // stored samples per pointer (180 ms at 240 Hz is 43)
const QUEUE_MAX = 4;      // lane / boost edge events waiting for a tick

function makePointer(id, x, y, t, secondary) {
  const p = {
    id, downT: t, secondary,
    gestureOnly: false,                 // a primary pointer that flicked within 150 ms of going down
    ax: x, ay: y, at: t,                // flick anchor
    lockUntil: -Infinity,               // no flick accepted before this time
    stillX: x, stillY: y, stillT: t,    // reference of the "moved less than 6 px for 100 ms" test
    x, y,
    n: 0, head: 0,
    xs: new Float64Array(RING), ys: new Float64Array(RING), ts: new Float64Array(RING),
  };
  storeSample(p, x, y, t);
  return p;
}

function storeSample(p, x, y, t) {
  p.xs[p.head] = x;
  p.ys[p.head] = y;
  p.ts[p.head] = t;
  p.head = (p.head + 1) % RING;
  if (p.n < RING) p.n++;
}

// Only the last 180 ms of motion counts: an anchor older than that is replaced by the stored sample closest
// to 180 ms ago (ties go to the older sample).
function reanchor(p, t) {
  if (t - p.at <= FLICK_WINDOW_MS) return;
  const want = t - FLICK_WINDOW_MS;
  let best = -1;
  let bestErr = Infinity;
  for (let k = 0; k < p.n; k++) {
    const i = (p.head - 1 - k + RING) % RING;
    const err = Math.abs(p.ts[i] - want);
    if (err <= bestErr) {
      bestErr = err;
      best = i;
    } else if (p.ts[i] < want) {
      break;                            // samples only get older from here
    }
  }
  if (best >= 0) {
    p.ax = p.xs[best];
    p.ay = p.ys[best];
    p.at = p.ts[best];
  }
}

/**
 * Gesture recogniser for one player (01 §8.1). Coordinates are CSS pixels in the player's own frame (the DOM
 * layer rotates the vectors of the upside-down half before calling); times are milliseconds on any monotonic
 * clock, the same clock for every call.
 * @param {{ sensitivity?: number }} [opts] sensitivity 0.75 | 1 | 1.5 (01 §8): flick distances are multiplied by it
 * @returns {{
 *   down: (id: number, x: number, y: number, t: number) => void,
 *   move: (id: number, x: number, y: number, t: number) => void,
 *   up: (id: number, x: number, y: number, t: number) => void,
 *   cancel: (id: number) => void,
 *   press: (kind: 'left'|'right'|'boost') => void,
 *   setKeyThrottle: (on: boolean) => void,
 *   setBoostEnabled: (on: boolean) => void,
 *   setSensitivity: (k: number) => void,
 *   sample: (t: number) => { throttle: boolean, lane: number, boost: boolean },
 *   reset: () => void,
 *   counts: { lane: number, boost: number, flicks: number },
 *   debug: () => object,
 * }}
 */
export function createGesture(opts = {}) {
  let sens = opts.sensitivity > 0 ? opts.sensitivity : 1;
  let boostEnabled = true;
  let keyThrottle = false;
  let primary = null;
  const pointers = new Map();
  const laneQueue = [];
  let boostQueue = 0;
  const out = { throttle: false, lane: 0, boost: false };
  const counts = { lane: 0, boost: 0, flicks: 0 };

  function queueLane(dir) {
    counts.lane++;
    if (laneQueue.length < QUEUE_MAX) laneQueue.push(dir);
  }

  function queueBoost() {
    if (!boostEnabled) return;          // boost flicks are ignored until GO (01 §8.1)
    counts.boost++;
    if (boostQueue < QUEUE_MAX) boostQueue++;
  }

  // A gesture-only primary counts as a hold again once it has moved less than 6 px for 100 ms.
  function settle(t) {
    const p = primary;
    if (p && p.gestureOnly && t - p.stillT >= FLICK_HOLD_MS) p.gestureOnly = false;
  }

  function feed(p, x, y, t) {
    p.x = x;
    p.y = y;
    if (p.gestureOnly) {
      const sx = x - p.stillX;
      const sy = y - p.stillY;
      if (sx * sx + sy * sy >= FLICK_HOLD_PX * FLICK_HOLD_PX) {
        p.stillX = x;
        p.stillY = y;
        p.stillT = t;
      }
    }
    reanchor(p, t);
    let kind = 0;
    if (t >= p.lockUntil) {
      const dx = (x - p.ax) * sens;
      const dy = (y - p.ay) * sens;
      const adx = dx < 0 ? -dx : dx;
      const ady = dy < 0 ? -dy : dy;
      if (adx >= FLICK_LANE_PX && adx >= FLICK_DOMINANCE * ady) kind = dx > 0 ? 1 : -1;
      else if (dy <= -FLICK_BOOST_PX && ady >= FLICK_DOMINANCE * adx) kind = 2;
    }
    if (kind === 0) {
      storeSample(p, x, y, t);
      return;
    }
    counts.flicks++;
    if (kind === 2) queueBoost(); else queueLane(kind);
    // The anchor moves to this sample; nothing older may be used again.
    p.n = 0;
    p.head = 0;
    storeSample(p, x, y, t);
    p.ax = x;
    p.ay = y;
    p.at = t;
    p.lockUntil = t + (kind === 2 ? FLICK_REFRACTORY_BOOST_MS : FLICK_REFRACTORY_MS);
    // Flick from a lifted thumb: recognised within 150 ms of the pointer going down, the pointer stops being
    // the throttle until it rests. Later flicks ("while holding") do not touch the throttle.
    if (!p.secondary && !p.gestureOnly && t - p.downT <= FLICK_GESTURE_ONLY_MS) {
      p.gestureOnly = true;
      p.stillX = x;
      p.stillY = y;
      p.stillT = t;
    }
  }

  return {
    down(id, x, y, t) {
      if (pointers.has(id)) pointers.delete(id);
      // The first pointer down is the primary (the throttle). Any pointer that goes down while a primary is
      // down is gesture-only for its whole life, even if the primary lifts later.
      const p = makePointer(id, x, y, t, primary !== null);
      pointers.set(id, p);
      if (primary === null) primary = p;
    },
    move(id, x, y, t) {
      const p = pointers.get(id);
      if (!p) return;
      feed(p, x, y, t);
      settle(t);
    },
    up(id, x, y, t) {
      const p = pointers.get(id);
      if (!p) return;
      if (x !== p.x || y !== p.y) feed(p, x, y, t);
      pointers.delete(id);
      if (primary === p) primary = null;
    },
    cancel(id) {
      const p = pointers.get(id);
      if (!p) return;
      pointers.delete(id);
      if (primary === p) primary = null;
    },
    press(kind) {
      if (kind === 'left') queueLane(-1);
      else if (kind === 'right') queueLane(1);
      else if (kind === 'boost') queueBoost();
    },
    setKeyThrottle(on) { keyThrottle = !!on; },
    setBoostEnabled(on) {
      boostEnabled = !!on;
      if (!boostEnabled) boostQueue = 0;
    },
    setSensitivity(k) { if (k > 0) sens = k; },
    sample(t) {
      settle(t);
      out.throttle = keyThrottle || (primary !== null && !primary.gestureOnly);
      out.lane = laneQueue.length > 0 ? laneQueue.shift() : 0;
      out.boost = boostQueue > 0;
      if (boostQueue > 0) boostQueue--;
      return out;
    },
    reset() {
      pointers.clear();
      primary = null;
      laneQueue.length = 0;
      boostQueue = 0;
      keyThrottle = false;
    },
    counts,
    debug() {
      return {
        pointers: pointers.size, primary: primary ? primary.id : null,
        gestureOnly: primary ? primary.gestureOnly : false, laneQueue: laneQueue.slice(), boostQueue, keyThrottle,
      };
    },
  };
}

const KEYS_SINGLE = Object.freeze({
  Space: 'throttle', ArrowUp: 'throttle', KeyW: 'throttle',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'boost', ShiftRight: 'boost', KeyX: 'boost',
  Escape: 'pause', KeyP: 'pause', KeyR: 'restart',
});
const KEYS_VERSUS = Object.freeze({
  KeyW: [0, 'throttle'], KeyA: [0, 'left'], KeyD: [0, 'right'], KeyS: [0, 'boost'], ShiftLeft: [0, 'boost'],
  ArrowUp: [1, 'throttle'], ArrowLeft: [1, 'left'], ArrowRight: [1, 'right'], ArrowDown: [1, 'boost'],
  ShiftRight: [1, 'boost'],
  Escape: [-1, 'pause'],
});

/**
 * The key table of 01 §8.3.
 * @param {string} code KeyboardEvent.code
 * @param {number} players 1 or 2
 * @returns {{ player: number, action: 'throttle'|'left'|'right'|'boost'|'pause'|'restart' }|null}
 *   player −1 for actions that belong to nobody (pause)
 */
export function keyAction(code, players) {
  if (players >= 2) {
    const v = KEYS_VERSUS[code];
    return v ? { player: v[0], action: v[1] } : null;
  }
  const a = KEYS_SINGLE[code];
  if (!a) return null;
  return { player: a === 'pause' || a === 'restart' ? -1 : 0, action: a };
}

/**
 * Keyboard state for one or two players (01 §8.3): throttle is a level (any of the player's throttle keys
 * held), lane and boost fire on keydown only, auto-repeat is ignored, R held for 0.6 s asks for a restart.
 * @param {{ gestures: object[], players?: number, onPause?: () => void, onRestart?: () => void }} o
 *   gestures: one createGesture() per player; they receive the edge events and the throttle level
 * @returns {{ keydown: (code: string, repeat: boolean, t: number) => boolean, keyup: (code: string, t: number) => boolean,
 *   poll: (t: number) => void, releaseAll: () => void, setPlayers: (n: number) => void, used: () => boolean }}
 *   keydown / keyup return true when the key belongs to the game (the DOM layer then prevents the default)
 */
export function createKeyboard(o) {
  const gestures = o.gestures;
  let players = o.players >= 2 ? 2 : 1;
  const held = [new Set(), new Set()];
  let restartAt = -1;
  let restartFired = false;
  let used = false;

  function releaseAll() {
    for (let p = 0; p < held.length; p++) {
      held[p].clear();
      if (gestures[p]) gestures[p].setKeyThrottle(false);
    }
    restartAt = -1;
    restartFired = false;
  }

  function poll(t) {
    if (restartAt >= 0 && !restartFired && t - restartAt >= RESTART_HOLD_MS) {
      restartFired = true;
      if (o.onRestart) o.onRestart();
    }
  }

  return {
    keydown(code, repeat, t) {
      const a = keyAction(code, players);
      if (!a) return false;
      if (repeat) return true;
      used = true;
      if (a.action === 'pause') {
        if (o.onPause) o.onPause();
        return true;
      }
      if (a.action === 'restart') {
        if (restartAt < 0) {
          restartAt = t;
          restartFired = false;
        }
        return true;
      }
      const g = gestures[a.player];
      if (!g) return true;
      if (a.action === 'throttle') {
        held[a.player].add(code);
        g.setKeyThrottle(true);
      } else {
        g.press(a.action);
      }
      return true;
    },
    keyup(code, t) {
      const a = keyAction(code, players);
      if (!a) return false;
      if (a.action === 'restart') {
        poll(t);
        restartAt = -1;
        return true;
      }
      if (a.action === 'throttle' && a.player >= 0) {
        held[a.player].delete(code);
        if (gestures[a.player]) gestures[a.player].setKeyThrottle(held[a.player].size > 0);
      }
      return true;
    },
    poll,
    releaseAll,
    setPlayers(n) {
      releaseAll();
      players = n >= 2 ? 2 : 1;
    },
    used() { return used; },
  };
}

/**
 * Screen layout for one or two players (01 §8.4, 03 §7.4). Portrait split: bottom half = player 1 upright,
 * top half = player 2 rotated 180°. Landscape split: left = player 1, right = player 2, both upright.
 * The HUD, the input router and the renderer's `views[i].rect` all take their rectangles from here.
 * @param {number} width CSS px of the play surface
 * @param {number} height CSS px of the play surface
 * @param {number} players 1 or 2
 * @returns {{ split: null|'portrait'|'landscape', line: number,
 *   views: { x: number, y: number, w: number, h: number, rotate180: boolean }[],
 *   bar: { x: number, y: number, w: number, h: number }|null }} `line` is the divider coordinate (y in
 *   portrait, x in landscape); `bar` the 40 px divider bar that overlays the seam
 */
export function layoutFor(width, height, players) {
  if (!(players >= 2)) {
    return { split: null, line: 0, views: [{ x: 0, y: 0, w: width, h: height, rotate180: false }], bar: null };
  }
  if (height >= width) {
    const half = Math.round(height / 2);
    return {
      split: 'portrait', line: half,
      views: [
        { x: 0, y: half, w: width, h: height - half, rotate180: false },
        { x: 0, y: 0, w: width, h: half, rotate180: true },
      ],
      bar: { x: 0, y: half - DIVIDER_BAR_PX / 2, w: width, h: DIVIDER_BAR_PX },
    };
  }
  const half = Math.round(width / 2);
  return {
    split: 'landscape', line: half,
    views: [
      { x: 0, y: 0, w: half, h: height, rotate180: false },
      { x: half, y: 0, w: width - half, h: height, rotate180: false },
    ],
    bar: { x: half - DIVIDER_BAR_PX / 2, y: 0, w: DIVIDER_BAR_PX, h: height },
  };
}

/**
 * Whose side of the split a point is on (the versus divider's pause, R1-UI-06): portrait, player 2 owns the
 * rotated top half; landscape, player 2 owns the right half. 0 without a split or a usable point.
 * @param {{split:string|null, line:number}|null} layout from `layoutFor`
 * @param {number} x CSS px relative to the play surface
 * @param {number} y
 * @returns {0|1}
 */
export function playerAtSeam(layout, x, y) {
  if (!layout || !layout.split || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
  if (layout.split === 'portrait') return y < layout.line ? 1 : 0;
  return x < layout.line ? 0 : 1;
}

/** Vibration of the player's own race events (R1-UI-17), in ms (an array is a pattern). */
export const HAPTIC_PATTERNS = Object.freeze({ deslot: Object.freeze([28, 40, 56]), bump: 14, boost: 20 });
/** Minimum time between two event buzzes, so a scrape or a pile of events is one buzz. */
export const HAPTIC_GAP_MS = 140;

/**
 * Whether a vibration may be asked for now: the device has `navigator.vibrate` and the page has had a user gesture.
 * Chrome blocks (and logs) a vibrate call before the first tap or key press of the page; a race started by a script
 * (the HUD preview, a debug run) would log it on every boost (R3-SE-06). Where `navigator.userActivation` is not
 * available the call is tried (it is wrapped in a try).
 * @param {Navigator|Object|null|undefined} nav
 * @returns {boolean}
 */
export function canVibrate(nav) {
  if (!nav || typeof nav.vibrate !== 'function') return false;
  const ua = nav.userActivation;
  return !(ua && ua.hasBeenActive === false);
}

/**
 * Pointer ownership of 01 §8.4: a pointer belongs to the half where it went down and stays with it wherever
 * it moves; pointer-downs within 8 px of the divider are ignored; in the rotated half gesture vectors are
 * rotated 180° before detection.
 * @param {object[]} gestures one createGesture() per player
 * @returns {{ setLayout: (layout: object) => void, down: (id: number, x: number, y: number, t: number) => number,
 *   move: (id: number, x: number, y: number, t: number) => void, up: (id: number, x: number, y: number, t: number) => void,
 *   cancel: (id: number) => void, ownerAt: (x: number, y: number) => number, clear: () => void }}
 *   coordinates are CSS px relative to the play surface; `down` returns the owning player or −1 if ignored
 */
export function createRouter(gestures) {
  let layout = layoutFor(1, 1, 1);
  const owner = new Map();

  function ownerAt(x, y) {
    if (!layout.split) return 0;
    const c = layout.split === 'portrait' ? y : x;
    if (Math.abs(c - layout.line) < DIVIDER_DEAD_PX) return -1;
    if (layout.split === 'portrait') return c > layout.line ? 0 : 1;
    return c < layout.line ? 0 : 1;
  }

  const flip = (player) => layout.views[player] && layout.views[player].rotate180;

  return {
    setLayout(next) {
      // A resize that keeps the same kind of split must not drop a held throttle (mobile browsers resize when
      // their toolbars slide); pointers keep their owner. Only a change of split releases everything.
      const same = next.split === layout.split;
      layout = next;
      if (same) return;
      for (const [id, pl] of owner) if (gestures[pl]) gestures[pl].cancel(id);
      owner.clear();
    },
    ownerAt,
    down(id, x, y, t) {
      const pl = ownerAt(x, y);
      if (pl < 0 || !gestures[pl]) return -1;
      owner.set(id, pl);
      if (flip(pl)) gestures[pl].down(id, -x, -y, t); else gestures[pl].down(id, x, y, t);
      return pl;
    },
    move(id, x, y, t) {
      const pl = owner.get(id);
      if (pl === undefined) return;
      if (flip(pl)) gestures[pl].move(id, -x, -y, t); else gestures[pl].move(id, x, y, t);
    },
    up(id, x, y, t) {
      const pl = owner.get(id);
      if (pl === undefined) return;
      owner.delete(id);
      if (flip(pl)) gestures[pl].up(id, -x, -y, t); else gestures[pl].up(id, x, y, t);
    },
    cancel(id) {
      const pl = owner.get(id);
      if (pl === undefined) return;
      owner.delete(id);
      gestures[pl].cancel(id);
    },
    clear() {
      for (const [id, pl] of owner) gestures[pl].cancel(id);
      owner.clear();
    },
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const BTN_PATHS = {
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  boost: 'M13 2L5 13h6l-1 9 8-12h-6z',
};

function buttonIcon(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', BTN_PATHS[kind]);
  svg.appendChild(path);
  return svg;
}

/**
 * Bind the input of a race to the DOM.
 * @param {{
 *   surface: HTMLElement, players?: number, sensitivity?: number, buttons?: boolean, leftHanded?: boolean,
 *   haptics?: boolean, onPause?: () => void, onRestart?: () => void, keyTarget?: EventTarget, now?: () => number,
 * }} o
 *   surface: the play area (the HUD root): the whole of it is the throttle surface except elements inside
 *   `[data-vl-skip]` (HUD buttons); players: 1 or 2 humans on this device; buttons: show the on-screen lane /
 *   boost buttons once a host is mounted with `mountButtons`; now: clock in ms (default performance.now)
 * @returns {{
 *   sample: (player?: number) => { throttle: boolean, lane: number, boost: boolean },
 *   setLayout: (layout: object) => void, resize: () => void,
 *   setOptions: (opts: { players?: number, sensitivity?: number, buttons?: boolean, leftHanded?: boolean, haptics?: boolean }) => void,
 *   setEnabled: (on: boolean) => void, setRaceState: (state: string) => void,
 *   mountButtons: (player: number, host: HTMLElement, opts?: { spread?: boolean }) => HTMLElement,
 *   unmountButtons: () => void, mode: () => 'touch'|'keys', gesture: (player: number) => object,
 *   layout: () => object, pulse: (kind: 'deslot'|'bump'|'boost') => boolean, destroy: () => void,
 * }}
 *   pulse: a short vibration for one of the player's race events, if haptics are on and the device can
 */
export function createInput(o) {
  const surface = o.surface;
  const doc = surface.ownerDocument;
  const win = doc.defaultView;
  const now = o.now || (() => win.performance.now());
  const keyTarget = o.keyTarget || win;
  let players = o.players >= 2 ? 2 : 1;
  let enabled = true;
  let lastMode = 'touch';
  let haptics = o.haptics !== false;
  let buttons = !!o.buttons;
  let leftHanded = !!o.leftHanded;
  let externalLayout = false;
  const gestures = [createGesture({ sensitivity: o.sensitivity }), createGesture({ sensitivity: o.sensitivity })];
  const router = createRouter(gestures);
  const keyboard = createKeyboard({
    gestures, players,
    onPause: () => { if (o.onPause) o.onPause(); },
    onRestart: () => { if (o.onRestart) o.onRestart(); },
  });
  const neutral = { throttle: false, lane: 0, boost: false };
  const mounted = [];       // { player, el }
  let rect = { left: 0, top: 0, width: 1, height: 1 };
  let layout = layoutFor(1, 1, players);
  let flicksSeen = [0, 0];
  let lastPulse = -Infinity;

  function readRect() {
    const r = surface.getBoundingClientRect();
    rect = { left: r.left, top: r.top, width: r.width || 1, height: r.height || 1 };
  }

  function applyLayout(next) {
    layout = next;
    router.setLayout(next);
  }

  function resize() {
    readRect();
    if (!externalLayout) applyLayout(layoutFor(rect.width, rect.height, players));
  }

  function buzz(player) {
    const c = gestures[player].counts.flicks;
    if (c !== flicksSeen[player]) {
      flicksSeen[player] = c;
      if (haptics && canVibrate(win.navigator)) {
        try { win.navigator.vibrate(8); } catch (e) { /* not allowed before a user gesture */ }
      }
    }
  }

  const skip = (e) => !!(e.target && e.target.closest && e.target.closest('[data-vl-skip]'));

  function onDown(e) {
    if (!enabled || skip(e)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastMode = 'touch';
    const pl = router.down(e.pointerId, e.clientX - rect.left, e.clientY - rect.top, e.timeStamp || now());
    if (pl < 0) return;
    if (surface.setPointerCapture) {
      try { surface.setPointerCapture(e.pointerId); } catch (err) { /* the pointer is already gone */ }
    }
    if (e.cancelable) e.preventDefault();
  }

  function onMove(e) {
    if (!enabled) return;
    const t = e.timeStamp || now();
    router.move(e.pointerId, e.clientX - rect.left, e.clientY - rect.top, t);
    buzz(0);
    if (players > 1) buzz(1);
  }

  function onUp(e) {
    router.up(e.pointerId, e.clientX - rect.left, e.clientY - rect.top, e.timeStamp || now());
    buzz(0);
    if (players > 1) buzz(1);
  }

  function onCancel(e) { router.cancel(e.pointerId); }

  function onKeyDown(e) {
    if (!enabled) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const t = e.timeStamp || now();
    if (keyboard.keydown(e.code, e.repeat, t)) {
      lastMode = 'keys';
      if (e.code === 'KeyR' && !e.repeat) win.setTimeout(() => keyboard.poll(now()), RESTART_HOLD_MS + 20);
      e.preventDefault();
    }
  }

  function onKeyUp(e) {
    if (keyboard.keyup(e.code, e.timeStamp || now()) && enabled) e.preventDefault();
  }

  function releaseAll() {
    router.clear();
    gestures[0].reset();
    gestures[1].reset();
    keyboard.releaseAll();
  }

  function onBlur() { releaseAll(); }
  function onVisibility() { if (doc.hidden) releaseAll(); }
  function onContext(e) { if (!skip(e)) e.preventDefault(); }

  function syncButtons() {
    for (const m of mounted) {
      m.el.hidden = !buttons;
      m.el.classList.toggle('vl-ibtns--lefty', leftHanded);
    }
  }

  surface.addEventListener('pointerdown', onDown);
  surface.addEventListener('pointermove', onMove);
  surface.addEventListener('pointerup', onUp);
  surface.addEventListener('pointercancel', onCancel);
  surface.addEventListener('contextmenu', onContext);
  keyTarget.addEventListener('keydown', onKeyDown);
  keyTarget.addEventListener('keyup', onKeyUp);
  win.addEventListener('blur', onBlur);
  win.addEventListener('resize', resize);
  doc.addEventListener('visibilitychange', onVisibility);
  resize();

  return {
    /**
     * The CarInput of one human for the next sim tick. Call exactly once per tick and per player.
     * @param {number} [player] 0 or 1
     * @returns {{ throttle: boolean, lane: number, boost: boolean }} reused object
     */
    sample(player = 0) {
      if (!enabled) return neutral;
      const t = now();
      keyboard.poll(t);
      return gestures[player === 1 ? 1 : 0].sample(t);
    },
    setLayout(next) {
      externalLayout = true;
      readRect();
      applyLayout(next);
    },
    resize,
    pulse(kind) {
      const nav = win.navigator;
      if (!haptics || !canVibrate(nav)) return false;
      const t = now();
      if (t - lastPulse < HAPTIC_GAP_MS && kind !== 'deslot') return false;
      lastPulse = t;
      try { nav.vibrate(HAPTIC_PATTERNS[kind] || 10); } catch (e) { return false; }
      return true;
    },
    setOptions(opts) {
      if (opts.sensitivity > 0) {
        gestures[0].setSensitivity(opts.sensitivity);
        gestures[1].setSensitivity(opts.sensitivity);
      }
      if (opts.haptics !== undefined) haptics = !!opts.haptics;
      if (opts.buttons !== undefined) buttons = !!opts.buttons;
      if (opts.leftHanded !== undefined) leftHanded = !!opts.leftHanded;
      if (opts.players !== undefined && (opts.players >= 2 ? 2 : 1) !== players) {
        players = opts.players >= 2 ? 2 : 1;
        releaseAll();
        keyboard.setPlayers(players);
        externalLayout = false;
        resize();
      }
      syncButtons();
    },
    setEnabled(on) {
      enabled = !!on;
      if (!enabled) releaseAll();
    },
    /**
     * Tell the input which state the race is in: boost requests are dropped before GO (01 §8.1).
     * @param {string} state snapshot.state
     * @returns {void}
     */
    setRaceState(state) {
      const ok = state !== 'GRID' && state !== 'COUNTDOWN';
      gestures[0].setBoostEnabled(ok);
      gestures[1].setBoostEnabled(ok);
    },
    /**
     * Create the on-screen lane / boost buttons of one player inside `host` (a HUD view, so that they turn
     * with the rotated half). They generate the same edge events as flicks and are never the throttle.
     * @param {number} player 0 or 1
     * @param {HTMLElement} host
     * @param {{ spread?: boolean }} [opts] spread: lane buttons in the two bottom corners with boost between
     *   them (versus, 03 §7.4) instead of one cluster for the other thumb
     * @returns {HTMLElement} the button group
     */
    mountButtons(player, host, opts = {}) {
      const group = doc.createElement('div');
      group.className = `vl-ibtns${opts.spread ? ' vl-ibtns--spread' : ''}`;
      group.setAttribute('data-vl-skip', '');
      for (const kind of ['left', 'right', 'boost']) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = `vl-ibtn vl-ibtn--${kind}`;
        b.setAttribute('aria-label', kind === 'boost' ? 'Boost' : `Lane ${kind}`);
        b.appendChild(buttonIcon(doc, kind));
        b.addEventListener('pointerdown', (e) => {
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
          if (!enabled) return;
          lastMode = 'touch';
          gestures[player].press(kind);
          b.classList.add('is-down');
          win.setTimeout(() => b.classList.remove('is-down'), 120);
        });
        group.appendChild(b);
      }
      host.appendChild(group);
      mounted.push({ player, el: group });
      syncButtons();
      return group;
    },
    unmountButtons() {
      for (const m of mounted) m.el.remove();
      mounted.length = 0;
    },
    mode() { return lastMode; },
    gesture(player) { return gestures[player === 1 ? 1 : 0]; },
    layout() { return layout; },
    destroy() {
      surface.removeEventListener('pointerdown', onDown);
      surface.removeEventListener('pointermove', onMove);
      surface.removeEventListener('pointerup', onUp);
      surface.removeEventListener('pointercancel', onCancel);
      surface.removeEventListener('contextmenu', onContext);
      keyTarget.removeEventListener('keydown', onKeyDown);
      keyTarget.removeEventListener('keyup', onKeyUp);
      win.removeEventListener('blur', onBlur);
      win.removeEventListener('resize', resize);
      doc.removeEventListener('visibilitychange', onVisibility);
      for (const m of mounted) m.el.remove();
      mounted.length = 0;
      releaseAll();
    },
  };
}
