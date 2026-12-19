// Voltline UI — the career league map (02 §2, §15.1): six leagues, each a glowing rail of eight events that ends
// in the rival's card, with gates, stars and what is missing for the next unlock. Tapping an event opens its card.

import { h } from '../components/dom.js';
import { icon, MODE_ICONS } from '../components/icons.js';
import { trackMap } from '../components/trackMap.js';
import { fmtInt, MODE_NAMES } from '../components/format.js';
import { lockReason } from '../components/labels.js';

/** Short league names for the league strip. */
export const LEAGUE_SHORT = Object.freeze(['Workbench', 'Arcade', 'Rooftop', 'Canyon', 'Glacier', 'Grand Prix']);

/**
 * CSS colour of a league's venue.
 * @param {number} league 1..6
 * @returns {string}
 */
export function venueAccent(league) {
  const v = ['workshop', 'arcade', 'rooftop', 'canyon', 'icecave', 'finale'][league - 1] || 'finale';
  return `var(--vl-venue-${v})`;
}

/**
 * Track name of a slot key as players read it: "Coin-Op Crossover", "Skyline Sweep · reverse".
 * @param {Object} M meta namespace
 * @param {string} slotKey 'T3', 'T6R'
 * @returns {string}
 */
export function trackLabel(M, slotKey) {
  const p = M.parseSlotKey(slotKey);
  if (!p) return String(slotKey || '');
  return `${p.def.name}${p.reverse ? ' · reverse' : ''}`;
}

/**
 * The event the player should race next: the open rival duel of the frontier league, else its first open event
 * without star 1, else any open event without star 1, else the first event with stars missing. Null when all
 * 162 stars are held (or before the shakedown).
 * @param {Object} M meta namespace
 * @param {Object} save
 * @returns {Object|null} a careerView event row
 */
export function nextCareerEvent(M, save) {
  if (!save.tutorial.done) return null;
  const v = M.careerView(save);
  const front = v.leagues[v.highestLeague - 1];
  const duel = front.events[front.events.length - 1];
  if (duel.state === 'open') return duel;
  const firstOpen = (evs) => evs.find((e) => e.state === 'open');
  const f = firstOpen(front.events);
  if (f) return f;
  for (const l of v.leagues) { if (l.unlocked) { const e = firstOpen(l.events); if (e) return e; } }
  for (const l of v.leagues) {
    if (!l.unlocked) continue;
    const e = l.events.find((x) => x.state !== 'locked' && x.starCount < 3);
    if (e) return e;
  }
  return null;
}

/**
 * The next event after `eventId` for the results "Next" button: the next open (unpassed) event of the same
 * league, else nextCareerEvent.
 * @param {Object} M
 * @param {Object} save
 * @param {string} eventId
 * @returns {Object|null} careerView event row
 */
export function eventAfter(M, save, eventId) {
  const v = M.careerView(save);
  const cfg = M.eventConfig(eventId);
  if (cfg) {
    const evs = v.leagues[cfg.league - 1].events;
    const i = evs.findIndex((e) => e.id === eventId);
    const later = evs.slice(i + 1).concat(evs.slice(0, i));
    const open = later.find((e) => e.state === 'open');
    if (open) return open;
  }
  return nextCareerEvent(M, save);
}

/**
 * What a league still needs, in one line (02 §2.2 rules 1 and 3; §2.6).
 * @param {Object} L careerView league
 * @param {Object} M
 * @returns {{icon:string, text:string, tone:string}}
 */
export function leagueNextLine(L, M) {
  const n = L.next || {};
  if (!L.unlocked) return { icon: 'lock', tone: 'lock', text: lockReason(n, M, L.league) };
  if (n.type === 'rival_open') return { icon: 'duel', tone: 'hot', text: `${L.rival.name} is waiting: the duel is open` };
  if (n.type === 'rival_gate') {
    const parts = [];
    if (n.stars > 0) parts.push(`${fmtInt(n.stars)} more star${n.stars === 1 ? '' : 's'}`);
    if (n.passes > 0) parts.push(`${n.passes} more event${n.passes === 1 ? '' : 's'} passed`);
    return { icon: 'duel', tone: 'gate', text: `Duel with ${L.rival.name}: ${parts.join(' and ')}` };
  }
  if (n.type === 'mastery') return { icon: 'star-empty', tone: 'gate', text: `${fmtInt(n.stars)} star${n.stars === 1 ? '' : 's'} from mastery` };
  return { icon: 'check', tone: 'done', text: 'League mastered' };
}

