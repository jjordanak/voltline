// Voltline UI — the results sequence (03 §8.7; 02 §6.2.8 reward lines; 02 §12 tutorial wrap-up).
//   0.0 s stamp (position, WIN / LOSS, or the solo metric with its medal) and the event name
//   0.6 s classification rows cascade, 80 ms apart (player highlighted, fastest lap marked)
//   1.6 s highlights, at most three, in 03's priority order
//   2.4 s the reward breakdown, the total counting up, then stars, then what was unlocked
//   after registered panels (ranked rating, ghost "send it back", daily share), the rival line, the stuck hint
// Every step is laid out from the start and only revealed (no layout shift); a tap anywhere finishes the sequence.
// Everything a commit produced is shown on this screen, so no toast covers it (save.ui.toasts is emptied here).
// Opened by ui.showResults(payload); payload shape in docs/status/ui-shell.md.

import { h } from '../components/dom.js';
import { icon, MODE_ICONS } from '../components/icons.js';
import {
  fmtInt, fmtTime, fmtGap, fmtSeconds, ordinal, numCells, MODE_NAMES, MEDAL_LABELS,
} from '../components/format.js';
import {
  BREAKDOWN_LABELS, BONUS_NAMES, RIVAL_LINES, REFUSAL_TEXT, describeUnlock, describeNote, cosmeticName, tierName, featureLockText,
  STINGER_RANK, stingerRank,
} from '../components/labels.js';
import { eventAfter, venueAccent, LEAGUE_SHORT } from './career.js';
import { medalOf } from '../hud/timing.js';

const STEP_AT = { stamp: 0, rows: 600, highlights: 1600, rewards: 2400, after: 3300 };
const ROW_GAP = 80;
const SOLO = ['TA', 'EDGE', 'RUSH'];
const TIER_KEYS = ['bronze', 'silver', 'gold', 'volt'];
/** At most this many reward stingers play after a race, highest first, this far apart (R1-UI-02). */
export const MAX_STINGERS = 3;
export const STINGER_GAP_MS = 900;
const LINE_ICONS = Object.freeze({
  rivalBonus: 'duel', leagueMastery: 'trophy', medalCoins: 'medal', dailyTierCoins: 'calendar', streakCoins: 'flame', ghostCoins: 'ghost',
  rankedPromoCoins: 'rank', seasonCoins: 'rank',
});

/**
 * A time gap in words: "12.34 s" under a minute, "1:02.10" from a minute on (m:ss.cc needs no unit; R1-UI-20).
 * @param {number} t seconds
 * @param {boolean} [plus] prefix "+"
 * @returns {string}
 */
export function gapWords(t, plus = false) {
  const a = Math.abs(Number(t) || 0);
  const txt = plus ? fmtGap(a) : fmtTime(a);
  return a >= 59.995 ? txt : `${txt} s`;
}

/**
 * Whether the player covered any of the distance: a race with no lap completed is not a "clean race" (R1-UI-20).
 * @param {Object} r RaceResult
 * @returns {boolean} true when unknown (no lapTimes in the result)
 */
export function droveAtAll(r) {
  if (!r || !Array.isArray(r.lapTimes)) return true;
  if (r.mode === 'EDGE' || r.mode === 'RUSH') return r.lapTimes.length > 0 || Number(r.distanceM) > 0;
  return r.lapTimes.length > 0;
}

/**
 * The tier a solo run's stamp shows: what meta paid. A Daily's tier is its own (`breakdown.daily.tier`, 0..3):
 * `breakdown.tier` is judged against a career event's thresholds and is 0 for a Daily Edge Run or Overtake Rush, so a
 * gold Daily Rush read "Cars passed · no medal, Bronze at 10 · 1 short" next to the gold coins it paid (final round).
 * @param {Object} payload results payload
 * @param {string} mode TA | EDGE | RUSH
 * @returns {number} 0..4
 */
export function soloTierOf(payload, mode) {
  const r = payload.result || {};
  const bd = payload.commit && payload.commit.breakdown;
  if (bd && bd.daily && !bd.daily.skipped && Number.isFinite(bd.daily.tier) && kindOf(payload) === 'daily') return bd.daily.tier;
  if (bd && Number.isFinite(bd.medal) && mode === 'TA') return bd.medal;
  if (bd && Number.isFinite(bd.tier)) return bd.tier;
  return r.medal || 0;
}

function kindOf(payload) {
  if (payload.kind) return payload.kind;
  const ctx = payload.result && payload.result.context ? String(payload.result.context) : '';
  if (ctx.startsWith('career:')) return 'career';
  if (ctx.startsWith('ta:')) return 'ta';
  if (ctx.startsWith('daily:')) return 'daily';
  if (ctx.startsWith('ghost:')) return 'ghost';
  return ctx || 'race';
}

/**
 * Highlights of a run (03 §8.7), at most three, in priority order.
 * @param {Object} r RaceResult
 * @param {Object[]} field classification rows
 * @param {Object|null} breakdown
 * @returns {Array<{icon:string, title:string, sub:string}>}
 */
