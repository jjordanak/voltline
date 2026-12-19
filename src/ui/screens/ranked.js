// Voltline UI — the ranked ladder (03 §3, §8.8): where the player stands, the next race card with nothing hidden
// (track, laps, the five opponents with their ratings, the starting grid and the rating change for every finishing
// position), the standings, the season, and the rating panel on the results screen.
//
// Seams: Start → ui.startEvent({ kind: 'ranked', carId }) (the session builds the race from `rankedCard`, writes the
// pending key and commits with context 'ranked'); `ui.modes.rankedNotice({ action: 'forfeit' | 'no_contest',
// summary })` after `rankedResume` at boot or a forfeit from the pause menu, shown on the next visit here.
// The results panel reads `payload.commit.breakdown.ranked` (the summary of `rankedApply`).
// Pause in a ranked race is this module's sheet (Resume / Settings / Forfeit): Forfeit calls `app.forfeitRace()`
// (apply `rankedForfeit`, delete the pending key, return `{ summary }`), or `app.quitRace()` when the app has none.

import { h, reducedMotion } from '../components/dom.js';
import { icon } from '../components/icons.js';
import { trackMap } from '../components/trackMap.js';
import { fmtInt, fmtSigned, ordinal } from '../components/format.js';
import { tierName } from '../components/labels.js';
import { compileTrack } from '../../core/index.js';
import { pageShell, lockedBody, sectionHead, note, compiledTrackMap, VENUE_NAMES, swatchStyle, fill } from './modeKit.js';

const DIV = ['III', 'II', 'I'];
let pendingNotice = null;
const genTracks = new Map();

/**
 * "Surge II" / "Volt" for a tier and division.
 * @param {number} tier 0..5
 * @param {number|null} division 0..2 (0 = III), null in Volt
 * @returns {string}
 */
export function rungLabel(tier, division) {
  return division === null || division === undefined ? tierName(tier) : `${tierName(tier)} ${DIV[division] || ''}`.trim();
}

/**
 * Progress inside the current rung, 0..1 (Spark III spans 600–999, every other division 50 points; Volt has none).
 * @param {{rung:number, next:({toGo:number}|null)}|null} rung from `rungOf`
 * @returns {number}
 */
export function rungFraction(rung) {
  if (!rung || !rung.next) return 1;
  const span = rung.rung === 0 ? 400 : 50;
  return Math.max(0, Math.min(1, 1 - rung.next.toGo / span));
}

/**
 * The standings rows shown on the results screen: two above and two below the player (03 §8.8).
 * @param {Object[]} rows `standings(save, today)`
 * @returns {Object[]}
 */
export function standingsStrip(rows) {
  const i = rows.findIndex((r) => r.isPlayer);
  if (i < 0) return [];
  const from = Math.max(0, Math.min(rows.length - 5, i - 2));
  return rows.slice(from, from + 5);
}

/**
 * The rows of the Standings tab. Once placement is done they are `standings()` as it comes. During placement
 * (03 §8.8: no rating and no tier until race 5) the player's row moves to the end, the drivers are numbered
 * 1..n among themselves and nobody carries the "Next: n to go" tag: `standings()` ranks count the player's slot,
 * so a gap in the numbers (18, 20) would give away the player's place, rating bracket and tier (R1-UI-08).
 * @param {Object[]} all `standings(save, today)`, best first
 * @param {boolean} hidden true while placement is running
 * @returns {Object[]} copies; the player's row has `rank` null while hidden
 */
export function standingsRows(all, hidden) {
  if (!hidden) return all;
  const ai = all.filter((r) => !r.isPlayer).map((r, i) => ({ ...r, rank: i + 1, next: false, toGo: 0 }));
  const me = all.filter((r) => r.isPlayer).map((r) => ({ ...r, rank: null, next: false, toGo: 0 }));
  return [...ai, ...me];
}

function cardTrackMap(card) {
  const t = card.track;
  if (t.kind === 'layout') return trackMap(t.spec, { cls: 'vm-rcard__map', label: `Circuit: ${t.name}` });
  let compiled = genTracks.get(t.key);
  if (!compiled) {
    try { compiled = compileTrack(t.spec.def); } catch (e) { compiled = null; }
    if (genTracks.size > 3) genTracks.delete(genTracks.keys().next().value);
    genTracks.set(t.key, compiled);
  }
  return compiledTrackMap(compiled, { cls: 'vm-rcard__map', label: 'Circuit: a generated track' });
}

