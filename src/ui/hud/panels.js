// Voltline HUD — mode panels (01 §13, 03 §8.2): what each mode shows beyond the common instruments.
//   TA     medal targets with the next one called out
//   EDGE   chain multiplier and the heat of the present corner against the hot / cold marks
//   RUSH   pace level and the passes left to the next level
//   ELIM   cars left and the knockout rule
//   DUEL   the duel bar: gap to the rival from −3 s to +3 s
// Race and Versus have no panel. Every panel writes only what changed.

import { el, bind, text } from './dom.js';
import { fmtLap, fmtMult, fmtGapAbs } from './format.js';
import { medalOf, MEDAL_KEYS, MEDAL_LETTERS } from './timing.js';

const HEAT_FULL = 0.5;          // heat that fills the bar (hot is 0.25, cold 0.08: 01 §13.7)

function taPanel(doc, ctx) {
  const medals = ctx.medals;
  if (!medals) return null;
  const row = el(doc, 'div.vh-medals');
  const items = [];
  for (let m = 1; m <= 4; m++) {
    const t = medals[MEDAL_KEYS[m]];
    const node = el(doc, 'div.vh-medal', { 'data-m': String(m), title: t > 0 ? fmtLap(t).trim() : '' }, el(doc, 'b', { text: MEDAL_LETTERS[m] }));
    row.appendChild(node);
    items.push(bind(node));
  }
  const tgt = el(doc, 'div.vh-target');
  const tgtText = text(doc, tgt, '');
  const need = el(doc, 'div.vh-target.vh-target--need');
  const needText = text(doc, need, '');
  const root = el(doc, 'div.vh-panel.vh-panel--ta', null, row, tgt, need);
  const hTgt = bind(tgt);
  let lastBest = -1;
  return {
    el: root,
    update(cur, me) {
      const best = me.bestLap > 0 && (!(ctx.pb > 0) || me.bestLap < ctx.pb) ? me.bestLap : (ctx.pb > 0 ? ctx.pb : 0);
      if (best === lastBest) return;
      lastBest = best;
      const got = medalOf(best, medals);
      for (let m = 1; m <= 4; m++) {
        items[m - 1].cls('is-got', m <= got);
        items[m - 1].cls('is-next', m === got + 1);
      }
      if (got >= 4) {
        tgtText.set('ALL MEDALS');
        needText.set('');
      } else {
        const next = medals[MEDAL_KEYS[got + 1]];
        tgtText.set(`${MEDAL_KEYS[got + 1].toUpperCase()} ${fmtLap(next).trim()}`);
        needText.set(best > 0 ? `${fmtGapAbs(best - next)} TO GO` : 'NEXT MEDAL');
      }
      hTgt.attr('data-m', String(Math.min(4, got + 1)));
    },
  };
}

function edgePanel(doc) {
  const chain = el(doc, 'b.vh-chain');
  const chainText = text(doc, chain, '×1.0');
  const fill = el(doc, 'i.vh-heat__fill');
  const lab = el(doc, 'span.vh-heat__lab');
  const labText = text(doc, lab, 'HEAT');
  const bar = el(doc, 'div.vh-heat', null, fill, el(doc, 'i.vh-heat__mark.vh-heat__mark--cold'), el(doc, 'i.vh-heat__mark.vh-heat__mark--hot'));
  const root = el(doc, 'div.vh-panel.vh-panel--edge', null, el(doc, 'span.vh-cap', { text: 'CHAIN' }), chain, bar, lab);
  const h = bind(root);
  const hChain = bind(chain);
  const hFill = bind(fill);
  const hLab = bind(lab);
  let qHeat = -1;
  let lastM = -1;
  let labUntil = -1;
  return {
    el: root,
    update(cur, me, events) {
      const e = cur.edge;
      if (!e) return;
      if (e.M !== lastM) {
        if (lastM >= 0) hChain.pulse(e.M > lastM ? 'vh-punch' : 'vh-drop');
        lastM = e.M;
        chainText.set(fmtMult(e.M));
        h.cls('is-max', e.M >= 5);
      }
      const inCorner = e.corner >= 0;
      const q = Math.round(Math.min(1, (inCorner ? e.heat : 0) / HEAT_FULL) * 100);
      if (q !== qHeat) {
        qHeat = q;
        hFill.tf(`scaleX(${q / 100})`);
      }
      h.cls('is-hot', inCorner && e.heat >= 0.25);
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.type !== 'edgeCorner') continue;
        const hot = ev.heat >= 0.25;
        const cold = ev.heat < 0.08;
        labText.set(hot ? 'HOT +0.5' : cold ? 'COLD ×1' : 'KEPT');
        hLab.cls('is-hot', hot);
        hLab.cls('is-cold', cold);
        hLab.pulse('vh-flash');
        labUntil = cur.time + 1.2;
      }
      if (labUntil >= 0 && cur.time >= labUntil) {
        labUntil = -1;
        labText.set('HEAT');
        hLab.cls('is-hot', false);
        hLab.cls('is-cold', false);
      }
    },
  };
}