export function highlightsOf(r, field, breakdown) {
  if (!r) return [];
  const out = [];
  const race = ['RACE', 'ELIM', 'DUEL'].includes(r.mode);
  const margin = Number(r.marginToNext);
  if (race && r.position <= 2 && Number.isFinite(margin) && Math.abs(margin) > 0 && Math.abs(margin) < 0.15) {
    out.push({ icon: 'flag', title: 'Photo finish', sub: `${Math.abs(margin).toFixed(3)} s` });
  }
  if (race && r.fastestLapOfRace) out.push({ icon: 'stopwatch', title: 'Fastest lap', sub: fmtTime(r.bestLap) });
  if (r.deslots === 0 && droveAtAll(r)) out.push({ icon: 'shield', title: race ? 'Clean race' : 'Clean run', sub: 'No deslots' });
  const gained = (r.gridPos || 0) - (r.position || 0);
  if (race && gained >= 3) out.push({ icon: 'rush', title: 'Hard charger', sub: `+${gained} places` });
  if (r.totalTime > 0 && r.edgeTime >= 0.15 * r.totalTime) out.push({ icon: 'edge', title: 'Edge rider', sub: `${fmtSeconds(r.edgeTime)} on the edge` });
  if (race && r.overtakes >= 5) out.push({ icon: 'rush', title: 'Most overtakes', sub: `${fmtInt(r.overtakes)} passes` });
  const first = Array.isArray(r.positionAtLapEnd) ? r.positionAtLapEnd[0] : 0;
  if (race && r.fieldSize >= 4 && first === r.fieldSize && r.position <= 3) out.push({ icon: 'retry', title: 'Comeback', sub: 'Last after lap 1' });
  if (field && field.length) {
    const me = field.find((f) => f.isPlayer);
    const riv = field.find((f) => f.isRival && !f.isPlayer);
    if (me && riv && riv.position > me.position && r.mode !== 'DUEL') out.push({ icon: 'duel', title: 'Nemesis beaten', sub: riv.name });
  }
  if (breakdown && breakdown.bonuses && breakdown.bonuses.some((b) => b.id === 'personal_best')) {
    out.push({ icon: 'stopwatch', title: 'Personal best', sub: 'New record' });
  }
  return out.slice(0, 3);
}

/**
 * The next target of a solo run: the medal above the one reached, and how far away it is.
 * @param {string} mode TA | EDGE | RUSH
 * @param {number} tier tier reached, 0..4
 * @param {number} value best lap (TA) or score / passes
 * @param {Object|null} targets { bronze, silver, gold, volt? }
 * @returns {string} '' when there is nothing above
 */
export function nextTargetText(mode, tier, value, targets) {
  if (!targets) return '';
  const key = TIER_KEYS[tier];
  // a table without that tier (a Daily has no Volt: 0) has nothing above
  if (!key || !(targets[key] > 0)) return tier >= 3 ? 'Top tier reached' : '';
  const t = targets[key];
  const name = MEDAL_LABELS[tier + 1];
  // never "1 short" of a mark the value already reaches (a run that paid less than its value: a Daily from a past day)
  if (mode === 'TA') return value > 0 && value > t ? `${name} at ${fmtTime(t)} · ${fmtTime(Math.max(0.01, value - t))} to find` : `${name} at ${fmtTime(t)}`;
  return value < t ? `${name} at ${fmtInt(t)} · ${fmtInt(Math.max(1, t - value))} short` : `${name} at ${fmtInt(t)}`;
}

function stampBlock(ui, payload, kind, ev) {
  const { c } = ui;
  const r = payload.result || {};
  const bd = payload.commit && payload.commit.breakdown;
  if (kind === 'tutorial') {
    return h('div.vl-stamp.vl-stamp--word', null,
      h('div.vl-stamp__big.vl-display.vl-volt-c', null, 'Done'),
      h('div.vl-stamp__meta', null, h('b.vl-display.vl-d-s', null, 'You can drive'), h('span.vl-stamp__line', null, 'Lamp Loop · 2 laps in the Nib')));
  }
  const mode = r.mode || (ev && ev.mode) || 'RACE';
  const margin = Number(r.marginToNext);
  const hasMargin = Number.isFinite(margin) && margin !== 0;
  if (mode === 'DUEL') {
    const won = r.position === 1;
    return h('div', { class: ['vl-stamp', 'vl-stamp--word', won ? 'is-win' : 'is-loss'] },
      h('div', { class: `vl-stamp__big vl-display ${won ? 'vl-volt-c' : 'vl-pulse-c'}` }, won ? 'Win' : 'Loss'),
      h('div.vl-stamp__meta', null,
        h('b.vl-display.vl-d-s', null, won ? 'Rival beaten' : 'Rival ahead'),
        r.didFinish === false ? h('span.vl-stamp__line', null, 'Did not finish the distance')
          : (hasMargin ? h('span.vl-stamp__line', null, `by ${gapWords(margin)}`) : null)));
  }
  if (SOLO.includes(mode)) {
    const tier = soloTierOf(payload, mode);
    const value = mode === 'TA' ? r.bestLap : (mode === 'EDGE' ? r.edgeScore : r.overtakes);
    const targets = mode === 'TA' ? runMedals(payload, ev) : (payload.thresholds || (ev && ev.thresholds));
    const unit = mode === 'TA' ? 'Best lap' : (mode === 'EDGE' ? 'Edge score' : 'Cars passed');
    // a run with no medal table (a ghost challenge) has no medal to show, not "no medal" (R2-UI-12)
    const medalled = !!targets && payload.kind !== 'ghost';
    return h('div.vl-stamp.vl-stamp--solo', null,
      medalled ? c.medal(tier, { size: 'l' }) : null,
      h('div.vl-stamp__big.vl-display', null, numCells(mode === 'TA' ? fmtTime(value) : fmtInt(value))),
      h('div.vl-stamp__meta', null,
        h('b.vl-display.vl-d-s', null, medalled ? `${unit} · ${tier ? MEDAL_LABELS[tier] : 'no medal'}` : unit),
        medalled ? h('span.vl-stamp__line', null, nextTargetText(mode, tier, value, targets)) : null));
  }
  const pos = r.position || 0;
  let line = hasMargin ? (pos === 1 ? `Won by ${gapWords(margin)}` : `${gapWords(margin, true)} to the winner`) : '';
  // a car still running when the race was called (01 §13.1 cut-off) did not cover the distance
  if (mode !== 'ELIM' && r.didFinish === false) line = 'Did not finish the distance';
  // in Elimination a non-winner was knocked out: its margin is the gap to the leader at that moment, not a finish
  // gap (R2-UI-04), so the line says when it went out
  if (mode === 'ELIM' && pos !== 1) line = elimOutLap(r) ? `Out on lap ${elimOutLap(r)}` : '';
  return h('div', { class: ['vl-stamp', 'vl-stamp--pos', pos === 1 ? 'is-win' : (pos <= 3 ? 'is-podium' : '')] },
    h('div', { class: `vl-stamp__big vl-display ${pos === 1 ? 'vl-volt-c' : ''}` }, h('small', null, 'P'), String(pos || '–')),
    h('div.vl-stamp__meta', null,
      h('b.vl-display.vl-d-s', null, `${ordinal(pos)} of ${r.fieldSize || '?'}${mode === 'ELIM' ? ' · elimination' : ''}`),
      line ? h('span.vl-stamp__line', null, line) : null));
}

