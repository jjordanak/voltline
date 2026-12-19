// Voltline UI — the Daily Challenge card (02 §8.3, 03 §6): today's seeded event in a loaner car, its conditions
// and circuit, the three tiers with their targets and coins, today's best, the share text (03 §6.4), the last
// days, and the block the results screen shows after a Daily run.
//
// Seams: `app.dailyRef(dayKey)` → { parLap, parTime, edgeScore, rushCount } or a Promise of it (the REF bot in the
// loaner on the day's track; the card shows "surveying" until it arrives and the position targets at once);
// Start calls `meta.dailyAttemptStart`, writes the save, then `ui.startEvent({ kind: 'daily', dayKey, attempt })`.
// A `#d=` link is handed in through `ui.modes.receiveLink` (ghosts.js) and shows as a banner here.

import { h } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { fmtInt, fmtTime, MODE_NAMES } from '../components/format.js';
import { shareWithUi } from '../share.js';
import { decode } from '../../core/ghost/index.js';
import { streakLine } from './missions.js';
import { pageShell, lockedBody, sectionHead, note, compiledTrackMap, VENUE_NAMES, dayLabel, siteUrl, refusalText, explain, fill } from './modeKit.js';

const TIER_KEYS = ['bronze', 'silver', 'gold'];
const refCache = new Map();      // dayKey -> { state: 'pending' | 'ready' | 'none', ref }
let pendingLink = null;          // a #d= link opened at boot: { dayKey, points, name }

/**
 * Remember a `#d=` link so that the Daily card can show its banner (03 §6.4).
 * @param {{dayKey:string, points:number, name:string}|null} link from `meta.parseDailyLink`
 * @returns {void}
 */
export function setDailyLink(link) {
  pendingLink = link || null;
}

/**
 * A Daily target as the player reads it.
 * @param {{metric:string, pending:boolean}} targets from `dailyTargets`
 * @param {number|null} value the tier's threshold
 * @param {number} tier 1 bronze .. 3 gold
 * @param {number} fieldSize
 * @returns {string}
 */
export function dailyTargetText(targets, value, tier, fieldSize) {
  if (targets.metric === 'position') {
    if (tier === 3) return 'Win';
    return `Finish in the top ${value}${fieldSize ? ` of ${fieldSize}` : ''}`;
  }
  if (targets.pending || value === null || value === undefined) return 'Surveying the track…';
  if (targets.metric === 'lap') return `Lap in ${fmtTime(value)} or less`;
  if (targets.metric === 'passes') return `${fmtInt(value)} passes`;
  return `Score ${fmtInt(value)}`;
}

/**
 * Length of the day's event: "5 laps", "3 timed laps", "75 seconds".
 * @param {{mode:string, laps:(number|null), seconds:(number|null), pending:boolean}} shape from `dailyEventShape`
 * @returns {string}
 */
export function dailyLengthText(shape) {
  if (shape.seconds) return `${fmtInt(shape.seconds)} seconds`;
  if (shape.pending || !shape.laps) return 'Laps set by the survey';
  return shape.mode === 'TA' ? `${shape.laps} timed laps` : `${shape.laps} laps`;
}

function useRef(ui, dayKey, onReady) {
  let entry = refCache.get(dayKey);
  if (entry) return entry;
  entry = { state: 'none', ref: null };
  refCache.set(dayKey, entry);
  if (typeof ui.app.dailyRef !== 'function') return entry;
  entry.state = 'pending';
  Promise.resolve().then(() => ui.app.dailyRef(dayKey)).then((ref) => {
    entry.state = ref ? 'ready' : 'none';
    entry.ref = ref || null;
    onReady();
  }).catch((e) => { console.error(e); entry.state = 'none'; onReady(); });
  if (refCache.size > 4) refCache.delete(refCache.keys().next().value);
  return entry;
}

/**
 * The stored Daily best lap of `day` (`voltline.ghost.daily` holds one lap; a lap of another day is not that day's).
 * @param {Object} ui
 * @param {string} day day key
 * @returns {string|null} the payload, or null
 */