function eventRow(ui, ev, league) {
  const { c, meta: M } = ui;
  const locked = ev.state === 'locked';
  const sub = locked ? lockReason(ev.missing, M, league) : trackLabel(M, ev.slotKey);
  const b = h('button', {
    type: 'button',
    class: ['vl-ev', `is-${ev.state}`],
    'aria-label': `${ev.name}, ${MODE_NAMES[ev.mode]}, ${locked ? `locked. ${sub}` : `${ev.starCount} of 3 stars, purse ${ev.purse}`}`,
    dataset: { event: ev.id },
  },
  h('span.vl-ev__node', null, icon(locked ? 'lock' : (MODE_ICONS[ev.mode] || 'flag'))),
  h('span.vl-ev__main', null,
    h('span.vl-caption', null, `${ev.id.slice(-1)} · ${MODE_NAMES[ev.mode]}`, ev.classId && M.LEAGUES[league - 1].classes.length > 1 ? ` · class ${ev.classId}` : ''),
    h('span.vl-ev__name.vl-display.vl-d-s.vl-1l', null, ev.name),
    h('span.vl-ev__sub', null, sub)),
  h('span.vl-ev__side', null,
    c.stars({ flags: ev.starFlags, size: 's' }),
    locked ? null : h('span.vl-ev__purse', null, icon('coin'), fmtInt(ev.purse))));
  b.addEventListener('click', () => ui.openSheet('eventCard', { eventId: ev.id }));
  return h('li', { class: 'vl-rail__item' }, b);
}

function bossCard(ui, L, ev, totalStars) {
  const { c, meta: M } = ui;
  const r = L.rival;
  const car = M.carDef(r.carId);
  const initials = r.name.split(' ').map((w) => w[0]).join('');
  let state;
  if (r.beaten) {
    state = h('span.vl-boss__state.is-beaten', null, icon('check'), h('span', null, 'Beaten'));
  } else if (r.state === 'open') {
    state = h('span.vl-boss__state.is-open', null, icon('duel'), h('span', null, 'Duel open'), icon('chevron'));
  } else if (!L.unlocked) {
    state = h('span.vl-boss__state.is-locked', null, icon('lock'), h('span', null, lockReason(ev.missing, M, L.league)));
  } else {
    state = h('span.vl-boss__gates', null,
      h('span.vl-boss__gate', null, h('span.vl-caption', null, 'Stars'),
        h('b', null, `${fmtInt(Math.min(totalStars, r.gate))} / ${fmtInt(r.gate)}`),
        c.bar({ value: totalStars / r.gate, accent: 'var(--vl-pulse)' })),
      h('span.vl-boss__gate', null, h('span.vl-caption', null, 'Passed'),
        h('b', null, `${Math.min(L.passed, 6)} / 6`),
        c.bar({ value: L.passed / 6, accent: 'var(--vl-pulse)' })));
  }
  const b = h('button', {
    type: 'button', class: ['vl-boss', `is-${ev.state}`], dataset: { event: ev.id },
    'aria-label': `Rival duel: ${r.name}, ${r.nick}. ${r.beaten ? 'Beaten' : (r.state === 'open' ? 'Duel open' : lockReason(ev.missing, M, L.league))}`,
  },
  h('span.vl-boss__badge', { 'aria-hidden': 'true' }, initials),
  h('span.vl-boss__who', null,
    h('span.vl-caption', null, `Rival ${r.n} · ${r.nick}`),
    h('span.vl-display.vl-d-m.vl-1l', null, r.name),
    h('span.vl-ev__sub', null, `${car ? car.name : ''} · ${trackLabel(M, ev.slotKey)}`)),
  h('span.vl-ev__side', null,
    c.stars({ flags: ev.starFlags, size: 's' }),
    h('span.vl-ev__purse', null, icon('coin'), fmtInt(ev.purse))),
  state);
  b.addEventListener('click', () => ui.openSheet('eventCard', { eventId: ev.id }));
  return h('li', { class: 'vl-rail__item vl-rail__item--boss' }, b);
}

