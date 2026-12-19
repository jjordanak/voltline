// Voltline UI — player-facing words for meta ids: unlocks, notifications, reward lines, rival lines.

import { fmtInt, ordinal, MEDAL_LABELS } from './format.js';

/** Feature names of the unlock schedule (02 §1.7). */
export const FEATURE_NAMES = Object.freeze({
  career: 'Career', garage: 'Garage', versus: 'Versus', missions: 'Daily missions', timeAttack: 'Time Attack',
  ghostLinks: 'Ghost challenges', dailyChallenge: 'Daily Challenge', streak: 'Daily streak', ranked: 'Ranked ladder',
  'tuning.gear': 'Gear tuning', 'tuning.magnet': 'Magnet tuning', 'licence.B': 'Class B licence',
  'licence.A': 'Class A licence', 'licence.S': 'Class S licence', credits: 'Credits',
});

/** Icon per feature of the unlock schedule. */
export const FEATURE_ICONS = Object.freeze({
  career: 'map', garage: 'wrench', versus: 'users', missions: 'target', timeAttack: 'stopwatch', ghostLinks: 'ghost',
  dailyChallenge: 'calendar', streak: 'flame', ranked: 'rank', 'tuning.gear': 'sliders', 'tuning.magnet': 'sliders',
  'licence.B': 'shield', 'licence.A': 'shield', 'licence.S': 'shield', credits: 'trophy',
});

/** One line each for the six rivals: [after a player win, after a player loss]. */
export const RIVAL_LINES = Object.freeze({
  pip: ['"Measured twice, still came up short. Well driven."', '"Patience. The corner will still be there next lap."'],
  roxy: ['"Okay, okay. Rematch. Right now. Insert coin."', '"Too slow! Mash harder next time."'],
  jun: ['"You found the inside before I did. Respect."', '"Night belongs to the late brakers."'],
  sable: ['"Nobody gets past the Wall. Except, apparently, you."', '"Every lane you wanted, I was already in."'],
  freya: ['"A clean lap beats a fast one. You had both."', '"Tick, tock. Come back when you are on time."'],
  cas: ['"Champion. Wear it like you mean it."', '"You read me well. Not well enough."'],
});

/**
 * Which reward stinger wins when several are due at once (02 §15.1): the results screen (R1-UI-02) and toasts that
 * show together (R2-UI-08) play the highest first. A stinger's `tier` option adds to its rank.
 */
export const STINGER_RANK = Object.freeze({
  carWon: 70, rivalBeaten: 60, medal: 50, achievementTier: 40, missionComplete: 30, ghostBeaten: 25, streakDay: 20, starEarned: 10,
});

/**
 * Rank of a stinger with its options (unknown names rank 0).
 * @param {string} name
 * @param {Object} [opts] { tier }
 * @returns {number}
 */
export function stingerRank(name, opts) {
  return (STINGER_RANK[name] || 0) + (Number(opts && opts.tier) || 0);
}

/** Labels of reward breakdown lines (02 §6.2.8). */
export const BREAKDOWN_LABELS = Object.freeze({
  starCoins: 'New stars', rivalBonus: 'Rival beaten', leagueMastery: 'League mastery', medalCoins: 'Medals',
  dailyTierCoins: 'Daily Challenge', streakCoins: 'Streak', ghostCoins: 'Ghost beaten', rankedPromoCoins: 'Promotion',
  seasonCoins: 'Season reward',
});

/**
 * One line per mode on how it works (01 §13), shown under the chips of the event card and the Time Attack card.
 * Functions take the event config (durationS, laps, fieldSize) where the numbers matter.
 */
export const MODE_RULES = Object.freeze({
  RACE: () => 'First across the line wins. Draft, pass and boost; a deslot costs time, never the race.',
  TA: () => 'One untimed out-lap, then timed laps. Your best lap sets the medal; every timed lap starts with the same boost.',
  ELIM: (cfg) => `At the end of every lap the last car still running is out${cfg && cfg.fieldSize > 1 ? `: ${cfg.fieldSize - 1} laps, one survivor` : ''}.`,
  DUEL: () => 'One on one from a side-by-side start. Beat the rival to the line.',
  EDGE: (cfg) => `Score by riding the edge of grip${cfg && cfg.durationS ? ` for ${cfg.durationS} s` : ''}. Each hot corner raises the multiplier to ×5; a cold corner or a deslot resets it.`,
  RUSH: (cfg) => `Pass as many traffic cars as you can${cfg && cfg.durationS ? ` in ${cfg.durationS} s` : ''}. Every 4 passes the traffic gets quicker.`,
});