export function dailyLapOf(ui, day) {
  const p = ui.modes && ui.modes.ghosts ? ui.modes.ghosts.daily() : null;
  const d = p ? decode(p) : null;
  return d && d.ok && d.ghost.flags.daily && d.ghost.dayKey === day ? p : null;
}

function tierRows(ui, dv, targets, fieldSize) {
  const { c } = ui;
  return h('ol.vm-tiers', { 'aria-label': 'Tiers' }, ...dv.rewards.map((r) => {
    const reached = dv.tier >= r.tier;
    return h('li', { class: ['vm-tier', reached ? 'is-reached' : ''] },
      c.medal(r.tier, { size: 'm' }),
      h('span.vm-tier__text', null, h('span.vm-tier__name', null, r.name),
        h('span.vm-tier__goal', null, dailyTargetText(targets, targets[TIER_KEYS[r.tier - 1]], r.tier, fieldSize))),
      r.paid ? h('span.vm-tier__paid', null, icon('check'), 'Paid') : c.coins(r.coins, { signed: true }));
  }));
}

/**
 * Register the 'daily' screen and its results panel.
 * @param {Object} ui
 * @returns {void}
 */
export function registerDaily(ui) {
  const M = ui.meta;

  async function share(ctx, day) {
    const rec0 = ctx.save().daily.records[day];
    const spec = M.dailySpec(day);
    if (!rec0 || !spec) return;
    // a TA day sends the day's best lap as a ghost link (03 §6.4). It leaves through the same path as every other
    // shared lap (R2-UI-01): renamed, recorded as made on this device first, so beating it here never pays.
    let payload = null;
    if (spec.mode === 'TA') {
      const stored = dailyLapOf(ctx, day);
      const out = stored && ctx.modes.prepareShare ? await ctx.modes.prepareShare(stored) : null;
      payload = out ? out.payload : null;
    }
    const save = ctx.save();
    const text = M.dailyShareText(save.daily.records[day] || rec0, spec, { siteUrl: siteUrl(ctx.app), payload: payload || undefined, name: save.profile.name });
    await shareWithUi(ctx, { title: 'Voltline Daily', text }, { copied: 'Result copied', what: 'Your Daily result' });
  }

  ui.registerScreen('daily', (ctx) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Daily', cls: 'vm-daily' });
    let alive = true;

    function start() {
      const today = ctx.today();
      const out = M.dailyAttemptStart(ctx.save(), today);
      if (!out.ok) { explain(ctx, 'Cannot start', refusalText(M, ctx.save(), out.reason, { feature: 'dailyChallenge' })); return; }
      ctx.update(() => out.save);
      ctx.startEvent({ kind: 'daily', dayKey: today, attempt: out.attempt });
    }

    function render() {
      if (!alive) return;
      const save = ctx.save();
      const today = ctx.today();
      fill(shell.right, c.walletChip({ coins: save.wallet.coins }));
      if (!M.isUnlocked(save, 'dailyChallenge')) {
        fill(shell.wrap, lockedBody(ctx, 'dailyChallenge', 'One seeded event a day, the same for everyone, in a loaner car.'));
        fill(shell.foot);
        return;
      }
      const dv = M.dailyView(save, today);
      const spec = dv.spec;
      const info = M.dailyTrackInfo(today);
      const lanes = info.ok ? info.lanes : 3;
      const refEntry = useRef(ctx, today, render);
      const shape = M.dailyEventShape(spec, { lanes, parLap: refEntry.ref ? refEntry.ref.parLap : undefined });
      const targets = M.dailyTargets(spec, refEntry.ref, { fieldSize: shape.fieldSize });
      const car = M.carDef(spec.carId);
      const cond = spec.conditions;
      const rec = dv.record;
      const sv = M.streakView(save, today);
      const banner = pendingLink ? M.dailyLinkBanner(pendingLink, today) : null;
      const history = M.dailyHistory(save).filter((x) => x.day !== today).slice(0, 14);
      const surveying = refEntry.state === 'pending';

      const head = c.panel({ cls: 'vm-daily__card', accent: 'var(--vl-amber)' },
        h('div.vm-daily__top', null,
          h('div.vm-daily__facts', null,
            h('span.vl-caption', null, dayLabel(today)),
            c.title(MODE_NAMES[spec.mode] || spec.mode, c.sizeFor(MODE_NAMES[spec.mode] || spec.mode, 9, 'vl-d-l', 'vl-d-m'), 'h2'),
            h('div.vl-chips', null, c.modeChip(spec.mode), c.classBadge(spec.classId),
              c.chip(dailyLengthText(shape), { icon: shape.seconds ? 'stopwatch' : 'flag' }),
              c.chip(shape.fieldSize > 1 ? `${shape.fieldSize} cars · start last` : 'Solo', { icon: 'grid' }))),
          info.ok ? compiledTrackMap(info.track, { cls: 'vm-daily__map', label: 'Today\'s circuit' }) : null),
        h('div.vm-daily__loaner', null,
          h('span.vm-daily__caricon', null, icon('car')),
          h('span.vm-daily__cartext', null, h('b', null, `${car ? car.name : spec.carName} · loaner`),
            h('span', null, 'Every part at level 3, neutral tuning. Your own cars and upgrades do not count here.'))),
        cond ? h('div.vl-chips', null,
          c.chip(VENUE_NAMES[cond.venue] || cond.venue, { icon: 'map' }),
          c.chip(cond.grip >= 1 ? `${cond.gripName} track` : `${cond.gripName} track: ${Math.round((1 - cond.grip) * 100)}% less grip`,
            { icon: 'info', accent: cond.grip >= 1 ? null : 'var(--vl-amber)' }),
          c.chip(`${lanes} lanes`, { icon: 'lane-right' })) : null);

      const kv = (label, value) => h('div.vm-kv', null, h('span', null, label), h('b', null, value));
      const names = ['No medal', 'Bronze', 'Silver', 'Gold'];
      const best = rec && rec.finishes > 0 ? c.panel({ cls: 'vm-daily__best', accent: `var(--vl-medal-${Math.max(1, dv.tier)})` },
        h('div.vm-daily__besthead', null, c.medal(dv.tier, { size: 'm' }), h('span.vl-display.vl-d-s', null, h('span.vl-slant', null, `Today: ${dv.tierName}`))),
        kv('Best result', M.dailyMetricText(spec.mode, rec)),
        kv('Points (1,000 = the reference driver)', rec.points !== undefined ? fmtInt(rec.points) : '—'),
        kv('Tries', fmtInt(dv.attempts)),
        kv('First try', rec.first ? (names[rec.first.tier] || 'None') : 'Not finished'))
        : (dv.attempts > 0 ? note('info', `${dv.attempts} tr${dv.attempts === 1 ? 'y' : 'ies'} started today, none finished yet. A try counts from the moment you press Start.`) : null);

      fill(shell.wrap, h('div.vm-cols', null,
        h('div.vm-daily__main', null,
          banner ? note('flag', banner.text, banner.sameDay ? 'good' : 'warn') : null,
          head,
          dv.clockBack ? note('info', refusalText(M, save, 'clock_back'), 'warn') : null,
          best),
        h('div.vm-daily__side', null,
          sectionHead('Tiers', dv.coinsLeft > 0 ? `${fmtInt(dv.coinsLeft)} coins still to win` : 'All three paid'),
          tierRows(ctx, dv, targets, shape.fieldSize),
          surveying ? note('stopwatch', 'Surveying the track: the reference driver is setting today\'s targets in the loaner car.') : null,
          refEntry.state === 'none' && targets.pending ? note('info', 'Targets are set by the reference driver when the event loads.') : null,
          note('info', 'Unlimited tries. Each tier pays once a day, and reaching Gold pays all three. No purse, so a retry never costs you anything.'),
          dv.streakPending ? note('flame', sv.state === 'shield' ? streakLine(sv).text : 'Finishing today\'s Daily once counts for your streak, whatever the result.', 'good') : null,
          history.length ? sectionHead('Earlier days', `${fmtInt(dv.completedTotal)} finished · ${fmtInt(dv.goldTotal)} gold`) : null,
          history.length ? h('ol.vm-dhist', null, ...history.map((d) => h('li.vm-dhist__day', { 'aria-label': `${dayLabel(d.day, { short: true })}: ${d.tierName}${d.points !== undefined ? `, ${d.points} points` : ''}` },
            c.medal(d.tier, { size: 's' }),
            h('span.vm-dhist__date', null, dayLabel(d.day, { short: true }).split(' ').slice(1).join(' ')),
            h('span.vm-dhist__pts', null, d.points !== undefined ? fmtInt(d.points) : '·')))) : null)));

      const canShare = !!(rec && rec.finishes > 0);
      shell.foot.className = `vm-footslot vm-foot ${canShare ? 'vm-foot--2' : ''}`;
      fill(shell.foot,
        canShare ? c.button({ label: 'Share', kind: 'secondary', icon: 'share', onClick: () => share(ctx, today) }) : null,
        c.button({ label: dv.attempts > 0 ? `Try ${fmtInt(dv.attempts + 1)}` : 'Start', kind: 'primary', icon: 'play', disabled: !dv.canStart,
          onClick: start, attrs: { 'data-autofocus': '' } }),
        !dv.canStart ? h('p.vm-foot__note', null, dv.clockBack ? 'Waiting for the device date to catch up.' : 'Not available right now.') : null);
    }
    render();
    return { el: shell.root, refresh: render, destroy: () => { alive = false; } };
  }, { backdrop: null });

  // After a Daily run: the tier reached, points, the first-try record and the share button (03 §6.4).
  ui.registerResultsPanel('daily', (payload, ctx) => {
    if (payload.kind !== 'daily') return null;
    const bd = payload.commit && payload.commit.breakdown ? payload.commit.breakdown.daily : null;
    if (!bd || bd.skipped) return null;
    const { c } = ctx;
    const save = ctx.save();
    const rec = save.daily.records[bd.day];
    const names = ['No medal', 'Bronze', 'Silver', 'Gold'];
    const first = rec && rec.first ? rec.first : null;
    return c.panel({ cls: 'vm-respanel vm-respanel--daily', accent: 'var(--vl-amber)' },
      h('div.vm-respanel__head', null, c.medal(bd.tier, { size: 'l' }),
        h('div', null, h('span.vl-caption', null, `Daily · ${dayLabel(bd.day, { short: true })} · try ${fmtInt(bd.attempt || (rec ? rec.attempts : 1))}`),
          h('div.vl-display.vl-d-m', null, h('span.vl-slant', null, names[bd.tier] || 'No medal')),
          h('span.vl-body-s.vl-t2', null, bd.improved ? 'A new best for today.' : `Today's best stays ${names[bd.bestTier] || 'No medal'}.`))),
      h('div.vl-stats', null,
        h('div.vl-stat', null, h('span.vl-caption', null, 'Points'), h('span.vl-stat__v', null, bd.points !== undefined ? fmtInt(bd.points) : '—')),
        h('div.vl-stat', null, h('span.vl-caption', null, 'First try'), h('span.vl-stat__v', null, first ? (names[first.tier] || 'None') : 'None')),
        h('div.vl-stat', null, h('span.vl-caption', null, 'Tiers'), h('span.vl-stat__v', null, bd.newTiers && bd.newTiers.length ? `+${fmtInt(bd.newTiers.length)}` : '+0'))),
      bd.refMissing ? note('info', 'Targets were not available for this run, so the medal came from the event itself.') : null,
      h('div.vm-actions', null,
        c.button({ label: 'Share', kind: 'secondary', icon: 'share', onClick: () => share(ctx, bd.day) }),
        c.button({ label: 'Daily card', kind: 'secondary', icon: 'calendar', onClick: () => ctx.go('daily', {}, { replace: true }) })));
  }, { order: 30 });
}