function leagueHeader(ui, L) {
  const { c, meta: M } = ui;
  const accent = venueAccent(L.league);
  const paint = M.cosmeticDef ? M.cosmeticDef(L.masteryPaint) : null;
  const slots = [];
  for (const ev of L.events) { const p = M.parseSlotKey(ev.slotKey); if (p && !slots.includes(p.slot)) slots.push(p.slot); }
  const next = leagueNextLine(L, M);
  return c.panel({ cls: 'vl-lhead', accent },
    h('div.vl-lhead__cap', null,
      h('span.vl-caption', null, L.venueName),
      h('span.vl-chips', null, ...L.classes.map((k) => c.classBadge(k)))),
    c.title(L.name, 'vl-d-m vl-lhead__name', 'h2'),
    h('div.vl-lhead__maps', { 'aria-hidden': 'true' }, ...slots.slice(0, 2).map((sk) => trackMap(M.slotTrack(sk)))),
    h('div.vl-lhead__stars', null,
      h('span.vl-lhead__count', null, icon('star'), h('b', null, fmtInt(L.stars)), h('span', null, '/ 27')),
      c.bar({ value: L.stars / 27, accent, label: `${L.stars} of 27 stars` })),
    next.tone === 'done' ? null : h('div', { class: `vl-lhead__next is-${next.tone}` }, icon(next.icon), h('span', null, next.text)),
    h('div', { class: ['vl-lhead__mastery', L.mastered ? 'is-done' : ''] },
      icon(L.mastered ? 'check' : 'trophy'),
      h('span', null, L.mastered ? `Mastered${paint ? ` · ${paint.name}` : ''}`
        : `${fmtInt(L.starValue)} coins a star · all 27: ${fmtInt(L.masteryCoins)}${paint ? ` + ${paint.name}` : ''}`)));
}

/**
 * Register the 'career' screen. Params: { league?: 1..6 }.
 * @param {Object} ui
 * @returns {void}
 */
export function registerCareer(ui) {
  ui.registerScreen('career', (ctx, params) => {
    const { c, meta: M } = ctx;
    const root = h('div.vl-page.vl-career');
    let league = 0;
    function render(animate) {
      const save = ctx.save();
      const view = M.careerView(save);
      if (!league) {
        const want = Number(params.league) || view.highestLeague;
        league = Math.max(1, Math.min(6, want));
      }
      const L = view.leagues[league - 1];
      const strip = h('nav.vl-leagues', { 'aria-label': 'Leagues' }, ...view.leagues.map((l) => {
        const b = h('button', {
          type: 'button', class: ['vl-lg', l.league === league ? 'is-on' : '', l.unlocked ? '' : 'is-locked', l.mastered ? 'is-mastered' : ''],
          style: { '--accent': venueAccent(l.league) }, 'aria-pressed': String(l.league === league),
          'aria-label': `League ${l.league}, ${l.name}${l.unlocked ? `, ${l.stars} of 27 stars` : ', locked'}`,
        },
        h('span.vl-lg__n.vl-display', null, String(l.league)),
        h('span.vl-lg__name', null, LEAGUE_SHORT[l.league - 1]),
        h('span.vl-lg__stars', null, l.unlocked ? [icon(l.rival.beaten ? 'check' : 'star'), `${l.stars}/27`] : [icon('lock'), 'Locked']));
        b.addEventListener('click', () => { if (league !== l.league) { league = l.league; ctx.sound('tap'); render(true); } });
        return b;
      }));
      const regular = L.events.filter((e) => !e.isRival);
      const duel = L.events.find((e) => e.isRival);
      const rail = h('ol', { class: ['vl-rail', L.unlocked ? '' : 'is-locked'], 'aria-label': `${L.name} events` },
        ...regular.map((ev) => eventRow(ctx, ev, league)),
        duel ? bossCard(ctx, L, duel, view.totalStars) : null);
      const body = h('div', { class: ['vl-wrap', 'vl-career__body', animate ? 'is-swap' : ''], style: { '--accent': venueAccent(league) } },
        h('div.vl-career__side', null, leagueHeader(ctx, L)),
        rail);
      root.replaceChildren(
        c.topBar({ title: 'Career', sub: `${fmtInt(view.totalStars)} / ${fmtInt(view.maxStars)} stars`, onBack: () => ctx.back(),
          right: c.walletChip({ coins: save.wallet.coins }) }),
        strip,
        h('div.vl-scroll', null, body));
      ctx.stagger(rail);
      const centre = () => {
        const on = strip.querySelector('.is-on');
        if (on && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = Math.max(0, on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2);
      };
      centre();
      requestAnimationFrame(centre); // the first render happens before the screen is in the document
    }
    render(false);
    return { el: root, refresh: () => render(false), backdrop: 'showroom' };
  }, { backdrop: 'showroom' });
}
