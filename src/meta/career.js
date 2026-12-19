// Voltline meta — career logic (02 §1.7, §2): event records with reference data, unlock rules, the career view,
// dealership status, car mastery, completion. Everything here is derived from the save; nothing is stored.

import {
  EVENTS, eventDef, LEAGUES, RIVALS, SLOTS, parseSlotKey, slotTrack, leagueEvents, rivalEventId,
  REGULAR_EVENTS, RIVAL_NEEDS_PASSED, MAX_STARS, UNLOCK_SCHEDULE,
} from './data/career.js';
import { CARS, carDef, CLASSES, CLASS_IDS } from './data/cars.js';
import { eventRef, medalTimes, scoreThresholds, refLaps } from './data/ref.js';
import { LEAGUE_MULT, STAR_VALUE, MASTERY_ODO_M, freePlayPurse } from './data/economy.js';
import { UPGRADE_TRACKS, MAX_LEVEL, upgradeCost } from './data/upgrades.js';
import { ratingFor, carRating } from './stats.js';
import { describeStar, starPending } from './objectives.js';
import { clone, creditCoins, grantRivalBundles, newEventRecord } from './save.js';

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

const CONFIG_CACHE = new Map();

/**
 * The full event record of 02 §2.7: the career row plus `ref`, `thresholds` (EDGE / RUSH), `medals` (TA),
 * the layout to load and player-facing star texts. The object is frozen and shared; do not mutate it.
 * @param {string} eventId e.g. 'L2E3' or 'L4B'
 * @returns {Object|null} null for an unknown id. Fields: id, league, index, name, mode, trackSlot, variant,
 *   slotKey, classId, laps, durationS, nominalS, fieldSize, gridPos, gridLane, ai { level, skill, skillStep,
 *   rivalId, rivalCar, rivalTune }, recPR, purse, isRival, stars[3], starText[3], starLabels[3], starPending[3],
 *   starValue, leagueRivalId (the league's rival, who also races in its regular events), ref, thresholds, medals,
 *   track { id, reverse, mirror }, trackFallback (layout to use if `track.id` was cut), venue, lanes
 */
export function eventConfig(eventId) {
  if (CONFIG_CACHE.has(eventId)) return CONFIG_CACHE.get(eventId);
  const def = eventDef(eventId);
  if (!def) return null;
  const ref = eventRef(eventId);
  const thresholds = scoreThresholds(def.mode, ref);
  const medals = def.mode === 'TA' ? medalTimes(def.slotKey, def.classId) : null;
  const ctx = { ref, thresholds, medals };
  const primary = slotTrack(def.slotKey);
  const fallback = slotTrack(def.slotKey, () => false);
  const cfg = deepFreeze({
    ...def,
    ai: { ...def.ai, rivalTune: def.ai.rivalTune ? { ...def.ai.rivalTune } : null },
    stars: JSON.parse(JSON.stringify(def.stars)),
    starText: def.starText.slice(),
    starLabels: def.stars.map((s) => describeStar(s, ctx)),
    starPending: def.stars.map((s) => starPending(s, ctx)),
    starValue: STAR_VALUE[def.league - 1],
    leagueRivalId: RIVALS[def.league - 1].id,
    ref,
    thresholds,
    medals,
    track: { id: primary.id, reverse: primary.reverse, mirror: primary.mirror },
    trackFallback: fallback.substituted ? { id: fallback.id, reverse: fallback.reverse, mirror: false } : null,
    venue: primary.venue,
    lanes: primary.lanes,
  });
  CONFIG_CACHE.set(eventId, cfg);
  return cfg;
}

// ---------------------------------------------------------------------------------------------------------------
// Stars and progress

function popcount3(mask) {
  const m = mask & 7;
  return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1);
}

/**
 * Star bit mask of an event (bit 0 = star 1, bit 1 = star 2, bit 2 = star 3).
 * @param {Object} save
 * @param {string} eventId
 * @returns {number} 0..7
 */
export function starMask(save, eventId) {
  const rec = save.career.events[eventId];
  return rec ? rec.stars & 7 : 0;
}

/**
 * Finished runs of an event.
 * @param {Object} save
 * @param {string} eventId
 * @returns {number}
 */
export function eventPlays(save, eventId) {
  const rec = save.career.events[eventId];
  return rec ? rec.plays : 0;
}

