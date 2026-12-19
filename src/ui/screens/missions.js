// Voltline UI — daily missions and the streak panel (02 §8.2, §8.4): three goals for today with their progress
// and rewards, the one free swap a day, the all-three bonus, and the streak with its shields, the 7-day cycle and
// the streak track. Rewards are paid by the meta at the moment a mission completes; nothing is claimed here.

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { fmtInt } from '../components/format.js';
import { missionAmount } from './home.js';
import { pageShell, lockedBody, sectionHead, note, swatchStyle, refusalText, explain, confirmToast, applyMeta, fill } from './modeKit.js';

const DIFF = { E: { n: 1, accent: 'var(--vl-green)' }, M: { n: 2, accent: 'var(--vl-amber)' }, H: { n: 3, accent: 'var(--vl-pulse)' } };
const KIND_WORD = { paint: 'paint', rail: 'rail glow', spark: 'sparks', livery: 'livery', finish: 'finish', title: 'title' };

/**
 * What the streak panel says for a streak state (02 §8.4: before today's tick either "play today to keep your
 * streak" or "a shield will cover yesterday").
 * @param {Object} sv `streakView`
 * @returns {{text:string, kind:string, icon:string}}
 */
export function streakLine(sv) {
  switch (sv.state) {
    case 'locked': return { icon: 'lock', kind: '', text: 'The streak starts once Time Attack is unlocked.' };
    case 'new': return { icon: 'flame', kind: '', text: 'Complete one mission or finish the Daily Challenge to start a streak.' };
    case 'ticked': return { icon: 'check', kind: 'good', text: `Today is counted. Come back tomorrow for day ${fmtInt(sv.current + 1)}.` };
    case 'due': return { icon: 'flame', kind: 'warn', text: 'Play today to keep your streak: complete one mission or finish the Daily Challenge.' };
    case 'shield': return { icon: 'shield', kind: 'warn',
      text: `${sv.shieldsNeeded === 1 ? 'A shield will cover yesterday' : `${sv.shieldsNeeded} shields will cover the days you missed`}. Play today and the streak carries on.` };
    case 'broken': return { icon: 'flame', kind: '', text: 'The last streak has ended. Play today to start a new one. Nothing you earned is lost.' };
    case 'clock_back': return { icon: 'info', kind: 'warn', text: 'The device date is earlier than your last day played. The streak waits until the date catches up.' };
    default: return { icon: 'flame', kind: '', text: '' };
  }
}

/**
 * The streak panel: count, shields, what to do today, the 7-day cycle and the streak track.
 * @param {Object} ui
 * @param {Object} sv `streakView(save, today)`
 * @param {{compact?:boolean}} [o] compact: without the streak track (used on the Daily screen)
 * @returns {HTMLElement}
 */
export function streakPanel(ui, sv, o = {}) {
  const { c } = ui;
  const line = streakLine(sv);
  const shields = h('span.vm-shields', { role: 'img', 'aria-label': `${sv.shields} of ${sv.shieldsMax} shields` },
    ...Array.from({ length: sv.shieldsMax }, (_, i) => h('i', { class: i < sv.shields ? 'is-on' : '' }, icon('shield'))));
  const week = h('ol.vm-week', { 'aria-label': 'This 7-day cycle' }, ...sv.week.map((d) => h('li', {
    class: ['vm-week__day', d.done ? 'is-done' : '', d.today ? 'is-today' : ''],
    'aria-label': `Day ${d.cycleDay}: ${d.coins} coins${d.item ? `, ${d.item.name} ${KIND_WORD[d.item.kind] || ''}` : ''}${d.shield ? ', one shield' : ''}${d.done ? ', collected' : (d.today ? ', today' : '')}`,
  },
  h('span.vm-week__n', null, d.done ? icon('check') : String(d.cycleDay)),
  h('span.vm-week__coins', null, fmtInt(d.coins)),
  d.cycleDay === 7 ? h('span.vm-week__gift', null, icon(d.item ? 'palette' : 'coin'), icon('shield')) : null)));
  const next = sv.nextItem
    ? `Day 7 of this cycle also gives the ${sv.nextItem.name} ${KIND_WORD[sv.nextItem.kind] || 'item'} and one shield.`
    : 'Every streak item is yours. Day 7 now pays bonus coins and a shield.';
  const track = o.compact ? null : h('div.vm-strack', null,
    sectionHead('Streak track', `${fmtInt(sv.track.filter((t) => t.earned).length)} / ${sv.track.length} earned`),
    h('ol.vm-strack__list', null, ...sv.track.map((t) => h('li', { class: ['vm-strack__item', t.earned ? 'is-earned' : ''] },
      h('i.vm-strack__sw', { style: swatchStyle(t.id), 'aria-hidden': 'true' }),
      h('span.vm-strack__text', null, h('span.vm-strack__name', null, t.name), h('span.vm-strack__kind', null, `${KIND_WORD[t.kind] || t.kind} · cycle ${t.cycle}`)),
      t.earned ? icon('check', { title: 'Earned' }) : icon('lock', { title: 'Not earned yet' })))),
    note('info', 'One item for every seven streak days you complete, in this order. A broken streak delays the next one; it never takes anything back.'));
  return c.panel({ cls: 'vm-streak', accent: 'var(--vl-amber)' },
    h('div.vm-streak__head', null,
      h('span.vm-streak__flame', null, icon('flame')),
      h('div.vm-streak__count', null, h('b.vl-display', null, fmtInt(sv.effective)), h('span.vl-caption', null, sv.effective === 1 ? 'day streak' : 'day streak')),
      h('div.vm-streak__side', null, h('span.vl-caption', null, `Best ${fmtInt(sv.best)}`), shields)),
    line.text ? note(line.icon, line.text, line.kind) : null,
    sv.unlocked ? week : null,
    sv.unlocked ? h('p.vm-streak__next', null, sv.next ? `Next: day ${sv.next.cycleDay} pays ${fmtInt(sv.next.coins)} coins. ` : '', next,
      ' Shields cover missed days by themselves; they cannot be bought.') : null,
    track);
}

