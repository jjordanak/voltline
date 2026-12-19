// Voltline UI — garage, upgrades tab (02 §4): six tracks, six levels each. Every row shows the level, the price
// and the PR gain; the open row shows the stats before → after, the PR change and why a purchase is not possible.

import { h } from '../../components/dom.js';
import { icon } from '../../components/icons.js';
import { fmtInt } from '../../components/format.js';
import { statBars, TRACK_STATS, TRACK_ICONS, coinReason, refusalText, explain, confirmToast, applyMeta, note } from '../modeKit.js';

/** Short track names for the six tiles. */
export const TRACK_SHORT = Object.freeze({ motor: 'Motor', tires: 'Tires', magnet: 'Magnet', brakes: 'Brakes', cap: 'Boost', chassis: 'Chassis' });

/**
 * The upgrade rows of a car as data: one per track with the texts the tab shows.
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {string} carId
 * @returns {Array<Object>} `upgradeOffer` rows plus { icon, feel, statIds, prGain, levelText, reason }
 *   `reason` is null when the next level can be bought, else the plain-word reason
 */
export function upgradeRows(M, save, carId) {
  return M.upgradeOffers(save, carId).map((o) => {
    let reason = null;
    if (o.maxed) reason = 'Top level reached. This part cannot be improved further.';
    else if (o.locked) reason = refusalText(M, save, 'locked', { feature: 'garage' });
    else if (!o.affordable) reason = coinReason(save, o.price);
    return {
      ...o, icon: TRACK_ICONS[o.track], feel: M.UPGRADE_INFO[o.track].feel, statIds: TRACK_STATS[o.track],
      prGain: o.maxed ? 0 : o.prAfter - o.pr,
      levelText: o.maxed ? `${M.LEVEL_NAMES[M.MAX_LEVEL - 1]} ${M.MAX_LEVEL} · max` : (o.level === 0 ? `Stock → ${o.levelName} 1` : `Level ${o.level} → ${o.levelName} ${o.nextLevel}`),
      reason,
    };
  });
}

/**
 * Which track is open when the tab is first shown: the one asked for, else the cheapest affordable, else the
 * first that is not maxed.
 * @param {Array<Object>} rows from `upgradeRows`
 * @param {string|null} wanted
 * @returns {string|null}
 */
export function defaultTrack(rows, wanted) {
  if (wanted && rows.some((r) => r.track === wanted)) return wanted;
  const can = rows.filter((r) => !r.maxed && r.affordable).sort((a, b) => a.price - b.price)[0];
  if (can) return can.track;
  const open = rows.find((r) => !r.maxed);
  return open ? open.track : (rows[0] ? rows[0].track : null);
}

/**
 * Build the upgrades tab.
 * @param {Object} g garage controller (see garage.js)
 * @returns {HTMLElement}
 */