function rushPanel(doc) {
  const lv = el(doc, 'b.vh-rush__lv');
  const lvText = text(doc, lv, '1');
  const pips = [];
  const row = el(doc, 'div.vh-rush__pips');
  for (let i = 0; i < 4; i++) {
    const p = el(doc, 'i');
    row.appendChild(p);
    pips.push(bind(p));
  }
  const root = el(doc, 'div.vh-panel.vh-panel--rush', null, el(doc, 'span.vh-cap', { text: 'LEVEL' }), lv, row);
  const hLv = bind(lv);
  let lastCount = -1;
  let lastLevel = -1;
  return {
    el: root,
    update(cur) {
      const r = cur.rush;
      if (!r || r.count === lastCount) return;
      lastCount = r.count;
      const inLevel = r.count % 4;
      for (let i = 0; i < 4; i++) pips[i].cls('is-on', i < inLevel);
      if (r.level !== lastLevel) {
        if (lastLevel >= 0) hLv.pulse('vh-punch');
        lastLevel = r.level;
        lvText.set(String(r.level + 1));
      }
    },
  };
}

function elimPanel(doc) {
  const n = el(doc, 'b.vh-elim__n');
  const nText = text(doc, n, '');
  const root = el(doc, 'div.vh-panel.vh-panel--elim', null, n, el(doc, 'span.vh-cap', { text: 'LEFT · LAST AT THE LINE IS OUT' }));
  const hN = bind(n);
  let last = -1;
  return {
    el: root,
    update(cur) {
      const e = cur.elim;
      if (!e || e.alive === last) return;
      if (last >= 0) hN.pulse('vh-drop');
      last = e.alive;
      nText.set(String(e.alive));
    },
  };
}

function duelPanel(doc, ctx) {
  const marker = el(doc, 'i.vh-duel__me');
  const val = el(doc, 'span.vh-duel__val');
  const valText = text(doc, val, '');
  const bar = el(doc, 'div.vh-duel', null, el(doc, 'i.vh-duel__mid'), marker);
  const root = el(doc, 'div.vh-panel.vh-panel--duel', null,
    el(doc, 'span.vh-cap.vh-duel__rival', { text: ctx.rivalName || 'RIVAL' }), bar, el(doc, 'span.vh-cap.vh-duel__you', { text: 'YOU' }), val);
  const h = bind(root);
  const hMarker = bind(marker);
  let q = -999;
  return {
    el: root,
    /**
     * @param {number} lead seconds the player leads the rival by (negative = behind); NaN = unknown
     * @param {boolean} flash final lap within 1.0 s (03 §8.5)
     */
    setLead(lead, flash) {
      if (!(lead === lead)) return;
      const c = Math.max(-3, Math.min(3, lead));
      const nq = Math.round((c / 3) * 50);
      if (nq !== q) {
        q = nq;
        hMarker.tf(`translateX(${nq}%)`);
      }
      valText.set((lead < 0 ? '−' : '+') + fmtGapAbs(lead));
      h.cls('is-ahead', lead > 0.02);
      h.cls('is-behind', lead < -0.02);
      h.cls('is-flash', !!flash);
    },
    update() {},
  };
}

/**
 * Build the panel of a mode.
 * @param {Document} doc
 * @param {string} mode RACE | TA | ELIM | DUEL | EDGE | RUSH | VERSUS
 * @param {{ medals?: object|null, pb?: number, rivalName?: string }} ctx
 * @returns {{ el: HTMLElement, update: (cur: object, me: object, events: object[]) => void, setLead?: Function }|null}
 */
export function buildPanel(doc, mode, ctx) {
  if (mode === 'TA') return taPanel(doc, ctx);
  if (mode === 'EDGE') return edgePanel(doc);
  if (mode === 'RUSH') return rushPanel(doc);
  if (mode === 'ELIM') return elimPanel(doc);
  if (mode === 'DUEL') return duelPanel(doc, ctx);
  return null;
}