/**
 * The rule line of a mode.
 * @param {string} mode RACE | TA | ELIM | DUEL | EDGE | RUSH
 * @param {Object} [cfg] event config (durationS, fieldSize)
 * @returns {string} '' for an unknown mode
 */
export function modeRule(mode, cfg) {
  const f = MODE_RULES[mode];
  return f ? f(cfg || {}) : '';
}

/** Why a result was not counted (`commitResult` refusal reasons), in the player's words. */
export const REFUSAL_TEXT = Object.freeze({
  bad_result: 'The run data was incomplete', unfinished: 'The run was not finished', duplicate: 'This run was already counted',
  bad_context: 'Unknown event type', unknown_event: 'Unknown event', locked: 'This event is still locked',
  invalid_car: 'That car cannot enter this event',
});

/** What each feature of the unlock schedule lets the player do (unlock cards). */
export const FEATURE_BLURBS = Object.freeze({
  career: 'League 1 is open', garage: 'Upgrades and paint for your car', versus: 'Two players, one phone',
  missions: 'Three goals a day for extra coins', timeAttack: 'Chase medals on any open track',
  ghostLinks: 'Send a lap to a friend as a link', dailyChallenge: 'One seeded event a day in a loaner car',
  streak: 'Play each day for a growing bonus', ranked: 'Rated races against the ladder',
  'tuning.gear': 'Trade acceleration for top speed', 'tuning.magnet': 'Trade grip for drag',
  'licence.B': 'Class B cars and events', 'licence.A': 'Class A cars and events', 'licence.S': 'Class S cars and events',
  credits: 'You beat the Champion',
});

/** Style bonus names. */
export const BONUS_NAMES = Object.freeze({
  clean_run: 'Clean run', fastest_lap: 'Fastest lap', edge_rider: 'Edge rider', hard_charger: 'Hard charger',
  personal_best: 'Personal best',
});

/**
 * Describe an unlock id from `breakdown.unlocks` / `{type:'unlock'}` notes.
 * @param {string} id feature:<id> | league:<n> | event:<id> | dealer:<carId>
 * @param {Object} meta the src/meta namespace (eventConfig, LEAGUES, carDef)
 * @returns {{title:string, sub:string, icon:string, kind:string}}
 */
export function describeUnlock(id, meta) {
  const [kind, key] = String(id).split(':');
  if (kind === 'feature') return { kind, icon: FEATURE_ICONS[key] || 'bolt', title: FEATURE_NAMES[key] || key, sub: FEATURE_BLURBS[key] || 'New on the home screen' };
  if (kind === 'league') {
    const l = meta.LEAGUES && meta.LEAGUES[Number(key) - 1];
    return { kind, icon: 'map', title: l ? l.name : `League ${key}`, sub: `League ${key} is open` };
  }
  if (kind === 'event') {
    const e = meta.eventConfig ? meta.eventConfig(key) : null;
    return { kind, icon: 'flag', title: 'New event', sub: e ? e.name : key };
  }
  if (kind === 'dealer') {
    const c = meta.carDef ? meta.carDef(key) : null;
    return { kind, icon: 'car', title: c ? c.name : key, sub: c ? `Class ${c.classId} · now in the dealership` : 'Now in the dealership' };
  }
  return { kind: 'other', icon: 'info', title: String(id), sub: '' };
}

/**
 * Turn a meta notification into toast content.
 * @param {Object} n notification ({ type, ... }) from commitResult, completeTutorial, purchases, rollDay
 * @param {Object} meta the src/meta namespace
 * @returns {{icon:string, accent:string, title:string, sub:string, coins:number, stinger:string|null, stingerOpts?:Object}|null}
 *   null for notes that need no toast; stingerOpts go to the stinger ({ tier } medal / achievementTier, { day }
 *   streakDay, { n } starEarned)
 */