function chips(ui, pairs) {
  return h('ol.vm-rk__chips', { 'aria-label': 'Each opponent: rating, how often you are expected to beat them, and the outcome' },
    ...pairs.map((p, i) => h('li', { class: ['vm-rk__chip', p.won ? 'is-won' : 'is-lost'], style: { '--i': String(i) } },
      h('span.vm-rk__mark', null, icon(p.won ? 'check' : 'close')),
      h('span.vm-rk__who', null, h('b', null, p.name), h('span', null, `${fmtInt(p.r)} · expected ${Math.round(p.e * 100)}%`)),
      h('span.vm-rk__out', null, p.won ? 'Ahead' : 'Behind'))));
}

function noticePanel(ui, n) {
  const { c } = ui;
  if (n.action === 'no_contest') {
    return c.panel({ cls: 'vm-rk__notice', accent: 'var(--vl-arc)' }, h('div.vl-display.vl-d-s', null, h('span.vl-slant', null, 'No contest')),
      h('p.vl-body-s', null, 'Your last ranked race was interrupted before the finish. It was not counted, and the same race is waiting below. One interruption a day is forgiven; a second one is a forfeit.'));
  }
  const s = n.summary || {};
  return c.panel({ cls: 'vm-rk__notice', accent: 'var(--vl-red)' },
    h('div.vm-rk__forfeit', null, h('span.vl-display.vl-d-m', null, h('span.vl-slant', null, 'Forfeit')), h('b.vl-display.vl-d-m.vl-red-c', null, fmtSigned(s.delta || 0))),
    h('p.vl-body-s', null, 'The last ranked race was left before the finish, which counts as last place. There is no restart in ranked.'),
    s.pairs && s.pairs.length ? chips(ui, s.pairs) : null);
}

/**
 * Register the 'ranked' screen, its results panel and `ui.modes.rankedNotice`.
 * @param {Object} ui
 * @returns {void}
 */
