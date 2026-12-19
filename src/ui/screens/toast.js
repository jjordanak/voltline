// Voltline UI — notifications for unlocks, stars, missions, achievements (top of the screen, two at a time,
// 2.6 s each, tap to dismiss). Content comes from labels.describeNote; ui.notify(notes) is the entry point.
//
// Sound (R2-UI-08): toasts that show together do not each fire their stinger at once. Stingers offered in the same
// moment are gathered, one per name is kept (the highest tier), and they play highest first, TOAST_STINGER_GAP_MS
// apart, as on the results screen; an action's own stinger (a purchase) can go first with `cue(name, opts,
// { first: true })`. A plain toast plays the 'toast' blip only when no stinger is sounding and it is not `silent`
// (a refusal toast already played 'error', a purchase confirmation already played 'purchase').

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { fmtInt } from '../components/format.js';
import { stingerRank } from '../components/labels.js';

const SHOW_MS = 2600;
const MAX_VISIBLE = 2;
const MAX_QUEUE = 12;
/** Spacing of reward stingers from toasts that show together: the results screen's STINGER_GAP_MS (900 ms). */
export const TOAST_STINGER_GAP_MS = 900;
/** At most this many stingers from one burst of toasts (the results screen plays at most three too). */
export const TOAST_STINGERS_MAX = 3;

/**
 * The spacing queue for toast stingers. Pure apart from the injected clock and timer, so Node can test it.
 * @param {{play:(name:string, opts:Object)=>void, now:()=>number, later:(fn:Function, ms:number)=>*,
 *   cancel?:(id:*)=>void, gapMs?:number, max?:number}} o play: sound the stinger; now: ms clock; later / cancel:
 *   setTimeout / clearTimeout
 * @returns {{offer:(name:string, opts?:Object, o?:{first?:boolean})=>void, sounding:()=>boolean, clear:()=>void}}
 *   offer: queue a stinger (gathered until the current task ends; a `first` one plays at once when nothing is
 *   sounding or waiting); sounding: a stinger played less than one gap ago, or is waiting to play
 */
export function createStingerQueue(o) {
  const gap = o.gapMs === undefined ? TOAST_STINGER_GAP_MS : o.gapMs;
  const max = o.max === undefined ? TOAST_STINGERS_MAX : o.max;
  const pending = [];       // offered in the current task, not yet sorted
  const due = [];           // sorted, waiting their turn
  let gathering = null;     // timer of the end-of-task flush
  let timer = null;         // timer of the next turn
  let nextAt = -Infinity;   // earliest time the next stinger may play (one gap after the last one played)

  // play the head of the line if its turn has come, then wait one gap from the moment it really played: a busy main
  // thread can delay a timer, never shorten the spacing
  function turn() {
    timer = null;
    if (!due.length) return;
    const t = o.now();
    if (t < nextAt) { timer = o.later(turn, nextAt - t); return; }
    const p = due.shift();
    nextAt = t + gap;
    o.play(p.name, p.opts);
    if (due.length) timer = o.later(turn, gap);
  }

  function flush() {
    gathering = null;
    const best = new Map();
    pending.forEach((p, i) => {
      const prev = best.get(p.name);
      if (!prev || p.rank > prev.rank) best.set(p.name, { ...p, order: prev ? prev.order : i });
    });
    pending.length = 0;
    const list = [...best.values()].sort((a, b) => b.rank - a.rank || a.order - b.order);
    for (const p of list) {
      // a kind already waiting its turn is played once, at the higher of the two tiers
      const same = due.find((x) => x.name === p.name);
      if (same) { if (p.rank > same.rank) { same.rank = p.rank; same.opts = p.opts; } continue; }
      if (due.length < max) due.push(p);
    }
    if (timer === null) turn();
  }

  return {
    offer(name, opts, q = {}) {
      if (!name) return;
      // an action's own stinger answers the tap at once when the line is free; what it unlocked waits its turn
      if (q.first && !due.length && timer === null && o.now() >= nextAt) {
        nextAt = o.now() + gap;
        o.play(name, opts || {});
        return;
      }
      pending.push({ name, opts: opts || {}, rank: q.first ? 1e6 : stingerRank(name, opts) });
      if (gathering === null) gathering = o.later(flush, 0);
    },
    sounding() { return gathering !== null || due.length > 0 || o.now() < nextAt; },
    clear() {
      if (o.cancel) { if (gathering !== null) o.cancel(gathering); if (timer !== null) o.cancel(timer); }
      gathering = null;
      timer = null;
      pending.length = 0;
      due.length = 0;
    },
  };
}

/**
 * Create the toast queue on a layer.
 * @param {Object} ui
 * @param {HTMLElement} layer
 * @returns {{push:(t:{icon:string, accent?:string, title:string, sub?:string, coins?:number, stinger?:string|null,
 *   stingerOpts?:Object, silent?:boolean})=>void, cue:(name:string, opts?:Object, o?:{first?:boolean})=>void,
 *   clear:()=>void, destroy:()=>void, pending:()=>number}}
 *   cue: play a reward stinger through the same spacing as the toasts' own (a purchase goes `first`)
 */
export function createToasts(ui, layer) {
  const queue = [];
  const live = new Set();
  const list = h('div.vl-toasts');
  layer.appendChild(list);
  const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const stingers = createStingerQueue({
    play: (name, opts) => ui.stinger(name, opts), now: clock,
    later: (fn, ms) => setTimeout(fn, ms), cancel: (id) => clearTimeout(id),
  });

  function pump() {
    while (live.size < MAX_VISIBLE && queue.length) show(queue.shift());
  }

  function show(t) {
    const el = h('div', { class: 'vl-toast', role: 'status', style: { '--accent': t.accent || 'var(--vl-arc)' } },
      h('span.vl-toast__icon', null, icon(t.icon || 'info')),
      h('span.vl-toast__text', null, h('b.vl-display.vl-1l', null, t.title), t.sub ? h('span.vl-toast__sub', null, t.sub) : null),
      t.coins > 0 ? h('span.vl-toast__coins', null, icon('coin'), `+${fmtInt(t.coins)}`) : null);
    const entry = { el, timer: 0 };
    const done = () => {
      if (!live.has(entry)) return;
      live.delete(entry);
      clearTimeout(entry.timer);
      el.classList.add('is-out');
      setTimeout(() => { el.remove(); pump(); }, 160);
    };
    el.addEventListener('click', done);
    live.add(entry);
    list.appendChild(el);
    requestAnimationFrame(() => el.classList.add('is-in'));
    entry.timer = setTimeout(done, SHOW_MS);
    if (t.stinger) stingers.offer(t.stinger, t.stingerOpts || {});
    else if (!t.silent && !stingers.sounding()) ui.sound('toast');
  }

  return {
    push(t) {
      if (!t || !t.title) return;
      if (queue.length >= MAX_QUEUE) queue.shift();
      queue.push(t);
      pump();
    },
    cue(name, opts, o) { stingers.offer(name, opts, o); },
    clear() {
      queue.length = 0;
      for (const e of live) { clearTimeout(e.timer); e.el.remove(); }
      live.clear();
    },
    pending() { return queue.length + live.size; },
    destroy() { this.clear(); stingers.clear(); list.remove(); },
  };
}