/**
 * The label of the shakedown results' first button when a friend's challenge waits (R1-UI-15): short enough to be
 * read whole on a phone in portrait (R2-UI-07). "Race Ana's lap", or "Race the challenge" without a usable name.
 * @param {string} [name] the sender's name in the link
 * @returns {string}
 */
export function challengeLabel(name) {
  const nm = String(name || '').trim();
  if (!nm || nm === 'Player') return 'Race the challenge';
  return `Race ${nm}'s lap`;
}

/**
 * The lap an Elimination car went out on: one more than the laps it completed (the session's `outLap` rule).
 * @param {Object} r RaceResult
 * @returns {number} 0 when the car was not knocked out
 */
export function elimOutLap(r) {
  if (!r || !r.eliminated) return 0;
  return (Array.isArray(r.lapTimes) ? r.lapTimes.length : 0) + 1;
}

/**
 * The time column of one classification row: the winner's time, a gap, "+n laps", "Out L n" or "Running"; never a
 * gap that is not a number (R2-UI-04).
 * @param {Object} f field row (src/app/plans.js `fieldRows`)
 * @param {Object} winner the first row
 * @param {{mode?:string, cutShort?:boolean}} [o] mode of the race; cutShort: an Elimination that ended before its last
 *   knock-out (01 §13.5 "player out"), so the cars not knocked out were still racing
 * @returns {string}
 */
export function rowTime(f, winner, o = {}) {
  if (f.eliminated) return `Out L${f.outLap || '?'}`;
  if (f.didFinish === false || (o.mode === 'ELIM' && o.cutShort)) return 'Running';
  if (f.lapsDown > 0) return `+${f.lapsDown} lap${f.lapsDown === 1 ? '' : 's'}`;
  if (f === winner) return Number.isFinite(f.totalTime) && f.totalTime > 0 ? fmtTime(f.totalTime) : ordinal(f.position);
  const gap = Number.isFinite(f.gap) ? f.gap : f.totalTime - winner.totalTime;
  if (Number.isFinite(gap)) return fmtGap(gap);
  return f.outLap ? `Out L${f.outLap}` : ordinal(f.position);
}

function classification(ui, payload) {
  const field = (payload.field || []).slice().sort((a, b) => a.position - b.position);
  if (field.length < 2) return null;
  const winner = field[0];
  const mode = (payload.result && payload.result.mode) || '';
  // a full Elimination knocks out all but the winner; fewer knock-outs means the player went out and the event
  // ended 1.5 s later with the others still racing (01 §13.5)
  const cutShort = mode === 'ELIM' && field.filter((f) => f.eliminated).length < field.length - 1;
  const bestLap = Math.min(...field.map((f) => (f.bestLap > 0 ? f.bestLap : Infinity)));
  const rows = field.map((f) => {
    const time = rowTime(f, winner, { mode, cutShort });
    const fl = f.bestLap > 0 && f.bestLap === bestLap;
    return h('li', { class: ['vl-cls__row', f.isPlayer ? 'is-me' : '', f.isRival ? 'is-rival' : ''] },
      h('span.vl-cls__pos.vl-display', null, String(f.position)),
      h('span.vl-cls__who', null,
        h('b', null, h('span.vl-cls__name', null, f.name || (f.isPlayer ? 'You' : 'Driver')), f.isPlayer ? h('span.vl-cls__you', null, 'You') : null, f.isRival && !f.isPlayer && field.length > 2 ? h('span.vl-cls__riv', null, 'Rival') : null),
        h('span.vl-cls__car', null, f.carName || '')),
      h('span.vl-cls__time', null, numCells(time)),
      h('span', { class: ['vl-cls__lap', fl ? 'is-fl' : ''], title: fl ? 'Fastest lap' : null },
        fl ? icon('stopwatch', { title: 'Fastest lap' }) : null, f.bestLap > 0 ? fmtTime(f.bestLap) : '—'));
  });
  return h('div.vl-cls', null,
    h('div.vl-cls__head.vl-caption', null, h('span', null, '#'), h('span', null, 'Driver'), h('span', null, 'Time'), h('span', null, 'Best')),
    h('ol.vl-cls__list', null, ...rows));
}

/**
 * The header caption split at its " · " separators into unbreakable parts, so a caption too long for one line (a
 * Daily's "Daily · Thu 1 Jan · Overtake Rush" in a 390 px portrait header, 266 px of text in 252 px) wraps between
 * parts onto a second line instead of being cut (R3-SE-04; styles/components.css `.vl-res__titles .vl-caption`).
 * @param {string} text
 * @returns {Array<HTMLElement|string>} children for the caption element
 */
export function captionParts(text) {
  const out = [];
  captionSplit(text).forEach((p, i) => {
    if (i) out.push(' · ');
    out.push(h('span.vl-res__cappart', null, p));
  });
  return out;
}

