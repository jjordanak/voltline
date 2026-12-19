// Voltline UI — the achievements list (02 §9): 45 achievements, 143 tiers. Each row shows the tiers earned, the
// goal of the next tier with live progress, and what that tier pays (coins and any cosmetic). The hidden one reads
// "???" until it is earned. Tiers pay automatically; this screen only shows.

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { fmtInt, fmtDec1 } from '../components/format.js';
import { pageShell, sectionHead, fill } from './modeKit.js';

/**
 * An achievement value in its unit: seconds → "1,240 s", km → "52.3 km", counts → "37".
 * @param {number} v
 * @param {string} unit 'count' | 's' | 'km' (anything else reads as a count)
 * @returns {string}
 */
export function achAmount(v, unit) {
  if (unit === 's') return `${fmtInt(Math.floor(v))} s`;
  if (unit === 'km') return `${v >= 100 ? fmtInt(Math.floor(v)) : fmtDec1(Math.floor(v * 10) / 10)} km`;
  return fmtInt(Math.floor(v));
}

/**
 * Split the achievement list for the three filters.
 * @param {Object[]} list `achievementsView(save).list`
 * @param {'all'|'close'|'done'} filter close: not complete, nearest to its next tier first
 * @returns {Object[]}
 */
export function filterAchievements(list, filter) {
  if (filter === 'done') return list.filter((a) => a.complete);
  if (filter === 'close') return list.filter((a) => !a.complete && !a.hidden).sort((a, b) => b.fraction - a.fraction).slice(0, 12);
  return list;
}

/**
 * "300 coins + title "Rival Slayer"" for a tier.
 * @param {{coins:number, rewards:Array<{kind:string, name:string}>}} tier
 * @returns {string}
 */
export function tierRewardText(tier) {
  const parts = [`${fmtInt(tier.coins)} coins`];
  for (const r of tier.rewards || []) parts.push(r.kind === 'title' ? `title "${r.name}"` : `${r.name} ${{ rail: 'rail glow', spark: 'sparks' }[r.kind] || r.kind}`);
  return parts.join(' + ');
}

/**
 * Register the 'achievements' screen.
 * @param {Object} ui
 * @returns {void}
 */
export function registerAchievements(ui) {
  const M = ui.meta;
  ui.registerScreen('achievements', (ctx, params) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Awards', cls: 'vm-ach' });
    let filter = ['all', 'close', 'done'].includes(params.filter) ? params.filter : 'all';
    const tabs = c.tabs({ items: [{ id: 'all', label: 'All' }, { id: 'close', label: 'Closest' }, { id: 'done', label: 'Complete' }], active: filter,
      onChange: (id) => { filter = id; shell.scroll.scrollTop = 0; ctx.sound('nav'); render(); } });

    function row(a) {
      const next = a.next;
      const numerals = h('span.vm-ach__tiers', { role: 'img', 'aria-label': `${a.paid} of ${a.maxTier} tiers` },
        ...a.tiers.map((t) => h('i', { class: t.paid ? 'is-on' : '' }, t.numeral)));
      const accent = a.complete ? 'var(--vl-green)' : 'var(--vl-coin)';
      return h('article', { class: ['vm-ach__row', a.complete ? 'is-done' : '', a.hidden ? 'is-hidden' : ''], style: { '--accent': accent } },
        h('span.vm-ach__icon', null, icon(a.complete ? 'check' : (a.hidden ? 'lock' : 'trophy'))),
        h('div.vm-ach__main', null,
          h('div.vm-ach__top', null, h('span.vl-display.vl-d-s.vl-1l', null, a.name), numerals),
          h('p.vm-ach__goal', null, a.hidden ? 'A hidden award. You will know it when it happens.'
            : (a.complete ? `${a.tiers[a.tiers.length - 1].goal}. Every tier earned.` : next.goal)),
          a.complete || a.hidden ? null : h('div.vm-ach__prog', null,
            c.bar({ value: a.fraction, accent, label: `${a.name} progress` }),
            h('span.vm-ach__num', null, `${achAmount(a.value, a.unit)} / ${achAmount(a.nextAt, a.unit)}`)),
          a.complete ? h('span.vm-ach__reward', null, icon('coin'), `${fmtInt(a.coinsPaid)} coins earned`)
            : (a.hidden ? null : h('span.vm-ach__reward', null, icon('coin'), `Tier ${next.numeral} pays ${tierRewardText(next)}`))));
    }

    function render() {
      const save = ctx.save();
      const v = M.achievementsView(save);
      const list = filterAchievements(v.list, filter);
      fill(shell.right, c.walletChip({ coins: save.wallet.coins }));
      fill(shell.wrap,
        h('div.vm-ach__sum', null,
          h('div.vl-stat', null, h('span.vl-caption', null, `Tiers · of ${fmtInt(v.tiersTotal)}`), h('span.vl-stat__v', null, fmtInt(v.tiersPaid)),
            c.bar({ value: v.tiersPaid / Math.max(1, v.tiersTotal), accent: 'var(--vl-coin)', label: 'Tiers earned' })),
          h('div.vl-stat', null, h('span.vl-caption', null, `Coins · of ${fmtInt(v.coinsTotal)}`), h('span.vl-stat__v.vl-coin-c', null, fmtInt(v.coinsPaid)),
            c.bar({ value: v.coinsPaid / Math.max(1, v.coinsTotal), accent: 'var(--vl-coin)', label: 'Award coins earned' }))),
        tabs,
        sectionHead(filter === 'all' ? `All ${v.count} awards` : (filter === 'close' ? 'Closest to a tier' : `${fmtInt(v.completed)} complete`),
          'Tiers pay by themselves'),
        list.length ? h('div.vm-list.vm-ach__list', null, ...list.map(row))
          : c.emptyState({ icon: 'trophy', title: filter === 'done' ? 'None complete yet' : 'Nothing here', text: filter === 'done' ? 'An award is complete when its last tier is earned. The closest ones are under Closest.' : '' }));
    }
    render();
    return { el: shell.root, refresh: render };
  }, { backdrop: null });
}
