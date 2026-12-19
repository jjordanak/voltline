// Voltline UI — the hub (02 §12 "three lit tiles" and the three hooks; 02 §15.1). Next career event as the hero,
// up to three goals each less than ten minutes away, and a grid of tiles. Engineer B's screens appear as tiles:
// ui.registerHubTile({ id, ... }) replaces the default tile with the same id (see registerDefaultHubTiles).

import { h } from '../components/dom.js';
import { logo } from '../components/logo.js';
import { icon, MODE_ICONS } from '../components/icons.js';
import { trackMap } from '../components/trackMap.js';
import { fmtInt, fmtDec1, MODE_NAMES, fmtPct, fmtLength } from '../components/format.js';
import { featureLockText, tierName } from '../components/labels.js';
import { nextCareerEvent, venueAccent, trackLabel } from './career.js';

/**
 * Mission progress amount in its unit ('count' | 'km' | 's' | 'pct').
 * @param {number} x
 * @param {string} unit
 * @returns {string}
 */
export function missionAmount(x, unit) {
  if (unit === 'km') return `${fmtDec1(x)}\u00a0km`;
  if (unit === 's') return `${Number.isInteger(x) ? fmtInt(x) : fmtDec1(x)}\u00a0s`;
  if (unit === 'pct') return `${fmtInt(x)}%`;
  return fmtInt(x);
}

/** The hub's car slot: the showroom car is framed in it, clear of every card (R1-UI-14). */
let carSlot = null;

/**
 * The free area of the hub where the showroom car stands, in CSS px (null when the hub is not on screen).
 * The app hands it to `renderer.showroomFrame(dt, drag, rect)` through `ui.modes.showroomRect()`.
 * @returns {{x:number, y:number, width:number, height:number}|null}
 */
export function hubShowroomRect() {
  if (!carSlot || !carSlot.isConnected) return null;
  const r = carSlot.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
}

function safe(fn, fallback = null) {
  try { return fn(); } catch (e) { return fallback; }
}

/**
 * The Ranked tile's line: tier and rating once placed; during placement only the race count, because 03 §8.8 hides
 * the rating and tier everywhere until race 5 is done (R2-UI-02), as the ranked header and results do.
 * @param {Object} M meta namespace
 * @param {Object} save
 * @param {string} today day key
 * @returns {string}
 */
export function rankedTileSub(M, save, today) {
  const rv = safe(() => M.rankedView(save, today));
  const pl = rv && rv.placement ? rv.placement : null;
  if (!pl || !pl.done) return `Placement ${pl ? pl.race : 1} / ${pl ? pl.of : M.RANKED_PLACEMENT_RACES || 5}`;
  return `${tierName(save.ranked.tier)} · ${fmtInt(save.ranked.rating)}`;
}

/**
 * The default hub tiles. Engineer B re-registers the same ids with real `sub` / `badge` functions if needed;
 * `screen` names are the contract: garage, missions, daily, timeAttack, ranked, versus, ghosts, achievements, profile.
 * @param {Object} ui
 * @returns {void}
 */