/**
 * The parts of a header caption between its " · " separators (empty parts dropped).
 * @param {string} text
 * @returns {string[]}
 */
export function captionSplit(text) {
  return String(text || '').split(' · ').filter((x) => x !== '');
}

/**
 * The medal table a Time Attack run's results are judged on: the payload's (or the event's); none for a ghost
 * challenge (R2-UI-12). A Daily pays Bronze / Silver / Gold only (03 §7) and its race HUD has no Volt, so the
 * payload's Volt line (src/app/plansModes.js adds gold × 0.97) gives no "V" lap badge and no Volt target here: a
 * badge is the medal the run can pay (R3-SE-02).
 * @param {Object} payload results payload
 * @param {Object|null} ev career event, if any
 * @returns {Object|null}
 */
export function runMedals(payload, ev) {
  if (payload.kind === 'ghost') return null;
  const m = payload.medals || (ev && ev.medals) || null;
  return m && kindOf(payload) === 'daily' ? { ...m, volt: 0 } : m;
}

/**
 * The medal badge of one timed lap on the results lap list: the HUD's `medalOf` (meta's compare), 0 without a table.
 * @param {number} lap seconds
 * @param {Object|null} medals the run's medal table
 * @returns {number} 0…4
 */
export function lapBadgeTier(lap, medals) {
  return medals ? medalOf(lap, medals) : 0;
}

function soloLaps(payload, ev) {
  const r = payload.result || {};
  const laps = Array.isArray(r.lapTimes) ? r.lapTimes : [];
  if (!laps.length || r.mode !== 'TA') return null;
  const medals = runMedals(payload, ev);
  return h('div.vl-laps', null,
    h('ol.vl-laps__list', null, ...laps.map((t, i) => {
      // the HUD's compare, which is meta's `lapWithin` (a plain lap <= limit; the half-millisecond margin of the
      // stored REF lap lives in meta's tables), so a badge is the medal meta pays (R3-SE-02)
      const tier = lapBadgeTier(t, medals);
      return h('li', { class: ['vl-laps__row', t === r.bestLap ? 'is-best' : ''] },
        h('span.vl-caption', null, `Lap ${i + 1}`, t === r.bestLap ? ' · best' : ''), numCells(fmtTime(t)),
        // no medal column without a medal table (R2-UI-12)
        medals ? h('span', { class: `vl-medal vl-medal--${tier} vl-medal--s`, role: 'img', 'aria-label': `${MEDAL_LABELS[tier]}` }, h('b', null, tier ? MEDAL_LABELS[tier][0] : '–')) : h('span', { 'aria-hidden': 'true' }));
    })));
}

/**
 * The reward lines of a results payload: the race's own breakdown, then what the day roll paid when the race was
 * committed after midnight (`commit.rolled`, R1-UI-07: season coins and the like, marked as the new day's).
 * @param {Object} ui
 * @param {Object} payload
 * @returns {Array<{label:string, sub:string, coins:number, icon:string, tags?:string[], newDay?:boolean}>}
 */
export function rewardLines(ui, payload) {
  const M = ui.meta;
  const bd = payload.commit && payload.commit.breakdown;
  const r = payload.result || {};
  const notes = (payload.commit && payload.commit.notifications) || [];
  const lines = [];
  if (payload.kind === 'tutorial') {
    lines.push({ label: 'Shakedown', sub: 'First drive bonus', coins: payload.coins || 150, icon: 'check' });
    return lines;
  }
  if (bd) breakdownLines(M, bd, notes, r, lines, false);
  const rolled = payload.commit && payload.commit.rolled;
  if (rolled && rolled.breakdown && rolled.breakdown.total > 0) breakdownLines(M, rolled.breakdown, rolled.notifications || [], {}, lines, true);
  return lines;
}

/**
 * The coins a results payload accounts for: the race's breakdown plus the day roll it triggered (wallet delta).
 * @param {Object} payload
 * @returns {number}
 */
export function rewardTotal(payload) {
  if (payload.kind === 'tutorial') return payload.coins || 150;
  const c = payload.commit || {};
  const own = c.breakdown ? Number(c.breakdown.total) || 0 : 0;
  const day = c.rolled && c.rolled.breakdown ? Number(c.rolled.breakdown.total) || 0 : 0;
  return own + day;
}