export function describeNote(n, meta) {
  const coins = Number(n.coins) || 0;
  const ev = (id) => (meta.eventConfig && meta.eventConfig(id)) || null;
  const car = (id) => (meta.carDef && meta.carDef(id)) || null;
  switch (n.type) {
    case 'star': {
      const e = ev(n.eventId);
      return { icon: 'star', accent: 'var(--vl-volt)', title: `Star ${n.star} earned`, sub: e ? e.name : '', coins, stinger: 'starEarned', stingerOpts: { n: n.star || 1 } };
    }
    case 'rival': {
      const r = meta.RIVALS && meta.RIVALS[n.rival - 1];
      return { icon: 'trophy', accent: 'var(--vl-pulse)', title: 'Rival beaten', sub: r ? r.name : '', coins, stinger: 'rivalBeaten' };
    }
    case 'car': {
      const c = car(n.carId);
      return { icon: 'car', accent: 'var(--vl-volt)', title: 'New car', sub: c ? `${c.name} · class ${c.classId}` : n.carId, coins: 0, stinger: 'carWon' };
    }
    case 'cosmetic': return { icon: 'palette', accent: 'var(--vl-arc)', title: 'New cosmetic', sub: cosmeticName(n.id, meta), coins: 0, stinger: null };
    case 'leagueMastery': return { icon: 'trophy', accent: 'var(--vl-coin)', title: `League ${n.league} mastered`, sub: 'All 27 stars', coins, stinger: 'achievementTier', stingerOpts: { tier: 3 } };
    case 'medal': return { icon: 'medal', accent: `var(--vl-medal-${n.tier})`, title: `${n.name || MEDAL_LABELS[n.tier]} medal`, sub: medalKeyName(n.key, meta), coins, stinger: 'medal', stingerOpts: { tier: n.tier || 1 } };
    case 'promotion': return { icon: 'rank', accent: 'var(--vl-violet)', title: 'Promoted', sub: tierName(n.tier), coins, stinger: null };
    case 'mastery': {
      const c = car(n.carId);
      return { icon: 'wrench', accent: 'var(--vl-arc)', title: `Mastery ${n.level}`, sub: c ? c.name : '', coins, stinger: 'achievementTier', stingerOpts: { tier: n.level >= 5 ? 3 : (n.level >= 3 ? 2 : 1) } };
    }
    case 'unlock': {
      const u = describeUnlock(n.id, meta);
      if (u.kind === 'event') return null; // the career map shows new events; a toast per event is noise
      return { icon: u.icon, accent: 'var(--vl-volt)', title: u.kind === 'feature' ? `${u.title} unlocked` : u.title, sub: u.sub, coins: 0, stinger: null };
    }
    case 'tutorial': return { icon: 'check', accent: 'var(--vl-green)', title: 'Shakedown complete', sub: 'League 1 is open', coins, stinger: null };
    case 'achievement': return { icon: 'trophy', accent: 'var(--vl-coin)', title: `${n.name} ${n.numeral || ''}`.trim(), sub: n.goal || 'Achievement', coins, stinger: 'achievementTier', stingerOpts: { tier: Math.max(1, Math.min(3, n.tier || 1)) } };
    case 'mission': return { icon: 'target', accent: 'var(--vl-green)', title: 'Mission complete', sub: n.text || '', coins, stinger: 'missionComplete' };
    case 'missionBonus': return { icon: 'target', accent: 'var(--vl-green)', title: 'All three missions', sub: 'Daily bonus', coins, stinger: 'missionComplete' };
    case 'missionsDrawn': return { icon: 'target', accent: 'var(--vl-arc)', title: 'New daily missions', sub: 'Three goals for today', coins: 0, stinger: null };
    case 'streak': return { icon: 'flame', accent: 'var(--vl-amber)', title: `Streak day ${fmtInt(n.current || 0)}`, sub: n.broken ? 'A new streak begins' : 'Keep it lit', coins, stinger: 'streakDay', stingerOpts: { day: n.current || 1 } };
    case 'dailyTier': return { icon: 'calendar', accent: `var(--vl-medal-${Math.min(4, n.tier || 1)})`, title: `Daily ${n.name || ''}`.trim(), sub: 'Daily Challenge', coins, stinger: 'medal', stingerOpts: { tier: Math.max(1, Math.min(4, n.tier || 1)) } };
    case 'season': return { icon: 'rank', accent: 'var(--vl-violet)', title: 'Season closed', sub: n.peakTier !== undefined ? `Peak: ${tierName(n.peakTier)}` : '', coins, stinger: null };
    default: return null;
  }
}

/** Ranked tier names (SPEC §1). */
export const TIER_NAMES = Object.freeze(['Spark', 'Current', 'Surge', 'Arc', 'Storm', 'Volt']);