/**
 * Total career stars (0..162).
 * @param {Object} save
 * @returns {number}
 */
export function totalStars(save) {
  let n = 0;
  for (const e of EVENTS) n += popcount3(starMask(save, e.id));
  return n;
}

/**
 * Stars earned in one league (0..27).
 * @param {Object} save
 * @param {number} league 1..6
 * @returns {number}
 */
export function leagueStars(save, league) {
  let n = 0;
  for (const e of leagueEvents(league)) n += popcount3(starMask(save, e.id));
  return n;
}

/**
 * Whether rival n has been beaten (star 1 of L<n>B).
 * @param {Object} save
 * @param {number} n 1..6
 * @returns {boolean}
 */
export function rivalBeaten(save, n) {
  return n >= 1 && n <= RIVALS.length && (starMask(save, rivalEventId(n)) & 1) === 1;
}

/**
 * Number of rivals beaten.
 * @param {Object} save
 * @returns {number}
 */
export function rivalsBeaten(save) {
  let n = 0;
  for (let i = 1; i <= RIVALS.length; i++) if (rivalBeaten(save, i)) n++;
  return n;
}

/**
 * League 1 opens after the shakedown; league N + 1 when rival N is beaten (02 §2.2 rule 1).
 * @param {Object} save
 * @param {number} league 1..6
 * @returns {boolean}
 */
export function leagueUnlocked(save, league) {
  if (league < 1 || league > LEAGUES.length || !save.tutorial.done) return false;
  for (let n = 1; n < league; n++) if (!rivalBeaten(save, n)) return false;
  return true;
}

/**
 * Highest league unlocked (1 before the tutorial is done, so EM is defined from the first launch).
 * @param {Object} save
 * @returns {number} 1..6
 */
export function highestLeague(save) {
  let top = 1;
  for (let l = 2; l <= LEAGUES.length; l++) if (leagueUnlocked(save, l)) top = l;
  return top;
}

/**
 * The player's economy multiplier EM = M[highest league unlocked] (02 §1.1).
 * @param {Object} save
 * @returns {number} 1.0 .. 3.5
 */
export function economyMultiplier(save) {
  return LEAGUE_MULT[highestLeague(save) - 1];
}

function regularPassed(save, league) {
  let n = 0;
  for (const e of leagueEvents(league)) if (!e.isRival && (starMask(save, e.id) & 1)) n++;
  return n;
}

/**
 * Lock state of an event with what is missing (02 §2.2 rules 1-3).
 * @param {Object} save
 * @param {string} eventId
 * @returns {{state:'locked'|'open'|'passed', missing:null|{type:'tutorial'}|{type:'rival', rival:number}
 *   |{type:'passes', count:number}|{type:'gate', stars:number, passes:number}}}
 */
export function eventStatus(save, eventId) {
  const def = eventDef(eventId);
  if (!def) return { state: 'locked', missing: null };
  if (starMask(save, eventId) & 1) return { state: 'passed', missing: null };
  if (!save.tutorial.done) return { state: 'locked', missing: { type: 'tutorial' } };
  if (!leagueUnlocked(save, def.league)) {
    let rival = def.league - 1;
    for (let n = 1; n < def.league; n++) if (!rivalBeaten(save, n)) { rival = n; break; }
    return { state: 'locked', missing: { type: 'rival', rival } };
  }
  const passed = regularPassed(save, def.league);
  if (def.isRival) {
    const stars = Math.max(0, LEAGUES[def.league - 1].gate - totalStars(save));
    const passes = Math.max(0, RIVAL_NEEDS_PASSED - passed);
    if (stars > 0 || passes > 0) return { state: 'locked', missing: { type: 'gate', stars, passes } };
    return { state: 'open', missing: null };
  }
  const need = def.index - 2; // E1, E2 need 0; Ek needs k - 2 regular events with star 1
  if (passed < need) return { state: 'locked', missing: { type: 'passes', count: need - passed } };
  return { state: 'open', missing: null };
}

/**
 * Shorthand for `eventStatus(save, id).state`.
 * @param {Object} save
 * @param {string} eventId
 * @returns {'locked'|'open'|'passed'}
 */
export function eventState(save, eventId) {
  return eventStatus(save, eventId).state;
}