function breakdownLines(M, bd, notes, r, lines, newDay) {
  const at = lines.length;
  if (bd.purse > 0) {
    let what;
    if (r.mode === 'DUEL') what = r.position === 1 ? 'Win' : 'Loss';
    else if (SOLO.includes(r.mode)) what = MEDAL_LABELS[bd.tier || 0] === 'None' ? 'No medal' : MEDAL_LABELS[bd.tier || 0];
    else what = ordinal(r.position);
    lines.push({ label: 'Purse', sub: `${what} · ${fmtInt(bd.payoutFraction * 100)}% of ${fmtInt(bd.purse)}`, coins: bd.purseCoins, icon: 'flag',
      tags: (bd.bonuses || []).map((b) => `+${b.pct}% ${BONUS_NAMES[b.id] || b.id}`) });
  }
  if (bd.starCoins > 0) lines.push({ label: bd.newStars.length === 1 ? 'New star' : `${bd.newStars.length} new stars`, sub: '', coins: bd.starCoins, icon: 'star' });
  for (const k of ['rivalBonus', 'leagueMastery', 'medalCoins', 'dailyTierCoins', 'streakCoins', 'ghostCoins', 'rankedPromoCoins', 'seasonCoins']) {
    if (bd[k] > 0) {
      let sub = '';
      if (k === 'medalCoins') sub = notes.filter((n) => n.type === 'medal').map((n) => MEDAL_LABELS[n.tier] || n.name).join(' + ');
      if (k === 'streakCoins' && bd.streak) sub = `Day ${fmtInt(bd.streak.current || 1)}`;
      if (k === 'seasonCoins') {
        const sn = notes.find((n) => n.type === 'season');
        sub = sn && sn.peakTier !== undefined ? `Peak: ${tierName(sn.peakTier)}` : '';
      }
      lines.push({ label: BREAKDOWN_LABELS[k], sub, coins: bd[k], icon: LINE_ICONS[k] });
    }
  }
  const missionNotes = notes.filter((n) => n.type === 'mission');
  for (const m of (bd.missions || [])) {
    const n = missionNotes.find((x) => x.index === m.index);
    lines.push({ label: m.bonus || m.tpl === undefined ? 'All three missions' : 'Mission done', sub: n ? n.text : '', coins: m.coins, icon: 'target' });
  }
  for (const a of (bd.achievements || [])) {
    const def = M.achievementDef ? M.achievementDef(a.id) : null;
    const n = notes.find((x) => x.type === 'achievement' && x.id === a.id && x.tier === a.tier);
    lines.push({ label: `${a.name || (def && def.name) || a.id} ${['', 'I', 'II', 'III', 'IV', 'V'][a.tier] || ''}`.trim(), sub: (n && n.goal) || 'Award', coins: a.coins, icon: 'trophy' });
  }
  for (const cm of (bd.carMastery || [])) {
    const car = M.carDef(cm.carId);
    lines.push({ label: `${car ? car.name : 'Car'} mastery ${cm.level || ''}`.trim(), sub: 'Distance driven', coins: cm.coins, icon: 'wrench' });
  }
  if (newDay) {
    for (let i = at; i < lines.length; i++) {
      lines[i].newDay = true;
      lines[i].sub = lines[i].sub ? `New day · ${lines[i].sub}` : 'New day';
    }
  }
}

/**
 * The reward stingers of a results payload (02 §15.1; R1-UI-02): one per kind of reward the commit (and the day
 * roll it triggered) produced, each with its options ({ tier } medal and achievementTier, { day } streakDay,
 * { n } starEarned = stars earned), highest first, at most MAX_STINGERS.
 * @param {Object} ui
 * @param {Object} payload
 * @param {{skip?:string[]}} [o] skip: stinger names already voiced (the solo stamp plays the run's medal)
 * @returns {Array<{name:string, opts:Object}>}
 */
export function rewardStingers(ui, payload, o = {}) {
  const M = ui.meta;
  const skip = o.skip || [];
  const c = payload.commit || {};
  const notes = payload.kind === 'tutorial' ? (payload.notifications || [])
    : [...(c.notifications || []), ...((c.rolled && c.rolled.notifications) || [])];
  const best = new Map();
  const offer = (name, opts, rank) => {
    if (!name || skip.includes(name)) return;
    const prev = best.get(name);
    if (!prev || rank > prev.rank) best.set(name, { name, opts, rank });
  };
  let stars = 0;
  for (const n of notes) {
    const t = n && describeNote(n, M);
    if (!t || !t.stinger) continue;
    if (t.stinger === 'starEarned') { stars++; continue; }
    const opts = { ...(t.stingerOpts || {}) };
    offer(t.stinger, opts, stingerRank(t.stinger, opts));
  }
  if (stars > 0) offer('starEarned', { n: Math.min(3, stars) }, STINGER_RANK.starEarned + Math.min(3, stars));
  const r = payload.result || {};
  if (payload.kind === 'ghost' && r.ghostBeaten === true) offer('ghostBeaten', {}, STINGER_RANK.ghostBeaten);
  return [...best.values()].sort((a, b) => b.rank - a.rank).slice(0, MAX_STINGERS).map(({ name, opts }) => ({ name, opts }));
}

/**
 * The line of a results screen with no coin lines: why the run was not counted, or that it pays nothing. A ghost
 * challenge raced before ghost challenges are unlocked uses the challenge card's words (R2-UI-12).
 * @param {Object} M meta namespace
 * @param {Object} payload
 * @returns {string}
 */
export function noCoinsLine(M, payload) {
  const refused = payload.commit && payload.commit.ok === false;
  if (refused && payload.kind === 'ghost' && payload.commit.reason === 'locked') {
    const lock = String(featureLockText('ghostLinks', M));
    return `Raced for the time only. Wins start to pay coins once ghost challenges are unlocked: ${lock.charAt(0).toLowerCase()}${lock.slice(1)}.`;
  }
  if (refused) return `Not counted. ${REFUSAL_TEXT[payload.commit.reason] || 'The result was refused'}.`;
  return payload.kind === 'versus' ? 'Versus pays no coins: it is for bragging rights.' : 'No coins for this run.';
}

function rewardsBlock(ui, payload) {
  const lines = rewardLines(ui, payload);
  const total = rewardTotal(payload);
  const totalNum = numCells(fmtInt(0));
  const list = h('ol.vl-rw__list', null, ...lines.map((l) => h('li', { class: ['vl-rw__line', l.newDay ? 'is-newday' : ''] },
    h('span.vl-rw__icon', null, icon(l.icon || 'coin')),
    h('span.vl-rw__label', null, h('b', null, l.label), l.sub ? h('span.vl-rw__sub', null, l.sub) : null),
    h('span.vl-rw__coins', null, `+${fmtInt(l.coins)}`),
    l.tags && l.tags.length ? h('span.vl-rw__tags', null, ...l.tags.map((t) => h('span.vl-rw__tag', null, t))) : null)));
  const el = h('div.vl-rw', null,
    lines.length ? list : h('p.vl-rw__none', null, icon('info'), h('span', null, noCoinsLine(ui.meta, payload))),
    h('div.vl-rw__total', null, h('span.vl-caption', null, 'Total'), h('span.vl-rw__sum', null, icon('coin'), totalNum)));
  el.totalNum = totalNum;
  el.total = total;
  return el;
}

