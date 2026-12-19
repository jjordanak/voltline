// Voltline UI — tutorial prompts (02 §12): the shakedown's three prompts, the contextual tips shown once each, and
// coach marks that point at a control in a menu ("guided once" in the garage).
// Driven by the app: ui.tutorial.prompt('hold'), ui.tutorial.hide('hold'), ui.tutorial.tip('boost'),
// and by screens: ui.tutorial.point(element, { text }).
// The layer never takes pointer events: "hold anywhere" must still reach the input module, and no prompt pauses
// a race (02 §12).

import { h, s } from '../components/dom.js';

/** Prompt texts. `keys` replaces `text` when the player is on a keyboard. */
export const PROMPTS = Object.freeze({
  hold: { title: 'Hold to go', text: 'Touch and hold anywhere. Let go to brake.', keys: 'Hold Space or ↑ to go. Let go to brake.', gesture: 'hold' },
  corner: { title: 'Lift before the corner', text: 'Sparks mean the edge, and the edge charges boost.', gesture: 'release' },
  lane: { title: 'Flick to change lane', text: 'Flick left or right. The car moves over at the next marked zone.', keys: '← → change lane at the next marked zone.', gesture: 'flick' },
  boost: { title: 'Flick up to boost', text: 'Not into a corner.', keys: 'Shift or X to boost. Not into a corner.', gesture: 'up' },
  deslot: { title: 'Deslotted', text: 'Too fast for too long. Sparks are fine. The red bar is not.', gesture: null, tone: 'red' },
  reslot: { title: 'Back on the rail', text: 'In the shakedown a deslot costs nothing. In a race it costs seconds.', gesture: null },
  draft: { title: 'Drafting', text: 'Tuck in behind a car: less drag, and boost charges faster.', gesture: null },
  edge: { title: 'Ride the edge', text: 'The closer to the limit, the faster boost charges. Sparks good, red bad.', gesture: null, tone: 'amber' },
  elimination: { title: 'Elimination', text: 'The last car at the end of each lap is out.', gesture: null, tone: 'red' },
  tuning: { title: 'Tuning', text: 'Gear and magnet settings are saved per track.', gesture: null },
  finish: { title: 'Shakedown done', text: 'Your first race is next.', gesture: null, tone: 'green' },
});

function gestureArt(kind) {
  if (!kind) return null;
  const svg = s('svg', { class: `vl-gest vl-gest--${kind}`, viewBox: '0 0 80 80', 'aria-hidden': 'true' });
  svg.appendChild(s('circle', { class: 'vl-gest__ring', cx: 40, cy: 44, r: 18 }));
  if (kind === 'flick') {
    svg.appendChild(s('path', { class: 'vl-gest__arrow', d: 'M14 44h-8m4-5l-5 5 5 5M66 44h8m-4-5l5 5-5 5' }));
  } else if (kind === 'up') {
    svg.appendChild(s('path', { class: 'vl-gest__arrow', d: 'M40 18v-12m-5 5l5-5 5 5' }));
  }
  svg.appendChild(s('circle', { class: 'vl-gest__dot', cx: 40, cy: 44, r: 7 }));
  return svg;
}

/**
 * Create the tutorial prompt layer.
 * @param {Object} ui
 * @param {HTMLElement} layer
 * @returns {{prompt:(id:string, o?:{duration?:number, title?:string, text?:string, step?:string})=>void,
 *   hide:(id?:string)=>void, tip:(id:string, o?:{duration?:number})=>boolean, current:()=>string|null,
 *   point:(target:Element|string, o?:{text?:string, id?:string})=>boolean, unpoint:()=>void,
 *   blocking:()=>boolean, destroy:()=>void}}
 */
