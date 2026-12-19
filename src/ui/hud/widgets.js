// Voltline HUD — the small instruments: boost meter, edge / stability gauge, lane indicator, corner sign, order
// strip, gap chip. Each builder returns its element and setters that take plain numbers; every setter quantises
// its input and writes to the DOM only when the quantised value changed. Bars move with `transform` only.

import { el, icon, bind, text } from './dom.js';

export const ICONS = Object.freeze({
  pause: 'M8 5v14M16 5v14',
  bolt: 'M13 2L5 13h6l-1 9 8-12h-6z',
  chevL: 'M15 5l-7 7 7 7',
  chevR: 'M9 5l7 7-7 7',
  turn: 'M17 21v-8a5 5 0 0 0-5-5H6M10 4L6 8l4 4',
  shield: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z',
  warn: 'M12 4l9 16H3zM12 10v5M12 17.4v.2',
  up: 'M12 19V6M6 12l6-6 6 6',
  down: 'M12 5v13M6 12l6 6 6-6',
  flag: 'M5 21V4M5 4h13l-3 4 3 4H5',
});

/**
 * Piecewise map of the load ratio ρ onto the gauge: planted 0–0.85 takes 45 % of the width, the edge band
 * 0.85–1.0 takes 30 %, over the limit (to 1.2) the last 25 %.
 * @param {number} rho load ratio
 * @returns {number} 0…1
 */
export function rhoToGauge(rho) {
  if (!(rho > 0)) return 0;
  if (rho <= 0.85) return (rho / 0.85) * 0.45;
  if (rho <= 1.0) return 0.45 + ((rho - 0.85) / 0.15) * 0.30;
  const f = 0.75 + ((rho - 1.0) / 0.2) * 0.25;
  return f > 1 ? 1 : f;
}

/**
 * The 3-cell boost meter (01 §7.1): full cells lit, the charging cell part-filled, a burn bar during a burst,
 * a "+5" pop for bonuses and a shake when a request finds the meter empty.
 * @param {Document} doc
 * @returns {{ el: HTMLElement, set: (cu: number, boosting: boolean, burn: number) => void, pop: (label: string) => void,
 *   empty: () => void, filled: () => void }}
 */
export function buildBoost(doc) {
  const cells = [];
  const fills = [];
  const row = el(doc, 'div.vh-cells');
  for (let i = 0; i < 3; i++) {
    const f = el(doc, 'i');
    const c = el(doc, 'div.vh-cell', null, f);
    row.appendChild(c);
    cells.push(bind(c));
    fills.push(bind(f));
  }
  const burnFill = el(doc, 'i');
  const burn = el(doc, 'div.vh-burn', null, burnFill);
  const popEl = el(doc, 'span.vh-boost__pop');
  const popText = text(doc, popEl, '');
  const root = el(doc, 'div.vh-boost', null, icon(doc, ICONS.bolt, 'vh-boost__ico'), row, burn, popEl);
  const h = bind(root);
  const hBurn = bind(burnFill);
  const hPop = bind(popEl);
  const lastQ = [-1, -1, -1];
  let lastBurn = -1;
  return {
    el: root,
    set(cu, boosting, burnFrac) {
      const full = Math.floor(cu / 25 + 1e-9);
      for (let i = 0; i < 3; i++) {
        const f = i < full ? 1 : i === full ? (cu - full * 25) / 25 : 0;
        const q = Math.round(f * 40);
        if (q !== lastQ[i]) {
          lastQ[i] = q;
          fills[i].tf(`scaleX(${q / 40})`);
          cells[i].cls('is-full', q === 40);
        }
      }
      h.cls('is-boost', boosting);
      h.cls('is-ready', full > 0 && !boosting);
      const b = boosting ? Math.round(Math.max(0, Math.min(1, burnFrac)) * 50) : 0;
      if (b !== lastBurn) {
        lastBurn = b;
        hBurn.tf(`scaleX(${b / 50})`);
      }
    },
    pop(label) {
      popText.set(label);
      hPop.pulse('vh-pop');
    },
    empty() { h.pulse('vh-shake'); },
    filled() { h.pulse('vh-glow'); },
  };
}

/**
 * The edge / stability gauge: the DOM repeat of the halo ring on the road (04 §0). The upper bar is the load
 * ratio ρ with the edge band marked by chevrons and the over-limit band by hatching (never colour alone); the
 * lower bar is the stability buffer.
 * @param {Document} doc
 * @returns {{ el: HTMLElement, stab: HTMLElement, set: (rho: number, stab: number, off: boolean) => void }}
 *   el: the load-ratio bar with its label; stab: the stability bar (placed separately by the view)
 */