function starsBlock(ui, payload, ev) {
  if (!ev) return null;
  const { c } = ui;
  const save = ui.save();
  const mask = ui.meta.starMask(save, ev.id);
  const held = [!!(mask & 1), !!(mask & 2), !!(mask & 4)];
  const bd = payload.commit && payload.commit.breakdown;
  const fresh = [0, 1, 2].map((i) => !!bd && Array.isArray(bd.newStars) && bd.newStars.includes(i + 1));
  const met = bd && bd.stars ? bd.stars : [false, false, false];
  return h('div.vl-rstars', null,
    c.stars({ flags: held, fresh, size: 'l' }),
    h('ol.vl-rstars__list', null, ...ev.starLabels.map((label, i) => h('li', { class: ['vl-rstars__row', fresh[i] ? 'is-new' : (held[i] ? 'is-held' : '')] },
      icon(held[i] ? 'star' : 'star-empty'),
      h('span', null, label),
      h('span.vl-rstars__tag', null, fresh[i] ? `New +${fmtInt(ev.starValue)}` : (met[i] ? 'Again' : (held[i] ? 'Held' : 'Missed')))))));
}

/**
 * Cards for everything a commit opened or granted that is not a coin line: features, leagues, events, cars,
 * cosmetics, the first mission set, a streak day, a promotion, a season.
 * @param {Object} ui
 * @param {Object} payload
 * @returns {Array<{icon:string, title:string, sub:string, accent:string, cap:string}>}
 */
export function unlockCards(ui, payload) {
  const M = ui.meta;
  const bd = payload.commit && payload.commit.breakdown;
  const notes = payload.kind === 'tutorial' ? (payload.notifications || []) : ((payload.commit && payload.commit.notifications) || []);
  const ids = payload.kind === 'tutorial' ? notes.filter((n) => n.type === 'unlock').map((n) => n.id) : ((bd && bd.unlocks) || []);
  // what the day roll of a commit after midnight produced (R1-UI-07), as the new day's cards
  const rolled = payload.kind !== 'tutorial' && payload.commit && payload.commit.rolled ? (payload.commit.rolled.notifications || []) : [];
  const cards = [];
  for (const n of notes) {
    if (n.type === 'car') {
      const car = M.carDef(n.carId);
      cards.push({ icon: 'car', cap: 'Prize car', title: car ? car.name : n.carId, sub: car ? `Class ${car.classId} · in your garage` : '', accent: car ? `var(--vl-class-${car.classId})` : 'var(--vl-volt)' });
    }
  }
  const order = { league: 0, feature: 1, dealer: 2, event: 3, other: 4 };
  const un = ids.map((id) => describeUnlock(id, M)).sort((a, b) => order[a.kind] - order[b.kind]);
  const events = un.filter((u) => u.kind === 'event');
  const careerOpens = ids.includes('feature:career');
  for (const u of un) {
    if (u.kind === 'event' || (u.kind === 'league' && careerOpens)) continue;
    cards.push({ icon: u.icon, cap: u.kind === 'league' ? 'League open' : (u.kind === 'dealer' ? 'Dealership' : 'Unlocked'), title: u.title, sub: u.sub, accent: u.kind === 'league' ? 'var(--vl-pulse)' : 'var(--vl-volt)' });
  }
  if (events.length === 1) cards.push({ icon: 'flag', cap: 'New event', title: events[0].sub, sub: 'Open on the career map', accent: 'var(--vl-arc)' });
  else if (events.length > 1) cards.push({ icon: 'flag', cap: 'New events', title: `${events.length} events open`, sub: events.slice(0, 3).map((e) => e.sub).join(', '), accent: 'var(--vl-arc)' });
  for (const n of notes) {
    if (n.type === 'cosmetic') cards.push({ icon: 'palette', cap: 'New cosmetic', title: cosmeticName(n.id, M), sub: 'In the paint booth', accent: 'var(--vl-arc)' });
    else if (n.type === 'missionsDrawn') cards.push({ icon: 'target', cap: 'Daily missions', title: 'Three goals', sub: 'New every day, on the home screen', accent: 'var(--vl-green)' });
    else if (n.type === 'streak') cards.push({ icon: 'flame', cap: 'Streak', title: `Day ${fmtInt(n.current || 1)}`, sub: n.broken ? 'A new streak begins' : 'Come back tomorrow to keep it lit', accent: 'var(--vl-amber)' });
    else if (n.type === 'promotion') cards.push({ icon: 'rank', cap: 'Promoted', title: tierName(n.tier), sub: 'Ranked ladder', accent: 'var(--vl-violet)' });
    else if (n.type === 'season') cards.push({ icon: 'rank', cap: 'Season closed', title: n.peakTier !== undefined ? `Peak: ${tierName(n.peakTier)}` : 'Season reward', sub: n.coins ? `+${fmtInt(n.coins)} coins` : '', accent: 'var(--vl-violet)' });
  }
  for (const n of rolled) {
    if (n.type === 'season') cards.push({ icon: 'rank', cap: 'New day · season closed', title: n.peakTier !== undefined ? `Peak: ${tierName(n.peakTier)}` : 'Season reward', sub: n.coins ? `+${fmtInt(n.coins)} coins` : '', accent: 'var(--vl-violet)' });
    else if (n.type === 'cosmetic') cards.push({ icon: 'palette', cap: 'New day · new cosmetic', title: cosmeticName(n.id, M), sub: 'In the paint booth', accent: 'var(--vl-arc)' });
    else if (n.type === 'missionsDrawn') cards.push({ icon: 'target', cap: 'New day', title: 'Three new missions', sub: 'On the home screen', accent: 'var(--vl-green)' });
  }
  return cards.slice(0, 8);
}