export function createTutorial(ui, layer) {
  let cur = null;
  let el = null;
  let timer = 0;
  let mark = null;      // { box, target, tick }

  const keyboard = () => {
    if (ui.app.inputMode) return ui.app.inputMode() === 'keys';
    return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
  };

  function hideNow() {
    clearTimeout(timer);
    if (el) {
      const old = el;
      old.classList.remove('is-in');
      setTimeout(() => old.remove(), 160);
    }
    el = null;
    cur = null;
  }

  function place() {
    if (!mark) return;
    if (!mark.target.isConnected) { api.unpoint(); return; }
    const r = mark.target.getBoundingClientRect();
    const pad = 6;
    const st = mark.box.style;
    st.left = `${Math.round(r.left - pad)}px`;
    st.top = `${Math.round(r.top - pad)}px`;
    st.width = `${Math.round(r.width + 2 * pad)}px`;
    st.height = `${Math.round(r.height + 2 * pad)}px`;
    // place 'below' keeps the caption off what sits above the control (the garage's stat rows, R1-UI-13); it
    // flips above only when there is no room under the control
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 0;
    const roomBelow = !vh || r.bottom + pad + 48 <= vh;
    mark.box.classList.toggle('is-below', mark.place === 'below' ? roomBelow : (mark.place === 'above' ? false : r.top < 96));
  }

  const api = {
    /**
     * Show a prompt (replaces the current one).
     * @param {string} id key of PROMPTS, or any id with o.title / o.text
     * @param {{duration?:number, title?:string, text?:string, step?:string}} [o] duration in ms (0 = until hide);
     *   step: a small counter such as "1 / 3"
     * @returns {void}
     */
    prompt(id, o = {}) {
      const p = PROMPTS[id] || { title: o.title || id, text: o.text || '' };
      hideNow();
      cur = id;
      const keys = keyboard();
      const text = o.text || (keys && p.keys ? p.keys : p.text);
      el = h('div', { class: ['vl-tut', p.tone ? `vl-tut--${p.tone}` : ''], role: 'status' },
        gestureArt(keys ? null : p.gesture),
        h('div.vl-tut__text', null,
          o.step ? h('span.vl-caption', null, o.step) : null,
          h('b.vl-display.vl-tut__title', null, o.title || p.title),
          text ? h('span.vl-body-m', null, text) : null));
      layer.appendChild(el);
      const node = el;
      requestAnimationFrame(() => { if (el === node) node.classList.add('is-in'); });
      if (o.duration > 0) timer = setTimeout(() => { if (el === node) hideNow(); }, o.duration);
    },
    /**
     * Hide the prompt (only if `id` is the one showing, when given).
     * @param {string} [id]
     * @returns {void}
     */
    hide(id) {
      if (!id || id === cur) hideNow();
    },
    /**
     * Show a contextual tip once per save (`tutorial.tipsSeen`), for 4.2 s by default.
     * @param {string} id
     * @param {{duration?:number}} [o]
     * @returns {boolean} true if it was shown (first time)
     */
    tip(id, o = {}) {
      const save = ui.save();
      if (save.tutorial.tipsSeen.includes(id)) return false;
      ui.update((x) => ui.meta.markTipSeen(x, id).save);
      api.prompt(id, { duration: o.duration || 4200 });
      return true;
    },
    /** @returns {string|null} id of the prompt on screen */
    current() { return cur; },
    /**
     * Coach mark: a pulsing bracket around a control with a caption. Removed by unpoint(), by a tap on the
     * target, when the target leaves the page, or when the screen changes. With o.id the mark is shown once per
     * save (tipsSeen).
     * @param {Element|string} target element or CSS selector inside the UI
     * @param {{text?:string, id?:string, place?:'auto'|'below'|'above'}} [o] place: where the caption goes
     *   (auto: above, or below near the top of the screen)
     * @returns {boolean} true if the mark is showing
     */
    point(target, o = {}) {
      const node = typeof target === 'string' ? ui.el.querySelector(target) : target;
      if (!node) return false;
      if (o.id) {
        if (ui.save().tutorial.tipsSeen.includes(o.id)) return false;
        ui.update((x) => ui.meta.markTipSeen(x, o.id).save);
      }
      api.unpoint();
      const live = typeof target === 'string' ? (ui.el.querySelector(target) || node) : node;
      const box = h('div.vl-coach', { 'aria-hidden': 'true' }, o.text ? h('span.vl-coach__text', null, o.text) : null);
      layer.appendChild(box);
      const tick = () => place();
      const done = () => api.unpoint();
      mark = { box, target: live, tick, done, place: o.place || 'auto', iv: setInterval(tick, 250) };
      window.addEventListener('resize', tick);
      live.addEventListener('click', done, { once: true });
      place();
      return true;
    },
    /** Remove the coach mark. @returns {void} */
    unpoint() {
      if (!mark) return;
      clearInterval(mark.iv);
      window.removeEventListener('resize', mark.tick);
      mark.target.removeEventListener('click', mark.done);
      mark.box.remove();
      mark = null;
    },
    /** @returns {boolean} always false: no prompt blocks input */
    blocking() { return false; },
    /** @returns {void} */
    destroy() { hideNow(); api.unpoint(); },
  };
  return api;
}