/**
 * Owned car ids of a class, in roster order.
 * @param {Object} save
 * @param {string} classId
 * @returns {string[]}
 */
export function ownedCarsOfClass(save, classId) {
  return CARS.filter((c) => c.classId === classId && save.garage.cars[c.id]).map((c) => c.id);
}

/**
 * Whether the player may start an event with a car (02 §2.2 rule 4).
 * @param {Object} save
 * @param {string} eventId
 * @param {string} carId
 * @returns {{ok:boolean, reason?:'unknown_event'|'locked'|'not_owned'|'wrong_class'}}
 */
export function canEnterEvent(save, eventId, carId) {
  const def = eventDef(eventId);
  if (!def) return { ok: false, reason: 'unknown_event' };
  if (eventState(save, eventId) === 'locked') return { ok: false, reason: 'locked' };
  const car = carDef(carId);
  if (!car || !save.garage.cars[carId]) return { ok: false, reason: 'not_owned' };
  if (car.classId !== def.classId) return { ok: false, reason: 'wrong_class' };
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------------
// Feature unlock schedule (02 §1.7)

function conditionMet(save, cond) {
  if (cond.tutorial) return !!save.tutorial.done;
  if (cond.finished) return eventPlays(save, cond.finished) > 0;
  if (cond.rival) return rivalBeaten(save, cond.rival);
  return false;
}

/**
 * Whether a feature of the unlock schedule is available.
 * @param {Object} save
 * @param {string} featureId career | garage | versus | missions | timeAttack | ghostLinks | dailyChallenge | streak |
 *   ranked | tuning.gear | tuning.magnet | licence.B | licence.A | licence.S | credits
 * @returns {boolean}
 */
export function isUnlocked(save, featureId) {
  if (featureId === 'licence.C') return true;
  const cond = UNLOCK_SCHEDULE[featureId];
  return cond ? conditionMet(save, cond) : false;
}

/**
 * Status of a car in the dealership (02 §3.4).
 * @param {Object} save
 * @param {string} carId
 * @returns {{carId:string, classId:string, owned:boolean, state:'owned'|'for_sale'|'locked'|'prize', price:number,
 *   needsRival:number, affordable:boolean}|null} `needsRival` is the rival to beat first (0 = none)
 */
export function carStatus(save, carId) {
  const def = carDef(carId);
  if (!def) return null;
  const owned = !!save.garage.cars[carId];
  const src = def.source;
  const needsRival = src.type === 'dealer' ? src.afterRival : (src.type === 'prize' ? src.rival : 0);
  let state;
  if (owned) state = 'owned';
  else if (src.type === 'prize') state = 'prize';
  else if (src.type === 'dealer' && (needsRival === 0 || rivalBeaten(save, needsRival))) state = 'for_sale';
  else state = 'locked';
  return { carId, classId: def.classId, owned, state, price: def.price, needsRival,
    affordable: state === 'for_sale' && save.wallet.coins >= def.price };
}

/**
 * Everything the unlock schedule says about a save.
 * @param {Object} save
 * @returns {{features:Object<string, boolean>, leagues:boolean[], licences:Object<string, boolean>,
 *   classes:string[], dealership:string[], highestLeague:number, em:number}}
 *   `classes` = licensed classes with at least one owned car; `dealership` = cars on sale and not yet owned
 */
export function unlocks(save) {
  const features = {};
  for (const id of Object.keys(UNLOCK_SCHEDULE)) features[id] = isUnlocked(save, id);
  const licences = {};
  for (const cls of CLASS_IDS) licences[cls] = isUnlocked(save, `licence.${cls}`);
  return {
    features,
    leagues: LEAGUES.map((l) => leagueUnlocked(save, l.league)),
    licences,
    classes: CLASS_IDS.filter((cls) => licences[cls] && ownedCarsOfClass(save, cls).length > 0),
    dealership: CARS.filter((c) => carStatus(save, c.id).state === 'for_sale').map((c) => c.id),
    highestLeague: highestLeague(save),
    em: economyMultiplier(save),
  };
}

/**
 * Flat list of unlock ids that hold for a save; commit.js diffs two of these to report what a commit unlocked.
 * Ids: `feature:<id>`, `league:<n>`, `event:<eventId>` (open or passed), `dealer:<carId>` (on sale or owned).
 * @param {Object} save
 * @returns {string[]}
 */
export function unlockIds(save) {
  const out = [];
  for (const id of Object.keys(UNLOCK_SCHEDULE)) if (isUnlocked(save, id)) out.push(`feature:${id}`);
  for (const l of LEAGUES) if (leagueUnlocked(save, l.league)) out.push(`league:${l.league}`);
  for (const e of EVENTS) if (eventState(save, e.id) !== 'locked') out.push(`event:${e.id}`);
  for (const c of CARS) {
    const st = carStatus(save, c.id).state;
    if (c.source.type === 'dealer' && (st === 'for_sale' || st === 'owned')) out.push(`dealer:${c.id}`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Career view

/**
 * The career map for the UI: per league and event the lock state, stars and what is missing (02 §1.8).
 * @param {Object} save
 * @returns {{totalStars:number, maxStars:number, em:number, highestLeague:number, rivalsBeaten:number,
 *   champion:boolean, leagues:Object[], nextGoal:Object|null}}
 *   league: { league, name, venue, classes, unlocked, stars, maxStars, starValue, mult, mastered, masteryCoins,
 *             masteryPaid, masteryPaint, passed, rival { n, id, name, nick, eventId, carId, beaten, gate, state,
 *             starsMissing, passesMissing }, events[], next }
 *   event:  { id, name, mode, trackSlot, slotKey, classId, isRival, state, missing, stars (mask), starFlags[3],
 *             starCount, plays, best, purse, recPR, hasCar, failStreak }
 */
export function careerView(save) {
  const total = totalStars(save);
  const leagues = LEAGUES.map((l) => {
    const unlocked = leagueUnlocked(save, l.league);
    const rival = RIVALS[l.league - 1];
    const stars = leagueStars(save, l.league);
    const events = leagueEvents(l.league).map((e) => {
      const st = eventStatus(save, e.id);
      const mask = starMask(save, e.id);
      const rec = save.career.events[e.id] || null;
      return {
        id: e.id, name: e.name, mode: e.mode, trackSlot: e.trackSlot, slotKey: e.slotKey, classId: e.classId,
        isRival: e.isRival, state: st.state, missing: st.missing,
        stars: mask, starFlags: [(mask & 1) === 1, (mask & 2) === 2, (mask & 4) === 4], starCount: popcount3(mask),
        plays: rec ? rec.plays : 0,
        best: rec ? { pos: rec.bestPos, time: rec.bestTime, lap: rec.bestLap, score: rec.bestScore } : null,
        purse: e.purse, recPR: e.recPR,
        hasCar: ownedCarsOfClass(save, e.classId).length > 0,
        failStreak: rec ? rec.failStreak : 0,
      };
    });
    const duel = events[events.length - 1];
    const passed = regularPassed(save, l.league);
    let next;
    if (!unlocked) next = duelMissing(save, l.league);
    else if (duel.state === 'passed') next = stars < 27 ? { type: 'mastery', stars: 27 - stars } : { type: 'complete' };
    else if (duel.state === 'open') next = { type: 'rival_open', eventId: duel.id };
    else next = { type: 'rival_gate', stars: duel.missing.stars, passes: duel.missing.passes };
    return {
      league: l.league, name: l.name, venue: l.venue, venueName: l.venueName, classes: l.classes.slice(),
      unlocked, stars, maxStars: 27, starValue: l.starValue, mult: l.mult,
      mastered: stars === 27, masteryCoins: l.masteryCoins, masteryPaint: l.masteryPaint,
      masteryPaid: save.career.masteryPaid[l.league - 1] === true,
      passed, regularEvents: REGULAR_EVENTS,
      rival: {
        n: rival.n, id: rival.id, name: rival.name, nick: rival.nick, eventId: rival.eventId, carId: rival.carId,
        beaten: duel.state === 'passed', gate: l.gate, state: duel.state,
        starsMissing: duel.missing && duel.missing.type === 'gate' ? duel.missing.stars : 0,
        passesMissing: duel.missing && duel.missing.type === 'gate' ? duel.missing.passes : 0,
      },
      events,
      next,
    };
  });
  const top = highestLeague(save);
  const frontier = leagues[top - 1];
  let nextGoal = null;
  if (!save.tutorial.done) nextGoal = { type: 'tutorial' };
  else if (frontier.next.type === 'rival_open' || frontier.next.type === 'rival_gate') {
    nextGoal = { league: top, rivalId: frontier.rival.id, ...frontier.next };
  } else if (total < MAX_STARS) nextGoal = { type: 'stars', stars: MAX_STARS - total };
  return {
    totalStars: total, maxStars: MAX_STARS, em: economyMultiplier(save), highestLeague: top,
    rivalsBeaten: rivalsBeaten(save), champion: rivalBeaten(save, RIVALS.length),
    leagues, nextGoal,
  };
}

function duelMissing(save, league) {
  if (!save.tutorial.done) return { type: 'tutorial' };
  for (let n = 1; n < league; n++) if (!rivalBeaten(save, n)) return { type: 'rival', rival: n };
  return { type: 'rival', rival: league - 1 };
}

// ---------------------------------------------------------------------------------------------------------------
// Dealership, mastery, hints, completion, Time Attack pairs

/**
 * All ten cars with their dealership status, for the dealership screen.
 * @param {Object} save
 * @returns {Array<Object>} `carStatus` rows plus name, PR (owned: current; otherwise stock)
 */
export function dealershipView(save) {
  return CARS.map((c) => ({ ...carStatus(save, c.id), name: c.name, pr: carRating(save, c.id) }));
}

/**
 * Mastery level for an odometer reading (02 §3.5).
 * @param {number} odoM metres
 * @returns {number} 0..5
 */
export function masteryLevel(odoM) {
  let level = 0;
  for (const at of MASTERY_ODO_M) if (odoM >= at) level++;
  return level;
}

/**
 * Mastery progress of an owned car.
 * @param {Object} save
 * @param {string} carId
 * @returns {{level:number, odoM:number, nextAt:number|null, paid:number}|null}
 */
export function masteryProgress(save, carId) {
  const rec = save.garage.cars[carId];
  if (!rec) return null;
  const level = masteryLevel(rec.odoM);
  return { level, odoM: rec.odoM, nextAt: level < 5 ? MASTERY_ODO_M[level] : null, paid: rec.masteryPaid };
}

/**
 * The cheapest next upgrade level the player can afford for a car, with its PR gain.
 * @param {Object} save
 * @param {string} carId
 * @returns {{track:string, level:number, price:number, pr:number, prAfter:number}|null}
 */
export function cheapestUpgrade(save, carId) {
  const rec = save.garage.cars[carId];
  const def = carDef(carId);
  if (!rec || !def) return null;
  let best = null;
  for (const track of UPGRADE_TRACKS) {
    const level = rec.up[track] + 1;
    if (level > MAX_LEVEL) continue;
    const price = upgradeCost(track, level, def.classId);
    if (price > save.wallet.coins) continue;
    if (!best || price < best.price) best = { track, level, price };
  }
  if (!best) return null;
  const pr = ratingFor(carId, rec.up);
  return { ...best, pr, prAfter: ratingFor(carId, { ...rec.up, [best.track]: best.level }) };
}

/**
 * The "stuck" hint of 02 §2.2 rule 15: after 3 failed attempts at star 1 in a row, if the player can afford an
 * upgrade for the car, point at the cheapest one. A hint only; difficulty never changes.
 * @param {Object} save
 * @param {string} eventId
 * @param {string} carId car used for the event
 * @returns {{eventId:string, carId:string, track:string, level:number, price:number, recPR:number, yourPR:number,
 *   prAfter:number}|null}
 */
export function upgradeHint(save, eventId, carId) {
  const rec = save.career.events[eventId];
  const def = eventDef(eventId);
  if (!def || !rec || rec.failStreak < 3 || !isUnlocked(save, 'garage')) return null;
  const up = cheapestUpgrade(save, carId);
  if (!up) return null;
  return { eventId, carId, track: up.track, level: up.level, price: up.price, recPR: def.recPR, yourPR: up.pr,
    prAfter: up.prAfter };
}

/**
 * Completion percentage for the profile (02 §10):
 * (career stars + TA medal tiers + achievement tiers + upgrade levels + cars) / (162 + 176 + 143 + 360 + 10).
 * @param {Object} save
 * @returns {{done:number, total:number, pct:number, parts:{stars:number, medals:number, achievementTiers:number,
 *   upgradeLevels:number, cars:number}}}
 */
export function completion(save) {
  let medals = 0;
  for (const [key, rec] of Object.entries(save.timeAttack)) if (!/R:/.test(key)) medals += rec.medal;
  let tiers = 0;
  for (const v of Object.values(save.achievements.paid)) if (Number.isFinite(v) && v > 0) tiers += v;
  let levels = 0;
  for (const rec of Object.values(save.garage.cars)) for (const t of UPGRADE_TRACKS) levels += rec.up[t];
  const parts = { stars: totalStars(save), medals: Math.min(176, medals), achievementTiers: Math.min(143, tiers),
    upgradeLevels: levels, cars: Object.keys(save.garage.cars).length };
  const done = parts.stars + parts.medals + parts.achievementTiers + parts.upgradeLevels + parts.cars;
  const total = 162 + 176 + 143 + 360 + 10;
  return { done, total, pct: Math.round(1000 * done / total) / 10, parts };
}

/**
 * One Time Attack pair for free play: medal times, purse, the stored record and whether it can be driven now
 * (02 §1.7: the slot's league is unlocked, the class licence is held and a car of the class is owned).
 * Reverse variants keep their own record but pay no medal coins (they are not among the 44 pairs).
 * @param {Object} save
 * @param {string} slotKey 'T1'..'T11', optionally with 'R'
 * @param {string} classId
 * @returns {{key:string, slotKey:string, classId:string, available:boolean, paysMedals:boolean,
 *   medals:Object, purse:number, record:Object|null, track:Object}|null}
 */
export function timeAttackPair(save, slotKey, classId) {
  const p = parseSlotKey(slotKey);
  if (!p || !CLASSES[classId]) return null;
  const laps = refLaps(p.slotKey, classId);
  const key = `${p.slotKey}:${classId}`;
  const leagueNeeded = p.reverse ? 6 : p.def.league;
  const available = isUnlocked(save, 'timeAttack') && leagueUnlocked(save, leagueNeeded)
    && isUnlocked(save, `licence.${classId}`) && ownedCarsOfClass(save, classId).length > 0;
  const track = slotTrack(p.slotKey);
  return {
    key, slotKey: p.slotKey, classId, available, paysMedals: !p.reverse,
    medals: medalTimes(p.slotKey, classId),
    purse: freePlayPurse(classId, laps.PL0),
    record: save.timeAttack[key] ? { ...save.timeAttack[key] } : null,
    track: { id: track.id, reverse: track.reverse, mirror: track.mirror },
  };
}

/**
 * The 44 forward Time Attack pairs (11 slots x 4 classes) for the free play screen.
 * @param {Object} save
 * @returns {Object[]} `timeAttackPair` rows in slot, then class order
 */
export function timeAttackView(save) {
  const out = [];
  for (const s of SLOTS) for (const cls of CLASS_IDS) out.push(timeAttackPair(save, s.slot, cls));
  return out;
}

/**
 * Debug helper behind `window.__vl.grant` (SPEC §6): hand out progress without racing. Never used by the game.
 * `unlockAll` gives star 1 to every event (so every league, rival bundle, licence and feature opens);
 * `stars` raises the total to at least that many by filling events in career order; `coins` are added last.
 * Any grant also marks the shakedown as done.
 * @param {Object} save
 * @param {{coins?:number, stars?:number, unlockAll?:boolean}} [what]
 * @param {string|null} [today] day key for cars granted by rival bundles
 * @returns {Object} new save
 */
export function debugGrant(save, what = {}, today = null) {
  const draft = clone(save);
  draft.tutorial.done = true;
  const rec = (id) => draft.career.events[id] || (draft.career.events[id] = { ...newEventRecord(), plays: 1 });
  if (what.unlockAll) for (const e of EVENTS) rec(e.id).stars |= 1;
  const want = Math.min(MAX_STARS, Math.floor(Number(what.stars) || 0));
  for (const e of EVENTS) {
    for (const bit of [1, 2, 4]) {
      if (totalStars(draft) >= want) break;
      rec(e.id).stars |= bit;
    }
  }
  for (const id of Object.keys(draft.career.events)) if (draft.career.events[id].stars === 0 && !save.career.events[id]) delete draft.career.events[id];
  grantRivalBundles(draft, today);
  if (what.coins > 0) creditCoins(draft, what.coins);
  return draft;
}