export function registerDefaultHubTiles(ui) {
  const M = ui.meta;
  const T = (tile) => ui.registerHubTile(tile);
  T({ id: 'career', label: 'Career', icon: 'map', screen: 'career', feature: 'career', order: 10, size: 'wide', accent: 'var(--vl-volt)',
    sub: (s) => `${fmtInt(M.totalStars(s))} / ${fmtInt(M.MAX_STARS)} stars · League ${M.highestLeague(s)} of 6` });
  T({ id: 'garage', label: 'Garage', icon: 'wrench', screen: 'garage', feature: 'garage', order: 20, accent: 'var(--vl-arc)',
    sub: (s) => { const car = M.carDef(s.garage.current); return car ? `${car.name} · PR ${fmtInt(M.carRating(s, car.id))}` : null; } });
  T({ id: 'daily', label: 'Daily', icon: 'calendar', screen: 'daily', feature: 'dailyChallenge', order: 30, accent: 'var(--vl-amber)',
    sub: (s, u) => safe(() => { const d = M.dailyView(s, u.today()); return d.finished ? `Best: ${d.tierName}` : (d.spec ? MODE_NAMES[d.spec.mode] : null); }),
    badge: (s, u) => safe(() => { const d = M.dailyView(s, u.today()); return d.canStart && !d.finished; }, false) });
  T({ id: 'missions', label: 'Missions', icon: 'target', screen: 'missions', feature: 'missions', order: 40, accent: 'var(--vl-green)',
    sub: (s, u) => safe(() => { const m = M.missionsView(s, u.today()); return m.total ? `${m.completed} / ${m.total} done` : 'New set daily'; }),
    badge: (s, u) => safe(() => { const m = M.missionsView(s, u.today()); return m.total > 0 && m.completed < m.total; }, false) });
  T({ id: 'timeAttack', label: 'Time Attack', icon: 'stopwatch', screen: 'timeAttack', feature: 'timeAttack', order: 50, accent: 'var(--vl-coin)',
    sub: (s) => { let n = 0; for (const [k, r] of Object.entries(s.timeAttack)) if (!/R:/.test(k)) n += r.medal; return `${fmtInt(n)} / 176 medals`; } });
  T({ id: 'ranked', label: 'Ranked', icon: 'rank', screen: 'ranked', feature: 'ranked', order: 60, accent: 'var(--vl-violet)',
    sub: (s, u) => rankedTileSub(M, s, u.today()) });
  T({ id: 'ghosts', label: 'Ghosts', icon: 'ghost', screen: 'ghosts', feature: 'ghostLinks', order: 70, accent: 'var(--vl-arc)',
    sub: () => 'Challenge links' });
  T({ id: 'versus', label: 'Versus', icon: 'users', screen: 'versus', feature: 'versus', order: 80, accent: 'var(--vl-pulse)',
    sub: () => 'Head to head' });
  T({ id: 'achievements', label: 'Awards', icon: 'trophy', screen: 'achievements', feature: null, order: 90, accent: 'var(--vl-coin)',
    sub: (s) => { let n = 0; for (const v of Object.values(s.achievements.paid)) n += v > 0 ? v : 0; return `${fmtInt(n)} / 143 tiers`; } });
  T({ id: 'profile', label: 'Profile', icon: 'user', screen: 'profile', feature: null, order: 100, accent: 'var(--vl-text-2)',
    sub: (s) => `${fmtPct(M.completion(s).pct / 100)} complete` });
}

/**
 * Up to three short goals for the hub (02 §12 "three hooks"): rival gate, next car, closest mission.
 * @param {Object} ui
 * @param {Object} save
 * @returns {Array<{icon:string, accent:string, title:string, sub:string, value:number, onClick?:Function}>}
 */
export function hubGoals(ui, save) {
  const M = ui.meta;
  const out = [];
  if (!save.tutorial.done) return out;
  const view = M.careerView(save);
  const g = view.nextGoal;
  if (g && (g.type === 'rival_gate' || g.type === 'rival_open')) {
    const league = view.leagues[g.league - 1];
    const r = league.rival;
    if (g.type === 'rival_open') {
      out.push({ icon: 'duel', accent: 'var(--vl-pulse)', title: `Rival: ${r.name}`, sub: 'Duel open', value: 1,
        onClick: () => ui.openSheet('eventCard', { eventId: r.eventId }) });
    } else {
      const parts = [];
      if (g.stars > 0) parts.push(`${fmtInt(g.stars)} star${g.stars === 1 ? '' : 's'}`);
      if (g.passes > 0) parts.push(`${g.passes} pass${g.passes === 1 ? '' : 'es'}`);
      parts[parts.length - 1] += ' to go';
      const starPart = Math.min(1, view.totalStars / Math.max(1, r.gate));
      const passPart = Math.min(1, league.passed / 6);
      out.push({ icon: 'duel', accent: 'var(--vl-pulse)', title: `Rival: ${r.name}`, sub: parts.join(', '),
        value: Math.min(starPart, passPart), onClick: () => ui.go('career', { league: g.league }) });
    }
  }
  if (M.isUnlocked(save, 'garage')) {
    const cars = M.dealershipView(save).filter((x) => x.state === 'for_sale').sort((a, b) => a.price - b.price);
    if (cars.length) {
      const car = cars[0];
      const left = car.price - save.wallet.coins;
      out.push({ icon: 'car', accent: 'var(--vl-coin)', title: `${car.name} · ${fmtInt(car.price)} coins`,
        sub: left > 0 ? `${fmtInt(left)} to go` : 'You can afford it', value: Math.min(1, save.wallet.coins / Math.max(1, car.price)),
        onClick: () => ui.go('garage', { tab: 'dealership', carId: car.carId }) });
    }
  }
  const mv = safe(() => M.missionsView(save, ui.today()));
  if (mv && mv.total) {
    const open = mv.slots.filter((x) => !x.done).sort((a, b) => b.fraction - a.fraction)[0];
    if (open) {
      out.push({ icon: 'target', accent: 'var(--vl-green)', title: open.text,
        sub: `${missionAmount(open.shown, open.unit)} / ${missionAmount(open.target, open.unit)}`, value: open.fraction,
        onClick: () => ui.go('missions') });
    }
  }
  return out.slice(0, 3);
}