export function renderUpgrades(g) {
  const { ui, M, c, state } = g;
  const save = g.save();
  const carId = g.carId();
  const def = M.carDef(carId);
  const rows = upgradeRows(M, save, carId);
  if (!state.upTrack || !rows.some((r) => r.track === state.upTrack)) state.upTrack = defaultTrack(rows, state.upTrack);
  const bought = rows.reduce((n, r) => n + r.level, 0);
  const pr = M.carRating(save, carId);
  const maxPr = M.ratingFor(carId, M.MAX_LEVEL);

  function buy(row) {
    const out = applyMeta(ui, (s) => M.buyUpgrade(s, carId, row.track, { today: ui.today() }));
    if (out.ok) {
      // the purchase sounds first; awards it completed follow, spaced (R2-UI-08); its own toast stays quiet
      ui.toasts.cue('purchase', {}, { first: true });
      confirmToast(ui, `${row.name} level ${out.level} fitted`, `PR ${fmtInt(out.prBefore)} → ${fmtInt(out.pr)} · ${fmtInt(out.price)} coins spent`, { icon: 'wrench', accent: 'var(--vl-volt)', silent: true });
      // the second half of "guided once" (02 §12): after the very first purchase, the tires
      const sv = ui.save();
      if (row.track === 'motor' && (sv.stats.upgradesBought || 0) === 1 && !sv.tutorial.tipsSeen.includes('garage.tires')) {
        const next = M.upgradeOffer(sv, carId, 'tires');
        if (next && next.level === 0 && next.affordable) {
          g.set({ upTrack: 'tires', guide: 'tires' });
          if (ui.tutorial) ui.tutorial.point('.vm-up__buy', { text: 'Then tires', id: 'garage.tires', place: 'below' });
          if (g.revealGuide) g.revealGuide(); else g.reveal('.vm-up__buy');
        }
      }
    } else {
      explain(ui, 'Not bought', refusalText(M, ui.save(), out.reason, { price: out.price, feature: 'garage' }));
    }
  }

  const tiles = h('div.vm-uptiles', { role: 'tablist', 'aria-label': 'Upgrade tracks' }, ...rows.map((r) => {
    const open = r.track === state.upTrack;
    const b = h('button', { type: 'button', role: 'tab', class: ['vm-uptile', r.maxed ? 'is-max' : '', !r.maxed && !r.affordable ? 'is-short' : ''],
      'aria-selected': String(open), dataset: { track: r.track },
      'aria-label': `${r.name}, level ${r.level} of ${M.MAX_LEVEL}${r.maxed ? ', maxed' : `, next level ${r.price} coins${r.affordable ? '' : ', not enough coins'}`}` },
    h('span.vm-uptile__top', null, h('span.vm-uptile__icon', null, icon(r.icon)), h('span.vm-uptile__name.vl-display.vl-1l', null, TRACK_SHORT[r.track] || r.name)),
    c.pips({ total: M.MAX_LEVEL, filled: r.level, pending: open && !r.maxed ? r.level + 1 : 0, label: `Level ${r.level} of ${M.MAX_LEVEL}` }),
    r.maxed ? h('span.vm-uptile__max', null, icon('check'), 'Max')
      : h('span.vm-uptile__price', null, icon('coin'), fmtInt(r.price)));
    b.addEventListener('click', () => { ui.sound('tap'); g.set({ upTrack: r.track }); g.reveal('.vm-up__buy'); });
    return b;
  }));

  const r = rows.find((x) => x.track === state.upTrack) || rows[0];
  // while the guide points at this row's Buy button, the panel keeps room for the caption under it (R1-UI-13)
  const guided = state.guide === r.track && !r.maxed && r.level === 0;
  const detail = h('div', { class: ['vm-up', r.maxed ? 'is-max' : '', guided ? 'is-guided' : ''], role: 'tabpanel', style: { '--accent': r.maxed ? 'var(--vl-green)' : 'var(--vl-arc)' } },
    h('div.vm-up__head', null,
      h('span.vm-up__main', null, h('span.vm-up__name.vl-display.vl-1l', null, r.name), h('span.vm-up__lvtext', null, r.levelText)),
      r.maxed ? c.chip('Max', { icon: 'check', accent: 'var(--vl-green)' })
        : h('span.vm-up__gain', { 'aria-label': `Performance rating ${r.pr} to ${r.prAfter}` }, h('span.vl-caption', null, 'PR'),
          h('span.vm-stat__was', null, fmtInt(r.pr)), ' → ', h('b', null, fmtInt(r.prAfter)), h('span.vm-stat__d', null, `+${fmtInt(r.prGain)}`))),
    h('p.vm-up__feel', null, r.feel),
    r.maxed ? null : statBars(ui, r.stats, r.statsAfter, { ids: r.statIds }),
    r.reason ? note(r.maxed ? 'check' : (r.locked ? 'lock' : 'info'), r.reason, r.maxed ? 'good' : 'warn') : null,
    r.maxed ? null : c.button({ label: `Buy ${r.levelName} ${r.nextLevel}`, kind: 'primary', price: r.price, wide: true, disabled: !!r.reason,
      cls: 'vm-up__buy', onClick: () => buy(r) }));

  return h('div.vm-tab.vm-tab--upgrades', null,
    tiles,
    detail,
    h('div.vm-carline', { role: 'group', 'aria-label': `Upgrade levels ${bought} of ${6 * M.MAX_LEVEL}. Performance rating ${pr}, ${maxPr} fully built.` },
      h('span.vm-carline__t', null, h('b', null, `${fmtInt(bought)} / ${6 * M.MAX_LEVEL}`), ' levels fitted'),
      c.bar({ value: bought / (6 * M.MAX_LEVEL), accent: 'var(--vl-arc)', label: 'Upgrade levels bought' }),
      h('span.vm-carline__t', null, 'PR ', h('b', null, fmtInt(pr)), ` of ${fmtInt(maxPr)}`)),
    note('info', `Upgrades are permanent and stay with the ${def.name}. Every class ${def.classId} car uses the same price list.`));
}