/**
 * @param {number} t 0..5
 * @returns {string}
 */
export function tierName(t) {
  return TIER_NAMES[Math.max(0, Math.min(5, t | 0))];
}

/**
 * "Sawhorse Switchback · C" for a Time Attack key like "T2:C" or "T10R:A".
 * @param {string} key
 * @param {Object} meta
 * @returns {string}
 */
export function medalKeyName(key, meta) {
  const [slot, cls] = String(key || '').split(':');
  const p = meta.parseSlotKey ? meta.parseSlotKey(slot) : null;
  const name = p && p.def ? p.def.name : slot;
  return `${name}${p && p.reverse ? ' (reverse)' : ''}${cls ? ` · class ${cls}` : ''}`;
}

/**
 * Human name of a cosmetic id ("paint.neon_fuchsia" -> "Neon Fuchsia paint").
 * @param {string} id
 * @param {Object} meta
 * @returns {string}
 */
export function cosmeticName(id, meta) {
  const cat = meta.cosmeticDef ? meta.cosmeticDef(id) : null;
  if (cat && cat.name) return cat.name;
  const [slot, rest] = String(id).split('.');
  const words = (rest || '').split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  const slotName = { paint: 'paint', rail: 'rail glow', spark: 'sparks', livery: 'livery', title: 'title', finish: 'finish' }[slot] || slot;
  return `${words} ${slotName}`.trim();
}

/**
 * Player-facing lock reason of a career event status (`careerView` event.missing).
 * A locked league opens when the rival of the league before it is beaten (02 §2.2 rule 1); meta reports the FIRST
 * unbeaten rival, so with the league known the text names the rival that opens it (R1-UI-11): "Opens after
 * League 2: beat Roxy Halide", or "Beat Pip Tamsin, then Roxy Halide" while an earlier rival is unbeaten too.
 * @param {Object|null} missing
 * @param {Object} meta
 * @param {number} [league] the league of the locked event or card
 * @returns {string}
 */
export function lockReason(missing, meta, league) {
  if (!missing) return '';
  switch (missing.type) {
    case 'tutorial': return 'Finish the shakedown first';
    case 'rival': {
      const nameOf = (n) => { const r = meta.RIVALS && meta.RIVALS[n - 1]; return r ? r.name : `rival ${n}`; };
      const need = league > 1 ? league - 1 : 0;
      if (!need) return `Beat ${nameOf(missing.rival)} to open`;
      if (!(missing.rival < need)) return `Opens after League ${need}: beat ${nameOf(need)}`;
      if (missing.rival === need - 1) return `Beat ${nameOf(missing.rival)}, then ${nameOf(need)}`;
      return `Beat ${nameOf(missing.rival)} first; League ${league} opens after ${nameOf(need)}`;
    }
    case 'passes': return `Pass ${missing.count} more event${missing.count === 1 ? '' : 's'}`;
    case 'gate': {
      const parts = [];
      if (missing.stars > 0) parts.push(`${fmtInt(missing.stars)} more star${missing.stars === 1 ? '' : 's'}`);
      if (missing.passes > 0) parts.push(`pass ${missing.passes} more event${missing.passes === 1 ? '' : 's'}`);
      return `Needs ${parts.join(' and ')}`;
    }
    default: return 'Locked';
  }
}

/**
 * Text for a feature's unlock condition ("Finish Lamp Light Laps", "Beat Pip Tamsin").
 * @param {string} featureId
 * @param {Object} meta
 * @returns {string}
 */
export function featureLockText(featureId, meta) {
  const cond = meta.UNLOCK_SCHEDULE ? meta.UNLOCK_SCHEDULE[featureId] : null;
  if (!cond) return 'Locked';
  if (cond.tutorial) return 'Finish the shakedown';
  if (cond.finished) {
    const e = meta.eventConfig(cond.finished);
    return `Finish ${e ? e.name : cond.finished}`;
  }
  if (cond.rival) {
    const r = meta.RIVALS[cond.rival - 1];
    return `Beat ${r ? r.name : `rival ${cond.rival}`}`;
  }
  return 'Locked';
}

/**
 * "1st" / "P3 of 6" style finish text.
 * @param {number} pos
 * @param {number} [field]
 * @returns {string}
 */
export function finishText(pos, field) {
  return field ? `${ordinal(pos)} of ${field}` : ordinal(pos);
}