function unlocksBlock(ui, payload) {
  const cards = unlockCards(ui, payload);
  if (!cards.length) return null;
  return h('ul.vl-unl', { 'aria-label': 'Unlocked' }, ...cards.map((u) => h('li', { class: 'vl-unl__card', style: { '--accent': u.accent } },
    h('span.vl-unl__icon', null, icon(u.icon)),
    h('span.vl-unl__text', null, h('span.vl-caption', null, u.cap), h('b.vl-display.vl-d-s.vl-1l', null, u.title), u.sub ? h('span.vl-unl__sub', null, u.sub) : null))));
}

/**
 * Register the 'results' screen.
 * @param {Object} ui
 * @returns {void}
 */
export function registerResults(ui) {
  ui.registerScreen('results', (ctx, payload) => {
    const { c, meta: M } = ctx;
    const kind = kindOf(payload);
    payload = { ...payload, kind };
    const r = payload.result || {};
    const ctxStr = String(r.context || '');
    const ev = payload.event || (ctxStr.startsWith('career:') ? M.eventConfig(ctxStr.slice(7)) : null);
    const spec = payload.spec || ctx.lastStart();
    const bd = payload.commit && payload.commit.breakdown;
    const timers = [];
    let finished = false;
    let counter = null;

    const stamp = h('div.vl-seq', { dataset: { step: 'stamp' } }, stampBlock(ctx, payload, kind, ev));
    const cls = classification(ctx, payload) || soloLaps(payload, ev);
    const rowsSeq = cls ? h('div.vl-seq.vl-res__cls', { dataset: { step: 'rows' } }, cls) : null;
    const hl = highlightsOf(r, payload.field, bd);
    const hlSeq = hl.length ? h('ul.vl-seq.vl-hl', { dataset: { step: 'highlights' }, 'aria-label': 'Highlights' }, ...hl.map((x) => h('li.vl-hl__item', null,
      icon(x.icon), h('b.vl-display', null, x.title), h('span', null, x.sub)))) : null;
    const rewards = rewardsBlock(ctx, payload);
    const rewardsSeq = h('div.vl-seq.vl-res__rw', { dataset: { step: 'rewards' } },
      c.panel({ cls: 'vl-res__panel', accent: 'var(--vl-coin)' }, h('div.vl-caption.vl-panel__cap', null, 'Rewards'), rewards),
      starsBlock(ctx, payload, ev), unlocksBlock(ctx, payload));

    // "after" blocks: registered panels, the rival line, the stuck hint
    const after = [];
    for (const p of ctx.resultsPanels()) {
      try { const node = p.fn(payload, ctx); if (node) after.push(node); } catch (e) { console.error(e); }
    }
    if (ev && ev.isRival) {
      const rv = M.RIVALS[ev.league - 1];
      const line = RIVAL_LINES[rv.id] ? RIVAL_LINES[rv.id][r.position === 1 ? 0 : 1] : '';
      after.push(h('div.vl-rline', null, h('span.vl-boss__badge', { 'aria-hidden': 'true' }, rv.name.split(' ').map((w) => w[0]).join('')),
        h('div', null, h('span.vl-caption', null, `${rv.name}, ${rv.nick}`), h('p.vl-body-m', null, line))));
    }
    let hint = null;
    if (ev && payload.commit && payload.commit.ok && r.carId) {
      hint = M.upgradeHint(ctx.save(), ev.id, r.carId);
      if (hint) {
        after.push(h('div.vl-hint', null, icon('wrench'), h('div.vl-hint__text', null,
          h('b', null, `${M.UPGRADE_INFO[hint.track].name} ${hint.level} lifts PR to ${fmtInt(hint.prAfter)}`),
          h('span.vl-t2', null, `${fmtInt(hint.price)} coins. Rec. PR ${fmtInt(hint.recPR)}, yours ${fmtInt(hint.yourPR)}.`))));
      }
    }
    const afterSeq = after.length ? h('div.vl-seq.vl-res__after', { dataset: { step: 'after' } }, ...after) : null;

    // buttons (03 §8.7: Next, Retry (absent in ranked), Garage)
    const save = ctx.save();
    const buttons = [];
    if (kind === 'tutorial') {
      // a friend's challenge opened before the first drive is offered first (R1-UI-15); the career comes second
      const pend = ctx.modes && ctx.modes.pendingChallenge ? ctx.modes.pendingChallenge() : null;
      if (pend) {
        const label = challengeLabel(pend.name);
        buttons.push(c.button({ label, kind: 'primary', icon: 'ghost', wide: true, cls: label.length > 16 ? 'vl-btn--long' : '', attrs: { 'data-autofocus': '' },
          onClick: () => { if (!ctx.modes.openPendingChallenge()) ctx.showHome(); } }));
      }
      buttons.push(c.button({ label: 'First race', sub: 'Switch On', kind: pend ? 'secondary' : 'primary', icon: 'flag', wide: true, attrs: pend ? {} : { 'data-autofocus': '' }, onClick: () => {
        ctx.go('career', { league: 1 }, { root: true, under: 'home' });
        ctx.openSheet('eventCard', { eventId: 'L1E1' });
      } }));
    } else {
      const next = kind === 'career' && ev ? eventAfter(M, save, ev.id) : null;
      buttons.push(c.button({
        label: next ? 'Next' : 'Continue', sub: next ? next.name : null, kind: 'primary', iconAfter: 'chevron', wide: true, cls: 'vl-res__next',
        attrs: { 'data-autofocus': '' },
        onClick: () => {
          if (next) {
            const cfg = M.eventConfig(next.id);
            ctx.go('career', { league: cfg.league }, { replace: true });
            ctx.openSheet('eventCard', { eventId: next.id });
          } else if (!ctx.back()) ctx.showHome();
        },
      }));
      if (kind !== 'ranked' && spec) buttons.push(c.button({ label: 'Retry', kind: 'secondary', icon: 'retry', onClick: () => ctx.startEvent(spec) }));
      if (M.isUnlocked(save, 'garage')) {
        const hot = !!hint || !!(bd && bd.unlocks && bd.unlocks.includes('feature:garage'));
        buttons.push(c.button({ label: 'Garage', kind: 'secondary', icon: 'wrench', cls: hot ? 'is-hot' : '',
          onClick: () => ctx.go('garage', hint ? { carId: r.carId, track: hint.track } : {}, { replace: true }) }));
      }
    }

    const mode = r.mode || (ev && ev.mode) || '';
    const soloTier = kind !== 'tutorial' && SOLO.includes(mode) ? soloTierOf(payload, mode) : 0;
    const accent = ev ? venueAccent(ev.league) : 'var(--vl-volt)';
    const headCap = ev ? `${LEAGUE_SHORT[ev.league - 1]} · ${MODE_NAMES[ev.mode]}` : (kind === 'tutorial' ? 'First drive' : (payload.caption || MODE_NAMES[mode] || 'Results'));
    const headTitle = payload.title || (ev ? (ev.isRival ? M.RIVALS[ev.league - 1].name : ev.name) : (kind === 'tutorial' ? 'Shakedown' : (MODE_NAMES[mode] || 'Result')));
    const seqs = [stamp, rowsSeq, hlSeq, rewardsSeq, afterSeq].filter(Boolean);
    const root = h('div', { class: ['vl-page', 'vl-results', `vl-results--${kind}`], style: { '--accent': accent } },
      h('header.vl-res__head', null,
        h('span.vl-res__mode', null, icon(MODE_ICONS[mode] || 'flag')),
        h('div.vl-res__titles', null, h('span.vl-caption', null, ...captionParts(headCap)), c.title(headTitle, c.sizeFor(headTitle, 16, 'vl-d-m', 'vl-d-s'), 'h1')),
        c.iconButton({ icon: 'home', label: 'Home', onClick: () => ctx.showHome() })),
      h('div.vl-scroll', null,
        h('div.vl-wrap.vl-res__grid', null,
          h('div.vl-res__col', null, stamp, rowsSeq, hlSeq),
          h('div.vl-res__col', null, rewardsSeq, afterSeq))),
      h('footer', { class: ['vl-res__foot', `n${buttons.length}`] }, ...buttons));

    function reveal(seq) {
      if (!seq || seq.classList.contains('is-in')) return;
      seq.classList.add('is-in');
      const step = seq.dataset.step;
      if (step === 'rows') {
        seq.querySelectorAll('.vl-cls__row, .vl-laps__row').forEach((row, i) => {
          if (finished) row.classList.add('is-in');
          else timers.push(setTimeout(() => { row.classList.add('is-in'); ctx.sound('results.row', { index: i }); }, i * ROW_GAP));
        });
      }
      if (step === 'highlights' && !finished) ctx.sound('results.highlight');
      if (step === 'rewards') {
        counter = c.countUp(rewards.totalNum, 0, rewards.total, { ms: finished ? 0 : 600 });
        // one stinger per kind of reward, highest first and spaced (R1-UI-02); the solo stamp already voiced the medal
        const skip = soloTier > 0 ? ['medal'] : [];
        // FIX(review-audio): R2-AUDIO-01, the race already voiced 'ghost beaten' on the lap that beat it
        const au = ctx.app && ctx.app.audio;
        if (au && typeof au.voiced === 'function' && au.voiced('ghostBeaten')) skip.push('ghostBeaten');
        const stingers = rewardStingers(ctx, payload, { skip });
        stingers.forEach((st, i) => {
          if (i === 0) ctx.stinger(st.name, st.opts);
          else timers.push(setTimeout(() => ctx.stinger(st.name, st.opts), i * STINGER_GAP_MS));
        });
        if (!stingers.length && rewards.total > 0) ctx.sound('coin', { n: 0 });
      }
    }

    function finishAll() {
      if (finished) return;
      finished = true;
      for (const t of timers) clearTimeout(t);
      root.querySelectorAll('.vl-cls__row, .vl-laps__row').forEach((row) => row.classList.add('is-in'));
      for (const s of seqs) reveal(s);
      if (counter) counter.finish();
      root.classList.add('is-done');
    }

    root.addEventListener('pointerdown', (e) => { if (!finished && !e.target.closest('button')) finishAll(); });
    root.addEventListener('keydown', (e) => { if (!finished && (e.key === ' ' || e.key === 'Enter') && !e.target.closest('button')) finishAll(); });

    return {
      el: root,
      refresh: () => {},
      backdrop: 'track',
      onEnter: () => {
        // a solo run has no winner to fanfare: its stamp voices the medal reached (R1-UI-02, with R1-AUDIO-04)
        if (soloTier > 0) ctx.stinger('medal', { tier: soloTier });
        else if (r.position === 1 && kind !== 'tutorial' && !SOLO.includes(mode)) ctx.stinger('finish', { pos: 1 });
        reveal(stamp);
        timers.push(setTimeout(() => reveal(rowsSeq), STEP_AT.rows));
        timers.push(setTimeout(() => reveal(hlSeq), STEP_AT.highlights));
        timers.push(setTimeout(() => reveal(rewardsSeq), STEP_AT.rewards));
        timers.push(setTimeout(() => { reveal(afterSeq); finished = true; root.classList.add('is-done'); }, STEP_AT.after));
        // everything the commit queued for toasts is on this screen already
        const s = ctx.save();
        if (s.ui && s.ui.toasts && s.ui.toasts.length) ctx.update((x) => M.clearToasts(x));
      },
      onLeave: () => { for (const t of timers) clearTimeout(t); if (counter) counter.finish(); },
      finishAll,
    };
  }, { backdrop: 'track' });
}