export function registerRanked(ui) {
  const M = ui.meta;
  ui.modes.rankedNotice = (notice) => { pendingNotice = notice && notice.action ? notice : null; };

  // ---- pause during a ranked race: there is no restart, and leaving is a forfeit (03 §3.4, §3.8) ----
  ui.modes.pauseVariants.ranked = (ctx, params, spec) => {
    const { c, app } = ctx;
    const save = ctx.save();
    // the save does not change during the race, so this is the card being raced
    const card = M.rankedCard(save, ctx.today(), spec.carId || save.garage.current);
    const stake = card.ok ? card.deltaByPos[card.deltaByPos.length - 1] : null;
    const cost = stake === null ? 'last place' : `last place, ${fmtSigned(stake)} rating`;
    let busy = false;
    const resume = () => {
      if (busy) return;
      busy = true;
      ctx.closeSheet(undefined, { silent: true });   // 'resume' is this action's one sound (R2-UI-16)
      ctx.sound('resume');
      if (app.resumeRace) app.resumeRace();
    };
    const forfeit = async () => {
      if (busy) return;
      const ok = await ctx.confirm({ title: 'Forfeit this race?', danger: true, ok: 'Forfeit', cancel: 'Keep racing',
        text: `A forfeit counts as ${cost}. It pays no coins and this race cannot be run again.` });
      if (!ok) return;
      busy = true;
      ctx.closeSheet();
      let out = null;
      if (typeof app.forfeitRace === 'function') out = app.forfeitRace();
      else if (app.quitRace) app.quitRace();
      if (out && out.summary) ui.modes.rankedNotice({ action: 'forfeit', summary: out.summary });
      ctx.showMenus();
    };
    const name = card.ok && card.track.name ? card.track.name : 'Ranked race';
    return {
      modal: true,
      onBack: () => { resume(); return true; },
      el: h('div.vl-pause.vm-rpause', null,
        h('div.vl-pause__head', null, h('span.vl-caption', null, icon('pause'), ' Paused · Ranked'), c.title(name, c.sizeFor(name, 14), 'h2')),
        note('info', `There is no restart in ranked. Leaving now is a forfeit: ${cost}.`, 'warn'),
        h('div.vl-pause__actions', null,
          c.button({ label: 'Resume', kind: 'primary', icon: 'play', wide: true, onClick: resume, attrs: { 'data-autofocus': '' } }),
          c.button({ label: 'Settings', kind: 'secondary', icon: 'sliders', wide: true, onClick: () => ctx.openSheet('settings', { inRace: true }) }),
          c.button({ label: 'Forfeit', kind: 'danger', icon: 'close', wide: true, onClick: forfeit }))),
    };
  };

  ui.registerScreen('ranked', (ctx, params) => {
    const { c } = ctx;
    const shell = pageShell(ctx, { title: 'Ranked', cls: 'vm-ranked' });
    let tab = ['race', 'standings', 'season'].includes(params.tab) ? params.tab : 'race';
    let carId = null;
    let cardKey = '';
    let card = null;
    let notice = null;
    const tabs = c.tabs({ items: [{ id: 'race', label: 'Next race' }, { id: 'standings', label: 'Standings' }, { id: 'season', label: 'Season' }], active: tab,
      onChange: (id) => { tab = id; shell.scroll.scrollTop = 0; ctx.sound('nav'); render(); } });

    function head(save, rv) {
      const placed = rv.placement.done;
      const frac = placed ? rungFraction(rv.rung) : (rv.placement.race - 1) / rv.placement.of;
      return c.panel({ cls: 'vm-rk__head', accent: placed ? `var(--vl-tier-${rv.tier})` : 'var(--vl-violet)' },
        h('div.vm-rk__id', null,
          placed ? c.tierBadge(rv.tier, { size: 'l' }) : h('span.vm-rk__q', { 'aria-hidden': 'true' }, '?'),
          h('div.vm-rk__idtext', null,
            h('span.vl-caption', null, placed ? `Rank ${rv.rank} of 25` : 'Placement races'),
            // during placement the caption already says "Placement races": the big line is just "1 / 5" (R1-UI-09)
            h('span.vl-display.vl-d-l.vl-1l', null, placed ? rungLabel(rv.tier, rv.division) : `${rv.placement.race} / ${rv.placement.of}`),
            h('span.vm-rk__rating', null, placed ? [h('b.vl-num', null, fmtInt(rv.rating)), ' rating'] : 'Your tier appears after race 5'))),
        h('div.vm-rk__prog', null,
          rv.showStreak ? c.chip(`${rv.streak} gains in a row`, { icon: 'flame', accent: 'var(--vl-amber)', cls: 'vm-rk__streak' }) : null,
          c.bar({ value: frac, accent: placed ? `var(--vl-tier-${rv.tier})` : 'var(--vl-violet)', label: placed ? 'Progress to the next division' : 'Placement progress' }),
          h('div.vm-rk__next', null,
            h('span', null, placed ? (rv.rung && rv.rung.next ? `${fmtInt(rv.rung.next.toGo)} to ${rv.rung.next.label}` : 'Top tier: hold your rank')
              : `Race ${rv.placement.race} of ${rv.placement.of} · big rating steps (K ${rv.K})`),
            rv.nextTarget && placed ? h('span', null, `Next ahead: ${rv.nextTarget.name}, ${fmtInt(rv.nextTarget.toGo)} to go`) : null)));
    }

    function raceTab(save, rv) {
      const owned = M.CAR_IDS.filter((id) => save.garage.cars[id]);
      if (!carId || !owned.includes(carId)) carId = save.garage.current;
      const key = `${save.ranked.races}:${carId}:${ctx.today()}:${save.ranked.rating}`;
      if (key !== cardKey) { card = M.rankedCard(save, ctx.today(), carId); cardKey = key; }
      if (!card.ok) return h('div', null, note('info', card.reason === 'no_track' ? 'No track is open for ranked yet. Finish more of the career first.' : 'Pick a car you own to see the next race.', 'warn'));
      const t = card.track;
      const cardName = t.name ? `${t.name}${t.reverse ? ' · reverse' : ''}` : 'Generated circuit';
      const car = M.carDef(card.carId);
      const byId = new Map(card.opponents.map((o) => [o.id, o]));
      const grid = h('ol.vm-rgrid', { 'aria-label': 'Starting grid, pole first' }, ...card.grid.map((id, i) => {
        if (id === M.RANKED_PLAYER_ID) {
          return h('li.vm-rgrid__row.is-me', null, h('span.vm-rgrid__pos', null, `P${i + 1}`),
            h('span.vm-rgrid__who', null, h('b', null, save.profile.name), h('span', null, `${car.name} · your upgrades and tuning`)),
            h('span.vm-rgrid__r', null, rv.placement.done ? fmtInt(card.rating) : 'You'));
        }
        const o = byId.get(id);
        return h('li', { class: ['vm-rgrid__row', o.nemesis ? 'is-nemesis' : ''] }, h('span.vm-rgrid__pos', null, `P${i + 1}`),
          h('span.vm-rgrid__who', null, h('b', null, c.tierBadge(o.tier, { size: 's' }), ' ', o.name, o.nemesis ? h('span.vm-rgrid__tag', null, 'Nemesis') : null),
            h('span', null, `${M.carDef(o.carId).name} · you finish ahead ${Math.round(o.e * 100)}%`)),
          h('span.vm-rgrid__r', null, fmtInt(o.r)));
      }));
      const deltas = h('ol.vm-rdelta', { 'aria-label': 'Rating change by finishing position' }, ...card.deltaByPos.map((d, i) => h('li', { class: d > 0 ? 'is-up' : (d < 0 ? 'is-down' : '') },
        h('span.vl-caption', null, ordinal(i + 1)), h('b', null, fmtSigned(d)))));
      const carPick = owned.length > 1 ? h('div.vl-carpick', { role: 'radiogroup', 'aria-label': 'Car' }, ...owned.map((id) => {
        const d = M.carDef(id);
        const b = h('button', { type: 'button', role: 'radio', class: 'vl-carpick__opt', 'aria-checked': String(id === carId) },
          h('span.vl-display.vl-d-s.vl-1l', null, d.name), h('span.vl-caption', null, `${d.classId} · PR ${fmtInt(M.carRating(save, id))}`));
        b.addEventListener('click', () => { carId = id; ctx.sound('select'); render(); });
        return b;
      })) : null;
      return h('div.vm-cols', null,
        h('div', null,
          notice ? noticePanel(ctx, notice) : null,
          c.panel({ cls: 'vm-rcard', accent: `var(--vl-venue-${t.venue})` },
            h('div.vm-rcard__top', null,
              h('div.vm-rcard__facts', null,
                h('span.vl-caption', null, `Race ${fmtInt(card.n + 1)} · ${VENUE_NAMES[t.venue] || t.venue}`),
                // the track name may take two lines rather than lose "· reverse" to an ellipsis (R2-UI-10)
                h('h2', { class: `vl-display ${c.sizeFor(cardName, 13, 'vl-d-m', 'vl-d-s')} vl-2l`, title: cardName }, cardName),
                h('div.vl-chips', null, c.modeChip('RACE'), c.classBadge(card.classId), c.chip(`${card.laps} laps`, { icon: 'flag' }),
                  c.chip(`${card.fieldSize} cars · start P${card.playerGrid}`, { icon: 'grid' }))),
              cardTrackMap(card)),
            // FIX(review-meta) R2-META-01: the rivals copy the car's six levels, not their average.
            note('info', `Rivals drive class ${card.classId} cars with the same six part levels as yours. Lowest rating starts on pole. No pack assist.`)),
          carPick ? h('div.vm-rk__cars', null, sectionHead('Your car'), carPick,
            note('info', 'The car sets the class the rivals drive. The track and the drivers stay the same.')) : null),
        h('div', null,
          sectionHead('Rating change by finish', `K ${card.K}`),
          deltas,
          sectionHead('Starting grid', `Expected: you beat ${card.expected.toFixed(1)} of ${card.opponents.length}`),
          grid,
          note('info', 'This race is fixed by your save: no reroll and no restart. Leaving it is a forfeit and counts as last place; one interrupted race a day is forgiven.', 'warn')));
    }

    function standingsTab(save, rv) {
      // 03 §8.8: the player's tier and rating stay hidden until placement ends, as in the header (R1-UI-08); so
      // does the row's place in the rating order and the "to go" gap, which would give the rating away
      const hidden = !rv.placement.done;
      const rows = standingsRows(M.standings(save, ctx.today()), hidden);
      return h('div', null,
        sectionHead('Standings today', 'Wins this season: you – them'),
        h('ol.vm-stand', null, ...rows.map((r) => h('li', { class: ['vm-stand__row', r.isPlayer ? 'is-me' : '', r.next ? 'is-next' : '', r.nemesis ? 'is-nemesis' : ''] },
          h('span.vm-stand__rank', null, r.isPlayer && hidden ? '?' : String(r.rank)),
          r.isPlayer && hidden ? h('span.vl-tier.vl-tier--s', { style: { '--accent': 'var(--vl-violet)' }, role: 'img', 'aria-label': 'Tier appears after placement' }, h('b', null, '?')) : c.tierBadge(r.tier, { size: 's' }),
          h('span.vm-stand__name', null, h('b', null, r.isPlayer ? save.profile.name : r.name),
            r.next ? h('span.vm-stand__tag', null, `Next: ${fmtInt(r.toGo)} to go`) : (r.nemesis ? h('span.vm-stand__tag.is-bad', null, 'Nemesis') : (r.isRival ? h('span.vm-stand__tag', null, 'League rival') : null))),
          h('span.vm-stand__h2h', null, r.isPlayer ? '' : (r.h2h[0] + r.h2h[1] > 0 ? `${r.h2h[0]} – ${r.h2h[1]}` : '·')),
          h('span.vm-stand__r', null, r.isPlayer && hidden ? 'Placing' : fmtInt(r.rating))))),
        note('info', 'Driver ratings shift a little every day and more every month, so the order is never frozen.'));
    }

    function seasonTab(save, rv) {
      const sv = M.seasonView(save, ctx.today());
      const kv = (label, value) => h('div.vm-kv', null, h('span', null, label), h('b', null, value));
      // 03 §8.8: no rating and no tier anywhere until placement is done (R2-UI-02), so no peak rating or peak tier
      // either, and the season reward is told without the tier it would pay for now
      const placed = rv.placement.done;
      return h('div.vm-cols', null,
        h('div', null,
          sectionHead(`${sv.monthName || 'This'} season`, sv.daysLeft !== null ? `${sv.daysLeft} day${sv.daysLeft === 1 ? '' : 's'} left` : null),
          c.panel({ cls: 'vm-season', accent: 'var(--vl-violet)' },
            c.meter({ label: 'Races this season', text: sv.races < sv.minRaces ? `${fmtInt(sv.races)} of ${sv.minRaces}` : `${fmtInt(sv.races)} · ${sv.minRaces} needed`,
              value: Math.min(1, sv.races / sv.minRaces), accent: 'var(--vl-violet)' }),
            h('div.vm-season__reward', null,
              h('i.vm-season__sw', { style: sv.paint ? swatchStyle(sv.paint.id) : null, 'aria-hidden': 'true' }),
              h('div', null, h('b', null, sv.paint ? `${sv.paint.name} paint${sv.paint.owned ? ' (already yours)' : ''}` : 'Season paint'),
                h('span', null, placed ? `and ${fmtInt(sv.reward)} coins for a ${sv.tierName} peak` : 'and coins by your peak tier, shown once you are placed'))),
            note(sv.qualifies ? 'check' : 'info', sv.qualifies ? 'You have raced enough: the reward is paid when the month ends. A higher peak tier pays more.'
              : `Race ${sv.racesNeeded} more time${sv.racesNeeded === 1 ? '' : 's'} this month to earn the season reward.`, sv.qualifies ? 'good' : 'warn')),
          note('info', 'When the month ends, ratings above 1,100 move a quarter of the way back to it, and head-to-head records start again. Peak rating and peak tier are for life.')),
        h('div', null,
          sectionHead('Career on the ladder'),
          c.panel({ cls: 'vm-season__life', accent: 'var(--vl-arc)' },
            kv('Ranked races', fmtInt(rv.races)), kv('Wins', fmtInt(rv.wins)), kv('Peak rating', placed ? fmtInt(rv.peak) : 'After placement'),
            kv('Peak tier', placed ? tierName(rv.peakTier) : 'After placement'),
            kv('Best scalp', rv.bestScalp ? `${rv.bestScalp.name} · ${fmtInt(rv.bestScalp.r)}` : 'None yet'),
            kv('Nemesis', rv.nemesis ? `${rv.nemesis.name} · ${rv.nemesis.behind} time${rv.nemesis.behind === 1 ? '' : 's'} ahead` : 'Nobody'),
            kv('Seasons completed', fmtInt(sv.seasonsPlayed)))));
    }

    function render() {
      const save = ctx.save();
      fill(shell.right, c.walletChip({ coins: save.wallet.coins }));
      if (!M.isUnlocked(save, 'ranked')) {
        fill(shell.wrap, lockedBody(ctx, 'ranked', 'Rated races against the 24 drivers of the ladder, with a new season every month.'));
        fill(shell.foot);
        return;
      }
      const rv = M.rankedView(save, ctx.today());
      // a forfeit or no contest reported since the last draw (at boot, or from the pause sheet while this screen was under the race)
      if (pendingNotice) { notice = pendingNotice; pendingNotice = null; tab = 'race'; }
      tabs.setActive(tab);
      fill(shell.wrap, head(save, rv), tabs, tab === 'race' ? raceTab(save, rv) : (tab === 'standings' ? standingsTab(save, rv) : seasonTab(save, rv)));
      shell.foot.className = `vm-footslot ${tab === 'race' && card && card.ok ? 'vm-foot' : ''}`;
      fill(shell.foot, tab === 'race' && card && card.ok ? c.button({ label: 'Start ranked race', kind: 'primary', icon: 'play',
        sub: M.carDef(carId).name, attrs: { 'data-autofocus': '' }, onClick: () => {
          if (ctx.save().garage.current !== carId) ctx.update((x) => { const r = M.selectCar(x, carId); return r.ok ? r.save : x; });
          ctx.startEvent({ kind: 'ranked', carId });
        } }) : null);
    }
    render();
    return { el: shell.root, refresh: render };
  }, { backdrop: null });

  // ---- the rating change on the results screen (03 §8.8) ----
  ui.registerResultsPanel('ranked', (payload, ctx) => {
    if (payload.kind !== 'ranked') return null;
    const s = payload.commit && payload.commit.breakdown ? payload.commit.breakdown.ranked : null;
    if (!s || s.skipped || !s.pairs) return null;
    const { c } = ctx;
    const placing = !s.placement.done;
    const reveal = !!s.placement.revealed;
    const num = ctx.fmt.numCells(fmtInt(placing ? s.ratingAfter : s.ratingBefore), 'vm-rk__num');
    const delta = h('b', { class: ['vm-rk__delta', s.delta >= 0 ? 'is-up' : 'is-down'] }, fmtSigned(s.delta));
    const before = M.rungOf(s.ratingBefore, s.tierBefore);
    const bar = c.bar({ value: reveal ? 0 : rungFraction(before), accent: `var(--vl-tier-${s.tierAfter})`, label: 'Division progress' });
    const badge = h('span.vm-rk__badge', null, placing ? h('span.vm-rk__q', { 'aria-hidden': 'true' }, '?') : c.tierBadge(reveal ? s.tierAfter : s.tierBefore, { size: 'l' }));
    const label = h('span.vl-display.vl-d-m', null, h('span.vl-slant', null, placing ? `Placement ${s.placement.race} / ${s.placement.of}` : (reveal ? 'Placed' : rungLabel(s.tierBefore, s.divBefore))));
    const banner = h('div', { class: ['vm-rk__banner', s.promoted ? 'is-promo' : '', s.demoted ? 'is-demote' : ''] },
      s.promoted ? `Promoted: ${tierName(s.tierAfter)}` : (s.demoted ? `Down to ${tierName(s.tierAfter)}` : (reveal ? `You start in ${rungLabel(s.tierAfter, s.divAfter)}` : '')));
    const rows = standingsStrip(M.standings(ctx.save(), ctx.today()));
    const passed = s.pairs.length && s.delta > 0
      ? M.standings(ctx.save(), ctx.today()).filter((r) => !r.isPlayer && r.rating >= s.ratingBefore && r.rating < s.ratingAfter).map((r) => r.name) : [];
    const strip = placing ? null : h('div.vm-rk__strip', null,
      h('ol.vm-stand.vm-stand--strip', null, ...rows.map((r) => h('li', { class: ['vm-stand__row', r.isPlayer ? 'is-me' : ''] },
        h('span.vm-stand__rank', null, String(r.rank)), c.tierBadge(r.tier, { size: 's' }),
        h('span.vm-stand__name', null, h('b', null, r.isPlayer ? ctx.save().profile.name : r.name)), h('span.vm-stand__r', null, fmtInt(r.rating))))),
      passed.length ? h('p.vm-rk__passed', null, icon('chevron'), `You passed ${passed.slice(0, 2).join(' and ')}${passed.length > 2 ? ` and ${passed.length - 2} more` : ''}`) : null);
    const line = h('p.vm-rk__line', null, `Expected ${s.E.toFixed(1)} of ${s.N} · You beat ${s.S}`,
      s.nemesisBeaten ? h('b.vm-rk__nem', null, ' · Nemesis beaten') : null);
    const panel = c.panel({ cls: `vm-respanel vm-respanel--ranked ${placing ? 'is-placing' : ''}`, accent: 'var(--vl-violet)' },
      h('div.vm-rk__resid', null, badge, h('div.vm-rk__residtext', null, h('span.vl-caption', null, s.forfeit ? 'Forfeit' : `Finished ${ordinal(s.position)} of ${s.N + 1}`), label),
        placing ? null : h('div.vm-rk__resnum', null, num, delta)),
      chips(ctx, s.pairs), line,
      placing ? h('p.vl-body-s.vl-t2', null, `Your rating is still settling. The tier appears after race ${s.placement.of}.`) : bar,
      placing ? null : h('p.vm-rk__togo', null, s.rung && s.rung.next ? `${fmtInt(s.rung.next.toGo)} to ${s.rung.next.label}` : 'Volt: the top tier'),
      banner, strip);

    function settle() {
      if (panel.dataset.done) return;
      panel.dataset.done = '1';
      panel.classList.add('is-settled');
      if (!placing) {
        bar.style.setProperty('--v', rungFraction(s.rung).toFixed(4));
        bar.style.setProperty('--p', rungFraction(s.rung).toFixed(4));
        if (!reveal) { fill(badge, c.tierBadge(s.tierAfter, { size: 'l' })); fill(label, h('span.vl-slant', null, rungLabel(s.tierAfter, s.divAfter))); }
      }
    }
    function play() {
      if (reducedMotion() || placing) { ctx.fmt.setNumCells(num, fmtInt(s.ratingAfter)); settle(); return; }
      panel.classList.add('is-playing');
      const t1 = setTimeout(() => {
        panel.classList.add('is-rolling');
        let ticks = 0;
        // the tick climbs with each point gained and falls with each point lost (03 §8.9; R1-UI-03)
        const dir = s.delta < 0 ? -1 : 1;
        const roll = c.countUp(num, s.ratingBefore, s.ratingAfter, { ms: 1000, onTick: (v) => {
          if (ticks++ % 4 === 0) ctx.sound('rank.tick', { dir, step: Math.abs(v - s.ratingBefore) });
        } });
        bar.style.setProperty('--v', (s.tierAfter === s.tierBefore && s.divAfter === s.divBefore ? rungFraction(s.rung) : (s.delta > 0 ? 1 : 0)).toFixed(4));
        roll.done.then(() => {
          settle();
          if (s.promoted) ctx.stinger('promote');
          else if (s.demoted) ctx.sound('rank.demote');
          else if (s.divAfter !== s.divBefore || reveal) ctx.sound(reveal ? 'rank.reveal' : 'rank.division');
        });
        panel.addEventListener('pointerdown', () => { roll.finish(); settle(); }, { once: true });
      }, 1600);
      panel.addEventListener('pointerdown', () => { clearTimeout(t1); ctx.fmt.setNumCells(num, fmtInt(s.ratingAfter)); settle(); }, { once: true });
    }
    // the results screen reveals its "after" blocks late: start when this panel is really on show
    let tries = 0;
    const wait = () => {
      const seq = panel.closest('.vl-seq');
      if (panel.isConnected && (!seq || seq.classList.contains('is-in'))) { play(); return; }
      if (tries++ < 150) setTimeout(wait, 100); else settle();
    };
    setTimeout(wait, 50);
    return panel;
  }, { order: 10 });
}