function heroBlock(ui, save) {
  const { c, meta: M } = ui;
  if (!save.tutorial.done) {
    return c.panel({ cls: 'vl-hero', accent: 'var(--vl-volt)' },
      trackMap(M.slotTrack('T1'), { cls: 'vl-hero__map' }),
      h('div.vl-hero__cap', null, h('span.vl-caption', null, 'First drive · 2 laps'), c.newTag()),
      c.title('Shakedown', 'vl-d-l vl-hero__title', 'h2'),
      h('p.vl-body-s.vl-t2.vl-hero__text', null, 'Alone on Lamp Loop in the Nib. Hold to go, lift before the corner, flick to change lane.'),
      h('div.vl-hero__actions', null, c.button({ label: 'Start', kind: 'primary', icon: 'play', wide: true, sub: '+150', onClick: () => ui.startTutorial(), attrs: { 'data-autofocus': '' } })));
  }
  const next = nextCareerEvent(M, save);
  if (!next) {
    return c.panel({ cls: 'vl-hero', accent: 'var(--vl-volt)' },
      trackMap(M.slotTrack('T11'), { cls: 'vl-hero__map' }),
      h('div.vl-hero__cap', null, h('span.vl-caption', null, 'Voltline Grand Prix'), c.stars({ flags: [true, true, true], size: 's' })),
      c.title('Champion', 'vl-d-l vl-hero__title', 'h2'),
      h('p.vl-body-s.vl-t2.vl-hero__text', null, 'All 162 stars are yours. Medals, the ladder and the daily are still out there.'),
      h('div.vl-hero__actions', null, c.button({ label: 'Career map', kind: 'secondary', icon: 'map', wide: true, onClick: () => ui.go('career') })));
  }
  const cfg = M.eventConfig(next.id);
  const league = M.LEAGUES[cfg.league - 1];
  const accent = venueAccent(cfg.league);
  return c.panel({ cls: 'vl-hero', accent },
    trackMap(cfg.track, { cls: 'vl-hero__map' }),
    h('div.vl-hero__cap', null,
      h('span.vl-caption', null, `Next · ${league.name}`),
      next.starCount ? c.stars({ flags: next.starFlags, size: 's' }) : c.newTag()),
    c.title(cfg.name, `${c.sizeFor(cfg.name, 16)} vl-hero__title`, 'h2'),
    h('div.vl-chips', null, c.modeChip(cfg.mode), c.classBadge(cfg.classId), c.chip(fmtLength(cfg))),
    h('p.vl-body-s.vl-t2.vl-hero__text', null, trackLabel(M, cfg.slotKey)),
    h('div.vl-hero__actions', null,
      c.button({ label: cfg.isRival ? 'Duel' : 'Race', kind: 'primary', icon: MODE_ICONS[cfg.mode] || 'play', wide: true,
        price: cfg.purse, onClick: () => ui.openSheet('eventCard', { eventId: cfg.id }), attrs: { 'data-autofocus': '' } })));
}

function goalsBlock(ui, save) {
  const goals = hubGoals(ui, save);
  if (!goals.length) return null;
  const { c } = ui;
  return h('section.vl-goals', { 'aria-label': 'Goals' },
    h('div.vl-caption.vl-goals__cap', null, 'Within reach'),
    ...goals.map((g) => {
      const row = h('button', { type: 'button', class: 'vl-goal', style: { '--accent': g.accent } },
        h('span.vl-goal__icon', null, icon(g.icon)),
        h('span.vl-goal__title', null, g.title),
        h('span.vl-goal__sub', null, g.sub),
        c.bar({ value: g.value, accent: g.accent, cls: 'vl-goal__bar' }),
        icon('chevron', { cls: 'vl-goal__chev' }));
      if (g.onClick) row.addEventListener('click', g.onClick);
      return row;
    }));
}