/**
 * The question asked before a swap that would throw progress away, or null when the mission has none yet.
 * @param {{shown:number, target:number, unit:string, diffName:string}} slot from `missionsView`
 * @returns {{title:string, text:string, ok:string, cancel:string, danger:boolean}|null}
 */
export function swapQuestion(slot) {
  if (!slot || !(Number(slot.shown) > 0)) return null;
  return {
    title: 'Swap this mission?',
    text: `Its progress (${missionAmount(slot.shown, slot.unit)} of ${missionAmount(slot.target, slot.unit)}) is lost, and today's one free swap is used. The new ${String(slot.diffName || '').toLowerCase()} mission starts from zero.`,
    ok: 'Swap', cancel: 'Keep it', danger: true,
  };
}

/**
 * Register the 'missions' screen.
 * @param {Object} ui
 * @returns {void}
 */
export function registerMissions(ui) {
  const M = ui.meta;
  ui.registerScreen('missions', (ctx) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Missions', cls: 'vm-missions' });

    async function swap(slot) {
      // a mission with progress is not thrown away on one tap (R2-UI-14)
      const ask = swapQuestion(slot);
      if (ask && !(await ctx.confirm(ask))) return;
      const out = applyMeta(ctx, (s) => M.rerollMission(s, slot.index, { today: ctx.today() }));
      if (out.ok) { ctx.sound('select'); confirmToast(ctx, 'Mission swapped', 'Its progress starts from zero', { icon: 'retry', accent: 'var(--vl-arc)' }); }
      else explain(ctx, 'Not swapped', refusalText(M, ctx.save(), out.reason, { feature: 'missions' }));
    }

    function card(slot, mv) {
      const d = DIFF[slot.diff] || DIFF.E;
      const canSwap = mv.current && mv.rerollAvailable && !slot.done;
      return h('article', { class: ['vm-mission', slot.done ? 'is-done' : ''], style: { '--accent': d.accent } },
        h('div.vm-mission__top', null,
          h('span.vm-mission__diff', null, c.pips({ total: 3, filled: d.n, accent: d.accent, label: `${slot.diffName} mission` }), h('span.vl-caption', null, slot.diffName)),
          h('span.vm-mission__scope.vl-caption', null, slot.scope === 'single' ? 'In one event' : 'Across today'),
          slot.done ? h('span.vm-mission__paid', null, icon('check'), 'Paid') : c.coins(slot.reward, { size: 'm', signed: true })),
        h('p.vm-mission__text', null, slot.text),
        h('div.vm-mission__prog', null,
          c.bar({ value: slot.fraction, accent: slot.done ? 'var(--vl-green)' : d.accent, label: slot.text }),
          h('span.vm-mission__num', null, `${missionAmount(slot.shown, slot.unit)} / ${missionAmount(slot.target, slot.unit)}`)),
        canSwap ? c.button({ label: 'Swap', kind: 'ghost', icon: 'retry', cls: 'vm-mission__swap', onClick: () => swap(slot),
          attrs: { 'aria-label': `Swap this mission for another ${slot.diffName.toLowerCase()} one (one free swap a day)` } }) : null);
    }

    function render() {
      const save = ctx.save();
      const today = ctx.today();
      fill(shell.right, c.walletChip({ coins: save.wallet.coins }));
      if (!M.isUnlocked(save, 'missions')) {
        fill(shell.wrap, lockedBody(ctx, 'missions', 'Three goals a day pay extra coins, and completing one keeps your streak alive.'));
        return;
      }
      const mv = M.missionsView(save, today);
      const sv = M.streakView(save, today);
      const left = mv.total - mv.completed;
      fill(shell.wrap, h('div.vm-cols', null,
        h('section', { 'aria-label': 'Today\'s missions' },
          sectionHead(mv.current ? 'Today' : 'An earlier day', `${fmtInt(mv.earned)} of ${fmtInt(mv.earned + mv.available)} coins earned`),
          !mv.current ? note('info', refusalText(M, save, 'stale'), 'warn') : null,
          mv.total === 0 ? note('info', 'Today\'s missions are drawn the next time you finish an event.') : null,
          h('div.vm-list', null, ...mv.slots.map((s) => card(s, mv))),
          mv.total ? h('div', { class: ['vm-bonus', mv.bonus.paid ? 'is-done' : ''] },
            h('span.vm-bonus__icon', null, icon(mv.bonus.paid ? 'check' : 'target')),
            h('span.vm-bonus__text', null, h('b', null, 'All three'), h('span', null, mv.bonus.paid ? 'Bonus paid' : (left === 0 ? 'Bonus on its way' : `${left} to go for the bonus`))),
            mv.bonus.paid ? null : c.coins(mv.bonus.coins, { signed: true })) : null,
          mv.total ? note('retry', mv.rerollAvailable ? 'One free swap today: replace a mission you do not fancy with another of the same difficulty.'
            : 'Today\'s free swap is used. Missions pay the moment they complete, and a new set arrives tomorrow.') : null),
        h('section', { 'aria-label': 'Streak' }, sectionHead('Streak'), streakPanel(ctx, sv))));
    }
    render();
    return { el: shell.root, refresh: render };
  }, { backdrop: null });
}