export function buildEdge(doc) {
  const fill = el(doc, 'i.vh-edge__fill');
  const head = el(doc, 'i.vh-edge__head', null, el(doc, 'b'));
  const lab = el(doc, 'span.vh-edge__lab');
  const labText = text(doc, lab, 'GRIP');
  const chev = icon(doc, 'M3 1.5l5 3.5-5 3.5M12.5 1.5l5 3.5-5 3.5M22 1.5l5 3.5-5 3.5', null, '0 0 30 10');
  chev.setAttribute('preserveAspectRatio', 'none');
  const track = el(doc, 'div.vh-edge__track', null,
    fill, el(doc, 'i.vh-edge__zone.vh-edge__zone--edge', null, chev), el(doc, 'i.vh-edge__zone.vh-edge__zone--over'), head);
  const stabFill = el(doc, 'i');
  const stab = el(doc, 'div.vh-stab', null, icon(doc, ICONS.shield, 'vh-stab__ico'), el(doc, 'div.vh-stab__track', null, stabFill));
  const root = el(doc, 'div.vh-edge', null, track, lab);
  const h = bind(root);
  const hS = bind(stab);
  const hFill = bind(fill);
  const hHead = bind(head);
  const hStab = bind(stabFill);
  let qRho = -1;
  let qStab = -1;
  return {
    el: root,
    set(rho, stabFrac, off) {
      const q = off ? 0 : Math.round(rhoToGauge(rho) * 200);
      if (q !== qRho) {
        qRho = q;
        hFill.tf(`scaleX(${q / 200})`);
        hHead.tf(`translateX(${q / 2}%)`);
      }
      const zone = off ? 'off' : rho > 1.0 ? 'over' : rho >= 0.85 ? 'edge' : 'grip';
      h.cls('is-edge', zone === 'edge');
      h.cls('is-over', zone === 'over');
      h.cls('is-off', off);
      labText.set(zone === 'off' ? 'OFF' : zone === 'over' ? 'OVER' : zone === 'edge' ? 'EDGE' : 'GRIP');
      const s = Math.round(Math.max(0, Math.min(1, stabFrac)) * 100);
      if (s !== qStab) {
        qStab = s;
        hStab.tf(`scaleX(${s / 100})`);
      }
      hS.cls('is-low', !off && s < 40);
      hS.cls('is-drain', !off && s < 100 && rho > 1.0);
      hS.cls('is-off', off);
    },
    stab,
  };
}

/**
 * Lane indicator: one pip per lane (shown left to right as the player sees them), the armed target pulsing,
 * one or two chevrons on the armed side, and the denial cue (a struck-out chevron and a word).
 * @param {Document} doc
 * @param {number} lanes
 * @returns {{ el: HTMLElement, set: (lane: number, state: string, dir: number, count: number) => void,
 *   deny: (dir: number, reason: string) => void, tick: (now: number) => void }}
 */
export function buildLanes(doc, lanes) {
  const pips = [];
  const row = el(doc, 'div.vh-lanepips');
  for (let i = 0; i < lanes; i++) {
    const p = el(doc, 'i');
    row.appendChild(p);
    pips.push(bind(p));
  }
  const mk = (side) => {
    const a = icon(doc, side < 0 ? 'M13 5l-7 7 7 7' : 'M11 5l7 7-7 7', 'vh-arrow__1');
    const b = icon(doc, side < 0 ? 'M13 5l-7 7 7 7' : 'M11 5l7 7-7 7', 'vh-arrow__2');
    const x = icon(doc, 'M6 6l12 12M18 6L6 18', 'vh-arrow__x');
    const node = el(doc, `span.vh-arrow.vh-arrow--${side < 0 ? 'l' : 'r'}`, null, side < 0 ? b : a, side < 0 ? a : b, x);
    return bind(node);
  };
  const left = mk(-1);
  const right = mk(1);
  const msg = el(doc, 'span.vh-lanes__msg');
  const msgText = text(doc, msg, '');
  const root = el(doc, 'div.vh-lanes', null, left.el, row, right.el, msg);
  const h = bind(root);
  let denyUntil = -1;
  let cur = -1;
  let tgt = -1;
  return {
    el: root,
    set(lane, state, dir, count) {
      const armed = state === 'ARMED';
      const moving = state === 'CHANGING';
      let target = -1;
      if (armed) target = Math.max(0, Math.min(lanes - 1, lane + dir * (count || 1)));
      if (lane !== cur || target !== tgt) {
        cur = lane;
        tgt = target;
        for (let i = 0; i < lanes; i++) {
          pips[i].cls('is-cur', i === lane);
          pips[i].cls('is-tgt', i === target);
        }
      }
      left.cls('is-on', (armed || moving) && dir < 0);
      left.cls('is-two', armed && dir < 0 && count > 1);
      right.cls('is-on', (armed || moving) && dir > 0);
      right.cls('is-two', armed && dir > 0 && count > 1);
      h.cls('is-armed', armed);
      h.cls('is-moving', moving);
    },
    deny(dir, reason) {
      (dir < 0 ? left : right).pulse('vh-deny');
      msgText.set(reason === 'edge' ? 'NO LANE' : 'BLOCKED');
      h.cls('is-denied', true);
      denyUntil = -2;                    // armed by the next tick() call
    },
    tick(now) {
      if (denyUntil === -2) denyUntil = now + 0.9;
      else if (denyUntil >= 0 && now >= denyUntil) {
        denyUntil = -1;
        h.cls('is-denied', false);
      }
    },
  };
}