function tileButton(ui, save, tile) {
  const M = ui.meta;
  const unlocked = !tile.feature || M.isUnlocked(save, tile.feature);
  const sub = unlocked ? safe(() => (tile.sub ? tile.sub(save, ui) : null)) : featureLockText(tile.feature, M);
  const badge = unlocked ? safe(() => (tile.badge ? tile.badge(save, ui) : false), false) : false;
  const isNew = unlocked && tile.feature && !save.ui.seen.includes(`feature.${tile.feature}`) && tile.feature !== 'career';
  const b = h('button', {
    type: 'button', class: ['vl-tile', tile.size === 'wide' ? 'vl-tile--wide' : '', unlocked ? '' : 'is-locked', isNew ? 'is-new' : ''],
    style: { '--accent': tile.accent || 'var(--vl-arc)' }, 'aria-disabled': unlocked ? null : 'true',
    'aria-label': `${tile.label}${unlocked ? '' : ', locked'}${isNew ? ', new' : ''}${sub ? `. ${sub}` : ''}`,
    dataset: { tile: tile.id },
  },
  h('span.vl-tile__icon', null, icon(unlocked ? tile.icon : 'lock')),
  h('span.vl-tile__label.vl-display.vl-d-s.vl-1l', null, tile.label),
  h('span.vl-tile__sub', null, isNew ? h('b.vl-tile__new', null, 'New') : null, sub || ''),
  !isNew && badge ? h('span.vl-dot', { 'aria-hidden': 'true' }) : null);
  b.addEventListener('click', () => {
    if (!unlocked) { ui.sound('error'); ui.notify({ icon: 'lock', accent: 'var(--vl-text-2)', title: `${tile.label} is locked`, sub, coins: 0, silent: true }); return; }
    if (isNew) ui.update((s) => M.markSeen(s, `feature.${tile.feature}`));
    if (tile.onOpen) tile.onOpen(ui);
    else ui.go(tile.screen, tile.params || {});
  });
  return b;
}

/**
 * Register the 'home' screen (the hub).
 * @param {Object} ui
 * @returns {void}
 */
export function registerHome(ui) {
  ui.registerScreen('home', (ctx) => {
    const { c, meta: M } = ctx;
    const root = h('div.vl-page.vl-home');
    function render() {
      const save = ctx.save();
      const titleDef = safe(() => M.cosmeticDef(save.profile.title));
      const profileOpen = ctx.hasScreen('profile') ? () => ctx.go('profile') : null;
      const who = h(profileOpen ? 'button' : 'div', { class: 'vl-home__who', type: profileOpen ? 'button' : null, 'aria-label': profileOpen ? `Profile: ${save.profile.name}` : null },
        logo({ compact: true, cls: 'vl-home__mark' }),
        h('span.vl-home__id', null,
          h('span.vl-display.vl-d-s.vl-1l.vl-home__name', null, save.profile.name),
          h('span.vl-caption.vl-home__title', null, titleDef ? titleDef.name : 'Rookie')));
      if (profileOpen) who.addEventListener('click', profileOpen);
      const car = safe(() => M.carDef(save.garage.current));
      carSlot = h('div.vl-home__car', { 'aria-hidden': 'true' },
        car ? h('span.vl-home__carname', null, c.classBadge(car.classId), h('b.vl-display.vl-d-s', null, car.name)) : null);
      root.replaceChildren(
        h('header.vl-home__head', null,
          who,
          c.walletChip({ coins: save.wallet.coins, stars: M.totalStars(save) }),
          c.iconButton({ icon: 'gear', label: 'Settings', onClick: () => ctx.go('settings') })),
        h('div.vl-scroll', null,
          h('div.vl-wrap.vl-home__grid', null,
            h('div.vl-home__main', null, carSlot, heroBlock(ctx, save), goalsBlock(ctx, save)),
            h('nav.vl-tiles', { 'aria-label': 'Modes' }, ...ctx.hubTiles().map((t) => tileButton(ctx, save, t))))));
      ctx.stagger(root.querySelector('.vl-tiles'));
    }
    render();
    return {
      el: root,
      refresh: render,
      onEnter: () => setTimeout(() => ctx.flushSavedToasts(), 300),
      backdrop: 'showroom',
    };
  }, { backdrop: 'showroom' });
}
