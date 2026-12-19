// Voltline UI — garage, mastery tab (02 §3.5): the car's odometer, its mastery level, the five levels with their
// rewards and how far away each one is. Mastery never changes performance.

import { h } from '../../components/dom.js';
import { icon } from '../../components/icons.js';
import { fmtInt, fmtDec1 } from '../../components/format.js';
import { note } from '../modeKit.js';

/**
 * The reward of a mastery level as text: "300 coins", "Nib Works livery", "Nib Master livery and title".
 * @param {{coins:number, cosmetics:Array<{kind:string, name:string}>}} level a `masteryRewards` row
 * @returns {string}
 */
export function masteryRewardText(level) {
  const parts = [];
  if (level.coins > 0) parts.push(`${fmtInt(level.coins)} coins`);
  const liv = level.cosmetics.filter((x) => x.kind === 'livery');
  const titles = level.cosmetics.filter((x) => x.kind === 'title');
  for (const l of liv) parts.push(`${l.name} livery`);
  for (const t of titles) parts.push(`title "${t.name}"`);
  return parts.join(' and ') || 'Nothing';
}

/**
 * Build the mastery tab.
 * @param {Object} g garage controller
 * @returns {HTMLElement}
 */
export function renderMastery(g) {
  const { M, c } = g;
  const save = g.save();
  const v = M.masteryView(save, g.carId());
  const km = (m) => (m >= 100000 ? fmtInt(m / 1000) : fmtDec1(m / 1000));

  const head = h('div.vm-mast__head', null,
    h('div.vm-mast__lv', { 'aria-label': `Mastery level ${v.level} of ${v.maxLevel}` }, h('b.vl-display', null, String(v.level)), h('span.vl-caption', null, `of ${v.maxLevel}`)),
    h('div.vm-mast__main', null,
      h('span.vl-caption', null, `${v.name} mastery`),
      h('span.vl-display.vl-d-m.vl-1l', null, v.levelName),
      c.bar({ value: v.fraction, accent: 'var(--vl-arc)', label: 'Progress to the next mastery level' }),
      h('span.vm-mast__sub', null, v.complete ? `${km(v.odoM)} km driven. Every level reached.`
        : `${km(v.odoM)} km driven · ${km(v.toNextM)} km to ${v.next.name}`)));

  const levels = h('ol.vm-mast__levels', null, ...v.levels.map((L) => {
    const state = L.reached ? 'done' : (v.next && L.level === v.next.level ? 'next' : 'far');
    return h('li', { class: `vm-mast__row is-${state}` },
      h('span.vm-mast__n', null, L.reached ? icon('check') : String(L.level)),
      h('span.vm-mast__text', null,
        h('span.vm-mast__name', null, L.name),
        h('span.vm-mast__reward', null, masteryRewardText(L))),
      h('span.vm-mast__at', null, L.reached ? 'Earned' : `${fmtInt(L.km)} km`));
  }));

  return h('div.vm-tab.vm-tab--mastery', null,
    head,
    levels,
    h('div.vm-mast__nums', null,
      h('div.vl-stat', null, h('span.vl-caption', null, 'Events'), h('span.vl-stat__v', null, fmtInt(v.events))),
      h('div.vl-stat', null, h('span.vl-caption', null, 'Wins'), h('span.vl-stat__v', null, fmtInt(v.wins)))),
    h('div.vm-mast__coins', null, c.meter({ label: 'Mastery coins', text: `${fmtInt(v.coinsEarned)} / ${fmtInt(v.coinsTotal)}`,
      value: v.coinsTotal > 0 ? v.coinsEarned / v.coinsTotal : 0, accent: 'var(--vl-coin)' })),
    note('info', 'Distance counts in every finished event except Versus. Mastery never makes the car faster: it pays coins, liveries and a title.'));
}