/**
 * Corner sign: direction arrow, severity digit 1–5 in its colour, distance to turn-in, and the brake cue
 * ("LIFT" with a different shape and motion, not only a colour).
 * @param {Document} doc
 * @returns {{ el: HTMLElement, set: (severity: number, dir: number, dist: number, inside: boolean, brake: number) => void,
 *   hazard: (type: string, lane: number) => void }}
 */
export function buildSign(doc) {
  const sev = el(doc, 'b.vh-sign__sev');
  const sevText = text(doc, sev, '');
  const dist = el(doc, 'span.vh-sign__dist');
  const distText = text(doc, dist, '');
  const lift = el(doc, 'em.vh-sign__lift', null, icon(doc, ICONS.down, 'vh-sign__liftico'), 'LIFT');
  const hz = el(doc, 'span.vh-sign__hz', null, icon(doc, ICONS.warn, 'vh-sign__hzico'));
  const hzText = text(doc, hz, '');
  const body = el(doc, 'div.vh-sign__body', null, icon(doc, ICONS.turn, 'vh-sign__arrow'), sev, dist, lift);
  const root = el(doc, 'div.vh-sign', null, body, hz);
  const h = bind(root);
  const hHz = bind(hz);
  let lastSev = -1;
  let lastQ = -2;
  return {
    el: root,
    set(severity, dir, d, inside, brake) {
      if (severity !== lastSev) {
        lastSev = severity;
        sevText.set(severity > 0 ? String(severity) : '');
        h.attr('data-sev', String(severity));
      }
      h.cls('is-right', dir < 0);
      h.cls('is-in', inside);
      h.cls('is-ready', brake === 1);
      h.cls('is-lift', brake === 2);
      h.cls('is-none', severity === 0);
      const q = inside ? -1 : d >= 100 ? Math.round(d / 10) * 10 : Math.round(d / 5) * 5;
      if (q !== lastQ) {
        lastQ = q;
        distText.set(q < 0 ? '' : `${q}`);
      }
    },
    hazard(type, lane) {
      hHz.cls('is-on', type !== '');
      if (type === '') return;
      hzText.set(type === 'slick' ? (lane >= 0 ? `SLICK L${lane + 1}` : 'SLICK') : type === 'pinch' ? (lane >= 0 ? `PINCH → L${lane + 1}` : 'PINCH') : 'CREST');
    },
  };
}

/**
 * Order strip (03 §8.2): one pip per car in race order, the player's larger; a pip blinks while its car is
 * deslotted, dims when lapped and leaves when the car is eliminated. Pips move with `transform`.
 * @param {Document} doc
 * @param {number} n number of cars
 * @param {string[]} colors pip colour per car index
 * @param {number} me car index of the player
 * @returns {{ el: HTMLElement, set: (order: number[], cars: object[], meLaps: number, L: number) => void,
 *   knockout: (slot: number) => void }}
 */
export function buildOrder(doc, n, colors, me) {
  const root = el(doc, 'div.vh-order');
  const pips = [];
  const slotOf = new Int8Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const p = el(doc, `i.vh-pip${i === me ? '.is-me' : ''}`);
    p.style.setProperty('--c', colors[i] || '#FF3DAE');
    root.appendChild(p);
    pips.push(bind(p));
  }
  const ko = el(doc, 'b.vh-order__ko');
  root.appendChild(ko);
  const hKo = bind(ko);
  let koSlot = -2;
  return {
    el: root,
    set(order, cars, mePos, L) {
      const meP = cars[me] ? cars[me].p : 0;
      for (let k = 0; k < order.length; k++) {
        const ci = order[k];
        if (ci >= n) continue;
        const c = cars[ci];
        if (slotOf[ci] !== k) {
          slotOf[ci] = k;
          pips[ci].css('--slot', String(k));
        }
        pips[ci].cls('is-off', c.mode === 'DESLOTTED');
        pips[ci].cls('is-out', c.mode === 'ELIMINATED');
        pips[ci].cls('is-done', c.mode === 'FINISHED');
        pips[ci].cls('is-lapped', L > 0 && meP - c.p >= L);
      }
    },
    knockout(slot) {
      if (slot === koSlot) return;
      koSlot = slot;
      hKo.cls('is-on', slot >= 0);
      if (slot >= 0) hKo.css('--slot', String(slot));
    },
  };
}

/**
 * One gap chip: arrow, name of the other car, signed gap.
 * @param {Document} doc
 * @param {'ahead'|'behind'|'vs'} kind
 * @returns {{ el: HTMLElement, h: object, name: { set: (v: string) => void }, val: { set: (v: string) => void } }}
 */
export function buildGap(doc, kind) {
  const nameEl = el(doc, 'span.vh-gap__name');
  const valEl = el(doc, 'span.vh-gap__val');
  const root = el(doc, `div.vh-gap.vh-gap--${kind}`, null,
    icon(doc, kind === 'behind' ? ICONS.down : ICONS.up, 'vh-gap__ico'), nameEl, valEl);
  return { el: root, h: bind(root), name: text(doc, nameEl, ''), val: text(doc, valEl, '') };
}
